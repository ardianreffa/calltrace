// Popup: shows the build version, the backend it talks to, and whether that backend is up.
declare const __CALLTRACE_API__: string;
declare const __CALLTRACE_VERSION__: string;

const statusEl = document.getElementById("status")!;
document.getElementById("version")!.textContent = `v${__CALLTRACE_VERSION__} · ${__CALLTRACE_API__}`;

const statusRow = document.getElementById("statusRow")!;
const setStatus = (text: string, cls: "ok" | "warn" | "bad") => { statusEl.textContent = text; statusRow.className = `status ${cls}`; };

fetch(`${__CALLTRACE_API__}/health`)
  .then((r) => r.json())
  .then((h) => {
    if (!h.ok) setStatus("Backend error", "bad");
    else if (!h.cgKeyConfigured) setStatus("Backend up, CG_KEY missing", "warn");
    else setStatus("Backend OK", "ok");
  })
  .catch(() => setStatus("Backend not reachable (is it running?)", "bad"));

export {};

// Passive sighting toggle (on by default), read live by the content script.
const sightingBox = document.getElementById("sighting") as HTMLInputElement;
chrome.storage.local.get({ sighting: true }).then((v) => { sightingBox.checked = v.sighting !== false; });
sightingBox.addEventListener("change", () => { chrome.storage.local.set({ sighting: sightingBox.checked }); });


// Card view: floating hover card or Chrome's side panel. Picking Sidebar opens the panel right
// away (the popup click is the user gesture Chrome requires).
const viewHint = document.getElementById("viewHint")!;
const openBtn = document.getElementById("openPanel") as HTMLButtonElement;
const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="view"]')];
const sidePanel = (chrome as any).sidePanel;
function openSidePanel() {
  chrome.windows.getCurrent().then((w) => sidePanel?.open?.({ windowId: w.id })).catch(() => {});
}
function paintView(view: string) {
  for (const r of radios) r.checked = r.value === view;
  viewHint.textContent = view === "sidebar"
    ? "Hover or click a pill on X: its card shows in Chrome's side panel. Clicking a pill opens the panel."
    : "The card floats next to the pill you hover.";
  openBtn.hidden = view !== "sidebar" || !sidePanel?.open;
}
chrome.storage.local.get({ view: "hover" }).then((v) => paintView(v.view === "sidebar" ? "sidebar" : "hover"));
for (const r of radios) r.addEventListener("change", () => {
  if (!r.checked) return;
  void chrome.storage.local.set({ view: r.value });
  paintView(r.value);
  if (r.value === "sidebar") openSidePanel();
});
openBtn.addEventListener("click", openSidePanel);
