import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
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

// A signed-looking legacy tx: payer + memo program, one memo instruction, fake signature.
// extra: another program called first (with one account and 4 bytes of data), like a wallet's
// safety instruction (Lighthouse) or a System transfer.
function signedTx(memo: string, extra?: Uint8Array): string {
  const data = new TextEncoder().encode(memo);
  const len = data.length < 128 ? [data.length] : [(data.length & 0x7f) | 0x80, data.length >> 7];
  const keys = extra ? [...base58Decode(SAVER), ...base58Decode(MEMO_V1), ...extra] : [...base58Decode(SAVER), ...base58Decode(MEMO_V1)];
  const ixs = extra ? [2, 2, 1, 0, 4, 1, 2, 3, 4, 1, 0, ...len, ...data] : [1, 1, 0, ...len, ...data];
  const bytes = [1, ...new Array(64).fill(9), 1, 0, extra ? 2 : 1, extra ? 3 : 2, ...keys, ...new Array(32).fill(3), ...ixs];
  return Buffer.from(Uint8Array.from(bytes)).toString("base64");
}

describe("memo", () => {
  it("round-trips the receipt fields", () => {
    const memo = buildMemo({ ...fields, mcUsd: 280_123.4 });
    expect(memo).toBe(`ct:v1|@kol|$WIF|${WIF}|mc=280123|tweet=${TWEET}|${AT}`);
    expect(parseMemo(memo)).toEqual({ ...fields, mcUsd: 280123, imageSha256: null });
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

function setup(memo: string, opts: { author?: string; confirmed?: boolean; text?: string; height?: number; sendError?: string; kol?: boolean } = {}) {
  const sent: string[] = [];
  const { client } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("token_pools_wif") });
  const web = (async () => new Response(JSON.stringify({ author_url: `https://twitter.com/${opts.author ?? "Kol"}`, html: `<p>${opts.text ?? TEXT}</p>` }), { status: 200 })) as unknown as typeof fetch;
  const solana = (async (_url: unknown, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    if (method === "getLatestBlockhash") return new Response(JSON.stringify({ result: { value: { blockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", lastValidBlockHeight: 1000 } } }));
    if (method === "getBlockHeight") return new Response(JSON.stringify({ result: opts.height ?? 900 }));
    if (method === "sendTransaction") { sent.push(method); return new Response(JSON.stringify(opts.sendError ? { error: { message: opts.sendError } } : { result: "x" })); }
    if (opts.confirmed === false) return new Response(JSON.stringify({ result: null }));
    return new Response(JSON.stringify({ result: {
      blockTime: 1_765_000_000, meta: { err: null },
      transaction: { message: { header: { numRequiredSignatures: 1 }, accountKeys: [SAVER, MEMO_V1], instructions: [{ programIdIndex: 1, accounts: [], data: b58(new TextEncoder().encode(memo)) }] } },
    } }));
  }) as unknown as typeof fetch;
  const receipts = new MemoryReceipts();
  return { app: createApp(() => client, new MemoryStore(opts.kol ? [{ handle: "kol", wallet: SAVER, sourceUrl: "https://kolscan.io/account/x" }] : []), web, receipts, solana), receipts, sent };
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

  it("shows the caller wallet only when it is on file with a public source", async () => {
    const none = await (await setup("").app.request(`/receipt/draft?tweet=${TWEET}&handle=kol&ca=${WIF}`)).json();
    expect(none.callerWallet).toBeNull();
    expect(none.savers).toEqual([]);
    const some = await (await setup("", { kol: true }).app.request(`/receipt/draft?tweet=${TWEET}&handle=kol&ca=${WIF}`)).json();
    expect(some.callerWallet).toEqual({ wallet: SAVER, sourceUrl: "https://kolscan.io/account/x" });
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

  it("relays a signed memo-only transaction and re-sends it while unconfirmed", async () => {
    const { app, sent } = setup(buildMemo(fields), { confirmed: false });
    const tx = signedTx(buildMemo(fields));
    const res = await app.request("/receipt/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx }) });
    expect(res.status).toBe(200);
    const { sig } = await res.json();
    expect(sig).toBe(b58(new Uint8Array(64).fill(9)));
    const again = await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig, lastValidBlockHeight: 1000 }) });
    expect(again.status).toBe(409);
    expect(sent.length).toBe(2);
  });

  it("relays a receipt the wallet added its own safety instruction to, but never a transfer", async () => {
    const { app } = setup(buildMemo(fields), { confirmed: false });
    const lighthouse = new Uint8Array(32).fill(7);
    const ok = await app.request("/receipt/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: signedTx(buildMemo(fields), lighthouse) }) });
    expect(ok.status).toBe(200);
    const system = new Uint8Array(32); // 1111...1111 = System program
    const no = await app.request("/receipt/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: signedTx(buildMemo(fields), system) }) });
    expect(no.status).toBe(422);
    expect((await no.json()).error).toContain("11111111111111111111111111111111");
  });

  it("refuses to relay anything that is not a Calltrace memo", async () => {
    const { app } = setup("");
    const res = await app.request("/receipt/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: signedTx("hello") }) });
    expect(res.status).toBe(422);
  });

  it("reports an expired blockhash as dropped", async () => {
    const { app } = setup(buildMemo(fields), { confirmed: false, height: 1200 });
    const res = await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG, lastValidBlockHeight: 1000 }) });
    expect(res.status).toBe(410);
    expect((await res.json()).expired).toBe(true);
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

describe("receipt image and attachment", () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(7)]);
  const hash = createHash("sha256").update(PNG).digest("hex");
  const index = async (app: ReturnType<typeof setup>["app"]) =>
    (await app.request("/receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig: SIG }) })).json();

  it("puts the img hash in the memo and parses it back", () => {
    const memo = buildMemo({ ...fields, imageSha256: hash });
    expect(memo.endsWith(`|img=${hash}`)).toBe(true);
    expect(parseMemo(memo)?.imageSha256).toBe(hash);
  });

  it("accepts the screenshot only when its sha256 matches the memo", async () => {
    const { app } = setup(buildMemo({ ...fields, imageSha256: hash }));
    await index(app);
    const bad = await app.request(`/receipts/${SIG}/attachment`, { method: "POST", headers: { "content-type": "image/png" }, body: Uint8Array.from([...PNG, 9]) });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const good = await app.request(`/receipts/${SIG}/attachment`, { method: "POST", headers: { "content-type": "image/png" }, body: PNG });
    expect(good.status).toBe(200);
    const got = await app.request(`/receipts/${SIG}/attachment`);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect([...new Uint8Array(await got.arrayBuffer())]).toEqual([...PNG]);
    expect((await (await app.request(`/receipts/${SIG}`)).json()).receipt.imageType).toBe("png");
  });

  it("refuses a screenshot when the memo has no img hash", async () => {
    const { app } = setup(buildMemo(fields));
    await index(app);
    const res = await app.request(`/receipts/${SIG}/attachment`, { method: "POST", headers: { "content-type": "image/png" }, body: PNG });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("renders the share image as a PNG", async () => {
    const { app } = setup(buildMemo({ ...fields, textSha256: textHash(TEXT) }));
    await index(app);
    const res = await app.request(`/receipts/${SIG}/image.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const b = new Uint8Array(await res.arrayBuffer());
    expect([...b.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  }, 30_000);
});
