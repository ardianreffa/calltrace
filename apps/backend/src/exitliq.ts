// Exit Liquidity Meter: who bought after this tweet, and how are they doing now?
// From CoinGecko pool trades in a window right after the tweet (Analyst plan). Per wallet:
// what it paid, what it sold for inside the window, and what it still holds at today's price.
// Sells after the window are not seen, so "at a loss" means "if they still hold".

import type { CoinGecko } from "./coingecko.js";

export interface ExitLiquidity {
  windowHours: number; // how long after the tweet we looked
  wallets: number; // distinct wallets that bought in the window
  atLoss: number; // of those, how many are underwater now
  atLossPct: number | null; // atLoss / wallets, 0-100
  boughtUsd: number; // total paid by those wallets in the window
  netUsd: number; // their estimated PnL now (negative = loss)
  trades: number; // trades read
  partial: boolean; // more trades existed than we paged through
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM (UTC)

// Pure part, testable: trades in, meter out. `exclude` drops wallets (e.g. a flagged KOL wallet,
// which is shown separately and is not exit liquidity).
export function exitLiquidity(trades: any[], token: string, priceNow: number, exclude: string[] = []): Omit<ExitLiquidity, "windowHours" | "partial"> {
  type W = { paid: number; got: number; bought: number; sold: number };
  const per = new Map<string, W>();
  let read = 0;
  for (const t of trades) {
    const a = t.attributes ?? {};
    if (a.is_anomalous || !a.tx_from_address || exclude.includes(a.tx_from_address)) continue;
    const side = a.to_token_address === token ? "buy" : a.from_token_address === token ? "sell" : null;
    if (!side) continue;
    read++;
    const w = per.get(a.tx_from_address) ?? { paid: 0, got: 0, bought: 0, sold: 0 };
    const usd = num(a.volume_in_usd) ?? 0;
    if (side === "buy") { w.paid += usd; w.bought += num(a.to_token_amount) ?? 0; }
    else { w.got += usd; w.sold += num(a.from_token_amount) ?? 0; }
    per.set(a.tx_from_address, w);
  }
  let wallets = 0, atLoss = 0, boughtUsd = 0, netUsd = 0;
  for (const w of per.values()) {
    if (w.bought <= 0 || w.paid <= 0) continue; // sellers only: bought before the tweet
    wallets++;
    // Sold more than bought in the window = also had older tokens; count only the window buys.
    const soldShare = Math.min(1, w.sold / w.bought);
    const got = w.sold > 0 ? w.got * Math.min(1, w.bought / w.sold) : 0;
    const pnl = got + w.bought * (1 - soldShare) * priceNow - w.paid;
    boughtUsd += w.paid;
    netUsd += pnl;
    if (pnl < 0) atLoss++;
  }
  return { wallets, atLoss, atLossPct: wallets ? Math.round((atLoss / wallets) * 100) : null, boughtUsd, netUsd, trades: read };
}

const MAX_PAGES = 3;

// Fast first: the first hour after the tweet (where most of the reaction is), then, if that was
// read in full, the first 24h, then 6h if 24h had more trades than we page through. Each finished
// step is reported through onResult, so a caller that cannot wait still has the best answer so far.
// The numbers always describe a stated window, never a random slice.
export async function fetchExitLiquidity(
  cg: CoinGecko, pool: string, token: string, tweetSec: number, priceNow: number,
  exclude: string[] = [], now = Date.now(), onResult?: (r: ExitLiquidity) => void,
): Promise<ExitLiquidity | null> {
  const from = tweetSec * 1000;
  if (!Number.isFinite(from) || from >= now) return null;
  const look = async (hours: number): Promise<ExitLiquidity> => {
    const to = Math.min(now, from + hours * 3600_000);
    const trades: any[] = [];
    let cursor: string | undefined;
    let partial = true;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await cg.poolTradesRange(pool, { from: iso(from), to: iso(to), cursor, perPage: 300 });
      trades.push(...(res.data ?? []));
      cursor = res.meta?.next_cursor ?? undefined;
      if (!cursor) { partial = false; break; }
    }
    const r = { windowHours: hours, partial, ...exitLiquidity(trades, token, priceNow, exclude) };
    if (!partial || hours === 1) onResult?.(r); // only answers that cover their whole window
    return r;
  };
  let best = await look(1);
  // The window already reaches now (young tweet), or the first hour was already too busy.
  if (best.partial || from + 3600_000 >= now) return best;
  try {
    const day = await look(24);
    if (!day.partial) return day;
    const six = await look(6);
    return six.partial ? best : six; // a partial wider window is a slice; the full first hour is honest
  } catch (err) {
    console.warn("[calltrace] exit liquidity: wider window failed, keeping the first hour:", err instanceof Error ? err.message : err);
    return best;
  }
}
