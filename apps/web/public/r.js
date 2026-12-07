import { API, ATTRIBUTION, esc, receiptCard } from "./receipts-lib.js";
document.getElementById("attr").innerHTML = ATTRIBUTION;
const last = location.pathname.split("/").filter(Boolean).pop() ?? "";
const sig = new URLSearchParams(location.search).get("sig") || (/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(last) ? last : "");
const $one = document.getElementById("one");
(async () => {
  try {
    const res = await fetch(`${API}/receipts/${encodeURIComponent(sig)}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `error ${res.status}`);
    document.title = `@${body.receipt.handle} · $${body.receipt.symbol} · Calltrace receipt`;
    $one.innerHTML = receiptCard(body.receipt, { big: true });
  } catch (err) { $one.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
})();
  