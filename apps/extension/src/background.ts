// Service worker: the only place that talks to the Calltrace backend.
import type { CallLogRequest, PillRequest, ResolveRequest, ResolveResult, SightingsRequest, SubmitRequest } from "./types";

declare const __CALLTRACE_API__: string;

const logoCache = new Map<string, string | null>();

// x.com's Content Security Policy can block images from other hosts inside the page, so the
// logo is fetched here and handed to the card as a data: URL. Failure just means no logo.
// Only hosts listed in host_permissions can be fetched from here; anything else would be blocked
// by CORS and logged as an error, so it falls back to the letter avatar instead.
const LOGO_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(coingecko\.com|geckoterminal\.com)\//i;

async function logoDataUrl(url: string): Promise<string | null> {
  if (!LOGO_HOSTS.test(url)) return null;
  if (logoCache.has(url)) return logoCache.get(url)!;
  let out: string | null = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4_000) });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.startsWith("image/")) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length < 200_000) {
        let bin = "";
        for (const b of bytes) bin += String.fromCharCode(b);
        out = `data:${type};base64,${btoa(bin)}`;
      }
    }
  } catch {
    out = null;
  }
  logoCache.set(url, out);
  return out;
}

// Several CAs in one tweet: all of them, plus the ones the author marks as fake.
function setCands(p: URLSearchParams, msg: { cands?: string[]; flagged?: string[] }) {
  const ok = (v: unknown): v is string => typeof v === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);
  const cands = Array.isArray(msg.cands) ? msg.cands.filter(ok).slice(0, 4) : [];
  if (cands.length > 1) p.set("cands", cands.join(","));
  const flagged = Array.isArray(msg.flagged) ? msg.flagged.filter(ok).filter((f) => cands.includes(f)) : [];
  if (cands.length > 1 && flagged.length) p.set("flagged", flagged.join(","));
}

function resolveParams(msg: ResolveRequest): string {
  const p = new URLSearchParams({ q: msg.q });
  if (msg.ca && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(msg.ca)) p.set("ca", msg.ca);
  if (msg.multiCa) p.set("multi", "1");
  setCands(p, msg);
  if (msg.tweet && msg.handle) {
    p.set("tweet", msg.tweet);
    p.set("handle", msg.handle);
    const sg = msg.signals ?? {};
    if (sg.reply !== undefined) p.set("reply", sg.reply ? "1" : "0");
    if (sg.tags !== undefined) p.set("tags", String(sg.tags));
    if (sg.views !== undefined) p.set("views", String(sg.views));
    if (sg.th) p.set("th", sg.th);
  } else if (msg.t) {
    p.set("t", String(msg.t));
  }
  return p.toString();
}

chrome.runtime.onMessage.addListener((msg: ResolveRequest | SightingsRequest | SubmitRequest | PillRequest | CallLogRequest, _sender, reply: (r: any) => void) => {
  if ((msg as { type?: string })?.type === "panel:open") {
    // Sidebar mode: open Chrome's side panel for this tab (needs the click's user gesture, so no
    // await before this call).
    const tabId = _sender.tab?.id;
    const sp = (chrome as any).sidePanel;
    if (!sp?.open || tabId === undefined) { reply({ ok: false }); return false; }
    sp.open({ tabId }).then(() => reply({ ok: true })).catch((e: unknown) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === "submit") {
    fetch(`${__CALLTRACE_API__}/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: msg.url, token: msg.token }),
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        reply(res.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? `HTTP ${res.status}` });
      })
      .catch((e) => reply({ ok: false, error: `backend unreachable: ${String(e)}` }));
    return true;
  }
  if (msg?.type === "sightings") {
    fetch(`${__CALLTRACE_API__}/sightings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: msg.items }),
      signal: AbortSignal.timeout(30_000),
    })
      .then(async (res) => reply(res.ok ? { ok: true, ...(await res.json()) } : { ok: false, error: `HTTP ${res.status}` }))
      .catch((e) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === "calllog") {
    fetch(`${__CALLTRACE_API__}/calllog?handle=${encodeURIComponent(String(msg.handle ?? ""))}`, { signal: AbortSignal.timeout(20_000) })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        reply(res.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? (res.status === 404 ? "backend has no /calllog yet: pull and restart the backend" : `HTTP ${res.status}`) });
      })
      .catch((e) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if ((msg as { type?: string })?.type === "quote") {
    const m = msg as unknown as { pool?: string; t?: number };
    const p = new URLSearchParams({ pool: String(m.pool ?? "") });
    if (m.t) p.set("t", String(m.t));
    fetch(`${__CALLTRACE_API__}/quote?${p}`, { signal: AbortSignal.timeout(10_000) })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        reply(res.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? `HTTP ${res.status}` });
      })
      .catch((e) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === "pill") {
    const p = new URLSearchParams({ q: String(msg.q ?? ""), tweet: String(msg.tweet ?? "") });
    if (msg.ca && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(msg.ca)) p.set("ca", msg.ca);
    if (msg.handle && /^[A-Za-z0-9_]{1,15}$/.test(msg.handle)) p.set("handle", msg.handle);
    if (msg.multiCa) p.set("multi", "1");
    setCands(p, msg);
    fetch(`${__CALLTRACE_API__}/pill?${p}`, { signal: AbortSignal.timeout(8_000) })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        reply(res.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? `HTTP ${res.status}` });
      })
      .catch((e) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type !== "resolve") return false;
  const friendly = (e: unknown): string => {
    const name = (e as { name?: string })?.name;
    if (name === "TimeoutError" || name === "AbortError")
      return "Calltrace backend is slow to answer right now. Hover again in a few seconds.";
    return `Calltrace backend unreachable (${__CALLTRACE_API__}). Is it running?`;
  };
  fetch(`${__CALLTRACE_API__}/resolve?${resolveParams(msg)}`, { signal: AbortSignal.timeout(12_000) })
    .then(async (res) => {
      const body = await res.json();
      if (!res.ok) return reply({ ok: false, error: body.error ?? `HTTP ${res.status}` });
      const imageUrl = body.imageUrl ? await logoDataUrl(body.imageUrl) : null;
      reply({ ok: true, ...body, imageUrl });
    })
    .catch((e) => reply({ ok: false, error: friendly(e) }));
  return true; // keep the channel open for the async reply
});
