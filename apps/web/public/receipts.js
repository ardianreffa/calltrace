import { API, ATTRIBUTION, esc, linkCards, receiptCard } from "./receipts-lib.js";

const $grid = document.getElementById("grid");
const $handle = document.getElementById("handle");
const handle = (new URLSearchParams(location.search).get("handle") ?? "").replace(/^@/, "");
document.getElementById("attr").innerHTML = ATTRIBUTION;
linkCards($grid);

document.getElementById("filter").addEventListener("submit", (e) => {
  e.preventDefault();
  const h = $handle.value.trim().replace(/^@/, "");
  location.search = h ? `?handle=${encodeURIComponent(h)}` : "";
});

(async () => {
  const valid = /^[A-Za-z0-9_]{1,15}$/.test(handle);
  if (valid) {
    $handle.value = `@${handle}`;
    document.getElementById("clear").hidden = false;
    document.getElementById("title").textContent = `Receipts for @${handle}`;
  }
  try {
    const res = await fetch(`${API}/receipts${valid ? `?handle=${encodeURIComponent(handle)}` : ""}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `error ${res.status}`);
    const list = body.receipts ?? [];
    $grid.innerHTML = list.length
      ? list.map((r) => receiptCard(r)).join("")
      : `<p class="muted">No receipts yet${valid ? ` for @${esc(handle)}` : ""}. Install the extension, open a call on x.com and press <b>Save receipt</b> in the card's Details.</p>`;
  } catch (err) {
    $grid.innerHTML = `<p class="err">Could not load receipts: ${esc(err.message)}</p>`;
  }
})();
