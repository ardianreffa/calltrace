import { describe, expect, it } from "vitest";
import { analyzeTrades, checkFrontRun } from "../src/frontrun.js";
import { MemoryStore } from "../src/store.js";
import { createApp } from "../src/app.js";
import { fakeClient, fixture } from "./helpers.js";

const TOKEN = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const SOL = "So11111111111111111111111111111111111111112";
const TWEET_ID = "1996999999999999999"; // 2025-12-05T17:47:57Z
const T = 1764956877;

const trade = (tx: string, at: string, side: "buy" | "sell", usd: number, anomalous = false) => ({
  type: "trade",
  attributes: {
    tx_hash: tx,
    block_timestamp: at,
    from_token_address: side === "buy" ? SOL : TOKEN,
    to_token_address: side === "buy" ? TOKEN : SOL,
    volume_in_usd: String(usd),
    is_anomalous: anomalous,
  },
});

const at = (minutes: number) => new Date((T + minutes * 60) * 1000).toISOString();

describe("analyzeTrades", () => {
  it("flags a buy before the tweet followed by a sell after it", () => {
    const r = analyzeTrades([trade("b1", at(-120), "buy", 5000), trade("s1", at(40), "sell", 14000)], TOKEN, T);
    expect(r.status).toBe("sold_into_call");
    expect(r.boughtBeforeUsd).toBe(5000);
    expect(r.soldAfterUsd).toBe(14000);
    expect(r.evidence[0]).toMatchObject({ tx: "s1", side: "sell", minutesFromTweet: 40 });
  });

  it("a sell only after the first hours is not sold_into_call", () => {
    const r = analyzeTrades([trade("b1", at(-120), "buy", 5000), trade("s1", at(7 * 60), "sell", 9000)], TOKEN, T);
    expect(r.status).toBe("bought_before");
    expect(r.soldAfterUsd).toBe(9000);
  });

  it("only a buy before is reported as bought_before", () => {
    expect(analyzeTrades([trade("b1", at(-30), "buy", 100)], TOKEN, T).status).toBe("bought_before");
  });

  it("ignores trades outside the windows, anomalous trades and other tokens", () => {
    const other = { attributes: { tx_hash: "x", block_timestamp: at(-10), from_token_address: SOL, to_token_address: "OTHER", volume_in_usd: "1" } };
    const r = analyzeTrades(
      [trade("old", at(-5 * 24 * 60), "buy", 1), trade("late", at(5 * 24 * 60), "sell", 1), trade("weird", at(-5), "buy", 1, true), other, trade("buyAfter", at(10), "buy", 1)],
      TOKEN,
      T,
    );
    expect(r.status).toBe("no_trades");
    expect(r.evidence).toEqual([]);
  });
});

describe("checkFrontRun", () => {
  it("says no_known_wallet without calling CoinGecko", async () => {
    const { client, calls } = fakeClient({});
    const r = await checkFrontRun(client, "anon", [], TOKEN, T);
    expect(r.status).toBe("no_known_wallet");
    expect(calls).toHaveLength(0);
  });

  it("queries wallet trades for the token in a window around the tweet", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/wallets/": { data: [trade("b1", at(-60), "buy", 1000), trade("s1", at(30), "sell", 3000)] } });
    const r = await checkFrontRun(client, "kol", [{ handle: "kol", wallet: "WALLET1", sourceUrl: "https://example.com/proof" }], TOKEN, T);
    expect(r).toMatchObject({ status: "sold_into_call", wallet: "WALLET1", sourceUrl: "https://example.com/proof" });
    const u = calls[0].url;
    expect(u.pathname).toBe("/api/v3/onchain/networks/solana/wallets/WALLET1/trades");
    expect(u.searchParams.get("token")).toBe(TOKEN);
    expect(u.searchParams.get("from")).toBe("2025-12-02T17:47");
    expect(u.searchParams.get("to")).toBe("2025-12-08T17:47");
  });
});

describe("GET /resolve front-run", () => {
  it("returns the indication for a tweet whose author has a known public wallet", async () => {
    const { client } = fakeClient({
      "/onchain/networks/solana/tokens/": fixture("token_pools_wif"),
      "/onchain/networks/solana/wallets/": { data: [trade("b1", at(-60), "buy", 1000), trade("s1", at(30), "sell", 3000)] },
    });
    const store = new MemoryStore([{ handle: "Big_KOL", wallet: "WALLET1", sourceUrl: "https://example.com/proof" }]);
    const res = await createApp(() => client, store).request(`/resolve?q=${TOKEN}&tweet=${TWEET_ID}&handle=big_kol`);
    const body = await res.json();
    expect(body.frontRun.status).toBe("sold_into_call");
    expect(body.frontRun.evidence.map((e: any) => e.tx)).toEqual(["s1", "b1"]);
  });

  it("returns no_known_wallet for an unknown author", async () => {
    const { client } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("token_pools_wif") });
    const res = await createApp(() => client, new MemoryStore()).request(`/resolve?q=${TOKEN}&tweet=${TWEET_ID}&handle=anon`);
    expect((await res.json()).frontRun.status).toBe("no_known_wallet");
  });

  it("picks up a wallet seeded after the card was first opened (no stale cache)", async () => {
    const { client } = fakeClient({
      "/onchain/networks/solana/tokens/": fixture("token_pools_wif"),
      "/onchain/networks/solana/wallets/": { data: [trade("b1", at(-2), "buy", 436), trade("s1", at(15), "sell", 132)] },
    });
    const wallets: any[] = [];
    const store = new MemoryStore(wallets);
    const app = createApp(() => client, store);
    const url = `/resolve?q=${TOKEN}&tweet=${TWEET_ID}&handle=sh4vwty`;
    expect((await (await app.request(url)).json()).frontRun.status).toBe("no_known_wallet");
    wallets.push({ handle: "sh4vwty", wallet: "WALLET9", sourceUrl: "https://kolscan.io/account/WALLET9" });
    expect((await (await app.request(url)).json()).frontRun.status).toBe("sold_into_call");
  });

  it("pages through busy wallets and lists the largest trades first", async () => {
    let page = 0;
    const small = Array.from({ length: 5 }, (_, i) => trade(`d${i}`, at(-3), "buy", 1.11));
    const fetchImpl = (async (input: URL) => {
      const url = new URL(input);
      if (url.pathname.includes("/tokens/")) return new Response(JSON.stringify(fixture("token_pools_wif")), { status: 200 });
      if (!url.pathname.includes("/wallets/")) return new Response("not found", { status: 404 });
      page++;
      const body = page === 1
        ? { data: [...small, trade("big", at(-90), "buy", 6800)], meta: { next_cursor: "p2" } }
        : { data: [trade("s1", at(20), "sell", 900)], meta: { next_cursor: null } };
      expect(url.searchParams.get("per_page")).toBe("300");
      if (page === 2) expect(url.searchParams.get("cursor")).toBe("p2");
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const { CoinGecko } = await import("../src/coingecko.js");
    const client = new CoinGecko({ apiKey: "k", fetch: fetchImpl });
    const store = new MemoryStore([{ handle: "busy", wallet: "W", sourceUrl: "https://example.com" }]);
    const body = await (await createApp(() => client, store).request(`/resolve?q=${TOKEN}&tweet=${TWEET_ID}&handle=busy`)).json();
    expect(body.frontRun.status).toBe("sold_into_call");
    expect(body.frontRun.evidence[0].tx).toBe("big");
    expect(body.frontRun.evidenceCount).toBe(7);
  });
});
