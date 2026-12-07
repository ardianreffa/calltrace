import { describe, expect, it } from "vitest";
import { badgesHtml, firstCallerHtml, capLineHtml } from "../src/card";
import type { Timeline, TimelineEntry } from "../src/types";

const entry = (rank: number, handle: string, at: string, views: number | null = null): TimelineEntry => ({
  rank, handle, tweetId: `19970000000000000${rank}`, tweetedAt: at, priceAtTweet: 4.2, minutesAfterPool: 100000,
  changeSinceCallPct: 10, vsFirstCallPct: null, flags: [], verified: true, source: "sighting", views,
} as TimelineEntry);

const tl = (extra: Partial<Timeline> = {}): Timeline => ({
  poolCreatedAt: "2023-11-20T00:00:00Z", total: 33, thisRank: 30, first: [], credibleTotal: 33, thisCredibleRank: 30,
  credible: [entry(1, "earliest", "2024-04-09T10:00:00Z")], thisFlags: null, recent24h: 4,
  topRecent: entry(31, "bigcaller", new Date(Date.now() - 3600_000).toISOString(), 120000), ...extra,
} as Timeline);

describe("card helpers", () => {
  it("launch badge from on-chain prices, tiered front-run badges", () => {
    const fl = (c: number) => ({ launchPriceUsd: 0.000004, priceAtTweet: 0.000004 * (1 + c / 100), changePct: c });
    expect(badgesHtml(tl(), null, null)).toBe("");
    expect(badgesHtml(tl(), null, null, fl(80))).toContain('class="badge early"');
    expect(badgesHtml(tl(), null, null, fl(80))).toContain("Up +80.0% from launch");
    expect(badgesHtml(tl(), null, null, fl(480))).toContain('class="badge mid"');
    expect(badgesHtml(tl(), null, null, fl(5100))).toContain("Up 52× from launch");
    expect(badgesHtml(tl(), null, null, fl(5100))).toContain('class="badge late"');
    expect(badgesHtml(tl(), { status: "no_trades", handle: "x" } as any, null)).toBe("");
    expect(badgesHtml(tl(), { status: "sold_into_call", handle: "x" } as any, null)).toContain("⚠ Sold into call");
    expect(badgesHtml(tl(), { status: "bought_before", handle: "x" } as any, null)).toContain('badge hold');
    expect(badgesHtml(tl(), { status: "bought_before", handle: "x" } as any, null)).not.toContain("danger");
  });

  it("old tokens show callers of the last 24h with a link to the tweet", () => {
    const html = firstCallerHtml(tl(), "2023-11-20T00:00:00Z");
    expect(html).toContain("Callers 24h <b>4</b>");
    expect(html).toContain('href="https://x.com/bigcaller/status/1997000000000000031"');
    expect(html).toContain("120K views");
    expect(html).not.toContain("earliest");
  });

  it("young pools show the earliest caller with the call price inline", () => {
    const html = firstCallerHtml(tl(), new Date(Date.now() - 2 * 86_400_000).toISOString());
    expect(html).toContain("Earliest seen");
    expect(html).toContain("@earliest");
    expect(html).toContain("at $4.20");
  });
});

import { firstBuyersHtml } from "../src/card";
describe("first buyers", () => {
  const W = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
  const TX = "5".repeat(88);
  it("lists wallets with Solscan links, tags a known KOL and counts first-minute buyers", () => {
    const html = firstBuyersHtml({ windowMinutes: 10, partial: false, firstMinuteBuyers: 3, buyers: [
      { wallet: W, tx: TX, at: "", usd: 340, secondsAfterLaunch: 5, kolHandle: "bigkol", kolSourceUrl: "https://kolscan.io/account/x" },
    ] }, null);
    expect(html).toContain(`https://solscan.io/account/${W}`);
    expect(html).toContain(`https://solscan.io/tx/${TX}`);
    expect(html).toContain("@bigkol");
    expect(html).toContain("+5s after launch");
    expect(html).toContain("<b>3</b> in 1st min");
  });
  it("explains empty and failed lookups", () => {
    expect(firstBuyersHtml({ windowMinutes: 60, partial: false, firstMinuteBuyers: 0, buyers: [] }, null)).toContain("No buys found in the first 60 min");
    expect(firstBuyersHtml(null, "CoinGecko 403 on pool trades")).toContain("Unavailable (CoinGecko 403 on pool trades)");
    expect(firstBuyersHtml(null, null)).toBe("");
  });
});

import { safetyHtml, statsHtml, storyHtml } from "../src/card";
describe("audit v0.10.4", () => {
  it("first view shows the front-run summary when flagged, else the earliest caller instead of an empty 24h row", () => {
    const fr = { status: "bought_before", handle: "kol", boughtBeforeUsd: 6900, soldAfterUsd: 0, evidence: [] } as any;
    expect(firstCallerHtml(tl(), "2023-11-20T00:00:00Z", fr)).toContain("@kol's wallet bought <b>$6.9K</b> before this tweet");
    const quiet = firstCallerHtml(tl({ recent24h: 0, topRecent: null }), "2023-11-20T00:00:00Z");
    expect(quiet).toContain("Earliest seen");
    expect(quiet).not.toContain("Callers 24h");
  });

  it("first buyers collapse to one line unless a KOL or the creator is among them", () => {
    const W = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    const b = { wallet: W, tx: "5".repeat(88), at: "", usd: 10, secondsAfterLaunch: 0, kolHandle: null, kolSourceUrl: null };
    const plain = firstBuyersHtml({ windowMinutes: 10, partial: false, firstMinuteBuyers: 162, buyers: [b] }, null);
    expect(plain).toContain("<b>162</b> wallets bought in the first minute");
    expect(plain).toContain("sniper-heavy");
    expect(plain).not.toContain("solscan.io/account");
    const creator = firstBuyersHtml({ windowMinutes: 10, partial: false, firstMinuteBuyers: 3, buyers: [{ ...b, isCreator: true }] }, null);
    expect(creator).toContain("creator");
    expect(creator).toContain(`solscan.io/account/${W}`);
  });

  it("story line: peak after the tweet, then now", () => {
    const st = { tweetedAt: "2026-12-01T10:00:00Z", priceAtTweet: 1, candleAt: "", changePct: -92, peakSinceTweet: 3.4, peakAt: "2026-12-01T13:00:00Z", path: [] } as any;
    expect(storyHtml(st).replace(/<[^>]+>/g, "")).toBe("Peak +240% within 3h after tweet → now −92.0%");
    expect(storyHtml({ ...st, peakSinceTweet: 1 }).replace(/<[^>]+>/g, "")).toBe("Never above the tweet price → now −92.0%");
  });

  it("hides empty Buy/Sell and unknown holder cells", () => {
    const p = { poolAddress: "P", name: "A / SOL", dex: null, tokenAddress: "T", priceUsd: 1, liquidityUsd: 1, poolCreatedAt: null, txns1h: { buys: 0, sells: 0, buyers: 0, sellers: 0 } } as any;
    expect(statsHtml(p)).not.toContain("Buy/Sell");
    expect(safetyHtml({ holders: null, top10Pct: null, mintAuthority: null, freezeAuthority: null, updatedAt: null })).toBe("");
    const some = safetyHtml({ holders: 62, top10Pct: null, mintAuthority: "revoked", freezeAuthority: null, updatedAt: null });
    expect(some).toContain("Holders");
    expect(some).not.toContain("Top 10");
  });
});

describe("exitLiquidityHtml", () => {
  const ex = { windowHours: 24, wallets: 1240, atLoss: 1079, atLossPct: 87, boughtUsd: 412_000, netUsd: -298_000, trades: 900, partial: true };
  it("shows wallets, loss share and net, with the window", async () => {
    const { exitLiquidityHtml } = await import("../src/card");
    const h = exitLiquidityHtml(ex, null, null).replace(/<[^>]+>/g, "");
    expect(h).toContain("first 24h after tweet");
    expect(h).toContain("1,240 wallets bought $412.0K");
    expect(h).toContain("87% now at a loss");
    expect(h).toContain("net ≈ −$298.0K");
    expect(h).toContain("first 900 trades read");
  });
  it("adds the flagged KOL wallet's PnL, and hides when empty", async () => {
    const { exitLiquidityHtml } = await import("../src/card");
    const fr: any = { status: "bought_before", handle: "kol", pnlUsd: 1500, evidence: [] };
    expect(exitLiquidityHtml(ex, null, fr).replace(/<[^>]+>/g, "")).toContain("@kol's wallet (bought before): PnL ≈ +$1.5K");
    expect(exitLiquidityHtml(null, null, null)).toBe("");
    expect(exitLiquidityHtml(null, "exit liquidity still loading, hover again in a few seconds", null)).toContain("still loading");
  });
});

describe("capLineHtml", () => {
  it("scales the current cap by the price change", () => {
    const st = { tweetedAt: "2026-12-05T00:00:00Z", priceAtTweet: 0.00028, candleAt: "", changePct: 94, peakSinceTweet: null };
    const h = capLineHtml(st as any, { priceUsd: 0.000544, marketCapUsd: 544_000, fdvUsd: 544_000 });
    expect(h).toContain("Called at <b>$280K MC</b>");
    expect(h).toContain('now <b class="up">$544K MC</b>');
    expect(capLineHtml(st as any, { priceUsd: 0.000544, marketCapUsd: null, fdvUsd: 54_400 })).toContain("$28.0K FDV");
    expect(capLineHtml(st as any, { priceUsd: 0, marketCapUsd: null, fdvUsd: null })).toBe("");
  });
});
