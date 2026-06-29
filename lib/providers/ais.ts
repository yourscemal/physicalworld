/**
 * Shared AIS (ship position) access for the ships layer.
 *
 * The naive approach — opening a fresh AISStream websocket and blocking the
 * request for several seconds on every query — is slow and fragile. This module
 * hardens it three ways:
 *   1. A short-lived cache keyed by a coarse grid cell, so repeat questions
 *      about the same harbour return instantly.
 *   2. Single-flight dedup, so concurrent requests for the same area share one
 *      websocket session instead of opening several.
 *   3. A hard timeout and clean teardown, so a stalled feed can't hang a request.
 */
import { haversineKm } from "@/lib/geo";

export interface AisVessel {
  name: string;
  mmsi: string;
  sog: number | null; // speed over ground, knots
  cog: number | null; // course over ground, degrees
  lat: number;
  lon: number;
  distKm: number;
}

interface AisMessage {
  MetaData?: { ShipName?: string; latitude?: number; longitude?: number; MMSI?: number };
  Message?: { PositionReport?: { Sog?: number; Cog?: number; TrueHeading?: number } };
  MessageType?: string;
}

interface CacheEntry {
  at: number;
  promise: Promise<AisVessel[]>;
}

const BOX_DEG = 0.4; // half-width of the AIS bounding box
const CACHE_MS = 60_000; // positions stay fresh enough for ~1 min
const SAMPLE_MS = 5_000; // how long to listen on the websocket

const cache = new Map<string, CacheEntry>();

/** Coarse grid key (~0.25°) so nearby queries reuse one sample. */
function cellKey(lat: number, lon: number): string {
  return `${Math.round(lat * 4)}:${Math.round(lon * 4)}`;
}

/**
 * Return live vessels near a point, sorted by distance. Uses the cache and
 * single-flight dedup; only opens a websocket on a cache miss.
 */
export function getVesselsNear(lat: number, lon: number, apiKey: string): Promise<AisVessel[]> {
  const key = cellKey(lat, lon);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    // Re-sort the cached cell relative to this exact point.
    return hit.promise.then((vs) =>
      vs
        .map((v) => ({ ...v, distKm: haversineKm(lat, lon, v.lat, v.lon) }))
        .sort((a, b) => a.distKm - b.distKm),
    );
  }

  const promise = collect(lat, lon, apiKey).catch((err) => {
    cache.delete(key); // don't cache a failed sample
    throw err;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

/** Open an AISStream websocket and collect bbox position reports for a few seconds. */
function collect(lat: number, lon: number, apiKey: string): Promise<AisVessel[]> {
  return new Promise((resolve, reject) => {
    const found = new Map<string, AisVessel>();
    // Node 22+/24 exposes a global WebSocket.
    const ws = new WebSocket("wss://stream.aisstream.io/v0/stream");

    const done = () => {
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* noop */
      }
      resolve([...found.values()].sort((a, b) => a.distKm - b.distKm));
    };
    const timer = setTimeout(done, SAMPLE_MS);

    ws.addEventListener("open", () => {
      ws.send(
        JSON.stringify({
          APIKey: apiKey,
          BoundingBoxes: [[[lat - BOX_DEG, lon - BOX_DEG], [lat + BOX_DEG, lon + BOX_DEG]]],
          FilterMessageTypes: ["PositionReport"],
        }),
      );
    });
    ws.addEventListener("message", (ev: MessageEvent) => {
      try {
        const msg = JSON.parse(String(ev.data)) as AisMessage;
        const meta = msg.MetaData;
        if (!meta?.latitude || !meta.longitude) return;
        const mmsi = String(meta.MMSI ?? meta.ShipName);
        found.set(mmsi, {
          name: (meta.ShipName ?? "Unknown vessel").trim() || "Unknown vessel",
          mmsi,
          sog: msg.Message?.PositionReport?.Sog ?? null,
          cog: msg.Message?.PositionReport?.Cog ?? null,
          lat: meta.latitude,
          lon: meta.longitude,
          distKm: haversineKm(lat, lon, meta.latitude, meta.longitude),
        });
      } catch {
        /* ignore malformed frames */
      }
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* noop */
      }
      reject(new Error("AIS websocket connection failed"));
    });
  });
}
