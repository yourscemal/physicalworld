/**
 * Shared satellite access for the space layer.
 *
 * Pulls real two-line element sets (TLEs) from CelesTrak and propagates them
 * server-side with SGP4 (satellite.js) to answer two questions:
 *   • which tracked satellites are above the horizon at a given point right now
 *     (get_satellites), and
 *   • where a specific named satellite / space station is right now
 *     (track_satellite).
 *
 * TLEs are re-published only a few times a day, so each CelesTrak group is
 * cached for an hour and shared across requests.
 */
import * as satellite from "satellite.js";

export interface Tle {
  name: string;
  line1: string;
  line2: string;
}

/** CelesTrak element groups we consult. `visual` = brightest tracked objects. */
export const CELESTRAK_GROUPS = {
  visual: "https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle",
  stations: "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle",
} as const;

export type CelestrakGroup = keyof typeof CELESTRAK_GROUPS;

interface CacheEntry {
  at: number;
  promise: Promise<Tle[]>;
}

const CACHE_MS = 3_600_000; // TLEs change slowly — one hour is plenty fresh.
const cache = new Map<CelestrakGroup, CacheEntry>();

/** Fetch + parse a CelesTrak TLE group, cached for an hour with in-flight dedup. */
export function fetchTles(group: CelestrakGroup): Promise<Tle[]> {
  const hit = cache.get(group);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;

  const promise = fetchTlesRaw(group).catch((err) => {
    cache.delete(group); // don't pin a failed fetch
    throw err;
  });
  cache.set(group, { at: Date.now(), promise });
  return promise;
}

async function fetchTlesRaw(group: CelestrakGroup): Promise<Tle[]> {
  const res = await fetch(CELESTRAK_GROUPS[group], {
    headers: { "User-Agent": "physicalworld/1.0 (live-earth-q&a)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`CelesTrak ${res.status}`);
  const text = await res.text();
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);

  const out: Tle[] = [];
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const [name, line1, line2] = [lines[i], lines[i + 1], lines[i + 2]];
    if (line1?.startsWith("1 ") && line2?.startsWith("2 ")) {
      out.push({ name: name.replace(/^0 /, "").trim(), line1, line2 });
    }
  }
  return out;
}

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

export interface OverheadSat {
  name: string;
  /** Altitude of the satellite above the ellipsoid, km. */
  altitudeKm: number;
  /** Elevation above the observer's horizon, degrees (0 = on horizon). */
  elevationDeg: number;
  /** Compass azimuth from the observer, degrees. */
  azimuthDeg: number;
  /** Slant range from observer to satellite, km. */
  rangeKm: number;
  /** Orbital speed, km/s. */
  speedKmS: number;
  /** Sub-satellite (ground track) point. */
  subLat: number;
  subLon: number;
}

function propagateAt(satrec: satellite.SatRec, now: Date) {
  const pv = satellite.propagate(satrec, now);
  const eci = pv?.position;
  if (!eci || typeof eci === "boolean") return null;
  return { eci, velocity: pv.velocity };
}

/**
 * Real satellites currently above the horizon at (lat, lon), brightest/highest
 * first. `minElevationDeg` filters to those meaningfully up in the sky.
 */
export async function satellitesOverhead(
  lat: number,
  lon: number,
  minElevationDeg = 10,
): Promise<OverheadSat[]> {
  const tles = await fetchTles("visual");
  const now = new Date();
  const gmst = satellite.gstime(now);
  const observerGd = {
    longitude: lon * RAD,
    latitude: lat * RAD,
    height: 0.1, // km above sea level — observer at roughly ground level
  };

  const out: OverheadSat[] = [];
  for (const t of tles) {
    let satrec: satellite.SatRec;
    try {
      satrec = satellite.twoline2satrec(t.line1, t.line2);
    } catch {
      continue;
    }
    const p = propagateAt(satrec, now);
    if (!p) continue;

    const ecf = satellite.eciToEcf(p.eci, gmst);
    const look = satellite.ecfToLookAngles(observerGd, ecf);
    const elevationDeg = look.elevation * DEG;
    if (elevationDeg < minElevationDeg) continue;

    const gd = satellite.eciToGeodetic(p.eci, gmst);
    const v = p.velocity;
    const speedKmS =
      v && typeof v !== "boolean"
        ? Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
        : 0;

    out.push({
      name: t.name,
      altitudeKm: gd.height,
      elevationDeg,
      azimuthDeg: (look.azimuth * DEG + 360) % 360,
      rangeKm: look.rangeSat,
      speedKmS,
      subLat: satellite.degreesLat(gd.latitude),
      subLon: satellite.degreesLong(gd.longitude),
    });
  }
  return out.sort((a, b) => b.elevationDeg - a.elevationDeg);
}

export interface SatelliteFix {
  name: string;
  subLat: number;
  subLon: number;
  altitudeKm: number;
  speedKmS: number;
}

/**
 * Locate a specific satellite / space station by (partial, case-insensitive)
 * name across the visual + stations catalogues, and return its live sub-point.
 */
export async function locateSatellite(query: string): Promise<SatelliteFix | null> {
  const wanted = query.trim().toUpperCase();
  if (!wanted) return null;

  const [visual, stations] = await Promise.all([
    fetchTles("visual").catch(() => [] as Tle[]),
    fetchTles("stations").catch(() => [] as Tle[]),
  ]);
  // De-dupe by name; stations first so "ISS" resolves to the station entry.
  const byName = new Map<string, Tle>();
  for (const t of [...stations, ...visual]) {
    if (!byName.has(t.name)) byName.set(t.name, t);
  }
  const all = [...byName.values()];

  // Prefer an exact-ish match, then any name that contains the query.
  const match =
    all.find((t) => t.name.toUpperCase() === wanted) ||
    all.find((t) => t.name.toUpperCase().replace(/[()]/g, " ").includes(wanted)) ||
    all.find((t) => t.name.toUpperCase().includes(wanted));
  if (!match) return null;

  let satrec: satellite.SatRec;
  try {
    satrec = satellite.twoline2satrec(match.line1, match.line2);
  } catch {
    return null;
  }
  const now = new Date();
  const p = propagateAt(satrec, now);
  if (!p) return null;

  const gd = satellite.eciToGeodetic(p.eci, satellite.gstime(now));
  const v = p.velocity;
  return {
    name: match.name,
    subLat: satellite.degreesLat(gd.latitude),
    subLon: satellite.degreesLong(gd.longitude),
    altitudeKm: gd.height,
    speedKmS:
      v && typeof v !== "boolean"
        ? Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
        : 0,
  };
}
