// Minimal CoinGecko onchain API client.
// The API key is read from the CG_KEY env var on the server only. It is sent as a header,
// never in the URL, and must never be shipped inside the browser extension.

export const CG_BASE_URL = "https://pro-api.coingecko.com/api/v3";
export const ATTRIBUTION = "Powered by CoinGecko API";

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
  timeoutMs?: number;
}

export type Timeframe = "minute" | "hour" | "day";

export class CoinGecko {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: Fetch;
  private readonly timeoutMs: number;

  constructor(opts: CoinGeckoOptions = {}) {
    const key = (opts.apiKey ?? process.env.CG_KEY ?? "").trim();
    if (!key) throw new CoinGeckoError("CG_KEY is not set or empty", undefined, "missing_key");
    this.apiKey = key;
    this.baseUrl = opts.baseUrl ?? CG_BASE_URL;
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? Number(process.env.CG_TIMEOUT_MS ?? 4000);
  }

  async get<T = any>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    // Short per-attempt timeout and one retry on network errors only (connects that hang on some
    // ISPs). HTTP errors are not retried. 429 is retried once after a short pause.
    let res: Response | undefined;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        res = await this.fetchImpl(url, {
          headers: { "x-cg-pro-api-key": this.apiKey, accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.status === 429 && attempt === 1) { await new Promise((r) => setTimeout(r, 400)); continue; }
        break;
      } catch (err) {
        const why = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        console.warn(`[coingecko] network error on ${url.host}${path} (attempt ${attempt}/2): ${why}`);
        if (attempt === 2) throw new CoinGeckoError(`CoinGecko unreachable on ${path} (${err instanceof Error ? err.name : "network"})`);
      }
    }
    if (!res) throw new CoinGeckoError(`CoinGecko unreachable on ${path}`);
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

  // Up to 30 pools in one call (current prices for a Call Log).
  poolsMulti(pools: string[], network = "solana") {
    return this.get(`/onchain/networks/${network}/pools/multi/${pools.slice(0, 30).join(",")}`);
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
