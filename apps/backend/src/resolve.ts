// Turns a cashtag or contract address into one Solana token + its main pool.
//
// Order of trust:
// 1. A contract address in the tweet always wins.
// 2. A ticker that matches a coin listed on CoinGecko with a Solana mint (best market cap rank first).
// 3. Otherwise the deepest pool among on-chain matches that pass a minimum liquidity and age,
//    flagged low confidence, with alternatives so the UI can ask "did you mean".

import type { CoinGecko } from "./coingecko.js";

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const MIN_LIQUIDITY_USD = 10_000;
export const MIN_POOL_AGE_MS = 60 * 60 * 1000;

export interface PoolSummary {
  poolAddress: string;
  name: string;
  dex: string | null;
  tokenAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  poolCreatedAt: string | null;
  change5mPct: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
  txns1h: Txns | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
}

// Buy and sell transactions (and distinct wallets) in a window, from the pool's on-chain stats.
export interface Txns { buys: number; sells: number; buyers: number | null; sellers: number | null }

function txns(t: any): Txns | null {
  if (!t || t.buys === undefined || t.sells === undefined) return null;
  return { buys: Number(t.buys), sells: Number(t.sells), buyers: num(t.buyers), sellers: num(t.sellers) };
}

export type Confidence = "high" | "medium" | "low";

export interface Resolution {
  pool: PoolSummary;
  confidence: Confidence;
  source: "contract_address" | "coingecko_listing" | "onchain_search";
  coinId?: string;
  alternatives: PoolSummary[];
  // The token's earliest pool (e.g. the pump.fun bonding curve before migration). Launch time and
  // first buyers come from here; price and liquidity come from the deepest pool.
  launch: { poolAddress: string; createdAt: string } | null;
}

const stripNetwork = (id?: string) => (id ? id.replace(/^solana_/, "") : "");
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

// "$WIF", "wif" and "WIF" are the same symbol. dogwifhat's on-chain symbol is literally "$WIF".
export const normSymbol = (s: string) => s.trim().replace(/^\$+/, "").toUpperCase();
const baseSymbol = (p: PoolSummary) => normSymbol(p.name.split(" / ")[0] ?? "");

export function toPoolSummary(pool: any): PoolSummary {
  const a = pool.attributes ?? {};
  return {
    poolAddress: a.address,
    name: a.name ?? "",
    dex: stripNetwork(pool.relationships?.dex?.data?.id) || null,
    tokenAddress: stripNetwork(pool.relationships?.base_token?.data?.id),
    priceUsd: num(a.base_token_price_usd),
    liquidityUsd: num(a.reserve_in_usd),
    poolCreatedAt: a.pool_created_at ?? null,
    change5mPct: num(a.price_change_percentage?.m5),
    change1hPct: num(a.price_change_percentage?.h1),
    change24hPct: num(a.price_change_percentage?.h24),
    txns1h: txns(a.transactions?.h1),
    volume24hUsd: num(a.volume_usd?.h24),
    marketCapUsd: num(a.market_cap_usd),
    fdvUsd: num(a.fdv_usd),
  };
}

const byLiquidity = (x: PoolSummary, y: PoolSummary) => (y.liquidityUsd ?? 0) - (x.liquidityUsd ?? 0);

// Deepest pool where `token` is the BASE token. A token's pool list also holds pairs where it is
// only the quote side (e.g. PIG / BUTTHOLE when looking up BUTTHOLE): those describe another token.
export function deepestPool(pools: any[], token?: string): PoolSummary | null {
  const list = pools.map(toPoolSummary).filter((p) => p.poolAddress && p.tokenAddress && (!token || p.tokenAddress === token));
  list.sort(byLiquidity);
  return list[0] ?? null;
}

// Best pool per distinct token, deepest first.
function bestPerToken(pools: PoolSummary[]): PoolSummary[] {
  const best = new Map<string, PoolSummary>();
  for (const p of [...pools].sort(byLiquidity)) if (!best.has(p.tokenAddress)) best.set(p.tokenAddress, p);
  return [...best.values()];
}

export function earliestPool(pools: PoolSummary[], token: string): { poolAddress: string; createdAt: string } | null {
  let best: { poolAddress: string; createdAt: string } | null = null;
  for (const p of pools) {
    if (p.tokenAddress !== token || !p.poolCreatedAt || !p.poolAddress) continue;
    if (!best || Date.parse(p.poolCreatedAt) < Date.parse(best.createdAt)) best = { poolAddress: p.poolAddress, createdAt: p.poolCreatedAt };
  }
  return best;
}

export function passesFloor(p: PoolSummary, now = Date.now()) {
  const oldEnough = p.poolCreatedAt ? now - Date.parse(p.poolCreatedAt) >= MIN_POOL_AGE_MS : false;
  return (p.liquidityUsd ?? 0) >= MIN_LIQUIDITY_USD && oldEnough;
}

// Finds the Solana mint of the best-ranked CoinGecko-listed coin with this symbol, if any.
async function listedSolanaMint(cg: CoinGecko, symbol: string): Promise<{ id: string; mint: string } | null> {
  const res = await cg.searchCoins(symbol);
  const coins = (res.coins ?? [])
    .filter((c: any) => normSymbol(c.symbol ?? "") === symbol)
    .sort((a: any, b: any) => (a.market_cap_rank ?? Infinity) - (b.market_cap_rank ?? Infinity))
    .slice(0, 3);
  for (const c of coins) {
    const detail = await cg.coin(c.id);
    const mint = detail.platforms?.solana || detail.detail_platforms?.solana?.contract_address;
    if (mint) return { id: c.id, mint };
  }
  return null;
}

export async function resolveQuery(cg: CoinGecko, q: string, now = Date.now(), hintCa?: string): Promise<Resolution | null> {
  // A cashtag in a tweet that also posts a contract address: that CA wins when its symbol matches.
  if (hintCa && !SOLANA_ADDRESS.test(q) && SOLANA_ADDRESS.test(hintCa)) {
    const viaCa = await resolveQuery(cg, hintCa, now);
    if (viaCa && baseSymbol(viaCa.pool) === normSymbol(q)) return viaCa;
  }
  if (SOLANA_ADDRESS.test(q)) {
    const raw = (await cg.tokenPools(q)).data ?? [];
    const pool = deepestPool(raw, q);
    const all = raw.map(toPoolSummary);
    return pool && { pool, confidence: "high", source: "contract_address", alternatives: [], launch: earliestPool(all, pool.tokenAddress) };
  }

  const symbol = normSymbol(q);

  // On-chain candidates are used both as a fallback and as "did you mean" alternatives.
  const searched: PoolSummary[] = ((await cg.searchPools(symbol)).data ?? []).map(toPoolSummary);
  const candidates = bestPerToken(searched.filter((p) => p.poolAddress && p.tokenAddress && baseSymbol(p) === symbol));

  const listed = await listedSolanaMint(cg, symbol);
  if (listed) {
    const raw = (await cg.tokenPools(listed.mint)).data ?? [];
    const pool = deepestPool(raw, listed.mint);
    if (pool) {
      // "Did you mean" only lists real alternatives, not dust copycats (same floor as the fallback).
      const alternatives = candidates.filter((p) => p.tokenAddress !== listed.mint && passesFloor(p, now)).slice(0, 3);
      return { pool, confidence: "high", source: "coingecko_listing", coinId: listed.id, alternatives, launch: earliestPool(raw.map(toPoolSummary), pool.tokenAddress) };
    }
  }

  const solid = candidates.filter((p: PoolSummary) => passesFloor(p, now));
  if (solid.length === 0) return null;
  const [pool, ...rest] = solid;
  return {
    pool,
    confidence: solid.length === 1 ? "medium" : "low",
    source: "onchain_search",
    alternatives: rest.slice(0, 3),
    launch: earliestPool(searched, pool.tokenAddress),
  };
}
