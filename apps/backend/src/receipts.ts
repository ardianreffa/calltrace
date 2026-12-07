// Solana receipts: a user saves a public tweet's call (who, which token, market cap at the call,
// when) as a Memo transaction signed by their own wallet. The backend indexes a receipt only after
// reading the confirmed transaction from Solana, so nobody can add entries by posting JSON.

import { HANDLE, TWEET_ID, snowflakeToUnix } from "./timeline.js";

type Fetch = typeof fetch;

export const MEMO_V1 = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
export const MEMO_V2 = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const MEMO_PREFIX = "ct:v1";
const B58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
export const isAddress = (v: string) => B58.test(v) && v.length >= 32 && v.length <= 44;
export const isSignature = (v: string) => B58.test(v) && v.length >= 64 && v.length <= 90;

export interface ReceiptFields {
  handle: string;
  symbol: string;
  tokenAddress: string;
  mcUsd: number | null; // market cap (or FDV) at the tweet, rounded to whole dollars
  tweetId: string;
  tweetedAt: string; // ISO, from the tweet id
  textSha256?: string | null; // sha256 of the tweet text (normalised) as X served it when saved
  imageSha256?: string | null; // sha256 of a screenshot the saver attaches (optional, unverified)
}

export interface Receipt extends ReceiptFields {
  sig: string;
  saver: string; // wallet that signed and paid
  savedAt: string; // block time (ISO)
  memo: string;
  tweetText?: string | null; // the tweet text as X served it (oEmbed), when its hash matches the memo
  imageType?: "png" | "jpg" | null; // set once the saver uploaded the screenshot whose hash is in the memo
}

export const cleanSymbol = (s: string) => s.replace(/^\$/, "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 20);

// ct:v1|@handle|$TICKER|<CA>|mc=280000|tweet=<id>|<ISO time of the tweet>[|txt=<sha256 of the tweet text>]
export function buildMemo(f: ReceiptFields): string {
  const parts = [MEMO_PREFIX, `@${f.handle}`, `$${cleanSymbol(f.symbol) || "?"}`, f.tokenAddress, `mc=${f.mcUsd === null ? "na" : Math.round(f.mcUsd)}`, `tweet=${f.tweetId}`, f.tweetedAt];
  if (f.textSha256) parts.push(`txt=${f.textSha256}`);
  if (f.imageSha256) parts.push(`img=${f.imageSha256}`);
  return parts.join("|");
}

export function parseMemo(memo: string): ReceiptFields | null {
  const p = memo.trim().split("|");
  if (p.length < 7 || p.length > 9 || p[0] !== MEMO_PREFIX) return null;
  // Optional key=value fields after the tweet time: txt= (tweet text hash), img= (screenshot hash).
  const extra = new Map<string, string>();
  for (const kv of p.slice(7)) {
    const m = kv.match(/^(txt|img)=([0-9a-f]{64})$/);
    if (!m || extra.has(m[1])) return null;
    extra.set(m[1], m[2]);
  }
  const textSha256 = extra.get("txt") ?? null;
  const imageSha256 = extra.get("img") ?? null;
  const handle = p[1].replace(/^@/, "");
  const symbol = p[2].replace(/^\$/, "");
  const tokenAddress = p[3];
  const mcRaw = p[4].replace(/^mc=/, "");
  const tweetId = p[5].replace(/^tweet=/, "");
  const tweetedAt = p[6];
  if (!HANDLE.test(handle) || !isAddress(tokenAddress) || !TWEET_ID.test(tweetId)) return null;
  if (cleanSymbol(symbol) !== symbol || !symbol) return null;
  const mcUsd = mcRaw === "na" ? null : /^\d{1,15}$/.test(mcRaw) ? Number(mcRaw) : NaN;
  if (Number.isNaN(mcUsd)) return null;
  // The time must be the tweet id's own time, so a receipt cannot backdate a call.
  const sec = snowflakeToUnix(tweetId);
  if (sec === null || new Date(sec * 1000).toISOString() !== tweetedAt) return null;
  return { handle, symbol, tokenAddress, mcUsd, tweetId, tweetedAt, textSha256, imageSha256 };
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(s: string): Uint8Array {
  let n = 0n;
  for (const ch of s) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error("bad base58");
    n = n * 58n + BigInt(v);
  }
  const out: number[] = [];
  while (n > 0n) { out.push(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch !== "1") break; out.push(0); }
  return Uint8Array.from(out.reverse());
}

export const rpcUrl = () => process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";

export async function rpc<T>(method: string, params: unknown[], fetchImpl: Fetch = fetch, url = rpcUrl()): Promise<T> {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) throw new Error(`solana rpc ${method} ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(`solana rpc ${method}: ${body.error.message ?? "error"}`);
  return body.result as T;
}

export async function latestBlockhash(fetchImpl: Fetch = fetch): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const r = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }], fetchImpl);
  return r.value;
}

export const blockHeight = (fetchImpl: Fetch = fetch) => rpc<number>("getBlockHeight", [{ commitment: "confirmed" }], fetchImpl);

export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = B58_ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

// Programs that move SOL or tokens. Wallets add their own safety instructions when signing (Phantom
// adds Lighthouse assertions, compute budget), so the relay does not allow-list programs; it refuses
// anything that could move funds and requires exactly one ct:v1 memo, so it only ever relays receipts.
const FUND_PROGRAMS = new Set([
  "11111111111111111111111111111111", // System (transfers)
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // SPL Token
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PCnBqCXEpPxuEb", // Token-2022
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // Associated Token Account
]);

// Reads a signed transaction (legacy or v0) and accepts it only if it is a Calltrace receipt.
// Returns the first signature (the tx id), the memo and the programs it calls.
export function inspectReceiptTx(bytes: Uint8Array): { sig: string; memo: string; programs: string[] } | { error: string } {
  if (bytes.length < 100 || bytes.length > 1232) return { error: "transaction size out of range" };
  let i = 0;
  const u16 = () => { let v = 0, shift = 0; for (;;) { if (i >= bytes.length) throw new Error("eof"); const b = bytes[i++]; v |= (b & 0x7f) << shift; if (!(b & 0x80)) return v; shift += 7; if (shift > 14) throw new Error("bad length"); } };
  const take = (n: number) => { if (i + n > bytes.length) throw new Error("eof"); const out = bytes.slice(i, i + n); i += n; return out; };
  try {
    const nSig = u16();
    if (nSig < 1 || nSig > 4) return { error: "unexpected signature count" };
    const sigs = Array.from({ length: nSig }, () => take(64));
    if (sigs[0].every((b) => b === 0)) return { error: "the transaction is not signed" };
    const versioned = (bytes[i] & 0x80) !== 0;
    if (versioned) { if ((bytes[i] & 0x7f) !== 0) return { error: "unsupported transaction version" }; i++; }
    const header = take(3);
    if (header[0] !== nSig) return { error: "signature count does not match" };
    const keys = Array.from({ length: u16() }, () => base58Encode(take(32)));
    take(32); // recent blockhash
    let memo: string | null = null;
    const programs: string[] = [];
    const nIx = u16();
    for (let k = 0; k < nIx; k++) {
      const program = keys[bytes[i++]] ?? "(lookup table)";
      const nAcc = u16(); take(nAcc);
      const data = take(u16());
      programs.push(program);
      if (FUND_PROGRAMS.has(program)) return { error: `refusing to relay: the transaction calls ${program}, which can move funds` };
      if (program !== MEMO_V1 && program !== MEMO_V2) continue;
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { return { error: "memo is not UTF-8" }; }
      if (!text.startsWith(`${MEMO_PREFIX}|`) || memo !== null) return { error: "not a single Calltrace memo" };
      memo = text;
    }
    if (memo === null) return { error: `no Calltrace memo (programs: ${programs.join(", ")})` };
    return { sig: base58Encode(sigs[0]), memo, programs };
  } catch {
    return { error: "could not read the transaction" };
  }
}

// Sends a signed receipt transaction. Preflight on the first send (a failing simulation comes back
// as an error); later re-sends skip it, since a duplicate is harmless and the first one may be in flight.
export async function sendRaw(base64: string, first: boolean, fetchImpl: Fetch = fetch): Promise<string> {
  return rpc<string>("sendTransaction", [base64, { encoding: "base64", skipPreflight: !first, preflightCommitment: "confirmed", maxRetries: 5 }], fetchImpl);
}

// Reads a confirmed transaction and returns its Calltrace memo, signer and block time.
// null = not confirmed yet (try again shortly).
export async function readMemoTx(sig: string, fetchImpl: Fetch = fetch): Promise<{ memo: string; saver: string; savedAt: string } | { error: string } | null> {
  const tx = await rpc<any>("getTransaction", [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }], fetchImpl);
  if (!tx) return null;
  if (tx.meta?.err) return { error: "the transaction failed on Solana" };
  const keys: string[] = tx.transaction?.message?.accountKeys ?? [];
  const header = tx.transaction?.message?.header;
  if (!keys.length || !header || header.numRequiredSignatures < 1) return { error: "unexpected transaction shape" };
  for (const ix of tx.transaction.message.instructions ?? []) {
    const program = keys[ix.programIdIndex];
    if (program !== MEMO_V1 && program !== MEMO_V2) continue;
    let memo: string;
    try { memo = new TextDecoder("utf-8", { fatal: true }).decode(base58Decode(ix.data)); } catch { continue; }
    if (!memo.startsWith(`${MEMO_PREFIX}|`)) continue;
    const savedAt = tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : new Date().toISOString();
    return { memo, saver: keys[0], savedAt };
  }
  return { error: "no Calltrace memo in this transaction" };
}

export interface ReceiptStore {
  kind: "supabase" | "memory";
  add(r: Receipt): Promise<void>;
  get(sig: string): Promise<Receipt | null>;
  byTweet(tweetId: string, tokenAddress: string, limit: number): Promise<Receipt[]>;
  byHandle(handle: string, limit: number): Promise<Receipt[]>;
  recent(limit: number): Promise<Receipt[]>;
  // Screenshot attached by the saver (bytes already checked against the memo's img= hash).
  putImage(sig: string, bytes: Uint8Array, type: "png" | "jpg"): Promise<void>;
  getImage(sig: string): Promise<{ bytes: Uint8Array; type: "png" | "jpg" } | null>;
}

export class MemoryReceipts implements ReceiptStore {
  kind = "memory" as const;
  private rows = new Map<string, Receipt>();
  private sorted() { return [...this.rows.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt)); }
  async add(r: Receipt) { if (!this.rows.has(r.sig)) this.rows.set(r.sig, r); }
  async get(sig: string) { return this.rows.get(sig) ?? null; }
  async byTweet(tweetId: string, tokenAddress: string, limit: number) { return this.sorted().filter((r) => r.tweetId === tweetId && r.tokenAddress === tokenAddress).slice(0, limit); }
  async byHandle(handle: string, limit: number) { return this.sorted().filter((r) => r.handle.toLowerCase() === handle.toLowerCase()).slice(0, limit); }
  async recent(limit: number) { return this.sorted().slice(0, limit); }
  private images = new Map<string, { bytes: Uint8Array; type: "png" | "jpg" }>();
  async putImage(sig: string, bytes: Uint8Array, type: "png" | "jpg") {
    this.images.set(sig, { bytes, type });
    const r = this.rows.get(sig); if (r) r.imageType = type;
  }
  async getImage(sig: string) { return this.images.get(sig) ?? null; }
}

export class SupabaseReceipts implements ReceiptStore {
  kind = "supabase" as const;
  constructor(private url: string, private key: string, private fetchImpl: Fetch = fetch) {}
  // True once a request shows migration 0007 (tweet text columns) has not been run.
  noTextColumns = false;
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const auth: Record<string, string> = this.key.startsWith("sb_") ? {} : { authorization: `Bearer ${this.key}` };
    return { apikey: this.key, ...auth, "content-type": "application/json", ...extra };
  }
  async add(r: Receipt): Promise<void> {
    const row: Record<string, unknown> = { sig: r.sig, tweet_id: r.tweetId, handle: r.handle, token_address: r.tokenAddress, symbol: r.symbol, mc_usd: r.mcUsd, tweeted_at: r.tweetedAt, saver: r.saver, saved_at: r.savedAt, memo: r.memo };
    if (!this.noTextColumns) Object.assign(row, { tweet_text: r.tweetText ?? null, text_sha256: r.textSha256 ?? null });
    const res = await this.fetchImpl(`${this.url}/rest/v1/receipts?on_conflict=sig`, {
      method: "POST",
      headers: this.headers({ prefer: "resolution=ignore-duplicates,return=minimal" }),
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      const body = await res.text();
      if (!this.noTextColumns && this.textMissing(res.status, body)) return this.add(r);
      throw new Error(`supabase receipts insert ${res.status}: ${body.slice(0, 160)}`);
    }
  }
  private textMissing(status: number, body: string) {
    if (!((status === 400 || status === 404) && /42703|PGRST204|column/i.test(body))) return false;
    console.warn("[calltrace] receipts table has no tweet text columns yet: run supabase/migrations/0007_receipt_text.sql");
    this.noTextColumns = true;
    return true;
  }
  private async select(filter: Record<string, string>, limit: number): Promise<Receipt[]> {
    const cols = "sig,tweet_id,handle,token_address,symbol,mc_usd,tweeted_at,saver,saved_at,memo" + (this.noTextColumns ? "" : ",tweet_text,text_sha256") + (this.noImageColumn ? "" : ",image_type");
    const q = new URLSearchParams({ select: cols, order: "saved_at.desc", ...filter, limit: String(limit) });
    const res = await this.fetchImpl(`${this.url}/rest/v1/receipts?${q}`, { headers: this.headers() });
    if (!res.ok) {
      const body = await res.text();
      if (!this.noImageColumn && /image_type/.test(body) && this.imageMissing(res.status, body)) return this.select(filter, limit);
      if (!this.noTextColumns && this.textMissing(res.status, body)) return this.select(filter, limit);
      throw new Error(`supabase receipts ${res.status}: ${body.slice(0, 160)}`);
    }
    return ((await res.json()) as any[]).map((r) => ({
      sig: r.sig, tweetId: r.tweet_id, handle: r.handle, tokenAddress: r.token_address, symbol: r.symbol,
      mcUsd: r.mc_usd === null ? null : Number(r.mc_usd), tweetedAt: new Date(r.tweeted_at).toISOString(),
      saver: r.saver, savedAt: new Date(r.saved_at).toISOString(), memo: r.memo,
      tweetText: r.tweet_text ?? null, textSha256: r.text_sha256 ?? null, imageType: r.image_type ?? null,
      imageSha256: parseMemo(r.memo)?.imageSha256 ?? null,
    }));
  }
  async get(sig: string) { return (await this.select({ sig: `eq.${sig}` }, 1))[0] ?? null; }
  async byTweet(tweetId: string, tokenAddress: string, limit: number) { return this.select({ tweet_id: `eq.${tweetId}`, token_address: `eq.${tokenAddress}` }, limit); }
  async byHandle(handle: string, limit: number) {
    const safe = handle.replace(/[^A-Za-z0-9_]/g, "");
    return safe ? this.select({ handle: `ilike.${safe}` }, limit) : [];
  }
  async recent(limit: number) { return this.select({}, limit); }

  // Private Storage bucket; images are served through the backend, never by a public bucket URL.
  private static BUCKET = "receipt-images";
  private async ensureBucket() {
    await this.fetchImpl(`${this.url}/storage/v1/bucket`, { method: "POST", headers: this.headers(), body: JSON.stringify({ id: SupabaseReceipts.BUCKET, name: SupabaseReceipts.BUCKET, public: false, file_size_limit: 2_000_000, allowed_mime_types: ["image/png", "image/jpeg"] }) }).catch(() => null);
  }
  async putImage(sig: string, bytes: Uint8Array, type: "png" | "jpg") {
    const path = `${this.url}/storage/v1/object/${SupabaseReceipts.BUCKET}/${sig}.${type}`;
    const put = () => this.fetchImpl(path, { method: "POST", headers: { ...this.headers({ "x-upsert": "true" }), "content-type": type === "png" ? "image/png" : "image/jpeg" }, body: Buffer.from(bytes) });
    let res = await put();
    if (!res.ok && /bucket|not found/i.test(await res.clone().text())) { await this.ensureBucket(); res = await put(); }
    if (!res.ok) throw new Error(`supabase storage ${res.status}: ${(await res.text()).slice(0, 160)}`);
    if (this.noImageColumn) return;
    const q = new URLSearchParams({ sig: `eq.${sig}` });
    const patch = await this.fetchImpl(`${this.url}/rest/v1/receipts?${q}`, { method: "PATCH", headers: this.headers({ prefer: "return=minimal" }), body: JSON.stringify({ image_type: type }) });
    if (!patch.ok) {
      const body = await patch.text();
      if (this.imageMissing(patch.status, body)) return;
      throw new Error(`supabase receipts image ${patch.status}: ${body.slice(0, 160)}`);
    }
  }
  async getImage(sig: string) {
    const r = await this.get(sig);
    if (!r?.imageType) return null;
    const res = await this.fetchImpl(`${this.url}/storage/v1/object/${SupabaseReceipts.BUCKET}/${sig}.${r.imageType}`, { headers: this.headers() });
    if (!res.ok) return null;
    return { bytes: new Uint8Array(await res.arrayBuffer()), type: r.imageType };
  }
  // True once a request shows migration 0008 (image_type column) has not been run.
  noImageColumn = false;
  private imageMissing(status: number, body: string) {
    if (!((status === 400 || status === 404) && /42703|PGRST204|column/i.test(body))) return false;
    console.warn("[calltrace] receipts table has no image_type column yet: run supabase/migrations/0008_receipt_image.sql");
    this.noImageColumn = true;
    return true;
  }
}

export function receiptsFromEnv(): ReceiptStore {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? new SupabaseReceipts(url.replace(/\/$/, ""), key) : new MemoryReceipts();
}
