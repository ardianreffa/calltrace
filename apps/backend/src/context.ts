// Tweet context for a cashtag with several tokens behind it (copycats share tickers):
//  1. a token whose first pool opened after the tweet cannot be what the tweet meant;
//  2. among the rest, the token people actually call (calls recorded by Calltrace, mostly from
//     tweets that posted its contract address) wins over a copycat with more liquidity.
// Returns the token to use as the CA hint, or undefined to keep the resolver's pick.

import type { Resolution } from "./resolve.js";
import type { CallStore } from "./store.js";

const SLACK_MS = 5 * 60_000; // clocks and candle edges

// True when the token's first pool opened after the tweet (beyond clock slack): the tweet cannot
// have meant this token, and a call recorded for it is a mis-resolution.
export function launchedAfter(launchedAt: string | null | undefined, tweetMs: number | null | undefined): boolean {
  if (!launchedAt || tweetMs === null || tweetMs === undefined || !Number.isFinite(tweetMs)) return false;
  const l = Date.parse(launchedAt);
  return Number.isFinite(l) && l > tweetMs + SLACK_MS;
}

export interface Candidate { tokenAddress: string; launchedAt: string | null; calls: number }

// Pure part: choose among candidates (resolver order first).
export function pickCandidate(cands: Candidate[], tweetMs: number | null, current: string): string | undefined {
  const possible = cands.filter((c) => !launchedAfter(c.launchedAt, tweetMs));
  if (!possible.length) return undefined;
  const best = possible.reduce((a, b) => (b.calls > a.calls ? b : a));
  const cur = possible.find((c) => c.tokenAddress === current);
  // Keep the resolver's pick unless it is impossible, or another token is clearly the called one.
  if (cur && (best.calls === 0 || cur.calls >= best.calls)) return undefined;
  // The pick did not exist yet at tweet time and nobody calls the others: the deepest token that
  // existed then (resolver order) beats one that is certainly wrong.
  if (!cur && best.calls === 0) return possible[0].tokenAddress;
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
      store.callsForToken(tokenAddress, 100).catch(() => []),
    ]);
    const launchedAt = res?.launch?.createdAt ?? res?.pool.poolCreatedAt ?? null;
    // Calls tweeted before the token existed were mis-resolved (a copycat that took the ticker
    // later): they must not make the copycat look like the called token.
    const real = calls.filter((c) => c.verified !== false && !launchedAfter(launchedAt, Date.parse(c.tweetedAt))).length;
    return { tokenAddress, launchedAt, calls: real };
  }));
  return pickCandidate(cands, tweetSec ? tweetSec * 1000 : null, result.pool.tokenAddress);
}

// A tweet that lists several contract addresses for one cashtag ("✅ community: X / ❌ cabal: Y").
// The author's labels are not trusted (FUD posts mark the real token as the fake one), so the
// pick comes from data: tokens that match the ticker and existed at tweet time, then the one
// people actually call on X, then liquidity. When the data does not clearly favour one, the
// cashtag stays ambiguous and each address's own pill speaks for itself.
export interface MultiCand { address: string; symbolOk: boolean; launchedAfter: boolean; liquidityUsd: number; calls: number; flagged: boolean }
export interface MultiPick { picked: string | null; confident: boolean; reason: string }

export function pickAmong(cands: MultiCand[]): MultiPick {
  const ok = cands.filter((c) => c.symbolOk && !c.launchedAfter);
  if (!ok.length) return { picked: null, confident: false, reason: "none of the listed contracts matches this ticker at tweet time" };
  if (ok.length === 1) return { picked: ok[0].address, confident: true, reason: "the only listed contract that matches this ticker at tweet time" };
  const byCalls = [...ok].sort((a, b) => b.calls - a.calls || b.liquidityUsd - a.liquidityUsd);
  const [top, second] = byCalls;
  if (top.calls >= 3 && top.calls >= 2 * second.calls) return { picked: top.address, confident: true, reason: "most calls seen on X" };
  const byLiq = [...ok].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const [deep, next] = byLiq;
  if (deep.liquidityUsd >= 3 * Math.max(next.liquidityUsd, 1) && deep.calls >= next.calls) return { picked: deep.address, confident: true, reason: "much deeper liquidity" };
  return { picked: deep.address, confident: false, reason: "the listed contracts are too close to call" };
}
