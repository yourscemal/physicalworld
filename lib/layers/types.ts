import type Anthropic from "@anthropic-ai/sdk";

import type { DataCard, GeoLocation, MapFeature, MapFocus } from "@/lib/types";

/** Mutable state threaded through a single agent run. */
export interface RunState {
  /** Primary anchor — the first place resolved (drives the default camera focus). */
  location: GeoLocation | null;
  /** Every place resolved this run, in order, for cross-location/route answers. */
  locations: GeoLocation[];
}

export interface ToolOutcome {
  /** JSON payload returned to Claude as the tool_result. */
  result: Record<string, unknown>;
  /** UI card(s) to render for this layer, if any. */
  card?: DataCard | DataCard[] | null;
  /** Geo features for the globe to plot. */
  features?: MapFeature[];
  /** Camera target — set by geocode to anchor the fly-to. */
  focus?: MapFocus;
  /** Attribution label, recorded when real data was returned. */
  source?: string;
}

/**
 * A queryable live-data layer. Each layer bundles its Claude tool definition,
 * the fetch/execute logic, and the card it renders — so adding a new source is
 * one self-contained module registered in `registry.ts`.
 */
export interface Layer {
  tool: Anthropic.Tool;
  execute(
    input: Record<string, unknown>,
    state: RunState,
  ): Promise<ToolOutcome>;
}

/** Standard lat/lon tool schema shared by point-query layers. */
export const POINT_SCHEMA: Anthropic.Tool.InputSchema = {
  type: "object",
  properties: {
    latitude: { type: "number" },
    longitude: { type: "number" },
  },
  required: ["latitude", "longitude"],
};

export function n(input: Record<string, unknown>, key: string): number {
  return Number(input[key]);
}

export function s(input: Record<string, unknown>, key: string): string {
  return String(input[key] ?? "");
}
