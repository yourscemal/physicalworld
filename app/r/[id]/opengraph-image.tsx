import { ImageResponse } from "next/og";

import { getRun } from "@/lib/store";
import { brandName } from "@/lib/sources";

export const runtime = "nodejs";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "A PhysicalWorld answer";

const BG = "#0a0e14";
const PANEL = "#121826";
const LINE = "#1e293b";
const ACCENT = "#4ade80";
const SKY = "#38bdf8";
const TEXT = "#e2e8f0";
const MUTED = "#94a3b8";

function clamp(text: string, max: number): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(id);

  const question = run ? clamp(run.question, 110) : "Google the physical world";
  const answer = run ? clamp(run.answer, 260) : "Ask anything about any place on Earth — live.";
  const place = run?.focus?.label ?? run?.location?.label ?? null;
  const sources = run ? Array.from(new Set(run.sources.map(brandName))).slice(0, 5) : [];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: `radial-gradient(120% 120% at 100% 0%, #0f1b2e 0%, ${BG} 55%)`,
          padding: "64px",
          fontFamily: "sans-serif",
        }}
      >
        {/* Brand row */}
        <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
          <div style={{ fontSize: "40px" }}>🌍</div>
          <div style={{ display: "flex", fontSize: "30px", fontWeight: 700, color: TEXT }}>
            Physical<span style={{ color: ACCENT }}>World</span>
          </div>
          {place && (
            <div
              style={{
                display: "flex",
                marginLeft: "auto",
                alignItems: "center",
                gap: "8px",
                padding: "8px 18px",
                borderRadius: "999px",
                border: `1px solid ${LINE}`,
                background: PANEL,
                color: MUTED,
                fontSize: "24px",
              }}
            >
              📍 {clamp(place, 44)}
            </div>
          )}
        </div>

        {/* Question */}
        <div
          style={{
            display: "flex",
            marginTop: "54px",
            fontSize: "58px",
            lineHeight: 1.1,
            fontWeight: 700,
            color: TEXT,
          }}
        >
          {question}
        </div>

        {/* Answer */}
        <div
          style={{
            display: "flex",
            marginTop: "30px",
            fontSize: "32px",
            lineHeight: 1.4,
            color: MUTED,
            borderLeft: `4px solid ${SKY}`,
            paddingLeft: "24px",
          }}
        >
          {answer}
        </div>

        {/* Footer: sources */}
        <div style={{ display: "flex", marginTop: "auto", alignItems: "center", gap: "12px" }}>
          {sources.length > 0 ? (
            <>
              <div style={{ display: "flex", color: ACCENT, fontSize: "24px" }}>✓ Live data</div>
              <div style={{ display: "flex", color: MUTED, fontSize: "24px" }}>
                {sources.join("  ·  ")}
              </div>
            </>
          ) : (
            <div style={{ display: "flex", color: MUTED, fontSize: "24px" }}>
              Real-time satellite · weather · flights · quakes
            </div>
          )}
        </div>
      </div>
    ),
    size,
  );
}
