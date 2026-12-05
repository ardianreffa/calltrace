// Tiny in-memory TTL cache. Good enough for one serverless instance; swap for KV later if needed.
export class TtlCache<V> {
  private store = new Map<string, { value: V; expires: number }>();
  constructor(private readonly ttlMs: number, private readonly now = () => Date.now()) {}

  async wrap(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.store.get(key);
    if (hit && hit.expires > this.now()) return hit.value;
    const value = await load();
    this.store.set(key, { value, expires: this.now() + this.ttlMs });
    return value;
  }

  set(key: string, value: V, ttlMs = this.ttlMs) {
    this.store.set(key, { value, expires: this.now() + ttlMs });
  }

  get(key: string): V | undefined {
    const hit = this.store.get(key);
    return hit && hit.expires > this.now() ? hit.value : undefined;
  }
}
