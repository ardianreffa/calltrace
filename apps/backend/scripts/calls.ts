// Call cleanup, run locally with the keys in apps/backend/.env (never commit or paste them).
//
//   npm run calls:audit                          dry run: list calls whose token does not match the tweet
//   npm run calls:audit -- --handle imsheepsol   only one handle
//   npm run calls:audit -- --fix                 remove the calls marked WRONG
//
// Reads each tweet through X oEmbed (public, no API key). A call is WRONG when the tweet has a
// contract address and the call's token is not it, or when the tweet's cashtags resolve (today,
// with the tweet's CA as hint) to other tokens. Anything unclear is kept.

import { CoinGecko } from "../src/coingecko.js";
import { fetchTweet } from "../src/oembed.js";
import { resolveQuery } from "../src/resolve.js";
import { judgeCall, tweetAddresses, tweetCashtags } from "../src/callaudit.js";
import { launchedAfter } from "../src/context.js";
import { snowflakeToUnix } from "../src/timeline.js";
import { authorHint } from "../src/authorhint.js";
import { TtlCache } from "../src/cache.js";
import { storeFromEnv } from "../src/store.js";

const url = process.env.SUPABASE_URL?.trim().replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in apps/backend/.env");
  process.exit(1);
}
const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  if (!res.ok) throw new Error(`supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const args = process.argv.slice(2);
const fix = args.includes("--fix");
const hi = args.indexOf("--handle");
const handle = hi >= 0 ? args[hi + 1]?.replace(/^@/, "") : undefined;
if (handle !== undefined && !/^\w{1,15}$/.test(handle)) {
  console.error("bad --handle");
  process.exit(1);
}

const q = new URLSearchParams({ select: "tweet_id,handle,token_address", order: "tweeted_at.desc", limit: "1000" });
if (handle) q.set("handle", `ilike.${handle}`);
const rows = (await rest(`calls?${q}`)) as { tweet_id: string; handle: string; token_address: string }[];
const byTweet = new Map<string, typeof rows>();
for (const r of rows) byTweet.set(r.tweet_id, [...(byTweet.get(r.tweet_id) ?? []), r]);
console.log(`${rows.length} call(s) in ${byTweet.size} tweet(s)${handle ? ` by @${handle}` : ""}. ${fix ? "FIX mode: WRONG calls will be removed." : "Dry run (add --fix to remove)."}`);

const cg = new CoinGecko();
const store = storeFromEnv();
const symbolCache = new TtlCache<string | null>(3600_000);
const resolveCache = new Map<string, string | null>();
const launchCache = new Map<string, string | null>();
// Token launched after the tweet (needs no tweet text): the call was a mis-resolution.
async function isLate(token: string, tweetId: string): Promise<boolean> {
  if (!launchCache.has(token)) {
    try {
      const r = await resolveQuery(cg, token);
      launchCache.set(token, r?.launch?.createdAt ?? r?.pool.poolCreatedAt ?? null);
    } catch {
      launchCache.set(token, null);
    }
  }
  return launchedAfter(launchCache.get(token), (snowflakeToUnix(tweetId) ?? NaN) * 1000);
}
let wrong = 0;
let kept = 0;
let unknown = 0;
for (const [tweetId, calls] of byTweet) {
  const t = await fetchTweet(calls[0].handle, tweetId);
  if (t.status !== "ok" || t.text === null) {
    for (const c of calls) {
      if (await isLate(c.token_address, tweetId)) {
        console.log(`WRONG  @${c.handle}/${tweetId} ${c.token_address} (token launched after the tweet)`);
        wrong++;
        if (fix) await rest(`calls?tweet_id=eq.${tweetId}&token_address=eq.${c.token_address}`, { method: "DELETE" });
      } else {
        console.log(`?      @${c.handle}/${tweetId}: tweet not readable (${t.status}), kept`);
        unknown++;
      }
    }
    continue;
  }
  const cas = tweetAddresses(t.text);
  const resolved: (string | null)[] = [];
  for (const tag of tweetCashtags(t.text)) {
    // Same rules as the live resolver: the tweet's CA, else the token this author called before.
    const hint = cas.length === 1 ? cas[0] : await authorHint(cg, store, symbolCache, calls[0].handle, tag, tweetId).catch(() => undefined);
    const k = `${tag}:${hint ?? ""}`;
    if (!resolveCache.has(k)) {
      try {
        const r = await resolveQuery(cg, tag, Date.now(), hint);
        resolveCache.set(k, r && r.confidence === "high" ? r.pool.tokenAddress : null);
      } catch {
        resolveCache.set(k, null);
      }
    }
    resolved.push(resolveCache.get(k)!);
  }
  for (const c of calls) {
    const j = judgeCall(c.token_address, t.text, resolved, await isLate(c.token_address, tweetId));
    const mark = j.verdict === "wrong" ? "WRONG " : j.verdict === "keep" ? "ok    " : "?     ";
    console.log(`${mark} @${c.handle}/${tweetId} ${c.token_address} (${j.reason})`);
    if (j.verdict === "wrong") {
      wrong++;
      if (fix) await rest(`calls?tweet_id=eq.${tweetId}&token_address=eq.${c.token_address}`, { method: "DELETE" });
    } else if (j.verdict === "keep") kept++;
    else unknown++;
  }
  await new Promise((r) => setTimeout(r, 300)); // be gentle with oEmbed
}
console.log(`\n${kept} ok, ${wrong} wrong${fix ? " (removed)" : ""}, ${unknown} unclear (kept).`);
