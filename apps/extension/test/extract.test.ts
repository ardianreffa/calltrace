import { describe, expect, it } from "vitest";
import { extractAddresses, extractCashtags } from "../src/extract";
import { age, usd } from "../src/format";

describe("extract", () => {
  it("finds cashtags, deduped and uppercased", () => {
    expect(extractCashtags("aping $wif and $BONK, then $WIF again")).toEqual(["WIF", "BONK"]);
  });
  it("ignores prices and mid-word dollars", () => {
    expect(extractCashtags("it costs $5 and US$10")).toEqual([]);
  });
  it("finds Solana contract addresses", () => {
    const ca = "4nudep46jxo3zfFX17dtVGDSrw2PGGHuVioxXLbypump";
    expect(extractAddresses(`CA: ${ca} lfg`)).toEqual([ca]);
  });
  it("does not treat a short word as an address", () => {
    expect(extractAddresses("gm everyone this is not a mint")).toEqual([]);
  });
});

describe("format", () => {
  it("formats usd", () => {
    expect(usd(9_500_000)).toBe("$9.50M");
    expect(usd(0.000123)).toBe("$0.000123");
    expect(usd(null)).toBe("n/a");
  });
  it("formats age", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(age("2026-12-05T11:30:00Z", now)).toBe("30m");
    expect(age("2026-12-01T12:00:00Z", now)).toBe("4d");
  });
});
