import { NextResponse } from "next/server";

export const runtime = "nodejs";
// TLEs change slowly (orbits are re-published a few times a day). Cache so we
// don't hammer CelesTrak on every page load.
export const revalidate = 3600;

// CelesTrak's "visual" group: the brightest, most recognisable satellites
// (ISS, Hubble, Tiangong, large rocket bodies, etc.) — real, currently-tracked
// objects, not a synthetic constellation.
const TLE_URL =
  "https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle";

export interface TleRecord {
  name: string;
  line1: string;
  line2: string;
}

export async function GET() {
  try {
    const res = await fetch(TLE_URL, {
      headers: { "User-Agent": "physicalworld/1.0 (live-earth-q&a)" },
      next: { revalidate },
    });
    if (!res.ok) throw new Error(`CelesTrak ${res.status}`);

    const text = await res.text();
    const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);

    // TLEs arrive in triples: name, line "1 …", line "2 …".
    const satellites: TleRecord[] = [];
    for (let i = 0; i + 2 < lines.length; i += 3) {
      const [name, line1, line2] = [lines[i], lines[i + 1], lines[i + 2]];
      if (line1?.startsWith("1 ") && line2?.startsWith("2 ")) {
        satellites.push({ name: name.replace(/^0 /, "").trim(), line1, line2 });
      }
    }

    return NextResponse.json({ satellites: satellites.slice(0, 120) });
  } catch (err) {
    console.error("[/api/satellites] failed:", err);
    return NextResponse.json(
      { satellites: [], error: "Live satellite catalogue is unavailable right now." },
      { status: 502 },
    );
  }
}
