/**
 * Tiny persistence for answered runs, so every answer gets a shareable
 * /r/<id> permalink. Backed by the filesystem (a JSON file per run) with an
 * in-memory cache in front, which is all the local/dev server needs. Swappable
 * for a KV/Postgres store later without touching callers.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AskResult } from "@/lib/types";

const DATA_DIR = join(process.cwd(), ".data", "runs");

// Process-lifetime cache so a freshly-created or recently-viewed run skips disk.
const memo = new Map<string, AskResult>();

/** URL-safe, hard-to-guess id (~12 chars of base36). */
function newId(): string {
  return randomBytes(9).toString("base64url").replace(/[^a-z0-9]/gi, "").slice(0, 12).toLowerCase();
}

function pathFor(id: string): string {
  return join(DATA_DIR, `${id}.json`);
}

/** Persist a run and return the id to embed in its share link. */
export async function saveRun(result: AskResult): Promise<string> {
  const id = newId();
  const stored: AskResult = { ...result, id };
  memo.set(id, stored);
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(pathFor(id), JSON.stringify(stored), "utf8");
  } catch (err) {
    // Persisting is best-effort — the live answer is already returned. A failed
    // write just means the link won't resolve later; log and carry on.
    console.error("[store] failed to persist run:", err);
  }
  return id;
}

/** Load a previously-answered run by id, or null if it doesn't exist. */
export async function getRun(id: string): Promise<AskResult | null> {
  if (!/^[a-z0-9]{1,16}$/.test(id)) return null;
  const cached = memo.get(id);
  if (cached) return cached;
  try {
    const raw = await readFile(pathFor(id), "utf8");
    const parsed = JSON.parse(raw) as AskResult;
    memo.set(id, parsed);
    return parsed;
  } catch {
    return null;
  }
}
