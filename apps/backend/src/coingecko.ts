// Minimal CoinGecko onchain API client.
// The API key is read from the CG_KEY env var on the server only. It is sent as a header,
// never in the URL, and must never be shipped inside the browser extension.

export const CG_BASE_URL = "https://pro-api.coingecko.com/api/v3";
export const ATTRIBUTION = "Data by CoinGecko API";

type Fetch = typeof fetch;

export class CoinGeckoError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface CoinGeckoOptions {
  apiKey?: string;
  baseUrl?: string;
  fetch?: Fetch;
}

export type Timeframe = "minute" | "hour" | "day";

export class CoinGecko {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: Fetch;

  constructor(opts: CoinGeckoOptions = {}) {
    const key = opts.apiKey ?? process.env.CG_KEY;
    if (!key) throw new CoinGeckoError("CG_KEY is not set");
    this.apiKey = key;
    this.baseUrl = opts.baseUrl ?? CG_BASE_URL;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async get<T = any>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    const res = await this.fetchImpl(url, {
      headers: { "x-cg-pro-api-key": this.apiKey, accept: "application/json" },
    });
    if (!res.ok) throw new CoinGeckoError(`CoinGecko ${res.status} on ${path}`, res.status);
    return (await res.json()) as T;
  }

  searchPools(query: string, network = "solana") {
    return this.get("/onchain/search/pools", { query, network });
  }

  token(address: string, network = "solana") {
    return this.get(`/onchain/networks/${network}/tokens/${address}`);
  }

  tokenPools(address: string, network = "solana") {
    return this.get(`/onchain/networks/${network}/tokens/${address}/pools`);
  }

  poolOhlcv(pool: string, timeframe: Timeframe, opts: { aggregate?: number; beforeTimestamp?: number; limit?: number } = {}, network = "solana") {
    return this.get(`/onchain/networks/${network}/pools/${pool}/ohlcv/${timeframe}`, {
      aggregate: opts.aggregate,
      before_timestamp: opts.beforeTimestamp,
      limit: opts.limit,
    });
  }

  poolTrades(pool: string, network = "solana") {
    return this.get(`/onchain/networks/${network}/pools/${pool}/trades`);
  }

  walletTrades(wallet: string, opts: { token?: string; from?: string; to?: string; cursor?: string } = {}, network = "solana") {
    return this.get(`/onchain/networks/${network}/wallets/${wallet}/trades`, opts);
  }

  walletPnl(wallet: string, networks = "solana") {
    return this.get(`/onchain/wallets/${wallet}/pnl`, { networks });
  }
}
