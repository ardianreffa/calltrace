// Finds cashtags and Solana contract addresses in tweet text.

const CASHTAG = /(?:^|[^\w$])\$([A-Za-z][A-Za-z0-9_]{0,14})(?![\w])/g;
const SOLANA_ADDRESS = /(?:^|[^1-9A-HJ-NP-Za-km-z])([1-9A-HJ-NP-Za-km-z]{32,44})(?![1-9A-HJ-NP-Za-km-z])/g;

export function extractCashtags(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(CASHTAG)) out.add(m[1].toUpperCase());
  return [...out];
}

export function extractAddresses(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(SOLANA_ADDRESS)) {
    const s = m[1];
    // Plain words are rarely 32+ base58 chars with both digits and letters; require a digit to cut noise.
    if (/\d/.test(s)) out.add(s);
  }
  return [...out];
}

// Tweets often list several contract addresses: "✅ official CA: X" next to "❌ fake: Y, Z".
// Each address is judged by the words on its own line (and the label line just above it when
// that line holds no other address). Returns the one address the tweet vouches for, if any.
const NEGATIVE = /❌|✖|🚫|⛔|\bfake\b|\bscam|\bcabal\b|\bbeware\b|\bavoid\b|\brug(?:ged|pull)?\b|\bcopy ?cat|\bimpostor|\bnot (?:the )?official\b|\bwrong\b/i;
const POSITIVE = /✅|☑|✔|\bofficial\b|\breal\b|\bcommunity\b|\bOG\b|\bCA\s*[:：]/i;

export interface CaVerdict { address: string; stance: "positive" | "negative" | "neutral" }

export function judgeAddresses(text: string): CaVerdict[] {
  const addrs = extractAddresses(text);
  const out: CaVerdict[] = [];
  let prevEnd = 0;
  for (const address of addrs) {
    const at = text.indexOf(address, prevEnd);
    if (at < 0) { out.push({ address, stance: "neutral" }); continue; }
    // Context: from the previous address (or the line before this one) to the end of this line.
    const lineStart = text.lastIndexOf("\n", at - 1) + 1;
    const prevLineStart = lineStart > 0 ? text.lastIndexOf("\n", lineStart - 2) + 1 : lineStart;
    const from = Math.max(prevEnd, prevLineStart, at - 80);
    const lineEnd = text.indexOf("\n", at);
    const ctx = text.slice(from, at) + text.slice(at + address.length, lineEnd < 0 ? Math.min(text.length, at + address.length + 30) : lineEnd);
    const stance = NEGATIVE.test(ctx) ? "negative" : POSITIVE.test(ctx) ? "positive" : "neutral";
    out.push({ address, stance });
    prevEnd = at + address.length;
  }
  return out;
}

export function pickTweetCa(text: string): string | undefined {
  const v = judgeAddresses(text);
  // A lone address the tweet calls fake (or a truncated tweet that shows only the ❌ line) is
  // never the hint for its cashtag.
  if (v.length === 1) return v[0].stance === "negative" ? undefined : v[0].address;
  const ok = v.filter((x) => x.stance !== "negative");
  if (ok.length === 1) return ok[0].address;
  const pos = ok.filter((x) => x.stance === "positive");
  return pos.length === 1 ? pos[0].address : undefined;
}
