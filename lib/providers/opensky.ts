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

export interface OpenSkyBbox {
  lamin: number;
  lamax: number;
  lomin: number;
  lomax: number;
}

/** Fetch live aircraft states — globally, or within a bounding box. */
export async function fetchOpenSkyStates(bbox?: OpenSkyBbox): Promise<OpenSkyState[]> {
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
  if (!res.ok) throw new Error(`OpenSky ${res.status}`);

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
