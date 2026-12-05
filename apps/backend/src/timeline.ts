// Who called a token first: builds the ordered list of recorded calls for one token.

import type { CallRecord } from "./store.js";

export const TWEET_ID = /^\d{15,20}$/;
export const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

// Tweet ids are snowflakes: (id >> 22) + Twitter epoch = creation time in ms. The server derives
// the time from the id itself, so a client cannot backdate a call.
export function snowflakeToUnix(id: string): number | null {
  if (!TWEET_ID.test(id)) return null;
  return Math.floor(Number((BigInt(id) >> 22n) + 1288834974657n) / 1000);
}

export interface TimelineEntry {
  rank: number;
  handle: string;
  tweetId: string;
  tweetedAt: string;
  priceAtTweet: number | null;
  minutesAfterPool: number | null;
  changeSinceCallPct: number | null; // current price vs price at this call
  vsFirstCallPct: number | null; // price at this call vs price at the first call
}

export interface Timeline {
  poolCreatedAt: string | null;
  total: number;
  thisRank: number | null; // rank of the tweet being viewed, if recorded
  first: TimelineEntry[];
}

const pctChange = (from: number | null, to: number | null) =>
  from !== null && to !== null && from > 0 ? ((to - from) / from) * 100 : null;

export function buildTimeline(
  calls: CallRecord[],
  poolCreatedAt: string | null,
  currentPrice: number | null,
  thisTweetId?: string,
  show = 5,
): Timeline {
  const sorted = [...calls].sort((a, b) => Date.parse(a.tweetedAt) - Date.parse(b.tweetedAt) || a.tweetId.localeCompare(b.tweetId));
  const firstPrice = sorted[0]?.priceAtTweet ?? null;
  const poolMs = poolCreatedAt ? Date.parse(poolCreatedAt) : NaN;
  const entries = sorted.map((c, i): TimelineEntry => ({
    rank: i + 1,
    handle: c.handle,
    tweetId: c.tweetId,
    tweetedAt: c.tweetedAt,
    priceAtTweet: c.priceAtTweet,
    minutesAfterPool: Number.isFinite(poolMs) ? Math.round((Date.parse(c.tweetedAt) - poolMs) / 60000) : null,
    changeSinceCallPct: pctChange(c.priceAtTweet, currentPrice),
    vsFirstCallPct: i === 0 ? null : pctChange(firstPrice, c.priceAtTweet),
  }));
  const thisIndex = thisTweetId ? entries.findIndex((e) => e.tweetId === thisTweetId) : -1;
  return {
    poolCreatedAt,
    total: entries.length,
    thisRank: thisIndex >= 0 ? thisIndex + 1 : null,
    first: entries.slice(0, show),
  };
}
