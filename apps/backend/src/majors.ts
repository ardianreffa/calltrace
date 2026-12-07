// Tokens that are not Solana memecoins: majors, L1/L2 and infra tokens (often bridged), stablecoins,
// wrapped assets, tokenized stocks (xStocks) and Solana DeFi/infra tokens. A tweet that mentions
// $BTC, $STRK or $JUP is not a memecoin call, so these are left out of the Call Log, the landing
// cases, the pill label and passive sightings. Memecoins (BONK, WIF, POPCAT...) are not on this
// list. The hover card still works for every token.

const MAJORS = new Set([
  // majors and L1s
  "BTC", "WBTC", "CBBTC", "TBTC", "ETH", "WETH", "STETH", "SOL", "WSOL", "JITOSOL", "MSOL", "BNB", "XRP", "ADA", "DOGE",
  "TRX", "TON", "AVAX", "DOT", "LINK", "LTC", "BCH", "XLM", "XMR", "ZEC", "HYPE", "SUI", "APT", "NEAR", "ATOM",
  "ETC", "HBAR", "ALGO", "VET", "EGLD", "ICP", "FIL", "KAS", "SEI", "TIA", "INJ", "FTM", "XTZ", "EOS", "FLOW",
  "MINA", "KAVA", "ROSE", "CELO", "XDC", "BERA", "MON", "IP", "STX", "RUNE",
  // L2s and infra
  "ARB", "OP", "STRK", "ZK", "ZRO", "MNT", "IMX", "MATIC", "POL", "METIS", "BLAST", "SCR", "TAIKO", "MANTA", "LINEA",
  "W", "AXL", "GRT", "AR", "RENDER", "RNDR", "FET", "TAO", "WLD", "EIGEN", "ENS",
  // DeFi blue chips
  "UNI", "AAVE", "ENA", "MKR", "SKY", "LDO", "CRV", "PENDLE", "ONDO", "COMP", "SNX", "DYDX", "GMX", "CAKE", "SUSHI", "1INCH",
  // Solana DeFi / infra (not memecoins)
  "JUP", "JTO", "PYTH", "RAY", "ORCA", "DRIFT", "KMNO", "TNSR", "HNT", "MOBILE", "IO", "ZEUS", "MET", "CLOUD", "SAND",
  // big non-Solana memes that only exist on Solana as a bridge
  "PEPE", "SHIB", "FLOKI",
  // stablecoins, gold
  "USDC", "USDT", "USDE", "USDS", "DAI", "PYUSD", "FDUSD", "USD1", "EURC", "USDG", "PAXG", "XAUT",
  // tokenized stocks (xStocks and similar)
  "TSLAX", "NVDAX", "AAPLX", "SPYX", "QQQX", "METAX", "GOOGLX", "AMZNX", "MSFTX", "MSTRX", "COINX", "CRCLX", "HOODX",
]);

export function isMajor(symbol: string | null | undefined, name?: string | null): boolean {
  const s = (symbol ?? "").trim().replace(/^\$+/, "").toUpperCase();
  if (MAJORS.has(s)) return true;
  return /\b(wrapped|bridged|wormhole|portal|starknet|xstock|tokenized)\b/i.test(name ?? "");
}
