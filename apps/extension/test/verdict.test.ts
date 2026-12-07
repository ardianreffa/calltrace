import { describe, expect, it } from "vitest";
import { verdict } from "../src/card";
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
