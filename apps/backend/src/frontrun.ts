// Front-run check: did a caller's publicly linked wallet buy the token shortly before the tweet,
// and did it sell into the call? Two tiers, always with evidence, never an accusation:
//   sold_into_call  bought before the tweet and sold within SOLD_INTO_CALL_SEC after it (red)
//   bought_before   bought before the tweet, still holding or sold only later (yellow)

import type { CoinGecko } from "./coingecko.js";

export const BEFORE_WINDOW_SEC = 72 * 3600;
export const AFTER_WINDOW_SEC = 72 * 3600;
// "A few hours": a sell this soon after the call is selling into the buyers the tweet brought.
export const SOLD_INTO_CALL_SEC = 6 * 3600;
const WALLET_PAGES = 4;

export interface KolWallet {
  handle: string;
  wallet: string;
  sourceUrl: string; // public evidence that the wallet belongs to the handle
}

export interface TradeEvidence {
  tx: string;
  at: string;
  side: "buy" | "sell";
  usd: number | null;
  minutesFromTweet: number; // negative = before the tweet
}

export type FrontRunStatus = "sold_into_call" | "bought_before" | "no_trades" | "no_known_wallet";

export interface FrontRunCheck {
  status: FrontRunStatus;
  handle: string;
  wallet: string | null;
  sourceUrl: string | null;
  boughtBeforeUsd: number;
  soldAfterUsd: number;
  evidence: TradeEvidence[]; // largest first, capped
  evidenceCount?: number; // all matching trades, before the cap
  partial?: boolean; // the wallet had more trades than we paged through
  boughtTokens?: number; // token amount bought in the before-window
  soldTokens?: number; // token amount sold in the after-window
}

// Estimated PnL of the flagged wallet on this call: what it sold for after the tweet, plus what it
// still holds from the pre-tweet buys at today's price, minus what it paid. Null when unknown.
export function kolPnlUsd(fr: FrontRunCheck, priceNow: number | null): number | null {
  if (!fr.wallet || fr.boughtBeforeUsd <= 0 || priceNow === null || fr.boughtTokens === undefined) return null;
  const held = Math.max(0, fr.boughtTokens - (fr.soldTokens ?? 0));
  return fr.soldAfterUsd + held * priceNow - fr.boughtBeforeUsd;
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

// Classifies trades of one wallet around one tweet. A buy is a trade that receives the token;
// a sell is one that gives it away. Uses token addresses, not the API's kind, to be explicit.
export function analyzeTrades(trades: any[], token: string, tweetSec: number): Omit<FrontRunCheck, "handle" | "wallet" | "sourceUrl"> {
  const ev: TradeEvidence[] = [];
  let boughtTokens = 0;
  let soldTokens = 0;
  for (const t of trades) {
    const a = t.attributes ?? {};
    if (a.is_anomalous) continue;
    const side = a.to_token_address === token ? "buy" : a.from_token_address === token ? "sell" : null;
    if (!side) continue;
    const sec = Math.floor(Date.parse(a.block_timestamp) / 1000);
    const delta = sec - tweetSec;
    if (side === "buy" && (delta > 0 || delta < -BEFORE_WINDOW_SEC)) continue;
    if (side === "sell" && (delta <= 0 || delta > AFTER_WINDOW_SEC)) continue;
    if (side === "buy") boughtTokens += num(a.to_token_amount) ?? 0;
    else soldTokens += num(a.from_token_amount) ?? 0;
    ev.push({ tx: a.tx_hash, at: a.block_timestamp, side, usd: num(a.volume_in_usd), minutesFromTweet: Math.round(delta / 60) });
  }
  const sum = (side: "buy" | "sell") => ev.filter((e) => e.side === side).reduce((s, e) => s + (e.usd ?? 0), 0);
  const boughtBeforeUsd = sum("buy");
  const soldAfterUsd = sum("sell");
  const hasBuy = ev.some((e) => e.side === "buy");
  const soldIntoCall = ev.some((e) => e.side === "sell" && e.minutesFromTweet * 60 <= SOLD_INTO_CALL_SEC);
  // Largest first: those carry the totals and are the trades a reader should check.
  ev.sort((x, y) => (y.usd ?? 0) - (x.usd ?? 0) || Math.abs(x.minutesFromTweet) - Math.abs(y.minutesFromTweet));
  return {
    status: hasBuy && soldIntoCall ? "sold_into_call" : hasBuy ? "bought_before" : "no_trades",
    boughtBeforeUsd,
    soldAfterUsd,
    evidence: ev.slice(0, 6),
    evidenceCount: ev.length,
    boughtTokens,
    soldTokens,
  };
}

const iso = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16);

export async function checkFrontRun(
  cg: CoinGecko,
  handle: string,
  wallets: KolWallet[],
  token: string,
  tweetSec: number,
): Promise<FrontRunCheck> {
  if (wallets.length === 0) {
    return { status: "no_known_wallet", handle, wallet: null, sourceUrl: null, boughtBeforeUsd: 0, soldAfterUsd: 0, evidence: [] };
  }
  // Check each known wallet (usually one); report the most serious finding.
  const rank: Record<FrontRunStatus, number> = { sold_into_call: 3, bought_before: 2, no_trades: 1, no_known_wallet: 0 };
  let best: FrontRunCheck | null = null;
  for (const w of wallets.slice(0, 3)) {
    // Page through the window (busy wallets have hundreds of trades); a sell on page 3 still counts.
    const trades: any[] = [];
    let cursor: string | undefined;
    let partial = false;
    for (let page = 0; page < WALLET_PAGES; page++) {
      const res = await cg.walletTrades(w.wallet, {
        token,
        from: iso(tweetSec - BEFORE_WINDOW_SEC),
        to: iso(Math.min(tweetSec + AFTER_WINDOW_SEC, Math.floor(Date.now() / 1000))),
        per_page: 300,
        ...(cursor ? { cursor } : {}),
      });
      trades.push(...(res.data ?? []));
      cursor = res.meta?.next_cursor ?? undefined;
      if (!cursor) break;
      if (page === WALLET_PAGES - 1) partial = true;
    }
    const found = { handle, wallet: w.wallet, sourceUrl: w.sourceUrl, ...analyzeTrades(trades, token, tweetSec), partial };
    if (!best || rank[found.status] > rank[best.status]) best = found;
  }
  return best!;
}
