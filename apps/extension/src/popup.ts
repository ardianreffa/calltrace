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

// "Diagnose this tab": reports what the content script sees on the current page, so a screenshot
// of the popup tells us whether the script runs and what X's cashtag markup looks like.
async function diagnose() {
  const out = document.getElementById("diag")!;
  out.textContent = "Checking…";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) { out.textContent = "No active tab"; return; }
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const ct = (globalThis as any).__calltrace;
        const dollarLinks = [...document.querySelectorAll("a")].filter((a) => /^\$[A-Za-z]/.test((a.textContent ?? "").trim()));
        const sample = dollarLinks[0];
        return {
          url: location.href.slice(0, 80),
          contentScript: ct ? `v${ct.version()} running` : "NOT running on this tab",
          stats: ct?.stats ?? null,
          articles: document.querySelectorAll("article").length,
          tweetText: document.querySelectorAll('[data-testid="tweetText"]').length,
          timeTags: document.querySelectorAll("time").length,
          timeWithDatetime: document.querySelectorAll("time[datetime]").length,
          statusLinks: document.querySelectorAll('a[href*="/status/"]').length,
          firstTime: document.querySelector("time")?.outerHTML.slice(0, 160) ?? null,
          dollarLinks: dollarLinks.length,
          sampleLink: sample ? sample.outerHTML.slice(0, 300) : null,
          sampleParent: sample?.parentElement ? sample.parentElement.outerHTML.slice(0, 200) : null,
        };
      },
    });
    out.textContent = JSON.stringify(res.result, null, 1);
  } catch (e) {
    out.textContent = `Cannot inspect this tab: ${String(e)}`;
  }
}
document.getElementById("diagnose")!.addEventListener("click", diagnose);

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
