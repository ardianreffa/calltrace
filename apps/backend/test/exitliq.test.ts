import { describe, expect, it } from "vitest";
import { exitLiquidity, fetchExitLiquidity } from "../src/exitliq.js";
import { kolPnlUsd } from "../src/frontrun.js";

const TOKEN = "Tok1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const buy = (w: string, usd: number, amt: number) => ({ attributes: { tx_from_address: w, to_token_address: TOKEN, from_token_address: SOL, volume_in_usd: String(usd), to_token_amount: String(amt), block_timestamp: "2026-12-01T00:00:00Z" } });
const sell = (w: string, usd: number, amt: number) => ({ attributes: { tx_from_address: w, from_token_address: TOKEN, to_token_address: SOL, volume_in_usd: String(usd), from_token_amount: String(amt), block_timestamp: "2026-12-01T01:00:00Z" } });

describe("exitLiquidity", () => {
  it("counts buyers underwater at today's price", () => {
    // price now 0.5: A paid 100 for 100 (worth 50, loss), B paid 10 for 100 (worth 50, gain),
    // C bought 100 for 100 and sold all for 150 (gain). D only sold (held from before): ignored.
    const r = exitLiquidity([buy("A", 100, 100), buy("B", 10, 100), buy("C", 100, 100), sell("C", 150, 100), sell("D", 5, 10)], TOKEN, 0.5);
    expect(r.wallets).toBe(3);
    expect(r.atLoss).toBe(1);
    expect(r.atLossPct).toBe(33);
    expect(r.boughtUsd).toBe(210);
    expect(r.netUsd).toBeCloseTo(-50 + 40 + 50);
  });
  it("leaves out excluded wallets", () => {
    const r = exitLiquidity([buy("KOL", 100, 100), buy("A", 100, 100)], TOKEN, 0.1, ["KOL"]);
    expect(r.wallets).toBe(1);
  });
  it("starts with the first hour, widens when complete, keeps the hour when wider windows are busy", async () => {
    const windows: string[] = [];
    const reported: number[] = [];
    const cg: any = {
      poolTradesRange: async (_p: string, o: any) => {
        windows.push(`${o.from}>${o.to}`);
        return { data: [buy("A", 1, 1)], meta: { next_cursor: o.to.endsWith("01:00") ? null : "x" } };
      },
    };
    const tweet = Date.parse("2026-12-01T00:00:00Z") / 1000;
    const r = await fetchExitLiquidity(cg, "pool", TOKEN, tweet, 1, [], Date.parse("2026-12-05T00:00:00Z"), (x) => reported.push(x.windowHours));
    expect(windows[0]).toBe("2026-12-01T00:00>2026-12-01T01:00");
    expect(windows).toContain("2026-12-01T00:00>2026-12-02T00:00");
    expect(windows.at(-1)).toBe("2026-12-01T00:00>2026-12-01T06:00");
    expect(r!.windowHours).toBe(1);
    expect(r!.partial).toBe(false);
    expect(reported).toEqual([1]);
  });
  it("returns the 24h window when it fits in the pages", async () => {
    const cg: any = { poolTradesRange: async () => ({ data: [buy("A", 1, 1)], meta: {} }) };
    const r = await fetchExitLiquidity(cg, "pool", TOKEN, Date.parse("2026-12-01T00:00:00Z") / 1000, 1, [], Date.parse("2026-12-05T00:00:00Z"));
    expect(r!.windowHours).toBe(24);
  });
});

describe("kolPnlUsd", () => {
  it("adds sells and held tokens at today's price", () => {
    const fr: any = { wallet: "W", boughtBeforeUsd: 400, soldAfterUsd: 100, boughtTokens: 1000, soldTokens: 500 };
    expect(kolPnlUsd(fr, 0.2)).toBeCloseTo(100 + 500 * 0.2 - 400);
    expect(kolPnlUsd({ ...fr, wallet: null }, 0.2)).toBeNull();
  });
});
