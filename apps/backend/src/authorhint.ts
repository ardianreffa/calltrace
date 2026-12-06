// Author context for a cashtag-only tweet: if the same author called a token with this symbol
// before (usually by its contract address), that token is the one they mean, even when a copycat
// with the same ticker has more liquidity or a listing. The earliest such call wins: it is the
// token the author introduced first.

import type { CoinGecko } from "./coingecko.js";
import type { CallStore } from "./store.js";
import { normSymbol } from "./resolve.js";
import type { TtlCache } from "./cache.js";

const MAX_TOKENS = 8;

export async function authorHint(
  cg: CoinGecko,
  store: CallStore,
  symbolCache: TtlCache<string | null>,
  handle: string,
  cashtag: string,
  beforeTweetId?: string,
): Promise<string | undefined> {
  const want = normSymbol(cashtag);
  if (!want) return undefined;
  const calls = (await store.callsByHandle(handle, 200)).filter((c) => c.tweetId !== beforeTweetId && c.verified !== false);
  // Earliest first, one entry per token.
  const firstSeen = new Map<string, number>();
  for (const c of calls) {
    const t = Date.parse(c.tweetedAt);
    if (!firstSeen.has(c.tokenAddress) || t < firstSeen.get(c.tokenAddress)!) firstSeen.set(c.tokenAddress, t);
  }
  const tokens = [...firstSeen.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t).slice(0, MAX_TOKENS);
  const symbols = await Promise.all(tokens.map((addr) =>
    symbolCache.wrap(`sym:${addr}`, async () => {
      try {
        const res = await cg.token(addr);
        const s = res?.data?.attributes?.symbol;
        return typeof s === "string" ? normSymbol(s) : null;
      } catch {
        return null;
      }
    })));
  const i = symbols.findIndex((s) => s === want);
  return i >= 0 ? tokens[i] : undefined;
}
