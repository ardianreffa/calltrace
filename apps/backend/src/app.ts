import { Hono } from "hono";
import { cors } from "hono/cors";
import { ATTRIBUTION, CoinGecko, CoinGeckoError } from "./coingecko.js";
import { TtlCache } from "./cache.js";
import { resolveQuery, type Resolution } from "./resolve.js";
import { sinceTweet, type SinceTweet } from "./history.js";

export function createApp(makeClient: () => CoinGecko = () => new CoinGecko()) {
  const app = new Hono();
  const resolveCache = new TtlCache<Resolution | null>(60_000);
  const sinceCache = new TtlCache<SinceTweet | null>(60_000);
  const logoCache = new TtlCache<string | null>(3_600_000);
  let client: CoinGecko | undefined;
  const cg = () => (client ??= makeClient());

  // The extension calls from x.com pages via its service worker; keep CORS open for reads only.
  app.use("*", cors({ origin: "*", allowMethods: ["GET"] }));

  // Reports whether the key is configured (true/false only, never the value).
  app.get("/health", (c) => c.json({ ok: true, cgKeyConfigured: Boolean(process.env.CG_KEY?.trim()) }));

  // GET /resolve?q=$WIF  or  /resolve?q=<mint address>
  app.get("/resolve", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (!q) return c.json({ error: "missing q" }, 400);

    const result = await resolveCache.wrap(`resolve:${q.toLowerCase()}`, () => resolveQuery(cg(), q));
    if (!result) return c.json({ error: "not found", attribution: ATTRIBUTION }, 404);
    // ambiguous = the UI should show "did you mean" with the alternatives.
    const ambiguous = result.confidence !== "high";

    // Optional t = tweet time (unix seconds): adds the price at the tweet and the change since.
    const t = Number(c.req.query("t"));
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
    return c.json({ ...result, ambiguous, sinceTweet: since, sinceTweetError, imageUrl, coingeckoUrl, attribution: ATTRIBUTION });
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
