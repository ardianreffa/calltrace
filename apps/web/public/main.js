// Scroll reveals, count-up numbers and the rotating real cases. No tracking.
document.documentElement.classList.remove("no-js");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmt = (el, v) => {
  const d = (el.dataset.count.split(".")[1] || "").length;
  const sign = v < 0 ? "−" : "";
  el.textContent = `${sign}${el.dataset.prefix || ""}${Math.abs(v).toFixed(d)}${el.dataset.suffix || ""}`;
};
const countUp = (el) => {
  const to = parseFloat(el.dataset.count);
  if (reduce) return fmt(el, to);
  const t0 = performance.now(), dur = 1400;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    fmt(el, to * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};

const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    e.target.classList.add("is-in");
    e.target.querySelectorAll("[data-count]").forEach(countUp);
    io.unobserve(e.target);
  }
}, { threshold: 0.2 });
document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

// Demo video: set DEMO_VIDEO to a YouTube embed URL (https://www.youtube-nocookie.com/embed/ID) or an .mp4 path.
const DEMO_VIDEO = "";
if (DEMO_VIDEO) {
  const slot = document.getElementById("video-slot");
  slot.innerHTML = DEMO_VIDEO.endsWith(".mp4")
    ? `<video src="${DEMO_VIDEO}" controls playsinline preload="metadata"></video>`
    : `<iframe src="${DEMO_VIDEO}" title="Calltrace demo" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe>`;
}

// Real cases: rotate through live front-run indications from the backend (GET /cases, public
// data only, cached at the CDN). Falls back to the verified TIGRINO case if the API is down.
const API = "https://calltrace-nine.vercel.app";
const FALLBACK = [{ handle: "imsheepsol", symbol: "TIGRINO", status: "bought_before", boughtBeforeUsd: 13800, soldAfterUsd: 0, changePct: -99.5, tweetId: null, evidenceTx: null }];
const ROTATE_MS = 7000;
const $ = (id) => document.getElementById(id);
const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/, TWEET_RE = /^\d{5,25}$/, TX_RE = /^[1-9A-HJ-NP-Za-km-z]{60,100}$/;
const usdShort = (v) => (v >= 1e6 ? { n: v / 1e6, s: "M" } : v >= 1e3 ? { n: v / 1e3, s: "K" } : { n: v, s: "" });

function setNum(el, value, prefix, suffix) {
  el.dataset.count = value.toFixed(1);
  el.dataset.prefix = prefix;
  el.dataset.suffix = suffix;
  el.classList.toggle("down", value < 0);
  if (el.closest(".is-in")) countUp(el); else fmt(el, value);
}

function setChange(el, pct) {
  if (typeof pct === "number" && Number.isFinite(pct)) setNum(el, pct, pct > 0 ? "+" : "", "%");
  else { el.textContent = "n/a"; el.classList.toggle("down", false); }
}

function link(href, text) {
  const a = document.createElement("a");
  a.href = href; a.target = "_blank"; a.rel = "noopener"; a.textContent = text;
  return a;
}

function render(c, i, n) {
  const sym = String(c.symbol || "?").slice(0, 16).toUpperCase();
  const bought = usdShort(c.boughtBeforeUsd);
  $("case-handle").textContent = `@${c.handle}`;
  $("case-symbol").textContent = `$${sym}`;
  setNum($("case-bought"), bought.n, "$", bought.s);
  setChange($("case-change"), c.changePct);
  const links = $("case-links");
  links.replaceChildren();
  if (TWEET_RE.test(c.tweetId || "")) links.append(link(`https://x.com/${c.handle}/status/${c.tweetId}`, "VIEW THE TWEET ↗"));
  if (TX_RE.test(c.evidenceTx || "")) links.append(link(`https://solscan.io/tx/${c.evidenceTx}`, "SOLSCAN EVIDENCE ↗"));
  $("case-pos").textContent = `${i + 1} / ${n}`;
  // The hero card mirrors the same case.
  $("hc-symbol").textContent = `$${sym}`;
  $("hc-logo").textContent = sym[0] || "?";
  $("hc-meta").textContent = `CALLED BY @${c.handle.toUpperCase()}`;
  setChange($("hc-change"), c.changePct);
  // Two tiers: sold within hours after the tweet (red) or holding before it (yellow).
  const sold = c.status === "sold_into_call";
  const label = sold ? "SOLD INTO CALL" : "HOLDING BEFORE TWEET";
  $("case-status").textContent = label;
  $("case-status").classList.toggle("sold", sold);
  $("hc-fr-head").textContent = sold ? "▲ SOLD INTO CALL" : label;
  $("hc-frbox").classList.toggle("sold", sold);
  const strong = document.createElement("strong");
  strong.textContent = `$${bought.n.toFixed(1)}${bought.s}`;
  if (sold && c.soldAfterUsd > 0) {
    const s2 = document.createElement("strong");
    const so = usdShort(c.soldAfterUsd);
    s2.textContent = `$${so.n.toFixed(1)}${so.s}`;
    $("hc-fr").replaceChildren(`@${c.handle}'s listed wallet bought `, strong, " before this tweet and sold ", s2, " within hours after.");
  } else {
    $("hc-fr").replaceChildren(`@${c.handle}'s listed wallet bought `, strong, c.soldAfterUsd > 0 ? " before this tweet, then sold only later." : " before this tweet and has not sold.");
  }
}

async function startCases() {
  let cases = FALLBACK;
  try {
    const res = await fetch(`${API}/cases`, { mode: "cors" });
    if (res.ok) {
      const body = await res.json();
      const live = (body.cases || []).filter((c) => HANDLE_RE.test(c.handle || "") && c.symbol && c.boughtBeforeUsd > 0);
      if (live.length) { cases = live; $("case-live").hidden = false; }
    }
  } catch { /* keep the fallback */ }
  let i = 0;
  render(cases[0], 0, cases.length);
  if (cases.length < 2) return;
  $("case-nav").hidden = false;
  const prog = $("case-progress");
  prog.hidden = false;
  prog.style.setProperty("--dur", `${ROTATE_MS}ms`);
  const body = $("case-body"), card = $("hero-card");
  let timer;
  const restart = () => {
    prog.classList.toggle("run", false);
    void prog.offsetWidth;
    prog.classList.toggle("run", true);
    timer = setTimeout(() => go(i + 1), ROTATE_MS);
  };
  const go = (next) => {
    clearTimeout(timer);
    body.classList.add("swap");
    card.classList.add("swap");
    setTimeout(() => {
      i = (next + cases.length) % cases.length;
      render(cases[i], i, cases.length);
      body.classList.toggle("swap", false);
      card.classList.toggle("swap", false);
    }, reduce ? 0 : 420);
    restart();
  };
  $("case-prev").addEventListener("click", () => go(i - 1));
  $("case-next").addEventListener("click", () => go(i + 1));
  restart();
}
startCases();
