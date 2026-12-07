// Server-rendered receipt image (PNG, 1200x630). The same bytes serve the "Download image" button,
// the X share card (og:image) and anything else, so the downloaded and shared images are identical.

import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { interLight, interMedium, interRegular, monoMedium } from "./fonts.js";
import type { Receipt } from "../receipts.js";

const buf = (b64: string) => { const b = Buffer.from(b64, "base64"); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const FONTS = [
  { name: "Inter", data: buf(interLight), weight: 300 as const, style: "normal" as const },
  { name: "Inter", data: buf(interRegular), weight: 400 as const, style: "normal" as const },
  { name: "Inter", data: buf(interMedium), weight: 500 as const, style: "normal" as const },
  { name: "Mono", data: buf(monoMedium), weight: 500 as const, style: "normal" as const },
];

const LOGO = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#8DC63F"/><path d="M21.6 10.6A7.6 7.6 0 1 0 21.6 21.4" fill="none" stroke="#050605" stroke-width="3.6" stroke-linecap="round"/></svg>').toString("base64")}`;

export const SITE = "calltrace-web.vercel.app";

function usd(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "n/a";
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";
const short = (a: string) => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

// Minimal element helper (satori takes React-like objects; no JSX needed).
type El = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (El | string | null | false)[]): El =>
  ({ type, props: { style, children: children.filter((c) => c !== null && c !== false) } });

export function receiptElement(r: Receipt): El {
  const text = (r.tweetText ?? "").replace(/\s+/g, " ").trim();
  const clipped = text.length > 220 ? `${text.slice(0, 217)}…` : text;
  // Same background as the landing's "Real cases": black, thin green vertical stripes fading in from
  // the left, and a green glow on the right.
  const layer = (style: Record<string, unknown>) => h("div", { position: "absolute", left: 0, top: 0, width: 1200, height: 630, display: "flex", ...style });
  return h("div", { width: 1200, height: 630, display: "flex", position: "relative", background: "#050605", fontFamily: "Inter", color: "#fff", padding: 40, boxSizing: "border-box" },
    layer({ backgroundImage: "repeating-linear-gradient(90deg, rgba(141,198,63,0.10) 0px, rgba(141,198,63,0.10) 2px, rgba(0,0,0,0) 2px, rgba(0,0,0,0) 12px)" }),
    layer({ backgroundImage: "linear-gradient(90deg, rgba(5,6,5,1) 0%, rgba(5,6,5,0.85) 25%, rgba(5,6,5,0) 60%)" }),
    layer({ backgroundImage: "radial-gradient(60% 70% at 85% 50%, rgba(141,198,63,0.26), rgba(141,198,63,0) 70%)" }),
    h("div", { display: "flex", position: "relative", width: 1120, height: 550, boxSizing: "border-box", overflow: "hidden", border: "2px solid rgba(255,255,255,0.14)", borderRadius: 24, padding: "34px 40px" },
      // left: the receipt
      h("div", { display: "flex", flexDirection: "column", flex: 1, height: 478, paddingRight: 36 },
        h("div", { fontFamily: "Mono", fontSize: 20, color: "#A6E05A", letterSpacing: 2 }, "RECEIPT ON SOLANA"),
        h("div", { display: "flex", fontSize: 54, fontWeight: 400, marginTop: 14, letterSpacing: -1.5 },
          h("span", {}, `@${r.handle}`), h("span", { color: "rgba(255,255,255,0.55)", margin: "0 14px" }, "called"), h("span", { color: "#A6E05A" }, `$${r.symbol}`)),
        h("div", { display: "flex", alignItems: "baseline", marginTop: 14 },
          h("span", { fontFamily: "Mono", fontSize: 18, color: "rgba(255,255,255,0.6)", letterSpacing: 2, marginRight: 22 }, "MC AT THE TWEET"),
          h("span", { fontSize: 46, fontWeight: 300 }, usd(r.mcUsd))),
        clipped ? h("div", { display: "flex", marginTop: 22, paddingLeft: 18, borderLeft: "4px solid #8DC63F", fontSize: 24, lineHeight: 1.4, color: "rgba(255,255,255,0.8)", maxHeight: 136, overflow: "hidden" }, clipped) : null,
        h("div", { display: "flex", flexDirection: "column", marginTop: "auto", fontFamily: "Mono", fontSize: 17, color: "rgba(255,255,255,0.6)", lineHeight: 1.6 },
          h("span", {}, `Tweeted ${when(r.tweetedAt)} · tweet ${r.tweetId}`),
          h("span", {}, `Saved ${when(r.savedAt)} by ${short(r.saver)} · tx ${short(r.sig)}`),
          h("span", { color: "rgba(255,255,255,0.4)", fontSize: 15 }, "Market cap from CoinGecko data · Powered by CoinGecko API"))),
      // right: brand
      h("div", { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 270, height: 478, borderLeft: "1px dashed rgba(255,255,255,0.16)", paddingLeft: 30 },
        { type: "img", props: { src: LOGO, width: 150, height: 150, style: { borderRadius: 32 } } },
        h("div", { fontSize: 24, fontWeight: 500, marginTop: 26, textAlign: "center", lineHeight: 1.3 }, "Captured on Solana by Calltrace"),
        h("div", { fontFamily: "Mono", fontSize: 16, color: "#A6E05A", marginTop: 14 }, SITE))));
}

export async function receiptPng(r: Receipt): Promise<Buffer> {
  const svg = await satori(receiptElement(r) as any, { width: 1200, height: 630, fonts: FONTS });
  return new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
}
