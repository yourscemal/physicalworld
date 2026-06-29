"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { DataCards } from "@/components/DataCards";
import { FormattedAnswer } from "@/components/FormattedAnswer";
import type { LiveLayers } from "@/components/GlobeCanvas";
import { brandName } from "@/lib/sources";
import type { AskResult } from "@/lib/types";

// Cesium is browser-only — load the globe with SSR disabled.
const GlobeCanvas = dynamic(
  () => import("@/components/GlobeCanvas").then((m) => m.GlobeCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="absolute inset-0 grid place-items-center bg-ink text-sm text-slate-500">
        Spinning up the globe…
      </div>
    ),
  },
);

const EXAMPLES = [
  "Is it safe to fly cargo from Dubai to Mumbai right now?",
  "Planes over London Heathrow right now",
  "How congested is the airspace over Frankfurt?",
  "Earthquakes near Tokyo this week",
  "Floods or disasters near Jakarta",
  "How the Aral Sea changed since 2001",
];

const LEGEND = [
  { kind: "flights", label: "Flights", color: "#22d3ee" },
  { kind: "route", label: "Routes", color: "#38bdf8" },
  { kind: "ships", label: "Ships", color: "#60a5fa" },
  { kind: "satellite", label: "Satellites", color: "#cbd5e1" },
  { kind: "earthquake", label: "Quakes", color: "#fb923c" },
  { kind: "wildfire", label: "Wildfires", color: "#ef4444" },
  { kind: "disaster", label: "Disasters", color: "#fbbf24" },
  { kind: "construction", label: "Construction", color: "#f59e0b" },
];

type Status = "idle" | "loading" | "done" | "error";

// Always-on live layers the user can toggle from the settings panel.
const LIVE_LAYERS: { key: keyof LiveLayers; label: string; color: string }[] = [
  { key: "planes", label: "Planes", color: "#22d3ee" },
  { key: "satellites", label: "Satellites", color: "#cbd5e1" },
  { key: "stations", label: "Space stations", color: "#facc15" },
];

export function Explorer({ initialResult }: { initialResult?: AskResult } = {}) {
  const [question, setQuestion] = useState(initialResult?.question ?? "");
  const [status, setStatus] = useState<Status>(initialResult ? "done" : "idle");
  const [result, setResult] = useState<AskResult | null>(initialResult ?? null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [panelOpen, setPanelOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [layers, setLayers] = useState<LiveLayers>({ planes: true, satellites: true, stations: true });
  const [copied, setCopied] = useState(false);

  // When opened from a shared /r/<id> link, fly the globe to the saved answer
  // once the canvas has mounted.
  useEffect(() => {
    if (initialResult) setNonce((k) => k + 1);
  }, [initialResult]);

  async function copyShareLink() {
    if (!result?.id) return;
    const url = `${window.location.origin}/r/${result.id}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* clipboard may be blocked; the link is still in the address bar on /r */
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function ask(q: string) {
    const trimmed = q.trim();
    if (trimmed.length < 3 || status === "loading") return;

    setStatus("loading");
    setError(null);
    setQuestion(trimmed);
    setPanelOpen(true);

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Request failed.");
      setResult(data as AskResult);
      setStatus("done");
      setNonce((nClicked) => nClicked + 1); // trigger the globe fly-to
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setStatus("error");
    }
  }

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-ink">
      <GlobeCanvas
        features={result?.features ?? []}
        focus={result?.focus ?? null}
        nonce={nonce}
        layers={layers}
      />

      {/* Top: brand + search */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center gap-3 px-4 pt-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
          className="pointer-events-auto w-full max-w-2xl"
        >
          <div className="flex items-center gap-2 rounded-2xl border border-ink-line bg-ink-soft/85 p-2 shadow-2xl shadow-black/50 backdrop-blur focus-within:border-accent/50">
            <span className="pl-3 text-slate-500">⌕</span>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask anything about any place on Earth…"
              className="h-11 flex-1 bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500"
              autoFocus
            />
            <button
              type="submit"
              disabled={status === "loading" || question.trim().length < 3}
              className="h-10 rounded-xl bg-accent px-5 font-medium text-ink transition hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {status === "loading" ? "Reading…" : "Ask"}
            </button>
          </div>
        </form>

        {status === "idle" && (
          <div className="pointer-events-auto flex max-w-2xl flex-wrap justify-center gap-2">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                onClick={() => ask(ex)}
                className="rounded-full border border-ink-line bg-ink-card/70 px-3 py-1.5 text-xs text-slate-400 backdrop-blur transition hover:border-accent/40 hover:text-slate-200"
              >
                {ex}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right column: live-layer settings + legend */}
      <div className="absolute right-4 top-5 z-20 flex w-44 flex-col items-end gap-2">
        <button
          onClick={() => setSettingsOpen((o) => !o)}
          aria-label="Live layers"
          className={`pointer-events-auto flex items-center gap-1.5 rounded-full border border-ink-line bg-ink-soft/80 px-3 py-1.5 text-xs text-slate-300 backdrop-blur transition hover:border-accent/40 ${
            settingsOpen ? "border-accent/40 text-slate-100" : ""
          }`}
        >
          <span>⚙</span> Live
        </button>

        {settingsOpen && (
          <div className="animate-fade-up pointer-events-auto w-full rounded-xl border border-ink-line bg-ink-soft/85 p-3 backdrop-blur">
            <p className="mb-2 text-[10px] uppercase tracking-widest text-slate-500">
              Live moving
            </p>
            {LIVE_LAYERS.map((l) => {
              const on = layers[l.key];
              return (
                <button
                  key={l.key}
                  onClick={() => setLayers((prev) => ({ ...prev, [l.key]: !prev[l.key] }))}
                  className="flex w-full items-center justify-between gap-2 py-1.5 text-xs text-slate-300"
                >
                  <span className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.color }} />
                    {l.label}
                  </span>
                  <span
                    className={`relative h-4 w-7 rounded-full transition ${
                      on ? "bg-accent" : "bg-ink-line"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${
                        on ? "left-3.5" : "left-0.5"
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Legend */}
        <div className="pointer-events-auto hidden w-full flex-col gap-1.5 rounded-xl border border-ink-line bg-ink-soft/70 p-3 backdrop-blur sm:flex">
          {LEGEND.map((l) => (
            <div key={l.kind} className="flex items-center gap-2 text-[11px] text-slate-400">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.color }} />
              {l.label}
            </div>
          ))}
        </div>
      </div>

      {/* Loading pulse */}
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <div className="flex items-center gap-3 rounded-full border border-ink-line bg-ink-soft/80 px-4 py-2 text-sm text-slate-300 backdrop-blur">
            <span className="relative flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full animate-pulse-ring rounded-full bg-accent" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-accent" />
            </span>
            Consulting live data &amp; flying there…
          </div>
        </div>
      )}

      {/* Floating answer card */}
      {status === "error" && error && (
        <div className="absolute bottom-5 left-4 z-10 max-w-sm rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200 backdrop-blur">
          {error}
        </div>
      )}

      {status === "done" && result && panelOpen && (
        <div className="animate-fade-up absolute bottom-5 left-4 z-10 flex max-h-[72vh] w-[min(92vw,30rem)] flex-col rounded-2xl border border-ink-line bg-ink-soft/85 shadow-2xl shadow-black/50 backdrop-blur">
          <div className="flex items-start justify-between gap-3 border-b border-ink-line p-4">
            <div>
              <p className="text-[11px] uppercase tracking-widest text-accent/80">Answer</p>
              {result.focus && (
                <p className="mt-0.5 text-xs text-slate-500">📍 {result.focus.label}</p>
              )}
            </div>
            <div className="flex items-center gap-1">
              {result.id && (
                <button
                  onClick={copyShareLink}
                  className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                    copied
                      ? "border-accent/50 text-accent"
                      : "border-ink-line text-slate-300 hover:border-accent/40 hover:text-slate-100"
                  }`}
                  aria-label="Copy shareable link"
                >
                  {copied ? "✓ Copied" : "↗ Share"}
                </button>
              )}
              <button
                onClick={() => setPanelOpen(false)}
                className="rounded-md px-2 text-slate-500 transition hover:text-slate-200"
                aria-label="Collapse answer"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <FormattedAnswer text={result.answer} />

            {result.cards.length > 0 && (
              <div className="mt-4">
                <DataCards cards={result.cards} />
              </div>
            )}

            {result.sources.length > 0 && (
              <p className="mt-4 border-t border-ink-line pt-3 text-[11px] text-slate-600">
                Sources:{" "}
                {Array.from(new Set(result.sources.map(brandName))).join(" · ")}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Reopen pill when collapsed */}
      {status === "done" && result && !panelOpen && (
        <button
          onClick={() => setPanelOpen(true)}
          className="animate-fade-up absolute bottom-5 left-4 z-10 rounded-full border border-ink-line bg-ink-soft/85 px-4 py-2 text-sm text-slate-200 backdrop-blur transition hover:border-accent/40"
        >
          Show answer
        </button>
      )}
    </main>
  );
}
