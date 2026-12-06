// Small fixed-window rate limiter per client IP, to keep one caller from burning the CoinGecko
// quota. In-memory, so it is per serverless instance: a guard rail, not a hard quota.

export class RateLimiter {
  private hits = new Map<string, { count: number; reset: number }>();
  constructor(private limit: number, private windowMs: number, private now: () => number = Date.now) {}

  // true = allowed
  take(key: string): boolean {
    const t = this.now();
    const h = this.hits.get(key);
    if (!h || t >= h.reset) {
      this.hits.set(key, { count: 1, reset: t + this.windowMs });
      if (this.hits.size > 5000) this.sweep(t);
      return true;
    }
    h.count++;
    return h.count <= this.limit;
  }

  retryAfterSec(key: string): number {
    const h = this.hits.get(key);
    return h ? Math.max(1, Math.ceil((h.reset - this.now()) / 1000)) : 1;
  }

  private sweep(t: number) {
    for (const [k, v] of this.hits) if (t >= v.reset) this.hits.delete(k);
  }
}

// Vercel puts the client address first in x-forwarded-for; x-real-ip as a fallback.
export function clientIp(headers: { get(name: string): string | null | undefined }): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim();
  return headers.get("x-real-ip")?.trim() || "unknown";
}
