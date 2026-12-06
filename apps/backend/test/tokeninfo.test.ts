import { describe, expect, it } from "vitest";
import { logoFrom, toSafety } from "../src/tokeninfo.js";
import { earliestPool, toPoolSummary } from "../src/resolve.js";

describe("token info", () => {
  it("reads holders, top 10 share and authorities", () => {
    const info = { data: { attributes: {
      image_url: "https://assets.coingecko.com/x.png",
      holders: { count: 2711, distribution_percentage: { top_10: "53.34", "11_20": "6.1", "21_40": "5", rest: "35.5" }, last_updated: "2026-12-05T10:00:00Z" },
      mint_authority: "no", freeze_authority: "yes", developer_address: "DevWallet111111111111111111111111111111111",
    } } };
    expect(toSafety(info)).toEqual({ holders: 2711, top10Pct: 53.34, mintAuthority: "revoked", freezeAuthority: "active", updatedAt: "2026-12-05T10:00:00Z", developerAddress: "DevWallet111111111111111111111111111111111" });
    expect(logoFrom(info)).toBe("https://assets.coingecko.com/x.png");
  });

  it("returns nulls when fields are missing", () => {
    expect(toSafety({ data: { attributes: {} } })).toEqual({ holders: null, top10Pct: null, mintAuthority: null, freezeAuthority: null, updatedAt: null, developerAddress: null });
    expect(toSafety({})).toBeNull();
    expect(logoFrom({ data: { attributes: { image_url: "http://x" } } })).toBeNull();
  });
});

describe("pool stats", () => {
  it("reads 5m/1h change and 1h buys/sells", () => {
    const p = toPoolSummary({ attributes: {
      address: "P", name: "A / SOL",
      price_change_percentage: { m5: "0.4", h1: "-1.25", h24: "3.1" },
      transactions: { h1: { buys: 212, sells: 180, buyers: 150, sellers: 120 } },
    }, relationships: { base_token: { data: { id: "solana_Mint" } } } });
    expect(p).toMatchObject({ change5mPct: 0.4, change1hPct: -1.25, change24hPct: 3.1, txns1h: { buys: 212, sells: 180, buyers: 150, sellers: 120 } });
    expect(toPoolSummary({ attributes: { address: "P" } }).txns1h).toBeNull();
  });
});

describe("launch pool", () => {
  it("is the token's earliest pool, e.g. the pump.fun curve before migration", () => {
    const pools = [
      { poolAddress: "SWAP", tokenAddress: "T", poolCreatedAt: "2026-12-03T00:00:00Z" },
      { poolAddress: "CURVE", tokenAddress: "T", poolCreatedAt: "2026-12-01T09:00:00Z" },
      { poolAddress: "OTHER", tokenAddress: "X", poolCreatedAt: "2026-11-01T00:00:00Z" },
    ] as any[];
    expect(earliestPool(pools, "T")).toEqual({ poolAddress: "CURVE", createdAt: "2026-12-01T09:00:00Z" });
    expect(earliestPool([], "T")).toBeNull();
  });
});
