import { NextResponse } from "next/server";

import { fetchOpenSkyStates, getOpenSkyToken, type OpenSkyBbox } from "@/lib/providers/opensky";

export const runtime = "nodejs";
// Realtime: never cache — the client controls refresh cadence.
export const dynamic = "force-dynamic";

export interface LiveFlight {
  callsign: string;
  lat: number;
  lon: number;
  altM: number;
  speedKmh: number;
  headingDeg: number;
}

const MAX = 300;

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  // Optional bounding box so we only fetch aircraft in the area being viewed.
  const bbox: OpenSkyBbox | undefined = ["lamin", "lamax", "lomin", "lomax"].every((k) =>
    sp.has(k),
  )
    ? {
        lamin: Number(sp.get("lamin")),
        lamax: Number(sp.get("lamax")),
        lomin: Number(sp.get("lomin")),
        lomax: Number(sp.get("lomax")),
      }
    : undefined;

  try {
    const states = await fetchOpenSkyStates(bbox);
    const airborne = states.filter(
      (f) =>
        !f.onGround &&
        f.lat != null &&
        f.lon != null &&
        f.speedMs != null &&
        f.headingDeg != null,
    );

    // Sample evenly so we never return more than MAX while staying spread out.
    const step = Math.max(1, Math.floor(airborne.length / MAX));
    const flights: LiveFlight[] = airborne
      .filter((_, i) => i % step === 0)
      .slice(0, MAX)
      .map((f) => ({
        callsign: f.callsign,
        lat: f.lat as number,
        lon: f.lon as number,
        altM: f.altM ?? 10_000,
        speedKmh: (f.speedMs as number) * 3.6,
        headingDeg: f.headingDeg as number,
      }));

    return NextResponse.json({ flights, authenticated: Boolean(await getOpenSkyToken()) });
  } catch (err) {
    console.error("[/api/flights-live] failed:", err);
    return NextResponse.json(
      { flights: [], error: "Live flight feed is unavailable or rate-limited right now." },
      { status: 502 },
    );
  }
}
