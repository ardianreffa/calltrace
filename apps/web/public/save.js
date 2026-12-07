import { API, ATTRIBUTION, esc, receiptCard, saversHtml, sha256Bytes, signReceipt, solscanTx, watchWallets } from "./receipts-lib.js";

// The tweet to save: from the Calltrace card (?tweet=&handle=&ca=) or a pasted link (?url= or the form).
const q = new URLSearchParams(location.search);
let target = { tweet: q.get("tweet") ?? "", handle: (q.get("handle") ?? "").replace(/^@/, ""), ca: q.get("ca") ?? "", url: q.get("url") ?? "" };
const $form = document.getElementById("linkform");
const $link = document.getElementById("link");
const $choices = document.getElementById("choices");
const $draft = document.getElementById("draft");
const $wallets = document.getElementById("wallets");
const $status = document.getElementById("status");
const $attach = document.getElementById("attach");
const $shot = document.getElementById("shot");
const $shotprev = document.getElementById("shotprev");
const MAX_SHOT = 1.5 * 1024 * 1024;
let shot = null; // { bytes, hash, type }

// PNG/JPG magic bytes, same check as the backend.
const shotType = (b) => (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpg" : null);
$shot.addEventListener("change", async () => {
  shot = null;
  $shotprev.innerHTML = "";
  const f = $shot.files?.[0];
  if (!f) return;
  if (f.size > MAX_SHOT) { $shotprev.innerHTML = `<p class="err small">That file is ${(f.size / 1048576).toFixed(1)} MB. The limit is 1.5 MB.</p>`; $shot.value = ""; return; }
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = shotType(bytes);
  if (!type) { $shotprev.innerHTML = `<p class="err small">Only PNG or JPG images.</p>`; $shot.value = ""; return; }
  shot = { bytes, type, hash: await sha256Bytes(bytes) };
  $shotprev.innerHTML = `<img src="${URL.createObjectURL(f)}" alt="Your screenshot" /><p class="muted small mono">sha256 ${shot.hash.slice(0, 16)}… goes into the memo</p>`;
});

async function uploadShot(sig) {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${API}/receipts/${encodeURIComponent(sig)}/attachment`, { method: "POST", headers: { "content-type": shot.type === "png" ? "image/png" : "image/jpeg" }, body: shot.bytes });
    if (res.ok) return true;
    if (res.status < 500 && res.status !== 404) return false;
    await sleep(1500);
  }
  return false;
}

const say = (html, cls = "") => { $status.className = `rstatus ${cls}`; $status.innerHTML = html; };
const TWEET_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,20})/;

function draftParams() {
  const p = new URLSearchParams();
  if (target.tweet && target.handle) { p.set("tweet", target.tweet); p.set("handle", target.handle); } else p.set("url", target.url);
  if (target.ca) p.set("ca", target.ca);
  if (shot) p.set("img", shot.hash);
  return p;
}
async function getDraft() {
  const res = await fetch(`${API}/receipt/draft?${draftParams()}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `error ${res.status}`);
  return body;
}

function preview(d) {
  const r = { ...d.fields, sig: "", saver: "", savedAt: "", memo: d.memo, tweetText: d.tweetText, callerWallet: d.callerWallet ?? null };
  $draft.innerHTML = `${receiptCard(r, { big: true }).replace(/<div class="rc-links">[\s\S]*?<\/div>/, "")}
    ${saversHtml(d.savers)}${d.savers?.length ? `<p class="muted small">You can still add yours.</p>` : ""}
    <p class="muted small">${ATTRIBUTION}</p>`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class Dropped extends Error {}

async function sendSigned(tx) {
  const res = await fetch(`${API}/receipt/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `error ${res.status}`);
  return body.sig;
}

// Polls until Solana confirms it (the backend re-sends it meanwhile), or its blockhash expires.
async function confirmAndIndex(sig, lastValidBlockHeight) {
  for (let i = 0; i < 45; i++) {
    const res = await fetch(`${API}/receipts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig, lastValidBlockHeight }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body.receipt;
    if (body.expired) throw new Dropped(body.error);
    if (!body.retry) throw new Error(body.error || `error ${res.status}`);
    await sleep(2000);
  }
  throw new Error("Solana has not confirmed it after 90 seconds. Check Solscan in a minute; if it is not there, the transaction was dropped and nothing was charged. You can try again.");
}

let lastWallet = null;
async function save(wallet) {
  lastWallet = wallet;
  $wallets.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    say("Getting a fresh blockhash…");
    const d = await getDraft(); // blockhashes expire after about a minute
    say(`Approve the transaction in ${esc(wallet.name)}…`);
    const { sig } = await signReceipt(wallet, d.memo, d.blockhash, d.memoProgram, sendSigned);
    say(`Sent. Waiting for Solana to confirm (usually a few seconds)… <a href="${solscanTx(sig)}" target="_blank" rel="noopener">Solscan ↗</a>`);
    const r = await confirmAndIndex(sig, d.lastValidBlockHeight);
    let shotNote = "";
    if (shot) {
      say("Saved on Solana. Uploading your screenshot…");
      shotNote = (await uploadShot(r.sig)) ? " Screenshot attached." : " The screenshot could not be uploaded (the receipt itself is saved).";
    }
    say(`Saved on Solana. <a href="/r/${encodeURIComponent(r.sig)}">Open the receipt</a> · <a href="${solscanTx(r.sig)}" target="_blank" rel="noopener">View on Solscan ↗</a> · <a href="/receipts">Receipts wall</a>${esc(shotNote)}`, "ok");
    $wallets.hidden = true;
    $attach.hidden = true;
  } catch (err) {
    const msg = err?.message || String(err);
    const rejected = /reject|cancel|denied|declined/i.test(msg);
    say(`${esc(rejected ? "You cancelled the request in the wallet." : err instanceof Dropped ? `Not saved: ${msg}.` : msg)} <button class="btn btn-ghost btn-sm" id="retry" type="button">Try again</button>`, "err");
    document.getElementById("retry")?.addEventListener("click", () => save(lastWallet));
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
  $wallets.hidden = false;
  $wallets.innerHTML = `<p class="muted">Looking for your Solana wallet…</p>`;
  let seen = 0;
  watchWallets((list) => { seen = list.length; if (list.length) renderWallets(list); });
  // Only say "no wallet" after wallets had a few seconds to register; a late one still shows up.
  setTimeout(() => { if (!seen) renderWallets([]); }, 5000);
}

async function load() {
  $choices.hidden = true;
  $wallets.hidden = true;
  $attach.hidden = true;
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
    $attach.hidden = false;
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
