# Calltrace — Concept

Author: arera · Date: 2026-12-05 · Hackathon: CoinGecko API x Superteam "Long Tail" (Solana), Consumer track

## One line
A Chrome extension that shows, right on the X timeline, who called a Solana token first,
who called the top, and who is about to sell to you ("who is exit liquidity").

## Problem
Retail memecoin buyers ape into KOL calls after the price has already run many times from
pool creation and from the first call. "Who knew first" is scattered across DEX screeners,
explorers and manual scrolling, and deleted calls leave no trace.

## Solution
- Content script (Manifest V3) reads cashtags / Solana contract addresses in rendered tweets (no X API).
- Hover card: CoinGecko price, liquidity, pool age, change since the tweet. "Data by CoinGecko API".
- Account badges: First caller, Called at top, Front-run indication (public KOL wallets only,
  always with evidence: tx, time, amount; worded as an indication, not an accusation).
- Token timeline: pool created -> first caller -> big KOL call -> now.
- "Record this call": one click writes tweet hash, time and price to Solana via a memo tx,
  signed by the user's wallet (devnet for the demo).
- Judge mode: seeded with 50-100 real call tweets, usable without an X account or wallet.

## Architecture
Extension (Preact + Vite, Shadow DOM) -> Backend (Hono on Vercel, holds CoinGecko key, cache,
rate limit) -> CoinGecko onchain API (search, token info, pools/pool_created_at, OHLCV,
pool trades, wallet trades/PnL) ; Supabase Postgres (calls, kol_wallets, cache) ;
Solana memo tx via Phantom, verified by backend over RPC.

Ticker resolution: contract address first, else deepest-liquidity Solana pool, else ask the user.

## Memo format
ct:v1|tw:<tweet_id>|h:<sha256(handle+text+created_at)>|ca:<mint>|p:<price_usd>|t:<unix>

## Differentiation
Others score KOLs (KoL'SScan, CALIBER), label wallets (Frontrun.pro), or notarize pitches off-feed
(Struk). This shows the buyer, on the tweet itself, where they are in the line: early, late,
or exit liquidity, with on-chain proof.
