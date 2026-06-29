import { NextResponse } from "next/server";

export const runtime = "nodejs";
// Tied to the requester's IP — never cache one visitor's location for another.
export const dynamic = "force-dynamic";

export interface WhereAmI {
  latitude: number;
  longitude: number;
  country: string;
  countryCode: string;
  city?: string;
}

/**
 * Best-effort "where is this visitor" from their IP, used to ring their region
 * on the globe when the page opens. Tries platform-provided geo headers first
 * (Vercel / Cloudflare set these at the edge), then falls back to a keyless IP
 * geolocation lookup. Never throws — returns { error } when it can't tell.
 */
export async function GET(req: Request) {
  const h = req.headers;

  // 1. Edge platform headers (Vercel sets ip-latitude/longitude; both are URL-
  //    encoded). These are exact and free when deployed.
  const vLat = h.get("x-vercel-ip-latitude");
  const vLon = h.get("x-vercel-ip-longitude");
  if (vLat && vLon) {
    return NextResponse.json({
      latitude: Number(vLat),
      longitude: Number(vLon),
      country: decodeURIComponent(h.get("x-vercel-ip-country-region") ?? h.get("x-vercel-ip-country") ?? ""),
      countryCode: h.get("x-vercel-ip-country") ?? "",
      city: decode(h.get("x-vercel-ip-city")),
    } satisfies WhereAmI);
  }

  // 2. Fall back to a keyless IP geolocation service, using the client IP from
  //    the forwarding chain (the service resolves the server's own IP locally).
  const clientIp = (h.get("x-forwarded-for") ?? "").split(",")[0].trim();
  try {
    const url = `https://ipwho.is/${encodeURIComponent(clientIp)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "physicalworld/1.0 (live-earth-q&a)" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json()) as {
      success?: boolean;
      latitude?: number;
      longitude?: number;
      country?: string;
      country_code?: string;
      city?: string;
    };
    if (data.success && data.latitude != null && data.longitude != null) {
      return NextResponse.json({
        latitude: data.latitude,
        longitude: data.longitude,
        country: data.country ?? "",
        countryCode: data.country_code ?? "",
        city: data.city,
      } satisfies WhereAmI);
    }
  } catch (err) {
    console.error("[/api/whereami] lookup failed:", err);
  }

  return NextResponse.json({ error: "Could not determine location." }, { status: 404 });
}

function decode(v: string | null): string | undefined {
  return v ? decodeURIComponent(v) : undefined;
}
