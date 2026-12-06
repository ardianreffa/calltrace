// On-chain first buyers: the earliest wallets that bought in the token's main pool right after it
// launched, from CoinGecko's pool trades within a time range (Analyst plan). Public on-chain facts
// with Solscan links; a known KOL wallet among them is tagged, with its public source.

import type { CoinGecko } from "./coingecko.js";

export interface FirstBuyer {
  wallet: string;
  tx: string;
  at: string;
  usd: number | null;
  secondsAfterLaunch: number;
  kolHandle: string | null;
  kolSourceUrl: string | null;
  isCreator?: boolean; // the token's developer wallet (from CoinGecko token info)
}

export interface FirstBuyers {
  windowMinutes: number; // how long after launch we looked
  buyers: FirstBuyer[]; // distinct wallets, earliest first
  firstMinuteBuyers: number; // distinct wallets that bought within 60s of launch (sniper signal)
  partial: boolean; // more trades existed than we paged through
  launchPriceUsd?: number | null; // price paid in the first buy after launch (USD per token)
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM (UTC)

// Distinct buying wallets in time order. A buy receives the token (same rule as the front-run check).
// USD per token paid in one buy trade.
function buyPrice(a: any): number | null {
  const p = num(a.price_to_in_usd);
  if (p !== null && p > 0) return p;
  const usd = num(a.volume_in_usd), amt = num(a.to_token_amount);
  return usd !== null && amt ? usd / amt : null;
}

export function earliestBuyers(trades: any[], token: string, launchMs: number, n = 5): Omit<FirstBuyers, "windowMinutes" | "partial"> {
  const buys = trades
    .map((t) => t.attributes ?? {})
    .filter((a) => !a.is_anomalous && a.to_token_address === token && a.tx_from_address && a.block_timestamp)
    .sort((x, y) => Date.parse(x.block_timestamp) - Date.parse(y.block_timestamp) || String(x.tx_hash).localeCompare(String(y.tx_hash)));
  const seen = new Map<string, FirstBuyer>();
  for (const a of buys) {
    if (seen.has(a.tx_from_address)) continue;
    seen.set(a.tx_from_address, {
      wallet: a.tx_from_address,
      tx: a.tx_hash,
      at: a.block_timestamp,
      usd: num(a.volume_in_usd),
      secondsAfterLaunch: Math.max(0, Math.round((Date.parse(a.block_timestamp) - launchMs) / 1000)),
      kolHandle: null,
      kolSourceUrl: null,
    });
  }
  const all = [...seen.values()];
  return {
    buyers: all.slice(0, n),
    firstMinuteBuyers: all.filter((b) => b.secondsAfterLaunch <= 60).length,
    launchPriceUsd: buys.length ? buyPrice(buys[0]) : null,
  };
}

const MAX_PAGES = 3;

async function tradesIn(cg: CoinGecko, pool: string, fromMs: number, toMs: number): Promise<{ trades: any[]; partial: boolean }> {
  const trades: any[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await cg.poolTradesRange(pool, { from: iso(fromMs), to: iso(toMs), cursor, perPage: 300 });
    trades.push(...(res.data ?? []));
    cursor = res.meta?.next_cursor ?? undefined;
    if (!cursor) return { trades, partial: false };
  }
  return { trades, partial: true };
}

// Looks at the first 10 minutes after launch. A busy launch can have more trades than we page
// through, and CoinGecko does not document the sort order, so a partial answer is retried on a
// shorter window (2 min, then 1 min). If nobody bought in 10 minutes, it widens to the first hour.
export async function fetchFirstBuyers(cg: CoinGecko, pool: string, token: string, poolCreatedAt: string, now = Date.now()): Promise<FirstBuyers> {
  const launch = Date.parse(poolCreatedAt);
  if (!Number.isFinite(launch)) throw new Error("pool launch time unknown");
  const from = Math.floor(launch / 60_000) * 60_000;
  const look = async (minutes: number): Promise<FirstBuyers> => {
    const { trades, partial } = await tradesIn(cg, pool, from, Math.min(now, launch + minutes * 60_000));
    return { windowMinutes: minutes, partial, ...earliestBuyers(trades, token, launch) };
  };
  let r = await look(10);
  if (r.buyers.length === 0 && !r.partial) return look(60);
  for (const minutes of [2, 1]) {
    if (!r.partial) break;
    r = await look(minutes);
  }
  return r;
}
