import { Hono } from "hono";
import { cors } from "hono/cors";
import { ATTRIBUTION, CoinGecko, CoinGeckoError } from "./coingecko.js";
import { TtlCache } from "./cache.js";
import { resolveQuery, type Resolution } from "./resolve.js";

export function createApp(makeClient: () => CoinGecko = () => new CoinGecko()) {
  const app = new Hono();
  const resolveCache = new TtlCache<Resolution | null>(60_000);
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
    return c.json({ ...result, ambiguous, attribution: ATTRIBUTION });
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
