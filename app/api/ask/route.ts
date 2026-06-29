import { NextResponse } from "next/server";
import { z } from "zod";

import { runAgent } from "@/lib/agent";
import { saveRun } from "@/lib/store";
import type { AskResult } from "@/lib/types";

export const runtime = "nodejs";
// Live data — never cache the response.
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  question: z.string().min(3).max(500),
});

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      {
        error:
          "Server is missing ANTHROPIC_API_KEY. Add it to .env.local and restart.",
      },
      { status: 503 },
    );
  }

  let parsed;
  try {
    parsed = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { error: "Please provide a question between 3 and 500 characters." },
      { status: 400 },
    );
  }

  try {
    const run = await runAgent(parsed.question);
    const result: AskResult = {
      question: parsed.question,
      location: run.location,
      locations: run.locations,
      answer: run.answer,
      cards: run.cards,
      features: run.features,
      focus: run.focus,
      sources: run.sources,
      observedAt: new Date().toISOString(),
    };
    // Persist so the answer has a shareable permalink; embed the id in the reply.
    result.id = await saveRun(result);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[/api/ask] failed:", err);
    const message =
      err instanceof Error ? err.message : "Unexpected server error.";
    return NextResponse.json(
      { error: `Couldn't reach the live data layer: ${message}` },
      { status: 502 },
    );
  }
}
