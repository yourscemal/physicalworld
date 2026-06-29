import type Anthropic from "@anthropic-ai/sdk";

import { coreLayers } from "./core";
import { routeLayers } from "./route";
import { motionLayers } from "./motion";
import { spaceLayers } from "./space";
import { earthLayers } from "./earth";
import { changeLayers } from "./change";
import type { Layer } from "./types";

/**
 * The full set of queryable live-data layers. Adding a source is a one-line
 * change here plus its self-contained module.
 */
export const LAYERS: Layer[] = [
  ...coreLayers, // geocode, weather, air, satellite
  ...routeLayers, // plan_route — anchors two places for cross-route answers
  ...motionLayers, // flights, airspace, ships, traffic
  ...spaceLayers, // satellites overhead, track a specific satellite/station
  ...earthLayers, // vegetation, earthquakes, disasters, wildfires, construction
  ...changeLayers, // historical comparison
];

const BY_NAME = new Map(LAYERS.map((l) => [l.tool.name, l]));

export function getTools(): Anthropic.Tool[] {
  return LAYERS.map((l) => l.tool);
}

export function getLayer(name: string): Layer | undefined {
  return BY_NAME.get(name);
}
