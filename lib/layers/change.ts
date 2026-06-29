import {
  buildGibsSnapshot,
  defaultImageryDate,
  defaultNdviDate,
  type GibsLayerKey,
} from "@/lib/providers/satellite";
import type { CardImage, DataCard } from "@/lib/types";

import { n, s, type Layer } from "./types";

const LAYER_MAP: Record<string, { key: GibsLayerKey; label: string }> = {
  satellite: { key: "truecolor", label: "True-colour" },
  truecolor: { key: "truecolor", label: "True-colour" },
  vegetation: { key: "ndvi", label: "Vegetation (NDVI)" },
  ndvi: { key: "ndvi", label: "Vegetation (NDVI)" },
  // Bands 7-2-1 makes burn scars, floods/water and snow stand out over time.
  burnscar: { key: "burnscar", label: "Burn scar / water" },
  fire: { key: "burnscar", label: "Burn scar / water" },
  flood: { key: "burnscar", label: "Burn scar / water" },
};

const changeLayer: Layer = {
  tool: {
    name: "compare_change",
    description:
      "Compare how a place looked at two points in time using satellite imagery — for change detection (urban growth, deforestation, flooding, burn scars, crop/vegetation change, snow). Provide an imagery layer and two dates. For numeric layers (earthquakes), instead call that layer twice with different look-back windows.",
    input_schema: {
      type: "object",
      properties: {
        latitude: { type: "number" },
        longitude: { type: "number" },
        layer: {
          type: "string",
          enum: ["satellite", "vegetation", "burnscar", "fire", "flood"],
          description:
            "Which imagery to compare. 'vegetation' = NDVI crop/greenness; 'burnscar'/'fire'/'flood' = bands 7-2-1 (burn scars & water); 'satellite' = true colour.",
        },
        date_before: { type: "string", description: "Earlier date, YYYY-MM-DD." },
        date_after: { type: "string", description: "Later date, YYYY-MM-DD (default: yesterday)." },
      },
      required: ["latitude", "longitude", "layer"],
    },
  },
  async execute(input) {
    const lat = n(input, "latitude");
    const lon = n(input, "longitude");
    const choice = LAYER_MAP[s(input, "layer").toLowerCase()] ?? LAYER_MAP.satellite;

    // NDVI composites lag, so default its "after" date further back.
    const fallbackAfter = choice.key === "ndvi" ? defaultNdviDate() : defaultImageryDate();
    const dateAfter = s(input, "date_after") || fallbackAfter;
    const dateBefore = s(input, "date_before") || oneYearBefore(dateAfter);

    const before = buildGibsSnapshot(lat, lon, { layer: choice.key, date: dateBefore, spanDeg: 3.5 });
    const after = buildGibsSnapshot(lat, lon, { layer: choice.key, date: dateAfter, spanDeg: 3.5 });

    const images: CardImage[] = [
      { url: before.imageUrl, caption: `Before · ${dateBefore}` },
      { url: after.imageUrl, caption: `After · ${dateAfter}` },
    ];
    const card: DataCard = {
      kind: "compare",
      title: `${choice.label} — change over time`,
      subtitle: `${dateBefore} → ${dateAfter}`,
      images,
      note: "Same area, two dates. Compare the panels to spot change; imagery is cloud-dependent on each date.",
    };
    const [minLat, minLon, maxLat, maxLon] = after.bbox;
    return {
      source: "NASA GIBS (historical)",
      features: [
        {
          type: "overlay",
          id: "compare-after",
          kind: "compare",
          west: minLon,
          south: minLat,
          east: maxLon,
          north: maxLat,
          imageUrl: after.imageUrl,
          label: `${choice.label} · ${dateAfter}`,
        },
      ],
      result: {
        layer: choice.label,
        date_before: dateBefore,
        date_after: dateAfter,
        note: "Two satellite snapshots returned for side-by-side visual comparison.",
      },
      card,
    };
  },
};

function oneYearBefore(date: string): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString().slice(0, 10);
}

export const changeLayers: Layer[] = [changeLayer];
