// Call Log: the Solana tokens one handle has called, as seen by Calltrace (hovers, feed and
// profile sightings, added tweets), with the price change since each first call and the
// front-run result where the handle has a public wallet on file. Seen-by-Calltrace only: an
// honest sample, not every tweet the account ever posted.

import type { CallRecord } from "./store.js";
import type { FrontRunStatus } from "./frontrun.js";

export interface CallLogEntry {
  tokenAddress: string;
  poolAddress: string | null;
  symbol: string | null;
  tweetId: string; // the handle's first call of this token we have seen
  tweetedAt: string;
  priceAtTweet: number | null;
  priceNow: number | null;
  changePct: number | null;
  mentions: number; // tweets by this handle about the token we have seen
  frontRun: FrontRunStatus | "pending" | "unconfirmed" | null; // null = no public wallet on file; unconfirmed = X did not confirm the tweet author, so no flag
}

export interface CallLog {
  handle: string;
  count: number;
  medianPct: number | null;
  frontRuns: number; // sold_into_call (bought before the tweet, sold within hours after)
  holdingBefore: number; // bought_before (bought before the tweet, not sold into the call)
  checked: number; // calls with a finished front-run check
  hasWallet: boolean;
  calls: CallLogEntry[];
}

// First call per token (earliest tweet), newest calls first. Calls whose author check failed
// (someone else's tweet id claimed for this handle) are left out.
export function groupCalls(calls: CallRecord[]): { first: CallRecord; mentions: number }[] {
  const by = new Map<string, { first: CallRecord; mentions: number }>();
  for (const c of calls) {
    if (c.verified === false) continue;
    const g = by.get(c.tokenAddress);
    if (!g) by.set(c.tokenAddress, { first: c, mentions: 1 });
    else {
      g.mentions++;
      if (Date.parse(c.tweetedAt) < Date.parse(g.first.tweetedAt)) g.first = c;
    }
  }
  return [...by.values()].sort((a, b) => Date.parse(b.first.tweetedAt) - Date.parse(a.first.tweetedAt));
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function summarize(handle: string, entries: CallLogEntry[], hasWallet: boolean): CallLog {
  const done = entries.filter((e) => e.frontRun && e.frontRun !== "pending" && e.frontRun !== "unconfirmed");
  return {
    handle,
    count: entries.length,
    medianPct: median(entries.map((e) => e.changePct).filter((x): x is number => x !== null && Number.isFinite(x))),
    frontRuns: done.filter((e) => e.frontRun === "sold_into_call").length,
    holdingBefore: done.filter((e) => e.frontRun === "bought_before").length,
    checked: done.length,
    hasWallet,
    calls: entries,
  };
}
