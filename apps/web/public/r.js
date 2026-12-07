import { API, ATTRIBUTION, esc, saversHtml, memoTextHash, normaliseText, receiptCard, sha256Hex, short, usd, when } from "./receipts-lib.js";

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

// A shareable PNG of the receipt, drawn from the indexed data (not a screenshot of X).
async function receiptPng(r) {
  await document.fonts.ready;
  const W = 1200, H = 675, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(240, -60, 40, 240, -60, 760);
  grad.addColorStop(0, "rgba(141,198,63,.28)"); grad.addColorStop(1, "rgba(5,6,5,1)");
  g.fillStyle = "#050605"; g.fillRect(0, 0, W, H); g.fillStyle = grad; g.fillRect(0, 0, W, H);
  g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = 2; g.strokeRect(24, 24, W - 48, H - 48);
  const sans = '"Inter Tight", "Helvetica Neue", Arial, sans-serif', mono = '"JetBrains Mono", Menlo, monospace';
  g.fillStyle = "#A6E05A"; g.font = `500 22px ${mono}`; g.fillText("CALLTRACE · RECEIPT ON SOLANA", 64, 84);
  g.fillStyle = "#fff"; g.font = `400 56px ${sans}`; g.fillText(`@${r.handle}`, 64, 160);
  const w = g.measureText(`@${r.handle} `).width;
  g.fillStyle = "rgba(255,255,255,.55)"; g.fillText("called", 64 + w, 160);
  g.fillStyle = "#A6E05A"; g.fillText(`$${r.symbol}`, 64 + w + g.measureText("called ").width, 160);
  g.fillStyle = "rgba(255,255,255,.6)"; g.font = `500 20px ${mono}`; g.fillText("MC AT THE TWEET", 64, 222);
  g.fillStyle = "#fff"; g.font = `300 44px ${sans}`; g.fillText(usd(r.mcUsd), 300, 226);
  g.fillStyle = "rgba(255,255,255,.75)"; g.font = `400 24px ${sans}`;
  const words = (r.tweetText || "").replace(/\s+/g, " ").trim().split(" ");
  let line = "", y = 292, lines = 0;
  for (const word of words) {
    if (g.measureText(`${line} ${word}`).width > W - 160) { g.fillText(line, 80, y); y += 36; line = word; if (++lines === 6) { line = "…"; break; } }
    else line = line ? `${line} ${word}` : word;
  }
  if (line && lines < 7) g.fillText(line, 80, y);
  if (r.tweetText) { g.fillStyle = "#8DC63F"; g.fillRect(64, 266, 4, Math.min(y, 520) - 254); }
  g.fillStyle = "rgba(255,255,255,.6)"; g.font = `400 20px ${mono}`;
  g.fillText(`Tweeted ${when(r.tweetedAt)} · tweet ${r.tweetId}`, 64, H - 112);
  g.fillText(`Saved ${when(r.savedAt)} by ${short(r.saver)} · tx ${short(r.sig)}`, 64, H - 80);
  g.fillStyle = "rgba(255,255,255,.4)"; g.font = `400 18px ${mono}`;
  g.fillText("Market cap from CoinGecko data · Powered by CoinGecko API", 64, H - 48);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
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
      <button class="btn btn-ghost btn-sm" id="png" type="button">Download image</button>`;
    document.getElementById("png").addEventListener("click", async () => {
      const blob = await receiptPng(r);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `calltrace-receipt-${r.handle}-${r.symbol}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
  } catch (err) { $one.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
})();
