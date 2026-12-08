import { Hono } from "hono";
import { cors } from "hono/cors";
import { ATTRIBUTION, CoinGecko, CoinGeckoError } from "./coingecko.js";
import { TtlCache } from "./cache.js";
import { PART_MS, TimeoutError, withTimeout } from "./timeout.js";
import { RateLimiter, clientIp } from "./ratelimit.js";
import { fetchFirstBuyers, type FirstBuyers } from "./firstbuyers.js";
import { logoFrom, toSafety, type TokenSafety } from "./tokeninfo.js";
import { normSymbol, resolveQuery, type Resolution } from "./resolve.js";
import { sinceTweet, type SinceTweet } from "./history.js";
import { storeFromEnv, type CallRecord, type CallStore } from "./store.js";
import { TWEET_URL, fetchTweet, textHash, verifyAuthor } from "./oembed.js";
import { checkFrontRun, kolPnlUsd, type FrontRunCheck } from "./frontrun.js";
import { groupCalls, summarize, type CallLog, type CallLogEntry } from "./calllog.js";
import { toPoolSummary } from "./resolve.js";
import { authorHint } from "./authorhint.js";
import { isMajor } from "./majors.js";
import { contextHint, launchedAfter, pickAmong, type MultiCand } from "./context.js";
import { fetchExitLiquidity, type ExitLiquidity } from "./exitliq.js";
import { MEMO_V1, blockHeight, buildMemo, cleanSymbol, inspectReceiptTx, isAddress, isSignature, latestBlockhash, sendRaw, parseMemo, readMemoTx, receiptsFromEnv, type Receipt, type ReceiptFields, type ReceiptStore } from "./receipts.js";
import { receiptPng, SITE } from "./og/receipt.js";
import { createHash } from "node:crypto";
import { HANDLE, TWEET_ID, buildTimeline, parseSignals, snowflakeToUnix, type Timeline } from "./timeline.js";

const MAX_SIGHTINGS = 25;
const CASES_BUDGET_MS = Number(process.env.CASES_BUDGET_MS ?? 20_000);

interface RealCase {
  handle: string; tokenAddress: string; poolAddress: string | null; symbol: string | null;
  tweetId: string; tweetedAt: string; priceAtTweet: number | null; changePct: number | null;
  // front_run: the caller's listed wallet bought before the tweet. win: a call that went up.
  kind: "front_run" | "win";
  status: "sold_into_call" | "bought_before" | "called_early"; boughtBeforeUsd: number; soldAfterUsd: number;
  evidenceTx: string | null; sourceUrl: string | null;
  peakPct: number | null; // highest price since the tweet vs the tweet price
  path: number[]; // real price line: tweet price, OHLCV closes since, current price (oldest first)
}
const WIN_MIN_PCT = 50;
const WIN_LOOKBACK_DAYS = 30;
// A cashtag ($WIF) or a Solana address.
const SIGHT_QUERY = /^(\$[A-Za-z][A-Za-z0-9_]{0,14}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;

// The tweet's contract addresses (up to 4) and the ones its author marks as fake.
function parseCands(raw: string | undefined, flaggedRaw: string | undefined): { cands: string[]; flagged: string[] } {
  const ok = (v: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);
  const cands = [...new Set((raw ?? "").split(",").map((x) => x.trim()).filter(ok))].slice(0, 4);
  const flagged = (flaggedRaw ?? "").split(",").map((x) => x.trim()).filter((x) => ok(x) && cands.includes(x));
  return { cands, flagged };
}

export function createApp(
  makeClient: () => CoinGecko = () => new CoinGecko(),
  store: CallStore = storeFromEnv(),
  webFetch: typeof fetch = fetch, // for X oEmbed; injectable for tests
  receipts: ReceiptStore = receiptsFromEnv(),
  solanaFetch: typeof fetch = fetch, // for Solana RPC; injectable for tests
) {
  const app = new Hono();
  const resolveCache = new TtlCache<Resolution | null>(60_000);
  const sinceCache = new TtlCache<SinceTweet | null>(60_000);
  const logoCache = new TtlCache<string | null>(3_600_000);
  const infoCache = new TtlCache<any>(600_000);
  const firstBuyersCache = new TtlCache<FirstBuyers>(24 * 3600_000);
  const firstBuyersFailed = new TtlCache<string>(10 * 60_000);
  const frontRunCache = new TtlCache<FrontRunCheck>(300_000);
  const exitCache = new TtlCache<ExitLiquidity | null>(10 * 60_000);
  // Best finished window so far for a lookup still running, so a timeout can show it.
  const exitProgress = new TtlCache<ExitLiquidity>(10 * 60_000);
  const pillCache = new TtlCache<any>(5 * 60_000);
  const quoteCache = new TtlCache<ReturnType<typeof toPoolSummary> | null>(20_000);
  const casesCache = new TtlCache<{ cases: RealCase[]; updatedAt: string }>(30 * 60_000);
  // Short: a cleanup (calls:audit) or new sightings should show up on the next open.
  const callLogCache = new TtlCache<CallLog>(30_000);
  const symbolCache = new TtlCache<string | null>(6 * 3600_000);
  // Resolves a query with every hint we have: the tweet's CA, the author's earlier calls, then the
  // tweet context (a token launched after the tweet is impossible; the token people actually call
  // beats a copycat with more liquidity). A cashtag that stays ambiguous is returned as such.
  // multi = the tweet lists several contract addresses without vouching for one: the cashtag
  // could be any of them, so it is never presented as a confident match.
  const resolveWithContext = async (q: string, caHint: string | undefined, handle: string, tweetId: string | undefined, cache = resolveCache, multi = false, cands: string[] = [], flagged: string[] = []): Promise<(Resolution & { multiPick?: MultiPickOut }) | null> => {
    if (cands.length > 1 && q.startsWith("$")) {
      try {
        const mp = await withTimeout(pickFromTweetCas(q, cands, flagged, tweetId), 4000, "contract pick");
        if (mp.picked) {
          const r = await cache.wrap(`resolve:${q.toLowerCase()}:${mp.picked}`, () => resolveQuery(cg(), q, Date.now(), mp.picked!));
          if (r && r.pool.tokenAddress === mp.picked) return { ...r, confidence: mp.confident ? "high" : "low", multiPick: mp };
        }
        const r = await cache.wrap(`resolve:${q.toLowerCase()}:`, () => resolveQuery(cg(), q, Date.now()));
        return r && { ...r, confidence: "low", multiPick: mp };
      } catch (err) {
        if (!(err instanceof TimeoutError)) console.warn("[calltrace] contract pick failed:", err instanceof Error ? err.message : err);
        multi = true;
      }
    }
    if (multi && q.startsWith("$")) {
      const r = await cache.wrap(`resolve:${q.toLowerCase()}:`, () => resolveQuery(cg(), q, Date.now()));
      return r && { ...r, confidence: "low" };
    }
    const hint = caHint ?? await hintFromAuthor(q, handle, tweetId);
    const result = await cache.wrap(`resolve:${q.toLowerCase()}:${hint ?? ""}`, () => resolveQuery(cg(), q, Date.now(), hint));
    if (!result || !q.startsWith("$") || caHint) return result;
    const tweetSec = tweetId && TWEET_ID.test(tweetId) ? snowflakeToUnix(tweetId) ?? null : null;
    const launchMs = result.launch ? Date.parse(result.launch.createdAt) : NaN;
    const launchedAfterTweet = tweetSec !== null && Number.isFinite(launchMs) && launchMs > tweetSec * 1000 + 5 * 60_000;
    if (result.confidence === "high" && !launchedAfterTweet) return result;
    try {
      const better = await withTimeout(
        contextHint(result, tweetSec, store, (ca) => resolveCache.wrap(`resolve:${ca.toLowerCase()}:`, () => resolveQuery(cg(), ca))),
        3000, "tweet context");
      if (better) {
        const r2 = await cache.wrap(`resolve:${q.toLowerCase()}:${better}`, () => resolveQuery(cg(), q, Date.now(), better));
        if (r2 && r2.pool.tokenAddress === better) {
          console.info(`[calltrace] ${q} on tweet ${tweetId ?? "?"}: tweet context picked ${better} over ${result.pool.tokenAddress}`);
          return r2;
        }
      }
    } catch (err) {
      if (!(err instanceof TimeoutError)) console.warn("[calltrace] tweet context failed:", err instanceof Error ? err.message : err);
    }
    // Still a token that did not exist at tweet time: never present it as a confident match
    // (the pill shows "?", the card offers the alternatives, nothing gets recorded for it).
    if (launchedAfterTweet) {
      console.info(`[calltrace] ${q} on tweet ${tweetId ?? "?"}: ${result.pool.tokenAddress} launched after the tweet, no better candidate`);
      return { ...result, confidence: "low" };
    }
    return result;
  };

  // Several contract addresses in one tweet: score each by data, never by the author's labels.
  type MultiPickOut = { picked: string | null; confident: boolean; reason: string; note: string };
  const pickFromTweetCas = async (q: string, cands: string[], flagged: string[], tweetId?: string): Promise<MultiPickOut> => {
    const want = normSymbol(q);
    const tweetMs = tweetId && TWEET_ID.test(tweetId) ? (snowflakeToUnix(tweetId) ?? 0) * 1000 : null;
    const rows: (MultiCand & { symbol: string })[] = await Promise.all(cands.slice(0, 4).map(async (address) => {
      const [res, calls] = await Promise.all([
        resolveCache.wrap(`resolve:${address.toLowerCase()}:`, () => resolveQuery(cg(), address)).catch(() => null),
        store.callsForToken(address, 200).catch(() => []),
      ]);
      const launchedAt = res?.launch?.createdAt ?? res?.pool.poolCreatedAt ?? null;
      const symbol = res ? normSymbol(res.pool.name.split(" / ")[0] ?? "") : "";
      const real = calls.filter((c) => c.verified !== false && c.tweetId !== tweetId && !launchedAfter(launchedAt, Date.parse(c.tweetedAt))).length;
      return { address, symbol, symbolOk: !!res && symbol === want, launchedAfter: launchedAfter(launchedAt, tweetMs), liquidityUsd: res?.pool.liquidityUsd ?? 0, calls: real, flagged: flagged.includes(address) };
    }));
    const pick = pickAmong(rows);
    const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
    const fmt = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`);
    const listed = rows.filter((r) => r.symbolOk);
    const facts = listed.map((r) => `${short(r.address)}: ${r.calls} call${r.calls === 1 ? "" : "s"} seen, ${fmt(r.liquidityUsd)} liq${r.flagged ? ", author marks it ❌" : ""}`).join("; ");
    const chosen = rows.find((r) => r.address === pick.picked);
    const head = pick.confident && chosen
      ? `This tweet lists ${rows.length} contracts for ${q.toUpperCase()}. Showing ${short(chosen.address)} (${pick.reason})${chosen.flagged ? ", even though the author marks it as fake" : ""}.`
      : `This tweet lists ${rows.length} contracts for ${q.toUpperCase()} and the data does not clearly favour one. Check the pill next to each contract.`;
    console.info(`[calltrace] ${q} on tweet ${tweetId ?? "?"}: ${rows.length} CAs, picked ${pick.picked ?? "none"} (${pick.reason})`);
    return { ...pick, note: facts ? `${head} ${facts}.` : head };
  };

  // Cashtag without a CA in the tweet: the token this author called before with that symbol.
  const hintFromAuthor = async (q: string, handle: string, tweetId?: string): Promise<string | undefined> => {
    if (!q.startsWith("$") || !HANDLE.test(handle)) return undefined;
    try {
      return await withTimeout(authorHint(cg(), store, symbolCache, handle, q, tweetId), 2000, "author context");
    } catch (err) {
      if (!(err instanceof TimeoutError)) console.warn("[calltrace] author context failed:", err instanceof Error ? err.message : err);
      return undefined;
    }
  };
  // Passive sightings resolve many cashtags; keep their answers longer to spare the API.
  const sightResolveCache = new TtlCache<Resolution | null>(15 * 60_000);
  const sighted = new Set<string>(); // tweet:query pairs already handled by this process
  const authorCache = new TtlCache<boolean | null>(24 * 3600_000);

  // Confirm the authors of the top credible callers through X oEmbed, so a client cannot claim
  // someone else's tweet id. A failed check removes the call from the credible list.
  async function verifyTop(calls: CallRecord[], poolCreatedAt: string | null, price: number | null, thisTweetId?: string): Promise<Timeline> {
    let tl = buildTimeline(calls, poolCreatedAt, price, thisTweetId);
    for (let round = 0; round < 3; round++) {
      const todo = tl.credible.slice(0, 3).filter((e) => e.verified === null && e.source !== "seed");
      if (!todo.length) break;
      let changed = false;
      await Promise.all(todo.map(async (e) => {
        // A failed lookup (X slow or rate limiting) is retried after 5 minutes, not cached for a day.
        const key = `author:${e.tweetId}:${e.handle.toLowerCase()}`;
        let ok = authorCache.get(key);
        if (ok === undefined) {
          ok = await verifyAuthor(e.handle, e.tweetId, webFetch);
          authorCache.set(key, ok, ok === null ? 5 * 60_000 : undefined);
        }
        if (ok === null) return;
        for (const c of calls) if (c.tweetId === e.tweetId) c.verified = ok;
        changed ||= ok === false;
        await store.setVerified(e.tweetId, ok).catch((err) => console.warn("[calltrace] save verified failed:", err instanceof Error ? err.message : err));
      }));
      tl = buildTimeline(calls, poolCreatedAt, price, thisTweetId);
      if (!changed) break;
    }
    return tl;
  }
  // A front-run flag names a real person, so it is only shown for a call whose author X itself
  // confirms (oEmbed): sightings are client-claimed and anyone could pair a handle with a tweet
  // id timed right after that handle's wallet bought. Seeded and user-added calls were already
  // checked. true = confirmed, false = someone else's tweet (or deleted), null = X unreachable.
  const confirmAuthor = async (call: CallRecord): Promise<boolean | null> => {
    if (call.verified === true || call.source === "seed" || call.source === "user") return true;
    if (call.verified === false) return false;
    const key = `author:${call.tweetId}:${call.handle.toLowerCase()}`;
    let ok = authorCache.get(key);
    if (ok === undefined) {
      ok = await verifyAuthor(call.handle, call.tweetId, webFetch).catch(() => null);
      authorCache.set(key, ok, ok === null ? 5 * 60_000 : undefined);
      if (ok !== null) await store.setVerified(call.tweetId, ok).catch((err) => console.warn("[calltrace] save verified failed:", err instanceof Error ? err.message : err));
    }
    return ok;
  };
  let client: CoinGecko | undefined;
  const cg = () => (client ??= makeClient());

  // The extension calls from its service worker and popup (extension pages with host permission,
  // so CORS does not apply to them). Web pages, including x.com scripts, get no CORS access.
  // The landing page (receipt save page and gallery) may call the /receipt* routes only.
  const webOrigin = (process.env.CALLTRACE_WEB_ORIGIN ?? "https://calltrace-web.vercel.app").replace(/\/$/, "");
  app.use("*", cors({
    origin: (origin, c) => (origin.startsWith("chrome-extension://") || (origin === webOrigin && c.req.path.startsWith("/receipt")) ? origin : null),
    allowMethods: ["GET", "POST"],
  }));

  // Per-IP limits: hover cards (resolve) and background batches (sightings, submit).
  const limits: Record<string, RateLimiter> = {
    "/resolve": new RateLimiter(Number(process.env.RL_RESOLVE_PER_MIN ?? 90), 60_000),
    "/sightings": new RateLimiter(Number(process.env.RL_SIGHTINGS_PER_MIN ?? 40), 60_000),
    "/submit": new RateLimiter(10, 60_000),
    "/calllog": new RateLimiter(Number(process.env.RL_CALLLOG_PER_MIN ?? 30), 60_000),
    "/pill": new RateLimiter(Number(process.env.RL_PILL_PER_MIN ?? 120), 60_000),
    "/cases": new RateLimiter(30, 60_000),
    "/quote": new RateLimiter(Number(process.env.RL_QUOTE_PER_MIN ?? 60), 60_000),
    "/receipt/draft": new RateLimiter(20, 60_000),
    "/receipts": new RateLimiter(90, 60_000),
    "/receipt/send": new RateLimiter(10, 60_000),
  };
  app.use("*", async (c, next) => {
    const rl = limits[new URL(c.req.url).pathname];
    if (rl) {
      const ip = clientIp(c.req.raw.headers);
      if (!rl.take(ip)) {
        c.header("Retry-After", String(rl.retryAfterSec(ip)));
        return c.json({ error: "rate limited, try again in a minute" }, 429);
      }
    }
    await next();
  });

  // Reports whether the key is configured (true/false only, never the value).
  app.get("/health", (c) => c.json({ ok: true, cgKeyConfigured: Boolean(process.env.CG_KEY?.trim()), store: store.kind }));

  // GET /resolve?q=$WIF  or  /resolve?q=<mint address>
  app.get("/resolve", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (!q) return c.json({ error: "missing q" }, 400);
    if (!SIGHT_QUERY.test(q)) return c.json({ error: "expected a $cashtag or a Solana address" }, 400);

    const caParam = c.req.query("ca")?.trim();
    const caHint = caParam && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(caParam) ? caParam : undefined;
    const hintHandle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    const hintTweet = (c.req.query("tweet") ?? "").trim();
    const multi = !caHint && c.req.query("multi") === "1";
    const { cands, flagged } = parseCands(c.req.query("cands"), c.req.query("flagged"));
    const result = await resolveWithContext(q, caHint, hintHandle, TWEET_ID.test(hintTweet) ? hintTweet : undefined, resolveCache, multi || cands.length > 1, cands, flagged);
    if (!result) return c.json({ error: "not found", attribution: ATTRIBUTION }, 404);
    // ambiguous = the UI should show "did you mean" with the alternatives.
    const ambiguous = result.confidence !== "high";
    // Launch = the token's earliest pool (pump.fun curve before migration), else the main pool.
    const launchedAt = result.launch?.createdAt ?? result.pool.poolCreatedAt;
    const launchPool = result.launch?.poolAddress ?? result.pool.poolAddress;

    // Optional tweet + handle: the tweet being viewed. Its time comes from the tweet id itself
    // (a client cannot backdate it); t (unix seconds) is accepted when no tweet id is given.
    const tweetId = (c.req.query("tweet") ?? "").trim();
    const handle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    const validTweet = TWEET_ID.test(tweetId) && HANDLE.test(handle);
    const t = validTweet ? snowflakeToUnix(tweetId)! : Number(c.req.query("t"));
    const signals = parseSignals((k) => c.req.query(k));
    // Everything below runs in parallel, each part with its own deadline, so the card always gets
    // the price quickly and a slow part shows "still loading" instead of failing the whole card.
    // A part that misses its deadline keeps running and fills the cache, so the next hover has it.
    const errMsg = (err: unknown, what: string) =>
      err instanceof TimeoutError ? err.message : err instanceof CoinGeckoError ? `CoinGecko ${err.status ?? "error"} on ${what}` : err instanceof Error ? err.message : `${what} unavailable`;

    const sinceP: Promise<SinceTweet | null> = Number.isFinite(t) && t > 0
      ? sinceCache.wrap(`since:${result.pool.poolAddress}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), result.pool.poolAddress, Math.floor(t), result.pool.priceUsd))
      : Promise.resolve(null);

    const infoP = infoCache.wrap(`info:${result.pool.tokenAddress}`, () => cg().tokenInfo(result.pool.tokenAddress));

    const timelineP = (async () => {
      let priceAtTweet: number | null = null;
      try { priceAtTweet = (await withTimeout(sinceP, PART_MS.since, "price history"))?.priceAtTweet ?? null; } catch { /* recorded without a price; filled later */ }
      // A token that launched after the tweet is a mis-resolution: never record it as a call.
      if (validTweet && !multi && !(cands.length > 1 && result.confidence !== "high") && !launchedAfter(launchedAt, t * 1000)) {
        await store.upsertCall({
          tweetId,
          handle,
          tokenAddress: result.pool.tokenAddress,
          poolAddress: result.pool.poolAddress,
          tweetedAt: new Date(t * 1000).toISOString(),
          priceAtTweet,
          source: "sighting",
          ...signals,
        });
      }
      const calls = await store.callsForToken(result.pool.tokenAddress, 200);
      // Passive sightings are stored without a price; fill a few of the earliest, in parallel.
      const missing = calls.filter((c) => c.priceAtTweet === null && c.poolAddress).slice(0, 3);
      await Promise.all(missing.map(async (call) => {
        try {
          const ts = Math.floor(Date.parse(call.tweetedAt) / 1000);
          const st = await sinceCache.wrap(`since:${call.poolAddress}:${Math.floor(ts / 60)}`, () => sinceTweet(cg(), call.poolAddress!, ts, result.pool.priceUsd));
          if (st) {
            call.priceAtTweet = st.priceAtTweet;
            await store.setPrice(call.tweetId, call.tokenAddress, st.priceAtTweet);
          }
        } catch (err) {
          console.warn(`[calltrace] price fill for ${call.tweetId} failed:`, err instanceof Error ? err.message : err);
        }
      }));
      console.info(`[calltrace] ${validTweet ? `recorded @${handle}/${tweetId}` : "no tweet to record"}; ${calls.length} call(s) for ${result.pool.tokenAddress} in ${store.kind}`);
      return verifyTop(calls, launchedAt, result.pool.priceUsd, validTweet ? tweetId : undefined);
    })();

    const frontRunP: Promise<FrontRunCheck | null> = validTweet
      ? (async () => {
          const token = result.pool.tokenAddress;
          // Wallets are read fresh every time (cheap), so a wallet seeded a minute ago counts now.
          const wallets = await store.kolWallets(handle);
          const key = `fr:${wallets.map((w) => w.wallet).sort().join(",")}:${token}:${tweetId}`;
          return wallets.length === 0
            ? checkFrontRun(cg(), handle, wallets, token, t)
            : frontRunCache.wrap(key, () => checkFrontRun(cg(), handle, wallets, token, t));
        })()
      : Promise.resolve(null);

    const fbKey = `fb:${launchPool}`;
    const fbFailed = firstBuyersFailed.get(fbKey);
    const firstBuyersP: Promise<FirstBuyers | null> = fbFailed || !launchedAt
      ? Promise.resolve(null)
      : firstBuyersCache.wrap(fbKey, () => fetchFirstBuyers(cg(), launchPool, result.pool.tokenAddress, launchedAt));
    // Remember real failures (old pool, plan limits) for 10 minutes; a timeout is not a failure.
    firstBuyersP.catch((err) => { if (!(err instanceof TimeoutError)) firstBuyersFailed.set(fbKey, errMsg(err, "pool trades")); });

    // Exit Liquidity Meter: wallets that bought after this tweet and how they are doing now.
    // The handle's own linked wallets are left out (shown in the front-run box instead).
    let exitKey: string | null = null;
    const exitP: Promise<ExitLiquidity | null> = Number.isFinite(t) && t > 0 && result.pool.priceUsd !== null
      ? (async () => {
          const own = validTweet ? (await store.kolWallets(handle)).map((w) => w.wallet).sort() : [];
          const key = `exit:${result.pool.poolAddress}:${Math.floor(t / 60)}:${own.join(",")}`;
          exitKey = key;
          return exitCache.wrap(key, () => fetchExitLiquidity(cg(), result.pool.poolAddress, result.pool.tokenAddress, Math.floor(t), result.pool.priceUsd!, own, Date.now(), (r) => exitProgress.set(key, r)));
        })()
      : Promise.resolve(null);

    const [sinceR, infoR, timelineR, frontRunR, firstBuyersR, exitR] = await Promise.allSettled([
      withTimeout(sinceP, PART_MS.since, "price history"),
      withTimeout(infoP, PART_MS.info, "token info"),
      withTimeout(timelineP, PART_MS.timeline, "callers"),
      withTimeout(frontRunP, PART_MS.frontRun, "front-run check"),
      withTimeout(firstBuyersP, PART_MS.firstBuyers, "first buyers"),
      withTimeout(exitP, PART_MS.exit, "exit liquidity"),
    ]);

    let since: SinceTweet | null = null;
    let sinceTweetError: string | null = null;
    if (sinceR.status === "fulfilled") {
      since = sinceR.value;
      if (!since && Number.isFinite(t) && t > 0) sinceTweetError = "tweet time is invalid or in the future";
    } else {
      sinceTweetError = errMsg(sinceR.reason, "price history");
      // A pool that opened after the tweet has no price at tweet time: say why in plain words.
      if (launchedAt && Number.isFinite(t) && Date.parse(launchedAt) > t * 1000 + 5 * 60_000) sinceTweetError = "this token launched after the tweet, so the tweet may mean another token with this ticker";
      console.error("[calltrace] since-tweet lookup failed:", sinceTweetError);
    }

    // Token info (logo, holders, mint/freeze authority), best effort.
    let imageUrl: string | null = null;
    let safety: TokenSafety | null = null;
    if (infoR.status === "fulfilled") {
      imageUrl = logoFrom(infoR.value);
      safety = toSafety(infoR.value);
    } else if (!(infoR.reason instanceof TimeoutError)) {
      // Older plans or tokens without info: fall back to the token endpoint for the logo only.
      try {
        imageUrl = await withTimeout(logoCache.wrap(`logo:${result.pool.tokenAddress}`, async () => logoFrom(await cg().token(result.pool.tokenAddress))), 1500, "logo");
      } catch {
        imageUrl = null;
      }
    }
    // CoinGecko coin page when listed, otherwise the pool on GeckoTerminal (CoinGecko's on-chain site).
    const coingeckoUrl = result.coinId
      ? `https://www.coingecko.com/en/coins/${result.coinId}`
      : `https://www.geckoterminal.com/solana/pools/${result.pool.poolAddress}`;

    let timeline: Timeline | null = null;
    let timelineError: string | null = null;
    if (timelineR.status === "fulfilled") timeline = timelineR.value;
    else {
      timelineError = errMsg(timelineR.reason, "callers");
      console.error("[calltrace] timeline failed:", timelineError);
    }

    let frontRun: (FrontRunCheck & { pnlUsd?: number | null }) | null = null;
    let frontRunError: string | null = null;
    if (frontRunR.status === "fulfilled") frontRun = frontRunR.value ? { ...frontRunR.value, pnlUsd: kolPnlUsd(frontRunR.value, result.pool.priceUsd) } : null;
    else {
      frontRunError = errMsg(frontRunR.reason, "wallet trades");
      console.error("[calltrace] front-run check failed:", frontRunError);
    }

    let firstBuyers: FirstBuyers | null = null;
    let firstBuyersError: string | null = fbFailed ?? null;
    if (firstBuyersR.status === "fulfilled" && firstBuyersR.value) {
      const cached = firstBuyersR.value;
      // Copy, then tag the creator and known KOL wallets fresh (wallets can be added at any time).
      firstBuyers = { ...cached, buyers: cached.buyers.map((b) => ({ ...b, isCreator: !!safety?.developerAddress && b.wallet === safety.developerAddress })) };
      try {
        const kols = await withTimeout(store.kolByWallets(firstBuyers.buyers.map((b) => b.wallet)), 1500, "kol lookup");
        for (const b of firstBuyers.buyers) {
          const k = kols.find((x) => x.wallet === b.wallet);
          if (k) { b.kolHandle = k.handle; b.kolSourceUrl = k.sourceUrl; }
        }
      } catch (err) {
        console.error("[calltrace] kol lookup failed:", err instanceof Error ? err.message : err);
      }
    } else if (firstBuyersR.status === "rejected") {
      firstBuyersError = errMsg(firstBuyersR.reason, "pool trades");
      console.error("[calltrace] first buyers failed:", firstBuyersError);
    }

    // How far the token had already run from launch when this tweet went out (on-chain fact,
    // works on any token): price at the tweet vs the price paid in the first buy after launch.
    const launchPriceUsd = firstBuyers?.launchPriceUsd ?? null;
    const fromLaunch = since && launchPriceUsd && launchPriceUsd > 0 && since.priceAtTweet > 0
      ? { launchPriceUsd, priceAtTweet: since.priceAtTweet, changePct: ((since.priceAtTweet - launchPriceUsd) / launchPriceUsd) * 100 }
      : null;

    let exitLiquidity: ExitLiquidity | null = null;
    let exitLiquidityError: string | null = null;
    if (exitR.status === "fulfilled") exitLiquidity = exitR.value;
    else if (exitR.reason instanceof TimeoutError && exitKey && exitProgress.get(exitKey)) {
      // Still widening the window: show the finished first hour now; the next hover has more.
      exitLiquidity = exitProgress.get(exitKey)!;
    } else {
      exitLiquidityError = errMsg(exitR.reason, "pool trades");
      console.error("[calltrace] exit liquidity failed:", exitLiquidityError);
    }

    // Why a call was not recorded, so the card can say so instead of hiding the section.
    const recordSkipped = validTweet ? null : tweetId || handle ? "invalid tweet id or handle" : "no tweet link sent";
    const savedReceipts = validTweet ? await withTimeout(receipts.byTweet(tweetId, result.pool.tokenAddress, 10), 1500, "receipts").catch(() => null) : null;
    return c.json({ ...result, receipts: savedReceipts, ambiguous, sinceTweet: since, sinceTweetError, imageUrl, safety, launchedAt, firstBuyers, firstBuyersError, coingeckoUrl, timeline, timelineError, recordSkipped, frontRun, frontRunError, fromLaunch, exitLiquidity, exitLiquidityError, attribution: ATTRIBUTION });
  });

  // GET /calllog?handle=imsheepsol  The Solana calls this handle made that Calltrace has seen,
  // for the chip on the X profile. Prices from one CoinGecko multi-pool call; front-run checks
  // (only when the handle has a public wallet on file) share the hover card's cache.
  app.get("/calllog", async (c) => {
    const handle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    if (!HANDLE.test(handle)) return c.json({ error: "invalid handle" }, 400);
    const log = await callLogCache.wrap(`log:${handle.toLowerCase()}`, async () => {
      const [rows, wallets] = await Promise.all([store.callsByHandle(handle, 200), store.kolWallets(handle)]);
      const groups = groupCalls(rows).slice(0, 30);
      console.info(`[calltrace] call log @${handle}: ${rows.length} row(s), ${groups.length} token(s), ${wallets.length} wallet(s)`);
      const pools = [...new Set(groups.map((g) => g.first.poolAddress).filter((p): p is string => !!p))];
      // Prices, price fills and front-run checks all run at the same time.
      const pricesP = (async () => {
        const byPool = new Map<string, ReturnType<typeof toPoolSummary>>();
        if (!pools.length) return byPool;
        try {
          const res = await withTimeout(cg().poolsMulti(pools), PART_MS.info, "prices");
          for (const raw of res.data ?? []) { const p = toPoolSummary(raw); byPool.set(p.poolAddress, p); }
        } catch (err) {
          console.warn("[calltrace] call log prices failed:", err instanceof Error ? err.message : err);
        }
        return byPool;
      })();
      const entries: CallLogEntry[] = await Promise.all(groups.map(async ({ first, mentions }) => {
        const t = Math.floor(Date.parse(first.tweetedAt) / 1000);
        const atTweetP = (async () => {
          if (first.priceAtTweet !== null || !first.poolAddress) return first.priceAtTweet;
          try {
            // Own key: this lookup has no current price, so it must not stand in for the card's.
            const m = Math.floor(t / 60);
            const st = sinceCache.get(`since:${first.poolAddress}:${m}`) ?? await withTimeout(sinceCache.wrap(`sincecl:${first.poolAddress}:${m}`, () => sinceTweet(cg(), first.poolAddress!, t, null)), PART_MS.since, "price history");
            if (st) store.setPrice(first.tweetId, first.tokenAddress, st.priceAtTweet).catch(() => {});
            return st?.priceAtTweet ?? null;
          } catch { return null; }
        })();
        const frontRunP: Promise<CallLogEntry["frontRun"]> = (async () => {
          if (!wallets.length) return null;
          const key = `fr:${wallets.map((w) => w.wallet).sort().join(",")}:${first.tokenAddress}:${first.tweetId}`;
          try {
            const status = (await withTimeout(frontRunCache.wrap(key, () => checkFrontRun(cg(), handle, wallets, first.tokenAddress, t)), PART_MS.frontRun, "front-run check")).status;
            if (status !== "sold_into_call" && status !== "bought_before") return status;
            const ok = await withTimeout(confirmAuthor(first), 4000, "author check");
            return ok === true ? status : ok === false ? "unconfirmed" : "pending";
          } catch { return "pending"; }
        })();
        const [byPool, priceAtTweet, frontRun] = await Promise.all([pricesP, atTweetP, frontRunP]);
        const pool = first.poolAddress ? byPool.get(first.poolAddress) : undefined;
        const priceNow = pool?.priceUsd ?? null;
        return {
          tokenAddress: first.tokenAddress,
          poolAddress: first.poolAddress,
          symbol: pool ? (pool.name.split(" / ")[0] ?? null) : null,
          tweetId: first.tweetId,
          tweetedAt: first.tweetedAt,
          priceAtTweet,
          priceNow,
          changePct: priceNow !== null && priceAtTweet ? ((priceNow - priceAtTweet) / priceAtTweet) * 100 : null,
          mentions,
          frontRun,
        };
      }));
      // Majors and wrapped assets mentioned in passing are not memecoin calls.
      return summarize(handle, entries.filter((e) => !isMajor(e.symbol)), wallets.length > 0);
    });
    // A log with unfinished checks is kept only briefly, so the next open has them.
    if (log.calls.some((e) => e.frontRun === "pending")) callLogCache.set(`log:${handle.toLowerCase()}`, log, 15_000);
    const receiptsSaved = await withTimeout(receipts.byHandle(handle, 100), 1500, "receipts").then((r) => r.length).catch(() => 0);
    return c.json({ ...log, receiptsSaved, attribution: ATTRIBUTION });
  });

  // GET /cases  Public, read-only list of real front-run indications across the KOLs that have a
  // public wallet on file, for the landing page (rotating "real case"). Any origin may read it;
  // it holds only public data (handle, tweet id, token, on-chain buys). Cached at the CDN.
  app.get("/cases", async (c) => {
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Cache-Control", "public, max-age=300, s-maxage=1800, stale-while-revalidate=86400");
    const body = await casesCache.wrap("cases", async () => {
      const deadline = Date.now() + CASES_BUDGET_MS;
      const handles = await store.kolHandles(15);
      const found: RealCase[] = [];
      await Promise.all(handles.map(async (handle) => {
        try {
          const [rows, wallets] = await Promise.all([store.callsByHandle(handle, 60), store.kolWallets(handle)]);
          if (!wallets.length) return;
          for (const { first } of groupCalls(rows).slice(0, 6)) {
            const left = deadline - Date.now();
            if (left < 500) return;
            const t = Math.floor(Date.parse(first.tweetedAt) / 1000);
            const key = `fr:${wallets.map((w) => w.wallet).sort().join(",")}:${first.tokenAddress}:${first.tweetId}`;
            const fr = await withTimeout(frontRunCache.wrap(key, () => checkFrontRun(cg(), handle, wallets, first.tokenAddress, t)), Math.min(left, PART_MS.frontRun), "front-run check").catch(() => null);
            if (!fr || (fr.status !== "sold_into_call" && fr.status !== "bought_before") || fr.boughtBeforeUsd <= 0) continue;
            // Public page with real handles: only calls whose author X confirms.
            if ((await withTimeout(confirmAuthor(first), Math.max(500, deadline - Date.now()), "author check").catch(() => null)) !== true) continue;
            found.push({
              handle, tokenAddress: first.tokenAddress, poolAddress: first.poolAddress, symbol: null, tweetId: first.tweetId, tweetedAt: first.tweetedAt,
              priceAtTweet: first.priceAtTweet, changePct: null, kind: "front_run", status: fr.status, boughtBeforeUsd: fr.boughtBeforeUsd, soldAfterUsd: fr.soldAfterUsd,
              evidenceTx: fr.evidence.find((e) => e.side === "buy")?.tx ?? fr.evidence[0]?.tx ?? null, sourceUrl: fr.sourceUrl, peakPct: null, path: [],
            });
          }
        } catch (err) {
          console.warn(`[calltrace] cases @${handle} failed:`, err instanceof Error ? err.message : err);
        }
      }));
      // Prices and symbols from one multi-pool call.
      // Winners: the earliest call per token in the last 30 days, ranked by price since the tweet.
      // Only real, recorded calls whose author X confirms; no handle-specific claims.
      let winPool: CallRecord[] = [];
      try {
        const since = new Date(Date.now() - WIN_LOOKBACK_DAYS * 86_400_000).toISOString();
        const rows = (await withTimeout(store.recentCalls(since, 500), 3000, "recent calls")).filter((r) => r.verified !== false && r.priceAtTweet && r.poolAddress);
        const byToken = new Map<string, CallRecord>();
        for (const r of rows) { const g = byToken.get(r.tokenAddress); if (!g || Date.parse(r.tweetedAt) < Date.parse(g.tweetedAt)) byToken.set(r.tokenAddress, r); }
        const frTokens = new Set(found.map((f) => f.tokenAddress));
        winPool = [...byToken.values()].filter((r) => !frTokens.has(r.tokenAddress)).slice(0, 30);
      } catch (err) {
        console.warn("[calltrace] cases winners failed:", err instanceof Error ? err.message : err);
      }
      const pools = [...new Set([...found.map((f) => f.poolAddress), ...winPool.map((w) => w.poolAddress)].filter((p): p is string => !!p))];
      const winners: RealCase[] = [];
      if (pools.length) {
        try {
          const res = await withTimeout(cg().poolsMulti(pools.slice(0, 30)), PART_MS.info, "prices");
          const byPool = new Map<string, ReturnType<typeof toPoolSummary>>();
          for (const raw of res.data ?? []) { const p = toPoolSummary(raw); byPool.set(p.poolAddress, p); }
          for (const f of found) {
            const p = f.poolAddress ? byPool.get(f.poolAddress) : undefined;
            if (!p) continue;
            f.symbol = p.name.split(" / ")[0] ?? null;
            if (p.priceUsd !== null && f.priceAtTweet) f.changePct = ((p.priceUsd - f.priceAtTweet) / f.priceAtTweet) * 100;
          }
          const ranked = winPool.map((w) => {
            const p = byPool.get(w.poolAddress!);
            const sym = p ? (p.name.split(" / ")[0] ?? null) : null;
            const pct = p?.priceUsd != null && w.priceAtTweet ? ((p.priceUsd - w.priceAtTweet) / w.priceAtTweet) * 100 : null;
            return { w, sym, pct };
          }).filter((x) => x.sym && !isMajor(x.sym) && x.pct !== null && x.pct >= WIN_MIN_PCT).sort((a, b) => b.pct! - a.pct!);
          for (const { w, sym, pct } of ranked) {
            if (winners.length >= 4 || deadline - Date.now() < 1000) break;
            const ok = await withTimeout(confirmAuthor(w), Math.min(3000, deadline - Date.now()), "author check").catch(() => null);
            if (ok !== true) continue;
            winners.push({
              handle: w.handle, tokenAddress: w.tokenAddress, poolAddress: w.poolAddress, symbol: sym, tweetId: w.tweetId, tweetedAt: w.tweetedAt,
              priceAtTweet: w.priceAtTweet, changePct: pct, kind: "win", status: "called_early", boughtBeforeUsd: 0, soldAfterUsd: 0,
              evidenceTx: null, sourceUrl: null, peakPct: null, path: [],
            });
          }
        } catch (err) {
          console.warn("[calltrace] cases prices failed:", err instanceof Error ? err.message : err);
        }
      }
      const frCases = found
        .filter((f) => f.symbol && !isMajor(f.symbol))
        .sort((a, b) => Number(b.status === "sold_into_call") - Number(a.status === "sold_into_call") || b.boughtBeforeUsd - a.boughtBeforeUsd)
        .slice(0, 8);
      // Alternate front-run indications and winners so the page is not only losses.
      const cases: RealCase[] = [];
      for (let k = 0; k < Math.max(frCases.length, winners.length); k++) {
        if (frCases[k]) cases.push(frCases[k]);
        if (winners[k]) cases.push(winners[k]);
      }
      // Real price line per case from CoinGecko OHLCV (tweet price -> closes -> now).
      await Promise.all(cases.map(async (cs) => {
        if (!cs.poolAddress) return;
        const left = deadline - Date.now() + 8000; // charts get a little extra time; cached 30 min
        if (left < 500) return;
        const t = Math.floor(Date.parse(cs.tweetedAt) / 1000);
        try {
          const st = await withTimeout(sinceCache.wrap(`sincecase:${cs.poolAddress}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), cs.poolAddress!, t, null)), Math.min(left, PART_MS.since), "price history");
          if (!st) return;
          const now = cs.priceAtTweet && cs.changePct !== null ? cs.priceAtTweet * (1 + cs.changePct / 100) : null;
          cs.path = now !== null && st.path.length ? [...st.path.slice(0, -1), now] : st.path;
          if (st.peakSinceTweet && st.priceAtTweet > 0) cs.peakPct = ((Math.max(st.peakSinceTweet, now ?? 0) - st.priceAtTweet) / st.priceAtTweet) * 100;
        } catch { /* no chart for this case */ }
      }));
      return { cases, updatedAt: new Date().toISOString() };
    });
    // An empty answer (cold start, slow API) is retried soon instead of held for 30 minutes.
    if (!body.cases.length) { casesCache.set("cases", body, 60_000); c.header("Cache-Control", "public, max-age=60, s-maxage=60"); }
    return c.json({ ...body, note: "Indication only, not proof.", attribution: ATTRIBUTION });
  });

  // GET /pill?q=$WIF&ca=&tweet=&handle=  A light answer for the label on a tweet's pill: price
  // change since the tweet, plus the exit-liquidity share when a hover already computed it.
  // Never records a call and never starts the heavy trades lookups.
  // GET /quote?pool=<addr>&t=<unix> : the light refresh for an open card (Sidebar live mode).
  // One pools/multi call (cached 20s, shared by everyone watching the pool) for price, cap and
  // changes, plus the since-tweet history from its own cache, re-priced at the fresh price.
  // The heavy parts (exit liquidity, first buyers, front-run) are not touched here.
  app.get("/quote", async (c) => {
    const pool = (c.req.query("pool") ?? "").trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool)) return c.json({ error: "expected pool" }, 400);
    const t = Number(c.req.query("t"));
    try {
      const fresh = await quoteCache.wrap(`quote:${pool}`, async () => {
        const res = await withTimeout(cg().poolsMulti([pool]), PART_MS.info, "price");
        const raw = (res.data ?? [])[0];
        return raw ? toPoolSummary(raw) : null;
      });
      if (!fresh) return c.json({ error: "pool not found" }, 404);
      let since: SinceTweet | null = null;
      if (Number.isFinite(t) && t > 0) {
        try {
          const st = await withTimeout(sinceCache.wrap(`since:${pool}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), pool, Math.floor(t), fresh.priceUsd)), PART_MS.since, "price history");
          if (st && fresh.priceUsd !== null && st.priceAtTweet > 0) {
            const peak = Math.max(st.peakSinceTweet ?? 0, fresh.priceUsd);
            const path = st.path.length ? [...st.path.slice(0, -1), fresh.priceUsd] : st.path;
            since = { ...st, path, changePct: ((fresh.priceUsd - st.priceAtTweet) / st.priceAtTweet) * 100, peakSinceTweet: peak, peakAt: peak === fresh.priceUsd && peak !== st.peakSinceTweet ? new Date().toISOString() : st.peakAt };
          } else since = st;
        } catch { /* price still refreshes */ }
      }
      return c.json({ pool: fresh, sinceTweet: since, at: new Date().toISOString(), attribution: ATTRIBUTION });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "quote failed" }, 502);
    }
  });

  app.get("/pill", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const tweetId = (c.req.query("tweet") ?? "").trim();
    if (!SIGHT_QUERY.test(q) || !TWEET_ID.test(tweetId)) return c.json({ error: "expected q and tweet" }, 400);
    const caParam = c.req.query("ca")?.trim();
    const caHint = caParam && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(caParam) ? caParam : undefined;
    const pillHandle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    const { cands: pillCands, flagged: pillFlagged } = parseCands(c.req.query("cands"), c.req.query("flagged"));
    const multi = !caHint && (c.req.query("multi") === "1" || pillCands.length > 1);
    const t = snowflakeToUnix(tweetId)!;
    let body: { changePct: number | null; pool?: string; ambiguous?: boolean };
    try {
      body = await pillCache.wrap(`pill:${q.toLowerCase()}:${caHint ?? (multi ? `multi:${pillCands.join(",")}` : "")}:${tweetId}`, async () => {
      const result = await resolveWithContext(q, caHint, pillHandle, tweetId, resolveCache, multi, pillCands, pillFlagged);
      // Several tokens use this ticker and nothing in the tweet says which: say so on the pill.
      if (result && result.confidence !== "high") return { changePct: null, ambiguous: true };
      if (!result || isMajor(result.pool.name.split(" / ")[0])) return { changePct: null };
      const since = await withTimeout(sinceCache.wrap(`since:${result.pool.poolAddress}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), result.pool.poolAddress, t, result.pool.priceUsd)), PART_MS.since, "price history");
      return { changePct: since?.changePct ?? null, pool: result.pool.poolAddress };
      });
    } catch (err) {
      // A pill label is decoration: any failure just leaves the pill plain.
      if (!(err instanceof TimeoutError)) console.warn("[calltrace] pill failed:", err instanceof Error ? err.message : err);
      return c.json({ changePct: null, atLossPct: null, pending: err instanceof TimeoutError });
    }
    // Exit share only from the cache (a hover computes it), so a feed of pills stays cheap.
    let atLossPct: number | null = null;
    if (body.pool) {
      const prefix = `exit:${body.pool}:${Math.floor(t / 60)}:`;
      const hit = exitCache.find((k) => k.startsWith(prefix)) ?? exitProgress.find((k) => k.startsWith(prefix));
      if (hit && hit.wallets >= 5) atLossPct = hit.atLossPct;
    }
    return c.json({ changePct: body.changePct, atLossPct, ambiguous: body.ambiguous ?? false });
  });

  // POST /sightings {items:[{tweet, handle, qs:["$WIF"|mint], signals:{reply,tags,views,th}}]}
  // Cashtag tweets the extension saw in the feed or on a profile, recorded without a hover.
  // Only confident resolutions are stored, so a sighting never attributes a call to a copycat.
  app.post("/sightings", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || !Array.isArray(body.items)) return c.json({ error: "expected {items: [...]}" }, 400);
    let recorded = 0;
    let skipped = 0;
    for (const item of body.items.slice(0, MAX_SIGHTINGS)) {
      const tweetId = String(item?.tweet ?? "");
      const handle = String(item?.handle ?? "").replace(/^@/, "");
      const qs: string[] = Array.isArray(item?.qs) ? item.qs.filter((q: unknown) => typeof q === "string" && SIGHT_QUERY.test(q)).slice(0, 3) : [];
      if (!TWEET_ID.test(tweetId) || !HANDLE.test(handle) || qs.length === 0) { skipped++; continue; }
      const sg = item.signals ?? {};
      const signals = parseSignals((k) => {
        const v = sg[{ reply: "reply", tags: "tags", views: "views", th: "th" }[k] ?? ""];
        return typeof v === "boolean" ? (v ? "1" : "0") : typeof v === "number" || typeof v === "string" ? String(v) : undefined;
      });
      const t = snowflakeToUnix(tweetId)!;
      // A CA in the same tweet is the hint for its cashtags (same rule as the hover card).
      const tweetCa = qs.filter((q) => !q.startsWith("$"));
      for (const q of qs) {
        const key = `${tweetId}:${q.toLowerCase()}`;
        if (sighted.has(key)) { skipped++; continue; }
        sighted.add(key);
        if (sighted.size > 20_000) sighted.clear();
        try {
          const caHint = q.startsWith("$") && tweetCa.length === 1 ? tweetCa[0] : undefined;
          const res = await resolveWithContext(q, caHint, handle, tweetId, sightResolveCache);
          if (!res || res.confidence !== "high" || isMajor(res.pool.name.split(" / ")[0])) { skipped++; continue; }
          if (launchedAfter(res.launch?.createdAt ?? res.pool.poolCreatedAt, t * 1000)) { skipped++; continue; }
          await store.upsertCall({
            tweetId, handle, tokenAddress: res.pool.tokenAddress, poolAddress: res.pool.poolAddress,
            tweetedAt: new Date(t * 1000).toISOString(), priceAtTweet: null, source: "sighting", ...signals,
          });
          recorded++;
        } catch (err) {
          skipped++;
          console.warn(`[calltrace] sighting ${tweetId} ${q} failed:`, err instanceof Error ? err.message : err);
        }
      }
    }
    if (recorded) console.info(`[calltrace] sightings: ${recorded} recorded, ${skipped} skipped`);
    return c.json({ recorded, skipped });
  });

  // POST /submit {url, token}: "someone called this earlier". The tweet is looked up through
  // X oEmbed: the author comes from X (not from the URL), the text must mention the token, and
  // the time comes from the tweet id. Recorded as source 'user', verified.
  app.post("/submit", async (c) => {
    const body = await c.req.json().catch(() => null);
    const m = typeof body?.url === "string" ? body.url.trim().match(TWEET_URL) : null;
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    if (!m) return c.json({ error: "paste a tweet link like https://x.com/name/status/123..." }, 400);
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(token)) return c.json({ error: "missing token address" }, 400);
    const tweetId = m[2];
    const tweet = await fetchTweet(m[1], tweetId, webFetch);
    if (tweet.status === "not_found") return c.json({ error: "tweet not found (deleted or private)" }, 404);
    if (tweet.status !== "ok" || !tweet.handle || tweet.text === null) return c.json({ error: "could not read the tweet from X right now, try again" }, 502);
    const res = await resolveCache.wrap(`resolve:${token.toLowerCase()}`, () => resolveQuery(cg(), token));
    if (!res) return c.json({ error: "token not found" }, 404);
    const symbol = normSymbol(res.pool.name.split(" / ")[0] ?? "");
    const tags = [...new Set((tweet.text.match(/\$[A-Za-z][A-Za-z0-9_]{0,14}\b/g) ?? []).map((t) => normSymbol(t)))];
    const mentions = tweet.text.includes(res.pool.tokenAddress) || (symbol !== "" && tags.includes(symbol));
    if (!mentions) return c.json({ error: `this tweet does not mention $${symbol} or its contract address` }, 422);
    const t = snowflakeToUnix(tweetId)!;
    let priceAtTweet: number | null = null;
    try {
      const st = await sinceCache.wrap(`since:${res.pool.poolAddress}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), res.pool.poolAddress, t, res.pool.priceUsd));
      priceAtTweet = st?.priceAtTweet ?? null;
    } catch { /* price is filled later on demand */ }
    const existing = await store.callsForToken(res.pool.tokenAddress, 500);
    const alreadyRecorded = existing.some((x) => x.tweetId === tweetId);
    await store.upsertCall({
      tweetId, handle: tweet.handle, tokenAddress: res.pool.tokenAddress, poolAddress: res.pool.poolAddress,
      tweetedAt: new Date(t * 1000).toISOString(), priceAtTweet, source: "user",
      cashtagCount: tags.length, textHash: textHash(tweet.text), verified: true,
    });
    // An earlier sighting of the same tweet keeps its row; mark it verified too.
    await store.setVerified(tweetId, true).catch(() => {});
    authorCache.set(`author:${tweetId}:${tweet.handle.toLowerCase()}`, true);
    console.info(`[calltrace] submitted @${tweet.handle}/${tweetId} for ${res.pool.tokenAddress}`);
    return c.json({ ok: true, handle: tweet.handle, tweetId, tweetedAt: new Date(t * 1000).toISOString(), priceAtTweet, alreadyRecorded });
  });

  // ---- Solana receipts -------------------------------------------------------------------
  // The tweet as X serves it (oEmbed), cached briefly so draft + save do not ask X twice.
  const tweetCache = new TtlCache<Awaited<ReturnType<typeof fetchTweet>>>(60_000);
  const readTweet = async (handle: string, tweetId: string) => {
    const key = `tw:${tweetId}:${handle.toLowerCase()}`;
    const hit = tweetCache.get(key);
    if (hit) return hit;
    const t = await fetchTweet(handle, tweetId, webFetch);
    if (t.status !== "error") tweetCache.set(key, t);
    return t;
  };
  type ReceiptDraft = ReceiptFields & { tweetText: string };
  type ReceiptErr = { error: string; status: 404 | 422 | 503 };
  const tweetErr = (tweet: Awaited<ReturnType<typeof fetchTweet>>, handle: string): ReceiptErr | null => {
    if (tweet.status === "not_found") return { error: "tweet not found (deleted or private)", status: 404 };
    if (tweet.status !== "ok" || !tweet.handle || tweet.text === null) return { error: "could not read the tweet from X right now, try again", status: 503 };
    if (tweet.handle.toLowerCase() !== handle.toLowerCase()) return { error: `X says this tweet is by @${tweet.handle}, not @${handle}`, status: 422 };
    return null;
  };
  // What a receipt records: the tweet's real author (X oEmbed), the token it mentions, the market
  // cap at the tweet (current cap or FDV scaled by price at tweet / price now) and a hash of the
  // tweet text, so the text kept with the receipt can be checked against the chain.
  const receiptFields = async (handle: string, tweetId: string, ca: string): Promise<ReceiptDraft | ReceiptErr> => {
    const tweet = await readTweet(handle, tweetId);
    const bad = tweetErr(tweet, handle);
    if (bad) return bad;
    const text = tweet.text!;
    const res = await resolveCache.wrap(`resolve:${ca.toLowerCase()}`, () => resolveQuery(cg(), ca));
    if (!res || res.pool.tokenAddress !== ca) return { error: "token not found on CoinGecko", status: 404 };
    const symbol = cleanSymbol(res.pool.name.split(" / ")[0] ?? "") || "?";
    const tags = [...new Set((text.match(/\$[A-Za-z][A-Za-z0-9_]{0,14}\b/g) ?? []).map((x) => normSymbol(x)))];
    if (!text.includes(ca) && !tags.includes(normSymbol(symbol))) return { error: `this tweet does not mention $${symbol} or its contract address`, status: 422 };
    const t = snowflakeToUnix(tweetId)!;
    let mcUsd: number | null = null;
    try {
      const st = await withTimeout(sinceCache.wrap(`since:${res.pool.poolAddress}:${Math.floor(t / 60)}`, () => sinceTweet(cg(), res.pool.poolAddress, t, res.pool.priceUsd)), PART_MS.since, "price history");
      const cap = res.pool.marketCapUsd ?? res.pool.fdvUsd ?? null;
      if (st && cap && res.pool.priceUsd) mcUsd = Math.round((cap * st.priceAtTweet) / res.pool.priceUsd);
    } catch { /* receipt without a market cap */ }
    return { handle: tweet.handle!, symbol, tokenAddress: ca, mcUsd, tweetId, tweetedAt: new Date(t * 1000).toISOString(), textSha256: textHash(text), tweetText: text };
  };
  // Tokens a tweet names, for a pasted tweet link: its contract addresses first, else its cashtags.
  const tokensInTweet = async (handle: string, tweetId: string, text: string): Promise<{ ca: string; symbol: string }[]> => {
    const out = new Map<string, string>();
    const cas = [...new Set(text.match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g) ?? [])].slice(0, 4);
    for (const ca of cas) {
      const res = await resolveCache.wrap(`resolve:${ca.toLowerCase()}`, () => resolveQuery(cg(), ca)).catch(() => null);
      if (res && res.pool.tokenAddress === ca) out.set(ca, cleanSymbol(res.pool.name.split(" / ")[0] ?? ""));
    }
    if (out.size === 0) {
      const tags = [...new Set(text.match(/\$[A-Za-z][A-Za-z0-9_]{0,14}\b/g) ?? [])].filter((x) => !isMajor(x)).slice(0, 3);
      for (const tag of tags) {
        const res = await resolveWithContext(tag, undefined, handle, tweetId).catch(() => null);
        if (res && res.confidence === "high" && !isMajor(res.pool.name.split(" / ")[0])) out.set(res.pool.tokenAddress, cleanSymbol(res.pool.name.split(" / ")[0] ?? ""));
      }
    }
    return [...out].map(([ca, symbol]) => ({ ca, symbol }));
  };

  // GET /receipt/draft?tweet=&handle=&ca=  or  ?url=<tweet link>[&ca=]  The memo text the save page
  // asks the wallet to sign, plus a recent blockhash. The author is checked through X oEmbed first.
  // A pasted link whose tweet names several tokens returns choices instead.
  app.get("/receipt/draft", async (c) => {
    let tweetId = (c.req.query("tweet") ?? "").trim();
    let handle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    let ca = (c.req.query("ca") ?? "").trim();
    const url = (c.req.query("url") ?? "").trim();
    const img = (c.req.query("img") ?? "").trim().toLowerCase();
    if (img && !/^[0-9a-f]{64}$/.test(img)) return c.json({ error: "img must be a sha256 hex" }, 400);
    if (url) {
      const m = url.match(TWEET_URL);
      if (!m) return c.json({ error: "paste a tweet link like https://x.com/name/status/123..." }, 400);
      handle = m[1]; tweetId = m[2];
    }
    if (!TWEET_ID.test(tweetId) || !HANDLE.test(handle) || (ca && !isAddress(ca))) return c.json({ error: "expected a tweet link (or tweet, handle and ca)" }, 400);
    if (!ca) {
      const tweet = await readTweet(handle, tweetId);
      const bad = tweetErr(tweet, handle);
      if (bad && !(bad.status === 422 && tweet.handle)) return c.json({ error: bad.error }, bad.status);
      if (tweet.handle) handle = tweet.handle; // a pasted link may carry any handle; X has the real one
      const found = await tokensInTweet(handle, tweetId, tweet.text ?? "");
      if (!found.length) return c.json({ error: "no Solana token found in this tweet (no contract address or known $ticker)" }, 422);
      if (found.length > 1) return c.json({ choices: found, tweet: tweetId, handle });
      ca = found[0].ca;
    }
    const f = await receiptFields(handle, tweetId, ca);
    if ("error" in f) return c.json({ error: f.error }, f.status);
    let bh: { blockhash: string; lastValidBlockHeight: number };
    try { bh = await latestBlockhash(solanaFetch); } catch (err) {
      console.error("[calltrace] blockhash failed:", err instanceof Error ? err.message : err);
      return c.json({ error: "Solana RPC is not answering, try again" }, 502);
    }
    const [existing, caller] = await Promise.all([receipts.byTweet(tweetId, ca, 20).catch(() => []), callerWallet(f.handle)]);
    const { tweetText, ...rest } = f;
    const fields = { ...rest, imageSha256: img || null };
    const savers = existing.map((r) => ({ saver: r.saver, sig: r.sig, savedAt: r.savedAt }));
    return c.json({ memo: buildMemo(fields), fields, tweetText, callerWallet: caller, savers, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight, memoProgram: MEMO_V1, cluster: "mainnet-beta", saved: existing.length, attribution: ATTRIBUTION });
  });

  // Signed receipt transactions we relayed, kept a few minutes so they can be re-sent until they
  // land or their blockhash expires (public RPC nodes drop transactions under load).
  const rawTxCache = new TtlCache<string>(5 * 60_000);

  // The caller's wallet, only when it is on file with a public source (never guessed).
  const callerWallet = async (handle: string): Promise<{ wallet: string; sourceUrl: string } | null> => {
    const ws = await store.kolWallets(handle).catch(() => []);
    const w = ws.find((x) => x.sourceUrl && /^https:\/\//.test(x.sourceUrl));
    return w ? { wallet: w.wallet, sourceUrl: w.sourceUrl! } : null;
  };
  const withCallerWallets = async (list: Receipt[]) => {
    const handles = [...new Set(list.map((r) => r.handle.toLowerCase()))].slice(0, 40);
    const map = new Map(await Promise.all(handles.map(async (h) => [h, await callerWallet(h)] as const)));
    return list.map((r) => ({ ...r, callerWallet: map.get(r.handle.toLowerCase()) ?? null }));
  };

  // POST /receipt/send {tx: base64}  Relays a wallet-signed receipt transaction (memo only).
  app.post("/receipt/send", async (c) => {
    const body = await c.req.json().catch(() => null);
    const b64 = typeof body?.tx === "string" ? body.tx.trim() : "";
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length > 2000) return c.json({ error: "expected a base64 transaction" }, 400);
    const info = inspectReceiptTx(Uint8Array.from(Buffer.from(b64, "base64")));
    if ("error" in info) { console.warn("[calltrace] relay refused:", info.error); return c.json({ error: info.error }, 422); }
    console.info(`[calltrace] relaying ${info.sig.slice(0, 8)} programs=${info.programs.join(",")}`);
    if (!parseMemo(info.memo)) return c.json({ error: "the memo is not a valid Calltrace receipt" }, 422);
    try {
      await sendRaw(b64, true, solanaFetch);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[calltrace] receipt send failed:", msg);
      const insufficient = /insufficient|0x1\b|AccountNotFound|no record of a prior credit/i.test(msg);
      return c.json({ error: insufficient ? "the wallet has no SOL for the network fee" : `Solana rejected the transaction: ${msg.replace(/^solana rpc sendTransaction: /, "").slice(0, 160)}` }, 422);
    }
    rawTxCache.set(`raw:${info.sig}`, b64);
    return c.json({ ok: true, sig: info.sig });
  });

  // POST /receipts {sig}  Indexes a receipt after reading the confirmed transaction from Solana:
  // the memo must parse, the tweet's author must match, and the market cap must agree with
  // CoinGecko data, so a hand-made memo cannot put a fake entry in the gallery. The tweet text is
  // kept only when its hash matches the one in the memo.
  app.post("/receipts", async (c) => {
    const body = await c.req.json().catch(() => null);
    const sig = typeof body?.sig === "string" ? body.sig.trim() : "";
    if (!isSignature(sig)) return c.json({ error: "expected a transaction signature" }, 400);
    const known = await receipts.get(sig).catch(() => null);
    if (known) return c.json({ ok: true, receipt: known, already: true });
    let tx: Awaited<ReturnType<typeof readMemoTx>>;
    try { tx = await readMemoTx(sig, solanaFetch); } catch (err) {
      console.error("[calltrace] receipt tx read failed:", err instanceof Error ? err.message : err);
      return c.json({ error: "Solana RPC is not answering, try again", retry: true }, 502);
    }
    if (tx === null) {
      // Not confirmed: expired (blockhash too old, the network dropped it), or still in flight.
      const lvbh = Number(body?.lastValidBlockHeight);
      if (Number.isFinite(lvbh) && lvbh > 0) {
        const height = await blockHeight(solanaFetch).catch(() => null);
        if (height !== null && height > lvbh) return c.json({ error: "the network dropped this transaction before confirming it, so nothing was charged", expired: true }, 410);
      }
      const raw = rawTxCache.get(`raw:${sig}`);
      if (raw) await sendRaw(raw, false, solanaFetch).catch(() => {});
      return c.json({ error: "transaction not confirmed yet", retry: true }, 409);
    }
    if ("error" in tx) return c.json({ error: tx.error }, 422);
    const fields = parseMemo(tx.memo);
    if (!fields) return c.json({ error: "the memo is not a valid Calltrace receipt" }, 422);
    const expected = await receiptFields(fields.handle, fields.tweetId, fields.tokenAddress);
    if ("error" in expected) return c.json({ error: expected.error, retry: expected.status === 503 }, expected.status);
    if (expected.symbol.toLowerCase() !== fields.symbol.toLowerCase()) return c.json({ error: "the ticker in the memo does not match the token" }, 422);
    if (expected.mcUsd && fields.mcUsd && (fields.mcUsd / expected.mcUsd > 1.5 || fields.mcUsd / expected.mcUsd < 0.67)) return c.json({ error: "the market cap in the memo does not match CoinGecko data" }, 422);
    const tweetText = fields.textSha256 && fields.textSha256 === expected.textSha256 ? expected.tweetText : null;
    const receipt: Receipt = { ...fields, handle: expected.handle, sig, saver: tx.saver, savedAt: tx.savedAt, memo: tx.memo, tweetText };
    await receipts.add(receipt);
    console.info(`[calltrace] receipt ${sig.slice(0, 8)} @${receipt.handle} $${receipt.symbol} by ${tx.saver.slice(0, 4)}`);
    return c.json({ ok: true, receipt });
  });

  // GET /receipts?tweet=&ca=  |  ?handle=  |  (none) latest for the gallery.  GET /receipts/<sig>
  app.get("/receipts", async (c) => {
    const tweetId = (c.req.query("tweet") ?? "").trim();
    const ca = (c.req.query("ca") ?? "").trim();
    const handle = (c.req.query("handle") ?? "").trim().replace(/^@/, "");
    c.header("Cache-Control", "public, max-age=15, s-maxage=30");
    let list: Receipt[];
    if (tweetId || ca) {
      if (!TWEET_ID.test(tweetId) || !isAddress(ca)) return c.json({ error: "expected tweet and ca" }, 400);
      list = await receipts.byTweet(tweetId, ca, 50);
    } else if (handle) {
      if (!HANDLE.test(handle)) return c.json({ error: "invalid handle" }, 400);
      list = await receipts.byHandle(handle, 100);
    } else list = await receipts.recent(Math.min(120, Math.max(1, Number(c.req.query("limit") ?? 60) || 60)));
    return c.json({ receipts: await withCallerWallets(list), attribution: ATTRIBUTION });
  });
  app.get("/receipts/:sig", async (c) => {
    const sig = c.req.param("sig");
    if (!isSignature(sig)) return c.json({ error: "invalid signature" }, 400);
    const r = await receipts.get(sig);
    if (!r) return c.json({ error: "receipt not found" }, 404);
    c.header("Cache-Control", "public, max-age=60, s-maxage=600");
    const [withWallet] = await withCallerWallets([r]);
    const others = await receipts.byTweet(r.tweetId, r.tokenAddress, 20).catch(() => []);
    return c.json({ receipt: withWallet, savers: others.map((x) => ({ saver: x.saver, sig: x.sig, savedAt: x.savedAt })), attribution: ATTRIBUTION });
  });

  // POST /receipts/<sig>/attachment  (raw PNG or JPEG body, up to 1.5 MB)  The saver's optional
  // screenshot. Accepted only when its sha256 equals the img= hash in the receipt's on-chain memo,
  // so nobody can attach or swap an image later. It is shown as "attached by the saver": Calltrace
  // cannot verify what the picture shows.
  app.post("/receipts/:sig/attachment", async (c) => {
    const sig = c.req.param("sig");
    if (!isSignature(sig)) return c.json({ error: "invalid signature" }, 400);
    const r = await receipts.get(sig);
    if (!r) return c.json({ error: "receipt not found" }, 404);
    const want = parseMemo(r.memo)?.imageSha256;
    if (!want) return c.json({ error: "this receipt has no screenshot hash in its memo" }, 422);
    if (r.imageType) return c.json({ ok: true, already: true });
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length < 100 || bytes.length > 1_500_000) return c.json({ error: "the image must be under 1.5 MB" }, 413);
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!png && !jpg) return c.json({ error: "only PNG or JPG images" }, 415);
    if (createHash("sha256").update(bytes).digest("hex") !== want) return c.json({ error: "this image is not the one whose hash is on Solana" }, 422);
    await receipts.putImage(sig, bytes, png ? "png" : "jpg");
    receiptImgCache.delete(`png:${sig}`);
    return c.json({ ok: true });
  });
  app.get("/receipts/:sig/attachment", async (c) => {
    const sig = c.req.param("sig");
    if (!isSignature(sig)) return c.json({ error: "invalid signature" }, 400);
    const img = await receipts.getImage(sig);
    if (!img) return c.json({ error: "no attachment" }, 404);
    return new Response(Buffer.from(img.bytes), { headers: { "content-type": img.type === "png" ? "image/png" : "image/jpeg", "cache-control": "public, max-age=86400, s-maxage=604800, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
  });

  // GET /receipts/<sig>/image.png  The receipt as a 1200x630 PNG: the Download button, the X share
  // card (og:image) and the gallery all use these same bytes.
  const receiptImgCache = new TtlCache<Buffer>(60 * 60_000);
  app.get("/receipts/:sig/image.png", async (c) => {
    const sig = c.req.param("sig");
    if (!isSignature(sig)) return c.json({ error: "invalid signature" }, 400);
    const png = await receiptImgCache.wrap(`png:${sig}`, async () => {
      const r = await receipts.get(sig);
      return r ? receiptPng(r) : (null as unknown as Buffer);
    });
    if (!png) { receiptImgCache.delete(`png:${sig}`); return c.json({ error: "receipt not found" }, 404); }
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "public, max-age=3600, s-maxage=86400", "access-control-allow-origin": "*" } });
  });

  // GET /r/<sig>  The receipt page with per-receipt share tags, so X shows the receipt image.
  // The landing site rewrites /r/<sig> here; the page itself is the landing's r.html.
  const pageCache = new TtlCache<string>(10 * 60_000);
  app.get("/r/:sig", async (c) => {
    const sig = c.req.param("sig");
    const base = await pageCache.wrap("r.html", async () => {
      const res = await webFetch(`https://${SITE}/r.html`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`r.html ${res.status}`);
      return res.text();
    }).catch(() => null);
    if (!base) return c.redirect(`https://${SITE}/r.html?sig=${encodeURIComponent(sig)}`);
    const r = isSignature(sig) ? await receipts.get(sig).catch(() => null) : null;
    const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
    const api = `https://${new URL(c.req.url).host}`; // crawlers need an absolute https image URL
    const title = r ? `@${r.handle} called $${r.symbol} · Calltrace receipt on Solana` : "Calltrace receipt";
    const desc = r ? `Saved on Solana: @${r.handle} called $${r.symbol}${r.mcUsd ? ` at about ${Math.round(r.mcUsd).toLocaleString("en-US")} USD market cap` : ""}. Verify the memo on Solscan.` : "A memecoin call saved on Solana with Calltrace.";
    const meta = [
      `<meta property="og:type" content="article" />`,
      `<meta property="og:title" content="${esc(title)}" />`,
      `<meta property="og:description" content="${esc(desc)}" />`,
      `<meta property="og:url" content="https://${SITE}/r/${esc(sig)}" />`,
      r ? `<meta property="og:image" content="${api}/receipts/${esc(sig)}/image.png" />` : "",
      `<meta name="twitter:card" content="${r ? "summary_large_image" : "summary"}" />`,
      `<meta name="twitter:title" content="${esc(title)}" />`,
      r ? `<meta name="twitter:image" content="${api}/receipts/${esc(sig)}/image.png" />` : "",
    ].filter(Boolean).join("\n  ");
    const html = base.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>\n  ${meta}`);
    return c.html(html, 200, { "cache-control": "public, max-age=60, s-maxage=600" });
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
