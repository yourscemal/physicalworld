import { geocode } from "@/lib/providers/geocode";
import { getWeather } from "@/lib/providers/weather";
import { getAirQuality, aqiCategory } from "@/lib/providers/airquality";
import { getSatelliteSnapshot } from "@/lib/providers/satellite";
import type { DataCard, Metric, Tone } from "@/lib/types";

import { POINT_SCHEMA, n, s, type Layer } from "./types";

const geocodeLayer: Layer = {
  tool: {
    name: "geocode_place",
    description:
      "Resolve a free-text place name (city, landmark, region, country) to latitude/longitude. ALWAYS call this first to locate the place the user asked about; pass its coordinates to the other tools.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Place to look up, e.g. 'Kyoto', 'Mount Etna'.",
        },
      },
      required: ["query"],
    },
  },
  async execute(input, state) {
    const loc = await geocode(s(input, "query"));
    if (!loc) return { result: { error: "No matching place found." } };
    // First place anchors the camera; every place is recorded so cross-location
    // and route questions ("Dubai to Mumbai") keep all ends on the globe.
    if (!state.location) state.location = loc;
    state.locations.push(loc);
    const idx = state.locations.length - 1;
    return {
      source: "Open-Meteo Geocoding",
      result: { location: loc },
      // Only the first place sets focus, so a second geocode doesn't yank the
      // camera off the pair the user is comparing.
      focus: idx === 0 ? { lat: loc.latitude, lon: loc.longitude, label: loc.label } : undefined,
      features: [
        {
          type: "point",
          id: `place-${idx}`,
          kind: "place",
          lat: loc.latitude,
          lon: loc.longitude,
          label: loc.name,
          description: loc.label,
          tone: "good",
        },
      ],
      card: {
        kind: "place",
        title: loc.label,
        subtitle: loc.timezone ? `Timezone ${loc.timezone}` : undefined,
        metrics: [
          { label: "Latitude", value: `${loc.latitude.toFixed(3)}°` },
          { label: "Longitude", value: `${loc.longitude.toFixed(3)}°` },
          ...(loc.elevation != null
            ? [{ label: "Elevation", value: `${Math.round(loc.elevation)} m` }]
            : []),
        ],
      },
    };
  },
};

const weatherLayer: Layer = {
  tool: {
    name: "get_weather",
    description:
      "Current conditions plus a 3-day forecast (temperature, feels-like, humidity, precipitation, wind, gusts, cloud cover, sunrise/sunset) for coordinates.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const w = await getWeather(n(input, "latitude"), n(input, "longitude"));
    const today = w.daily[0];
    const metrics: Metric[] = [
      { label: "Temperature", value: `${Math.round(w.temperatureC)}°C` },
      { label: "Feels like", value: `${Math.round(w.apparentC)}°C` },
      {
        label: "Wind",
        value: `${Math.round(w.windKph)} km/h`,
        hint: `gusts ${Math.round(w.windGustKph)} km/h`,
        tone: w.windKph > 50 ? "warn" : "neutral",
      },
      { label: "Humidity", value: `${w.humidity}%` },
      { label: "Cloud cover", value: `${w.cloudCover}%` },
      {
        label: "Precip (now)",
        value: `${w.precipitationMm} mm`,
        tone: w.precipitationMm > 0 ? "moderate" : "good",
      },
    ];
    const card: DataCard = {
      kind: "weather",
      title: w.conditionText,
      subtitle: w.isDay ? "Daytime" : "Night",
      metrics,
      note: today
        ? `Today ${Math.round(today.minC)}–${Math.round(today.maxC)}°C · ${today.conditionText} · sunrise ${hm(today.sunrise)}, sunset ${hm(today.sunset)}`
        : undefined,
    };
    return { source: "Open-Meteo Weather", result: { weather: w }, card };
  },
};

const airLayer: Layer = {
  tool: {
    name: "get_air_quality",
    description:
      "Current air quality for coordinates: US & European AQI, PM2.5, PM10, NO2, O3, SO2, CO, and UV index.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const a = await getAirQuality(n(input, "latitude"), n(input, "longitude"));
    const metrics: Metric[] = [
      {
        label: "US AQI",
        value: a.usAqi != null ? String(a.usAqi) : "—",
        tone: aqiTone(a.usAqi),
        hint: aqiCategory(a.usAqi),
      },
      ...numMetric("PM2.5", a.pm25, "µg/m³"),
      ...numMetric("PM10", a.pm10, "µg/m³"),
      ...numMetric("Ozone", a.o3, "µg/m³"),
      ...numMetric("NO₂", a.no2, "µg/m³"),
      ...numMetric(
        "UV index",
        a.uvIndex,
        "",
        a.uvIndex != null && a.uvIndex >= 6 ? "warn" : "good",
      ),
    ];
    return {
      source: "Open-Meteo Air Quality (CAMS)",
      result: { air_quality: a },
      card: { kind: "air", title: `Air quality — ${a.category}`, metrics },
    };
  },
};

const satelliteLayer: Layer = {
  tool: {
    name: "get_satellite_image",
    description:
      "Near-real-time true-colour satellite snapshot (NASA MODIS) centred on coordinates. Use for how a place looks from space, cloud cover, snow or smoke.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input, state) {
    const snap = getSatelliteSnapshot(n(input, "latitude"), n(input, "longitude"));
    const card: DataCard | null = state.location
      ? {
          kind: "satellite",
          title: "Satellite view",
          subtitle: `NASA MODIS true-colour · ${snap.date}`,
          imageUrl: snap.imageUrl,
          note: "Near-real-time global mosaic; clouds and smoke appear as they are.",
        }
      : null;
    const [minLat, minLon, maxLat, maxLon] = snap.bbox;
    return {
      source: "NASA GIBS / MODIS Terra",
      result: { satellite: { layer: snap.layer, date: snap.date, available: true } },
      features: [
        {
          type: "overlay",
          id: "satellite",
          kind: "satellite",
          west: minLon,
          south: minLat,
          east: maxLon,
          north: maxLat,
          imageUrl: snap.imageUrl,
          label: `Satellite · ${snap.date}`,
        },
      ],
      card,
    };
  },
};

// --- shared formatting helpers (also used by other layer modules) ---

export function numMetric(
  label: string,
  value: number | null,
  unit: string,
  tone?: Tone,
): Metric[] {
  if (value == null) return [];
  const rounded = Math.round(value * 10) / 10;
  return [{ label, value: unit ? `${rounded} ${unit}` : String(rounded), tone }];
}

function aqiTone(usAqi: number | null): Tone {
  if (usAqi == null) return "neutral";
  if (usAqi <= 50) return "good";
  if (usAqi <= 100) return "moderate";
  if (usAqi <= 150) return "warn";
  return "bad";
}

function hm(iso: string): string {
  return (iso.split("T")[1] ?? "").slice(0, 5);
}

export const coreLayers: Layer[] = [
  geocodeLayer,
  weatherLayer,
  airLayer,
  satelliteLayer,
];
