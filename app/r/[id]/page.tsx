import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Explorer } from "@/components/Explorer";
import { getRun } from "@/lib/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Trim the answer to a clean one-liner for link previews. */
function snippet(text: string, max = 200): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return { title: "PhysicalWorld" };

  const place = run.focus?.label ?? run.location?.label;
  const title = place ? `${run.question} — ${place}` : run.question;
  const description = snippet(run.answer);

  // The file-based opengraph-image route is wired automatically by Next; we just
  // set the shareable title/description here.
  return {
    title: `${title} · PhysicalWorld`,
    description,
    openGraph: { title, description, type: "article" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function SharedRun({ params }: Params) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run) notFound();
  return <Explorer initialResult={run} />;
}
