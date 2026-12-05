import { describe, expect, it } from "vitest";
import { buildTimeline, parseSignals } from "../src/timeline.js";
import { SupabaseStore, type CallRecord } from "../src/store.js";

const H = (c: string) => c.repeat(64);
const call = (tweetId: string, handle: string, at: string, extra: Partial<CallRecord> = {}): CallRecord => ({
  tweetId, handle, tokenAddress: "TOKEN", poolAddress: "POOL", tweetedAt: at, priceAtTweet: 1, source: "sighting", ...extra,
});

describe("parseSignals", () => {
  it("keeps well-formed signals and drops the rest", () => {
    const q: Record<string, string> = { reply: "1", tags: "4", views: "1200", th: H("a") };
    expect(parseSignals((k) => q[k])).toEqual({ isReply: true, cashtagCount: 4, views: 1200, textHash: H("a") });
    const bad: Record<string, string> = { reply: "yes", tags: "-1", views: "1e9", th: "zz" };
    expect(parseSignals((k) => bad[k])).toEqual({ isReply: null, cashtagCount: null, views: null, textHash: null });
  });
});

describe("credible callers", () => {
  it("filters replies, cashtag spam, copy-paste text and settled low views, but keeps unknowns", () => {
    const calls = [
      call("1", "replyguy", "2026-12-05T10:00:00Z", { isReply: true }),
      call("2", "spammer", "2026-12-05T10:05:00Z", { cashtagCount: 8 }),
      call("3", "bot_a", "2026-12-05T10:06:00Z", { textHash: H("b") }),
      call("4", "bot_b", "2026-12-05T10:07:00Z", { textHash: H("b") }),
      call("5", "ghost", "2026-12-05T10:08:00Z", { views: 12, seenAt: "2026-12-05T20:00:00Z" }),
      call("6", "fresh", "2026-12-05T10:09:00Z", { views: 12, seenAt: "2026-12-05T10:20:00Z" }), // too new to judge
      call("7", "real", "2026-12-05T10:10:00Z", { isReply: false, cashtagCount: 1, views: 5000, textHash: H("c") }),
      call("8", "seeded", "2026-12-05T10:11:00Z", { source: "seed" }), // no signals = unknown, kept
    ];
    const tl = buildTimeline(calls, null, 2, "4");
    expect(tl.total).toBe(8);
    expect(tl.first[0].flags).toEqual(["reply"]);
    expect(tl.first[1].flags).toEqual(["8 cashtags"]);
    expect(tl.credible.map((e) => e.handle)).toEqual(["fresh", "real", "seeded"]);
    expect(tl.credibleTotal).toBe(3);
    expect(tl.credible[0].rank).toBe(1);
    expect(tl.thisFlags).toEqual(["copy-paste text"]);
    expect(tl.thisCredibleRank).toBeNull();
    expect(buildTimeline(calls, null, 2, "1").first.find((e) => e.handle === "ghost")!.flags).toEqual(["under 100 views"]);
  });

  it("does not flag the same handle posting the same text twice as copy-paste", () => {
    const tl = buildTimeline([call("1", "a", "2026-12-05T10:00:00Z", { textHash: H("d") }), call("2", "A", "2026-12-05T11:00:00Z", { textHash: H("d") })], null, 1);
    expect(tl.credibleTotal).toBe(2);
  });
});

describe("SupabaseStore before migration 0003", () => {
  it("falls back to the old columns when the new ones are missing", async () => {
    const bodies: any[] = [];
    let n = 0;
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      n++;
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if ("is_reply" in body) return new Response('{"code":"PGRST204","message":"Could not find the \'is_reply\' column"}', { status: 400 });
        return new Response("", { status: 201 });
      }
      return new Response("[]", { status: 200 });
    }) as typeof fetch;
    const store = new SupabaseStore("https://x.supabase.co", "sb_secret_test", fakeFetch);
    await store.upsertCall(call("1", "a", "2026-12-05T10:00:00Z", { isReply: false }));
    expect(bodies).toHaveLength(2);
    expect("is_reply" in bodies[1]).toBe(false);
    expect(store.legacySchema).toBe(true);
    expect(n).toBe(2);
  });
});
