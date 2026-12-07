import { describe, expect, it } from "vitest";
import { pickCandidate } from "../src/context.js";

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
});
