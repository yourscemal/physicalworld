import { fetchJSON } from "@/lib/http";
import { haversineKm, distanceLabel } from "@/lib/geo";
import { buildGibsSnapshot, defaultNdviDate } from "@/lib/providers/satellite";
import type { CardItem, DataCard, MapFeature, Tone } from "@/lib/types";

import { POINT_SCHEMA, n, type Layer } from "./types";

// ------------------------------------------------------------- vegetation ---

const vegetationLayer: Layer = {
  tool: {
    name: "get_vegetation",
    description:
      "Satellite-derived vegetation / crop health (NDVI) imagery for an area. Greener = denser, healthier vegetation; brown/tan = bare soil, stress or drought. Use for crops, farmland, greenness, vegetation stress, drought impact on plants.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const snap = buildGibsSnapshot(lat, lon, {
      layer: "ndvi",
      spanDeg: 3,
      date: defaultNdviDate(),
    });
    const card: DataCard = {
      kind: "vegetation",
      title: "Vegetation health (NDVI)",
      subtitle: `MODIS 8-day NDVI · ${snap.date}`,
      imageUrl: snap.imageUrl,
      note: "Deep green = vigorous vegetation/crops; pale or brown = sparse, stressed or bare ground.",
    };
    const [minLat, minLon, maxLat, maxLon] = snap.bbox;
    return {
      source: "NASA GIBS / MODIS NDVI",
      result: { ndvi: { layer: snap.layer, date: snap.date, available: true } },
      features: [
        {
          type: "overlay",
          id: "vegetation",
          kind: "vegetation",
          west: minLon,
          south: minLat,
          east: maxLon,
          north: maxLat,
          imageUrl: snap.imageUrl,
          label: `NDVI · ${snap.date}`,
        },
      ],
      card,
    };
  },
};

// ------------------------------------------------------------- earthquakes ---

interface UsgsResponse {
  features: {
    properties: { mag: number | null; place: string; time: number };
    geometry: { coordinates: [number, number, number] };
  }[];
}

const earthquakesLayer: Layer = {
  tool: {
    name: "get_earthquakes",
    description:
      "Recent earthquakes near a location (magnitude, place, depth, when) from the USGS feed. Use for seismic activity, 'any earthquakes', 'is it seismically active'. Optional days (default 30) and radius_km (default 500).",
    input_schema: {
      type: "object",
      properties: {
        latitude: { type: "number" },
        longitude: { type: "number" },
        days: { type: "number", description: "Look-back window in days (default 30)." },
        radius_km: { type: "number", description: "Search radius in km (default 500)." },
      },
      required: ["latitude", "longitude"],
    },
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const days = Number(input.days) > 0 ? Number(input.days) : 30;
    const radius = Number(input.radius_km) > 0 ? Number(input.radius_km) : 500;
    const url =
      "https://earthquake.usgs.gov/fdsnws/event/1/query?" +
      new URLSearchParams({
        format: "geojson",
        latitude: String(lat),
        longitude: String(lon),
        maxradiuskm: String(radius),
        starttime: daysAgo(days),
        orderby: "time",
        limit: "30",
      });
    const data = await fetchJSON<UsgsResponse>(url);
    const quakes = data.features.map((f) => ({
      mag: f.properties.mag ?? 0,
      place: f.properties.place ?? "—",
      time: f.properties.time,
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
      distKm: haversineKm(lat, lon, f.geometry.coordinates[1], f.geometry.coordinates[0]),
      depthKm: f.geometry.coordinates[2],
    }));

    if (quakes.length === 0) {
      return {
        source: "USGS Earthquakes",
        result: { count: 0, note: `No M≥? earthquakes within ${radius} km in ${days} days.` },
        card: {
          kind: "earthquake",
          title: "No recent earthquakes",
          note: `Nothing recorded within ${radius} km over the last ${days} days.`,
        },
      };
    }

    const strongest = Math.max(...quakes.map((q) => q.mag));
    const items: CardItem[] = quakes.slice(0, 6).map((q) => ({
      label: `M${q.mag.toFixed(1)}`,
      value: q.place,
      sub: `${distanceLabel(q.distKm)} · ${Math.round(q.depthKm)} km deep · ${ago(q.time)}`,
      tone: quakeTone(q.mag),
    }));
    const features: MapFeature[] = quakes.slice(0, 30).map((q, i) => ({
      type: "point",
      id: `quake-${i}`,
      kind: "earthquake",
      lat: q.lat,
      lon: q.lon,
      magnitude: q.mag,
      label: `M${q.mag.toFixed(1)}`,
      description: `${q.place} · ${Math.round(q.depthKm)} km deep · ${ago(q.time)}`,
      tone: quakeTone(q.mag),
    }));
    return {
      source: "USGS Earthquakes",
      features,
      result: {
        count: quakes.length,
        strongest_magnitude: strongest,
        window_days: days,
        quakes: quakes.slice(0, 10).map((q) => ({
          magnitude: q.mag,
          place: q.place,
          distance_km: Math.round(q.distKm),
          depth_km: Math.round(q.depthKm),
        })),
      },
      card: {
        kind: "earthquake",
        title: `${quakes.length} quakes · strongest M${strongest.toFixed(1)}`,
        subtitle: `Within ${radius} km · last ${days} days`,
        items,
      },
    };
  },
};

// --------------------------------------------------- EONET (disasters/fires) ---

interface EonetEvent {
  id: string;
  title: string;
  categories: { id: string; title: string }[];
  geometry: { date: string; type: string; coordinates: number[] | number[][][] }[];
}
interface EonetResponse {
  events: EonetEvent[];
}

/** Representative lat/lon from an EONET event's most recent geometry. */
function eonetPoint(ev: EonetEvent): { lat: number; lon: number; date: string } | null {
  const g = ev.geometry[ev.geometry.length - 1];
  if (!g) return null;
  if (g.type === "Point") {
    const [lon, lat] = g.coordinates as number[];
    return { lat, lon, date: g.date };
  }
  // Polygon: average the first ring's vertices for a rough centroid.
  const ring = (g.coordinates as number[][][])[0];
  if (!ring?.length) return null;
  const lon = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return { lat, lon, date: g.date };
}

async function fetchEonet(categories: string[], days: number): Promise<EonetEvent[]> {
  const url =
    "https://eonet.gsfc.nasa.gov/api/v3/events?" +
    new URLSearchParams({
      status: "open",
      days: String(days),
      category: categories.join(","),
    });
  const data = await fetchJSON<EonetResponse>(url);
  return data.events ?? [];
}

const DISASTER_CATEGORIES = [
  "floods",
  "severeStorms",
  "volcanoes",
  "landslides",
  "drought",
  "seaLakeIce",
];

const disastersLayer: Layer = {
  tool: {
    name: "get_disasters",
    description:
      "Active natural-disaster events near a location — floods, severe storms/cyclones, volcanoes, landslides, drought — from NASA EONET. Use for disasters, floods, hurricanes, volcanic activity, hazard alerts. Optional radius_km (default 2000).",
    input_schema: {
      type: "object",
      properties: {
        latitude: { type: "number" },
        longitude: { type: "number" },
        radius_km: { type: "number", description: "Search radius in km (default 2000)." },
      },
      required: ["latitude", "longitude"],
    },
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const radius = Number(input.radius_km) > 0 ? Number(input.radius_km) : 2000;
    const events = await fetchEonet(DISASTER_CATEGORIES, 60);
    const near = events
      .map((ev) => {
        const p = eonetPoint(ev);
        if (!p) return null;
        return {
          title: ev.title,
          category: ev.categories[0]?.title ?? "Event",
          lat: p.lat,
          lon: p.lon,
          distKm: haversineKm(lat, lon, p.lat, p.lon),
          date: p.date,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e != null && e.distKm <= radius)
      .sort((a, b) => a.distKm - b.distKm);

    if (near.length === 0) {
      return {
        source: "NASA EONET",
        result: { count: 0, note: `No active disaster events within ${radius} km.` },
        card: {
          kind: "disaster",
          title: "No active disaster alerts",
          note: `No open EONET events within ${radius} km.`,
        },
      };
    }
    const items: CardItem[] = near.slice(0, 6).map((e) => ({
      label: e.category,
      value: e.title,
      sub: `${distanceLabel(e.distKm)} · since ${e.date.slice(0, 10)}`,
      tone: "warn" as Tone,
    }));
    const features: MapFeature[] = near.slice(0, 30).map((e, i) => ({
      type: "point",
      id: `disaster-${i}`,
      kind: "disaster",
      lat: e.lat,
      lon: e.lon,
      label: e.category,
      description: `${e.title} · ${distanceLabel(e.distKm)}`,
      tone: "warn",
    }));
    return {
      source: "NASA EONET",
      features,
      result: { count: near.length, events: near.slice(0, 10) },
      card: {
        kind: "disaster",
        title: `${near.length} active disaster event${near.length > 1 ? "s" : ""} nearby`,
        subtitle: `Within ${radius} km`,
        items,
      },
    };
  },
};

// ---------------------------------------------------------------- wildfires ---

const wildfiresLayer: Layer = {
  tool: {
    name: "get_wildfires",
    description:
      "Active wildfires near a location from NASA EONET, plus a satellite count of fire/thermal hotspots when FIRMS is configured. Use for wildfires, fire, smoke source, burning. Optional radius_km (default 800).",
    input_schema: {
      type: "object",
      properties: {
        latitude: { type: "number" },
        longitude: { type: "number" },
        radius_km: { type: "number", description: "Search radius in km (default 800)." },
      },
      required: ["latitude", "longitude"],
    },
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const radius = Number(input.radius_km) > 0 ? Number(input.radius_km) : 800;

    const events = await fetchEonet(["wildfires"], 30);
    const near = events
      .map((ev) => {
        const p = eonetPoint(ev);
        if (!p) return null;
        return { title: ev.title, lat: p.lat, lon: p.lon, distKm: haversineKm(lat, lon, p.lat, p.lon), date: p.date };
      })
      .filter((e): e is NonNullable<typeof e> => e != null && e.distKm <= radius)
      .sort((a, b) => a.distKm - b.distKm);

    const hotspots = await firmsHotspotCount(lat, lon).catch(() => null);

    const metrics =
      hotspots != null
        ? [
            {
              label: "Hotspots (24h)",
              value: String(hotspots),
              tone: (hotspots > 0 ? "bad" : "good") as Tone,
              hint: "VIIRS thermal detections",
            },
            { label: "Named fires", value: String(near.length), tone: (near.length ? "warn" : "good") as Tone },
          ]
        : undefined;

    if (near.length === 0 && (hotspots == null || hotspots === 0)) {
      return {
        source: hotspots != null ? "NASA EONET + FIRMS" : "NASA EONET",
        result: { count: 0, hotspots, note: `No active wildfires within ${radius} km.` },
        card: {
          kind: "wildfire",
          title: "No active wildfires",
          metrics,
          note: `No EONET fire events within ${radius} km${hotspots != null ? " and no thermal hotspots in 24 h" : ""}.`,
        },
      };
    }

    const items: CardItem[] = near.slice(0, 6).map((e) => ({
      label: e.title,
      sub: `${distanceLabel(e.distKm)} · since ${e.date.slice(0, 10)}`,
      tone: "bad" as Tone,
    }));
    const features: MapFeature[] = near.slice(0, 30).map((e, i) => ({
      type: "point",
      id: `fire-${i}`,
      kind: "wildfire",
      lat: e.lat,
      lon: e.lon,
      label: e.title,
      description: `${distanceLabel(e.distKm)} · since ${e.date.slice(0, 10)}`,
      tone: "bad",
    }));
    return {
      source: hotspots != null ? "NASA EONET + FIRMS" : "NASA EONET",
      features,
      result: { count: near.length, hotspots_24h: hotspots, fires: near.slice(0, 10) },
      card: {
        kind: "wildfire",
        title: near.length ? `${near.length} active wildfire${near.length > 1 ? "s" : ""} nearby` : "Thermal hotspots detected",
        subtitle: `Within ${radius} km`,
        metrics,
        items: items.length ? items : undefined,
      },
    };
  },
};

/** Count VIIRS active-fire detections in the last 24h within ~1° box (needs FIRMS key). */
async function firmsHotspotCount(lat: number, lon: number): Promise<number | null> {
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) return null;
  const area = `${(lon - 0.6).toFixed(3)},${(lat - 0.6).toFixed(3)},${(lon + 0.6).toFixed(3)},${(lat + 0.6).toFixed(3)}`;
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_SNPP_NRT/${area}/1`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  const text = await res.text();
  const lines = text.trim().split("\n");
  return Math.max(0, lines.length - 1); // minus header row
}

// ------------------------------------------------------------- construction ---

interface OverpassElement {
  type: string;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
}
interface OverpassResponse {
  elements: OverpassElement[];
}

/** Public Overpass mirrors, tried in order — the main one is often saturated. */
const OVERPASS_ENDPOINTS = [
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

async function overpass(query: string): Promise<OverpassResponse> {
  let lastErr: unknown;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query),
        cache: "no-store",
        signal: AbortSignal.timeout(18_000),
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      return (await res.json()) as OverpassResponse;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("All Overpass mirrors failed");
}

const constructionLayer: Layer = {
  tool: {
    name: "get_construction",
    description:
      "Mapped construction zones and active building/roadwork sites within a few km of a location, from OpenStreetMap. Use for construction, building works, roadworks, development sites, 'is there construction near'. Optional radius_m (default 3000).",
    input_schema: {
      type: "object",
      properties: {
        latitude: { type: "number" },
        longitude: { type: "number" },
        radius_m: { type: "number", description: "Search radius in metres (default 3000)." },
      },
      required: ["latitude", "longitude"],
    },
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const radius = Number(input.radius_m) > 0 ? Number(input.radius_m) : 3000;
    const query = `[out:json][timeout:20];
(
  way["landuse"="construction"](around:${radius},${lat},${lon});
  way["building"="construction"](around:${radius},${lat},${lon});
  node["building"="construction"](around:${radius},${lat},${lon});
  way["highway"="construction"](around:${radius},${lat},${lon});
  way["construction"](around:${radius},${lat},${lon});
);
out tags center 60;`;

    try {
      const data = await overpass(query);
      const els = data.elements ?? [];

      const kinds = new Map<string, number>();
      const features: MapFeature[] = [];
      for (const el of els) {
        const t = el.tags ?? {};
        const label =
          t["highway"] === "construction"
            ? "Roadworks"
            : t["building"] === "construction"
              ? "Building under construction"
              : t["landuse"] === "construction"
                ? "Construction site"
                : t["construction"]
                  ? `Construction (${t["construction"]})`
                  : "Construction";
        kinds.set(label, (kinds.get(label) ?? 0) + 1);

        const pt = el.center ?? (el.lat != null && el.lon != null ? { lat: el.lat, lon: el.lon } : null);
        if (pt && features.length < 40) {
          features.push({
            type: "point",
            id: `construction-${features.length}`,
            kind: "construction",
            lat: pt.lat,
            lon: pt.lon,
            label,
            description: t["name"] ?? label,
            tone: "moderate",
          });
        }
      }

      if (els.length === 0) {
        return {
          source: "OpenStreetMap (Overpass)",
          result: { count: 0, note: `No mapped construction within ${radius} m.` },
          card: {
            kind: "construction",
            title: "No construction zones mapped",
            note: `No OSM construction features within ${radius} m. (Crowd-mapped — small sites may be missing.)`,
          },
        };
      }
      const items: CardItem[] = [...kinds.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([label, count]) => ({ label, value: `${count}×` }));
      return {
        source: "OpenStreetMap (Overpass)",
        features,
        result: { count: els.length, breakdown: Object.fromEntries(kinds) },
        card: {
          kind: "construction",
          title: `${els.length} construction features within ${(radius / 1000).toFixed(1)} km`,
          subtitle: "OpenStreetMap-mapped sites",
          items,
        },
      };
    } catch {
      return { result: { error: "OpenStreetMap construction query timed out or is rate-limited." } };
    }
  },
};

// --- helpers ---

function daysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function ago(ms: number): string {
  const h = (Date.now() - ms) / 3_600_000;
  if (h < 1) return `${Math.round(h * 60)} min ago`;
  if (h < 48) return `${Math.round(h)} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function quakeTone(mag: number): Tone {
  if (mag >= 6) return "bad";
  if (mag >= 4.5) return "warn";
  if (mag >= 3) return "moderate";
  return "neutral";
}

export const earthLayers: Layer[] = [
  vegetationLayer,
  earthquakesLayer,
  disastersLayer,
  wildfiresLayer,
  constructionLayer,
];
