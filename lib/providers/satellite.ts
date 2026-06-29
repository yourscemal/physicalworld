export interface GibsSnapshot {
  imageUrl: string;
  layer: string;
  /** The acquisition date used for the imagery (YYYY-MM-DD). */
  date: string;
  bbox: [number, number, number, number];
}

/** Named GIBS layers we expose, with the resolution that supports them. */
export const GIBS_LAYERS = {
  truecolor: "MODIS_Terra_CorrectedReflectance_TrueColor",
  // Bands 7-2-1: highlights burn scars, smoke, snow/ice vs. water.
  burnscar: "MODIS_Terra_CorrectedReflectance_Bands721",
  // 8-day NDVI composite — vegetation / crop vigour.
  ndvi: "MODIS_Terra_NDVI_8Day",
} as const;

export type GibsLayerKey = keyof typeof GIBS_LAYERS;

/**
 * Build a snapshot URL from NASA GIBS / Worldview (no key required) for any
 * named layer, centred on coordinates.
 */
export function buildGibsSnapshot(
  latitude: number,
  longitude: number,
  opts: {
    layer?: GibsLayerKey;
    spanDeg?: number;
    width?: number;
    height?: number;
    date?: string;
  } = {},
): GibsSnapshot {
  const { layer = "truecolor", spanDeg = 4, width = 720, height = 720 } = opts;
  const date = opts.date ?? defaultImageryDate();

  const half = spanDeg / 2;
  const minLat = clamp(latitude - half, -90, 90);
  const maxLat = clamp(latitude + half, -90, 90);
  const minLon = clamp(longitude - half, -180, 180);
  const maxLon = clamp(longitude + half, -180, 180);

  // EPSG:4326 expects bbox as minLat,minLon,maxLat,maxLon.
  const bbox: [number, number, number, number] = [minLat, minLon, maxLat, maxLon];
  const gibsLayer = GIBS_LAYERS[layer];

  const url =
    "https://wvs.earthdata.nasa.gov/api/v1/snapshot?" +
    new URLSearchParams({
      REQUEST: "GetSnapshot",
      TIME: date,
      BBOX: bbox.join(","),
      CRS: "EPSG:4326",
      LAYERS: gibsLayer,
      FORMAT: "image/jpeg",
      WIDTH: String(width),
      HEIGHT: String(height),
    });

  return { imageUrl: url, layer: gibsLayer, date, bbox };
}

/** Back-compat helper: a true-colour snapshot for the satellite layer. */
export function getSatelliteSnapshot(
  latitude: number,
  longitude: number,
): GibsSnapshot {
  return buildGibsSnapshot(latitude, longitude, { layer: "truecolor" });
}

export function defaultImageryDate(): string {
  return daysAgoUTC(1);
}

/**
 * The 8-day NDVI composite lags behind real time, so the most recent dates
 * return an empty (black) image. Step back far enough to land on a populated
 * composite.
 */
export function defaultNdviDate(): string {
  return daysAgoUTC(14);
}

function daysAgoUTC(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
