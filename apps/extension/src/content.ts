// Content script on x.com: marks cashtags / contract addresses and shows a hover card.
import { extractAddresses, extractCashtags } from "./extract";
import { age, usd } from "./format";
import type { ResolveResult } from "./types";

const ATTRIBUTION = "Data by CoinGecko API";
const seen = new WeakSet<Element>();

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
function resolve(q: string): Promise<ResolveResult> {
  if (!resolved.has(q)) resolved.set(q, chrome.runtime.sendMessage({ type: "resolve", q }));
  return resolved.get(q)!;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

async function showCard(q: string, anchor: Element) {
  const r = anchor.getBoundingClientRect();
  card.style.left = `${Math.min(r.left, innerWidth - 320)}px`;
  card.style.top = `${r.bottom + 6}px`;
  card.innerHTML = `<div class="muted">Loading ${escapeHtml(q)}…</div><div class="attr">${ATTRIBUTION}</div>`;
  card.classList.add("open");
  const res = await resolve(q);
  if (!card.classList.contains("open")) return;
  if (!res.ok) {
    card.innerHTML = `<div class="muted">No Solana pool found for ${escapeHtml(q)}</div><div class="attr">${ATTRIBUTION}</div>`;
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

function hideCard() { card.classList.remove("open"); }

function bind(el: HTMLElement, q: string) {
  el.addEventListener("mouseenter", () => showCard(q, el));
  el.addEventListener("mouseleave", hideCard);
  el.style.textDecoration = "underline dotted";
}

function scan(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('[data-testid="tweetText"]').forEach((textEl) => {
    if (seen.has(textEl)) return;
    seen.add(textEl);
    // X renders cashtags as links to a $search; bind hover on those.
    textEl.querySelectorAll<HTMLAnchorElement>('a[href*="%24"], a[href*="$"]').forEach((a) => {
      const tag = extractCashtags(a.textContent ?? "")[0];
      if (tag) bind(a, `$${tag}`);
    });
    // Contract addresses are plain text: bind hover on the whole tweet text for the first CA.
    const ca = extractAddresses(textEl.textContent ?? "")[0];
    if (ca) bind(textEl, ca);
  });
}

scan(document);
new MutationObserver((muts) => {
  for (const m of muts) m.addedNodes.forEach((n) => n instanceof Element && scan(n));
}).observe(document.body, { childList: true, subtree: true });
