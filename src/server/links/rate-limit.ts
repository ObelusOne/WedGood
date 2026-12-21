/**
 * Sliding-window limiter for link lookups: `limit` per `windowMs` per key. In memory, so
 * it is per server instance and resets on restart (a known limitation in ADR-029).
 */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    /** Records an attempt and returns whether it is allowed. */
    take(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      // Keep the map from growing without bound.
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (v.every((at) => t - at >= windowMs)) hits.delete(k);
      }
      return true;
    },
    /** Milliseconds until `take` would next succeed for this key; 0 when it would now. */
    waitMs(key: string): number {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (recent.length < limit) return 0;
      return windowMs - (t - recent[recent.length - limit]!);
    },
  };
}

export const lookupLimiter = createRateLimiter(10, 60_000);

/**
 * The photo search after a spreadsheet import (ADR-053 amendment): one record per request, a
 * separate budget so a large import neither waits on nor uses up the member's link lookups.
 */
export const importPhotoLimiter = createRateLimiter(60, 60_000);
