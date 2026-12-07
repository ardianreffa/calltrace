import { API, ATTRIBUTION, esc, receiptCard, signAndSend, solscanTx, watchWallets } from "./receipts-lib.js";

// The tweet to save: from the Calltrace card (?tweet=&handle=&ca=) or a pasted link (?url= or the form).
const q = new URLSearchParams(location.search);
let target = { tweet: q.get("tweet") ?? "", handle: (q.get("handle") ?? "").replace(/^@/, ""), ca: q.get("ca") ?? "", url: q.get("url") ?? "" };
const $form = document.getElementById("linkform");
const $link = document.getElementById("link");
const $choices = document.getElementById("choices");
const $draft = document.getElementById("draft");
const $wallets = document.getElementById("wallets");
const $status = document.getElementById("status");
const say = (html, cls = "") => { $status.className = `rstatus ${cls}`; $status.innerHTML = html; };
const TWEET_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,20})/;

function draftParams() {
  const p = new URLSearchParams();
  if (target.tweet && target.handle) { p.set("tweet", target.tweet); p.set("handle", target.handle); } else p.set("url", target.url);
  if (target.ca) p.set("ca", target.ca);
  return p;
}
async function getDraft() {
  const res = await fetch(`${API}/receipt/draft?${draftParams()}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `error ${res.status}`);
  return body;
}

function preview(d) {
  const r = { ...d.fields, sig: "", saver: "", savedAt: "", memo: d.memo, tweetText: d.tweetText };
  $draft.innerHTML = `${receiptCard(r, { big: true }).replace(/<div class="rc-links">[\s\S]*?<\/div>/, "")}
    <p class="muted small">${d.saved ? `Already saved ${d.saved} time${d.saved === 1 ? "" : "s"} by others. You can still add yours.` : "No one has saved this call yet."}</p>
    <p class="muted small">${ATTRIBUTION}</p>`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function index(sig) {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${API}/receipts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body.receipt;
    if (!body.retry) throw new Error(body.error || `error ${res.status}`);
    await sleep(2500);
  }
  throw new Error("Solana has not confirmed it yet. It is still on-chain; open Solscan and try this page again in a minute.");
}

async function save(wallet) {
  $wallets.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    say("Getting a fresh blockhash…");
    const d = await getDraft(); // blockhashes expire after about a minute
    say(`Approve the transaction in ${esc(wallet.name)}…`);
    const { sig } = await signAndSend(wallet, d.memo, d.blockhash, d.memoProgram);
    say(`Sent. Waiting for Solana to confirm… <a href="${solscanTx(sig)}" target="_blank" rel="noopener">Solscan ↗</a>`);
    const r = await index(sig);
    say(`Saved on Solana. <a href="/r/${encodeURIComponent(r.sig)}">Open the receipt</a> · <a href="${solscanTx(r.sig)}" target="_blank" rel="noopener">View on Solscan ↗</a> · <a href="/receipts">Receipts wall</a>`, "ok");
    $wallets.hidden = true;
  } catch (err) {
    say(esc(err?.message || String(err)), "err");
    $wallets.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }
}

let walletsWatched = false;
function renderWallets(list) {
  $wallets.hidden = false;
  if (!list.length) {
    $wallets.innerHTML = `<p class="muted">No Solana wallet found in this browser. Install <a href="https://phantom.com/download" target="_blank" rel="noopener">Phantom</a> (or Solflare / Backpack), then reload this page.</p>`;
    return;
  }
  $wallets.innerHTML = list.map((w, i) => `<button class="btn btn-solid" data-i="${i}">${w.icon ? `<img src="${esc(w.icon)}" alt="" width="18" height="18" />` : ""}Save with ${esc(w.name)}</button>`).join("");
  $wallets.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => save(list[Number(b.dataset.i)])));
}
function showWallets() {
  if (walletsWatched) { $wallets.hidden = false; return; }
  walletsWatched = true;
  watchWallets(renderWallets);
  setTimeout(() => { if ($wallets.hidden) renderWallets([]); }, 1200);
}

async function load() {
  $choices.hidden = true;
  $wallets.hidden = true;
  say("");
  $draft.innerHTML = `<p class="muted">Checking the tweet with X and loading CoinGecko data…</p>`;
  try {
    const d = await getDraft();
    if (d.choices) {
      target = { tweet: d.tweet, handle: d.handle, ca: "", url: "" };
      $draft.innerHTML = `<p class="muted">This tweet names several tokens. Which call do you want to save?</p>`;
      $choices.hidden = false;
      $choices.innerHTML = d.choices.map((c, i) => `<button class="btn btn-ghost btn-sm" data-i="${i}">$${esc(c.symbol || "?")} · <span class="mono">${esc(c.ca.slice(0, 4))}…${esc(c.ca.slice(-4))}</span></button>`).join("");
      $choices.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { target.ca = d.choices[Number(b.dataset.i)].ca; load(); }));
      return;
    }
    target = { tweet: d.fields.tweetId, handle: d.fields.handle, ca: d.fields.tokenAddress, url: "" };
    preview(d);
    showWallets();
  } catch (err) {
    $draft.innerHTML = `<p class="err">${esc(err.message)}</p>`;
  }
}

$form.addEventListener("submit", (e) => {
  e.preventDefault();
  const m = $link.value.trim().match(TWEET_URL);
  if (!m) { $draft.innerHTML = `<p class="err">That is not a tweet link. It looks like https://x.com/name/status/1234567890…</p>`; return; }
  target = { tweet: "", handle: "", ca: "", url: $link.value.trim() };
  load();
});

// Opened from the card (or with ?url=): fill the field and load right away.
if (/^\d{15,20}$/.test(target.tweet) && /^[A-Za-z0-9_]{1,15}$/.test(target.handle)) {
  $link.value = `https://x.com/${target.handle}/status/${target.tweet}`;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(target.ca)) target.ca = "";
  load();
} else if (TWEET_URL.test(target.url)) {
  $link.value = target.url;
  load();
} else {
  target = { tweet: "", handle: "", ca: "", url: "" };
  $link.focus();
}
