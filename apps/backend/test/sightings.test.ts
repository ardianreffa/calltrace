import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { MemoryStore, SupabaseStore, type CallRecord } from "../src/store.js";
import { fakeClient, fixture } from "./helpers.js";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const DAY = 1764892800; // 2025-12-05T00:00Z, the day of tweet 1996999999999999999
const routes = () => ({
  "/onchain/search/pools": fixture("search_pools_wif"),
  [`/onchain/networks/solana/tokens/${WIF}/pools`]: fixture("token_pools_wif"),
  [`/onchain/networks/solana/tokens/${WIF}`]: { data: { attributes: { image_url: null } } },
  "/onchain/networks/solana/tokens/": fixture("token_pools_wif"),
  "/onchain/networks/solana/pools/": { data: { attributes: { ohlcv_list: [[DAY + 86400, 3, 3.5, 2.9, 3.1, 1], [DAY, 2.5, 3, 2, 2.8, 1]] } } },
  "/search": fixture("search_coins_wif"),
  "/coins/wif-copycat-eth": { id: "wif-copycat-eth", platforms: { ethereum: "0xabc" } },
  "/coins/dogwifcoin": fixture("coin_dogwifcoin"),
});

const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/sightings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("POST /sightings", () => {
  it("records confident cashtag sightings with their signals and skips junk and repeats", async () => {
    const { client } = fakeClient(routes());
    const store = new MemoryStore();
    const app = createApp(() => client, store);
    const item = { tweet: "1996999999999999999", handle: "early_anon", qs: ["$WIF"], signals: { reply: false, tags: 1, views: 900, th: "a".repeat(64) } };
    const res = await post(app, { items: [item, { tweet: "123", handle: "x", qs: ["$WIF"] }, { tweet: "1996999999999999998", handle: "bad handle!", qs: ["$WIF"] }, { ...item, qs: ["<script>"] }] });
    expect(await res.json()).toEqual({ recorded: 1, skipped: 3 });
    expect(await (await post(app, { items: [item] })).json()).toEqual({ recorded: 0, skipped: 1 });
    const [call] = await store.callsForToken(WIF, 10);
    expect(call).toMatchObject({ tweetId: "1996999999999999999", handle: "early_anon", priceAtTweet: null, isReply: false, cashtagCount: 1, views: 900, source: "sighting" });
    expect(call.tweetedAt).toBe("2025-12-05T17:47:57.000Z");
  });

  it("rejects a body without items", async () => {
    const { client } = fakeClient(routes());
    expect((await post(createApp(() => client, new MemoryStore()), { nope: 1 })).status).toBe(400);
  });

  it("fills the missing price of a sighted call when the token's timeline is built", async () => {
    const { client } = fakeClient(routes());
    const store = new MemoryStore();
    const app = createApp(() => client, store);
    await post(app, { items: [{ tweet: "1996999999999999999", handle: "early_anon", qs: ["$WIF"] }] });
    const body = await (await app.request("/resolve?q=$WIF")).json();
    expect(body.timeline.first[0]).toMatchObject({ handle: "early_anon", priceAtTweet: 2.5 });
    expect((await store.callsForToken(WIF, 10))[0].priceAtTweet).toBe(2.5);
  });
});

describe("one tweet, several tokens", () => {
  it("keeps both tokens of one tweet in memory", async () => {
    const store = new MemoryStore();
    const c = (token: string): CallRecord => ({ tweetId: "1", handle: "a", tokenAddress: token, poolAddress: null, tweetedAt: "2026-12-05T10:00:00Z", priceAtTweet: null, source: "sighting" });
    await store.upsertCall(c("A"));
    await store.upsertCall(c("B"));
    expect(await store.callsForToken("A", 5)).toHaveLength(1);
    expect(await store.callsForToken("B", 5)).toHaveLength(1);
  });

  it("falls back to keying on tweet_id when migration 0004 has not been run", async () => {
    const urls: string[] = [];
    const fakeFetch = (async (url: string) => {
      urls.push(url);
      if (url.includes("tweet_id,token_address")) return new Response('{"code":"42P10","message":"there is no unique or exclusion constraint matching the ON CONFLICT specification"}', { status: 400 });
      return new Response("", { status: 201 });
    }) as typeof fetch;
    const store = new SupabaseStore("https://x.supabase.co", "sb_secret_test", fakeFetch);
    await store.upsertCall({ tweetId: "1", handle: "a", tokenAddress: "A", poolAddress: null, tweetedAt: "2026-12-05T10:00:00Z", priceAtTweet: null, source: "sighting" });
    expect(urls.map((u) => u.split("?")[1])).toEqual(["on_conflict=tweet_id,token_address", "on_conflict=tweet_id"]);
    expect(store.singleTokenKey).toBe(true);
  });
});
