# Calltrace

See who called a Solana token first, who called the top, and who is exit liquidity, right on the X timeline.

Built for **Long Tail: A Solana Hackathon** (CoinGecko API x Superteam). **Data by CoinGecko API.**

> Work in progress (day 1 scaffold).

## How it works

- **Chrome extension (MV3)** reads cashtags and Solana contract addresses in tweets already on screen (no X API) and shows a hover card. The size button in the card header (bigger ↔ normal), or the grip in its bottom-right corner, resizes the card (75% to 130%, remembered), so it covers less of the tweet. Prefer a docked view? Pick **Sidebar** in the popup: the same card opens in Chrome's side panel (hover or click a pill to update it). While the panel is visible the card stays live: price, since-tweet % and market cap refresh every 30s through a light `/quote` call (one cached pools/multi request), the heavier parts every 5 minutes.
- **Backend (Hono, Vercel)** holds the CoinGecko key, caches responses and resolves tickers: contract address first, else the deepest-liquidity Solana pool whose symbol matches.
- **Supabase** stores calls and public KOL wallets. Run `supabase/migrations/0001_init.sql` then `0002_grants.sql`, `0003_credibility.sql`, `0004_multi_token.sql` and `0005_verified.sql` in the SQL Editor.
- **Solana** memo transactions record calls on-chain (coming next).

### Front-run check: two tiers

When the tweet's author has a publicly attributed wallet on file, Calltrace reads that wallet's trades of the token from 72h before to 72h after the tweet:

- **Sold into call** (red): the wallet bought before the tweet and sold within 6 hours after it, into the buyers the call brought in.
- **Holding before tweet** (yellow): the wallet bought before the tweet and did not sell into the call (still holding, or sold only later).

Every trade links to Solscan, and the wallet links to its public source. A wallet match is an indication, not proof of intent. The profile Call Log counts only "Sold into call" as ⚠ and lists holdings separately.

### Up from launch

Instead of a rank among the calls Calltrace has seen, the card shows an on-chain fact that works on any token: how far the price had already run from launch when the tweet went out (price at the tweet vs the price paid in the first buy after the token's first pool opened, e.g. "Up 52× from launch").

### CoinGecko endpoints used

| Need | Endpoint |
| --- | --- |
| Ticker to pool | `/onchain/search/pools` |
| Token pools, pool age | `/onchain/networks/solana/tokens/{address}/pools` |
| Price at tweet time | `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` |
| Wallet trades for the front-run check | `/onchain/networks/solana/wallets/{address}/trades` |
| First buyers, launch price, exit liquidity | `/onchain/networks/solana/pools/{pool}/trades/range` |
| Prices for the Call Log | `/onchain/networks/solana/pools/multi/{addresses}` |

## Run locally

Requires Node 20+.

```bash
npm ci                              # uses the committed lockfile, never rewrites it
cp .env.example apps/backend/.env   # fill in CG_KEY
npm run dev:backend                 # http://localhost:8787/health
npm run build:extension             # builds apps/extension/dist
```

Load `apps/extension/dist` in Chrome: `chrome://extensions` → Developer mode → Load unpacked.

Tests: `npm test` (runs against recorded fixtures, no API key needed).

## Proof of priority

The concept in [`CONCEPT.md`](CONCEPT.md) was timestamped on Solana devnet on 2026-12-05.

- SHA-256 of `CONCEPT.md`: `682bb4aee6776e5f6b33205a174bf6c560a6726ab84fc83cd925f301fed888d7`
- Tx: [2w1sUKkw…gjY8A5gNhTXY](https://explorer.solana.com/tx/2w1sUKkwxFbLP2rYuB5PWuBAmabyNPBCtkbqLqMK7FEZR8hwY1SYcyaQ1MMQhVrc539pTWTML4xBgjY8A5gNhTXY?cluster=devnet)

Verify with `shasum -a 256 CONCEPT.md` and compare with the memo. `timestamp.mjs` wrote it.

## Privacy

**Passive sighting (community-sourced, can be turned off).** With "Passive sighting" on (popup, on by default), every user who scrolls X adds public cashtag/CA tweets to the shared database, so first-caller timelines and profile Call Logs get more complete as more people use Calltrace.

What is sent: only public tweet data, namely the tweet id, the author's handle, the $cashtags or contract address, and simple spam signals (reply or not, cashtag count, view count, a SHA-256 of the normalised text). The tweet text itself is never sent or stored.

What is never sent: anything about you. No user id, X account, wallet, cookies or browsing history. Requests go from the extension to the Calltrace backend only; the backend keeps per-IP rate limits in memory and does not store IP addresses.

Turn it off anytime with the toggle in the popup.

## Who wrote the tweet

The extension never needs the paid X API. Tweet times come from the tweet id (snowflake), so nobody can backdate a call. Authors of the top credible callers, and any tweet a user adds with "Someone called this earlier?", are checked through X's free public oEmbed endpoint (`publish.twitter.com/oembed`): the author comes from X, not from the client, and an added tweet must mention the token's $ticker or contract address. Confirmed callers show a ✓.
