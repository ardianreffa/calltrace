// Content script on x.com: marks cashtags / contract addresses and shows a hover card.
import { extractAddresses, extractCashtags, judgeAddresses } from "./extract";
import { shortDate } from "./format";
import { tokenCardHtml, wireCardBody, showFlash } from "./render";
import { CARD_CSS, pct, badgesHtml, callLogChipText, callLogHtml, brandHtml, callersHtml, chartHtml, detailsToggleHtml, earlierHtml, escapeHtml, exitLiquidityHtml, firstBuyersHtml, firstCallerHtml, footHtml, frontRunHtml, heroHtml, messageHtml, poolHtml, safetyHtml, statsHtml, tokenHtml } from "./card";
import type { CallLogResult, PillResult, ResolveResult, SightingItem, SubmitResult, TweetSignals } from "./types";

// One shadow-DOM host so X's CSS cannot touch the card.
const host = document.createElement("div");
host.style.cssText = "position:fixed;z-index:2147483647;top:0;left:0;pointer-events:none";
const shadow = host.attachShadow({ mode: "open" });
shadow.innerHTML = `<style>${CARD_CSS}</style><div class="card"></div>`;
document.documentElement.appendChild(host);
const card = shadow.querySelector(".card") as HTMLDivElement;

// Answers are kept for a minute only: the first-caller list grows as more tweets are seen,
// so an old cached answer would disagree with a fresh one for the next tweet.
const RESOLVE_TTL_MS = 60_000;
const resolved = new Map<string, { at: number; p: Promise<ResolveResult> }>();
let cardRequest = 0; // id of the newest card request; older answers are dropped
const TIMEOUT_MS = 10_000;

// Never hangs: a missing service worker, an invalidated extension context (extension reloaded
// but the tab was not) or a slow backend all end as { ok: false } with a readable reason.
// Only successful answers are cached, so a retry after fixing the cause works.
function resolve(q: string, meta: TweetMeta, signals: TweetSignals = {}): Promise<ResolveResult> {
  // After the extension is reloaded, content scripts left in open tabs lose chrome.runtime.
  if (!globalThis.chrome?.runtime?.id) {
    return Promise.resolve({ ok: false, error: "Calltrace was updated. Refresh this tab (Cmd+R)." });
  }
  const key = `${q}|${meta.tweetId ?? meta.t ?? ""}|${meta.ca ?? ""}|${meta.multiCa ? "m" : ""}|${(meta.cands ?? []).join(",")}`;
  const hit = resolved.get(key);
  if (hit && Date.now() - hit.at < RESOLVE_TTL_MS) return hit.p;
  const attempt = new Promise<ResolveResult>((done) => {
    const timer = setTimeout(() => done({ ok: false, error: "timeout: backend did not answer in 10s" }), TIMEOUT_MS);
    try {
      chrome.runtime
        .sendMessage({ type: "resolve", q, t: meta.t, tweet: meta.tweetId, handle: meta.handle, ...(meta.tweetId ? { signals } : {}), ...caFields(meta) })
        .then((r: ResolveResult | undefined) => done(r ?? { ok: false, error: "no answer from the extension background" }))
        .catch((e: unknown) => done({ ok: false, error: String(e) }))
        .finally(() => clearTimeout(timer));
    } catch (e) {
      clearTimeout(timer);
      done({ ok: false, error: `${String(e)} (reload this tab)` });
    }
  });
  resolved.set(key, { at: Date.now(), p: attempt });
  attempt.then((r) => { if (!r.ok) resolved.delete(key); });
  return attempt;
}


// Tweet time from the <time datetime> in the tweet that holds the pill, as unix seconds.
// X does not always wrap tweets in <article>, so walk up from the pill to the nearest ancestor that
// holds a <time datetime>. The nearest one is this tweet's own header, not a neighbour's.
// Tweet ids are snowflakes: the top bits are milliseconds since 2010-11-04 (Twitter's epoch).
function snowflakeToUnix(id: string): number | undefined {
  if (!/^\d{15,20}$/.test(id)) return undefined;
  const ms = Number((BigInt(id) >> 22n) + 1288834974657n);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

interface TweetMeta { t?: number; tweetId?: string; handle?: string; ca?: string; multiCa?: boolean; cands?: string[]; flagged?: string[] }

// The contract-address part of a request: the tweet's single CA, or all of its CAs (the backend
// picks among them by data), or "ambiguous" when the only CA is one the author calls fake.
function caFields(m: Pick<TweetMeta, "ca" | "multiCa" | "cands" | "flagged">): Record<string, unknown> {
  if (m.ca) return { ca: m.ca };
  if (m.cands && m.cands.length > 1) return { cands: m.cands, ...(m.flagged?.length ? { flagged: m.flagged } : {}) };
  return m.multiCa ? { multiCa: true } : {};
}

function caMeta(info: ReturnType<typeof tweetCaInfo>): Partial<TweetMeta> {
  if (info.ca) return { ca: info.ca };
  if (info.cands.length > 1) return { cands: info.cands, flagged: info.flagged };
  return info.multi ? { multiCa: true } : {};
}

// The tweet's own permalink: /<handle>/status/<id>. Prefer the one wrapping the <time> (the
// timestamp link in the header); otherwise the first status link in the container.
// A quoted tweet sits inside the quoting tweet (a div with role=link). Its links and time belong
// to the quoted tweet, so they never count for a pill outside it (and vice versa).
function foreignQuote(x: Element, pillEl: Element): boolean {
  const q = x.closest('div[role="link"]');
  return !!q && !q.contains(pillEl);
}

function metaIn(node: Element, pillEl: Element = node): TweetMeta | undefined {
  const links = [...node.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')].filter((a) => !foreignQuote(a, pillEl));
  // The permalink is the link around the tweet's time; photo/video/analytics links come last.
  const plain = (a: HTMLAnchorElement) => /^\/[A-Za-z0-9_]{1,15}\/status\/\d{15,20}\/?$/.test(a.getAttribute("href") ?? "");
  const link = links.find((a) => a.querySelector("time")) ?? links.find(plain) ?? links[0];
  const m = link?.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,20})/);
  const iso = [...node.querySelectorAll("time[datetime]")].find((t) => !foreignQuote(t, pillEl))?.getAttribute("datetime");
  const isoMs = iso ? Date.parse(iso) : NaN;
  if (m) return { tweetId: m[2], handle: m[1], t: snowflakeToUnix(m[2]) };
  if (Number.isFinite(isoMs)) return { t: Math.floor(isoMs / 1000) };
  return undefined;
}

// Walk up from the pill to the nearest container that holds this tweet's permalink or time.
// Stops at the tweet's own timeline cell and never searches the whole timeline.
// The contract address posted in the same tweet as a cashtag, if exactly one: the backend uses it
// for the cashtag when its symbol matches (a CA in the tweet beats a ticker lookup).
function tweetCa(anchor: Element): string | undefined {
  return tweetCaInfo(anchor).ca;
}

// The pill's own tweet text (a quoted tweet has its own), without our pills.
function ownTweetText(anchor: Element): string {
  const own = anchor.closest(TEXT_SELECTOR);
  if (own) return textWithoutPills(own);
  const box = anchor.closest("article");
  const t = box?.querySelector(TEXT_SELECTOR);
  return t ? textWithoutPills(t) : box?.textContent ?? "";
}

// With several addresses in a tweet, the one the tweet vouches for (✅ official vs ❌ fake);
// multi = the tweet has addresses but vouches for none (or only calls one fake), so the cashtag is ambiguous.
function tweetCaInfo(anchor: Element): { ca?: string; multi: boolean; cands: string[]; flagged: string[] } {
  const v = judgeAddresses(ownTweetText(anchor));
  const flagged = v.filter((x) => x.stance === "negative").map((x) => x.address);
  // One CA: it is the hint, unless the author calls it fake (then the cashtag stays ambiguous).
  if (v.length === 1) return flagged.length ? { multi: true, cands: [], flagged } : { ca: v[0].address, multi: false, cands: [], flagged };
  // Several: all go to the backend, which picks by data. The author's ✅/❌ are not trusted
  // (a FUD post can mark the real token as the fake one); they only appear as a note.
  return { multi: v.length > 1, cands: v.map((x) => x.address).slice(0, 4), flagged };
}

function tweetMeta(el: Element): TweetMeta {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 20; depth++, node = node.parentElement) {
    if (node === document.body || node.matches('main, [aria-label^="Timeline"], [data-testid="primaryColumn"]')) break;
    const meta = metaIn(node, el);
    if (meta) return meta;
    if (node.matches('[data-testid="cellInnerDiv"]')) break;
  }
  return {};
}

// Spam signals for the tweet holding the pill, read from the page. Each is left out when unclear.
function parseCount(s: string): number | undefined {
  const m = s.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*([KMB])?/i);
  if (!m) return undefined;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? "").toUpperCase() as "K" | "M" | "B"] ?? 1;
  return Math.round(Number(m[1]) * mult);
}

function normaliseText(text: string): string {
  return text.toLowerCase().replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
}

async function sha256Hex(text: string): Promise<string | undefined> {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

async function tweetSignals(anchor: Element): Promise<TweetSignals> {
  const out: TweetSignals = {};
  const textEl = anchor.closest(TEXT_SELECTOR);
  if (textEl) {
    // Text without our own pills, so the hash matches what the author wrote.
    const clone = textEl.cloneNode(true) as Element;
    clone.querySelectorAll("[data-calltrace]").forEach((n) => n.remove());
    const text = clone.textContent ?? "";
    out.tags = new Set((text.match(/\$[A-Za-z][A-Za-z0-9_]{0,14}\b/g) ?? []).map((t) => t.toUpperCase())).size;
    const norm = normaliseText(text);
    if (norm.length >= 8) out.th = await sha256Hex(norm);
  }
  const root = anchor.closest('article, [data-testid="cellInnerDiv"]');
  if (root) {
    out.reply = [...root.querySelectorAll("div, span")].some(
      (e) => !textEl?.contains(e) && /^Replying to @/.test((e.textContent ?? "").trim()) && e.children.length < 4,
    );
    const analytics = root.querySelector<HTMLAnchorElement>('a[href$="/analytics"]');
    const label = analytics?.getAttribute("aria-label") ?? analytics?.textContent ?? "";
    const views = label ? parseCount(label) : undefined;
    if (views !== undefined) out.views = views;
  }
  return out;
}


// Keeps the card fully on screen: beside the pill when it fits, otherwise to its left, and
// shifted up as far as needed for pills near the bottom. Taller than the screen = scrolls.
// Card size: free scale between MIN_SCALE and MAX_SCALE, from the top-left corner, so the layout
// inside stays the same and only the on-screen footprint changes. Two header buttons step it
// (smaller / bigger) and the grip in the bottom-right corner drags it. Remembered. Default 1.
const MIN_SCALE = 0.75;
const MAX_SCALE = 1.3;
// The header toggle jumps between normal (1) and big (MAX_SCALE); the corner grip goes anywhere.
const BIG_FROM = 1.15;
const GROW_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>`;
const SHRINK_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>`;
let cardScale = 1;
const scale = () => cardScale;
const clampScale = (v: number) => Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, v)) * 100) / 100;
const RESIZE_ICON = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M11 5L5 11M11 8.5L8.5 11"/></svg>`;
function applySize() {
  const s = scale();
  card.style.transformOrigin = "top left";
  card.style.transform = s === 1 ? "" : `scale(${s})`;
  card.style.maxHeight = `calc((100vh - 16px) / ${s})`;
  const big = s >= BIG_FROM;
  card.querySelectorAll<HTMLButtonElement>(".zoom").forEach((b) => {
    if (b.dataset.big === String(big)) return;
    b.dataset.big = String(big);
    b.innerHTML = big ? SHRINK_ICON : GROW_ICON;
    b.title = big ? "Smaller card" : "Bigger card";
    b.setAttribute("aria-label", b.title);
  });
  // The corner grip lives outside the rendered content, so a re-render never drops it.
  if (!card.querySelector(":scope > .resize")) {
    const g = document.createElement("div");
    g.className = "resize";
    g.title = "Drag to resize";
    g.innerHTML = RESIZE_ICON;
    card.append(g);
  }
}
try {
  chrome.storage?.local?.get?.({ cardScale: 1, cardSize: "M" })?.then?.((v: { cardScale?: number; cardSize?: string }) => {
    // v0.15.2 stored S / M / L; carry it over.
    const old = v.cardSize === "S" ? 0.82 : v.cardSize === "L" ? 1.15 : 1;
    cardScale = clampScale(typeof v.cardScale === "number" && v.cardScale !== 1 ? v.cardScale : old);
    applySize();
  })?.catch?.(() => {});
} catch { /* storage unavailable: 1 */ }
function setScale(v: number, save = true) {
  cardScale = clampScale(v);
  applySize();
  if (save) { try { chrome.storage?.local?.set?.({ cardScale }); } catch { /* ignore */ } }
  if (dragged) clampCard(); else if (lastAnchor) placeCard(lastAnchor);
}

function placeCard(anchor: Element) {
  // X re-renders tweets and can drop our pill: keep the card where it is instead of jumping.
  if (!anchor.isConnected && card.style.top) return;
  if (dragged) { clampCard(); return; } // the user moved it: leave it where they put it
  applySize();
  const r = anchor.getBoundingClientRect();
  const w = (card.offsetWidth || 300) * scale();
  const h = (card.offsetHeight || 200) * scale();
  const right = r.right + 8;
  const left = right + w <= innerWidth - 8 ? right : Math.max(8, r.left - 8 - w);
  const top = Math.max(8, Math.min(r.top - 8, innerHeight - 8 - h));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

let lastAnchor: Element | null = null;

// Drag the card by its header (the CALLTRACE row). A dragged card is pinned and stays where it
// was dropped until it closes or another pill is opened.
let dragged = false;
let drag: { dx: number; dy: number; id: number } | null = null;

function clampCard() {
  const w = (card.offsetWidth || 300) * scale();
  const h = (card.offsetHeight || 200) * scale();
  const left = Math.max(8, Math.min(parseFloat(card.style.left) || 8, innerWidth - 8 - w));
  const top = Math.max(8, Math.min(parseFloat(card.style.top) || 8, innerHeight - 8 - Math.min(h, innerHeight - 16)));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

// Corner grip: drag right/down to grow, left/up to shrink, within the scale limits.
let resizing: { x: number; y: number; s: number; w: number; h: number; id: number } | null = null;
card.addEventListener("pointerdown", (e) => {
  const t = e.target as Element | null;
  if (e.button !== 0 || !t?.closest(".resize")) return;
  e.preventDefault();
  e.stopPropagation();
  if (!pinned) pinCard();
  syncPinButton();
  resizing = { x: e.clientX, y: e.clientY, s: cardScale, w: card.offsetWidth * cardScale, h: Math.min(card.offsetHeight * cardScale, innerHeight), id: e.pointerId };
  card.setPointerCapture?.(e.pointerId);
});
card.addEventListener("pointermove", (e) => {
  if (!resizing || e.pointerId !== resizing.id) return;
  const fx = (resizing.w + (e.clientX - resizing.x)) / resizing.w;
  const fy = (resizing.h + (e.clientY - resizing.y)) / resizing.h;
  dragged = true; // keep it where it is while it grows
  setScale(resizing.s * Math.max(fx, fy), false);
});
const endResize = (e: PointerEvent) => {
  if (!resizing || e.pointerId !== resizing.id) return;
  card.releasePointerCapture?.(e.pointerId);
  resizing = null;
  try { chrome.storage?.local?.set?.({ cardScale }); } catch { /* ignore */ }
};
card.addEventListener("pointerup", endResize);
card.addEventListener("pointercancel", endResize);

card.addEventListener("pointerdown", (e) => {
  const t = e.target as Element | null;
  // The whole header (brand row, token name and price, or the Call Log title) drags the card,
  // so nobody has to aim at the small grip. Buttons, links and inputs inside it still click.
  if (e.button !== 0 || !t?.closest(".top, .brand") || t.closest("button, a, input, .amb")) return;
  e.preventDefault();
  const r = card.getBoundingClientRect();
  drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
  card.setPointerCapture?.(e.pointerId);
  card.classList.add("dragging");
});
card.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!dragged) { dragged = true; if (!pinned) pinCard(); syncPinButton(); }
  card.style.left = `${e.clientX - drag.dx}px`;
  card.style.top = `${e.clientY - drag.dy}px`;
  clampCard();
});
const endDrag = (e: PointerEvent) => {
  if (!drag || e.pointerId !== drag.id) return;
  card.releasePointerCapture?.(e.pointerId);
  drag = null;
  card.classList.remove("dragging");
};
card.addEventListener("pointerup", endDrag);
card.addEventListener("pointercancel", endDrag);
addEventListener("resize", () => { if (dragged && card.classList.contains("open")) clampCard(); });

// "Details" open/closed is remembered across cards and browser restarts.
let detailsOpen = false;
try {
  chrome.storage?.local?.get?.("details")?.then?.((v: Record<string, unknown>) => { detailsOpen = v?.details === true; })?.catch?.(() => {});
} catch { /* storage unavailable */ }

function setDetails(open: boolean) {
  detailsOpen = open;
  card.classList.toggle("expanded", open);
  const b = card.querySelector<HTMLButtonElement>(".more");
  if (b) { b.textContent = open ? "Hide details ⌃" : "Details ⌄"; b.setAttribute("aria-expanded", String(open)); }
  try { chrome.storage?.local?.set?.({ details: open }); } catch { /* ignore */ }
  if (lastAnchor) placeCard(lastAnchor);
}

// Clicks inside the card that survive re-renders: the Details toggle and the ⓘ note.
card.addEventListener("click", (e) => {
  const t = e.target as Element | null;
  if (t?.closest(".more")) { e.preventDefault(); e.stopPropagation(); setDetails(!detailsOpen); return; }
  if (t?.closest(".zoom")) { e.preventDefault(); e.stopPropagation(); setScale(cardScale >= BIG_FROM ? 1 : MAX_SCALE); return; }
  if (t?.closest(".info")) { e.preventDefault(); e.stopPropagation(); card.querySelector(".note")?.classList.toggle("show"); }
});

async function showCard(q: string, anchor: Element, refresh = false, flash = "") {
  lastAnchor = anchor;
  if (!refresh) dragged = false;
  // A refresh (after adding a tweet) keeps the current content, so the card does not shrink
  // under the mouse and close itself.
  if (!refresh) card.innerHTML = messageHtml(`Loading ${escapeHtml(q)}…`, pinned);
  card.classList.add("open");
  placeCard(anchor);
  const req = ++cardRequest;
  const meta: TweetMeta = { ...tweetMeta(anchor), ...(q.startsWith("$") ? caMeta(tweetCaInfo(anchor)) : {}) };
  document.querySelectorAll("[data-ct-active]").forEach((p) => p.removeAttribute("data-ct-active"));
  (anchor as HTMLElement).dataset.ctActive = "1";
  const t = meta.t;
  const res = await resolve(q, meta, meta.tweetId ? await tweetSignals(anchor) : {});
  // A slower answer for a pill hovered earlier must not replace the card of the current one.
  if (req !== cardRequest || !card.classList.contains("open")) return;
  if (!res.ok) {
    const msg = res.error === "not found" ? `No Solana pool found for ${escapeHtml(q)}` : `Could not load ${escapeHtml(q)}: ${escapeHtml(res.error)}`;
    card.innerHTML = messageHtml(msg, pinned);
    wirePin();
    placeCard(anchor);
    return;
  }
  const p = res.pool;
  const st = res.sinceTweet ?? null;
  card.innerHTML = tokenCardHtml(res, { pinned, detailsOpen, who: meta.handle, tweetTimeKnown: t !== undefined, tweetId: meta.tweetId });
  card.classList.toggle("expanded", detailsOpen);
  // The hover has the full answer: give the pill its label (and the exit share) right away.
  const ex = res.exitLiquidity ?? null;
  if (anchor instanceof HTMLElement && isPill(anchor) && !anchor.dataset.labelKey) { const k = pillKey(anchor); if (k) anchor.dataset.labelKey = k; }
  if (anchor instanceof HTMLElement && isPill(anchor)) {
    if (res.ambiguous) setPillLabel(anchor, null, null, true); // an unverified match must not label the tweet
    else setPillLabel(anchor, st?.changePct ?? null, ex && ex.wallets >= 5 ? ex.atLossPct : null);
  }
  // A pending "Add the tweet" result lives in Details: open it so the user sees it.
  if (flash && !detailsOpen) setDetails(true);
  wirePin();
  wireCardBody(card, p.tokenAddress, {
    refresh: (note) => { resolved.clear(); pinCard(); showCard(q, anchor, true, note); },
    layout: () => placeCard(lastAnchor ?? card),
  });
  if (flash) showFlash(card, flash);
  placeCard(anchor);
}

// Token logo from CoinGecko, or a circle with the first letter when there is none or it fails to load.


let hideTimer: number | undefined;


// Time since pool launch only means something for young tokens; older ones show the tweet date.
const YOUNG_POOL_MINS = 30 * 1440;


// "Who called it first": the earliest credible callers (spam filtered), where this tweet sits,
// and the raw first mention when a filtered post came before them.

// "Someone called this earlier?": paste a tweet link; the backend checks it on X (oEmbed).

// Front-run check for the tweet's author. Worded as an indication, always with evidence links.

// Hover intent: the card closes 300ms after the mouse leaves both pill and card, never while
// the mouse is over the card, while its input has focus, or while it is pinned (pill clicked).
// A pinned card closes on Esc or a click outside it.
const CLOSE_DELAY_MS = 300;
let pinned = false;

function closeCard() {
  clearTimeout(hideTimer);
  pinned = false;
  dragged = false;
  card.classList.remove("open", "pinned");
}

function cardBusy(): boolean {
  return pinned || card.matches(":hover") || (shadow.activeElement !== null && card.contains(shadow.activeElement));
}

function hideCard() {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => { if (!cardBusy()) closeCard(); }, CLOSE_DELAY_MS);
}

// The pin button in the brand row toggles the pinned state.
function wirePin() {
  card.querySelector<HTMLButtonElement>(".pin")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (pinned) { pinned = false; card.classList.remove("pinned"); } else pinCard();
    const b = e.currentTarget as HTMLButtonElement;
    b.setAttribute("aria-label", pinned ? "Unpin card" : "Pin card");
  });
}

function syncPinButton() {
  card.querySelector(".pin")?.setAttribute("aria-label", pinned ? "Unpin card" : "Pin card");
}

function pinCard() {
  pinned = true;
  card.classList.add("pinned");
}

document.addEventListener("keydown", (e) => { if (e.key === "Escape" && card.classList.contains("open")) closeCard(); }, true);
document.addEventListener("pointerdown", (e) => {
  if (!card.classList.contains("open")) return;
  const path = e.composedPath();
  if (path.includes(host) || path.some((n) => isPill(n as Element) || (n as HTMLElement)?.dataset?.calltrace === "calllog")) return;
  closeCard();
}, true);
card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
card.addEventListener("focusout", () => hideCard());
// Typing in the card (the "add earlier tweet" box) must not reach X's keyboard shortcuts
// (l = like, t = repost, j/k = move): stop key events inside the shadow root.
for (const type of ["keydown", "keypress", "keyup"]) card.addEventListener(type, (e) => e.stopPropagation());
card.addEventListener("mouseleave", hideCard);

// X shows its own price card when hovering a cashtag, so Calltrace never binds to the cashtag
// itself. It adds a small "CT" pill right after it; the pill opens our card.
function pill(q: string): HTMLElement {
  const el = document.createElement("span");
  el.title = "Calltrace: check this token. Powered by CoinGecko API.";
  el.dataset.calltrace = "pill";
  el.innerHTML = PILL_ICON;
  el.append("TRACE");
  el.dataset.q = q;
  pillSeen.observe(el);
  el.style.cssText =
    "display:inline-flex;align-items:center;gap:4px;margin:0 2px 0 4px;padding:1px 5px 1px 2px;border-radius:5px;vertical-align:middle;" +
    "background:#050605;border:1px solid rgba(141,198,63,.6);box-shadow:0 0 12px rgba(141,198,63,.35);color:#fff;cursor:pointer;user-select:none;" +
    "font:500 10px/14px 'CT JetBrains Mono','JetBrains Mono',ui-monospace,Menlo,monospace;letter-spacing:.06em";
  const open = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    if (viewMode === "sidebar") { sidebarPick(q, el, e.type === "click"); return; }
    clearTimeout(hideTimer);
    const same = lastAnchor === el && card.classList.contains("open");
    if (e.type === "click") pinCard();
    if (same) return; // already showing this pill: do not reload it
    if (e.type === "mouseenter" && pinned) return; // a pinned card stays until Esc or outside click
    if (e.type === "mouseenter") { pinned = false; card.classList.remove("pinned"); }
    showCard(q, el);
  };
  el.addEventListener("mouseenter", open);
  el.addEventListener("click", open);
  el.addEventListener("mouseleave", () => { clearTimeout(panelDwell); hideCard(); });
  return el;
}

// Card view: "hover" = the floating card (default), "sidebar" = Chrome's side panel. Chosen in
// the popup; read live. In Sidebar mode a hover (after a short dwell) or a click updates the
// panel, and a click also opens it.
let viewMode: "hover" | "sidebar" = "hover";
try {
  chrome.storage?.local?.get?.({ view: "hover" })?.then?.((v: { view?: string }) => { viewMode = v.view === "sidebar" ? "sidebar" : "hover"; })?.catch?.(() => {});
  chrome.storage?.onChanged?.addListener?.((changes: Record<string, { newValue?: unknown }>) => {
    if ("view" in changes) { viewMode = changes.view.newValue === "sidebar" ? "sidebar" : "hover"; if (viewMode === "sidebar") closeCard(); }
  });
} catch { /* storage unavailable: hover mode */ }

let panelDwell: ReturnType<typeof setTimeout> | undefined;
let panelPill: Element | null = null;

function openPanel(onFail: () => void) {
  // Must run inside the click (a user gesture), before any await.
  try {
    if (!extensionAlive()) return onFail();
    chrome.runtime.sendMessage({ type: "panel:open" })
      .then((r: { ok?: boolean } | undefined) => { if (!r?.ok) onFail(); })
      .catch(onFail);
  } catch { onFail(); }
}

function sidebarPick(q: string, el: HTMLElement, click: boolean) {
  clearTimeout(panelDwell);
  if (click) openPanel(() => { pinCard(); void showCard(q, el); }); // no side panel here: floating card instead
  const send = async () => {
    if (panelPill === el && !click) return;
    panelPill = el;
    document.querySelectorAll("[data-ct-active]").forEach((p) => p.removeAttribute("data-ct-active"));
    el.dataset.ctActive = "1";
    const meta: TweetMeta = { ...tweetMeta(el), ...(q.startsWith("$") ? caMeta(tweetCaInfo(el)) : {}) };
    const signals = meta.tweetId ? await tweetSignals(el) : {};
    try { if (extensionAlive()) await chrome.storage.local.set({ panelReq: { kind: "token", at: Date.now(), q, meta, signals } }); } catch { /* reloaded */ }
  };
  if (click) void send(); else panelDwell = setTimeout(() => void send(), 250);
}

// Pill label: "TRACE · −92% · 87% at loss", so the tweet tells its story without a hover. Loaded
// lazily for pills on screen, two lookups at a time. One lookup per tweet + token: the answer is
// applied to every pill with the same key (a tweet can name $SUZY twice), and kept for pills that
// appear later. A slow answer is retried; a ticker with several tokens shows "?".
type PillLabel = { changePct: number | null; atLossPct: number | null; ambiguous?: boolean };
const pillLabels = new Map<string, PillLabel>();
const pillQueue: string[] = [];
const pillQueued = new Set<string>();
const pillTries = new Map<string, number>();
let pillBusy = 0;
let pillPausedUntil = 0;
const PILL_RETRY_MS = 4000;
const PILL_MAX_TRIES = 4;

function pillsFor(key: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-calltrace="pill"]')].filter((p) => p.dataset.labelKey === key);
}

function paintPill(el: HTMLElement, l: PillLabel) {
  let label = el.querySelector<HTMLElement>("[data-ct-label]");
  const make = () => {
    const span = document.createElement("span");
    span.dataset.ctLabel = "1";
    el.append(span);
    return span;
  };
  if (l.changePct === null || !Number.isFinite(l.changePct)) {
    if (!l.ambiguous) { label?.remove(); return; }
    label ??= make();
    delete label.dataset.loading;
    label.innerHTML = `<span style="opacity:.5">·</span> <span style="color:#F5B83D">?</span>`;
    el.title = "Calltrace: several tokens use this ticker and the tweet has no contract address. Hover to see the best match. Powered by CoinGecko API.";
    return;
  }
  label ??= make();
  delete label.dataset.loading;
  const c = l.changePct;
  const color = c < 0 ? "#FF8A75" : "#A6E05A";
  const loss = l.atLossPct !== null && l.atLossPct !== undefined ? ` · ${l.atLossPct}% at loss` : "";
  label.innerHTML = `<span style="opacity:.5">·</span> <span style="color:${color}">${pct(c)}</span>${loss ? `<span style="color:rgba(255,255,255,.75)">${loss}</span>` : ""}`;
  el.title = `Calltrace: ${pct(c)} since this tweet${loss ? `, ${l.atLossPct}% of wallets that bought after it are at a loss` : ""}. Hover for details. Powered by CoinGecko API.`;
}

// Stores the label for the pill's key and paints every pill with that key.
function setPillLabel(el: HTMLElement, changePct: number | null, atLossPct: number | null, ambiguous = false) {
  const key = el.dataset.labelKey;
  if (!key) { paintPill(el, { changePct, atLossPct, ambiguous }); return; }
  // Pills of the same tweet that were never on screen have no key yet: give them theirs.
  const box = el.closest("article") ?? el.closest('[data-testid="cellInnerDiv"]');
  box?.querySelectorAll<HTMLElement>('[data-calltrace="pill"]').forEach((p) => { if (!p.dataset.labelKey) { const k = pillKey(p); if (k) p.dataset.labelKey = k; } });
  const old = pillLabels.get(key);
  const next: PillLabel = { changePct: changePct ?? old?.changePct ?? null, atLossPct: atLossPct ?? old?.atLossPct ?? null, ambiguous: changePct === null && (ambiguous || !!old?.ambiguous) };
  pillLabels.set(key, next);
  for (const p of new Set([el, ...pillsFor(key)])) paintPill(p, next);
}

function pillKey(el: HTMLElement): string | undefined {
  const q = el.dataset.q;
  const meta = tweetMeta(el);
  if (!q || !meta.tweetId) return undefined;
  const info = q.startsWith("$") ? tweetCaInfo(el) : { multi: false, cands: [] as string[], flagged: [] as string[] };
  return `${q.toLowerCase()}|${meta.tweetId}|${info.ca ?? (info.cands.length > 1 ? `m:${info.cands.join(",")}` : info.multi ? "multi" : "")}|${meta.handle ?? ""}`;
}

// While a label loads, the pill shows a dim "· …" so it is clear the number is on its way.
function markLoading(key: string) {
  for (const el of pillsFor(key)) {
    if (el.querySelector("[data-ct-label]")) continue;
    const span = document.createElement("span");
    span.dataset.ctLabel = "1";
    span.dataset.loading = "1";
    span.innerHTML = '<span style="opacity:.35">· …</span>';
    el.append(span);
  }
}

function clearLoading(key: string) {
  for (const el of pillsFor(key)) el.querySelector('[data-ct-label][data-loading]')?.remove();
}

function queuePill(key: string) {
  markLoading(key);
  if (pillQueued.has(key)) return;
  pillQueued.add(key);
  pillQueue.push(key);
}

// Four lookups at a time: a tweet listing 15 tickers fills in a few seconds, well under the
// backend's per-minute pill limit.
const PILL_PARALLEL = 4;

function retryPill(key: string) {
  const n = (pillTries.get(key) ?? 0) + 1;
  pillTries.set(key, n);
  if (n >= PILL_MAX_TRIES) { clearLoading(key); return; }
  setTimeout(() => { queuePill(key); pumpPills(); }, PILL_RETRY_MS * n);
}

function pumpPills() {
  while (pillBusy < PILL_PARALLEL && pillQueue.length && Date.now() >= pillPausedUntil) {
    const key = pillQueue.shift()!;
    pillQueued.delete(key);
    const known = pillLabels.get(key);
    const els = pillsFor(key);
    if (known) { for (const el of els) paintPill(el, known); continue; }
    if (!els.length) continue; // scrolled away and dropped by X; it is queued again when seen
    const [, tweet, ca, handle] = key.split("|");
    const q = els[0].dataset.q ?? key.split("|")[0];
    pillBusy++;
    Promise.resolve()
      .then(() => (extensionAlive() ? globalThis.chrome.runtime.sendMessage({ type: "pill", q, tweet, ...(q.startsWith("$") ? caFields(caMeta(tweetCaInfo(els[0]))) : {}), ...(handle ? { handle } : {}) }) : undefined))
      .then((r: PillResult | undefined) => {
        const now = pillsFor(key);
        if (!r) return;
        if (!r.ok) {
          if (/rate limited/i.test(r.error)) { pillPausedUntil = Date.now() + 60_000; setTimeout(pumpPills, 60_000); }
          retryPill(key);
          return;
        }
        if (r.pending) { retryPill(key); return; } // backend still loading: ask again shortly
        const target = now[0] ?? els[0];
        target.dataset.labelKey = key;
        setPillLabel(target, r.changePct, r.atLossPct, !!r.ambiguous);
        if (r.changePct === null) pillLabels.set(key, { changePct: null, atLossPct: null, ambiguous: !!r.ambiguous });
      })
      .catch(() => { /* extension reloaded: leave the pill plain */ })
      .finally(() => { pillBusy--; pumpPills(); });
  }
}

// A pill whose tweet is not fully in place yet (no permalink) is looked at again a bit later.
function keyPill(el: HTMLElement, attempt = 0) {
  if (!el.isConnected) return;
  const key = pillKey(el);
  if (!key) {
    if (attempt < 3) setTimeout(() => keyPill(el, attempt + 1), 800 * (attempt + 1));
    return;
  }
  el.dataset.labelKey = key;
  const known = pillLabels.get(key);
  if (known) paintPill(el, known);
  else queuePill(key);
  pumpPills();
}

const pillSeen: { observe(el: Element): void } = typeof IntersectionObserver === "undefined"
  ? { observe() {} }
  : new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        (pillSeen as IntersectionObserver).unobserve(el);
        keyPill(el);
      }
    }, { rootMargin: "200px 0px" });

const PILL_ICON = `<span style="width:14px;height:14px;border-radius:3px;background:#8DC63F;display:inline-flex;align-items:center;justify-content:center"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#050605" stroke-width="3.6" stroke-linecap="round"><path d="M16.6 7.4A6.2 6.2 0 1 0 16.6 16.6"/></svg></span>`;

// Fonts ship with the extension (x.com's CSP blocks font CDNs). Loaded from bytes through the
// FontFace API, which page CSP does not block; the card falls back to system fonts meanwhile.
function loadFonts() {
  const files: [string, string, string][] = [
    ["CT Inter Tight", "300", "inter-tight-latin-300-normal.woff2"],
    ["CT Inter Tight", "400", "inter-tight-latin-400-normal.woff2"],
    ["CT Inter Tight", "500", "inter-tight-latin-500-normal.woff2"],
    ["CT JetBrains Mono", "400", "jetbrains-mono-latin-400-normal.woff2"],
    ["CT JetBrains Mono", "500", "jetbrains-mono-latin-500-normal.woff2"],
  ];
  if (!globalThis.chrome?.runtime?.getURL || typeof FontFace === "undefined") return;
  for (const [family, weight, file] of files) {
    fetch(chrome.runtime.getURL(`fonts/${file}`))
      .then((r) => r.arrayBuffer())
      .then((buf) => new FontFace(family, buf, { weight }).load())
      .then((face) => document.fonts.add(face))
      .catch(() => { /* system fonts */ });
  }
}
loadFonts();

const isPill = (n: Element | null) => (n as HTMLElement | null)?.dataset?.calltrace === "pill";

// Idempotent: safe to run on every mutation. X re-renders tweet text often and can drop our
// pills, so each pass re-adds any that are missing instead of remembering what was seen.
const CASHTAG_TEXT = /^\$[A-Za-z][A-Za-z0-9_]{0,14}$/;
// Tweet text containers. X has used data-testid="tweetText"; div[lang] inside an article is a fallback.
const TEXT_SELECTOR = '[data-testid="tweetText"], article div[lang]';

const stats: Record<string, number | string> & { scans: number; textBlocks: number; cashtagPills: number; caPills: number; sightingsQueued: number; sightingsSent: number; sightingsRecorded: number } = { callLog: "", scans: 0, textBlocks: 0, cashtagPills: 0, caPills: 0, sightingsQueued: 0, sightingsSent: 0, sightingsRecorded: 0 };

// Passive sighting: every cashtag tweet that scrolls past (feed, search, profile) is sent in
// batches, so the first-caller history grows without anyone hovering. Only public data is sent:
// tweet id, handle, the cashtags or address, and the spam signals. Can be turned off in the popup.
const SIGHT_FLUSH_MS = 2500;
const SIGHT_BATCH = 20;
const sightSeen = new Set<string>();
const sightQueue: SightingItem[] = [];
let sightTimer: ReturnType<typeof setTimeout> | undefined;
let sightingOn = true;
try {
  chrome.storage?.local?.get({ sighting: true }).then((v: { sighting?: boolean }) => { sightingOn = v.sighting !== false; }).catch(() => {});
  chrome.storage?.onChanged?.addListener((changes: Record<string, { newValue?: unknown }>) => {
    if ("sighting" in changes) sightingOn = changes.sighting.newValue !== false;
  });
} catch { /* storage unavailable: keep the default */ }

function flushSightings() {
  sightTimer = undefined;
  const items = sightQueue.splice(0, SIGHT_BATCH);
  if (!items.length || !globalThis.chrome?.runtime?.id) return;
  stats.sightingsSent += items.length;
  try {
    if (!extensionAlive()) return;
    chrome.runtime.sendMessage({ type: "sightings", items })
      .then((r: { ok?: boolean; recorded?: number } | undefined) => { if (r?.ok) stats.sightingsRecorded += r.recorded ?? 0; })
      .catch(() => {});
  } catch { /* extension reloaded under this tab */ }
  if (sightQueue.length) sightTimer = setTimeout(flushSightings, SIGHT_FLUSH_MS);
}

function textWithoutPills(textEl: Element): string {
  const clone = textEl.cloneNode(true) as Element;
  clone.querySelectorAll("[data-calltrace]").forEach((n) => n.parentNode?.removeChild(n));
  return clone.textContent ?? "";
}

async function queueSighting(textEl: HTMLElement) {
  if (!sightingOn) return;
  const meta = tweetMeta(textEl);
  if (!meta.tweetId || !meta.handle || sightSeen.has(meta.tweetId)) return;
  const text = textWithoutPills(textEl);
  const tags = [...new Set(extractCashtags(text).map((t) => t.toUpperCase()))].map((t) => `$${t}`);
  // Several addresses: only the one the tweet vouches for; none chosen = nothing safe to record.
  const addrs = extractAddresses(text);
  // Several CAs, or one the author calls fake: no safe pairing for the cashtags, record nothing.
  const picked = addrs.length === 1 && !judgeAddresses(text).some((x) => x.stance === "negative") ? addrs[0] : undefined;
  if (addrs.length > 0 && !picked) return;
  const qs = [...(picked ? [picked] : []), ...tags].slice(0, 3);
  if (!qs.length) return;
  sightSeen.add(meta.tweetId);
  sightQueue.push({ tweet: meta.tweetId, handle: meta.handle, qs, signals: await tweetSignals(textEl) });
  stats.sightingsQueued++;
  if (sightQueue.length >= SIGHT_BATCH) { clearTimeout(sightTimer); flushSightings(); }
  else if (!sightTimer) sightTimer = setTimeout(flushSightings, SIGHT_FLUSH_MS);
}

// Idempotent: safe to run on every mutation. X re-renders tweet text often and can drop our
// pills, so each pass re-adds any that are missing instead of remembering what was seen.
function scanTweetText(textEl: HTMLElement) {
  // A cashtag is any link whose whole text is "$TICKER", whatever its href looks like.
  // Also covers cashtags rendered as a span or role="link" instead of an <a>: take the innermost
  // element whose whole text is "$TICKER" and anchor the pill after its link wrapper if any.
  textEl.querySelectorAll<HTMLElement>("a, span, [role='link']").forEach((el) => {
    if (el.dataset.calltrace || el.querySelector("[data-calltrace]")) return;
    const text = (el.textContent ?? "").trim();
    if (!CASHTAG_TEXT.test(text)) return;
    const inner = [...el.querySelectorAll<HTMLElement>("*")].some((c) => !c.dataset.calltrace && (c.textContent ?? "").trim() === text);
    if (inner) return; // a child carries the same text; handle the innermost one only
    const target = linkWrapper(el, text);
    if (!textEl.contains(target) || isPill(target.nextElementSibling)) return;
    const tag = extractCashtags(text)[0];
    if (tag) { target.after(pill(`$${tag}`)); stats.cashtagPills++; }
  });
  // One pill per token per tweet: when the tweet has a cashtag pill, that pill already uses the
  // tweet's CA (backend "ca" hint), so no second pill for the address.
  const hasCashtagPill = !!textEl.querySelector('[data-calltrace="pill"]:not([data-kind="ca"])');
  const caPill = textEl.querySelector<HTMLElement>('[data-calltrace="pill"][data-kind="ca"]');
  const allCas = extractAddresses(textWithoutPills(textEl));
  if (allCas.length > 1) {
    // Several addresses ("✅ official" next to "❌ fake"): each one gets its own pill, inline.
    for (const ca of allCas) {
      if ([...textEl.querySelectorAll<HTMLElement>('[data-calltrace="pill"][data-kind="ca"]')].some((p) => p.dataset.q === ca)) continue;
      const el = pill(ca);
      el.dataset.kind = "ca";
      insertAfterText(textEl, ca, el);
      stats.caPills++;
    }
    return;
  }
  if (hasCashtagPill) {
    if (caPill) caPill.parentNode?.removeChild(caPill);
    return;
  }
  // Contract addresses are plain text: one pill at the end of the tweet text.
  if (!caPill) {
    const ca = extractAddresses(textEl.textContent ?? "")[0];
    if (ca) {
      const el = pill(ca);
      el.dataset.kind = "ca";
      textEl.append(el);
      stats.caPills++;
    }
  }
}

// Puts el right after the first text occurrence of needle inside root (else at the end).
function insertAfterText(root: Element, needle: string, el: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (n.parentElement?.closest("[data-calltrace]")) continue;
    const i = n.data.indexOf(needle);
    if (i < 0) continue;
    const rest = n.splitText(i + needle.length);
    rest.parentNode?.insertBefore(el, rest);
    return;
  }
  root.append(el);
}

// After the extension is reloaded, this (old) content script keeps running in open tabs but can
// no longer reach the extension: stop quietly instead of throwing "context invalidated".
function extensionAlive(): boolean {
  try { return !!globalThis.chrome?.runtime?.id; } catch { return false; }
}

// Call Log chip on a profile header: the Solana calls this handle made that Calltrace has seen.
// Hidden when there are none. Click opens the list in the card (pinned).
const callLogs = new Map<string, { at: number; p: Promise<CallLogResult> }>();
function loadCallLog(handle: string, fresh = false): Promise<CallLogResult> {
  const key = handle.toLowerCase();
  const hit = callLogs.get(key);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit.p;
  const p: Promise<CallLogResult> = Promise.resolve()
    .then(() => (extensionAlive() ? globalThis.chrome.runtime.sendMessage({ type: "calllog", handle }) : undefined))
    .then((r: CallLogResult | undefined) => r ?? { ok: false as const, error: "no answer" })
    .catch((e) => ({ ok: false as const, error: String(e) }));
  callLogs.set(key, { at: Date.now(), p });
  return p;
}

// The profile header's "@handle" line. X's test ids change over time, so try the known ones, then
// fall back to the "@handle" text that sits outside any tweet in the main column.
let profileMiss = "";
function profileHandle(): { handle: string; anchor: HTMLElement } | null {
  const seg = location.pathname.split("/")[1] ?? "";
  if (!/^[A-Za-z0-9_]{1,15}$/.test(seg) || RESERVED_PATHS.has(seg.toLowerCase())) return null;
  const at = `@${seg.toLowerCase()}`;
  const col = document.querySelector<HTMLElement>('[data-testid="primaryColumn"]') ?? document.querySelector<HTMLElement>("main");
  if (!col) return null;
  const byId = col.querySelector<HTMLElement>('[data-testid="UserName"]');
  if (byId && (byId.textContent ?? "").toLowerCase().includes(at)) return { handle: seg, anchor: byId };
  const span = [...col.querySelectorAll<HTMLElement>("span, div")].find((el) =>
    el.childElementCount === 0 && (el.textContent ?? "").trim().toLowerCase() === at && !el.closest("article, a, [data-testid='cellInnerDiv']"));
  if (span) {
    // Climb to the block that holds the name and handle (stop before the column itself).
    let node: HTMLElement = span;
    for (let i = 0; i < 6 && node.parentElement && node.parentElement !== col; i++) {
      node = node.parentElement;
      if (getComputedStyle(node).display !== "inline" && node.offsetWidth > 200) break;
    }
    return { handle: seg, anchor: node };
  }
  if (profileMiss !== seg) {
    profileMiss = seg;
    console.info(`[Calltrace] call log: no profile header found yet for @${seg} (will retry as the page renders)`);
  }
  return null;
}
const RESERVED_PATHS = new Set(["home", "explore", "notifications", "messages", "i", "settings", "search", "compose", "jobs", "lists", "bookmarks", "communities", "premium", "grok", "tos", "privacy"]);

function chipFill(chip: HTMLElement, log: Extract<CallLogResult, { ok: true }>) {
  const t = callLogChipText(log);
  chip.innerHTML = `${PILL_ICON}<span>CALL LOG</span><span style="opacity:.5">·</span><span>${escapeHtml(t.main)}</span>${t.warn ? `<span style="opacity:.5">·</span><span style="color:#FF8A75">${escapeHtml(t.warn)}</span>` : ""}`;
  chip.title = `Calltrace: Solana calls by @${log.handle} seen by Calltrace. Click for the list. Powered by CoinGecko API.`;
  chip.style.display = "inline-flex";
}

async function showCallLog(handle: string, chip: HTMLElement) {
  lastAnchor = chip;
  dragged = false;
  pinCard();
  card.innerHTML = messageHtml(`Loading call log for @${escapeHtml(handle)}…`, pinned);
  card.classList.add("open");
  card.classList.remove("expanded");
  placeCard(chip);
  const req = ++cardRequest;
  const res = await loadCallLog(handle, true);
  if (req !== cardRequest || !card.classList.contains("open")) return;
  card.innerHTML = res.ok ? callLogHtml(res, pinned) : messageHtml(`Could not load the call log: ${escapeHtml(res.error)}`, pinned);
  if (res.ok && res.count > 0) chipFill(chip, res);
  wirePin();
  placeCard(chip);
}

function scanProfile() {
  const prof = profileHandle();
  const old = document.querySelector<HTMLElement>('[data-calltrace="calllog"]');
  if (!prof) { old?.remove(); return; }
  if (old && old.dataset.handle === prof.handle && old.isConnected && old.previousElementSibling === prof.anchor) return;
  old?.remove();
  const chip = document.createElement("div");
  chip.dataset.calltrace = "calllog";
  chip.dataset.handle = prof.handle;
  chip.style.cssText =
    "display:none;width:fit-content;align-items:center;gap:6px;margin:8px 0 2px;padding:3px 8px 3px 3px;border-radius:6px;" +
    "background:#050605;border:1px solid rgba(141,198,63,.6);box-shadow:0 0 12px rgba(141,198,63,.3);color:#fff;cursor:pointer;user-select:none;" +
    "font:500 10.5px/16px 'CT JetBrains Mono','JetBrains Mono',ui-monospace,Menlo,monospace;letter-spacing:.06em";
  chip.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (viewMode === "sidebar") {
      openPanel(() => void showCallLog(prof.handle, chip));
      try { void chrome.storage.local.set({ panelReq: { kind: "calllog", at: Date.now(), handle: prof.handle } }); } catch { /* reloaded */ }
      return;
    }
    void showCallLog(prof.handle, chip);
  });
  prof.anchor.after(chip);
  void loadCallLog(prof.handle).then((r) => {
    stats.callLog = r.ok ? `@${prof.handle}: ${r.count} call(s)` : `@${prof.handle}: ${r.error}`;
    console.info(`[Calltrace] call log ${stats.callLog}${r.ok && r.count === 0 ? " (chip hidden: no calls seen yet)" : ""}`);
    // Local builds: show why the chip is missing right on the profile.
    if (__CALLTRACE_DEBUG__ && chip.isConnected && !(r.ok && r.count > 0)) {
      chip.textContent = `CALL LOG (debug) · ${r.ok ? "0 calls seen for this handle" : r.error}`;
      chip.style.display = "inline-flex";
      chip.style.opacity = ".7";
    }
    if (r.ok && r.count > 0 && chip.isConnected) { chip.style.opacity = "1"; chipFill(chip, r); }
    // X can re-render the header while we wait: fill the chip that is on the page now.
    else if (r.ok && r.count > 0) { const now = document.querySelector<HTMLElement>('[data-calltrace="calllog"]'); if (now && now.dataset.handle === prof.handle) chipFill(now, r); }
  });
}

function scan() {
  stats.scans++;
  // An old script after an extension reload still adds pills (their card says "refresh this
  // tab"), but makes no background calls.
  try { if (extensionAlive()) scanProfile(); } catch (err) { console.warn("[Calltrace] call log chip failed:", err); }
  const blocks = document.querySelectorAll<HTMLElement>(TEXT_SELECTOR);
  stats.textBlocks = blocks.length;
  blocks.forEach((b) => { scanTweetText(b); void queueSighting(b); });
  scanLooseCashtags();
}

// The link that wraps just this cashtag (its whole text is the cashtag), else the element itself.
// X sometimes wraps a whole text block (translated text in the timeline) in a role=link div:
// that container is not the cashtag's wrapper, and the pill still goes right after the cashtag.
function linkWrapper(el: HTMLElement, text: string): HTMLElement {
  const w = el.closest<HTMLElement>("a, [role='link']");
  return w && (w.textContent ?? "").trim() === text ? w : el;
}

// Cashtag links inside a tweet but outside the known text containers (X's "Translated from ..."
// text, new layouts): still get a pill, so no cashtag on a tweet is left without one.
function scanLooseCashtags() {
  document.querySelectorAll<HTMLElement>("article a, article [role='link']").forEach((el) => {
    if (el.closest(TEXT_SELECTOR) || el.closest("[data-calltrace]") || el.querySelector("[data-calltrace]")) return;
    const text = (el.textContent ?? "").trim();
    if (!CASHTAG_TEXT.test(text) || isPill(el.nextElementSibling)) return;
    const outer = el.parentElement?.closest("a, [role='link']");
    if (outer && (outer.textContent ?? "").trim() === text) return; // the outer link carries the pill
    const tag = extractCashtags(text)[0];
    if (tag) { el.after(pill(`$${tag}`)); stats.cashtagPills++; }
  });
}

// Read by the popup's "Diagnose this tab" (same isolated world as this content script).
(globalThis as any).__calltrace = { version: () => __CALLTRACE_VERSION__, stats };

declare const __CALLTRACE_DEBUG__: boolean;
declare const __CALLTRACE_VERSION__: string;
console.info(`[Calltrace] content script v${__CALLTRACE_VERSION__} loaded on ${location.host}`);
if (__CALLTRACE_DEBUG__) {
  // Local builds only: a small corner marker so it is obvious the content script is running.
  const mark = document.createElement("div");
  mark.textContent = `Calltrace v${__CALLTRACE_VERSION__} on`;
  mark.style.cssText =
    "position:fixed;left:8px;bottom:8px;z-index:2147483647;padding:2px 8px;border-radius:999px;" +
    "background:#1d9bf0;color:#fff;font:700 11px/18px system-ui,sans-serif;pointer-events:none;opacity:.85";
  document.documentElement.appendChild(mark);
}

scan();
let queued = false;
new MutationObserver(() => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; scan(); });
}).observe(document.body, { childList: true, subtree: true });
