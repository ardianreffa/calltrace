import { describe, expect, it } from "vitest";
import { earliestBuyers, fetchFirstBuyers } from "../src/firstbuyers.js";
import { fakeClient } from "./helpers.js";

const TOKEN = "Tok1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const trade = (wallet: string, at: string, side: "buy" | "sell", usd = 100, tx = `${wallet}-${at}`) => ({
  attributes: {
    tx_hash: tx, tx_from_address: wallet, block_timestamp: at, volume_in_usd: String(usd), is_anomalous: false,
    from_token_address: side === "buy" ? SOL : TOKEN, to_token_address: side === "buy" ? TOKEN : SOL,
  },
});
const launch = Date.parse("2026-12-01T10:00:00Z");

describe("earliestBuyers", () => {
  it("returns distinct buying wallets in time order and counts first-minute snipers", () => {
    const r = earliestBuyers([
      trade("C", "2026-12-01T10:03:00Z", "buy"),
      trade("A", "2026-12-01T10:00:05Z", "buy", 340),
      trade("S", "2026-12-01T10:00:01Z", "sell"),
      trade("A", "2026-12-01T10:00:30Z", "buy"),
      trade("B", "2026-12-01T10:00:40Z", "buy"),
    ], TOKEN, launch);
    expect(r.buyers.map((b) => b.wallet)).toEqual(["A", "B", "C"]);
    expect(r.buyers[0]).toMatchObject({ secondsAfterLaunch: 5, usd: 340 });
    expect(r.firstMinuteBuyers).toBe(2);
  });
});

describe("fetchFirstBuyers", () => {
  it("queries the pool's trades from launch for 10 minutes", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/pools/POOL/trades/range": { data: [trade("A", "2026-12-01T10:00:05Z", "buy")], meta: { next_cursor: null } } });
    const r = await fetchFirstBuyers(client, "POOL", TOKEN, "2026-12-01T10:00:00Z", launch + 86_400_000);
    expect(r).toMatchObject({ windowMinutes: 10, partial: false });
    expect(r.buyers[0].wallet).toBe("A");
    expect(calls[0].url.searchParams.get("from")).toBe("2026-12-01T10:00");
    expect(calls[0].url.searchParams.get("to")).toBe("2026-12-01T10:10");
  });

  it("widens to the first hour when nobody bought in 10 minutes", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/pools/POOL/trades/range": { data: [], meta: { next_cursor: null } } });
    const r = await fetchFirstBuyers(client, "POOL", TOKEN, "2026-12-01T10:00:00Z", launch + 86_400_000);
    expect(r.windowMinutes).toBe(60);
    expect(calls.at(-1)!.url.searchParams.get("to")).toBe("2026-12-01T11:00");
  });

  it("retries a shorter window when a busy launch has more trades than we page", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/pools/POOL/trades/range": { data: [trade("A", "2026-12-01T10:00:05Z", "buy")], meta: { next_cursor: "more" } } });
    const r = await fetchFirstBuyers(client, "POOL", TOKEN, "2026-12-01T10:00:00Z", launch + 86_400_000);
    expect(r).toMatchObject({ windowMinutes: 1, partial: true });
    expect(calls).toHaveLength(9); // 3 pages each for 10, 2 and 1 minute
  });
});
