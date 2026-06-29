import { fetchJSON } from "@/lib/http";
import type { GeoLocation } from "@/lib/types";

interface OpenMeteoGeoResult {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  timezone?: string;
  elevation?: number;
  population?: number;
}

interface OpenMeteoGeoResponse {
  results?: OpenMeteoGeoResult[];
}

// Coordinates don't move, so we cache resolved places for the life of the
// server process — repeated questions about the same place skip the network
// entirely (and keep us well under Nominatim's ~1 req/s policy). Cache the
// in-flight promise so concurrent lookups of the same place share one request.
const cache = new Map<string, Promise<GeoLocation | null>>();

/**
 * Resolve a free-text place name to coordinates, with an in-memory cache.
 * Tries the Open-Meteo geocoder first, then falls back to OpenStreetMap
 * Nominatim for natural features. Returns the best match or null.
 */
export function geocode(query: string): Promise<GeoLocation | null> {
  const key = query.trim().toLowerCase();
  if (!key) return Promise.resolve(null);

  const hit = cache.get(key);
  if (hit) return hit;

  const pending = geocodeUncached(query).catch((err) => {
    // Don't poison the cache with a transient network failure.
    cache.delete(key);
    throw err;
  });
  cache.set(key, pending);
  return pending;
}

async function geocodeUncached(query: string): Promise<GeoLocation | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  // The Open-Meteo geocoder matches a single place name and fails on strings
  // like "Fresno, California" — so try the full query, then progressively
  // shorter prefixes (drop trailing comma-separated qualifiers).
  const candidates = [trimmed];
  if (trimmed.includes(",")) {
    candidates.push(trimmed.split(",")[0].trim());
  }

  let top: OpenMeteoGeoResult | undefined;
  for (const name of candidates) {
    const url =
      "https://geocoding-api.open-meteo.com/v1/search?" +
      new URLSearchParams({ name, count: "10", language: "en", format: "json" });
    const data = await fetchJSON<OpenMeteoGeoResponse>(url);
    const results = data.results ?? [];
    if (results.length === 0) continue;
    // Prefer the most prominent match (by population) so ambiguous names like
    // "Heathrow" or "Springfield" resolve to the well-known place, not a hamlet.
    top = results.reduce((best, r) =>
      (r.population ?? 0) > (best.population ?? 0) ? r : best,
    );
    break;
  }

  // Open-Meteo only knows populated places, so natural features (seas, deserts,
  // mountains, parks, rivers) come up empty. Fall back to OpenStreetMap's
  // Nominatim, which indexes those — using the full query so qualifiers help.
  if (!top) return geocodeNominatim(trimmed);

  const label = [top.name, top.admin1, top.country]
    .filter(Boolean)
    .join(", ");

  return {
    name: top.name,
    label,
    latitude: top.latitude,
    longitude: top.longitude,
    country: top.country,
    admin1: top.admin1,
    timezone: top.timezone,
    elevation: top.elevation,
  };
}

interface NominatimResult {
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  address?: { country?: string; state?: string; region?: string };
}

/**
 * Fallback geocoder for things Open-Meteo doesn't carry — bodies of water,
 * deserts, mountains, landmarks. Nominatim requires a User-Agent (sent by
 * fetchJSON) and prefers a single, generous request.
 */
async function geocodeNominatim(query: string): Promise<GeoLocation | null> {
  const url =
    "https://nominatim.openstreetmap.org/search?" +
    new URLSearchParams({
      q: query,
      format: "jsonv2",
      limit: "1",
      addressdetails: "1",
      "accept-language": "en",
    });

  let results: NominatimResult[];
  try {
    results = await fetchJSON<NominatimResult[]>(url);
  } catch {
    return null;
  }

  const top = results[0];
  if (!top) return null;

  const latitude = Number(top.lat);
  const longitude = Number(top.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  // Nominatim's display_name is a long comma-path; the first segment is the
  // feature's own name, and the last is usually the country.
  const parts = (top.display_name ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const name = top.name || parts[0] || query;
  const country = top.address?.country ?? parts[parts.length - 1];
  const admin1 = top.address?.state ?? top.address?.region;
  const label = [name, admin1, country].filter(Boolean).join(", ") || name;

  return { name, label, latitude, longitude, country, admin1 };
}
