export interface PoolSummary {
  poolAddress: string;
  name: string;
  dex: string | null;
  tokenAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  poolCreatedAt: string | null;
  change5mPct?: number | null;
  change1hPct?: number | null;
  change24hPct?: number | null;
  txns1h?: { buys: number; sells: number; buyers: number | null; sellers: number | null } | null;
  volume24hUsd?: number | null;
  marketCapUsd?: number | null;
  fdvUsd?: number | null;
}

export interface Resolved {
  ok: true;
  pool: PoolSummary;
  confidence: "high" | "medium" | "low";
  // Several CAs in the tweet: which one the card shows, and why (data, not the author's labels).
  multiPick?: { picked: string | null; confident: boolean; reason: string; note: string };
  ambiguous: boolean;
  alternatives: PoolSummary[];
  sinceTweet?: SinceTweet | null;
  sinceTweetError?: string | null;
  imageUrl?: string | null;
  safety?: TokenSafety | null;
  launchedAt?: string | null; // first pool of the token (pump.fun curve before migration)
  firstBuyers?: FirstBuyers | null;
  firstBuyersError?: string | null;
  timeline?: Timeline | null;
  timelineError?: string | null;
  recordSkipped?: string | null;
  frontRun?: FrontRunCheck | null;
  frontRunError?: string | null;
  fromLaunch?: FromLaunch | null;
  exitLiquidity?: ExitLiquidity | null;
  receipts?: Receipt[] | null; // Solana receipts saved for this tweet + token
  exitLiquidityError?: string | null;
  coinId?: string;
  coingeckoUrl?: string;
  attribution: string;
}
export interface TokenSafety {
  holders: number | null;
  top10Pct: number | null;
  mintAuthority: "revoked" | "active" | null;
  freezeAuthority: "revoked" | "active" | null;
  updatedAt: string | null;
  developerAddress?: string | null;
}
export interface FirstBuyer {
  wallet: string;
  tx: string;
  at: string;
  usd: number | null;
  secondsAfterLaunch: number;
  kolHandle: string | null;
  kolSourceUrl: string | null;
  isCreator?: boolean;
}
export interface FirstBuyers {
  windowMinutes: number;
  buyers: FirstBuyer[];
  firstMinuteBuyers: number;
  partial: boolean;
}
export type ResolveResult = Resolved | { ok: false; error: string };
export interface ResolveRequest { type: "resolve"; q: string; t?: number; tweet?: string; handle?: string; signals?: TweetSignals; ca?: string; multiCa?: boolean; cands?: string[]; flagged?: string[] }

export interface SinceTweet {
  tweetedAt: string;
  priceAtTweet: number;
  candleAt: string;
  changePct: number | null;
  peakSinceTweet: number | null;
  peakAt?: string | null;
  path?: number[]; // up to 24 closes from the tweet until now, oldest first (for the chart)
}

export interface TimelineEntry {
  rank: number;
  handle: string;
  tweetId: string;
  tweetedAt: string;
  priceAtTweet: number | null;
  minutesAfterPool: number | null;
  changeSinceCallPct: number | null;
  vsFirstCallPct: number | null;
  flags?: string[];
  views?: number | null;
  verified?: boolean | null;
  source?: "seed" | "user" | "sighting";
}

export interface Timeline {
  poolCreatedAt: string | null;
  total: number;
  thisRank: number | null;
  first: TimelineEntry[];
  credibleTotal?: number;
  thisCredibleRank?: number | null;
  credible?: TimelineEntry[];
  recent24h?: number;
  topRecent?: TimelineEntry | null;
  thisFlags?: string[] | null;
}

// Spam signals read from the tweet on the page, sent with a resolve request.
export interface TweetSignals { reply?: boolean; tags?: number; views?: number; th?: string }

export interface TradeEvidence {
  tx: string;
  at: string;
  side: "buy" | "sell";
  usd: number | null;
  minutesFromTweet: number;
}

export interface FrontRunCheck {
  status: "sold_into_call" | "bought_before" | "no_trades" | "no_known_wallet";
  handle: string;
  wallet: string | null;
  sourceUrl: string | null;
  boughtBeforeUsd: number;
  soldAfterUsd: number;
  evidence: TradeEvidence[];
  evidenceCount?: number;
  partial?: boolean;
  pnlUsd?: number | null; // estimated PnL of the flagged wallet on this call
}

// Wallets that bought in a window after the tweet, and how they are doing at today's price.
export interface ExitLiquidity {
  windowHours: number;
  wallets: number;
  atLoss: number;
  atLossPct: number | null;
  boughtUsd: number;
  netUsd: number;
  trades: number;
  partial: boolean;
}

// Light label for a tweet's pill.
export interface PillRequest { type: "pill"; q: string; tweet: string; ca?: string; handle?: string; multiCa?: boolean; cands?: string[]; flagged?: string[] }
export type PillResult = { ok: true; changePct: number | null; atLossPct: number | null; pending?: boolean; ambiguous?: boolean } | { ok: false; error: string };

// A cashtag tweet seen on the page (feed, search or profile), recorded without a hover.
export interface SightingItem { tweet: string; handle: string; qs: string[]; signals: TweetSignals }
export interface SightingsRequest { type: "sightings"; items: SightingItem[] }
// "Someone called this earlier": a pasted tweet link for the token on the card.
export interface SubmitRequest { type: "submit"; url: string; token: string }
export type SubmitResult = { ok: true; handle: string; tweetedAt: string; alreadyRecorded?: boolean } | { ok: false; error: string };

// Call Log on a profile: Solana calls by one handle seen by Calltrace.
export interface CallLogEntry {
  tokenAddress: string;
  poolAddress: string | null;
  symbol: string | null;
  tweetId: string;
  tweetedAt: string;
  priceAtTweet: number | null;
  priceNow: number | null;
  changePct: number | null;
  mentions: number;
  frontRun: "sold_into_call" | "bought_before" | "no_trades" | "no_known_wallet" | "pending" | "unconfirmed" | null;
}
export interface CallLog { handle: string; count: number; medianPct: number | null; frontRuns: number; holdingBefore?: number; receiptsSaved?: number; checked: number; hasWallet: boolean; calls: CallLogEntry[] }
export interface CallLogRequest { type: "calllog"; handle: string }
export type CallLogResult = ({ ok: true } & CallLog) | { ok: false; error: string };

// How far the token had run from launch (first buy) when the tweet went out.
export interface FromLaunch { launchPriceUsd: number; priceAtTweet: number; changePct: number }

// A tweet's call saved on Solana as a Memo transaction (indexed by the backend after confirming).
export interface Receipt { sig: string; tweetId: string; handle: string; tokenAddress: string; symbol: string; mcUsd: number | null; tweetedAt: string; saver: string; savedAt: string; memo: string }
