// Chrome side panel: the same card as the floating one, docked beside X. The content script
// writes the pill the user picked (hover or click, in Sidebar mode) to chrome.storage.local
// ("panelReq"); this page reads it on load and on every change, and asks the background for data.

import { CARD_CSS, callLogHtml, escapeHtml, messageHtml } from "./card";
import { showFlash, tokenCardHtml, wireCardBody } from "./render";
import type { CallLogResult, ResolveResult, TweetSignals } from "./types";

export type PanelReq =
  | { kind: "token"; at: number; q: string; meta: { t?: number; tweetId?: string; handle?: string; ca?: string; multiCa?: boolean; cands?: string[]; flagged?: string[] }; signals: TweetSignals }
  | { kind: "calllog"; at: number; handle: string };

const style = document.createElement("style");
style.textContent = `${CARD_CSS}
  html,body{margin:0;height:100%;background:#050605}
  .card.sidebar{display:flex;position:static;width:100%;height:100vh;max-height:none;border:0;border-radius:0;box-shadow:none}
  .card.sidebar .pin,.card.sidebar .grip,.card.sidebar .zoom,.card.sidebar .resize{display:none}
  .card.sidebar .top,.card.sidebar .brand{cursor:default}
  .card.sidebar .msgcard{padding:16px}
  .card.sidebar>.foot{margin-top:auto}
  .card.sidebar .live+.foot{margin-top:0}
  .card.sidebar .live{margin-top:auto;padding:8px 16px;font-size:9px;color:rgba(255,255,255,.5);display:flex;align-items:center;gap:6px}
  .card.sidebar .live .dot{width:6px;height:6px;border-radius:50%;background:#A6E05A;box-shadow:0 0 6px rgba(166,224,90,.8)}
  .card.sidebar .live .dot.off{background:rgba(255,255,255,.35);box-shadow:none}`;
document.head.append(style);

const card = document.createElement("div");
card.className = "card open sidebar";
document.body.append(card);
card.innerHTML = messageHtml("Hover or click a TRACE pill on X. Its card shows up here.", false);

let detailsOpen = false;
let seq = 0;
let last: PanelReq | null = null;

// Live mode: while the panel is visible, the card's price, since-tweet % and caps refresh every
// 30s through the light /quote call; the full card (heavy parts, mostly cached) every 5 minutes.
const QUOTE_MS = 30_000;
const FULL_MS = 5 * 60_000;
let current: { res: Extract<ResolveResult, { ok: true }>; req: Extract<PanelReq, { kind: "token" }>; updatedAt: number; fullAt: number } | null = null;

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

async function show(req: PanelReq, flash = "", silent = false) {
  last = req;
  const my = ++seq;
  if (req.kind === "calllog") {
    card.classList.remove("expanded");
    card.innerHTML = messageHtml(`Loading call log for @${escapeHtml(req.handle)}…`, false);
    const r: CallLogResult = (await chrome.runtime.sendMessage({ type: "calllog", handle: req.handle }).catch((e) => ({ ok: false, error: String(e) }))) ?? { ok: false, error: "no answer" };
    if (my !== seq) return;
    current = null;
    card.innerHTML = r.ok ? callLogHtml(r, false) : messageHtml(`Could not load the call log: ${escapeHtml(r.error)}`, false);
    return;
  }
  if (!flash && !silent) { current = null; card.innerHTML = messageHtml(`Loading ${escapeHtml(req.q)}…`, false); }
  const m = req.meta;
  const res: ResolveResult = (await chrome.runtime
    .sendMessage({ type: "resolve", q: req.q, t: m.t, tweet: m.tweetId, handle: m.handle, ...(m.tweetId ? { signals: req.signals } : {}), ...(m.ca ? { ca: m.ca } : m.cands && m.cands.length > 1 ? { cands: m.cands, flagged: m.flagged ?? [] } : m.multiCa ? { multiCa: true } : {}) })
    .catch((e) => ({ ok: false, error: String(e) }))) ?? { ok: false, error: "no answer" };
  if (my !== seq) return;
  if (!res.ok) {
    if (silent && current) return; // a failed background refresh keeps the card as it is
    current = null;
    card.innerHTML = messageHtml(res.error === "not found" ? `No Solana pool found for ${escapeHtml(req.q)}` : `Could not load ${escapeHtml(req.q)}: ${escapeHtml(res.error)}`, false);
    return;
  }
  current = { res, req, updatedAt: Date.now(), fullAt: Date.now() };
  paint(flash);
}

function paint(flash = "") {
  if (!current) return;
  const { res, req } = current;
  const scroll = card.querySelector<HTMLElement>(".details")?.scrollTop ?? 0;
  card.innerHTML = tokenCardHtml(res, { pinned: false, detailsOpen, who: req.meta.handle, tweetTimeKnown: req.meta.t !== undefined, tweetId: req.meta.tweetId });
  card.classList.toggle("expanded", detailsOpen);
  const foot = card.querySelector(".foot");
  const live = document.createElement("div");
  live.className = "live mono";
  foot?.before(live);
  tickLive();
  const d = card.querySelector<HTMLElement>(".details");
  if (d) d.scrollTop = scroll;
  if (flash && !detailsOpen) setDetails(true);
  wireCardBody(card, res.pool.tokenAddress, { refresh: (note) => { if (last) void show(last, note); }, layout: () => {} });
  if (flash) showFlash(card, flash);
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
}

function tickLive() {
  const el = card.querySelector<HTMLElement>(".live");
  if (!el || !current) return;
  const paused = document.visibilityState !== "visible";
  el.innerHTML = `<span class="dot${paused ? " off" : ""}"></span>${paused ? "Paused" : "Live"} · updated ${ago(Date.now() - current.updatedAt)}`;
}

let refreshing = false;
async function refresh() {
  if (!current || refreshing || document.visibilityState !== "visible") return;
  // Never re-render under the user's typing (the "Add the tweet" form).
  if (card.contains(document.activeElement) && document.activeElement?.tagName === "INPUT") return;
  refreshing = true;
  const my = seq;
  try {
    if (Date.now() - current.fullAt >= FULL_MS) {
      await show(current.req, "", true);
      return;
    }
    const r = await chrome.runtime.sendMessage({ type: "quote", pool: current.res.pool.poolAddress, t: current.req.meta.t }).catch(() => null);
    if (my !== seq || !current || !r?.ok) return;
    current.res = { ...current.res, pool: { ...current.res.pool, ...r.pool }, ...(r.sinceTweet ? { sinceTweet: r.sinceTweet } : {}) };
    current.updatedAt = Date.now();
    paint();
  } finally {
    refreshing = false;
  }
}

setInterval(() => {
  tickLive();
  if (current && Date.now() - current.updatedAt >= QUOTE_MS) void refresh();
}, 1000);
document.addEventListener("visibilitychange", () => { tickLive(); if (document.visibilityState === "visible") void refresh(); });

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
