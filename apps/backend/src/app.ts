import { Hono } from "hono";
import { cors } from "hono/cors";
import { ATTRIBUTION, CoinGecko, CoinGeckoError } from "./coingecko.js";
import { TtlCache } from "./cache.js";
import { resolveQuery, type Resolution } from "./resolve.js";
import { sinceTweet, type SinceTweet } from "./history.js";
import { storeFromEnv, type CallStore } from "./store.js";
import { checkFrontRun, type FrontRunCheck } from "./frontrun.js";
import { HANDLE, TWEET_ID, buildTimeline, parseSignals, snowflakeToUnix, type Timeline } from "./timeline.js";

export function createApp(makeClient: () => CoinGecko = () => new CoinGecko(), store: CallStore = storeFromEnv()) {
  const app = new Hono();
  const resolveCache = new TtlCache<Resolution | null>(60_000);
  const sinceCache = new TtlCache<SinceTweet | null>(60_000);
  const logoCache = new TtlCache<string | null>(3_600_000);
  const frontRunCache = new TtlCache<FrontRunCheck>(300_000);
  let client: CoinGecko | undefined;
  const cg = () => (client ??= makeClient());

  // The extension calls from x.com pages via its service worker; keep CORS open for reads only.
  app.use("*", cors({ origin: "*", allowMethods: ["GET"] }));

  // Reports whether the key is configured (true/false only, never the value).
  app.get("/health", (c) => c.json({ ok: true, cgKeyConfigured: Boolean(process.env.CG_KEY?.trim()), store: store.kind }));

  // GET /resolve?q=$WIF  or  /resolve?q=<mint address>
  app.get("/resolve", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (!q) return c.json({ error: "missing q" }, 400);

    const result = await resolveCache.wrap(`resolve:${q.toLowerCase()}`, () => resolveQuery(cg(), q));
    if (!result) return c.json({ error: "not found", attribution: ATTRIBUTION }, 404);
    // ambiguous = the UI should show "did you mean" with the alternatives.
    const ambiguous = result.confidence !== "high";

    // Optional tweet + handle: the tweet being viewed. Its time comes from the tweet id itself
    // (a client cannot backdate it); t (unix seconds) is accepted when no tweet id is given.
    const tweetId = (c.req.query("tweet") ?? "").trim();
    const handle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    const validTweet = TWEET_ID.test(tweetId) && HANDLE.test(handle);
    const t = validTweet ? snowflakeToUnix(tweetId)! : Number(c.req.query("t"));
    const signals = parseSignals((k) => c.req.query(k));
    let since: SinceTweet | null = null;
    let sinceTweetError: string | null = null;
    if (Number.isFinite(t) && t > 0) {
      const pool = result.pool.poolAddress;
      try {
        since = await sinceCache.wrap(`since:${pool}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), pool, Math.floor(t), result.pool.priceUsd));
        if (!since) sinceTweetError = "tweet time is invalid or in the future";
      } catch (err) {
        // History is a bonus: the card still works without it, and says why it is missing.
        sinceTweetError = err instanceof CoinGeckoError ? `CoinGecko ${err.status ?? "error"} on price history` : err instanceof Error ? err.message : "price history unavailable";
        console.error("[calltrace] since-tweet lookup failed:", sinceTweetError);
      }
    }

    // Token logo for the card header (best effort, cached for an hour).
    let imageUrl: string | null = null;
    try {
      imageUrl = await logoCache.wrap(`logo:${result.pool.tokenAddress}`, async () => {
        const tok = await cg().token(result.pool.tokenAddress);
        const url = tok?.data?.attributes?.image_url;
        return typeof url === "string" && url.startsWith("https://") ? url : null;
      });
    } catch {
      imageUrl = null;
    }
    // CoinGecko coin page when listed, otherwise the pool on GeckoTerminal (CoinGecko's on-chain site).
    const coingeckoUrl = result.coinId
      ? `https://www.coingecko.com/en/coins/${result.coinId}`
      : `https://www.geckoterminal.com/solana/pools/${result.pool.poolAddress}`;
    // Record this tweet as a call (first sighting wins), then build the first-caller timeline.
    let timeline: Timeline | null = null;
    let timelineError: string | null = null;
    try {
      if (validTweet) {
        await store.upsertCall({
          tweetId,
          handle,
          tokenAddress: result.pool.tokenAddress,
          poolAddress: result.pool.poolAddress,
          tweetedAt: new Date(t * 1000).toISOString(),
          priceAtTweet: since?.priceAtTweet ?? null,
          source: "sighting",
          ...signals,
        });
      }
      const calls = await store.callsForToken(result.pool.tokenAddress, 200);
      console.info(`[calltrace] ${validTweet ? `recorded @${handle}/${tweetId}` : "no tweet to record"}; ${calls.length} call(s) for ${result.pool.tokenAddress} in ${store.kind}`);
      timeline = buildTimeline(calls, result.pool.poolCreatedAt, result.pool.priceUsd, validTweet ? tweetId : undefined);
    } catch (err) {
      timelineError = err instanceof Error ? err.message : "timeline unavailable";
      console.error("[calltrace] timeline failed:", timelineError);
    }

    // Front-run indication for the tweet's author, from their publicly linked wallets.
    let frontRun: FrontRunCheck | null = null;
    let frontRunError: string | null = null;
    if (validTweet) {
      try {
        const token = result.pool.tokenAddress;
        frontRun = await frontRunCache.wrap(`fr:${handle.toLowerCase()}:${token}:${tweetId}`, async () =>
          checkFrontRun(cg(), handle, await store.kolWallets(handle), token, t),
        );
      } catch (err) {
        frontRunError = err instanceof CoinGeckoError ? `CoinGecko ${err.status ?? "error"} on wallet trades` : err instanceof Error ? err.message : "front-run check unavailable";
        console.error("[calltrace] front-run check failed:", frontRunError);
      }
    }

    // Why a call was not recorded, so the card can say so instead of hiding the section.
    const recordSkipped = validTweet ? null : tweetId || handle ? "invalid tweet id or handle" : "no tweet link sent";
    return c.json({ ...result, ambiguous, sinceTweet: since, sinceTweetError, imageUrl, coingeckoUrl, timeline, timelineError, recordSkipped, frontRun, frontRunError, attribution: ATTRIBUTION });
  });

  app.onError((err, c) => {
    if (err instanceof CoinGeckoError && err.code === "missing_key") {
      console.error("[calltrace] CG_KEY is not set or empty on the server");
      return c.json({ error: "server misconfigured: CG_KEY is not set" }, 500);
    }
    if (err instanceof CoinGeckoError) {
      // Never echo upstream details that could include request headers.
      return c.json({ error: "upstream error", status: err.status ?? null }, 502);
    }
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });

  return app;
}
