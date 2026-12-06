import { describe, expect, it } from "vitest";
import { resolveQuery } from "../src/resolve.js";
import { fakeClient } from "./helpers.js";

const CA = "4B8CdHPZ8ng1CtMP2Jk2W8wGAwJ5nJnap1deVsz2pump";
const PIG = "GyjgPigPigPigPigPigPigPigPigPigPigPigPigpump";
const COPY = "CboMCopyCopyCopyCopyCopyCopyCopyCopyCopypump";
const pool = (addr: string, name: string, base: string, quote: string, liq: number, created = "2026-11-10T00:00:00Z") => ({
  attributes: { address: addr, name, reserve_in_usd: String(liq), pool_created_at: created, base_token_price_usd: "0.0002" },
  relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } }, dex: { data: { id: "pump-fun" } } },
});
const SOL = "So11111111111111111111111111111111111111112";

describe("contract address resolution", () => {
  it("never returns a pool where the address is only the quote token", async () => {
    const { client } = fakeClient({
      [`/onchain/networks/solana/tokens/${CA}/pools`]: { data: [pool("PIGPOOL", "PIG / BUTTHOLE", PIG, CA, 900000), pool("MAIN", "BUTTHOLE / SOL", CA, SOL, 120000)] },
    });
    const r = await resolveQuery(client, CA);
    expect(r?.pool.poolAddress).toBe("MAIN");
    expect(r?.pool.tokenAddress).toBe(CA);
  });

  it("a cashtag uses the contract address posted in the same tweet when the symbols match", async () => {
    const { client } = fakeClient({
      [`/onchain/networks/solana/tokens/${CA}/pools`]: { data: [pool("MAIN", "BUTTHOLE / SOL", CA, SOL, 120000)] },
      "/search": { coins: [] },
      "/onchain/search/pools": { data: [pool("COPYPOOL", "BUTTHOLE / SOL", COPY, SOL, 116000)] },
    });
    const r = await resolveQuery(client, "$BUTTHOLE", Date.now(), CA);
    expect(r?.pool.tokenAddress).toBe(CA);
    expect(r?.source).toBe("contract_address");
  });

  it("ignores the tweet's contract address when it is a different token", async () => {
    const { client } = fakeClient({
      [`/onchain/networks/solana/tokens/${CA}/pools`]: { data: [pool("MAIN", "BUTTHOLE / SOL", CA, SOL, 120000)] },
      "/search": { coins: [] },
      "/onchain/search/pools": { data: [pool("OTHERPOOL", "OTHER / SOL", COPY, SOL, 116000)] },
    });
    const r = await resolveQuery(client, "$OTHER", Date.parse("2026-12-06T00:00:00Z"), CA);
    expect(r?.pool.tokenAddress).toBe(COPY);
  });
});
