// Shared by the receipt pages: backend URL, formatting, the receipt card, and a minimal Solana
// client (Wallet Standard discovery, a one-instruction Memo transaction, base58). No libraries.

export const API = "https://calltrace-nine.vercel.app";
export const ATTRIBUTION = `Market cap from CoinGecko data · <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Powered by CoinGecko API</a>`;

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const short = (a) => (a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a ?? "");
export function usd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
export function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";
}
export const tweetUrl = (r) => `https://x.com/${encodeURIComponent(r.handle)}/status/${encodeURIComponent(r.tweetId)}`;
export const solscanTx = (sig) => `https://solscan.io/tx/${encodeURIComponent(sig)}`;
export const solscanAccount = (a) => `https://solscan.io/account/${encodeURIComponent(a)}`;
const walletLink = (a) => `<a class="mono rc-ca" href="${solscanAccount(a)}" target="_blank" rel="noopener" title="${esc(a)}">${esc(short(a))} ↗</a>`;

// Who saved this call: each saver's wallet links to its Solscan account, each row to its tx.
export function saversHtml(savers) {
  if (!savers?.length) return `<p class="muted small">No one has saved this call yet.</p>`;
  return `<div class="rsavers"><p class="mono small rsavers-h">Saved by ${savers.length} wallet${savers.length === 1 ? "" : "s"}</p>${savers.slice(0, 10).map((x) =>
    `<div class="rsaver">${walletLink(x.saver)}<span class="muted">${esc(when(x.savedAt))}</span><a href="${solscanTx(x.sig)}" target="_blank" rel="noopener">tx ↗</a></div>`).join("")}</div>`;
}

// One receipt as a card ("a screenshot that cannot be faked").
export function receiptCard(r, { big = false } = {}) {
  const link = !big && r.sig ? ` data-href="/r/${encodeURIComponent(r.sig)}" tabindex="0" role="link" aria-label="Open the receipt for @${esc(r.handle)} $${esc(r.symbol)}"` : "";
  return `<article class="rc${big ? " big" : ""}"${link}>
    <div class="rc-top mono"><span>🧾 Receipt</span><span class="rc-chain">Solana</span></div>
    <div class="rc-who"><a href="${tweetUrl(r)}" target="_blank" rel="noopener">@${esc(r.handle)}</a> <span class="muted">called</span> <b>$${esc(r.symbol)}</b></div>
    <div class="rc-mc"><span class="mono muted">MC at the tweet</span><span>${usd(r.mcUsd)}</span></div>
    <dl class="rc-meta">
      <dt class="mono">Tweeted</dt><dd>${esc(when(r.tweetedAt))}</dd>
      <dt class="mono">Token</dt><dd class="mono rc-ca">${esc(short(r.tokenAddress))}</dd>
      ${"callerWallet" in r ? `<dt class="mono">Caller wallet</dt><dd>${r.callerWallet ? `${walletLink(r.callerWallet.wallet)} <a class="muted rc-src" href="${esc(r.callerWallet.sourceUrl)}" target="_blank" rel="noopener">source</a>` : `<span class="muted">No public wallet on file</span>`}</dd>` : ""}
      ${r.sig ? `<dt class="mono">Saved</dt><dd>${esc(when(r.savedAt))} · by ${walletLink(r.saver)}</dd>` : ""}
    </dl>
    ${r.tweetText ? snapshotHtml(r, big) : ""}
    ${r.imageType && r.sig ? attachmentHtml(r) : ""}
    ${big ? `<pre class="rc-memo">${esc(r.memo)}</pre>` : ""}
    <div class="rc-links">
      <a href="${tweetUrl(r)}" target="_blank" rel="noopener">Tweet ↗</a>
      <a href="${solscanTx(r.sig)}" target="_blank" rel="noopener">View on Solscan ↗</a>
      ${big ? "" : `<a href="/r/${encodeURIComponent(r.sig)}">Permalink →</a>`}
    </div>
  </article>`;
}

// The saver's optional screenshot. Its sha256 is in the memo (img=), so it cannot be swapped later,
// but Calltrace cannot check that it shows the real tweet: it is labelled as the saver's.
export const attachmentUrl = (sig) => `${API}/receipts/${encodeURIComponent(sig)}/attachment`;
export function attachmentHtml(r) {
  return `<figure class="rc-att"><button type="button" class="rc-thumb" data-full="${attachmentUrl(r.sig)}" aria-label="View the screenshot attached by the saver"><img src="${attachmentUrl(r.sig)}" alt="" loading="lazy" /><span class="rc-zoom" aria-hidden="true">⤢</span></button>
    <figcaption><b>Screenshot attached</b><span class="mono">By the saver · not verified by Calltrace · sha256 in the memo</span></figcaption></figure>`;
}

// Click a thumbnail: the screenshot opens full size over the page (Esc, click or ✕ closes it).
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const t = e.target.closest?.(".rc-thumb");
    if (!t) return;
    e.stopPropagation();
    const box = document.createElement("div");
    box.className = "rc-lightbox";
    box.innerHTML = `<button type="button" class="rc-lb-x" aria-label="Close">✕</button><img src="${esc(t.dataset.full)}" alt="Screenshot attached by the saver" /><p class="mono">Attached by the saver · not verified by Calltrace</p>`;
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey); t.focus(); };
    const onKey = (k) => { if (k.key === "Escape") close(); };
    box.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.append(box);
    box.querySelector(".rc-lb-x").focus();
  }, true);
}

// Whole wall cards open the permalink; links inside a card keep working on their own.
export function linkCards(root) {
  const go = (el, newTab) => { const href = el.dataset.href; if (href) newTab ? window.open(href, "_blank", "noopener") : (location.href = href); };
  root.addEventListener("click", (e) => {
    if (e.target.closest("a, button") || getSelection()?.toString()) return;
    const card = e.target.closest(".rc[data-href]");
    if (card) go(card, e.metaKey || e.ctrlKey);
  });
  root.addEventListener("keydown", (e) => {
    const card = e.target.closest?.(".rc[data-href]");
    if (card && e.target === card && e.key === "Enter") go(card, false);
  });
}

export async function sha256Bytes(buf) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The tweet text as X served it when the receipt was saved. Its sha256 is in the on-chain memo;
// the tweet id and time are the anchor, this text is supporting evidence.
export function snapshotHtml(r, big) {
  return `<figure class="rc-snap${big ? "" : " clamp"}">
    <div class="rc-snap-h"><span class="rc-av" aria-hidden="true">${esc((r.handle || "?")[0].toUpperCase())}</span><b>@${esc(r.handle)}</b><span class="muted">· ${esc(when(r.tweetedAt))}</span></div>
    <blockquote>${esc(r.tweetText)}</blockquote>
    <figcaption class="mono">Tweet text as X served it when saved${r.textSha256 ? " · sha256 in the memo" : ""}</figcaption>
  </figure>`;
}

// Same normalisation as the backend (lowercase, links removed, whitespace collapsed), so anyone can
// re-hash the kept text and compare it with the txt= field of the memo on Solana.
export function normaliseText(text) {
  return text.toLowerCase().replace(/https?:\/\/\S+/g, "").replace(/pic\.(twitter|x)\.com\/\S+/g, "").replace(/\s+/g, " ").trim();
}
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const memoTextHash = (memo) => (memo.split("|").find((p) => p.startsWith("txt=")) ?? "").slice(4) || null;

// ---- Solana -------------------------------------------------------------------------------
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}
export function b58decode(s) {
  let n = 0n;
  for (const ch of s) { const v = ALPHABET.indexOf(ch); if (v < 0) throw new Error("bad base58"); n = n * 58n + BigInt(v); }
  const out = [];
  while (n > 0n) { out.push(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch !== "1") break; out.push(0); }
  return Uint8Array.from(out.reverse());
}
const compact = (n) => { const out = []; for (;;) { let b = n & 0x7f; n >>= 7; if (n) { out.push(b | 0x80); } else { out.push(b); return out; } } };

export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const u64 = (n) => [...u32(n), 0, 0, 0, 0];
// Legacy transaction: fee payer signs; a small compute budget and priority fee (about 0.000001 SOL
// on top of the 0.000005 SOL base fee) so it lands when the network is busy; then the Memo.
export function memoTransaction(payer, blockhash, memoProgram, memo, { units = 60_000, microLamports = 20_000 } = {}) {
  const data = new TextEncoder().encode(memo);
  const pk = b58decode(payer), prog = b58decode(memoProgram), cb = b58decode(COMPUTE_BUDGET), bh = b58decode(blockhash);
  if (pk.length !== 32 || prog.length !== 32 || cb.length !== 32 || bh.length !== 32) throw new Error("bad key length");
  const msg = [1, 0, 2, ...compact(3), ...pk, ...prog, ...cb, ...bh, ...compact(3),
    2, ...compact(0), ...compact(5), 2, ...u32(units),
    2, ...compact(0), ...compact(9), 3, ...u64(microLamports),
    1, ...compact(0), ...compact(data.length), ...data];
  return Uint8Array.from([...compact(1), ...new Array(64).fill(0), ...msg]);
}

// Wallets that announce themselves through the Wallet Standard (Phantom, Solflare, Backpack...).
// Some register late (extension still starting), so the app-ready call is repeated for a few seconds.
export function watchWallets(onChange) {
  const found = new Map();
  const api = { register: (...ws) => { for (const w of ws) if ((w?.features?.["solana:signTransaction"] || w?.features?.["solana:signAndSendTransaction"]) && w.chains?.some((c) => c.startsWith("solana:"))) found.set(w.name, w); onChange([...found.values()]); return () => {}; } };
  window.addEventListener("wallet-standard:register-wallet", (e) => { try { e.detail(api); } catch {} });
  const ready = () => window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  ready();
  let n = 0;
  const t = setInterval(() => { ready(); if (++n >= 10 || found.size) clearInterval(t); }, 500);
  return () => [...found.values()];
}

const toBase64 = (bytes) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };

// Signs in the wallet. Prefers sign-only, so Calltrace sends it and re-sends until it lands; falls
// back to the wallet sending it itself.
export async function signReceipt(wallet, memo, blockhash, memoProgram, sendSigned) {
  const { accounts } = await wallet.features["standard:connect"].connect();
  const account = accounts?.find((a) => a.chains?.some?.((c) => c.startsWith("solana:")) ?? true) ?? accounts?.[0];
  if (!account) throw new Error("the wallet did not share an account");
  const tx = memoTransaction(account.address, blockhash, memoProgram, memo);
  const signOnly = wallet.features["solana:signTransaction"];
  if (signOnly) {
    const [out] = await signOnly.signTransaction({ account, transaction: tx, chain: "solana:mainnet" });
    const sig = await sendSigned(toBase64(out.signedTransaction));
    return { sig, saver: account.address, relayed: true };
  }
  const [out] = await wallet.features["solana:signAndSendTransaction"].signAndSendTransaction({ account, transaction: tx, chain: "solana:mainnet" });
  return { sig: b58encode(out.signature), saver: account.address, relayed: false };
}
