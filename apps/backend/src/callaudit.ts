// Finds recorded calls whose token does not match the tweet: e.g. calls stored before v0.10.2,
// when a cashtag could resolve to a copycat or to the quote side of a pair. Pure, testable part.

const ADDR = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;
const TAG = /\$([A-Za-z][A-Za-z0-9_]{0,14})\b/g;

export function tweetAddresses(text: string): string[] {
  return [...new Set(text.match(ADDR) ?? [])];
}

export function tweetCashtags(text: string): string[] {
  return [...new Set([...text.matchAll(TAG)].map((m) => `$${m[1].toUpperCase()}`))];
}

// "keep" = the token is in the tweet (its CA, or what its cashtag resolves to today);
// "wrong" = the tweet names other tokens; "unknown" = could not tell (leave it).
export function judgeCall(token: string, text: string, resolved: (string | null)[], launchedAfterTweet = false): { verdict: "keep" | "wrong" | "unknown"; reason: string } {
  // The token did not exist yet when the tweet was posted: a copycat that took the ticker later.
  if (launchedAfterTweet) return { verdict: "wrong", reason: "token launched after the tweet" };
  const cas = tweetAddresses(text);
  if (cas.includes(token)) return { verdict: "keep", reason: "CA in tweet" };
  if (resolved.includes(token)) return { verdict: "keep", reason: "cashtag resolves to it" };
  if (cas.length) return { verdict: "wrong", reason: `tweet CA is ${cas.map((c) => c.slice(0, 4) + "…").join(", ")}` };
  if (resolved.length && resolved.every((r) => r !== null)) return { verdict: "wrong", reason: "cashtag resolves to another token" };
  return { verdict: "unknown", reason: "cashtag could not be resolved now" };
}
