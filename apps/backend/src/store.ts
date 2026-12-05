// Where calls are stored. Supabase (PostgREST over fetch, service role key from env) when
// configured, otherwise an in-memory store so local dev and tests work without a database.

export interface CallRecord {
  tweetId: string;
  handle: string;
  tokenAddress: string;
  poolAddress: string | null;
  tweetedAt: string; // ISO
  priceAtTweet: number | null;
  source: "seed" | "user" | "sighting";
}

export interface CallStore {
  kind: "supabase" | "memory";
  upsertCall(call: CallRecord): Promise<void>;
  callsForToken(tokenAddress: string, limit: number): Promise<CallRecord[]>;
}

export class MemoryStore implements CallStore {
  kind = "memory" as const;
  private calls = new Map<string, CallRecord>();
  async upsertCall(call: CallRecord) {
    if (!this.calls.has(call.tweetId)) this.calls.set(call.tweetId, call);
  }
  async callsForToken(tokenAddress: string, limit: number) {
    return [...this.calls.values()]
      .filter((c) => c.tokenAddress === tokenAddress)
      .sort((a, b) => Date.parse(a.tweetedAt) - Date.parse(b.tweetedAt))
      .slice(0, limit);
  }
}

type Fetch = typeof fetch;

export class SupabaseStore implements CallStore {
  kind = "supabase" as const;
  constructor(private url: string, private serviceKey: string, private fetchImpl: Fetch = fetch) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    // New-style secret keys (sb_secret_...) go in apikey only; legacy service_role JWTs also as Bearer.
    const auth: Record<string, string> = this.serviceKey.startsWith("sb_") ? {} : { authorization: `Bearer ${this.serviceKey}` };
    return { apikey: this.serviceKey, ...auth, "content-type": "application/json", ...extra };
  }

  async upsertCall(c: CallRecord) {
    const res = await this.fetchImpl(`${this.url}/rest/v1/calls?on_conflict=tweet_id`, {
      method: "POST",
      // First sighting wins: a later sighting of the same tweet never rewrites it.
      headers: this.headers({ prefer: "resolution=ignore-duplicates,return=minimal" }),
      body: JSON.stringify({
        tweet_id: c.tweetId,
        handle: c.handle,
        token_address: c.tokenAddress,
        pool_address: c.poolAddress,
        tweeted_at: c.tweetedAt,
        price_at_tweet: c.priceAtTweet,
        source: c.source,
      }),
    });
    if (!res.ok) throw new Error(`supabase insert ${res.status}: ${(await res.text()).slice(0, 160)}`);
  }

  async callsForToken(tokenAddress: string, limit: number) {
    const q = new URLSearchParams({
      select: "tweet_id,handle,token_address,pool_address,tweeted_at,price_at_tweet,source",
      token_address: `eq.${tokenAddress}`,
      order: "tweeted_at.asc",
      limit: String(limit),
    });
    const res = await this.fetchImpl(`${this.url}/rest/v1/calls?${q}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`supabase select ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const rows = (await res.json()) as any[];
    return rows.map((r) => ({
      tweetId: r.tweet_id,
      handle: r.handle,
      tokenAddress: r.token_address,
      poolAddress: r.pool_address,
      tweetedAt: r.tweeted_at,
      priceAtTweet: r.price_at_tweet === null ? null : Number(r.price_at_tweet),
      source: r.source,
    }));
  }
}

export function storeFromEnv(): CallStore {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? new SupabaseStore(url.replace(/\/$/, ""), key) : new MemoryStore();
}
