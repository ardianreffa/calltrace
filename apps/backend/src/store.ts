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
  // Spam signals read from the tweet on x.com; null when unknown.
  isReply?: boolean | null;
  cashtagCount?: number | null;
  views?: number | null;
  textHash?: string | null;
  seenAt?: string | null; // when Calltrace first recorded it (ISO)
  verified?: boolean | null; // author confirmed through oEmbed; null = not checked
}

import type { KolWallet } from "./frontrun.js";

export interface CallStore {
  kind: "supabase" | "memory";
  kolWallets(handle: string): Promise<KolWallet[]>;
  // Handles that have a public wallet on file (for the landing page's real cases).
  kolHandles(limit: number): Promise<string[]>;
  // Known KOL wallets among these addresses (to tag on-chain first buyers).
  kolByWallets(wallets: string[]): Promise<KolWallet[]>;
  upsertCall(call: CallRecord): Promise<void>;
  callsForToken(tokenAddress: string, limit: number): Promise<CallRecord[]>;
  // One handle's calls, newest first (Call Log on the profile).
  callsByHandle(handle: string, limit: number): Promise<CallRecord[]>;
  // Calls tweeted since a date, newest first (landing page winners).
  recentCalls(sinceIso: string, limit: number): Promise<CallRecord[]>;
  // Fill in the price at tweet time for a call recorded without one (passive sightings).
  setPrice(tweetId: string, tokenAddress: string, price: number): Promise<void>;
  // Record the oEmbed author check for every token row of one tweet.
  setVerified(tweetId: string, verified: boolean): Promise<void>;
}

export class MemoryStore implements CallStore {
  kind = "memory" as const;
  private calls = new Map<string, CallRecord>();
  constructor(private wallets: KolWallet[] = []) {}
  async kolWallets(handle: string) {
    return this.wallets.filter((w) => w.handle.toLowerCase() === handle.toLowerCase());
  }
  async kolHandles(limit: number) {
    return [...new Set(this.wallets.map((w) => w.handle))].slice(0, limit);
  }
  async kolByWallets(wallets: string[]) {
    return this.wallets.filter((w) => wallets.includes(w.wallet));
  }
  async upsertCall(call: CallRecord) {
    const key = `${call.tweetId}:${call.tokenAddress}`;
    if (!this.calls.has(key)) this.calls.set(key, { seenAt: new Date().toISOString(), ...call });
  }
  async setPrice(tweetId: string, tokenAddress: string, price: number) {
    const c = this.calls.get(`${tweetId}:${tokenAddress}`);
    if (c && c.priceAtTweet === null) c.priceAtTweet = price;
  }
  async setVerified(tweetId: string, verified: boolean) {
    for (const c of this.calls.values()) if (c.tweetId === tweetId) c.verified = verified;
  }
  async callsByHandle(handle: string, limit: number) {
    return [...this.calls.values()]
      .filter((c) => c.handle.toLowerCase() === handle.toLowerCase())
      .sort((a, b) => Date.parse(b.tweetedAt) - Date.parse(a.tweetedAt))
      .slice(0, limit);
  }
  async recentCalls(sinceIso: string, limit: number) {
    return [...this.calls.values()]
      .filter((c) => Date.parse(c.tweetedAt) >= Date.parse(sinceIso))
      .sort((a, b) => Date.parse(b.tweetedAt) - Date.parse(a.tweetedAt))
      .slice(0, limit);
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

  // True once a request shows migration 0003 has not been run: fall back to the old columns.
  legacySchema = false;
  // True once a request shows migration 0004 has not been run: one token per tweet.
  singleTokenKey = false;
  // True once a request shows migration 0005 has not been run: no verified column.
  noVerifiedColumn = false;

  private static missingColumn(status: number, body: string) {
    return (status === 400 || status === 404) && /42703|PGRST204|column/i.test(body);
  }

  async upsertCall(c: CallRecord): Promise<void> {
    const row: Record<string, unknown> = {
      tweet_id: c.tweetId,
      handle: c.handle,
      token_address: c.tokenAddress,
      pool_address: c.poolAddress,
      tweeted_at: c.tweetedAt,
      price_at_tweet: c.priceAtTweet,
      source: c.source,
    };
    if (!this.legacySchema) {
      Object.assign(row, { is_reply: c.isReply ?? null, cashtag_count: c.cashtagCount ?? null, views: c.views ?? null, text_hash: c.textHash ?? null });
    }
    if (!this.noVerifiedColumn && c.verified !== undefined && c.verified !== null) row.verified = c.verified;
    const conflict = this.singleTokenKey ? "tweet_id" : "tweet_id,token_address";
    const res = await this.fetchImpl(`${this.url}/rest/v1/calls?on_conflict=${conflict}`, {
      method: "POST",
      // First sighting wins: a later sighting of the same tweet never rewrites it.
      headers: this.headers({ prefer: "resolution=ignore-duplicates,return=minimal" }),
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      const body = await res.text();
      if (this.verifiedMissing(res.status, body)) return this.upsertCall(c);
      if (!this.legacySchema && SupabaseStore.missingColumn(res.status, body)) {
        console.warn("[calltrace] calls table has no spam-signal columns yet: run supabase/migrations/0003_credibility.sql");
        this.legacySchema = true;
        return this.upsertCall(c);
      }
      if (!this.singleTokenKey && /42P10/.test(body)) {
        console.warn("[calltrace] calls is still keyed on tweet_id alone: run supabase/migrations/0004_multi_token.sql");
        this.singleTokenKey = true;
        return this.upsertCall(c);
      }
      throw new Error(`supabase insert ${res.status}: ${body.slice(0, 160)}`);
    }
  }

  async setPrice(tweetId: string, tokenAddress: string, price: number) {
    const q = new URLSearchParams({ tweet_id: `eq.${tweetId}`, token_address: `eq.${tokenAddress}`, price_at_tweet: "is.null" });
    const res = await this.fetchImpl(`${this.url}/rest/v1/calls?${q}`, {
      method: "PATCH",
      headers: this.headers({ prefer: "return=minimal" }),
      body: JSON.stringify({ price_at_tweet: price }),
    });
    if (!res.ok) throw new Error(`supabase update ${res.status}: ${(await res.text()).slice(0, 160)}`);
  }

  private verifiedMissing(status: number, body: string) {
    if (this.noVerifiedColumn || !SupabaseStore.missingColumn(status, body) || !/verified/.test(body)) return false;
    console.warn("[calltrace] calls table has no verified column yet: run supabase/migrations/0005_verified.sql");
    this.noVerifiedColumn = true;
    return true;
  }

  async setVerified(tweetId: string, verified: boolean) {
    if (this.noVerifiedColumn) return;
    const q = new URLSearchParams({ tweet_id: `eq.${tweetId}` });
    const res = await this.fetchImpl(`${this.url}/rest/v1/calls?${q}`, {
      method: "PATCH",
      headers: this.headers({ prefer: "return=minimal" }),
      body: JSON.stringify({ verified }),
    });
    if (!res.ok) {
      const body = await res.text();
      if (this.verifiedMissing(res.status, body)) return;
      throw new Error(`supabase update ${res.status}: ${body.slice(0, 160)}`);
    }
  }

  async kolWallets(handle: string): Promise<KolWallet[]> {
    // Handles are case-insensitive on X; ilike without wildcards is a case-insensitive equals.
    const safe = handle.replace(/[^A-Za-z0-9_]/g, "");
    const q = new URLSearchParams({ select: "handle,wallet,source_url", handle: `ilike.${safe}`, limit: "5" });
    const res = await this.fetchImpl(`${this.url}/rest/v1/kol_wallets?${q}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`supabase kol_wallets ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return ((await res.json()) as any[]).map((r) => ({ handle: r.handle, wallet: r.wallet, sourceUrl: r.source_url }));
  }

  async kolHandles(limit: number): Promise<string[]> {
    const q = new URLSearchParams({ select: "handle", limit: String(limit * 3) });
    const res = await this.fetchImpl(`${this.url}/rest/v1/kol_wallets?${q}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`supabase kol_wallets ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const seen = new Map<string, string>();
    for (const r of (await res.json()) as any[]) if (!seen.has(r.handle.toLowerCase())) seen.set(r.handle.toLowerCase(), r.handle);
    return [...seen.values()].slice(0, limit);
  }

  async kolByWallets(wallets: string[]): Promise<KolWallet[]> {
    const safe = wallets.filter((w) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w));
    if (safe.length === 0) return [];
    const q = new URLSearchParams({ select: "handle,wallet,source_url", wallet: `in.(${safe.join(",")})`, limit: "20" });
    const res = await this.fetchImpl(`${this.url}/rest/v1/kol_wallets?${q}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`supabase kol_wallets ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return ((await res.json()) as any[]).map((r) => ({ handle: r.handle, wallet: r.wallet, sourceUrl: r.source_url }));
  }

  async callsForToken(tokenAddress: string, limit: number): Promise<CallRecord[]> {
    return this.selectCalls({ token_address: `eq.${tokenAddress}`, order: "tweeted_at.asc" }, limit);
  }

  async callsByHandle(handle: string, limit: number): Promise<CallRecord[]> {
    // Handles are case-insensitive on X; ilike without wildcards is a case-insensitive equals.
    const safe = handle.replace(/[^A-Za-z0-9_]/g, "");
    if (!safe) return [];
    return this.selectCalls({ handle: `ilike.${safe}`, order: "tweeted_at.desc" }, limit);
  }

  async recentCalls(sinceIso: string, limit: number): Promise<CallRecord[]> {
    const t = new Date(sinceIso);
    if (Number.isNaN(t.getTime())) return [];
    return this.selectCalls({ tweeted_at: `gte.${t.toISOString()}`, order: "tweeted_at.desc" }, limit);
  }

  private async selectCalls(filter: Record<string, string>, limit: number): Promise<CallRecord[]> {
    const base = "tweet_id,handle,token_address,pool_address,tweeted_at,price_at_tweet,source,created_at";
    const q = new URLSearchParams({
      select: (this.legacySchema ? base : `${base},is_reply,cashtag_count,views,text_hash`) + (this.noVerifiedColumn ? "" : ",verified"),
      ...filter,
      limit: String(limit),
    });
    const res = await this.fetchImpl(`${this.url}/rest/v1/calls?${q}`, { headers: this.headers() });
    if (!res.ok) {
      const body = await res.text();
      if (this.verifiedMissing(res.status, body)) return this.selectCalls(filter, limit);
      if (!this.legacySchema && SupabaseStore.missingColumn(res.status, body)) {
        console.warn("[calltrace] calls table has no spam-signal columns yet: run supabase/migrations/0003_credibility.sql");
        this.legacySchema = true;
        return this.selectCalls(filter, limit);
      }
      throw new Error(`supabase select ${res.status}: ${body.slice(0, 160)}`);
    }
    const rows = (await res.json()) as any[];
    return rows.map((r) => ({
      tweetId: r.tweet_id,
      handle: r.handle,
      tokenAddress: r.token_address,
      poolAddress: r.pool_address,
      tweetedAt: r.tweeted_at,
      priceAtTweet: r.price_at_tweet === null ? null : Number(r.price_at_tweet),
      source: r.source,
      isReply: r.is_reply ?? null,
      cashtagCount: r.cashtag_count ?? null,
      views: r.views === null || r.views === undefined ? null : Number(r.views),
      textHash: r.text_hash ?? null,
      seenAt: r.created_at ?? null,
      verified: r.verified ?? null,
    }));
  }
}

export function storeFromEnv(): CallStore {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? new SupabaseStore(url.replace(/\/$/, ""), key) : new MemoryStore();
}
