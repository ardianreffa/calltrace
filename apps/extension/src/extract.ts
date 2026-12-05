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
