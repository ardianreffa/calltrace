// Scroll reveals and count-up numbers. No tracking, no external requests.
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
