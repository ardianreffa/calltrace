# Calltrace

**Trace any Solana memecoin call, right on X. Powered by CoinGecko data.**

Calltrace is a Chrome extension for X. Hover a `$ticker` or a Solana contract address in any tweet and see what happened since that tweet: the price change, the market cap at the call, the peak after it, whether the caller's public wallet bought before tweeting, and how many of the people who bought after the call are now at a loss. Who called it first, who called the top, and who became exit liquidity.

Built for **Long Tail: A Solana Hackathon** (CoinGecko API x Superteam), Consumer track. **Powered by CoinGecko API.**

- **Live demo:** https://calltrace-web.vercel.app (landing page with the extension download)
- **Download:** [calltrace-extension.zip](https://calltrace-web.vercel.app/calltrace-extension.zip)
- **Demo video (1:48):** https://youtu.be/cWWUi_WiDfg
- **Backend:** https://calltrace-nine.vercel.app/health

## Screenshots

| Hover card on a tweet | Call Log on a profile | Live side panel |
| --- | --- | --- |
| ![Hover card](docs/screenshots/hover-card.png) | ![Call Log](docs/screenshots/call-log.png) | ![Side panel](docs/screenshots/side-panel.png) |

## Install (no build needed)

1. Download [calltrace-extension.zip](https://calltrace-web.vercel.app/calltrace-extension.zip) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped `calltrace` folder.
4. Open x.com (refresh tabs that were already open) and hover any `$ticker` or Solana contract address.

## Try it in 2 minutes

After installing, open these real tweets and hover the `$ticker` or the TRACE pill:

| What to look for | Tweet |
| --- | --- |
| A call that worked: `$Suzy` called early, up about 10x since the tweet | https://x.com/Esee06257/status/2128829962237165605 |
| Front-run indication, **sold into the call**: the caller's wallet bought minutes before the tweet and sold after it (Solscan links in Details) | https://x.com/sh4vwty/status/2127618547975426400 |
| Front-run indication, **holding before the tweet**: about $13.8K of `$TIGRINO` bought before the call, down 99% since | https://x.com/imsheepsol/status/2101171734749839495 |
| Several contracts in one tweet: the author marks the copycat ✅ and the real `$Suzy` ❌; Calltrace picks by data (calls seen, liquidity), not by the labels | https://x.com/0xbukkub/status/2129797948846543092 |
| Call Log on a profile: the chip under the name shows the calls seen, the median result and the front-run count | https://x.com/imsheepsol |

Numbers move with the market; the ones above are from 7 Dec 2026.

## What it does

- **Pill next to every cashtag / CA**: `TRACE · −62% · 70% at loss`, the price change since this tweet, at a glance.
- **One-line verdict for newcomers** at the top of the card, e.g. "Indication: caller sold into it · 68% of buyers losing" or "Up 2.1x since this tweet · most buyers in profit", built from the same numbers shown below it.
- **Hover card**: price since the tweet (the tweet time comes from its id, so it cannot be faked), market cap at the call vs now, peak after the tweet, liquidity, volume, holders and mint/freeze authority, first buyers on-chain, and the Exit Liquidity Meter (wallets that bought after the tweet and how many are at a loss).
- **Front-run indication**: when the caller has a publicly attributed wallet, the card shows whether it bought before the tweet and sold into it, with a Solscan link for every trade.
- **Solana receipts**: save a call (who, token, market cap at the tweet, time) on Solana with your own wallet, for the network fee only. See them on the card, the Call Log chip and the public [receipts wall](https://calltrace-web.vercel.app/receipts).
- **Call Log on X profiles**: the Solana calls Calltrace has seen from that account, median result, and front-run indications.
- **Side panel**: the same card docked in Chrome's side panel, refreshing live.
- **Several contracts in one tweet**: picked by data (calls seen, liquidity), never by the author's ✅/❌ labels.

### Front-run check: two tiers

When the tweet's author has a publicly attributed wallet on file, Calltrace reads that wallet's trades of the token from 72h before to 72h after the tweet:

- **Sold into call** (red): the wallet bought before the tweet and sold within 6 hours after it, into the buyers the call brought in.
- **Holding before tweet** (yellow): the wallet bought before the tweet and did not sell into the call (still holding, or sold only later).

Every trade links to Solscan, and the wallet links to its public source. A wallet match is an indication, not proof of intent. The profile Call Log counts only "Sold into call" as ⚠ and lists holdings separately.

### Up from launch

Instead of a rank among the calls Calltrace has seen, the card shows an on-chain fact that works on any token: how far the price had already run from launch when the tweet went out (price at the tweet vs the price paid in the first buy after the token's first pool opened, e.g. "Up 52× from launch").

## How CoinGecko API is used

Every number on screen comes from the CoinGecko API (Pro, on-chain endpoints), called only by the backend; the key never reaches the extension.

| Need | Endpoint |
| --- | --- |
| Ticker to pool | `/onchain/search/pools`, `/search` |
| Token pools, launch pool, pool age | `/onchain/networks/solana/tokens/{address}/pools` |
| Logo, holders, mint/freeze authority, creator | `/onchain/networks/solana/tokens/{address}/info`, `/onchain/networks/solana/tokens/{address}`, `/coins/{id}` |
| Price at tweet time, peak since tweet | `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` |
| Wallet trades for the front-run check | `/onchain/networks/solana/wallets/{address}/trades` |
| First buyers, launch price, exit liquidity | `/onchain/networks/solana/pools/{pool}/trades`, `/trades/range` |
| Live prices for the side panel and Call Log | `/onchain/networks/solana/pools/multi/{addresses}` |

Responses are cached per endpoint (20 seconds to 24 hours) and every part of the card has its own deadline, so a slow call shows "still loading" instead of breaking the card. Every screen that shows data says **Powered by CoinGecko API**.

## How Solana is used

- **Solana only, by design.** Calltrace resolves tickers to Solana pools (pump.fun, Raydium, Meteora, …) and ignores other chains, majors and stables.
- **On-chain facts, not opinions.** Front-run checks, first buyers, launch price and exit liquidity are read from Solana DEX trades (via CoinGecko's on-chain API) and every claim links to the transaction on Solscan, so anyone can check it.
- **Receipts written by users (mainnet).** "Save receipt" in the card opens the save page, where the user's own wallet (Phantom, Solflare, Backpack via the Wallet Standard) signs a Memo transaction: `ct:v1|@handle|$TICKER|<CA>|mc=<market cap at the tweet>|tweet=<id>|<tweet time>|txt=<sha256 of the tweet text>`. The save page also takes a pasted tweet link, so it works without the extension. The tweet text is kept with the receipt only when its hash matches the memo, and the receipt page re-checks that hash in the browser. The saver can attach an optional PNG/JPG screenshot: its sha256 goes into the memo as `img=`, the backend stores it only if the uploaded bytes match that hash, and it is labelled "attached by the saver, not verified by Calltrace". Each receipt has a share image rendered on the server (1200x630, satori + resvg); "Download image", "Share to X" and the X link preview (og:image on `/r/<sig>`) all use the same picture. The backend indexes a receipt only after reading the confirmed transaction from Solana, re-checking the tweet's author with X oEmbed and the market cap with CoinGecko data, so nobody can post fake entries. Receipts show on the card ("Saved on Solana · N receipts"), on the Call Log chip and on the public [receipts wall](https://calltrace-web.vercel.app/receipts); each links to Solscan. A deleted tweet does not delete its receipt.
- **Proof of priority.** The concept was hashed and written to Solana devnet in a memo transaction before the build started (see below).

## Architecture

- `apps/extension`: Chrome MV3 extension (TypeScript, esbuild). Reads tweets already on screen, no X API. Permissions: `storage`, `sidePanel`, and host access to the Calltrace backend and CoinGecko image hosts only.
- `apps/backend`: Hono on Vercel. Holds the CoinGecko key, caches, resolves tickers, stores calls. Per-IP rate limits (in memory per instance), CORS only for `chrome-extension://` origins, input validated on every route.
- `supabase/migrations`: Postgres tables for calls and public KOL wallets. Row level security on, no public policies: only the backend's service role can read or write.
- `apps/web`: static landing page on Vercel.

## Run locally

Requires Node 20+.

```bash
npm ci                              # uses the committed lockfile
cp .env.example apps/backend/.env   # fill in CG_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
npm run dev:backend                 # http://localhost:8787/health
npm run build:extension             # builds apps/extension/dist against CALLTRACE_API
```

Run `supabase/migrations/0001_init.sql` to `0008_receipt_image.sql` in the Supabase SQL Editor (in order). Without Supabase the backend falls back to an in-memory store.

Load `apps/extension/dist` in Chrome: `chrome://extensions` → Developer mode → Load unpacked.

Tests: `npm test` (recorded fixtures, no API key or network needed).

## Built during the hackathon

The repository started on 2026-12-05 (first commit and the devnet timestamp below); everything in it was built during the hackathon.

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

## Disclaimer

Front-run flags are indications based on public wallet data, not proof of intent. A flag is shown only when X confirms the tweet's author. Not financial advice.

## License

MIT
