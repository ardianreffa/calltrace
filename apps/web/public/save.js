import { API, ATTRIBUTION, esc, receiptCard, signAndSend, solscanTx, watchWallets } from "./receipts-lib.js";

const q = new URLSearchParams(location.search);
const tweet = q.get("tweet") ?? "";
const handle = (q.get("handle") ?? "").replace(/^@/, "");
const ca = q.get("ca") ?? "";
const $draft = document.getElementById("draft");
const $wallets = document.getElementById("wallets");
const $status = document.getElementById("status");
const say = (html, cls = "") => { $status.className = `rstatus ${cls}`; $status.innerHTML = html; };

async function getDraft() {
  const res = await fetch(`${API}/receipt/draft?${new URLSearchParams({ tweet, handle, ca })}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `error ${res.status}`);
  return body;
}

function preview(d) {
  const f = d.fields;
  const r = { ...f, sig: "", saver: "", savedAt: "", memo: d.memo };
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

function renderWallets(list) {
  $wallets.hidden = false;
  if (!list.length) {
    $wallets.innerHTML = `<p class="muted">No Solana wallet found in this browser. Install <a href="https://phantom.com/download" target="_blank" rel="noopener">Phantom</a> (or Solflare / Backpack), then reload this page.</p>`;
    return;
  }
  $wallets.innerHTML = list.map((w, i) => `<button class="btn btn-solid" data-i="${i}">${w.icon ? `<img src="${esc(w.icon)}" alt="" width="18" height="18" />` : ""}Save with ${esc(w.name)}</button>`).join("");
  $wallets.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => save(list[Number(b.dataset.i)])));
}

(async () => {
  if (!/^\d{15,20}$/.test(tweet) || !/^[A-Za-z0-9_]{1,15}$/.test(handle) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca)) {
    $draft.innerHTML = `<p class="err">This link is missing the tweet, handle or token. Open it from the Calltrace card on x.com.</p>`;
    return;
  }
  try { preview(await getDraft()); } catch (err) {
    $draft.innerHTML = `<p class="err">${esc(err.message)}</p>`;
    return;
  }
  watchWallets(renderWallets);
  setTimeout(() => { if ($wallets.hidden) renderWallets([]); }, 1200);
})();
