import { describe, expect, it } from "vitest";
import { candleAt, pickResolution, sinceTweet, type Candle } from "../src/history.js";
import { createApp } from "../src/app.js";
import { fakeClient, fixture } from "./helpers.js";

const NOW = Date.parse("2026-12-05T12:00:00Z") / 1000;
const T = Date.parse("2026-12-05T10:02:00Z") / 1000; // tweet, 2h before now

// 5-minute candles, newest first, like CoinGecko's ohlcv_list.
const candles: Candle[] = [
  [T + 600, 2.0, 2.2, 1.9, 2.1, 10],
  [T + 300 - 120, 1.5, 3.0, 1.4, 2.0, 10], // 10:05, peak 3.0
  [T - 120, 1.0, 1.2, 0.9, 1.1, 10], // 10:00 candle contains the tweet at 10:02
  [T - 420, 0.8, 0.9, 0.7, 0.85, 10], // 09:55, before the tweet, its high must not count
];
const ohlcv = { data: { attributes: { ohlcv_list: candles } } };

describe("pickResolution", () => {
  it("uses 1m candles under 3h, 5m under a day, hours under 30 days, days beyond", () => {
    expect(pickResolution(NOW - 1800, NOW)).toMatchObject({ timeframe: "minute", aggregate: 1, stepSec: 60 });
    expect(pickResolution(NOW - 6 * 3600, NOW)).toMatchObject({ timeframe: "minute", aggregate: 5 });
    expect(pickResolution(NOW - 5 * 86400, NOW).timeframe).toBe("hour");
    expect(pickResolution(NOW - 90 * 86400, NOW).timeframe).toBe("day");
  });
});

describe("candleAt", () => {
  it("picks the newest candle that opened at or before the tweet", () => {
    expect(candleAt(candles, T)?.[0]).toBe(T - 120);
  });
  it("returns null when every candle is after the tweet", () => {
    expect(candleAt([[T + 60, 1, 1, 1, 1, 1]], T)).toBeNull();
  });
});

describe("sinceTweet", () => {
  it("computes price at tweet, change and peak since the tweet", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/pools/": ohlcv });
    const s = await sinceTweet(client, "POOL", T, 2.5, NOW);
    expect(s?.priceAtTweet).toBe(1.0);
    expect(s?.changePct).toBeCloseTo(150);
    expect(s?.peakSinceTweet).toBe(3.0);
    expect(s?.peakAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(Date.parse(s!.peakAt!)).toBeGreaterThanOrEqual(T * 1000);
    expect(calls[0].url.pathname).toBe("/api/v3/onchain/networks/solana/pools/POOL/ohlcv/minute");
    expect(calls[0].url.searchParams.get("aggregate")).toBe("1");
    expect(calls[0].url.searchParams.get("before_timestamp")).toBe(String(T + 60));
  });

  it("draws the chart from the tweet price to the current price", async () => {
    const { client } = fakeClient({ "/onchain/networks/solana/pools/": ohlcv });
    const s = await sinceTweet(client, "POOL", T, 2.5, NOW);
    expect(s?.path[0]).toBe(1.0);
    expect(s?.path.at(-1)).toBe(2.5);
  });

  it("ignores tweets in the future", async () => {
    const { client } = fakeClient({});
    expect(await sinceTweet(client, "POOL", NOW + 60, 1, NOW)).toBeNull();
  });
});

describe("GET /resolve with t", () => {
  it("adds sinceTweet, and still answers when history fails", async () => {
    const routes = {
      "/onchain/networks/solana/tokens/": fixture("token_pools_wif"),
    };
    const { client } = fakeClient(routes);
    const res = await createApp(() => client).request(`/resolve?q=EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm&t=${T}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pool.tokenAddress).toBe("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
    expect(body.sinceTweet).toBeNull(); // no OHLCV route in this fake: history failed, card still works
    expect(body.sinceTweetError).toBe("CoinGecko 404 on price history");
  });
});

describe("GET /pill", () => {
  it("rejects bad input and answers plain when history fails", async () => {
    const { client } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("token_pools_wif") });
    const app = createApp(() => client);
    expect((await app.request("/pill?q=$WIF")).status).toBe(400);
    const res = await app.request("/pill?q=EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm&tweet=2129372278702129208");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ changePct: null, atLossPct: null });
  });
});

describe("GET /quote", () => {
  it("re-prices the cached since-tweet history at the fresh pool price", async () => {
    const pools = fixture("token_pools_wif") as { data: { attributes: { address: string; base_token_price_usd: string } }[] };
    const raw = { ...pools.data[0], attributes: { ...pools.data[0].attributes, address: "PxxxAddr11111111111111111111111111", base_token_price_usd: "2.5" } };
    const { client } = fakeClient({
      "/onchain/networks/solana/pools/multi/": { data: [raw] },
      "/onchain/networks/solana/pools/PxxxAddr11111111111111111111111111/ohlcv/": ohlcv,
    });
    const app = createApp(() => client);
    expect((await app.request("/quote?pool=x")).status).toBe(400);
    const tweet = Math.floor(Date.now() / 1000) - 7200;
    const body = await (await app.request(`/quote?pool=PxxxAddr11111111111111111111111111&t=${tweet}`)).json();
    expect(body).toMatchObject({ pool: { priceUsd: 2.5 } });
    expect(body.attribution).toBe("Powered by CoinGecko API");
  });
});
