// Tweet context for a cashtag with several tokens behind it (copycats share tickers):
//  1. a token whose first pool opened after the tweet cannot be what the tweet meant;
//  2. among the rest, the token people actually call (calls recorded by Calltrace, mostly from
//     tweets that posted its contract address) wins over a copycat with more liquidity.
// Returns the token to use as the CA hint, or undefined to keep the resolver's pick.

import type { Resolution } from "./resolve.js";
import type { CallStore } from "./store.js";

const SLACK_MS = 5 * 60_000; // clocks and candle edges

export interface Candidate { tokenAddress: string; launchedAt: string | null; calls: number }

// Pure part: choose among candidates (resolver order first).
export function pickCandidate(cands: Candidate[], tweetMs: number | null, current: string): string | undefined {
  const possible = cands.filter((c) => tweetMs === null || !c.launchedAt || Date.parse(c.launchedAt) <= tweetMs + SLACK_MS);
  if (!possible.length) return undefined;
  const best = possible.reduce((a, b) => (b.calls > a.calls ? b : a));
  const cur = possible.find((c) => c.tokenAddress === current);
  // Keep the resolver's pick unless it is impossible, or another token is clearly the called one.
  if (cur && (best.calls === 0 || cur.calls >= best.calls)) return undefined;
  // The pick did not exist yet at tweet time and nobody calls the others: only a single token that
  // existed then is a safe answer; otherwise leave it ambiguous.
  if (!cur && best.calls === 0) return possible.length === 1 ? possible[0].tokenAddress : undefined;
  return best.tokenAddress === current ? undefined : best.tokenAddress;
}

export async function contextHint(
  result: Resolution,
  tweetSec: number | null,
  store: CallStore,
  resolveCa: (ca: string) => Promise<Resolution | null>,
): Promise<string | undefined> {
  const tokens = [result.pool, ...result.alternatives].map((p) => p.tokenAddress).filter((t, i, a) => t && a.indexOf(t) === i).slice(0, 4);
  if (tokens.length < 2 && result.confidence === "high") {
    // One candidate: only a launch after the tweet would make it wrong, and there is nothing better.
    return undefined;
  }
  const cands: Candidate[] = await Promise.all(tokens.map(async (tokenAddress) => {
    const [res, calls] = await Promise.all([
      resolveCa(tokenAddress).catch(() => null),
      store.callsForToken(tokenAddress, 100).then((cs) => cs.filter((c) => c.verified !== false).length).catch(() => 0),
    ]);
    return { tokenAddress, launchedAt: res?.launch?.createdAt ?? res?.pool.poolCreatedAt ?? null, calls };
  }));
  return pickCandidate(cands, tweetSec ? tweetSec * 1000 : null, result.pool.tokenAddress);
}
