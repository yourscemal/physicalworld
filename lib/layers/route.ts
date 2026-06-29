import { geocode } from "@/lib/providers/geocode";
import { haversineKm, bearingDeg, bearingLabel, greatCirclePath } from "@/lib/geo";
import type { DataCard, MapFeature, Metric } from "@/lib/types";

import { s, type Layer } from "./types";

/**
 * Anchor a journey between two places. This is the primitive behind cross-route
 * questions like "is it safe to fly cargo from Dubai to Mumbai" — it pins both
 * ends, draws the great-circle corridor, and hands Claude the origin,
 * destination AND mid-corridor coordinates so it can then fan weather / airspace
 * / hazard tools across the whole route, not just one point.
 */
const routeLayer: Layer = {
  tool: {
    name: "plan_route",
    description:
      "Anchor a journey between two named places (origin → destination) and draw the great-circle route on the globe. Use FIRST for any question spanning two locations — flying/shipping/driving from A to B, 'is it safe to fly cargo X to Y', distance/bearing between places, comparing two places. Returns origin, destination and the mid-route coordinate; then call get_weather / get_airspace / get_disasters / get_earthquakes at each of those points to assess the whole corridor. Replaces calling geocode_place twice.",
    input_schema: {
      type: "object",
      properties: {
        origin: { type: "string", description: "Start place, e.g. 'Dubai'." },
        destination: { type: "string", description: "End place, e.g. 'Mumbai'." },
        mode: {
          type: "string",
          enum: ["air", "sea", "land"],
          description: "Travel mode, for labelling. Default 'air'.",
        },
      },
      required: ["origin", "destination"],
    },
  },
  async execute(input, state) {
    const originQ = s(input, "origin");
    const destQ = s(input, "destination");
    const mode = (s(input, "mode") || "air").toLowerCase();

    const [origin, dest] = await Promise.all([geocode(originQ), geocode(destQ)]);
    if (!origin) return { result: { error: `Couldn't locate origin "${originQ}".` } };
    if (!dest) return { result: { error: `Couldn't locate destination "${destQ}".` } };

    // Record both ends so the run carries the full route for the UI and
    // downstream tools; the origin anchors the camera focus.
    if (!state.location) state.location = origin;
    if (!state.locations.some((l) => l.label === origin.label)) state.locations.push(origin);
    if (!state.locations.some((l) => l.label === dest.label)) state.locations.push(dest);

    const distKm = haversineKm(origin.latitude, origin.longitude, dest.latitude, dest.longitude);
    const brngDeg = bearingDeg(origin.latitude, origin.longitude, dest.latitude, dest.longitude);
    const brng = bearingLabel(origin.latitude, origin.longitude, dest.latitude, dest.longitude);
    const path = greatCirclePath(
      origin.latitude,
      origin.longitude,
      dest.latitude,
      dest.longitude,
    );
    const mid = path[Math.floor(path.length / 2)]; // [lon, lat]

    const verb = mode === "sea" ? "Sailing" : mode === "land" ? "Driving" : "Flying";
    const features: MapFeature[] = [
      {
        type: "point",
        id: "route-origin",
        kind: "place",
        lat: origin.latitude,
        lon: origin.longitude,
        label: origin.name,
        description: `Origin · ${origin.label}`,
        tone: "good",
      },
      {
        type: "point",
        id: "route-dest",
        kind: "place",
        lat: dest.latitude,
        lon: dest.longitude,
        label: dest.name,
        description: `Destination · ${dest.label}`,
        tone: "good",
      },
      {
        type: "line",
        id: "route-line",
        kind: "route",
        path,
        label: `${origin.name} → ${dest.name}`,
        tone: "moderate",
      },
    ];

    const metrics: Metric[] = [
      { label: "Distance", value: `${Math.round(distKm).toLocaleString()} km` },
      { label: "Bearing", value: `${Math.round(brngDeg)}° ${brng}` },
      { label: "Mode", value: verb.replace("ing", "") },
    ];

    const card: DataCard = {
      kind: "route",
      title: `${origin.name} → ${dest.name}`,
      subtitle: `${verb} · great-circle corridor`,
      metrics,
      note: "Check conditions at the origin, mid-route and destination to judge the whole corridor.",
    };

    return {
      source: "Open-Meteo Geocoding",
      focus: { lat: origin.latitude, lon: origin.longitude, label: origin.label },
      features,
      card,
      result: {
        origin: { name: origin.label, latitude: origin.latitude, longitude: origin.longitude },
        destination: { name: dest.label, latitude: dest.latitude, longitude: dest.longitude },
        mid_route: { latitude: mid[1], longitude: mid[0] },
        distance_km: Math.round(distKm),
        bearing_deg: Math.round(brngDeg),
        bearing: brng,
        mode,
        next: "Now call get_weather / get_airspace / get_disasters at origin, mid_route and destination to assess the corridor.",
      },
    };
  },
};

export const routeLayers: Layer[] = [routeLayer];
