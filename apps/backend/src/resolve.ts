// Turns a cashtag or contract address into one Solana token + its main pool.
// Rule: a contract address always wins; a bare ticker resolves to the deepest-liquidity pool.

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface PoolSummary {
  poolAddress: string;
  name: string;
  dex: string | null;
  tokenAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  poolCreatedAt: string | null;
}

const stripNetwork = (id?: string) => (id ? id.replace(/^solana_/, "") : "");
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

export function toPoolSummary(pool: any): PoolSummary {
  const a = pool.attributes ?? {};
  return {
    poolAddress: a.address,
    name: a.name,
    dex: stripNetwork(pool.relationships?.dex?.data?.id) || null,
    tokenAddress: stripNetwork(pool.relationships?.base_token?.data?.id),
    priceUsd: num(a.base_token_price_usd),
    liquidityUsd: num(a.reserve_in_usd),
    poolCreatedAt: a.pool_created_at ?? null,
  };
}

// Picks the pool with the most liquidity. When a ticker is given, only pools whose
// base token symbol matches it count, so "$WIF" does not resolve to "WIF2 / SOL".
export function pickDeepestPool(pools: any[], ticker?: string): PoolSummary | null {
  const wanted = ticker?.replace(/^\$/, "").toUpperCase();
  const candidates = pools
    .map(toPoolSummary)
    .filter((p) => p.poolAddress && p.tokenAddress)
    .filter((p) => !wanted || p.name.split(" / ")[0].trim().toUpperCase() === wanted);
  candidates.sort((x, y) => (y.liquidityUsd ?? 0) - (x.liquidityUsd ?? 0));
  return candidates[0] ?? null;
}
