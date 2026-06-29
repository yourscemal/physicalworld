import { NextResponse } from "next/server";

import { fetchTles } from "@/lib/providers/satellites";

export const runtime = "nodejs";
// TLEs change slowly; cache so we don't hammer CelesTrak on every page load.
export const revalidate = 3600;

export interface SpaceStation {
  name: string;
  /** Friendly display label for the globe marker. */
  label: string;
  operator: string;
  line1: string;
  line2: string;
}

// The crewed stations currently in orbit. CelesTrak's "stations" group also
// lists docked crew/cargo vehicles and debris, so we match only the actual
// station core stacks and give each a readable label.
const KNOWN_STATIONS: { match: RegExp; label: string; operator: string }[] = [
  { match: /ISS \(ZARYA\)|^ISS\b/i, label: "ISS — International Space Station", operator: "NASA · Roscosmos · ESA · JAXA · CSA" },
  { match: /CSS \(TIANHE\)|TIANHE|TIANGONG/i, label: "Tiangong — Chinese Space Station", operator: "CMSA (China)" },
];

export async function GET() {
  try {
    const tles = await fetchTles("stations");

    const stations: SpaceStation[] = [];
    const seen = new Set<string>();
    for (const t of tles) {
      const known = KNOWN_STATIONS.find((k) => k.match.test(t.name));
      if (!known || seen.has(known.label)) continue;
      seen.add(known.label);
      stations.push({
        name: t.name,
        label: known.label,
        operator: known.operator,
        line1: t.line1,
        line2: t.line2,
      });
    }

    return NextResponse.json({ stations });
  } catch (err) {
    console.error("[/api/space-stations] failed:", err);
    return NextResponse.json(
      { stations: [], error: "Live station catalogue is unavailable right now." },
      { status: 502 },
    );
  }
}
