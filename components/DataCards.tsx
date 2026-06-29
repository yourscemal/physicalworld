import { brandName } from "@/lib/sources";
import type { DataCard, Tone } from "@/lib/types";

const TONE_CLASS: Record<Tone, string> = {
  good: "text-accent",
  moderate: "text-yellow-300",
  warn: "text-orange-400",
  bad: "text-red-400",
  neutral: "text-slate-200",
};

const TONE_DOT: Record<Tone, string> = {
  good: "bg-accent",
  moderate: "bg-yellow-300",
  warn: "bg-orange-400",
  bad: "bg-red-400",
  neutral: "bg-slate-500",
};

const KIND_ICON: Record<DataCard["kind"], string> = {
  place: "📍",
  weather: "🌤",
  air: "🫁",
  satellite: "🛰",
  flights: "✈️",
  airspace: "🛫",
  ships: "🚢",
  traffic: "🚦",
  vegetation: "🌱",
  earthquake: "🌐",
  disaster: "⚠️",
  wildfire: "🔥",
  construction: "🏗",
  compare: "🕰",
  route: "🧭",
  insight: "✦",
};

// Cards that benefit from spanning the full width (images / long lists).
const WIDE_KINDS = new Set<DataCard["kind"]>(["satellite", "vegetation", "compare"]);

/** "10:22 UTC" — a compact, defensible "observed at" stamp for each card. */
function formatObserved(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} UTC`;
}

export function DataCards({ cards }: { cards: DataCard[] }) {
  if (cards.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {cards.map((card, i) => (
        <article
          key={`${card.kind}-${i}`}
          className={`animate-fade-up rounded-2xl border border-ink-line bg-ink-card/70 p-5 backdrop-blur ${
            WIDE_KINDS.has(card.kind) ? "sm:col-span-2" : ""
          }`}
          style={{ animationDelay: `${i * 70}ms` }}
        >
          <header className="mb-3 flex items-start gap-2">
            <span className="text-lg leading-none">{KIND_ICON[card.kind]}</span>
            <div>
              <h3 className="font-medium text-slate-100">{card.title}</h3>
              {card.subtitle && (
                <p className="text-xs text-slate-400">{card.subtitle}</p>
              )}
            </div>
          </header>

          {card.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={card.imageUrl}
              alt={card.title}
              className="mb-3 aspect-square w-full rounded-xl border border-ink-line object-cover"
              loading="lazy"
            />
          )}

          {card.images && card.images.length > 0 && (
            <div className="mb-3 grid grid-cols-2 gap-3">
              {card.images.map((img, k) => (
                <figure key={k}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.url}
                    alt={img.caption}
                    className="aspect-square w-full rounded-xl border border-ink-line object-cover"
                    loading="lazy"
                  />
                  <figcaption className="mt-1.5 text-center font-mono text-[11px] text-slate-400">
                    {img.caption}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}

          {card.metrics && card.metrics.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
              {card.metrics.map((m, j) => (
                <div key={j}>
                  <dt className="text-[11px] uppercase tracking-wide text-slate-500">
                    {m.label}
                  </dt>
                  <dd className={`font-mono text-lg ${TONE_CLASS[m.tone ?? "neutral"]}`}>
                    {m.value}
                  </dd>
                  {m.hint && <dd className="text-[11px] text-slate-500">{m.hint}</dd>}
                </div>
              ))}
            </dl>
          )}

          {card.items && card.items.length > 0 && (
            <ul className="divide-y divide-ink-line/70">
              {card.items.map((it, j) => (
                <li key={j} className="flex items-baseline gap-3 py-2">
                  <span
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      TONE_DOT[it.tone ?? "neutral"]
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-sm text-slate-100">
                        {it.label}
                      </span>
                      {it.value && (
                        <span className="shrink-0 font-mono text-sm text-slate-300">
                          {it.value}
                        </span>
                      )}
                    </div>
                    {it.sub && <p className="truncate text-[11px] text-slate-500">{it.sub}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {(card.note || card.source || card.observedAt) && (
            <div className="mt-3 border-t border-ink-line pt-3">
              {card.note && <p className="text-xs text-slate-400">{card.note}</p>}
              {(card.source || card.observedAt) && (
                <div
                  className={`flex items-center gap-2 text-[11px] text-slate-500 ${
                    card.note ? "mt-2" : ""
                  }`}
                >
                  {card.source && (
                    <span className="inline-flex items-center gap-1" title={card.source}>
                      <span className="text-accent">✓</span>
                      <span className="text-slate-400">{brandName(card.source)}</span>
                    </span>
                  )}
                  {card.observedAt && (
                    <span className="ml-auto font-mono" title={card.observedAt}>
                      {formatObserved(card.observedAt)}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
