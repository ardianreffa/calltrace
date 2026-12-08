import { API, ATTRIBUTION, esc, saversHtml, memoTextHash, normaliseText, receiptCard, sha256Hex, usd } from "./receipts-lib.js";

document.getElementById("attr").innerHTML = ATTRIBUTION;
const last = location.pathname.split("/").filter(Boolean).pop() ?? "";
const sig = new URLSearchParams(location.search).get("sig") || (/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(last) ? last : "");
const $one = document.getElementById("one");
const $tools = document.getElementById("tools");

// Checks the kept tweet text against the hash written in the memo on Solana, in the browser.
async function verifyText(r) {
  const onChain = memoTextHash(r.memo);
  if (!r.tweetText || !onChain) return null;
  return (await sha256Hex(normaliseText(r.tweetText))) === onChain;
}

// The share image is rendered by the backend (1200x630), so Download, the X card (og:image on
// /r/<sig>) and anything else show exactly the same picture.
const imageUrl = (sig) => `${API}/receipts/${encodeURIComponent(sig)}/image.png`;
const SITE = "https://calltrace-web.vercel.app";

async function download(r, btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Preparing image…";
  try {
    const res = await fetch(imageUrl(r.sig));
    if (!res.ok) throw new Error(`error ${res.status}`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `calltrace-receipt-${r.handle}-${r.symbol}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    btn.textContent = label;
  } catch { btn.textContent = "Could not load the image, try again"; }
  btn.disabled = false;
}

// X's share link cannot attach a picture, so Share also copies the receipt image to the clipboard:
// paste it (Cmd/Ctrl+V) in the post. The link preview (og:image) shows the same image once X reads it.
let imageBlob = null;
const loadImage = (r) => (imageBlob ??= fetch(imageUrl(r.sig)).then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.blob(); }));
async function share(r, el, e) {
  e.preventDefault();
  let copied = false;
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": loadImage(r) })]);
      copied = true;
    }
  } catch { /* fall through: open X with the link only */ }
  window.open(el.href, "_blank", "noopener");
  const note = document.getElementById("sharenote");
  note.hidden = false;
  note.textContent = copied ? "Image copied. In the X post, press Cmd+V (Ctrl+V on Windows) to attach it." : "Could not copy the image here. Use Download image, then attach it in the X post.";
}

// X shows the same image as the download through the og:image of the permalink.
function shareUrl(r) {
  const text = `${r.handle} called $${r.symbol} at ${usd(r.mcUsd)} MC. Receipt saved on Solana with Calltrace 🧾`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`${SITE}/r/${r.sig}`)}`;
}

(async () => {
  try {
    const res = await fetch(`${API}/receipts/${encodeURIComponent(sig)}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `error ${res.status}`);
    const r = body.receipt;
    document.title = `@${r.handle} · $${r.symbol} · Calltrace receipt`;
    $one.innerHTML = receiptCard(r, { big: true }) + saversHtml(body.savers);
    const ok = await verifyText(r);
    $tools.hidden = false;
    $tools.innerHTML = `${ok === true ? `<p class="rstatus ok">✓ The tweet text above matches the sha256 written in the memo on Solana.</p>` : ok === false ? `<p class="rstatus err">The kept text does not match the hash in the memo.</p>` : ""}
      <div class="rshare"><button class="btn btn-ghost btn-sm" id="png" type="button">Download image</button>
      <a class="btn btn-solid btn-sm" id="share" href="${shareUrl(r)}" target="_blank" rel="noopener">Share to X</a></div>
      <p class="rstatus ok" id="sharenote" hidden></p>`;
    const btn = document.getElementById("png");
    btn.addEventListener("click", () => download(r, btn));
    loadImage(r).catch(() => {});
    const sh = document.getElementById("share");
    sh.addEventListener("click", (e) => share(r, sh, e));
  } catch (err) { $one.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
})();
