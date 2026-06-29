import Anthropic from "@anthropic-ai/sdk";

import { getTools, getLayer } from "@/lib/layers/registry";
import type { RunState } from "@/lib/layers/types";
import type { DataCard, GeoLocation, MapFeature, MapFocus } from "@/lib/types";

const MODEL = process.env.CLAUDE_MODEL || "claude-haiku-4-5-20251001";

/** Everything the orchestrator produced while answering. */
export interface AgentRun {
  answer: string;
  location: GeoLocation | null;
  locations: GeoLocation[];
  cards: DataCard[];
  features: MapFeature[];
  focus: MapFocus | null;
  sources: string[];
}

const SYSTEM_PROMPT = `You are PhysicalWorld — a real-time question-answering engine for any location on Earth. Think "Googling the physical world": the user asks a natural-language question about a place, and you answer it by consulting LIVE data through your tools.

You can see, for any coordinates:
- Weather & forecast, air quality / UV (get_weather, get_air_quality)
- True-colour satellite imagery (get_satellite_image) and vegetation/crop health via NDVI (get_vegetation)
- Live aircraft overhead (get_flights), a specific flight tracked worldwide by callsign (track_flight), airspace congestion / traffic density (get_airspace), ship/vessel positions (get_ships), road traffic congestion (get_traffic)
- Satellites currently above a place (get_satellites) and a specific satellite or space station tracked worldwide by name (track_satellite — e.g. ISS, Tiangong/CSS, Hubble)
- Earthquakes (get_earthquakes), active disasters & floods (get_disasters), wildfires & thermal hotspots (get_wildfires)
- Mapped construction/roadwork zones (get_construction)
- A journey between two places (plan_route) and historical change between two dates (compare_change)

Workflow:
1. Anchor the place(s) FIRST.
   - Single place: call geocode_place to resolve coordinates — even if you think you know them — so the place is anchored and attributed. If no place is stated, infer the most likely one and say so.
   - Two places / a journey (A to B, "fly/ship/drive from X to Y", "between X and Y", comparing two places): call plan_route(origin, destination) instead. It anchors both ends, draws the route, and returns origin, destination AND mid_route coordinates.
   - EXCEPTION: when the user names a specific flight to track (e.g. "track flight QTR36A"), skip geocoding and call track_flight directly.
   Reuse the returned coordinates for every other tool.
2. CROSS-LAYER is the point: a question often spans several layers — answer it by calling EVERY relevant tool, in parallel, then weighing them together. Map intent to tools, e.g. "planes over X" -> get_flights; "how busy is the airspace" -> get_airspace; "ships near the port" -> get_ships; "satellites overhead / can I see the ISS" -> get_satellites; "where is the ISS / Hubble / Tiangong" -> track_satellite; "is traffic bad" -> get_traffic; "how are the crops" -> get_vegetation; "any earthquakes/fires/floods/disasters" -> the matching hazard tool; "construction near" -> get_construction; "how has X changed since <year>" -> compare_change.
   - For a compound judgement like "is it safe to fly cargo from Dubai to Mumbai right now": plan_route(Dubai, Mumbai), then call get_weather + get_airspace + get_disasters (and get_earthquakes if relevant) at the origin, the mid_route point AND the destination — in parallel — and synthesize ONE verdict across all of them.
   - Don't stop at one layer when the question implies several; the differentiator is combining weather + airspace + hazards + destination conditions into a single answer.
3. Synthesize a direct, confident answer. Lead with the actual answer/verdict in sentence one, then 2-5 supporting sentences with concrete numbers and units, naming the worst link in a route. Interpret — don't dump. For "good day for a run" weigh temp, wind, precip, AQI and UV, then give a verdict.

Rules:
- Ground every claim in tool data you actually fetched. Never invent numbers, flights, ships, quakes or events.
- If a tool returns an error or "not configured" (e.g. ships/traffic needing a key), briefly say that layer wasn't available and answer with what you do have.
- Keep it tight and readable: lead with a direct answer, then detail. You may use **bold** for key figures and short "- " bullet lists when listing several items (flights, quakes, events); avoid markdown headings.
- Always include °C / km/h where relevant and name the place you resolved.
- For change/comparison questions, describe what to look for between the two panels; you cannot see the images, so guide the user rather than asserting specific pixel changes.`;

/**
 * Run the agentic loop: Claude calls layer tools against live providers until it
 * has what it needs, then writes the final answer. Every layer's card is
 * captured in tool-call order for the UI.
 */
export async function runAgent(question: string): Promise<AgentRun> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const tools = getTools();
  const state: RunState = { location: null, locations: [] };

  const run: AgentRun = {
    answer: "",
    location: null,
    locations: [],
    cards: [],
    features: [],
    focus: null,
    sources: [],
  };
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: question },
  ];

  // Bound the loop so a misbehaving model can't spin forever.
  for (let step = 0; step < 8; step++) {
    const response = await client.messages.create({
      model: MODEL,
      // Cross-layer/route answers weigh several sources, so allow a roomier
      // synthesis than a single-layer reply needs.
      max_tokens: 1500,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      run.answer = textOf(response.content).trim();
      break;
    }

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      const layer = getLayer(block.name);

      if (!layer) {
        console.error(`[agent] unknown tool requested: ${block.name}`);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify({ error: `Unknown tool: ${block.name}` }),
          is_error: true,
        });
        continue;
      }

      try {
        const outcome = await layer.execute(
          (block.input ?? {}) as Record<string, unknown>,
          state,
        );
        if (outcome.card) {
          // Stamp every card with where its data came from and when it was
          // fetched, so each one carries its own evidence in the UI.
          const observedAt = new Date().toISOString();
          for (const c of Array.isArray(outcome.card) ? outcome.card : [outcome.card]) {
            if (c) {
              c.source ??= outcome.source;
              c.observedAt ??= observedAt;
              run.cards.push(c);
            }
          }
        }
        if (outcome.features?.length) run.features.push(...outcome.features);
        if (outcome.focus) run.focus = outcome.focus;
        if (outcome.source && !run.sources.includes(outcome.source)) {
          run.sources.push(outcome.source);
        }
        // Surface tool-reported errors (e.g. provider returned an error payload)
        // in the terminal so they aren't silently buried in the model's context.
        if (outcome.result && typeof outcome.result === "object" && "error" in outcome.result) {
          console.error(`[agent] tool "${block.name}" returned an error:`, outcome.result.error);
        }
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify(outcome.result),
          is_error: "error" in outcome.result,
        });
      } catch (err) {
        console.error(`[agent] tool "${block.name}" threw:`, err);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify({
            error: err instanceof Error ? err.message : "Tool execution failed.",
          }),
          is_error: true,
        });
      }
    }

    messages.push({ role: "user", content: toolResults });
  }

  run.location = state.location;
  run.locations = state.locations;
  if (!run.focus && state.location) {
    run.focus = {
      lat: state.location.latitude,
      lon: state.location.longitude,
      label: state.location.label,
    };
  }
  if (!run.answer) {
    run.answer =
      "I wasn't able to settle on an answer from the live data just now. Try rephrasing, or naming the place more specifically.";
  }
  return run;
}

function textOf(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}
