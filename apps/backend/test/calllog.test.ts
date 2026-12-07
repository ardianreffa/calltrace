import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { groupCalls, median, summarize } from "../src/calllog.js";
import { MemoryStore, type CallRecord } from "../src/store.js";
import { fakeClient } from "./helpers.js";

// X oEmbed stand-in: tweet id -> author handle (missing = 404).
const fakeX = (authors: Record<string, string>) => (async (url: string) => {
  const id = decodeURIComponent(new URL(url).searchParams.get("url") ?? "").match(/status\/(\d+)/)?.[1] ?? "";
  const h = authors[id];
  if (!h) return new Response("{}", { status: 404 });
  return Response.json({ author_url: `https://twitter.com/${h}`, html: `<blockquote><p>$AAA</p>&mdash; N (@${h}) <a href="https://twitter.com/${h}/status/${id}">x</a></blockquote>` });
}) as unknown as typeof fetch;

const call = (tweetId: string, token: string, at: string, extra: Partial<CallRecord> = {}): CallRecord => ({
  tweetId, handle: "kol", tokenAddress: token, poolAddress: `pool_${token}`, tweetedAt: at, priceAtTweet: 1, source: "sighting", ...extra,
});

describe("call log helpers", () => {
  it("keeps the first call per token, newest tokens first, and drops failed author checks", () => {
    const g = groupCalls([
      call("3", "A", "2026-12-03T00:00:00Z"),
      call("1", "A", "2026-12-01T00:00:00Z"),
      call("2", "B", "2026-12-02T00:00:00Z"),
      call("4", "C", "2026-12-04T00:00:00Z", { verified: false }),
    ]);
    expect(g.map((x) => [x.first.tweetId, x.mentions])).toEqual([["2", 1], ["1", 2]]);
  });
  it("medians and counts front-runs", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
    const e: any = (fr: any, pct: number | null) => ({ frontRun: fr, changePct: pct });
    const s = summarize("kol", [e("sold_into_call", -90), e("bought_before", -95), e("no_trades", -50), e("pending", 10), e(null, null)], true);
    expect(s).toMatchObject({ count: 5, medianPct: -70, frontRuns: 1, holdingBefore: 1, checked: 3 });
  });
});

describe("GET /calllog", () => {
  it("lists a handle's calls with prices from one multi-pool call", async () => {
    const store = new MemoryStore();
    await store.upsertCall(call("1", "TokA", "2026-12-01T00:00:00Z", { priceAtTweet: 2 }));
    await store.upsertCall(call("2", "TokA", "2026-12-02T00:00:00Z", { priceAtTweet: 3 }));
    await store.upsertCall(call("3", "TokB", "2026-12-03T00:00:00Z", { handle: "other" }));
    const multi = { data: [{ attributes: { address: "pool_TokA", name: "AAA / SOL", base_token_price_usd: "1" }, relationships: { base_token: { data: { id: "solana_TokA" } } } }] };
    const { client, calls } = fakeClient({ "/onchain/networks/solana/pools/multi/": multi });
    const app = createApp(() => client, store);
    expect((await app.request("/calllog?handle=bad handle")).status).toBe(400);
    const body = await (await app.request("/calllog?handle=KOL")).json();
    expect(body.count).toBe(1);
    expect(body.calls[0]).toMatchObject({ symbol: "AAA", tweetId: "1", mentions: 2, changePct: -50, frontRun: null });
    expect(body.medianPct).toBe(-50);
    expect(body.hasWallet).toBe(false);
    expect(calls.filter((c) => c.url.pathname.includes("/pools/multi/"))).toHaveLength(1);
  });
});

describe("isMajor", () => {
  it("drops majors, stables and wrapped assets, keeps Solana memecoins", async () => {
    const { isMajor } = await import("../src/majors.js");
    for (const s of ["BTC", "$zec", "HYPE", "USDC", "WETH"]) expect(isMajor(s)).toBe(true);
    expect(isMajor("XYZ", "Wrapped Bitcoin (Wormhole)")).toBe(true);
    for (const s of ["BONK", "WIF", "Fartcoin", "mihao", "ANSEM", "Suzy"]) expect(isMajor(s)).toBe(false);
    for (const s of ["STRK", "JUP", "TSLAx", "ZK"]) expect(isMajor(s)).toBe(true);
  });
});

describe("GET /cases", () => {
  it("lists front-run indications across KOLs with a wallet, biggest buy first, readable from any origin", async () => {
    const W = "So11111111111111111111111111111111111111112";
    const store = new MemoryStore([{ handle: "kol", wallet: W, sourceUrl: "https://example.com/proof" }]);
    await store.upsertCall(call("2000000000000000000", "TokA", "2026-12-01T00:00:00Z", { priceAtTweet: 2 }));
    const tweetSec = Math.floor(Date.parse("2026-12-01T00:00:00Z") / 1000);
    const trade = (side: "buy" | "sell", dt: number, usd: number) => ({ attributes: {
      tx_hash: `tx_${side}_${dt}`, block_timestamp: new Date((tweetSec + dt) * 1000).toISOString(), volume_in_usd: String(usd),
      from_token_address: side === "buy" ? "SOL" : "TokA", to_token_address: side === "buy" ? "TokA" : "SOL",
      from_token_amount: "1", to_token_amount: "1", kind: side,
    } });
    const multi = { data: [{ attributes: { address: "pool_TokA", name: "AAA / SOL", base_token_price_usd: "0.01" }, relationships: { base_token: { data: { id: "solana_TokA" } } } }] };
    const { client } = fakeClient({
      "/onchain/networks/solana/pools/multi/": multi,
      [`/onchain/networks/solana/wallets/${W}/trades`]: { data: [trade("buy", -3600, 13800), trade("sell", 3600, 9000)] },
    });
    const app = createApp(() => client, store, fakeX({ "2000000000000000000": "kol" }));
    const res = await app.request("/cases", { headers: { Origin: "https://calltrace-web.vercel.app" } });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = await res.json();
    expect(body.cases).toHaveLength(1);
    expect(body.cases[0]).toMatchObject({ handle: "kol", symbol: "AAA", boughtBeforeUsd: 13800, changePct: -99.5 });
    expect(body.note).toMatch(/not proof/);
  });
  it("never shows a front-run on a sighting whose author X does not confirm (claimed tweet id), and says so in the Call Log", async () => {
    const W = "So11111111111111111111111111111111111111112";
    const store = new MemoryStore([{ handle: "kol", wallet: W, sourceUrl: "https://example.com/proof" }]);
    await store.upsertCall(call("2000000000000000000", "TokA", "2026-12-01T00:00:00Z", { priceAtTweet: 2 }));
    const tweetSec = Math.floor(Date.parse("2026-12-01T00:00:00Z") / 1000);
    const trade = (side: "buy" | "sell", dt: number, usd: number) => ({ attributes: {
      tx_hash: `tx_${side}_${dt}`, block_timestamp: new Date((tweetSec + dt) * 1000).toISOString(), volume_in_usd: String(usd),
      from_token_address: side === "buy" ? "SOL" : "TokA", to_token_address: side === "buy" ? "TokA" : "SOL",
      from_token_amount: "1", to_token_amount: "1", kind: side,
    } });
    const multi = { data: [{ attributes: { address: "pool_TokA", name: "AAA / SOL", base_token_price_usd: "0.01" }, relationships: { base_token: { data: { id: "solana_TokA" } } } }] };
    const { client } = fakeClient({
      "/onchain/networks/solana/pools/multi/": multi,
      [`/onchain/networks/solana/wallets/${W}/trades`]: { data: [trade("buy", -3600, 13800), trade("sell", 3600, 9000)] },
    });
    const app = createApp(() => client, store, fakeX({ "2000000000000000000": "someone_else" }));
    const first = await (await app.request("/calllog?handle=kol")).json();
    expect(first.calls[0].frontRun).toBe("unconfirmed");
    expect(first).toMatchObject({ frontRuns: 0, checked: 0 });
    const res = await app.request("/cases", { headers: { Origin: "https://calltrace-web.vercel.app" } });
    expect((await res.json()).cases).toHaveLength(0);
    // The failed check is saved, so the claimed call drops out of the Call Log once its cache expires.
    expect((await store.callsByHandle("kol", 5))[0].verified).toBe(false);
  });
});

describe("GET /resolve input", () => {
  it("rejects anything that is not a cashtag or a Solana address before calling CoinGecko", async () => {
    const { client, calls } = fakeClient({});
    const app = createApp(() => client, new MemoryStore());
    for (const q of ["hello world", "$", "x".repeat(200), "<script>"]) expect((await app.request(`/resolve?q=${encodeURIComponent(q)}`)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("GET /cases winners", () => {
  it("adds real winning calls (first call per token, author confirmed by X) next to front-run indications", async () => {
    const store = new MemoryStore();
    const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const earlier = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await store.upsertCall(call("2000000000000000001", "TokW", recent, { handle: "late", priceAtTweet: 2 }));
    await store.upsertCall(call("2000000000000000002", "TokW", earlier, { handle: "early", priceAtTweet: 1 }));
    await store.upsertCall(call("2000000000000000003", "TokL", recent, { handle: "loser", priceAtTweet: 1 }));
    await store.upsertCall(call("2000000000000000004", "TokF", recent, { handle: "faker", priceAtTweet: 1 }));
    const pool = (t: string, price: string) => ({ attributes: { address: `pool_${t}`, name: `${t.toUpperCase()} / SOL`, base_token_price_usd: price }, relationships: { base_token: { data: { id: `solana_${t}` } } } });
    const { client } = fakeClient({ "/onchain/networks/solana/pools/multi/": { data: [pool("TokW", "3"), pool("TokL", "0.5"), pool("TokF", "9")] } });
    // faker's tweet was written by someone else, so it never shows.
    const app = createApp(() => client, store, fakeX({ "2000000000000000002": "early", "2000000000000000004": "someone_else" }));
    const body = await (await app.request("/cases")).json();
    expect(body.cases.map((c: any) => [c.kind, c.handle, Math.round(c.changePct)])).toEqual([["win", "early", 200]]);
    expect(body.cases[0]).toMatchObject({ status: "called_early", boughtBeforeUsd: 0, path: [] });
  });
});
