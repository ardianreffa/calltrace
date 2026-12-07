// The token card's body and its interactive bits, shared by the floating card (content script)
// and the Chrome side panel, so both always show the same data the same way.

import { badgesHtml, brandHtml, callersHtml, chartHtml, verdictHtml, receiptsHtml, detailsToggleHtml, earlierHtml, escapeHtml, exitLiquidityHtml, firstBuyersHtml, firstCallerHtml, footHtml, frontRunHtml, heroHtml, poolHtml, safetyHtml, statsHtml, tokenHtml } from "./card";
import { shortDate } from "./format";
import type { ResolveResult, SubmitResult } from "./types";

type Ok = Extract<ResolveResult, { ok: true }>;

export function tokenCardHtml(res: Ok, opts: { pinned: boolean; detailsOpen: boolean; who?: string; tweetTimeKnown: boolean; tweetId?: string }): string {
  const p = res.pool;
  const symbol = escapeHtml(p.name.split(" / ")[0] ?? p.name);
  const tl = res.timeline ?? null;
  const st = res.sinceTweet ?? null;
  // First view = the 3-second decision. Everything else sits under "Details", which remembers
  // whether the user left it open.
  return `
    <div class="top"><div class="glow"></div>${brandHtml(opts.pinned)}${tokenHtml(p, symbol, res.imageUrl ?? null)}
      ${verdictHtml(st, res.frontRun ?? null, res.exitLiquidity ?? null)}
      ${res.multiPick ? `<div class="amb">${escapeHtml(res.multiPick.note)}</div>` : res.ambiguous ? `<div class="amb">Unverified match. Other tokens use this ticker: ${res.alternatives.map((a) => escapeHtml(a.name)).join(", ") || "none listed"}</div>` : ""}
    </div>
    ${heroHtml(st, res.sinceTweetError ?? (opts.tweetTimeKnown ? null : "tweet time not found on the page"), badgesHtml(tl, res.frontRun ?? null, res.frontRunError ?? null, res.fromLaunch ?? null), opts.who, p)}
    ${statsHtml(p)}
    ${firstCallerHtml(tl, res.launchedAt ?? p.poolCreatedAt, res.frontRun ?? null)}
    ${detailsToggleHtml(opts.detailsOpen)}
    <div class="details">
      ${st ? chartHtml(st.path ?? [], st.peakSinceTweet) : ""}
      ${exitLiquidityHtml(res.exitLiquidity ?? null, res.exitLiquidityError ?? null, res.frontRun ?? null)}
      ${callersHtml(tl, res.timelineError ?? null, res.recordSkipped ?? null).replace(/<\/div>$/, `${earlierHtml()}</div>`)}
      ${firstBuyersHtml(res.firstBuyers ?? null, res.firstBuyersError ?? null)}
      ${frontRunHtml(res.frontRun ?? null)}
      ${receiptsHtml(res.receipts, opts.tweetId, opts.who, p.tokenAddress)}
      ${safetyHtml(res.safety ?? null)}
      ${poolHtml(p, res.launchedAt ?? null)}
    </div>
    ${footHtml(res.coingeckoUrl)}`;
}

// Shows "Copied" on a copy button for 1.5s, then puts its original label (or icon) back.
export function flashLabel(el: HTMLElement, text: string, ms = 1500) {
  if (el.dataset.orig === undefined) el.dataset.orig = el.innerHTML;
  el.textContent = text;
  clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(setTimeout(() => {
    if (el.dataset.orig !== undefined) el.innerHTML = el.dataset.orig;
    delete el.dataset.orig;
  }, ms));
}

// Logo fallback, copy buttons and the "Someone called this earlier?" form.
export function wireCardBody(card: HTMLElement, token: string, hooks: { refresh: (note: string) => void; layout: () => void }) {
  card.querySelector<HTMLImageElement>("img.logo")?.addEventListener("error", (e) => {
    const img = e.currentTarget as HTMLImageElement;
    const span = document.createElement("span");
    span.className = "logo fallback";
    span.textContent = img.dataset.initial ?? "?";
    img.replaceWith(span);
  });
  card.querySelector<HTMLButtonElement>(".copyca")?.addEventListener("click", async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    let ok = true;
    try { await navigator.clipboard.writeText(token); } catch { ok = false; }
    flashLabel(b, ok ? "Copied" : "Copy failed");
  });
  const caEl = card.querySelector<HTMLElement>(".ca");
  caEl?.addEventListener("click", async () => {
    const btn = caEl.querySelector<HTMLElement>(".copy");
    if (!btn) return;
    let ok = true;
    try { await navigator.clipboard.writeText(token); } catch { ok = false; }
    flashLabel(btn, ok ? "copied" : "copy failed");
  });
  const form = card.querySelector<HTMLFormElement>(".earlier form");
  const msg = card.querySelector<HTMLElement>(".earlier .msg");
  card.querySelector(".earlier")?.addEventListener("toggle", hooks.layout);
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const url = (form.elements.namedItem("url") as HTMLInputElement).value.trim();
    if (!url || !msg) return;
    msg.textContent = "Checking the tweet on X…";
    let r: SubmitResult;
    try {
      r = (await chrome.runtime.sendMessage({ type: "submit", url, token })) ?? { ok: false, error: "no answer" };
    } catch (err) {
      r = { ok: false, error: `${String(err)} (refresh this tab)` };
    }
    if (!r.ok) { msg.textContent = `Not added: ${r.error}`; return; }
    const done = r.alreadyRecorded
      ? `@${r.handle}'s tweet (${shortDate(r.tweetedAt)}) was already in the list. Now confirmed ✓`
      : `Added @${r.handle} (${shortDate(r.tweetedAt)}) ✓`;
    msg.textContent = `${done}. Updating…`;
    setTimeout(() => hooks.refresh(done), 600);
  });
}

// After "Add the tweet": open the form again with the result in it.
export function showFlash(card: HTMLElement, flash: string) {
  const box = card.querySelector<HTMLDetailsElement>(".earlier");
  const m = card.querySelector<HTMLElement>(".earlier .msg");
  if (box && m) { box.open = true; m.textContent = flash; m.className = "msg ok"; }
}
