// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { receiptsHtml, verdict } from "../src/card";
import type { ExitLiquidity, FrontRunCheck, SinceTweet } from "../src/types";

const st = (changePct: number) => ({ changePct } as SinceTweet);
const ex = (atLossPct: number, wallets = 20) => ({ windowHours: 24, wallets, atLoss: 0, atLossPct, boughtUsd: 0, netUsd: 0, trades: 0, partial: false } as ExitLiquidity);
const fr = (status: FrontRunCheck["status"]) => ({ status } as FrontRunCheck);

describe("verdict", () => {
  it("says the caller sold into the call as an indication, plus the buyers at a loss", () => {
    expect(verdict(st(-60), fr("sold_into_call"), ex(68))).toEqual({ text: "Indication: caller sold into it · 68% of buyers losing", tone: "down" });
  });
  it("reads a 2x as up 2x with buyers in profit", () => {
    expect(verdict(st(110), null, ex(20))).toEqual({ text: "Up 2.1x since this tweet · most buyers in profit", tone: "up" });
  });
  it("falls back to the price when the buyer sample is too small", () => {
    expect(verdict(st(-35), fr("no_known_wallet"), ex(90, 3))?.text).toBe("Down 35% since this tweet");
  });
  it("uses the price after a front-run when buyers are unknown", () => {
    expect(verdict(st(5), fr("bought_before"), null)?.text).toBe("Indication: caller bought first · about flat");
  });
  it("shows nothing without data", () => {
    expect(verdict(null, null, null)).toBeNull();
  });
});

describe("receiptsHtml", () => {
  const r = { sig: "5".repeat(88), tweetId: "2127618547975426400", handle: "kol", tokenAddress: "So1", symbol: "X", mcUsd: 280000, tweetedAt: "2026-12-01T00:00:00.000Z", saver: "387FRwow6MKDhSwuMULhKjqeXuxoBY4BbbaSntdk9LaH", savedAt: "2026-12-07T00:00:00.000Z", memo: "ct:v1|..." };
  it("shows the count, rows with Solscan links, and the save link", () => {
    const html = receiptsHtml([r], "2127618547975426400", "kol", "CA1");
    expect(html).toContain("Saved on Solana · 1 receipt");
    expect(html).toContain("https://solscan.io/tx/");
    expect(html).toContain("/save?tweet=2127618547975426400&amp;handle=kol&amp;ca=CA1");
  });
  it("offers saving when there are none, and hides without a tweet", () => {
    expect(receiptsHtml([], "2127618547975426400", "kol", "CA1")).toContain("Save this call on Solana");
    expect(receiptsHtml(null, undefined, undefined, "CA1")).toBe("");
  });
});

describe("flashLabel", () => {
  it("puts the original label back after the delay", async () => {
    const { flashLabel } = await import("../src/render");
    const el = document.createElement("button");
    el.innerHTML = "<svg></svg>copy";
    flashLabel(el, "copied", 20);
    flashLabel(el, "copied", 20);
    expect(el.textContent).toBe("copied");
    await new Promise((r) => setTimeout(r, 40));
    expect(el.innerHTML).toBe("<svg></svg>copy");
  });
});
