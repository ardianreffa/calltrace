// Service worker: the only place that talks to the Calltrace backend.
import type { ResolveRequest, ResolveResult } from "./types";

declare const __CALLTRACE_API__: string;

chrome.runtime.onMessage.addListener((msg: ResolveRequest, _sender, reply: (r: ResolveResult) => void) => {
  if (msg?.type !== "resolve") return false;
  fetch(`${__CALLTRACE_API__}/resolve?q=${encodeURIComponent(msg.q)}${msg.t ? `&t=${msg.t}` : ""}`, { signal: AbortSignal.timeout(9_000) })
    .then(async (res) => {
      const body = await res.json();
      reply(res.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? `HTTP ${res.status}` });
    })
    .catch((e) => reply({ ok: false, error: `backend unreachable at ${__CALLTRACE_API__}: ${String(e)}` }));
  return true; // keep the channel open for the async reply
});
