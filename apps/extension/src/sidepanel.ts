// Chrome side panel: the same card as the floating one, docked beside X. The content script
// writes the pill the user picked (hover or click, in Sidebar mode) to chrome.storage.local
// ("panelReq"); this page reads it on load and on every change, and asks the background for data.

import { CARD_CSS, callLogHtml, escapeHtml, messageHtml } from "./card";
import { showFlash, tokenCardHtml, wireCardBody } from "./render";
import type { CallLogResult, ResolveResult, TweetSignals } from "./types";

export type PanelReq =
  | { kind: "token"; at: number; q: string; meta: { t?: number; tweetId?: string; handle?: string; ca?: string; multiCa?: boolean }; signals: TweetSignals }
  | { kind: "calllog"; at: number; handle: string };

const style = document.createElement("style");
style.textContent = `${CARD_CSS}
  html,body{margin:0;height:100%;background:#050605}
  .card.sidebar{display:flex;position:static;width:100%;height:100vh;max-height:none;border:0;border-radius:0;box-shadow:none}
  .card.sidebar .pin,.card.sidebar .grip{display:none}
  .card.sidebar .top,.card.sidebar .brand{cursor:default}
  .card.sidebar .msgcard{padding:16px}
  .card.sidebar>.foot{margin-top:auto}`;
document.head.append(style);

const card = document.createElement("div");
card.className = "card open sidebar";
document.body.append(card);
card.innerHTML = messageHtml("Hover or click a TRACE pill on X. Its card shows up here.", false);

let detailsOpen = false;
let seq = 0;
let last: PanelReq | null = null;

function setDetails(open: boolean) {
  detailsOpen = open;
  card.classList.toggle("expanded", open);
  const b = card.querySelector<HTMLButtonElement>(".more");
  if (b) { b.textContent = open ? "Hide details ⌃" : "Details ⌄"; b.setAttribute("aria-expanded", String(open)); }
  void chrome.storage.local.set({ details: open });
}

card.addEventListener("click", (e) => {
  const t = e.target as Element | null;
  if (t?.closest(".more")) { e.preventDefault(); setDetails(!detailsOpen); return; }
  if (t?.closest(".info")) { e.preventDefault(); card.querySelector(".note")?.classList.toggle("show"); }
});

async function show(req: PanelReq, flash = "") {
  last = req;
  const my = ++seq;
  if (req.kind === "calllog") {
    card.classList.remove("expanded");
    card.innerHTML = messageHtml(`Loading call log for @${escapeHtml(req.handle)}…`, false);
    const r: CallLogResult = (await chrome.runtime.sendMessage({ type: "calllog", handle: req.handle }).catch((e) => ({ ok: false, error: String(e) }))) ?? { ok: false, error: "no answer" };
    if (my !== seq) return;
    card.innerHTML = r.ok ? callLogHtml(r, false) : messageHtml(`Could not load the call log: ${escapeHtml(r.error)}`, false);
    return;
  }
  if (!flash) card.innerHTML = messageHtml(`Loading ${escapeHtml(req.q)}…`, false);
  const m = req.meta;
  const res: ResolveResult = (await chrome.runtime
    .sendMessage({ type: "resolve", q: req.q, t: m.t, tweet: m.tweetId, handle: m.handle, ...(m.tweetId ? { signals: req.signals } : {}), ...(m.ca ? { ca: m.ca } : {}), ...(m.multiCa ? { multiCa: true } : {}) })
    .catch((e) => ({ ok: false, error: String(e) }))) ?? { ok: false, error: "no answer" };
  if (my !== seq) return;
  if (!res.ok) {
    card.innerHTML = messageHtml(res.error === "not found" ? `No Solana pool found for ${escapeHtml(req.q)}` : `Could not load ${escapeHtml(req.q)}: ${escapeHtml(res.error)}`, false);
    return;
  }
  card.innerHTML = tokenCardHtml(res, { pinned: false, detailsOpen, who: m.handle, tweetTimeKnown: m.t !== undefined });
  card.classList.toggle("expanded", detailsOpen);
  if (flash && !detailsOpen) setDetails(true);
  wireCardBody(card, res.pool.tokenAddress, { refresh: (note) => { if (last) void show(last, note); }, layout: () => {} });
  if (flash) showFlash(card, flash);
}

chrome.storage.local.get({ details: false, panelReq: null }).then((v) => {
  detailsOpen = v.details === true;
  const req = v.panelReq as PanelReq | null;
  // Only a recent pick: an old one from yesterday would be confusing on open.
  if (req && Date.now() - req.at < 10 * 60_000) void show(req);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.details) detailsOpen = changes.details.newValue === true;
  const req = changes.panelReq?.newValue as PanelReq | undefined;
  if (req) void show(req);
});
