// Popup: shows the build version, the backend it talks to, and whether that backend is up.
declare const __CALLTRACE_API__: string;
declare const __CALLTRACE_VERSION__: string;

const statusEl = document.getElementById("status")!;
document.getElementById("version")!.textContent = `v${__CALLTRACE_VERSION__} · ${__CALLTRACE_API__}`;

fetch(`${__CALLTRACE_API__}/health`)
  .then((r) => r.json())
  .then((h) => {
    statusEl.textContent = h.ok ? (h.cgKeyConfigured ? "Backend OK" : "Backend up, CG_KEY missing") : "Backend error";
  })
  .catch(() => { statusEl.textContent = "Backend not reachable (is it running?)"; });

export {};
