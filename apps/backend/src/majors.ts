// Majors, stablecoins and bridged/wrapped assets that only exist on Solana as a wrapper. A tweet
// that mentions $BTC or $HYPE in passing is not a Solana memecoin call, so these are left out of
// the Call Log, the pill label and passive sightings. Solana-native tokens (BONK, WIF, JUP...)
// are not on this list. The hover card still works for them.

const MAJORS = new Set([
  "BTC", "WBTC", "CBBTC", "TBTC", "ETH", "WETH", "STETH", "SOL", "WSOL", "JITOSOL", "MSOL", "BNB", "XRP", "ADA", "DOGE",
  "TRX", "TON", "AVAX", "DOT", "LINK", "LTC", "BCH", "XLM", "XMR", "ZEC", "HYPE", "SUI", "APT", "NEAR", "ATOM", "ARB", "OP",
  "MATIC", "POL", "UNI", "AAVE", "ENA", "TAO", "PEPE", "SHIB", "USDC", "USDT", "USDE", "USDS", "DAI", "PYUSD", "FDUSD",
  "USD1", "EURC", "PAXG", "XAUT",
]);

export function isMajor(symbol: string | null | undefined, name?: string | null): boolean {
  const s = (symbol ?? "").trim().replace(/^\$+/, "").toUpperCase();
  if (MAJORS.has(s)) return true;
  return /\b(wrapped|bridged|wormhole|portal)\b/i.test(name ?? "");
}
