// Tiny in-memory TTL cache. Good enough for one serverless instance; swap for KV later if needed.
export class TtlCache<V> {
  private store = new Map<string, { value: V; expires: number }>();
  constructor(private readonly ttlMs: number, private readonly now = () => Date.now()) {}

  private pending = new Map<string, Promise<V>>();

  // Concurrent callers for the same key share one load (a hover after a timeout reuses it).
  async wrap(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.store.get(key);
    if (hit && hit.expires > this.now()) return hit.value;
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const p = load()
      .then((value) => { this.store.set(key, { value, expires: this.now() + this.ttlMs }); return value; })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  set(key: string, value: V, ttlMs = this.ttlMs) {
    this.store.set(key, { value, expires: this.now() + ttlMs });
  }

  delete(key: string) { this.store.delete(key); }

  get(key: string): V | undefined {
    const hit = this.store.get(key);
    return hit && hit.expires > this.now() ? hit.value : undefined;
  }

  // First live value whose key matches.
  find(match: (key: string) => boolean): V | undefined {
    const t = this.now();
    for (const [k, hit] of this.store) if (hit.expires > t && match(k)) return hit.value;
    return undefined;
  }
}
