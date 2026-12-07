import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { MEMO_V1, MemoryReceipts, base58Decode, buildMemo, parseMemo } from "../src/receipts.js";
import { MemoryStore } from "../src/store.js";
import { snowflakeToUnix } from "../src/timeline.js";
import { fakeClient, fixture } from "./helpers.js";
import { textHash } from "../src/oembed.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const TWEET = "2127618547975426400";
const AT = new Date(snowflakeToUnix(TWEET)! * 1000).toISOString();
const SAVER = "387FRwow6MKDhSwuMULhKjqeXuxoBY4BbbaSntdk9LaH";
const SIG = "5".repeat(88);
const fields = { handle: "kol", symbol: "WIF", tokenAddress: WIF, mcUsd: null, tweetId: TWEET, tweetedAt: AT, textSha256: null as string | null };
const TEXT = "aping $WIF here";

describe("memo", () => {
  it("round-trips the receipt fields", () => {
    const memo = buildMemo({ ...fields, mcUsd: 280_123.4 });
    expect(memo).toBe(`ct:v1|@kol|$WIF|${WIF}|mc=280123|tweet=${TWEET}|${AT}`);
    expect(parseMemo(memo)).toEqual({ ...fields, mcUsd: 280123 });
    const withText = buildMemo({ ...fields, textSha256: textHash(TEXT) });
    expect(withText.endsWith(`|txt=${textHash(TEXT)}`)).toBe(true);
    expect(parseMemo(withText)?.textSha256).toBe(textHash(TEXT));
  });
  it("rejects a backdated time or a bad address", () => {
    expect(parseMemo(buildMemo(fields).replace(AT, "2020-01-01T00:00:00.000Z"))).toBeNull();
    expect(parseMemo(buildMemo({ ...fields, tokenAddress: "nope" }))).toBeNull();
  });
  it("decodes base58 with leading zeros", () => {
    const bytes = Uint8Array.from([0, 0, 1, 2, 255]);
    expect([...base58Decode(b58(bytes))]).toEqual([...bytes]);
  });
});

function setup(memo: string, opts: { author?: string; confirmed?: boolean; text?: string } = {}) {
  const { client } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("token_pools_wif") });
  const web = (async () => new Response(JSON.stringify({ author_url: `https://twitter.com/${opts.author ?? "Kol"}`, html: `<p>${opts.text ?? TEXT}</p>` }), { status: 200 })) as unknown as typeof fetch;
  const solana = (async (_url: unknown, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    if (method === "getLatestBlockhash") return new Response(JSON.stringify({ result: { value: { blockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi" } } }));
    if (opts.confirmed === false) return new Response(JSON.stringify({ result: null }));
    return new Response(JSON.stringify({ result: {
      blockTime: 1_765_000_000, meta: { err: null },
      transaction: { message: { header: { numRequiredSignatures: 1 }, accountKeys: [SAVER, MEMO_V1], instructions: [{ programIdIndex: 1, accounts: [], data: b58(new TextEncoder().encode(memo)) }] } },
    } }));
  }) as unknown as typeof fetch;
  const receipts = new MemoryReceipts();
  return { app: createApp(() => client, new MemoryStore(), web, receipts, solana), receipts };
}

describe("receipt routes", () => {
  it("drafts a memo after the author check", async () => {
    const { app } = setup("");
    const res = await app.request(`/receipt/draft?tweet=${TWEET}&handle=kol&ca=${WIF}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.memo).toBe(buildMemo({ ...fields, handle: "Kol", textSha256: textHash(TEXT) }));
    expect(body.tweetText).toBe(TEXT);
    expect(body.blockhash).toMatch(/^GHt/);
  });

  it("refuses a draft when X says someone else wrote the tweet", async () => {
    const { app } = setup("", { author: "someoneelse" });
    expect((await app.request(`/receipt/draft?tweet=${TWEET}&handle=kol&ca=${WIF}`)).status).toBe(422);
  });

  it("indexes a confirmed memo transaction and lists it", async () => {
    const { app } = setup(buildMemo(fields));
    const res = await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG }) });
    expect(res.status).toBe(200);
    const { receipt } = await res.json();
    expect(receipt).toMatchObject({ sig: SIG, saver: SAVER, handle: "Kol", symbol: "WIF" });
    const list = await (await app.request(`/receipts?tweet=${TWEET}&ca=${WIF}`)).json();
    expect(list.receipts).toHaveLength(1);
    expect((await (await app.request("/receipts")).json()).receipts).toHaveLength(1);
    expect((await app.request(`/receipts/${SIG}`)).status).toBe(200);
  });

  it("drafts from a pasted tweet link, finding the token in the tweet", async () => {
    const { app } = setup("", { text: `new gem ${WIF} go` });
    const body = await (await app.request(`/receipt/draft?url=${encodeURIComponent(`https://x.com/whoever/status/${TWEET}`)}`)).json();
    expect(body.fields).toMatchObject({ handle: "Kol", tokenAddress: WIF });
  });

  it("keeps the tweet text only when its hash matches the memo", async () => {
    const { app } = setup(buildMemo({ ...fields, textSha256: textHash(TEXT) }));
    const { receipt } = await (await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG }) })).json();
    expect(receipt.tweetText).toBe(TEXT);
    const other = setup(buildMemo({ ...fields, textSha256: "a".repeat(64) }));
    const r2 = await (await other.app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG }) })).json();
    expect(r2.receipt.tweetText).toBeNull();
  });

  it("asks to retry while the transaction is not confirmed", async () => {
    const { app } = setup(buildMemo(fields), { confirmed: false });
    const res = await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG }) });
    expect(res.status).toBe(409);
  });

  it("rejects a memo whose ticker does not match the token", async () => {
    const { app } = setup(buildMemo({ ...fields, symbol: "FAKE" }));
    const res = await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG }) });
    expect(res.status).toBe(422);
  });

  it("lets the landing page call receipt routes, nothing else", async () => {
    const { app } = setup("");
    const ok = await app.request("/receipts", { headers: { origin: "https://calltrace-web.vercel.app" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://calltrace-web.vercel.app");
    const no = await app.request("/calllog?handle=kol", { headers: { origin: "https://calltrace-web.vercel.app" } });
    expect(no.headers.get("access-control-allow-origin")).toBeNull();
  });
});
