import { fetchJSON } from "@/lib/http";
import { haversineKm, distanceLabel } from "@/lib/geo";
import { fetchOpenSkyStates } from "@/lib/providers/opensky";
import { getVesselsNear } from "@/lib/providers/ais";
import type { CardItem, DataCard, MapFeature, Metric, Tone } from "@/lib/types";

import { POINT_SCHEMA, n, s, type Layer } from "./types";

// ---------------------------------------------------------------- flights ---

const flightsLayer: Layer = {
  tool: {
    name: "get_flights",
    description:
      "Live aircraft currently in the sky over a location (callsign, country, altitude, ground speed, heading), from ADS-B data. Use for 'what's flying over', air traffic, planes overhead.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const d = 0.6;

    try {
      const states = await fetchOpenSkyStates({
        lamin: lat - d,
        lamax: lat + d,
        lomin: lon - d,
        lomax: lon + d,
      });
      const flights = states
        .filter((f) => !f.onGround && f.lat != null && f.lon != null)
        .map((f) => ({
          ...f,
          callsign: f.callsign === "—" ? "(no callsign)" : f.callsign,
          distKm: haversineKm(lat, lon, f.lat as number, f.lon as number),
        }))
        .sort((a, b) => a.distKm - b.distKm);

      if (flights.length === 0) {
        return {
          source: "OpenSky Network",
          result: { count: 0, note: "No airborne aircraft in this area right now." },
          card: {
            kind: "flights",
            title: "No aircraft overhead",
            note: "No airborne ADS-B contacts in a ~130 km box right now.",
          },
        };
      }

      const top = flights.slice(0, 6);
      const items: CardItem[] = top.map((f) => ({
        label: f.callsign,
        value: f.altM != null ? `${Math.round(f.altM).toLocaleString()} m` : "—",
        sub: `${f.country} · ${f.speedMs != null ? Math.round(f.speedMs * 3.6) : "?"} km/h · ${distanceLabel(f.distKm)}`,
      }));

      const features: MapFeature[] = flights.slice(0, 40).map((f, i) => ({
        type: "point",
        id: `flight-${i}`,
        kind: "flights",
        lat: f.lat as number,
        lon: f.lon as number,
        height: f.altM ?? 10_000,
        label: f.callsign,
        description: `${f.country} · ${f.speedMs != null ? Math.round(f.speedMs * 3.6) : "?"} km/h · ${f.altM != null ? Math.round(f.altM) + " m" : "alt n/a"}`,
        speedKmh: f.speedMs != null ? f.speedMs * 3.6 : undefined,
        headingDeg: f.headingDeg ?? undefined,
      }));

      return {
        source: "OpenSky Network",
        features,
        result: {
          count: flights.length,
          aircraft: top.map((f) => ({
            callsign: f.callsign,
            country: f.country,
            altitude_m: f.altM,
            ground_speed_kmh: f.speedMs != null ? Math.round(f.speedMs * 3.6) : null,
            distance_km: Math.round(f.distKm),
          })),
        },
        card: {
          kind: "flights",
          title: `${flights.length} aircraft overhead`,
          subtitle: "Live ADS-B, ~130 km box",
          items,
        },
      };
    } catch {
      return {
        source: "OpenSky Network",
        result: {
          error:
            "OpenSky live feed is unavailable or rate-limited right now (anonymous access is throttled).",
        },
      };
    }
  },
};

// ----------------------------------------------------- track a flight ---

const trackFlightLayer: Layer = {
  tool: {
    name: "track_flight",
    description:
      "Locate a SPECIFIC aircraft anywhere in the world by its callsign / flight number (e.g. 'QTR36A', 'BA117', 'UAE9863') using live ADS-B, and pin it on the globe. Use when the user names a particular flight to monitor or track, rather than asking what's flying over a place. Does not need a prior geocode.",
    input_schema: {
      type: "object",
      properties: {
        callsign: {
          type: "string",
          description: "The flight callsign / number to find, e.g. 'QTR36A'.",
        },
      },
      required: ["callsign"],
    },
  },
  async execute(input) {
    const wanted = s(input, "callsign").toUpperCase().replace(/\s+/g, "");
    if (!wanted) return { result: { error: "No callsign provided." } };

    let states;
    try {
      states = await fetchOpenSkyStates(); // global — the flight could be anywhere
    } catch {
      return {
        source: "OpenSky Network",
        result: { error: "OpenSky live feed is unavailable or rate-limited right now." },
      };
    }

    const match = states.find(
      (f) =>
        f.callsign.toUpperCase().replace(/\s+/g, "") === wanted &&
        f.lat != null &&
        f.lon != null,
    );
    if (!match) {
      return {
        source: "OpenSky Network",
        result: {
          error: `Flight ${wanted} is not currently visible in live ADS-B — it may be on the ground, not yet airborne, or outside coverage.`,
        },
      };
    }

    const lat = match.lat as number;
    const lon = match.lon as number;
    const speedKmh = match.speedMs != null ? match.speedMs * 3.6 : undefined;

    return {
      source: "OpenSky Network",
      focus: { lat, lon, label: `Flight ${wanted}` },
      features: [
        {
          type: "point",
          id: `track-${wanted}`,
          kind: "flights",
          lat,
          lon,
          height: match.altM ?? 10_000,
          label: wanted,
          description: `${match.country} · ${speedKmh != null ? Math.round(speedKmh) + " km/h" : "?"} · ${match.altM != null ? Math.round(match.altM) + " m" : "alt n/a"}`,
          speedKmh,
          headingDeg: match.headingDeg ?? undefined,
          tone: "good",
        },
      ],
      result: {
        callsign: wanted,
        origin_country: match.country,
        latitude: lat,
        longitude: lon,
        altitude_m: match.altM,
        ground_speed_kmh: speedKmh != null ? Math.round(speedKmh) : null,
        heading_deg: match.headingDeg,
      },
      card: {
        kind: "flights",
        title: `Tracking ${wanted}`,
        subtitle: "Live ADS-B position",
        metrics: [
          {
            label: "Altitude",
            value: match.altM != null ? `${Math.round(match.altM).toLocaleString()} m` : "—",
          },
          {
            label: "Ground speed",
            value: speedKmh != null ? `${Math.round(speedKmh)} km/h` : "—",
          },
          {
            label: "Heading",
            value: match.headingDeg != null ? `${Math.round(match.headingDeg)}°` : "—",
          },
          { label: "Position", value: `${lat.toFixed(2)}, ${lon.toFixed(2)}` },
        ],
      },
    };
  },
};

// ------------------------------------------------------------------ ships ---

const shipsLayer: Layer = {
  tool: {
    name: "get_ships",
    description:
      "Live ship/vessel positions (name, speed, course) near a coastal or maritime location, from AIS data. Use for harbours, ports, shipping lanes, 'boats near'. Requires the AISStream feed to be configured.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const key = process.env.AISSTREAM_API_KEY;

    if (!key) {
      return {
        result: {
          error:
            "Ship positions require a free AISStream API key (set AISSTREAM_API_KEY). Live AIS is not configured on this server.",
        },
      };
    }

    try {
      const ships = await getVesselsNear(lat, lon, key);
      if (ships.length === 0) {
        return {
          source: "AISStream",
          result: { count: 0, note: "No vessels reported in this area in the sampling window." },
          card: { kind: "ships", title: "No vessels detected", note: "No AIS position reports in the sampled window." },
        };
      }
      const items: CardItem[] = ships.slice(0, 6).map((shp) => ({
        label: shp.name,
        value: shp.sog != null ? `${shp.sog.toFixed(1)} kn` : "moored",
        sub: distanceLabel(shp.distKm),
      }));
      const features: MapFeature[] = ships.slice(0, 40).map((shp, i) => ({
        type: "point",
        id: `ship-${i}`,
        kind: "ships",
        lat: shp.lat,
        lon: shp.lon,
        label: shp.name,
        description: `${shp.sog != null ? shp.sog.toFixed(1) + " kn" : "moored"} · ${distanceLabel(shp.distKm)}`,
        speedKmh: shp.sog != null ? shp.sog * 1.852 : undefined,
        headingDeg: shp.cog ?? undefined,
      }));
      return {
        source: "AISStream",
        features,
        result: { count: ships.length, vessels: ships.slice(0, 8) },
        card: {
          kind: "ships",
          title: `${ships.length} vessels nearby`,
          subtitle: "Live AIS",
          items,
        },
      };
    } catch (err) {
      return {
        result: {
          error: `AIS feed error: ${err instanceof Error ? err.message : "unknown"}.`,
        },
      };
    }
  },
};

// --------------------------------------------------------------- airspace ---

const airspaceLayer: Layer = {
  tool: {
    name: "get_airspace",
    description:
      "Assess how busy the airspace is over a location or route waypoint — live aircraft density and congestion level from ADS-B, over a wide (~330 km) box. Use for 'how congested is the airspace', flight congestion along a route, or as one input to 'is it safe/clear to fly X to Y'. This measures live traffic density, not regulatory restrictions or NOTAMs. Optional radius_km (default 165).",
    input_schema: {
      type: "object",
      properties: {
        latitude: { type: "number" },
        longitude: { type: "number" },
        radius_km: { type: "number", description: "Half-box size in km (default 165)." },
      },
      required: ["latitude", "longitude"],
    },
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const radiusKm = Number(input.radius_km) > 0 ? Number(input.radius_km) : 165;
    const d = Math.min(3, Math.max(0.5, radiusKm / 111)); // km -> degrees, clamped

    let states;
    try {
      states = await fetchOpenSkyStates({
        lamin: lat - d,
        lamax: lat + d,
        lomin: lon - d,
        lomax: lon + d,
      });
    } catch {
      return {
        source: "OpenSky Network",
        result: {
          error: "OpenSky live feed is unavailable or rate-limited right now (anonymous access is throttled).",
        },
      };
    }

    const airborne = states.filter((f) => !f.onGround && f.lat != null && f.lon != null);
    const count = airborne.length;
    // Aircraft per 10,000 km² — a comparable density regardless of box size.
    const areaKm2 = (2 * d * 111) ** 2;
    const density = (count / areaKm2) * 10_000;

    const level =
      count === 0 ? "Clear" : density < 2 ? "Light" : density < 6 ? "Moderate" : density < 12 ? "Busy" : "Congested";
    const tone: Tone =
      count === 0 ? "good" : density < 2 ? "good" : density < 6 ? "moderate" : density < 12 ? "warn" : "bad";

    // A few representative high climbers/descenders give the corridor texture.
    const sample = airborne
      .map((f) => ({ ...f, distKm: haversineKm(lat, lon, f.lat as number, f.lon as number) }))
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 5);

    const metrics: Metric[] = [
      { label: "Congestion", value: level, tone },
      { label: "Aircraft", value: String(count) },
      { label: "Density", value: `${density.toFixed(1)} /10⁴km²`, hint: "airborne aircraft per 10,000 km²" },
    ];

    const features: MapFeature[] = [
      {
        type: "point",
        id: "airspace",
        kind: "airspace",
        lat,
        lon,
        label: `Airspace — ${level}`,
        description: `${count} aircraft airborne in a ~${Math.round(2 * d * 111)} km box · ${density.toFixed(1)} /10⁴km²`,
        tone,
      },
    ];

    return {
      source: "OpenSky Network",
      features,
      result: {
        congestion: level,
        aircraft_count: count,
        density_per_10000_km2: Math.round(density * 10) / 10,
        box_km: Math.round(2 * d * 111),
        nearest: sample.map((f) => ({
          callsign: f.callsign === "—" ? "(no callsign)" : f.callsign,
          altitude_m: f.altM,
          ground_speed_kmh: f.speedMs != null ? Math.round(f.speedMs * 3.6) : null,
        })),
        note: "Live traffic density only — not airspace restrictions, NOTAMs or weather.",
      },
      card: {
        kind: "airspace",
        title: `Airspace — ${level}`,
        subtitle: `Live ADS-B · ~${Math.round(2 * d * 111)} km box`,
        metrics,
      },
    };
  },
};

// ---------------------------------------------------------------- traffic ---

interface TomTomFlow {
  flowSegmentData?: {
    currentSpeed: number;
    freeFlowSpeed: number;
    currentTravelTime: number;
    freeFlowTravelTime: number;
    confidence: number;
    roadClosure: boolean;
    frc: string;
  };
}

const trafficLayer: Layer = {
  tool: {
    name: "get_traffic",
    description:
      "Live road traffic congestion at a point: current vs free-flow speed, delay, and whether the road is closed. Use for traffic, congestion, commute, 'is the road busy'. Requires TomTom to be configured.",
    input_schema: POINT_SCHEMA,
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const key = process.env.TOMTOM_API_KEY;
    if (!key) {
      return {
        result: {
          error:
            "Traffic congestion requires a free TomTom API key (set TOMTOM_API_KEY). Live traffic is not configured on this server.",
        },
      };
    }
    try {
      const url =
        "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?" +
        new URLSearchParams({ point: `${lat},${lon}`, unit: "KMPH", key });
      const data = await fetchJSON<TomTomFlow>(url, { timeoutMs: 9000 });
      const f = data.flowSegmentData;
      if (!f) return { result: { error: "No road segment found at this point." } };

      const ratio = f.freeFlowSpeed > 0 ? f.currentSpeed / f.freeFlowSpeed : 1;
      const delaySec = Math.max(0, f.currentTravelTime - f.freeFlowTravelTime);
      const level =
        f.roadClosure ? "Closed" : ratio > 0.85 ? "Free-flowing" : ratio > 0.6 ? "Moderate" : ratio > 0.35 ? "Heavy" : "Severe";
      const tone: Tone = f.roadClosure || ratio <= 0.35 ? "bad" : ratio <= 0.6 ? "warn" : ratio <= 0.85 ? "moderate" : "good";

      return {
        source: "TomTom Traffic",
        result: {
          congestion: level,
          current_speed_kmh: f.currentSpeed,
          free_flow_speed_kmh: f.freeFlowSpeed,
          delay_seconds: Math.round(delaySec),
          road_closed: f.roadClosure,
        },
        features: [
          {
            type: "point",
            id: "traffic",
            kind: "traffic",
            lat,
            lon,
            label: `Traffic — ${level}`,
            description: `${Math.round(f.currentSpeed)} of ${Math.round(f.freeFlowSpeed)} km/h free-flow`,
            tone,
          },
        ],
        card: {
          kind: "traffic",
          title: `Traffic — ${level}`,
          metrics: [
            { label: "Current speed", value: `${Math.round(f.currentSpeed)} km/h`, tone },
            { label: "Free-flow", value: `${Math.round(f.freeFlowSpeed)} km/h` },
            { label: "Delay", value: `${Math.round(delaySec)} s`, tone: delaySec > 60 ? "warn" : "neutral" },
            { label: "Confidence", value: `${Math.round(f.confidence * 100)}%` },
          ],
        },
      };
    } catch {
      return { result: { error: "TomTom traffic feed is unavailable right now." } };
    }
  },
};

export const motionLayers: Layer[] = [
  flightsLayer,
  trackFlightLayer,
  airspaceLayer,
  shipsLayer,
  trafficLayer,
];
