import { describe, expect, it } from "vitest";
import { buildTimeline, snowflakeToUnix } from "../src/timeline.js";
import { MemoryStore, SupabaseStore, type CallRecord } from "../src/store.js";
import { createApp } from "../src/app.js";
import { fakeClient, fixture } from "./helpers.js";

const call = (tweetId: string, handle: string, at: string, price: number | null): CallRecord => ({
  tweetId, handle, tokenAddress: "TOKEN", poolAddress: "POOL", tweetedAt: at, priceAtTweet: price, source: "sighting",
});

describe("snowflakeToUnix", () => {
  it("decodes a tweet id to its creation time", () => {
    expect(snowflakeToUnix("1996999999999999999")).toBe(1764956877);
  });
  it("rejects non-ids", () => {
    expect(snowflakeToUnix("123")).toBeNull();
    expect(snowflakeToUnix("abc")).toBeNull();
  });
});

describe("buildTimeline", () => {
  it("orders calls by time, measures from pool creation and from the first call", () => {
    const tl = buildTimeline(
      [call("3", "bigkol", "2026-12-05T12:00:00Z", 4), call("1", "early", "2026-12-05T10:30:00Z", 1), call("2", "mid", "2026-12-05T11:00:00Z", 2)],
      "2026-12-05T10:00:00Z",
      2,
      "3",
    );
    expect(tl.total).toBe(3);
    expect(tl.thisRank).toBe(3);
    expect(tl.first.map((e) => e.handle)).toEqual(["early", "mid", "bigkol"]);
    expect(tl.first[0]).toMatchObject({ rank: 1, minutesAfterPool: 30, changeSinceCallPct: 100, vsFirstCallPct: null });
    expect(tl.first[2]).toMatchObject({ vsFirstCallPct: 300, changeSinceCallPct: -50 });
  });
});

describe("MemoryStore", () => {
  it("keeps the first sighting of a tweet", async () => {
    const s = new MemoryStore();
    await s.upsertCall(call("1", "a", "2026-12-05T10:00:00Z", 1));
    await s.upsertCall(call("1", "a", "2026-12-05T10:00:00Z", 99));
    expect((await s.callsForToken("TOKEN", 10))[0].priceAtTweet).toBe(1);
  });
});

describe("SupabaseStore", () => {
  it("upserts with ignore-duplicates and the service key, and selects ordered by time", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return new Response(init?.method === "POST" ? null : JSON.stringify([{ tweet_id: "1", handle: "a", token_address: "TOKEN", pool_address: "P", tweeted_at: "2026-12-05T10:00:00Z", price_at_tweet: "1.5", source: "sighting" }]), { status: init?.method === "POST" ? 201 : 200 });
    }) as unknown as typeof fetch;
    const s = new SupabaseStore("https://x.supabase.co", "service-key", fetchImpl);
    await s.upsertCall(call("1", "a", "2026-12-05T10:00:00Z", 1.5));
    const rows = await s.callsForToken("TOKEN", 5);
    expect(seen[0].url).toBe("https://x.supabase.co/rest/v1/calls?on_conflict=tweet_id,token_address");
    expect((seen[0].init?.headers as any).prefer).toContain("ignore-duplicates");
    expect((seen[0].init?.headers as any).authorization).toBe("Bearer service-key");
    expect(seen[1].url).toContain("token_address=eq.TOKEN");
    expect(seen[1].url).toContain("order=tweeted_at.asc");
    expect(rows[0].priceAtTweet).toBe(1.5);
  });

  it("sends a new-style sb_secret key only as apikey", async () => {
    let headers: any;
    const fetchImpl = (async (_url: string, init?: RequestInit) => { headers = init?.headers; return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
    await new SupabaseStore("https://x.supabase.co", "sb_secret_abc", fetchImpl).upsertCall(call("1", "a", "2026-12-05T10:00:00Z", 1));
    expect(headers.apikey).toBe("sb_secret_abc");
    expect(headers.authorization).toBeUndefined();
  });
});

describe("GET /resolve with tweet + handle", () => {
  it("records each viewed tweet and ranks it in the timeline", async () => {
    const { client } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("token_pools_wif") });
    const app = createApp(() => client, new MemoryStore());
    const ca = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
    // Later tweet viewed first: rank must still follow tweet time, not viewing order.
    await app.request(`/resolve?q=${ca}&tweet=1996999999999999999&handle=late_kol`);
    const res = await app.request(`/resolve?q=${ca}&tweet=1996000000000000000&handle=@early_anon`);
    const body = await res.json();
    expect(body.timeline.total).toBe(2);
    expect(body.timeline.thisRank).toBe(1);
    expect(body.timeline.first.map((e: any) => e.handle)).toEqual(["early_anon", "late_kol"]);
  });

  it("ignores a malformed handle or tweet id instead of recording it", async () => {
    const { client } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("token_pools_wif") });
    const store = new MemoryStore();
    const app = createApp(() => client, store);
    await app.request(`/resolve?q=EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm&tweet=1996999999999999999&handle=<script>`);
    expect(await store.callsForToken("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", 10)).toEqual([]);
  });
});

describe("recent callers", () => {
  it("counts credible calls of the last 24h and picks the most viewed", () => {
    const now = Date.parse("2026-12-06T12:00:00Z");
    const tl = buildTimeline(
      [
        { ...call("1", "old", "2026-11-01T10:00:00Z", 1), views: 900000 },
        { ...call("2", "small", "2026-12-06T08:00:00Z", 2), views: 3000 },
        { ...call("3", "big", "2026-12-06T02:00:00Z", 2), views: 120000 },
        { ...call("4", "late", "2026-12-06T11:00:00Z", 2), views: null },
      ],
      "2026-10-01T00:00:00Z", 2, undefined, 5, now,
    );
    expect(tl.recent24h).toBe(3);
    expect(tl.topRecent?.handle).toBe("big");
    expect(tl.topRecent?.views).toBe(120000);
  });
});
