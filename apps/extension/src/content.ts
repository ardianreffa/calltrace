// Content script on x.com: marks cashtags / contract addresses and shows a hover card.
import { extractAddresses, extractCashtags } from "./extract";
import { age, shortDate, usd } from "./format";
import type { FrontRunCheck, ResolveResult, SightingItem, SinceTweet, SubmitResult, Timeline, TimelineEntry, TweetSignals } from "./types";

const ATTRIBUTION = "Data by CoinGecko API";

// One shadow-DOM host so X's CSS cannot touch the card.
const host = document.createElement("div");
host.style.cssText = "position:fixed;z-index:2147483647;top:0;left:0;pointer-events:none";
const shadow = host.attachShadow({ mode: "open" });
shadow.innerHTML = `<style>
  .card{display:none;position:fixed;min-width:240px;max-width:300px;max-height:calc(100vh - 16px);overflow-y:auto;overscroll-behavior:contain;padding:12px;border-radius:12px;
    background:#0f1419;color:#e7e9ea;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:auto}
  .card.open{display:block} .name{font-weight:700;font-size:14px} .row{display:flex;justify-content:space-between;margin-top:4px}
  .muted{color:#8b98a5} .head{display:flex;align-items:center;gap:8px} .logo{width:24px;height:24px;border-radius:50%;flex:none;object-fit:cover} .logo.fallback{display:inline-flex;align-items:center;justify-content:center;background:#1d9bf0;color:#fff;font-weight:700;font-size:12px} .name{font-weight:700;font-size:15px} .price{font-weight:600} .ca{margin-top:2px;font:12px ui-monospace,monospace;color:#8b98a5;cursor:pointer} .copy{color:#1d9bf0} .grid{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin-top:8px} .grid span:nth-child(even){text-align:right} .foot{display:flex;justify-content:space-between;align-items:center;margin-top:8px} .foot a{color:#1d9bf0;text-decoration:none;font-size:12px} .sect{font-weight:700;margin-bottom:2px} .call{font-size:12px;margin-top:2px} .call.mine{background:rgba(29,155,240,.15);border-radius:6px;padding:1px 4px} .rank{font-weight:700;color:#ffd166} .alert{color:#f4212e;font-weight:600;font-size:12px} .call a,.note a{color:#1d9bf0;text-decoration:none} .note{font-size:10px;color:#8b98a5;margin-top:3px} .foot .attr{margin-top:0} .since{margin-top:8px;padding-top:6px;border-top:1px solid #2f3336} .up{color:#00ba7c} .down{color:#f4212e} .warn{margin-top:6px;color:#ffd166;font-size:12px} .attr{margin-top:8px;font-size:11px;color:#8b98a5} .ok{color:#00ba7c;font-weight:700} .chain{display:inline-flex;align-items:center;gap:3px;padding:1px 6px 1px 4px;border-radius:999px;background:#1e2329;color:#c9d1d9;font-size:10px;font-weight:600;line-height:14px} .chain svg{width:10px;height:10px} .card.pinned{outline:1px solid #1d9bf0} .earlier{margin-top:4px;font-size:12px} .earlier summary{color:#1d9bf0;cursor:pointer;list-style:none} .earlier form{display:flex;gap:4px;margin-top:4px} .earlier input{flex:1;min-width:0;background:#000;color:#e7e9ea;border:1px solid #2f3336;border-radius:6px;padding:3px 6px;font:12px system-ui,sans-serif} .earlier button{background:#1d9bf0;color:#fff;border:0;border-radius:6px;padding:3px 8px;font:600 12px system-ui,sans-serif;cursor:pointer} .earlier .msg{margin-top:3px}
</style><div class="card"></div>`;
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
  const key = `${q}|${meta.tweetId ?? meta.t ?? ""}`;
  const hit = resolved.get(key);
  if (hit && Date.now() - hit.at < RESOLVE_TTL_MS) return hit.p;
  const attempt = new Promise<ResolveResult>((done) => {
    const timer = setTimeout(() => done({ ok: false, error: "timeout: backend did not answer in 10s" }), TIMEOUT_MS);
    try {
      chrome.runtime
        .sendMessage(meta.tweetId ? { type: "resolve", q, t: meta.t, tweet: meta.tweetId, handle: meta.handle, signals } : { type: "resolve", q, t: meta.t, tweet: meta.tweetId, handle: meta.handle })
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

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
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

interface TweetMeta { t?: number; tweetId?: string; handle?: string }

// The tweet's own permalink: /<handle>/status/<id>. Prefer the one wrapping the <time> (the
// timestamp link in the header); otherwise the first status link in the container.
function metaIn(node: Element): TweetMeta | undefined {
  const links = [...node.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')];
  const link = links.find((a) => a.querySelector("time")) ?? links[0];
  const m = link?.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,20})/);
  const iso = node.querySelector("time[datetime]")?.getAttribute("datetime");
  const isoMs = iso ? Date.parse(iso) : NaN;
  if (m) return { tweetId: m[2], handle: m[1], t: snowflakeToUnix(m[2]) };
  if (Number.isFinite(isoMs)) return { t: Math.floor(isoMs / 1000) };
  return undefined;
}

// Walk up from the pill to the nearest container that holds this tweet's permalink or time.
// Stops at the tweet's own timeline cell and never searches the whole timeline.
function tweetMeta(el: Element): TweetMeta {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 20; depth++, node = node.parentElement) {
    if (node === document.body || node.matches('main, [aria-label^="Timeline"], [data-testid="primaryColumn"]')) break;
    const meta = metaIn(node);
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

function pct(n: number) {
  const sign = n > 0 ? "+" : "";
  return `${sign}${Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1)}%`;
}

// Keeps the card fully on screen: beside the pill when it fits, otherwise to its left, and
// shifted up as far as needed for pills near the bottom. Taller than the screen = scrolls.
function placeCard(anchor: Element) {
  // X re-renders tweets and can drop our pill: keep the card where it is instead of jumping.
  if (!anchor.isConnected && card.style.top) return;
  const r = anchor.getBoundingClientRect();
  const w = card.offsetWidth || 300;
  const h = card.offsetHeight || 200;
  const right = r.right + 8;
  const left = right + w <= innerWidth - 8 ? right : Math.max(8, r.left - 8 - w);
  const top = Math.max(8, Math.min(r.top - 8, innerHeight - 8 - h));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

// Calltrace covers Solana only: a small badge in the card header says so. Inline SVG (Solana's
// three-bar mark), so nothing is fetched.
const SOLANA_BADGE = `<span class="chain" title="Solana">
  <svg viewBox="0 0 24 20" aria-hidden="true"><defs><linearGradient id="ctsol" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#00FFA3"/><stop offset="1" stop-color="#DC1FFF"/></linearGradient></defs>
  <path fill="url(#ctsol)" d="M4 0h20l-4 4H0zM0 8h20l4 4H4zM4 16h20l-4 4H0z"/></svg>Solana</span>`;

let lastAnchor: Element | null = null;

async function showCard(q: string, anchor: Element, refresh = false, flash = "") {
  lastAnchor = anchor;
  // A refresh (after adding a tweet) keeps the current content, so the card does not shrink
  // under the mouse and close itself.
  if (!refresh) card.innerHTML = `<div class="muted">Loading ${escapeHtml(q)}…</div><div class="attr">${ATTRIBUTION}</div>`;
  card.classList.add("open");
  placeCard(anchor);
  const req = ++cardRequest;
  const meta = tweetMeta(anchor);
  const t = meta.t;
  const res = await resolve(q, meta, meta.tweetId ? await tweetSignals(anchor) : {});
  // A slower answer for a pill hovered earlier must not replace the card of the current one.
  if (req !== cardRequest || !card.classList.contains("open")) return;
  if (!res.ok) {
    const msg = res.error === "not found" ? `No Solana pool found for ${escapeHtml(q)}` : `Could not load ${escapeHtml(q)}: ${escapeHtml(res.error)}`;
    card.innerHTML = `<div class="muted">${msg}</div><div class="attr">${ATTRIBUTION}</div>`;
    placeCard(anchor);
    return;
  }
  const p = res.pool;
  const ch = p.change24hPct ?? null;
  const symbol = escapeHtml(p.name.split(" / ")[0] ?? p.name);
  const cap = p.marketCapUsd ? ["Market cap", p.marketCapUsd] : ["FDV", p.fdvUsd ?? null];
  card.innerHTML = `
    <div class="head">
      ${logo(res.imageUrl ?? null, symbol)}
      <span class="name">${symbol}</span>${SOLANA_BADGE}
      <span class="price">${usd(p.priceUsd)}</span>
      ${ch === null ? "" : `<span class="${ch >= 0 ? "up" : "down"}">${pct(ch)} 24h</span>`}
    </div>
    <div class="ca" title="Click to copy the contract address">${escapeHtml(shortAddr(p.tokenAddress))} <span class="copy">copy</span></div>
    <div class="grid">
      <span class="muted">${cap[0]}</span><span>${usd(cap[1] as number | null)}</span>
      <span class="muted">Liquidity</span><span>${usd(p.liquidityUsd)}</span>
      <span class="muted">Volume 24h</span><span>${usd(p.volume24hUsd ?? null)}</span>
      <span class="muted">Pool age</span><span>${age(p.poolCreatedAt)}</span>
    </div>
    ${sinceRows(res.sinceTweet ?? null, res.sinceTweetError ?? (t === undefined ? "tweet time not found on the page" : null))}
    ${timelineRows(res.timeline ?? null, res.timelineError ?? null, res.recordSkipped ?? null)}
    ${earlierForm()}
    ${frontRunRows(res.frontRun ?? null, res.frontRunError ?? null)}
    ${res.ambiguous ? `<div class="warn">Unverified match. Other tokens use this ticker: ${res.alternatives.map((a) => escapeHtml(a.name)).join(", ") || "none listed"}</div>` : ""}
    <div class="foot">
      ${res.coingeckoUrl ? `<a href="${escapeHtml(res.coingeckoUrl)}" target="_blank" rel="noopener">View on CoinGecko</a>` : "<span></span>"}
      <span class="attr">${ATTRIBUTION}</span>
    </div>`;
  card.querySelector<HTMLImageElement>("img.logo")?.addEventListener("error", (e) => {
    const img = e.currentTarget as HTMLImageElement;
    const span = document.createElement("span");
    span.className = "logo fallback";
    span.textContent = img.dataset.initial ?? "?";
    img.replaceWith(span);
  });
  wireEarlierForm(p.tokenAddress, (note) => { resolved.clear(); pinCard(); showCard(q, anchor, true, note); });
  if (flash) {
    const box = card.querySelector<HTMLDetailsElement>(".earlier");
    const m = card.querySelector<HTMLElement>(".earlier .msg");
    if (box && m) { box.open = true; m.textContent = flash; m.className = "msg ok"; }
  }
  placeCard(anchor);
  const caEl = card.querySelector<HTMLElement>(".ca");
  caEl?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(p.tokenAddress);
      caEl.querySelector(".copy")!.textContent = "copied";
    } catch {
      caEl.querySelector(".copy")!.textContent = "copy failed";
    }
  });
}

// Token logo from CoinGecko, or a circle with the first letter when there is none or it fails to load.
function logo(url: string | null, symbol: string): string {
  const initial = escapeHtml((symbol.replace(/^\$/, "")[0] ?? "?").toUpperCase());
  const fallback = `<span class="logo fallback">${initial}</span>`;
  if (!url || !(url.startsWith("https://") || url.startsWith("data:image/"))) return fallback;
  return `<img class="logo" src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer" data-initial="${initial}">`;
}

function shortAddr(a: string) {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

let hideTimer: number | undefined;
function sinceRows(st: SinceTweet | null, error: string | null): string {
  if (!st) {
    // Say why the "since this tweet" numbers are missing instead of silently hiding them.
    return error ? `<div class="since"><div class="muted">Since this tweet: unavailable (${escapeHtml(error)})</div></div>` : "";
  }
  const change = st.changePct === null ? "n/a" : pct(st.changePct);
  const color = st.changePct === null ? "" : st.changePct >= 0 ? "up" : "down";
  const fromPeak = st.peakSinceTweet && st.peakSinceTweet > 0 && st.changePct !== null
    ? `<div class="row"><span class="muted">Peak since tweet</span><span>${usd(st.peakSinceTweet)}</span></div>` : "";
  return `<div class="since">
    <div class="row"><span class="muted">Price at this tweet</span><span>${usd(st.priceAtTweet)}</span></div>
    <div class="row"><span class="muted">Since this tweet</span><span class="${color}"><b>${change}</b></span></div>
    ${fromPeak}
  </div>`;
}

function after(mins: number | null): string {
  if (mins === null) return "";
  if (mins < 0) return "before pool";
  if (mins < 60) return `${mins}m after pool`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h after pool`;
  return `${Math.round(mins / 1440)}d after pool`;
}

// Time since pool launch only means something for young tokens; older ones show the tweet date.
const YOUNG_POOL_MINS = 30 * 1440;
function when(e: TimelineEntry): string {
  const m = e.minutesAfterPool;
  return m !== null && m < YOUNG_POOL_MINS ? after(m) : shortDate(e.tweetedAt);
}

function earlier(aIso: string, bIso: string): string {
  const mins = Math.round((Date.parse(bIso) - Date.parse(aIso)) / 60000);
  if (!(mins > 0)) return "";
  return mins < 60 ? `${mins}m earlier` : mins < 48 * 60 ? `${Math.round(mins / 60)}h earlier` : `${Math.round(mins / 1440)}d earlier`;
}

// "Who called it first": the earliest credible callers (spam filtered), where this tweet sits,
// and the raw first mention when a filtered post came before them.
function timelineRows(tl: Timeline | null, error: string | null, skipped: string | null): string {
  const box = (title: string, inner: string) => `<div class="since"><div class="sect">${title}</div>${inner}</div>`;
  if (!tl) return box("First callers", `<div class="muted">Unavailable (${escapeHtml(error ?? "no data")})</div>`);
  if (tl.total === 0) {
    return box("First callers", `<div class="muted">No calls recorded yet${skipped ? ` (this tweet was not recorded: ${escapeHtml(skipped)})` : ""}</div>`);
  }
  // Older backends send no credible list: treat every mention as credible.
  const credible = tl.credible ?? tl.first;
  const credibleTotal = tl.credibleTotal ?? tl.total;
  const thisRank = tl.credible ? tl.thisCredibleRank ?? null : tl.thisRank;
  const flagsOf = (e: TimelineEntry) => (e.flags?.length ? ` <span class="muted">(filtered: ${escapeHtml(e.flags.join(", "))})</span>` : "");
  const note = `<div class="note">From tweets seen by Calltrace users so far: older tweets found later move up. Not counted: replies, 4+ cashtags, copy-paste text, low views.</div>`;
  const notCounted = tl.thisFlags?.length ? `<div class="warn">This tweet is not counted: ${escapeHtml(tl.thisFlags.join(", "))}</div>` : "";
  const rawFirst = tl.first[0];
  const firstMention = rawFirst && rawFirst.flags?.length && rawFirst.tweetId !== credible[0]?.tweetId
    ? `<div class="call"><span class="muted">First mention:</span> @${escapeHtml(rawFirst.handle)} <span class="muted">${credible[0] ? earlier(rawFirst.tweetedAt, credible[0].tweetedAt) : when(rawFirst)}</span>${flagsOf(rawFirst)}</div>`
    : "";
  const title = `First callers <span class="muted">(${credibleTotal} credible${tl.total !== credibleTotal ? ` · ${tl.total} mentions` : ""})</span>`;
  if (credibleTotal === 0) {
    return box(title, `<div class="muted">No credible caller yet.</div>${firstMention}${notCounted}${note}`);
  }
  if (credibleTotal === 1 && thisRank === 1) {
    return box(title, `<div class="call mine"><span class="rank">#1</span> This tweet is the first credible call Calltrace has seen for this token</div>${firstMention}${note}`);
  }
  const rows = credible.slice(0, 3).map((e) => {
    const mine = thisRank === e.rank ? " mine" : "";
    const now = e.changeSinceCallPct === null ? "" : ` · <span class="${e.changeSinceCallPct >= 0 ? "up" : "down"}">${pct(e.changeSinceCallPct)}</span>`;
    const tick = e.verified ? ` <span class="ok" title="Author confirmed on X">✓</span>` : "";
    return `<div class="call${mine}"><span class="rank">#${e.rank}</span> @${escapeHtml(e.handle)}${tick} <span class="muted">${when(e)}${e.priceAtTweet !== null ? ` · at ${usd(e.priceAtTweet)}` : ""}</span>${now}</div>`;
  }).join("");
  let me = "";
  if (thisRank && thisRank > 3) {
    const e = credible.find((x) => x.rank === thisRank);
    const vs = e?.vsFirstCallPct ?? null;
    me = `<div class="call mine">This tweet: call #${thisRank} of ${credibleTotal}${vs !== null ? `, price ${pct(vs)} vs first caller` : ""}</div>`;
  }
  return box(title, `${rows}${me}${firstMention}${notCounted}${note}`);
}

// "Someone called this earlier?": paste a tweet link; the backend checks it on X (oEmbed).
function earlierForm(): string {
  return `<details class="earlier"><summary>Someone called this earlier? Add the tweet</summary>
    <form><input name="url" placeholder="https://x.com/name/status/…" autocomplete="off" /><button type="submit">Add</button></form>
    <div class="msg muted"></div></details>`;
}

function wireEarlierForm(token: string, refresh: (note: string) => void) {
  const form = card.querySelector<HTMLFormElement>(".earlier form");
  const msg = card.querySelector<HTMLElement>(".earlier .msg");
  card.querySelector(".earlier")?.addEventListener("toggle", () => placeCard(lastAnchor ?? card));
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
    setTimeout(() => refresh(done), 600);
  });
}

function rel(mins: number): string {
  const a = Math.abs(mins);
  const span = a < 60 ? `${a}m` : a < 48 * 60 ? `${Math.round(a / 60)}h` : `${Math.round(a / 1440)}d`;
  return mins < 0 ? `${span} before tweet` : `${span} after tweet`;
}

// Front-run check for the tweet's author. Worded as an indication, always with evidence links.
function frontRunRows(fr: FrontRunCheck | null, error: string | null): string {
  if (!fr && !error) return "";
  const box = (inner: string) => `<div class="since"><div class="sect">Front-run check</div>${inner}</div>`;
  if (!fr) return box(`<div class="muted">Unavailable (${escapeHtml(error!)})</div>`);
  const who = `@${escapeHtml(fr.handle)}`;
  if (fr.status === "no_known_wallet") return box(`<div class="muted">No public wallet on file for ${who}</div>`);
  const safeUrl = fr.sourceUrl && /^https:\/\//i.test(fr.sourceUrl) ? fr.sourceUrl : null;
  const source = safeUrl ? ` <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">wallet source</a>` : "";
  if (fr.status === "no_trades") return box(`<div class="muted">${who}'s known wallet did not trade this token around this tweet.${source}</div>`);
  const proof = fr.evidence.slice(0, 3).map((e) =>
    `<div class="call"><a href="https://solscan.io/tx/${encodeURIComponent(e.tx)}" target="_blank" rel="noopener">${e.side === "buy" ? "Bought" : "Sold"} ${usd(e.usd)}</a> <span class="muted">${rel(e.minutesFromTweet)}</span></div>`,
  ).join("");
  const headline = fr.status === "indication"
    ? `<div class="alert">Front-run indication: ${who}'s wallet bought ${usd(fr.boughtBeforeUsd)} before this tweet and sold ${usd(fr.soldAfterUsd)} after it.</div>`
    : `<div class="warn">${who}'s wallet bought ${usd(fr.boughtBeforeUsd)} before this tweet (no sell seen yet).</div>`;
  return box(`${headline}${proof}<div class="note">Indication only, not proof. Public wallet link:${source || " n/a"}</div>`);
}

// Hover intent: the card closes 300ms after the mouse leaves both pill and card, never while
// the mouse is over the card, while its input has focus, or while it is pinned (pill clicked).
// A pinned card closes on Esc or a click outside it.
const CLOSE_DELAY_MS = 300;
let pinned = false;

function closeCard() {
  clearTimeout(hideTimer);
  pinned = false;
  card.classList.remove("open", "pinned");
}

function cardBusy(): boolean {
  return pinned || card.matches(":hover") || (shadow.activeElement !== null && card.contains(shadow.activeElement));
}

function hideCard() {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => { if (!cardBusy()) closeCard(); }, CLOSE_DELAY_MS);
}

function pinCard() {
  pinned = true;
  card.classList.add("pinned");
}

document.addEventListener("keydown", (e) => { if (e.key === "Escape" && card.classList.contains("open")) closeCard(); }, true);
document.addEventListener("pointerdown", (e) => {
  if (!card.classList.contains("open")) return;
  const path = e.composedPath();
  if (path.includes(host) || path.some((n) => isPill(n as Element))) return;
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
  el.textContent = "Trace";
  el.title = "Calltrace: check this token";
  el.dataset.calltrace = "pill";
  el.style.cssText =
    "display:inline-block;margin:0 2px 0 3px;padding:0 5px;border-radius:999px;font:700 10px/16px system-ui,sans-serif;" +
    "background:#1d9bf0;color:#fff;cursor:pointer;vertical-align:middle;user-select:none";
  const open = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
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
  el.addEventListener("mouseleave", hideCard);
  return el;
}

const isPill = (n: Element | null) => (n as HTMLElement | null)?.dataset?.calltrace === "pill";

// Idempotent: safe to run on every mutation. X re-renders tweet text often and can drop our
// pills, so each pass re-adds any that are missing instead of remembering what was seen.
const CASHTAG_TEXT = /^\$[A-Za-z][A-Za-z0-9_]{0,14}$/;
// Tweet text containers. X has used data-testid="tweetText"; div[lang] inside an article is a fallback.
const TEXT_SELECTOR = '[data-testid="tweetText"], article div[lang]';

const stats = { scans: 0, textBlocks: 0, cashtagPills: 0, caPills: 0, sightingsQueued: 0, sightingsSent: 0, sightingsRecorded: 0 };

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
  const qs = [...extractAddresses(text).slice(0, 1), ...tags].slice(0, 3);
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
  blocks.forEach((b) => { scanTweetText(b); void queueSighting(b); });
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
