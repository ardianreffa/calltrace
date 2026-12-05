// Content script on x.com: marks cashtags / contract addresses and shows a hover card.
import { extractAddresses, extractCashtags } from "./extract";
import { age, usd } from "./format";
import type { ResolveResult } from "./types";

const ATTRIBUTION = "Data by CoinGecko API";

// One shadow-DOM host so X's CSS cannot touch the card.
const host = document.createElement("div");
host.style.cssText = "position:fixed;z-index:2147483647;top:0;left:0;pointer-events:none";
const shadow = host.attachShadow({ mode: "open" });
shadow.innerHTML = `<style>
  .card{display:none;position:fixed;min-width:240px;max-width:300px;padding:12px;border-radius:12px;
    background:#0f1419;color:#e7e9ea;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:auto}
  .card.open{display:block} .name{font-weight:700;font-size:14px} .row{display:flex;justify-content:space-between;margin-top:4px}
  .muted{color:#8b98a5} .warn{margin-top:6px;color:#ffd166;font-size:12px} .attr{margin-top:8px;font-size:11px;color:#8b98a5}
</style><div class="card"></div>`;
document.documentElement.appendChild(host);
const card = shadow.querySelector(".card") as HTMLDivElement;

const resolved = new Map<string, Promise<ResolveResult>>();
const TIMEOUT_MS = 10_000;

// Never hangs: a missing service worker, an invalidated extension context (extension reloaded
// but the tab was not) or a slow backend all end as { ok: false } with a readable reason.
// Only successful answers are cached, so a retry after fixing the cause works.
function resolve(q: string): Promise<ResolveResult> {
  // After the extension is reloaded, content scripts left in open tabs lose chrome.runtime.
  if (!globalThis.chrome?.runtime?.id) {
    return Promise.resolve({ ok: false, error: "Calltrace was updated. Refresh this tab (Cmd+R)." });
  }
  const hit = resolved.get(q);
  if (hit) return hit;
  const attempt = new Promise<ResolveResult>((done) => {
    const timer = setTimeout(() => done({ ok: false, error: "timeout: backend did not answer in 10s" }), TIMEOUT_MS);
    try {
      chrome.runtime
        .sendMessage({ type: "resolve", q })
        .then((r: ResolveResult | undefined) => done(r ?? { ok: false, error: "no answer from the extension background" }))
        .catch((e: unknown) => done({ ok: false, error: String(e) }))
        .finally(() => clearTimeout(timer));
    } catch (e) {
      clearTimeout(timer);
      done({ ok: false, error: `${String(e)} (reload this tab)` });
    }
  });
  resolved.set(q, attempt);
  attempt.then((r) => { if (!r.ok) resolved.delete(q); });
  return attempt;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

async function showCard(q: string, anchor: Element) {
  const r = anchor.getBoundingClientRect();
  card.style.left = `${Math.max(8, Math.min(r.right + 8, innerWidth - 320))}px`;
  card.style.top = `${Math.max(8, Math.min(r.top - 8, innerHeight - 220))}px`;
  card.innerHTML = `<div class="muted">Loading ${escapeHtml(q)}…</div><div class="attr">${ATTRIBUTION}</div>`;
  card.classList.add("open");
  const res = await resolve(q);
  if (!card.classList.contains("open")) return;
  if (!res.ok) {
    const msg = res.error === "not found" ? `No Solana pool found for ${escapeHtml(q)}` : `Could not load ${escapeHtml(q)}: ${escapeHtml(res.error)}`;
    card.innerHTML = `<div class="muted">${msg}</div><div class="attr">${ATTRIBUTION}</div>`;
    return;
  }
  const p = res.pool;
  card.innerHTML = `
    <div class="name">${escapeHtml(p.name)}</div>
    <div class="row"><span class="muted">Price</span><span>${usd(p.priceUsd)}</span></div>
    <div class="row"><span class="muted">Liquidity</span><span>${usd(p.liquidityUsd)}</span></div>
    <div class="row"><span class="muted">Pool age</span><span>${age(p.poolCreatedAt)}</span></div>
    ${res.ambiguous ? `<div class="warn">Unverified match. Other tokens use this ticker: ${res.alternatives.map((a) => escapeHtml(a.name)).join(", ") || "none listed"}</div>` : ""}
    <div class="attr">${ATTRIBUTION}</div>`;
}

let hideTimer: number | undefined;
function hideCard() {
  hideTimer = window.setTimeout(() => card.classList.remove("open"), 150);
}
card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
card.addEventListener("mouseleave", hideCard);

// X shows its own price card when hovering a cashtag, so Calltrace never binds to the cashtag
// itself. It adds a small "CT" pill right after it; the pill opens our card.
function pill(q: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = "CT";
  el.title = "Calltrace: who called it first";
  el.dataset.calltrace = "pill";
  el.style.cssText =
    "display:inline-block;margin:0 2px 0 3px;padding:0 5px;border-radius:999px;font:700 10px/16px system-ui,sans-serif;" +
    "background:#1d9bf0;color:#fff;cursor:pointer;vertical-align:middle;user-select:none";
  const open = (e: Event) => { e.preventDefault(); e.stopPropagation(); clearTimeout(hideTimer); showCard(q, el); };
  el.addEventListener("mouseenter", open);
  el.addEventListener("click", open);
  el.addEventListener("mouseleave", hideCard);
  return el;
}

const isPill = (n: Element | null) => (n as HTMLElement | null)?.dataset?.calltrace === "pill";

// Idempotent: safe to run on every mutation. X re-renders tweet text often and can drop our
// pills, so each pass re-adds any that are missing instead of remembering what was seen.
const CASHTAG_TEXT = /^\$[A-Za-z][A-Za-z0-9_]{0,14}$/;
// Tweet text containers. X has used data-testid="tweetText"; div[lang] inside an article is a fallback.
const TEXT_SELECTOR = '[data-testid="tweetText"], article div[lang]';

const stats = { scans: 0, textBlocks: 0, cashtagPills: 0, caPills: 0 };

// Idempotent: safe to run on every mutation. X re-renders tweet text often and can drop our
// pills, so each pass re-adds any that are missing instead of remembering what was seen.
function scanTweetText(textEl: HTMLElement) {
  // A cashtag is any link whose whole text is "$TICKER", whatever its href looks like.
  // Also covers cashtags rendered as a span or role="link" instead of an <a>: take the innermost
  // element whose whole text is "$TICKER" and anchor the pill after its link wrapper if any.
  textEl.querySelectorAll<HTMLElement>("a, span, [role='link']").forEach((el) => {
    if (el.dataset.calltrace) return;
    const text = (el.textContent ?? "").trim();
    if (!CASHTAG_TEXT.test(text)) return;
    const inner = [...el.querySelectorAll<HTMLElement>("*")].some((c) => !c.dataset.calltrace && (c.textContent ?? "").trim() === text);
    if (inner) return; // a child carries the same text; handle the innermost one only
    const target = (el.closest("a, [role='link']") as HTMLElement | null) ?? el;
    if (!textEl.contains(target) || isPill(target.nextElementSibling)) return;
    const tag = extractCashtags(text)[0];
    if (tag) { target.after(pill(`$${tag}`)); stats.cashtagPills++; }
  });
  // Contract addresses are plain text: one pill at the end of the tweet text.
  if (!textEl.querySelector('[data-calltrace="pill"][data-kind="ca"]')) {
    const ca = extractAddresses(textEl.textContent ?? "")[0];
    if (ca) {
      const el = pill(ca);
      el.dataset.kind = "ca";
      textEl.append(el);
      stats.caPills++;
    }
  }
}

function scan() {
  stats.scans++;
  const blocks = document.querySelectorAll<HTMLElement>(TEXT_SELECTOR);
  stats.textBlocks = blocks.length;
  blocks.forEach(scanTweetText);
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
