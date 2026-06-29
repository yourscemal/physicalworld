import { satellitesOverhead, locateSatellite } from "@/lib/providers/satellites";
import type { CardItem, MapFeature } from "@/lib/types";

import { POINT_SCHEMA, n, s, type Layer } from "./types";

// ------------------------------------------------------ satellites overhead ---

const satellitesLayer: Layer = {
  tool: {
    name: "get_satellites",
    description:
      "Real tracked satellites currently above the horizon at a location right now (name, altitude, elevation above the horizon, orbital speed), propagated from live CelesTrak orbital elements. Use for 'what satellites are overhead', 'can I see the ISS from here', satellites passing over a place. Needs latitude/longitude (geocode first).",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");

    let sats;
    try {
      sats = await satellitesOverhead(lat, lon);
    } catch {
      return {
        source: "CelesTrak",
        result: { error: "Live satellite catalogue (CelesTrak) is unavailable right now." },
      };
    }

    if (sats.length === 0) {
      return {
        source: "CelesTrak",
        result: { count: 0, note: "No tracked satellites above ~10° elevation here right now." },
        card: {
          kind: "satellite",
          title: "No satellites overhead",
          note: "No catalogued visual satellites are above the horizon at this point right now.",
        },
      };
    }

    const top = sats.slice(0, 8);
    const items: CardItem[] = top.map((sat) => ({
      label: sat.name,
      value: `${Math.round(sat.elevationDeg)}° up`,
      sub: `${Math.round(sat.altitudeKm)} km · ${sat.speedKmS.toFixed(1)} km/s`,
    }));

    // Plot each overhead satellite at its sub-point and true altitude.
    const features: MapFeature[] = top.map((sat, i) => ({
      type: "point",
      id: `sat-${i}`,
      kind: "satellite",
      lat: sat.subLat,
      lon: sat.subLon,
      height: sat.altitudeKm * 1000,
      label: sat.name,
      description: `${Math.round(sat.elevationDeg)}° above horizon · ${Math.round(sat.altitudeKm)} km · ${sat.speedKmS.toFixed(1)} km/s`,
    }));

    return {
      source: "CelesTrak",
      features,
      result: {
        count: sats.length,
        overhead: top.map((sat) => ({
          name: sat.name,
          elevation_deg: Math.round(sat.elevationDeg),
          azimuth_deg: Math.round(sat.azimuthDeg),
          altitude_km: Math.round(sat.altitudeKm),
          range_km: Math.round(sat.rangeKm),
          speed_km_s: Math.round(sat.speedKmS * 10) / 10,
        })),
      },
      card: {
        kind: "satellite",
        title: `${sats.length} satellites overhead`,
        subtitle: "Above ~10° · live SGP4",
        items,
      },
    };
  },
};

// -------------------------------------------------------- track a satellite ---

const trackSatelliteLayer: Layer = {
  tool: {
    name: "track_satellite",
    description:
      "Locate a SPECIFIC satellite or space station anywhere in the world by name (e.g. 'ISS', 'Tiangong', 'Hubble', 'CSS') using live CelesTrak orbital elements, and pin its current sub-point on the globe. Use when the user names a particular satellite/station to find. Does not need a prior geocode.",
    input_schema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Satellite or station name / partial name, e.g. 'ISS', 'Hubble'.",
        },
      },
      required: ["name"],
    },
  },
  async execute(input) {
    const query = s(input, "name");
    if (!query) return { result: { error: "No satellite name provided." } };

    let fix;
    try {
      fix = await locateSatellite(query);
    } catch {
      return {
        source: "CelesTrak",
        result: { error: "Live satellite catalogue (CelesTrak) is unavailable right now." },
      };
    }
    if (!fix) {
      return {
        source: "CelesTrak",
        result: { error: `No tracked satellite matching "${query}" in the visual/stations catalogue.` },
      };
    }

    return {
      source: "CelesTrak",
      focus: { lat: fix.subLat, lon: fix.subLon, label: fix.name },
      features: [
        {
          type: "point",
          id: `track-sat-${fix.name}`,
          kind: "satellite",
          lat: fix.subLat,
          lon: fix.subLon,
          height: fix.altitudeKm * 1000,
          label: fix.name,
          description: `${Math.round(fix.altitudeKm)} km altitude · ${fix.speedKmS.toFixed(1)} km/s · live SGP4`,
          tone: "good",
        },
      ],
      result: {
        name: fix.name,
        sub_latitude: Math.round(fix.subLat * 100) / 100,
        sub_longitude: Math.round(fix.subLon * 100) / 100,
        altitude_km: Math.round(fix.altitudeKm),
        speed_km_s: Math.round(fix.speedKmS * 10) / 10,
      },
      card: {
        kind: "satellite",
        title: `Tracking ${fix.name}`,
        subtitle: "Live orbital position",
        metrics: [
          { label: "Altitude", value: `${Math.round(fix.altitudeKm).toLocaleString()} km` },
          { label: "Speed", value: `${fix.speedKmS.toFixed(1)} km/s` },
          { label: "Sub-point", value: `${fix.subLat.toFixed(2)}, ${fix.subLon.toFixed(2)}` },
        ],
      },
    };
  },
};

export const spaceLayers: Layer[] = [satellitesLayer, trackSatelliteLayer];
