/**
 * Shared OpenSky access for every flight feature (the always-on globe layer,
 * the "what's flying over X" tool, and single-flight tracking). Handles the
 * optional OAuth2 client-credentials flow once, here, so callers just ask for
 * states. Falls back to anonymous (throttled) access when no client is set.
 */
const TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";

let tokenCache: { token: string; expiresAt: number } | null = null;

export async function getOpenSkyToken(): Promise<string | null> {
  const id = process.env.OPENSKY_CLIENT_ID;
  const secret = process.env.OPENSKY_CLIENT_SECRET;
  if (!id || !secret) return null;

  if (tokenCache && Date.now() < tokenCache.expiresAt - 30_000) {
    return tokenCache.token;
  }
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: id,
        client_secret: secret,
      }),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    const data = (await res.json()) as { access_token: string; expires_in?: number };
    tokenCache = {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 1800) * 1000,
    };
    return tokenCache.token;
  } catch (err) {
    console.error("[opensky] OAuth token failed:", err);
    return null;
  }
}

export interface OpenSkyState {
  callsign: string;
  country: string;
  lat: number | null;
  lon: number | null;
  altM: number | null;
  onGround: boolean;
  speedMs: number | null;
  headingDeg: number | null;
}

/** Error carrying OpenSky's HTTP status and retry-after hint for back-off. */
interface RateLimitError extends Error {
  status?: number;
  retryAfterSeconds?: number;
}

export interface OpenSkyBbox {
  lamin: number;
  lamax: number;
  lomin: number;
  lomax: number;
}

// --- request coalescing + rate-limit back-off -----------------------------
//
// OpenSky bills a daily credit budget and 429s hard once it's spent. The globe
// polls on a timer AND on every camera move, and get_flights / get_airspace add
// more — so without coordination we'd burn the quota in minutes. This layer:
//   • caches each bounding box's result briefly and shares it across all callers
//     (the ambient layer, the flights tool and the airspace tool reuse one hit);
//   • dedupes concurrent identical requests into a single in-flight call;
//   • on a 429, enters a cooldown where it serves the last good data instead of
//     hammering the API, and stops calling out entirely until it clears.

interface StateCacheEntry {
  at: number;
  /** Last successfully fetched value, kept to serve stale during a cooldown. */
  data?: OpenSkyState[];
  promise: Promise<OpenSkyState[]>;
}

// OpenSky charges credits by bounding-box area — a whole-globe query (the
// default zoomed-out view) is the priciest at 4 credits, and the authenticated
// budget is ~4000/day. At a 30s client cadence that's ~11.5k credits/day for a
// single open tab, so the budget empties in hours and everything 429s. Sharing
// each result for ~90s keeps an always-on global view under ~4000/day while the
// client still feels live (it re-renders from cache between real fetches).
const FRESH_MS = 90_000; // reuse a result for ~90s before refetching
const COOLDOWN_MS = 60_000; // fallback back-off when no retry-after is given
const MAX_COOLDOWN_MS = 6 * 60 * 60_000; // cap an absurd retry-after at 6h

const stateCache = new Map<string, StateCacheEntry>();
let cooldownUntil = 0;

/** Most recently fetched states across all cached boxes — a back-off fallback. */
function freshestCachedData(): OpenSkyState[] | undefined {
  let best: StateCacheEntry | undefined;
  for (const entry of stateCache.values()) {
    if (entry.data && (!best || entry.at > best.at)) best = entry;
  }
  return best?.data;
}

/** Group nearby bounding boxes (~0.5°) so small pans reuse one cached result. */
function bboxKey(b?: OpenSkyBbox): string {
  if (!b) return "global";
  const r = (x: number) => Math.round(x * 2) / 2;
  return `${r(b.lamin)},${r(b.lamax)},${r(b.lomin)},${r(b.lomax)}`;
}

/**
 * Fetch live aircraft states — globally, or within a bounding box — with a
 * short shared cache, in-flight dedup, and 429 back-off. Callers get fresh data
 * when the budget allows and the last-known data (not an error) during cooldown.
 */
export async function fetchOpenSkyStates(bbox?: OpenSkyBbox): Promise<OpenSkyState[]> {
  const key = bboxKey(bbox);
  const now = Date.now();
  const hit = stateCache.get(key);

  // Fresh enough — hand back the cached (or still in-flight) result.
  if (hit && now - hit.at < FRESH_MS) return hit.promise;

  // Backing off after a 429: don't touch the network. Serve last good data if we
  // have it — preferring this bbox's own cache, then falling back to the freshest
  // data from any other box (a wider/global view still covers the area being
  // looked at) — so a newly-panned view doesn't hard-fail mid-cooldown.
  if (now < cooldownUntil) {
    const stale = hit?.data ?? freshestCachedData();
    if (stale) return stale;
    throw new Error("OpenSky 429 (rate-limited; cooling down)");
  }

  const promise = fetchStatesRaw(bbox)
    .then((data) => {
      const entry = stateCache.get(key);
      if (entry) entry.data = data;
      return data;
    })
    .catch((err) => {
      const e = err as RateLimitError;
      if (e?.status === 429 || String(e?.message ?? "").includes("429")) {
        // Honor OpenSky's retry-after when present — once the daily credit
        // budget is spent it can be hours, so a flat 60s just hammers a wall.
        const ms =
          e?.retryAfterSeconds != null
            ? Math.min(e.retryAfterSeconds * 1000, MAX_COOLDOWN_MS)
            : COOLDOWN_MS;
        cooldownUntil = Date.now() + ms;
        console.warn(`[opensky] 429 — backing off OpenSky for ${Math.round(ms / 1000)}s`);
      }
      // Prefer stale-but-real data over a hard failure when we have it.
      if (hit?.data) return hit.data;
      stateCache.delete(key); // don't pin a failed fetch
      throw err;
    });

  stateCache.set(key, { at: now, data: hit?.data, promise });
  return promise;
}

/** Uncached single fetch against the OpenSky states API. */
async function fetchStatesRaw(bbox?: OpenSkyBbox): Promise<OpenSkyState[]> {
  const token = await getOpenSkyToken();
  const url =
    STATES_URL +
    (bbox
      ? "?" +
        new URLSearchParams({
          lamin: String(bbox.lamin),
          lamax: String(bbox.lamax),
          lomin: String(bbox.lomin),
          lomax: String(bbox.lomax),
        }).toString()
      : "");

  const res = await fetch(url, {
    headers: {
      "User-Agent": "physicalworld/1.0 (live-earth-q&a)",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`OpenSky ${res.status}`) as RateLimitError;
    err.status = res.status;
    const ra = res.headers.get("x-rate-limit-retry-after-seconds");
    if (ra) err.retryAfterSeconds = Number(ra);
    throw err;
  }

  const data = (await res.json()) as { states?: (string | number | boolean | null)[][] };
  return (data.states ?? []).map((r) => ({
    callsign: String(r[1] ?? "").trim() || "—",
    country: String(r[2] ?? "—"),
    lon: r[5] as number | null,
    lat: r[6] as number | null,
    altM: (r[13] ?? r[7]) as number | null,
    onGround: Boolean(r[8]),
    speedMs: r[9] as number | null,
    headingDeg: r[10] as number | null,
  }));
}
