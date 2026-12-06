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

// Spam signals sent by the extension with a tweet. Anything malformed is dropped (= unknown).
export function parseSignals(get: (k: string) => string | undefined) {
  const int = (k: string, max: number) => {
    const v = get(k);
    if (v === undefined || !/^\d{1,12}$/.test(v)) return null;
    const n = Number(v);
    return n <= max ? n : null;
  };
  const reply = get("reply");
  const th = get("th") ?? "";
  return {
    isReply: reply === "1" ? true : reply === "0" ? false : null,
    cashtagCount: int("tags", 100),
    views: int("views", 1e11),
    textHash: /^[0-9a-f]{64}$/.test(th) ? th : null,
  };
}

export const MAX_CASHTAGS = 3;
export const MIN_VIEWS = 100;
// Views grow after posting, so a low count only counts against a tweet seen when it was this old.
export const VIEWS_SETTLE_MS = 6 * 3600_000;

// Why a call is not counted as credible. Empty = credible. Unknown signals never count against it.
export function spamFlags(c: CallRecord, copyHashes: Set<string>): string[] {
  const flags: string[] = [];
  if (c.verified === false) flags.push("author not confirmed");
  if (c.isReply) flags.push("reply");
  if ((c.cashtagCount ?? 0) > MAX_CASHTAGS) flags.push(`${c.cashtagCount} cashtags`);
  if (c.textHash && copyHashes.has(c.textHash)) flags.push("copy-paste text");
  const age = c.seenAt ? Date.parse(c.seenAt) - Date.parse(c.tweetedAt) : NaN;
  if (c.views !== null && c.views !== undefined && c.views < MIN_VIEWS && age >= VIEWS_SETTLE_MS) flags.push(`under ${MIN_VIEWS} views`);
  return flags;
}

// Text hashes posted by two or more different handles: copy-paste shilling.
export function copyPasteHashes(calls: CallRecord[]): Set<string> {
  const byHash = new Map<string, Set<string>>();
  for (const c of calls) {
    if (!c.textHash) continue;
    const set = byHash.get(c.textHash) ?? new Set<string>();
    set.add(c.handle.toLowerCase());
    byHash.set(c.textHash, set);
  }
  return new Set([...byHash].filter(([, handles]) => handles.size >= 2).map(([h]) => h));
}

export interface TimelineEntry {
  rank: number;
  handle: string;
  tweetId: string;
  tweetedAt: string;
  priceAtTweet: number | null;
  minutesAfterPool: number | null;
  changeSinceCallPct: number | null; // current price vs price at this call
  vsFirstCallPct: number | null; // price at this call vs price at the first call in the same list
  flags: string[]; // spam signals; empty = credible
  verified: boolean | null; // author confirmed through X oEmbed
  source: CallRecord["source"];
  views: number | null; // tweet views when the sighting was recorded
}

export interface Timeline {
  poolCreatedAt: string | null;
  total: number; // all recorded mentions
  thisRank: number | null; // rank of the tweet being viewed among all mentions, if recorded
  first: TimelineEntry[]; // first mentions, raw
  credibleTotal: number;
  thisCredibleRank: number | null;
  credible: TimelineEntry[]; // first credible callers (spam filtered), the list the card features
  thisFlags: string[] | null; // why the viewed tweet is not credible, if recorded
  recent24h: number; // credible calls tweeted in the last 24h
  topRecent: TimelineEntry | null; // the most viewed credible call of the last 24h (latest if no views)
}

const pctChange = (from: number | null, to: number | null) =>
  from !== null && to !== null && from > 0 ? ((to - from) / from) * 100 : null;

export function buildTimeline(
  calls: CallRecord[],
  poolCreatedAt: string | null,
  currentPrice: number | null,
  thisTweetId?: string,
  show = 5,
  now = Date.now(),
): Timeline {
  const sorted = [...calls].sort((a, b) => Date.parse(a.tweetedAt) - Date.parse(b.tweetedAt) || a.tweetId.localeCompare(b.tweetId));
  const copies = copyPasteHashes(sorted);
  const poolMs = poolCreatedAt ? Date.parse(poolCreatedAt) : NaN;
  const rank = (list: { c: CallRecord; flags: string[] }[]): TimelineEntry[] => {
    const firstPrice = list[0]?.c.priceAtTweet ?? null;
    return list.map(({ c, flags }, i) => ({
      rank: i + 1,
      handle: c.handle,
      tweetId: c.tweetId,
      tweetedAt: c.tweetedAt,
      priceAtTweet: c.priceAtTweet,
      minutesAfterPool: Number.isFinite(poolMs) ? Math.round((Date.parse(c.tweetedAt) - poolMs) / 60000) : null,
      changeSinceCallPct: pctChange(c.priceAtTweet, currentPrice),
      vsFirstCallPct: i === 0 ? null : pctChange(firstPrice, c.priceAtTweet),
      flags,
      verified: c.verified ?? null,
      source: c.source,
      views: c.views ?? null,
    }));
  };
  const flagged = sorted.map((c) => ({ c, flags: spamFlags(c, copies) }));
  const all = rank(flagged);
  const credible = rank(flagged.filter((x) => x.flags.length === 0));
  const idx = (list: TimelineEntry[]) => (thisTweetId ? list.findIndex((e) => e.tweetId === thisTweetId) : -1);
  const thisIndex = idx(all);
  const thisCredible = idx(credible);
  const recent = credible.filter((e) => now - Date.parse(e.tweetedAt) <= 24 * 3600_000);
  const topRecent = recent.reduce<TimelineEntry | null>((best, e) => {
    if (!best) return e;
    const bv = best.views ?? -1, ev = e.views ?? -1;
    return ev > bv || (ev === bv && Date.parse(e.tweetedAt) > Date.parse(best.tweetedAt)) ? e : best;
  }, null);
  return {
    poolCreatedAt,
    total: all.length,
    thisRank: thisIndex >= 0 ? thisIndex + 1 : null,
    first: all.slice(0, show),
    credibleTotal: credible.length,
    thisCredibleRank: thisCredible >= 0 ? thisCredible + 1 : null,
    credible: credible.slice(0, show),
    thisFlags: thisIndex >= 0 ? all[thisIndex].flags : null,
    recent24h: recent.length,
    topRecent,
  };
}
