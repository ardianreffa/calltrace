import { describe, expect, it } from "vitest";
import { launchedAfter, pickAmong, pickCandidate } from "../src/context.js";

const tweet = Date.parse("2026-12-04T23:23:00Z");

describe("pickCandidate", () => {
  it("drops a copycat launched after the tweet and picks the token people call", () => {
    const cands = [
      { tokenAddress: "COPY", launchedAt: "2026-12-05T09:00:00Z", calls: 0 }, // resolver's pick, launched later
      { tokenAddress: "REAL", launchedAt: "2026-12-04T13:30:00Z", calls: 12 },
    ];
    expect(pickCandidate(cands, tweet, "COPY")).toBe("REAL");
  });
  it("prefers the called token over a deeper copycat even when both existed", () => {
    const cands = [
      { tokenAddress: "DEEP", launchedAt: "2026-12-01T00:00:00Z", calls: 1 },
      { tokenAddress: "REAL", launchedAt: "2026-12-04T13:30:00Z", calls: 9 },
    ];
    expect(pickCandidate(cands, tweet, "DEEP")).toBe("REAL");
  });
  it("keeps the resolver's pick when nothing says otherwise", () => {
    const cands = [
      { tokenAddress: "A", launchedAt: "2026-12-01T00:00:00Z", calls: 0 },
      { tokenAddress: "B", launchedAt: "2026-12-02T00:00:00Z", calls: 0 },
    ];
    expect(pickCandidate(cands, tweet, "A")).toBeUndefined();
    expect(pickCandidate(cands, null, "A")).toBeUndefined();
  });
  it("falls back to a token that existed at tweet time when the pick did not", () => {
    const cands = [
      { tokenAddress: "LATE", launchedAt: "2026-12-06T00:00:00Z", calls: 0 },
      { tokenAddress: "OLD", launchedAt: "2026-12-01T00:00:00Z", calls: 0 },
    ];
    expect(pickCandidate(cands, tweet, "LATE")).toBe("OLD");
  });
  it("falls back to the deepest token that existed when the pick did not and nobody calls any", () => {
    const cands = [
      { tokenAddress: "LATE", launchedAt: "2026-12-06T00:00:00Z", calls: 0 },
      { tokenAddress: "DEEP", launchedAt: "2026-12-04T13:00:00Z", calls: 0 },
      { tokenAddress: "OLDER", launchedAt: "2026-11-01T00:00:00Z", calls: 0 },
    ];
    expect(pickCandidate(cands, tweet, "LATE")).toBe("DEEP");
  });
});

describe("launchedAfter", () => {
  it("allows clock slack and treats unknown launch as possible", () => {
    expect(launchedAfter("2026-12-04T23:27:00Z", tweet)).toBe(false);
    expect(launchedAfter("2026-12-04T23:40:00Z", tweet)).toBe(true);
    expect(launchedAfter(null, tweet)).toBe(false);
    expect(launchedAfter("2026-12-05T00:00:00Z", null)).toBe(false);
  });
});

describe("pickAmong (several CAs in one tweet)", () => {
  const c = (address: string, o: Partial<{ symbolOk: boolean; launchedAfter: boolean; liquidityUsd: number; calls: number; flagged: boolean }> = {}) =>
    ({ address, symbolOk: true, launchedAfter: false, liquidityUsd: 10_000, calls: 0, flagged: false, ...o });
  it("ignores the author's ❌: the token people call wins (FUD tweet case)", () => {
    const p = pickAmong([c("AUJM", { calls: 5, liquidityUsd: 15_700 }), c("HLXA", { calls: 60, liquidityUsd: 54_400, flagged: true })]);
    expect(p).toMatchObject({ picked: "HLXA", confident: true });
  });
  it("falls back to much deeper liquidity, and stays ambiguous when close", () => {
    expect(pickAmong([c("A", { liquidityUsd: 90_000 }), c("B", { liquidityUsd: 10_000 })])).toMatchObject({ picked: "A", confident: true });
    expect(pickAmong([c("A", { liquidityUsd: 20_000, calls: 2 }), c("B", { liquidityUsd: 15_000, calls: 2 })]).confident).toBe(false);
  });
  it("drops contracts with another ticker or launched after the tweet", () => {
    expect(pickAmong([c("A", { symbolOk: false, calls: 99 }), c("B", { launchedAfter: true, calls: 50 }), c("C")])).toMatchObject({ picked: "C", confident: true });
    expect(pickAmong([c("A", { symbolOk: false })]).picked).toBeNull();
  });
});
