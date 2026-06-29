import Anthropic from "@anthropic-ai/sdk";

import { getTools, getLayer } from "@/lib/layers/registry";
import type { RunState } from "@/lib/layers/types";
import type { DataCard, GeoLocation, MapFeature, MapFocus } from "@/lib/types";

const MODEL = process.env.CLAUDE_MODEL || "claude-haiku-4-5-20251001";

/** Everything the orchestrator produced while answering. */
export interface AgentRun {
  answer: string;
  location: GeoLocation | null;
  cards: DataCard[];
  features: MapFeature[];
  focus: MapFocus | null;
  sources: string[];
}

const SYSTEM_PROMPT = `You are PhysicalWorld — a real-time question-answering engine for any location on Earth. Think "Googling the physical world": the user asks a natural-language question about a place, and you answer it by consulting LIVE data through your tools.

You can see, for any coordinates:
- Weather & forecast, air quality / UV (get_weather, get_air_quality)
- True-colour satellite imagery (get_satellite_image) and vegetation/crop health via NDVI (get_vegetation)
- Live aircraft overhead (get_flights), a specific flight tracked worldwide by callsign (track_flight), ship/vessel positions (get_ships), road traffic congestion (get_traffic)
- Earthquakes (get_earthquakes), active disasters & floods (get_disasters), wildfires & thermal hotspots (get_wildfires)
- Mapped construction/roadwork zones (get_construction)
- Historical change between two dates for satellite/vegetation/burn-scar imagery (compare_change)

Workflow:
1. ALWAYS call geocode_place FIRST to resolve the location to coordinates — even if you think you know them — so the place is anchored and attributed for the user. If no place is stated, infer the most likely one and say so. Reuse the returned coordinates for every other tool. EXCEPTION: when the user names a specific flight to monitor/track (e.g. "track flight QTR36A", "where is BA117"), skip geocode and call track_flight directly — it finds the aircraft worldwide by callsign and anchors the map itself.
2. Call ONLY the tools relevant to the question — you may call several in parallel. Map intent to tools, e.g. "planes over X" -> get_flights; "track/monitor/where is flight <callsign>" -> track_flight; "ships near the port" -> get_ships; "is traffic bad" -> get_traffic; "how are the crops / how green" -> get_vegetation; "any earthquakes/fires/floods/disasters" -> the matching hazard tool; "construction near" -> get_construction; "how has X changed since <year> / is it growing / did it flood / burn" -> compare_change.
3. Synthesize a direct, confident answer. Lead with the actual answer in sentence one, then 1-4 supporting sentences with concrete numbers and units. Interpret — don't dump. For "good day for a run" weigh temp, wind, precip, AQI and UV, then give a verdict.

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
  const state: RunState = { location: null };

  const run: AgentRun = {
    answer: "",
    location: null,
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
      max_tokens: 1100,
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
