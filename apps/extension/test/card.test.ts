import { describe, expect, it } from "vitest";
import { badgesHtml, firstCallerHtml } from "../src/card";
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
  it("short call badge coloured by status, front-run badge only when flagged", () => {
    expect(badgesHtml(tl(), { status: "no_wallet", handle: "x" } as any, null)).toContain("Late · #30/33");
    expect(badgesHtml(tl(), { status: "no_wallet", handle: "x" } as any, null)).not.toContain("Front-run");
    expect(badgesHtml(tl(), { status: "no_trades", handle: "x" } as any, null)).not.toContain("Front-run");
    expect(badgesHtml(tl(), { status: "indication", handle: "x" } as any, null)).toContain('badge danger');
    expect(badgesHtml(tl({ thisCredibleRank: 10 }), null, null)).toContain('class="badge mid"');
    expect(badgesHtml(tl({ thisCredibleRank: 2 }), null, null)).toContain("Early · #2/33");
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
