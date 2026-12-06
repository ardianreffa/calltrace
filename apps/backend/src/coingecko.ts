// Minimal CoinGecko onchain API client.
// The API key is read from the CG_KEY env var on the server only. It is sent as a header,
// never in the URL, and must never be shipped inside the browser extension.

export const CG_BASE_URL = "https://pro-api.coingecko.com/api/v3";
export const ATTRIBUTION = "Data by CoinGecko API";

type Fetch = typeof fetch;

export class CoinGeckoError extends Error {
  constructor(message: string, readonly status?: number, readonly code: "missing_key" | "upstream" = "upstream") {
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
    const key = (opts.apiKey ?? process.env.CG_KEY ?? "").trim();
    if (!key) throw new CoinGeckoError("CG_KEY is not set or empty", undefined, "missing_key");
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
    if (!res.ok) {
      // Log status and path only: the URL carries no key, and headers are never logged.
      const body = (await res.text()).slice(0, 200);
      console.error(`[coingecko] ${res.status} ${path} ${body}`);
      throw new CoinGeckoError(`CoinGecko ${res.status} on ${path}`, res.status);
    }
    return (await res.json()) as T;
  }

  // Core (non-onchain) search: coins listed on CoinGecko, ranked by market cap.
  searchCoins(query: string) {
    return this.get("/search", { query });
  }

  // Coin detail, used for platforms.solana (the listed mint address).
  coin(id: string) {
    return this.get(`/coins/${id}`, { localization: "false", tickers: "false", market_data: "false", community_data: "false", developer_data: "false", sparkline: "false" });
  }

  searchPools(query: string, network = "solana") {
    return this.get("/onchain/search/pools", { query, network });
  }

  token(address: string, network = "solana") {
    return this.get(`/onchain/networks/${network}/tokens/${address}`);
  }

  // Token info: logo, holders (count + distribution, beta), mint/freeze authority.
  tokenInfo(address: string, network = "solana") {
    return this.get(`/onchain/networks/${network}/tokens/${address}/info`);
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

  // Trades of a pool between two times (ISO "YYYY-MM-DDTHH:MM", max 30 days). Analyst plan.
  poolTradesRange(pool: string, opts: { from: string; to: string; cursor?: string; perPage?: number }, network = "solana") {
    return this.get(`/onchain/networks/${network}/pools/${pool}/trades/range`, { from: opts.from, to: opts.to, cursor: opts.cursor, per_page: opts.perPage });
  }

  poolTrades(pool: string, network = "solana") {
    return this.get(`/onchain/networks/${network}/pools/${pool}/trades`);
  }

  walletTrades(wallet: string, opts: { token?: string; from?: string; to?: string; cursor?: string; per_page?: number } = {}, network = "solana") {
    return this.get(`/onchain/networks/${network}/wallets/${wallet}/trades`, opts);
  }

  walletPnl(wallet: string, networks = "solana") {
    return this.get(`/onchain/wallets/${wallet}/pnl`, { networks });
  }
}
