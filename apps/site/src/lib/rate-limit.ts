const WINDOW_MS = 60_000;
const MAX_REQUESTS = 5;
const hits = new Map<string, number[]>();

/** One shared budget per key. Stale keys are removed so the map cannot grow forever. */
export function allowRequest(key: string, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((timestamp) => now - timestamp < WINDOW_MS);
  for (const [storedKey, timestamps] of hits) {
    const live = timestamps.filter((timestamp) => now - timestamp < WINDOW_MS);
    if (live.length === 0) hits.delete(storedKey);
    else hits.set(storedKey, live);
  }
  if (recent.length >= MAX_REQUESTS) return false;
  hits.set(key, [...recent, now]);
  return true;
}
