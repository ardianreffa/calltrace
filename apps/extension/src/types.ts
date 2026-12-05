export interface PoolSummary {
  poolAddress: string;
  name: string;
  dex: string | null;
  tokenAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  poolCreatedAt: string | null;
}

export type ResolveResult = { ok: true; pool: PoolSummary; attribution: string } | { ok: false; error: string };
export interface ResolveRequest { type: "resolve"; q: string }
