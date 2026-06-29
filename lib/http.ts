/** Tiny fetch helper with timeout + JSON parsing, shared by all providers. */

export async function fetchJSON<T>(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const { timeoutMs = 12_000, ...rest } = init ?? {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...rest,
      signal: controller.signal,
      headers: {
        "User-Agent": "physicalworld/1.0 (live-earth-q&a)",
        Accept: "application/json",
        ...(rest.headers ?? {}),
      },
      // These are read-only public APIs; no caching so answers stay live.
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Upstream ${res.status} for ${new URL(url).host}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
