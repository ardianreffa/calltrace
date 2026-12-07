// Price at a past moment (the tweet) from CoinGecko pool OHLCV, and the change since then.

import type { CoinGecko, Timeframe } from "./coingecko.js";

// [timestamp_seconds, open, high, low, close, volume], newest first as CoinGecko returns it.
export type Candle = [number, number, number, number, number, number];

export interface Resolution {
  timeframe: Timeframe;
  aggregate: number;
  stepSec: number;
}

export interface SinceTweet {
  tweetedAt: string;
  priceAtTweet: number;
  candleAt: string;
  changePct: number | null;
  // Highest price seen from the tweet until now, and how far the current price sits below it.
  peakSinceTweet: number | null;
  peakAt: string | null; // start of the candle that made the peak
  path: number[]; // up to 24 points: tweet price, closes since, current price; oldest first (card chart)
}

// Shrinks a price series to at most n points (last close of each bucket), oldest first.
export function samplePath(closes: number[], n = 24): number[] {
  if (closes.length <= n) return closes;
  const out: number[] = [];
  for (let i = 1; i <= n; i++) out.push(closes[Math.min(closes.length - 1, Math.round((i * closes.length) / n) - 1)]);
  return out;
}

// Finer candles for recent tweets, coarser ones for old tweets, so one request always covers it.
export function pickResolution(tweetSec: number, nowSec: number): Resolution {
  const age = nowSec - tweetSec;
  // Young tweets get 1-minute candles, so a 30-minute-old tweet still has enough bars for a chart.
  if (age <= 3 * 3600) return { timeframe: "minute", aggregate: 1, stepSec: 60 };
  if (age <= 24 * 3600) return { timeframe: "minute", aggregate: 5, stepSec: 300 };
  if (age <= 30 * 24 * 3600) return { timeframe: "hour", aggregate: 1, stepSec: 3600 };
  return { timeframe: "day", aggregate: 1, stepSec: 86400 };
}

// The candle whose window contains the tweet: the newest candle that opened at or before it.
export function candleAt(candles: Candle[], tweetSec: number): Candle | null {
  let best: Candle | null = null;
  for (const c of candles) if (c[0] <= tweetSec && (!best || c[0] > best[0])) best = c;
  return best;
}

export async function sinceTweet(
  cg: CoinGecko,
  pool: string,
  tweetSec: number,
  currentPrice: number | null,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<SinceTweet | null> {
  if (!Number.isFinite(tweetSec) || tweetSec <= 0 || tweetSec > nowSec) return null;
  const r = pickResolution(tweetSec, nowSec);

  // Candle containing the tweet: ask for candles up to one step after it.
  const atRes = await cg.poolOhlcv(pool, r.timeframe, { aggregate: r.aggregate, beforeTimestamp: tweetSec + r.stepSec, limit: 3 });
  const atList: Candle[] = atRes?.data?.attributes?.ohlcv_list ?? [];
  const c = candleAt(atList, tweetSec);
  if (!c) throw new Error(`no ${r.timeframe} candle at tweet time (got ${atList.length} candles)`);
  // Open of the tweet's candle is the closest price we have to "at the moment of the tweet".
  const priceAtTweet = c[1];

  // Peak from the tweet until now (one request, capped at 1000 candles).
  const span = Math.ceil((nowSec - tweetSec) / r.stepSec) + 1;
  const peakRes = await cg.poolOhlcv(pool, r.timeframe, { aggregate: r.aggregate, limit: Math.min(1000, span) });
  const peakList: Candle[] = peakRes?.data?.attributes?.ohlcv_list ?? [];
  const since = peakList.filter((k) => k[0] >= c[0]).sort((a, b) => a[0] - b[0]);
  const highs = since.map((k) => k[2]);
  const peakSinceTweet = highs.length ? Math.max(...highs) : null;
  const peakCandle = peakSinceTweet !== null ? since[highs.indexOf(peakSinceTweet)] : undefined;
  // Chart runs from the tweet price to the current price, with the closes in between, so even a
  // young tweet with one or two candles still draws TWEET -> NOW.
  const closes = since.map((k) => k[4]);
  const path = samplePath([priceAtTweet, ...closes, ...(currentPrice !== null && currentPrice > 0 ? [currentPrice] : [])]);

  return {
    tweetedAt: new Date(tweetSec * 1000).toISOString(),
    priceAtTweet,
    candleAt: new Date(c[0] * 1000).toISOString(),
    changePct: currentPrice !== null && priceAtTweet > 0 ? ((currentPrice - priceAtTweet) / priceAtTweet) * 100 : null,
    peakSinceTweet,
    peakAt: peakCandle ? new Date(Math.max(peakCandle[0], tweetSec) * 1000).toISOString() : null,
    path,
  };
}
