export interface PoolSummary {
  poolAddress: string;
  name: string;
  dex: string | null;
  tokenAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  poolCreatedAt: string | null;
}

export interface Resolved {
  ok: true;
  pool: PoolSummary;
  confidence: "high" | "medium" | "low";
  ambiguous: boolean;
  alternatives: PoolSummary[];
  attribution: string;
}
export type ResolveResult = Resolved | { ok: false; error: string };
export interface ResolveRequest { type: "resolve"; q: string }
