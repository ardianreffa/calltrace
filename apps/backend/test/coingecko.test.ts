import { afterEach, describe, expect, it } from "vitest";
import { CoinGecko, CoinGeckoError } from "../src/coingecko.js";
import { fakeClient, fixture } from "./helpers.js";

describe("CoinGecko client", () => {
  const saved = process.env.CG_KEY;
  afterEach(() => { process.env.CG_KEY = saved; });

  it("refuses to start without CG_KEY", () => {
    delete process.env.CG_KEY;
    expect(() => new CoinGecko()).toThrow(CoinGeckoError);
  });

  it("sends the key as a header and never in the URL", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/wallets/": fixture("wallet_trades") });
    await client.walletTrades("3EKX2bfqj6hKNeM4yMxEDMZB4vGB9RmQcdovgQZb7GGQ");
    expect(calls[0].headers["x-cg-pro-api-key"]).toBe("test-key");
    expect(calls[0].url.toString()).not.toContain("test-key");
  });

  it("builds wallet trades and pnl paths", async () => {
    const { client, calls } = fakeClient({ "/onchain/": {} });
    await client.walletTrades("W1", { token: "T1", from: "2026-12-01", to: "2026-12-05" });
    await client.walletPnl("W1");
    expect(calls[0].url.pathname).toBe("/api/v3/onchain/networks/solana/wallets/W1/trades");
    expect(calls[0].url.searchParams.get("token")).toBe("T1");
    expect(calls[1].url.pathname).toBe("/api/v3/onchain/wallets/W1/pnl");
    expect(calls[1].url.searchParams.get("networks")).toBe("solana");
  });

  it("throws CoinGeckoError on non-2xx", async () => {
    const { client } = fakeClient({});
    await expect(client.token("nope")).rejects.toMatchObject({ status: 404 });
  });
});
