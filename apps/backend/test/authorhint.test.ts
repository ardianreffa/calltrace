import { describe, expect, it } from "vitest";
import { authorHint } from "../src/authorhint.js";
import { TtlCache } from "../src/cache.js";
import { MemoryStore, type CallRecord } from "../src/store.js";

const REAL = "4B8CdHPZ8ng1CtMP2Jk2W8wGAwJ5nJnap1deVsz2pump";
const COPY = "CboMcopycat1111111111111111111111111111111";
const call = (tweetId: string, token: string, at: string, handle = "sheep"): CallRecord => ({
  tweetId, handle, tokenAddress: token, poolAddress: null, tweetedAt: at, priceAtTweet: null, source: "sighting",
});
const cg: any = { token: async (addr: string) => ({ data: { attributes: { symbol: addr === REAL || addr === COPY ? "BUTTHOLE" : "OTHER" } } }) };

describe("authorHint", () => {
  it("picks the token the author called first with that symbol, ignoring this tweet's own record", async () => {
    const store = new MemoryStore();
    await store.upsertCall(call("100", REAL, "2026-11-15T00:00:00Z"));
    await store.upsertCall(call("200", COPY, "2026-11-16T00:00:00Z"));
    await store.upsertCall(call("300", "Other111111111111111111111111111111111111", "2026-11-10T00:00:00Z"));
    const cache = new TtlCache<string | null>(60_000);
    expect(await authorHint(cg, store, cache, "sheep", "$butthole", "200")).toBe(REAL);
    expect(await authorHint(cg, store, cache, "sheep", "$NOPE")).toBeUndefined();
    expect(await authorHint(cg, store, cache, "someoneelse", "$BUTTHOLE")).toBeUndefined();
  });
});
