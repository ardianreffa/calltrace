import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store.js";
import { fetchTweet, htmlToText, normaliseText, verifyAuthor } from "../src/oembed.js";
import { fakeClient, fixture } from "./helpers.js";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const DAY = 1764892800;
const routes = () => ({
  "/onchain/search/pools": fixture("search_pools_wif"),
  [`/onchain/networks/solana/tokens/${WIF}/pools`]: fixture("token_pools_wif"),
  [`/onchain/networks/solana/tokens/${WIF}`]: { data: { attributes: { image_url: null } } },
  "/onchain/networks/solana/tokens/": fixture("token_pools_wif"),
  "/onchain/networks/solana/pools/": { data: { attributes: { ohlcv_list: [[DAY + 86400, 3, 3.5, 2.9, 3.1, 1], [DAY, 2.5, 3, 2, 2.8, 1]] } } },
  "/search": fixture("search_coins_wif"),
  "/coins/wif-copycat-eth": { id: "wif-copycat-eth", platforms: { ethereum: "0xabc" } },
  "/coins/dogwifcoin": fixture("coin_dogwifcoin"),
});

// Fake X oEmbed: tweet id -> [real author, html text] or 404.
function fakeX(tweets: Record<string, [string, string] | 404>) {
  const seen: string[] = [];
  const f = (async (url: string) => {
    seen.push(url);
    const target = decodeURIComponent(new URL(url).searchParams.get("url") ?? "");
    const id = target.match(/status\/(\d+)/)?.[1] ?? "";
    const t = tweets[id];
    if (!t || t === 404) return new Response("{}", { status: 404 });
    return Response.json({
      author_url: `https://twitter.com/${t[0]}`,
      html: `<blockquote class="twitter-tweet"><p lang="en" dir="ltr">${t[1]}</p>&mdash; Name (@${t[0]}) <a href="https://twitter.com/${t[0]}/status/${id}">Dec 5, 2025</a></blockquote>`,
    });
  }) as unknown as typeof fetch;
  return { f, seen };
}

describe("oEmbed helpers", () => {
  it("reads the real author and the text", async () => {
    const { f } = fakeX({ "1996999999999999999": ["Early_Anon", 'aping <a href="https://twitter.com/search?q=%24WIF">$WIF</a> &amp; chill'] });
    expect(await fetchTweet("someone", "1996999999999999999", f)).toEqual({ status: "ok", handle: "Early_Anon", text: "aping $WIF & chill" });
    expect(await verifyAuthor("early_anon", "1996999999999999999", f)).toBe(true);
    expect(await verifyAuthor("impostor", "1996999999999999999", f)).toBe(false);
    expect(await verifyAuthor("x", "1996999999999999998", f)).toBe(false); // deleted
  });

  it("treats network trouble as unknown, not as a failed check", async () => {
    const broken = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await verifyAuthor("a", "1996999999999999999", broken)).toBeNull();
  });

  it("normalises text like the extension", () => {
    expect(normaliseText("GM  $WIF\nhttps://t.co/abc pic.twitter.com/xyz")).toBe("gm $wif");
    expect(htmlToText("a<br>b &#39;c&#39; &#x1F436;")).toBe("a\nb 'c' 🐶");
  });
});

describe("author check on the timeline", () => {
  it("drops a call whose tweet was written by someone else and keeps confirmed ones", async () => {
    const { client } = fakeClient(routes());
    const store = new MemoryStore();
    const { f } = fakeX({ "1996999999999999990": ["real_author", "$WIF"], "1996999999999999999": ["early_anon", "$WIF"] });
    const app = createApp(() => client, store, f);
    await app.request("/resolve?q=$WIF&tweet=1996999999999999990&handle=impostor");
    await app.request("/resolve?q=$WIF&tweet=1996999999999999999&handle=early_anon");
    const tl = (await (await app.request("/resolve?q=$WIF")).json()).timeline;
    expect(tl.credible.map((e: any) => [e.handle, e.verified])).toEqual([["early_anon", true]]);
    expect(tl.first.find((e: any) => e.handle === "impostor").flags).toContain("author not confirmed");
  });
});

describe("POST /submit", () => {
  const post = (app: ReturnType<typeof createApp>, body: unknown) =>
    app.request("/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("records an earlier call under the real author, with price and verified", async () => {
    const { client } = fakeClient(routes());
    const store = new MemoryStore();
    const { f } = fakeX({ "1996999999999999999": ["Real_Caller", "loading up on <a>$wif</a> here"] });
    const app = createApp(() => client, store, f);
    const res = await post(app, { url: "https://x.com/whoever/status/1996999999999999999?s=20", token: WIF });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, handle: "Real_Caller", priceAtTweet: 2.5, alreadyRecorded: false });
    expect((await store.callsForToken(WIF, 5))[0]).toMatchObject({ handle: "Real_Caller", source: "user", verified: true, cashtagCount: 1 });
    const again = await post(app, { url: "https://x.com/Real_Caller/status/1996999999999999999", token: WIF });
    expect(await again.json()).toMatchObject({ ok: true, alreadyRecorded: true });
  });

  it("rejects bad links, deleted tweets and tweets about another token", async () => {
    const { client } = fakeClient(routes());
    const { f } = fakeX({ "1996999999999999999": ["a", "buy $BONK"] });
    const app = createApp(() => client, new MemoryStore(), f);
    expect((await post(app, { url: "https://example.com/x", token: WIF })).status).toBe(400);
    expect((await post(app, { url: "https://x.com/a/status/1996999999999999998", token: WIF })).status).toBe(404);
    const wrong = await post(app, { url: "https://x.com/a/status/1996999999999999999", token: WIF });
    expect(wrong.status).toBe(422);
    expect((await wrong.json()).error).toContain("$WIF");
  });
});
