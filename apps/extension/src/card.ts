// Card look ("01 Glow", design spec v3): black card, CoinGecko green glow and stepped chart,
// white light grotesk type, small mono labels. Pure render helpers; behaviour lives in content.ts.

import { age, shortDate, usd } from "./format";
import type { Receipt, CallLog, ExitLiquidity, FromLaunch, FrontRunCheck, PoolSummary, SinceTweet, Timeline, TimelineEntry, TokenSafety, FirstBuyers } from "./types";

export const ATTRIBUTION = "Powered by CoinGecko API";

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// Signed percent with a true minus sign.
export function pct(n: number) {
  const body = Math.abs(n) >= 100 ? Math.abs(n).toFixed(0) : Math.abs(n).toFixed(1);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${body}%`;
}

const SANS = `"Helvetica Neue","CT Inter Tight",Helvetica,Arial,sans-serif`;
const MONO = `"CT JetBrains Mono","JetBrains Mono",ui-monospace,Menlo,monospace`;

export const CARD_CSS = `
  .card{display:none;position:fixed;width:340px;box-sizing:border-box;max-height:calc(100vh - 16px);overflow:hidden;overscroll-behavior:contain;
    border-radius:18px;background:#050605;color:#fff;border:1px solid rgba(255,255,255,.14);box-shadow:0 24px 60px rgba(0,0,0,.45);
    font:400 13px/1.4 ${SANS};pointer-events:auto;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.2) transparent}
  .card.open{display:flex;flex-direction:column} .card>*{flex-shrink:0}
  .card.pinned{border-color:#8DC63F;box-shadow:0 0 0 1px #8DC63F,0 0 28px rgba(141,198,63,.35),0 24px 60px rgba(0,0,0,.55)}
  .mono{font-family:${MONO};font-weight:500;letter-spacing:.06em;text-transform:uppercase}
  .mut{color:rgba(255,255,255,.58)} .up{color:#A6E05A} .down{color:#FF8A75} a{color:#A6E05A;text-decoration:none} a:hover{text-decoration:underline}
  .top{position:relative;padding:14px 16px 0}
  .glow{position:absolute;left:-40px;right:-40px;top:-120px;height:250px;pointer-events:none;
    background:radial-gradient(50% 50% at 50% 50%,rgba(166,224,90,.55) 0%,rgba(141,198,63,.28) 35%,rgba(141,198,63,.06) 62%,rgba(5,6,5,0) 75%)}
  .brand{position:relative;display:flex;cursor:grab;user-select:none;touch-action:none;justify-content:space-between;align-items:center}
  .top{cursor:grab;user-select:none;touch-action:none} .top button,.top a{cursor:pointer}
  .card.dragging,.card.dragging .brand,.card.dragging .top{cursor:grabbing;user-select:none} .brand button{cursor:pointer}
  .grip{display:inline-flex;align-items:center;justify-content:center;width:14px;height:22px;margin-left:-4px;color:rgba(255,255,255,.85);transition:color .15s}
  .brand:hover .grip,.card.dragging .grip{color:#A6E05A}
  .brand .l,.brand .r{display:flex;align-items:center;gap:7px}
  .mark{width:20px;height:20px;border-radius:4px;background:#8DC63F;display:inline-flex;align-items:center;justify-content:center}
  .brand .name{font:500 10.5px/1 ${MONO};letter-spacing:.08em}
  .chain{font:500 9.5px/1 ${MONO};letter-spacing:.06em;padding:5px 7px;border-radius:4px;border:1px solid rgba(255,255,255,.22);color:rgba(255,255,255,.85);background:rgba(5,6,5,.5)}
  .pin{width:28px;height:28px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:rgba(255,255,255,.75);background:rgba(5,6,5,.5);border:1px solid rgba(255,255,255,.22);padding:0}
  .zoom{width:28px;height:28px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:rgba(255,255,255,.75);background:rgba(5,6,5,.5);border:1px solid rgba(255,255,255,.22);padding:0}
  .zoom:hover:not(:disabled),.pin:hover{border-color:#8DC63F;color:#fff}
  .resize{position:absolute;right:2px;bottom:2px;width:16px;height:16px;display:flex;align-items:center;justify-content:center;cursor:nwse-resize;color:rgba(255,255,255,.45);z-index:3;touch-action:none}
  .resize:hover{color:#A6E05A}
  .card.pinned .pin{color:#050605;background:#8DC63F;border-color:#8DC63F}
  .tok{position:relative;display:flex;align-items:flex-end;justify-content:space-between;gap:8px;margin-top:22px}
  .tok .l{display:flex;align-items:center;gap:10px;min-width:0}
  .logo{width:38px;height:38px;flex:none;border-radius:50%;object-fit:cover;background:#1a1f16}
  .logo.fallback{display:inline-flex;align-items:center;justify-content:center;background:#8DC63F;color:#050605;font-weight:600;font-size:14px}
  .sym{font-size:30px;line-height:1;font-weight:400;letter-spacing:-.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ca{display:flex;align-items:center;margin-top:4px;font:400 10.5px ${MONO};color:rgba(255,255,255,.6);cursor:pointer}
  .copy{border:0;background:none;padding:2px 4px;cursor:pointer;color:#A6E05A;display:inline-flex;font:400 10px ${MONO}}
  .price{text-align:right;flex:none} .price .v{font-size:22px;line-height:1;font-weight:300;letter-spacing:-.03em} .price .d{font:500 10.5px ${MONO};margin-top:5px;letter-spacing:.04em}
  .rcpt{margin-top:10px} .rcpt-h{display:flex;justify-content:space-between;align-items:center;gap:8px}
  .rcpt-h .mono{font-size:10.5px;letter-spacing:.03em;color:rgba(255,255,255,.7);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .rcpt-save{flex:none;font:500 11px ${MONO};letter-spacing:.04em;padding:5px 10px;border-radius:999px;border:1px solid #8DC63F;color:#A6E05A}
  .rcpt-save:hover{background:rgba(141,198,63,.12);text-decoration:none}
  .rcpt-row{display:flex;gap:10px;justify-content:space-between;font-size:11.5px;margin-top:6px} .rcpt-row .mut{flex:1}
  .rcpt-more{display:block;font-size:11px;margin-top:6px} .rcpt-hint{font-size:11px;margin-top:5px;line-height:1.35}
  .verdict{position:relative;margin:8px 0 0;font-size:11.5px;line-height:1.35;font-weight:500;color:rgba(255,255,255,.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .verdict.down{color:#FF8A75} .verdict.up{color:#A6E05A}
  .amb{position:relative;margin:10px 0 0;padding:8px 10px;border-radius:8px;border:1px solid rgba(245,184,61,.4);background:rgba(245,184,61,.08);font-size:11.5px;color:#F5B83D}
  .hero{margin:16px 0 0;padding:0 16px}
  .hero .lab{display:flex;justify-content:space-between;font-size:9.5px;color:rgba(255,255,255,.55)}
  .big{font-size:60px;line-height:.95;font-weight:300;letter-spacing:-.06em;margin-top:6px}
  .chart{position:relative;margin-top:10px}
  .bars{display:flex;gap:2px;align-items:flex-end;height:74px;padding-top:18px;box-sizing:border-box;border-bottom:1px solid rgba(255,255,255,.18)}
  .bars span{flex:1;background:linear-gradient(180deg,#A6E05A 0%,#6A9E2E 30%,rgba(141,198,63,.25) 75%,rgba(141,198,63,0) 100%)}
  .bars span.pk{background:linear-gradient(180deg,#E4FFB8 0%,#A6E05A 25%,rgba(141,198,63,.2) 100%)}
  .peak{position:absolute;top:-4px;transform:translateX(-50%);font:500 9.5px/1 ${MONO};padding:4px 6px;border-radius:3px;background:#A6E05A;color:#050605;white-space:nowrap;text-transform:uppercase}
  .axis{display:flex;justify-content:space-between;font:400 9px ${MONO};color:rgba(255,255,255,.55);margin-top:5px;letter-spacing:.06em}
  .hero .na{margin-top:6px;font-size:12px}
  .stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));margin:14px 16px 0;border-top:1px solid rgba(255,255,255,.1)}
  .stats>div{padding:11px 0;border-bottom:1px solid rgba(255,255,255,.1)} .stats>div:nth-child(even){padding-left:14px;border-left:1px solid rgba(255,255,255,.1)}
  .stats .k{font-size:9px;color:rgba(255,255,255,.55)} .stats .v{font-size:19px;font-weight:300;letter-spacing:-.03em;margin-top:3px}
  .sec{padding:16px 16px 0}
  .sec .hd{display:flex;justify-content:space-between;align-items:baseline;font-size:9.5px;color:rgba(255,255,255,.55)} .sec .hd b{color:#fff;font-weight:500}
  .row{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid rgba(255,255,255,.08)}
  .row.mine{background:linear-gradient(90deg,rgba(141,198,63,.14),rgba(141,198,63,0));margin:0 -16px;padding-left:16px;padding-right:16px}
  .row .n{font:400 10.5px ${MONO};color:rgba(255,255,255,.5);width:18px;flex:none}
  .row .who{flex:1;min-width:0} .row .h{display:flex;align-items:center;gap:5px;font-size:14px;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .row .m{font:400 10px ${MONO};color:rgba(255,255,255,.5);margin-top:2px;text-transform:uppercase}
  .row .p{font-size:14px;letter-spacing:-.02em;flex:none}
  .me{position:relative;overflow:hidden;margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;border-radius:10px;
    border:1px solid rgba(141,198,63,.45);background:radial-gradient(90% 140% at 0% 50%,rgba(141,198,63,.30),rgba(141,198,63,.04) 70%),#0A0E07}
  .me .lab{font-size:9px;letter-spacing:.08em;color:#A6E05A} .me .num{font-size:26px;line-height:1.05;font-weight:300;letter-spacing:-.04em;margin-top:3px}
  .me .of{font-size:14px;color:rgba(255,255,255,.6);letter-spacing:0} .me .sub{font-size:11px;color:rgba(255,255,255,.62);margin-top:2px}
  .tag{font:500 9.5px ${MONO};letter-spacing:.06em;text-transform:uppercase;padding:5px 8px;border-radius:4px;white-space:nowrap;flex:none}
  .tag.late{background:#F5B83D;color:#1A1204} .tag.early{background:#A6E05A;color:#050605}
  .card>.scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding-bottom:12px}
  .cltitle{position:relative;margin-top:12px} .cltitle .t{font-size:20px;letter-spacing:-.02em} .cltitle .s{font-size:9.5px;margin-top:4px}
  .row.cl .h a{color:#fff} .row.cl .badge{font-size:8.5px;padding:2px 5px;margin-left:6px}
  .ex b{font-weight:500;white-space:nowrap} .ex .sm{font-size:10.5px;margin-top:4px}
  .line{font-size:12px;margin-top:8px} .warn{margin-top:8px;font-size:11.5px;color:#F5B83D}
  .note{margin:10px 0 0;font-size:11px;line-height:1.45;color:rgba(255,255,255,.58)}
  .earlier{margin-top:6px;font-size:12.5px} .earlier summary{color:#A6E05A;cursor:pointer;list-style:none} .earlier summary::-webkit-details-marker{display:none}
  .earlier form{display:flex;gap:6px;margin-top:8px}
  .earlier input{flex:1;min-width:0;background:#0A0E07;color:#fff;border:1px solid rgba(141,198,63,.45);border-radius:6px;padding:6px 8px;font:400 11px ${MONO}}
  .earlier input:focus{outline:none;border-color:#A6E05A}
  .earlier button{background:#8DC63F;color:#050605;border:0;border-radius:6px;padding:0 12px;min-height:28px;font:500 10px ${MONO};letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
  .earlier .msg{margin-top:6px;font-size:11.5px;color:rgba(255,255,255,.62)} .earlier .msg.ok{color:#A6E05A}
  .fr{padding:16px 16px 14px} .fr .hd{font-size:9.5px;color:rgba(255,255,255,.55)}
  .frbox{margin-top:8px;padding:12px 14px;border-radius:10px;border:1px solid rgba(245,184,61,.4);background:rgba(245,184,61,.08)}
  .frbox .t{display:flex;align-items:center;gap:6px;font-size:15px;letter-spacing:-.02em;color:#F5B83D}
  .frbox p{margin:5px 0 0;font-size:12px;line-height:1.45} .frbox .ev{margin-top:6px;font-size:11px} .frbox .ev div{margin-top:2px}
  .frbox .ft{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;font-size:11px}
  .clean{margin-top:6px;display:flex;align-items:baseline;gap:8px} .clean b{font-size:22px;font-weight:300;letter-spacing:-.04em;color:#A6E05A}
  .clean span,.fr .none{font-size:12px;color:rgba(255,255,255,.6)} .fr .none{margin-top:6px} .fr .none b{color:#fff;font-weight:400}
  .foot{display:flex;justify-content:space-between;align-items:center;padding:12px 16px 14px;border-top:1px solid rgba(255,255,255,.1)}
  .foot a{font-size:12.5px} .foot .attr{font:400 9.5px ${MONO};letter-spacing:.04em;color:rgba(255,255,255,.55);text-transform:uppercase}
  .msgcard{padding:16px} .msgcard .attr{margin-top:10px;font:400 9.5px ${MONO};letter-spacing:.04em;color:rgba(255,255,255,.55);text-transform:uppercase}
  /* Compact single view (v0.8.1): one glance, no tabs. */
  .top{padding:12px 14px 0} .glow{top:-140px;height:220px}
  .tok{margin-top:12px} .logo{width:30px;height:30px} .sym{font-size:22px} .price .v{font-size:18px} .price .d{margin-top:3px;font-size:10px}
  .hero{margin-top:12px;padding:0 14px}
  .hrow{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:2px}
  .big{font-size:40px;line-height:1;margin-top:0;letter-spacing:-.05em}
  .badges{display:flex;flex-direction:column;align-items:flex-end;gap:4px;min-width:0}
  .badge{display:inline-flex;align-items:center;gap:5px;font:500 9.5px/1 ${MONO};letter-spacing:.05em;text-transform:uppercase;padding:5px 7px;border-radius:4px;white-space:nowrap;
    border:1px solid rgba(255,255,255,.18);color:rgba(255,255,255,.8);background:rgba(255,255,255,.04)}
  .badge b{font-weight:500;color:#fff} .badge.late{background:#F5B83D;border-color:#F5B83D;color:#1A1204} .badge.late b{color:#1A1204}
  .badge.early{background:#A6E05A;border-color:#A6E05A;color:#050605} .badge.early b{color:#050605}
  .badge.warn{border-color:rgba(245,184,61,.6);color:#F5B83D;background:rgba(245,184,61,.1)} .badge.ok{border-color:rgba(166,224,90,.5);color:#A6E05A}
  .chart{margin-top:8px} .bars{height:64px;padding-top:19px} .peak{top:0;padding:3px 5px;font-size:9px}
  .axis{display:none}
  .stats{display:flex;margin:10px 14px 0;border-top:1px solid rgba(255,255,255,.1);border-bottom:1px solid rgba(255,255,255,.1)}
  .stats>div{flex:1;min-width:0;padding:7px 0 7px 8px;border-bottom:0;border-left:1px solid rgba(255,255,255,.1)} .stats>div:first-child{padding-left:0;border-left:0}
  .stats>div:nth-child(even){padding-left:8px}
  .stats .k{font-size:8.5px} .stats .v{font-size:13px;margin-top:1px;white-space:nowrap}
  .sec{padding:10px 14px 0} .info{border:0;background:none;color:rgba(255,255,255,.55);cursor:pointer;padding:0 0 0 4px;font:inherit;vertical-align:baseline}
  .info:hover{color:#A6E05A}
  .row{gap:8px;padding:5px 0} .row.mine{margin:0 -14px;padding-left:14px;padding-right:14px}
  .row .n{width:16px;font-size:10px} .row .h{font-size:13px;flex:1;min-width:0}
  .row .d{font:400 9.5px ${MONO};color:rgba(255,255,255,.5);text-transform:uppercase;white-space:nowrap;flex:none}
  .row .p{font-size:13px;min-width:52px;text-align:right}
  .line{font-size:11px;margin-top:5px} .warn{font-size:11px;margin-top:5px}
  .note{display:none;margin-top:6px;font-size:10.5px} .note.show{display:block}
  .earlier{margin-top:6px;font-size:11.5px}
  .fr{padding:10px 14px 0} .frbox{margin-top:6px;padding:9px 11px} .frbox .t{font-size:13px} .frbox p{font-size:11.5px;margin-top:3px} .frbox .ev{margin-top:4px;line-height:1.5} .frbox .ev>span{white-space:nowrap} .frbox .ft{margin-top:5px}
  .foot{margin-top:10px;padding:9px 14px 10px} .foot a{font-size:11.5px} .foot .attr{font-size:9px}  .price .d{display:flex;gap:7px;justify-content:flex-end;font-size:9.5px} .price .d i{font-style:normal;color:rgba(255,255,255,.5)}
  .amber{color:#F5B83D} .sl{color:rgba(255,255,255,.35);margin:0 1px}
  .fc{display:flex;align-items:center;gap:8px;margin:8px 14px 0;font-size:13px}
  .fc .k{font-size:8.5px;color:rgba(255,255,255,.55);text-transform:uppercase;letter-spacing:.08em;flex:none}
  .fc .h{display:flex;align-items:center;gap:5px;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .fc .d{font:400 9.5px ${MONO};color:rgba(255,255,255,.5);text-transform:uppercase;white-space:nowrap} .fc .p{min-width:52px;text-align:right}
  .more{display:block;width:calc(100% - 28px);margin:10px 14px 0;padding:7px 0;border:1px solid rgba(141,198,63,.35);border-radius:6px;background:rgba(141,198,63,.06);
    color:#A6E05A;font:500 10px ${MONO};letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
  .more:hover{background:rgba(141,198,63,.14);border-color:#A6E05A}
  .details{display:none} .card.expanded .details{display:block}
  /* Sticky layout: header, coin data and footer stay put; only Details scrolls inside the card. */
  .card>.details{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.2) transparent;
    border-top:1px solid rgba(255,255,255,.08);margin-top:12px;padding-bottom:14px;-webkit-mask-image:linear-gradient(#000 calc(100% - 14px),transparent);mask-image:linear-gradient(#000 calc(100% - 14px),transparent)}
  .details .chart{margin:10px 14px 0}
  .stats.mini{margin:6px 0 0}
  .kvline{display:flex;align-items:center;gap:12px;margin-top:6px;font-size:12px;flex-wrap:wrap} .kvline i{font-style:normal;font-size:8.5px;color:rgba(255,255,255,.55);text-transform:uppercase;margin-right:3px}
  .copyca{margin-left:auto;background:none;border:1px solid rgba(255,255,255,.2);border-radius:5px;color:#fff;font:500 9.5px ${MONO};letter-spacing:.05em;text-transform:uppercase;padding:4px 7px;cursor:pointer}
  .copyca:hover{border-color:#A6E05A;color:#A6E05A}
  .badge{font-size:9px;padding:4px 6px} .badge.mid{background:#F5B83D;border-color:#F5B83D;color:#1A1204}
  .badge.late{background:#FF8A75;border-color:#FF8A75;color:#1A0703} .badge.danger{background:rgba(255,138,117,.14);border-color:#FF8A75;color:#FF8A75}
  .top{padding:14px 16px 0} .tok{margin-top:16px} .hero{margin-top:18px;padding:0 16px} .hrow{margin-top:4px}
  .stats{margin:16px 16px 0} .stats>div{padding:10px 0 10px 10px} .stats>div:first-child{padding-left:0}
  .fc{display:block;margin:0;padding:14px 16px 0} .fc .hd{display:flex;justify-content:space-between;align-items:baseline;font-size:9.5px;color:rgba(255,255,255,.55)} .fc .hd b{color:#fff;font-weight:500}
  .fc .row{border-bottom:0;padding-bottom:0}
  .sec{padding:16px 16px 0} .row{gap:10px;padding:9px 0} .row.mine{margin:0 -16px;padding-left:16px;padding-right:16px}
  .row .who{flex:1;min-width:0} a.h,.row .h{display:flex;align-items:center;gap:5px;font-size:13.5px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  a.h:hover{color:#A6E05A;text-decoration:none}
  .row .m{font:400 9.5px ${MONO};color:rgba(255,255,255,.5);margin-top:3px;text-transform:uppercase;letter-spacing:.03em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .line{margin-top:8px} .warn{margin-top:8px} .earlier{margin-top:10px}
  .more{margin:16px 16px 0;width:calc(100% - 32px);padding:8px 0}
  .details{padding-bottom:4px} .details .chart{margin:16px 16px 0}
  .fr{padding:16px 16px 0} .frbox{margin-top:0;padding:11px 13px}
  .stats.mini{margin:8px 0 0} .kvline{margin-top:8px}
  .foot{margin-top:16px;padding:11px 16px 12px}
  .top{padding-top:22px} .grip{position:absolute;left:50%;top:-17px;transform:translateX(-50%);width:44px;height:14px;margin:0;border-radius:7px;color:rgba(255,255,255,.8)}
  .brand:hover .grip,.card.dragging .grip{color:#A6E05A;background:rgba(141,198,63,.12)}
  .details .axis{display:flex;margin:5px 0 0;font-size:8.5px}
  button:focus{outline:none} button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid #A6E05A;outline-offset:2px}
  .row.fb .wl{display:flex;align-items:center;gap:6px;min-width:0} .row.fb a.h{flex:none;font:400 12.5px ${MONO};letter-spacing:0}
  .kol{font:500 9px ${MONO};text-transform:uppercase;letter-spacing:.05em;padding:2px 5px;border-radius:3px;background:rgba(245,184,61,.14);color:#F5B83D;border:1px solid rgba(245,184,61,.5)}
  .row.fb .p a{font-size:12.5px}
  .tok .l{flex:1;min-width:0} .chg{display:flex;gap:10px;justify-content:flex-end;margin-top:6px;font:500 9.5px ${MONO};letter-spacing:.04em;white-space:nowrap} .chg i{font-style:normal;color:rgba(255,255,255,.5)} .sym.long{font-size:17px} .sym.xlong{font-size:14px;letter-spacing:-.02em}
  .capline{margin-top:6px;font-size:12px;color:rgba(255,255,255,.75)} .capline b{font-weight:500;color:#fff} .capline b.up{color:#A6E05A} .capline b.down{color:#FF8A75}
  .story{margin-top:8px;font-size:12px;color:rgba(255,255,255,.75)} .story b{font-weight:500}
  .badge.hold{background:rgba(245,184,61,.14);border-color:#F5B83D;color:#F5B83D}
  .fc.frh .hd span:first-child{color:#F5B83D} .fc.frh .line{margin-top:6px;font-size:12.5px} .fc.frh b{font-weight:500;color:#fff}
  .frbox.red{border-color:rgba(255,138,117,.45);background:rgba(255,138,117,.08)} .frbox.red .t{color:#FF8A75}
  .fc.frs .hd span:first-child{color:#FF8A75} .fc.frs .line{margin-top:6px;font-size:12.5px} .fc.frs b{font-weight:500;color:#fff}
  .ca{white-space:nowrap} .price .d{gap:5px;font-size:9px;white-space:nowrap} .price .d span{white-space:nowrap}
`;

const MARK = `<span class="mark" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#050605" stroke-width="3.2" stroke-linecap="round"><path d="M16.6 7.4A6.2 6.2 0 1 0 16.6 16.6"/></svg></span>`;
const PIN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg>`;
const COPY = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>`;
export const TICK = `<svg width="13" height="13" viewBox="0 0 24 24" role="img" aria-label="Verified author"><title>Author confirmed on X</title><circle cx="12" cy="12" r="10" fill="#8DC63F"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#050605" stroke-width="2.6"/></svg>`;
const WARN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg>`;

export const SOLANA_BADGE = `<span class="chain" title="Solana">SOLANA</span>`;

// Brand row: icon + CALLTRACE, the SOLANA badge, and the pin button.
export function brandHtml(pinned: boolean): string {
  return `<div class="brand" title="Drag to move"><span class="grip" aria-hidden="true"><svg width="24" height="10" viewBox="0 0 24 10" fill="currentColor"><circle cx="4" cy="2.5" r="1.9"/><circle cx="12" cy="2.5" r="1.9"/><circle cx="20" cy="2.5" r="1.9"/><circle cx="4" cy="8" r="1.9"/><circle cx="12" cy="8" r="1.9"/><circle cx="20" cy="8" r="1.9"/></svg></span><div class="l">${MARK}<span class="name">CALLTRACE</span></div>
    <div class="r">${SOLANA_BADGE}<button class="zoom" type="button" aria-label="Bigger card" title="Bigger card"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></button><button class="pin" type="button" aria-label="${pinned ? "Unpin card" : "Pin card"}" title="${pinned ? "Unpin (Esc)" : "Pin open"}">${PIN}</button></div></div>`;
}

export function messageHtml(text: string, pinned: boolean): string {
  return `<div class="top"><div class="glow"></div>${brandHtml(pinned)}</div><div class="msgcard"><div class="mut">${text}</div><div class="attr">${ATTRIBUTION}</div></div>`;
}

export function logoHtml(url: string | null, symbol: string): string {
  const initial = escapeHtml((symbol.replace(/^\$/, "")[0] ?? "?").toUpperCase());
  const fallback = `<span class="logo fallback">${initial}</span>`;
  if (!url || !(url.startsWith("https://") || url.startsWith("data:image/"))) return fallback;
  return `<img class="logo" src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer" data-initial="${initial}">`;
}

export const shortAddr = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

// One small change chip, e.g. "1h +2.4%", green or red.
function chg(label: string, v: number | null | undefined): string {
  if (v === null || v === undefined || (label !== "24h" && Math.abs(v) < 0.05)) return "";
  return `<span class="${v >= 0 ? "up" : "down"}"><i>${label}</i> ${v >= 0 ? "▲" : "▼"} ${pct(Math.abs(v)).replace(/^\+/, "")}</span>`;
}

// Long tickers get a smaller size instead of being cut ("BUTT…"); ellipsis stays as a last resort.
const symLen = (escaped: string) => escaped.replace(/&[a-z#0-9]+;/gi, "x").length;

export function tokenHtml(p: PoolSummary, symbol: string, imageUrl: string | null): string {
  const chips = [chg("5m", p.change5mPct), chg("1h", p.change1hPct), chg("24h", p.change24hPct)].filter(Boolean).join("");
  return `<div class="tok"><div class="l">${logoHtml(imageUrl, symbol)}<div style="min-width:0">
      <div class="sym${symLen(symbol) > 11 ? " xlong" : symLen(symbol) > 7 ? " long" : ""}" title="${symbol}">${symbol}</div>
      <div class="ca" title="Click to copy the contract address">${escapeHtml(shortAddr(p.tokenAddress))}<button class="copy" type="button" aria-label="Copy contract address">${COPY}</button></div>
    </div></div>
    <div class="price"><div class="v">${usd(p.priceUsd)}</div></div></div>
    ${chips ? `<div class="chg">${chips}</div>` : ""}`;
}

// Stepped bars from the price path since the tweet, with the peak tagged.
export function chartHtml(path: number[], peak: number | null): string {
  if (path.length < 2) return "";
  const lo = Math.min(...path);
  const hi = Math.max(...path);
  // A flat line draws as empty bars: the story line above already says it, so skip the chart.
  if (!(hi > 0) || (hi - lo) / hi < 0.001) return "";
  const span = hi - lo || hi || 1;
  const peakIdx = path.indexOf(hi);
  const bars = path.map((v, i) => `<span${i === peakIdx ? ' class="pk"' : ""} style="height:${Math.round(12 + ((v - lo) / span) * 88)}%"></span>`).join("");
  const left = (((peakIdx + 0.5) / path.length) * 100).toFixed(1);
  const tag = peak !== null ? `<div class="peak" style="left:clamp(40px,${left}%,calc(100% - 40px))">▲ Peak ${usd(peak)}</div>` : "";
  return `<div class="chart">${tag}<div class="bars" role="img" aria-label="Price since the tweet">${bars}</div>
    <div class="axis"><span>TWEET</span><span>NOW</span></div></div>`;
}

function span(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

// "Who is exit liquidity" in one line: how high it went after the tweet, and where it is now.
export function storyHtml(st: SinceTweet): string {
  const now = st.changePct;
  if (now === null || !(st.priceAtTweet > 0)) return "";
  const nowTxt = `now <b class="${now >= 0 ? "up" : "down"}">${pct(now)}</b>`;
  const peak = st.peakSinceTweet;
  const peakPct = peak !== null ? ((peak - st.priceAtTweet) / st.priceAtTweet) * 100 : null;
  if (peakPct === null || peakPct < 1) return `<div class="story">Never above the tweet price → ${nowTxt}</div>`;
  const within = st.peakAt ? ` within ${span(Date.parse(st.peakAt) - Date.parse(st.tweetedAt))}` : "";
  return `<div class="story">Peak <b class="up">${pct(peakPct)}</b>${within} after tweet → ${nowTxt}</div>`;
}

// Whose tweet the number is measured from, and when: the same ticker shows a different number on
// every tweet because each tweet has its own start price.
function sinceLabel(who: string | undefined, tweetedAt?: string): string {
  const w = who ? `@${escapeHtml(who)}` : "this tweet";
  if (!tweetedAt) return `Since ${w}`;
  const ms = Date.parse(tweetedAt);
  const recent = Date.now() - ms < 24 * 3600_000;
  const when = recent ? `${age(tweetedAt)} ago` : new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  return `Since ${w} · ${escapeHtml(when)}`;
}

// "Called at $280K MC → now $544K MC": the tweet-time cap is the current cap scaled by the
// price change (same supply), so it needs no extra lookup. FDV when there is no market cap.
function capUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K`;
  return `$${Math.round(n)}`;
}

export function capLineHtml(st: SinceTweet, p: Pick<PoolSummary, "priceUsd" | "marketCapUsd" | "fdvUsd">): string {
  const nowCap = p.marketCapUsd || p.fdvUsd || null;
  const price = p.priceUsd ?? 0;
  if (!nowCap || !(price > 0) || !(st.priceAtTweet > 0)) return "";
  const label = p.marketCapUsd ? "MC" : "FDV";
  const atCap = nowCap * (st.priceAtTweet / price);
  const cls = nowCap >= atCap ? "up" : "down";
  return `<div class="capline">Called at <b>${capUsd(atCap)} ${label}</b> → now <b class="${cls}">${capUsd(nowCap)} ${label}</b></div>`;
}

// One plain-English line at the top of the card for people new to crypto: what happened since
// the tweet, built only from data the card already shows. Front-run stays an "indication".
export function verdict(st: SinceTweet | null, fr: FrontRunCheck | null, ex: ExitLiquidity | null): { text: string; tone: "up" | "down" | "flat" } | null {
  const c = st?.changePct ?? null;
  const parts: string[] = [];
  let tone: "up" | "down" | "flat" = "flat";
  if (fr?.status === "sold_into_call") { parts.push("Indication: caller sold into it"); tone = "down"; }
  else if (fr?.status === "bought_before") { parts.push("Indication: caller bought first"); tone = "down"; }
  const loss = ex && ex.wallets >= 5 && ex.atLossPct !== null ? Math.round(ex.atLossPct) : null;
  const buyers = loss === null ? null : loss >= 50 ? `${loss}% of buyers losing` : loss <= 30 ? "most buyers in profit" : "buyers mixed";
  let price: string | null = null;
  if (c !== null && Number.isFinite(c)) {
    if (c >= 100) price = `Up ${(1 + c / 100).toFixed(c >= 900 ? 0 : 1)}x since this tweet`;
    else if (c >= 10) price = `Up ${Math.round(c)}% since this tweet`;
    else if (c > -10) price = "About flat since this tweet";
    else price = `Down ${Math.round(-c)}% since this tweet`;
    if (!parts.length) tone = c >= 10 ? "up" : c <= -10 ? "down" : "flat";
  }
  if (parts.length) { const p2 = price?.replace(" since this tweet", ""); const second = buyers ?? (p2 ? p2[0].toLowerCase() + p2.slice(1) : null); if (second) parts.push(second); }
  else if (price) { parts.push(price); if (buyers) parts.push(buyers); }
  if (!parts.length) return null;
  if (loss !== null && loss >= 50) tone = "down";
  return { text: parts.join(" · "), tone };
}

export function verdictHtml(st: SinceTweet | null, fr: FrontRunCheck | null, ex: ExitLiquidity | null): string {
  const v = verdict(st, fr, ex);
  return v ? `<div class="verdict ${v.tone}" title="${escapeHtml(v.text)}">${escapeHtml(v.text)}</div>` : "";
}

export function heroHtml(st: SinceTweet | null, error: string | null, badges = "", who?: string, pool?: Pick<PoolSummary, "priceUsd" | "marketCapUsd" | "fdvUsd">): string {
  const side = badges ? `<div class="badges">${badges}</div>` : "";
  if (!st) {
    if (!error && !badges) return "";
    return `<div class="hero"><div class="lab mono"><span>${sinceLabel(who)}</span></div>
      <div class="hrow"><div class="na mut">${error ? `Unavailable (${escapeHtml(error)})` : ""}</div>${side}</div></div>`;
  }
  const ch = st.changePct;
  const big = ch === null ? "n/a" : pct(ch);
  return `<div class="hero">
    <div class="lab mono"><span title="Each tweet has its own start price, so the same token shows a different number on different tweets">${sinceLabel(who, st.tweetedAt)}</span><span>At tweet ${usd(st.priceAtTweet)}</span></div>
    <div class="hrow"><div class="big">${big}</div>${side}</div>
    ${pool ? capLineHtml(st, pool) : ""}
    ${storyHtml(st)}
  </div>`;
}

// Small status badges beside the big number: where this tweet sits among callers, and the
// front-run tier. The details live further down in Details.
// "+480%" under 10x, "52×" above: how much the token had already run.
export function runText(pctUp: number): string {
  return pctUp >= 900 ? `${Math.round(pctUp / 100 + 1).toLocaleString("en-US")}×` : pct(pctUp);
}

export const isSoldIntoCall = (fr: FrontRunCheck | null) => fr?.status === "sold_into_call";
export const isHoldingBefore = (fr: FrontRunCheck | null) => fr?.status === "bought_before";

export function badgesHtml(_tl: Timeline | null, fr: FrontRunCheck | null, _frError: string | null, fromLaunch: FromLaunch | null = null): string {
  const out: string[] = [];
  // On-chain fact for any token: how far it had run from launch before this tweet.
  if (fromLaunch && Number.isFinite(fromLaunch.changePct)) {
    const c = fromLaunch.changePct;
    const cls = c <= 100 ? "early" : c <= 1000 ? "mid" : "late";
    const word = c >= 0 ? `Up ${runText(c)}` : `Down ${pct(c)}`;
    const title = `Price at this tweet ${usd(fromLaunch.priceAtTweet)} vs the first buy after launch ${usd(fromLaunch.launchPriceUsd)} (on-chain)`;
    out.push(`<span class="badge ${cls}" title="${escapeHtml(title)}">${word} from launch</span>`);
  }
  if (isSoldIntoCall(fr)) out.push(`<span class="badge danger" title="Details below: wallet trades around this tweet">⚠ Sold into call</span>`);
  else if (isHoldingBefore(fr)) out.push(`<span class="badge hold" title="Details below: the caller's wallet bought before this tweet">Holding before tweet</span>`);
  return out.join("");
}

export function statsHtml(p: PoolSummary): string {
  const cap: [string, number | null] = p.marketCapUsd ? ["Mcap", p.marketCapUsd] : ["FDV", p.fdvUsd ?? null];
  const t = p.txns1h ?? null;
  const bs = t
    ? `<span class="up">${compact(t.buys)}</span><span class="sl">/</span><span class="down">${compact(t.sells)}</span>`
    : "n/a";
  const bsTitle = t
    ? `Last hour: ${t.buys} buys, ${t.sells} sells${t.buyers !== null && t.sellers !== null ? ` (${t.buyers} buyers, ${t.sellers} sellers)` : ""}`
    : "Buys / sells in the last hour";
  const kv: [string, string, string][] = [
    [cap[0], usd(cap[1]), p.marketCapUsd ? "Market cap" : "Fully diluted valuation"],
    ["Liq", usd(p.liquidityUsd), "Liquidity"],
    ["Vol 24h", usd(p.volume24hUsd ?? null), "Volume 24h"],
    ...(t && t.buys + t.sells === 0 ? [] : [["Buy/Sell 1h", bs, bsTitle] as [string, string, string]]),
  ];
  return `<div class="stats">${kv.map(([k, v, full]) => `<div title="${escapeHtml(full)}"><div class="k mono">${k}</div><div class="v">${v}</div></div>`).join("")}</div>`;
}

// 1234 -> 1.2K, for tight cells.
function compact(n: number): string {
  return n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}

// First view. Young pools (< 7 days): the earliest credible caller. Older tokens: how many
// credible calls in the last 24h and the most viewed one; the all-time earliest stays in Details.
const YOUNG_FIRST_VIEW_MS = 7 * 86_400_000;
export function firstCallerHtml(tl: Timeline | null, poolCreatedAt: string | null, fr: FrontRunCheck | null = null): string {
  if (fr && isSoldIntoCall(fr)) {
    return `<div class="fc frs"><div class="hd mono"><span>⚠ Sold into call</span><span>indication · details below</span></div>
      <div class="line">@${escapeHtml(fr.handle)}'s wallet bought <b>${usd(fr.boughtBeforeUsd)}</b> before this tweet and sold <b>${usd(fr.soldAfterUsd)}</b> after it.</div></div>`;
  }
  if (fr && isHoldingBefore(fr)) {
    return `<div class="fc frh"><div class="hd mono"><span>Holding before tweet</span><span>indication · details below</span></div>
      <div class="line">@${escapeHtml(fr.handle)}'s wallet bought <b>${usd(fr.boughtBeforeUsd)}</b> before this tweet${fr.soldAfterUsd > 0 ? ` and sold ${usd(fr.soldAfterUsd)} later` : ", no sell into the call"}.</div></div>`;
  }
  if (!tl) return "";
  const young = !poolCreatedAt || Date.now() - Date.parse(poolCreatedAt) < YOUNG_FIRST_VIEW_MS;
  if (young || !tl.recent24h) {
    const e = (tl.credible ?? tl.first)[0];
    if (!e) return "";
    return `<div class="fc"><div class="hd mono"><span>Earliest seen</span></div>${callerRow(e)}</div>`;
  }
  const top = tl.topRecent ?? null;
  return `<div class="fc"><div class="hd mono"><span>Callers 24h <b>${tl.recent24h}</b></span>${top ? "<span>Most viewed</span>" : ""}</div>
    ${top ? callerRow(top, { extra: views(top.views) }) : ""}</div>`;
}

const SOLANA_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOLANA_TX = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const SNIPER_HEAVY = 25;

function sinceLaunch(sec: number): string {
  return sec < 60 ? `+${sec}s` : sec < 3600 ? `+${Math.round(sec / 60)}m` : `+${Math.round(sec / 3600)}h`;
}

// Details: the first wallets that bought in the pool after launch (on-chain, Solscan links).
export function firstBuyersHtml(fb: FirstBuyers | null, error: string | null): string {
  const hd = (right: string) => `<div class="hd mono"><span>First buyers on-chain</span><span>${right}</span></div>`;
  if (!fb) return error ? `<div class="sec">${hd("")}<div class="line mut">Unavailable (${escapeHtml(error)})</div></div>` : "";
  if (fb.buyers.length === 0) return `<div class="sec">${hd("")}<div class="line mut">No buys found in the first ${fb.windowMinutes} min after launch</div></div>`;
  const tagged = fb.buyers.some((b) => b.kolHandle || b.isCreator);
  if (!tagged) {
    const n = fb.firstMinuteBuyers;
    const line = n > 0
      ? `<b>${n}</b> wallet${n === 1 ? "" : "s"} bought in the first minute${n >= SNIPER_HEAVY ? ` <span class="amber">(sniper-heavy)</span>` : ""}. No known KOL or creator wallet among the first buyers.`
      : `No known KOL or creator wallet among the first buyers.`;
    return `<div class="sec">${hd("")}<div class="line">${line}</div></div>`;
  }
  const rows = fb.buyers.map((b, i) => {
    const w = SOLANA_ADDR.test(b.wallet)
      ? `<a class="h" href="https://solscan.io/account/${encodeURIComponent(b.wallet)}" target="_blank" rel="noopener" title="Wallet on Solscan">${escapeHtml(shortAddr(b.wallet))}</a>`
      : `<span class="h">${escapeHtml(shortAddr(b.wallet))}</span>`;
    const safeSrc = b.kolSourceUrl && /^https:\/\//i.test(b.kolSourceUrl) ? b.kolSourceUrl : null;
    const creator = b.isCreator ? `<span class="kol" title="Token creator wallet (CoinGecko)">creator</span>` : "";
    const kol = b.kolHandle
      ? (safeSrc ? `<a class="kol" href="${escapeHtml(safeSrc)}" target="_blank" rel="noopener" title="Public source for this wallet">@${escapeHtml(b.kolHandle)}</a>` : `<span class="kol">@${escapeHtml(b.kolHandle)}</span>`)
      : "";
    const tx = SOLANA_TX.test(b.tx) ? `<a href="https://solscan.io/tx/${b.tx}" target="_blank" rel="noopener" title="Buy transaction on Solscan">${usd(b.usd)} ↗</a>` : usd(b.usd);
    return `<div class="row fb"><span class="n">${two(i + 1)}</span><div class="who"><div class="wl">${w}${kol}${creator}</div><div class="m">${sinceLaunch(b.secondsAfterLaunch)} after launch</div></div><span class="p">${tx}</span></div>`;
  }).join("");
  const snipe = fb.firstMinuteBuyers > 0 ? `<b>${fb.firstMinuteBuyers}</b> in 1st min` : "";
  return `<div class="sec">${hd(snipe)}${rows}${fb.partial ? `<div class="line mut">Busy launch: list may be incomplete.</div>` : ""}</div>`;
}

// Signed dollars: "+$1.2K" / "−$310".
export function signedUsd(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`;
}

// Exit Liquidity Meter: who bought after this tweet and how they are doing now. One compact
// block in Details; the flagged KOL wallet (front-run) gets its own PnL line.
export function exitLiquidityHtml(ex: ExitLiquidity | null, error: string | null, fr: FrontRunCheck | null): string {
  const win = ex ? (ex.windowHours >= 24 ? "first 24h" : `first ${ex.windowHours}h`) : "";
  const hd = `<div class="hd mono"><span>Exit liquidity</span><span>${win ? `${win} after tweet` : ""}</span></div>`;
  const flagged = fr && (isSoldIntoCall(fr) || isHoldingBefore(fr)) && typeof fr.pnlUsd === "number";
  const kol = flagged
    ? `<div class="line">@${escapeHtml(fr!.handle)}'s wallet (bought before): PnL ≈ <b class="${fr!.pnlUsd! >= 0 ? "up" : "down"}">${signedUsd(fr!.pnlUsd!)}</b></div>`
    : "";
  if (!ex) return error ? `<div class="sec ex">${hd}<div class="line mut">${escapeHtml(error)}</div>${kol}</div>` : kol ? `<div class="sec ex">${hd}${kol}</div>` : "";
  if (ex.wallets === 0) return `<div class="sec ex">${hd}<div class="line mut">No wallet bought in the ${win} after this tweet.</div>${kol}</div>`;
  const lossCls = (ex.atLossPct ?? 0) >= 50 ? "down" : "up";
  const main = `<b>${ex.wallets.toLocaleString("en-US")}</b> wallet${ex.wallets === 1 ? "" : "s"} bought ${usd(ex.boughtUsd)} · <b class="${lossCls}">${ex.atLossPct}%</b> now at a loss · net ≈ <b class="${ex.netUsd >= 0 ? "up" : "down"}">${signedUsd(ex.netUsd)}</b>`;
  const note = `If still holding${ex.partial ? `; busy token, from the first ${ex.trades.toLocaleString("en-US")} trades read` : ""}.`;
  return `<div class="sec ex">${hd}<div class="line">${main}</div>${kol}<div class="line mut sm">${note}</div></div>`;
}

// Details: holder concentration and mint/freeze authority, when CoinGecko has them.
export function safetyHtml(sf: TokenSafety | null): string {
  if (!sf) return "";
  const top = sf.top10Pct;
  const topCls = top === null ? "mut" : top >= 50 ? "down" : top >= 30 ? "amber" : "up";
  const auth = (v: TokenSafety["mintAuthority"]) =>
    v === null ? `<span class="mut">n/a</span>` : v === "revoked" ? `<span class="up">Revoked</span>` : `<span class="down">Active</span>`;
  const cells: [string, string, string][] = [
    ["Top 10", top === null ? `<span class="mut">n/a</span>` : `<span class="${topCls}">${top.toFixed(1)}%</span>`, "Share of supply held by the 10 largest wallets (includes exchange and treasury wallets)"],
    ["Holders", sf.holders === null ? `<span class="mut">n/a</span>` : compact(sf.holders), "Number of holders"],
    ["Mint", auth(sf.mintAuthority), "Mint authority: Active means new tokens can still be minted"],
    ["Freeze", auth(sf.freezeAuthority), "Freeze authority: Active means wallets can be frozen"],
  ];
  const known = cells.filter(([, v]) => !v.includes(">n/a<"));
  if (known.length === 0) return "";
  return `<div class="sec"><div class="hd mono"><span>Holders &amp; authority</span><span>CoinGecko beta</span></div>
    <div class="stats mini">${known.map(([k, v, full]) => `<div title="${escapeHtml(full)}"><div class="k mono">${k}</div><div class="v">${v}</div></div>`).join("")}</div></div>`;
}

// Details: pool facts and links.
export function poolHtml(p: PoolSummary, launchedAt: string | null = null): string {
  const pair = `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(p.poolAddress)}`;
  return `<div class="sec"><div class="hd mono"><span>Pool</span><span>${escapeHtml(p.name)}</span></div>
    <div class="kvline"><span title="Since the token's first pool launched"><i class="mono">Age</i> ${age(launchedAt ?? p.poolCreatedAt)}</span><span><i class="mono">DEX</i> ${escapeHtml(p.dex ?? "n/a")}</span>
    <a href="${pair}" target="_blank" rel="noopener">Pair ↗</a><button class="copyca" type="button">Copy contract</button></div></div>`;
}

export function detailsToggleHtml(open: boolean): string {
  return `<button class="more" type="button" aria-expanded="${open}">${open ? "Hide details ⌃" : "Details ⌄"}</button>`;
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

const two = (n: number) => String(n).padStart(2, "0");

// The call tweet itself (not the profile), so a trader can read what was said and when.
function tweetLink(e: TimelineEntry): string {
  const h = `@${escapeHtml(e.handle)}`;
  if (!/^\d{5,25}$/.test(e.tweetId) || !/^\w{1,15}$/.test(e.handle)) return `<span class="h">${h}${e.verified ? TICK : ""}</span>`;
  return `<a class="h" href="https://x.com/${e.handle}/status/${e.tweetId}" target="_blank" rel="noopener" title="Open the call tweet">${h}${e.verified ? TICK : ""}</a>`;
}

function views(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M views` : n >= 1000 ? `${Math.round(n / 1000)}K views` : `${n} views`;
}

// One caller: handle (links to the tweet), then "date · at $price" in small grey, % since call on the right.
function callerRow(e: TimelineEntry, opts: { n?: boolean; mine?: boolean; extra?: string } = {}): string {
  const p = e.changeSinceCallPct;
  const meta = [when(e), e.priceAtTweet !== null ? `at ${usd(e.priceAtTweet)}` : "", opts.extra ?? ""].filter(Boolean).join(" · ");
  return `<div class="row${opts.mine ? " mine" : ""}">${opts.n ? `<span class="n">${two(e.rank)}</span>` : ""}
    <div class="who">${tweetLink(e)}<div class="m">${escapeHtml(meta)}</div></div>
    <span class="p ${p === null ? "mut" : p >= 0 ? "up" : "down"}">${p === null ? "–" : pct(p)}</span></div>`;
}

// "Who called it first": the earliest credible callers (spam filtered), where this tweet sits,
// and the raw first mention when a filtered post came before them.
export function callersHtml(tl: Timeline | null, error: string | null, skipped: string | null): string {
  const info = `<button class="info" type="button" aria-label="How first callers are counted" title="How first callers are counted">ⓘ</button>`;
  const note = `<p class="note">From tweets Calltrace users have seen; older finds move up. Not counted: replies, 4+ cashtags, copy-paste text, low views. ✓ = author confirmed on X.</p>`;
  const sec = (counts: string, inner: string) => `<div class="sec"><div class="hd mono"><span>Earliest seen${info}</span><span>${counts}</span></div>${note}${inner}</div>`;
  if (!tl) return sec("", `<div class="line mut">Unavailable (${escapeHtml(error ?? "no data")})</div>`);
  if (tl.total === 0) return sec("", `<div class="line mut">No calls recorded yet${skipped ? ` (this tweet was not recorded: ${escapeHtml(skipped)})` : ""}</div>`);
  // Older backends send no credible list: treat every mention as credible.
  const credible = tl.credible ?? tl.first;
  const credibleTotal = tl.credibleTotal ?? tl.total;
  const thisRank = tl.credible ? tl.thisCredibleRank ?? null : tl.thisRank;
  const counts = `<b>${credibleTotal}</b> credible${tl.total !== credibleTotal ? ` · ${tl.total} mentions` : ""}`;
  const notCounted = tl.thisFlags?.length ? `<div class="warn">This tweet is not counted: ${escapeHtml(tl.thisFlags.join(", "))}</div>` : "";
  const rawFirst = tl.first[0];
  const firstMention = rawFirst && rawFirst.flags?.length && rawFirst.tweetId !== credible[0]?.tweetId
    ? `<div class="line"><span class="mut">First mention:</span> @${escapeHtml(rawFirst.handle)} <span class="mut">${credible[0] ? earlier(rawFirst.tweetedAt, credible[0].tweetedAt) : when(rawFirst)} (filtered: ${escapeHtml(rawFirst.flags.join(", "))})</span></div>`
    : "";
  if (credibleTotal === 0) return sec(counts, `<div class="line mut">No credible caller yet.</div>${firstMention}${notCounted}`);
  const rows = credible.slice(0, 3).map((e) => callerRow(e, { n: true, mine: thisRank === e.rank })).join("");
  return sec(counts, `${rows}${firstMention}${notCounted}`);
}

export function earlierHtml(): string {
  return `<details class="earlier"><summary>Someone called this earlier? Add the tweet →</summary>
    <form><input name="url" placeholder="https://x.com/name/status/…" autocomplete="off" aria-label="Tweet link" /><button type="submit">Add</button></form>
    <div class="msg"></div></details>`;
}

function rel(mins: number): string {
  const a = Math.abs(mins);
  const span = a < 60 ? `${a}m` : a < 48 * 60 ? `${Math.round(a / 60)}h` : `${Math.round(a / 1440)}d`;
  return mins < 0 ? `${span} before tweet` : `${span} after tweet`;
}

// Front-run check for the tweet's author. Worded as an indication, always with evidence links.
export function frontRunHtml(fr: FrontRunCheck | null): string {
  if (!fr) return "";
  if (!isSoldIntoCall(fr) && !isHoldingBefore(fr)) {
    const msg = fr.status === "no_trades" ? `clean. @${escapeHtml(fr.handle)}'s listed wallet did not trade this token within 72h.` : `no public wallet on file for @${escapeHtml(fr.handle)}.`;
    return `<div class="sec"><div class="line mut">Front-run check: ${msg}</div></div>`;
  }
  const who = `@${escapeHtml(fr.handle)}`;
  const safeUrl = fr.sourceUrl && /^https:\/\//i.test(fr.sourceUrl) ? fr.sourceUrl : null;
  const source = safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">wallet source</a>` : "";
  const ev = fr.evidence.slice(0, 3).map((e) =>
    `<span><a href="https://solscan.io/tx/${encodeURIComponent(e.tx)}" target="_blank" rel="noopener">${e.side === "buy" ? "Bought" : "Sold"} ${usd(e.usd)} ↗</a> <span class="mut">${rel(e.minutesFromTweet)}</span></span>`,
  ).join(" · ");
  const more = (fr.evidenceCount ?? 0) > 3 ? ` <span class="mut">+${(fr.evidenceCount ?? 0) - 3} more trades</span>` : "";
  const sold = isSoldIntoCall(fr);
  const partial = fr.partial ? "; very active wallet, not every trade was checked" : "";
  const sentence = sold
    ? `${who}'s wallet bought ${usd(fr.boughtBeforeUsd)} before this tweet and sold ${usd(fr.soldAfterUsd)} within hours after it.`
    : fr.soldAfterUsd > 0
      ? `${who}'s wallet bought ${usd(fr.boughtBeforeUsd)} before this tweet. No sell in the first 6h; sold ${usd(fr.soldAfterUsd)} later, within 72h${partial}.`
      : `${who}'s wallet bought ${usd(fr.boughtBeforeUsd)} before this tweet and has not sold (no sell seen within 72h${partial}).`;
  return `<div class="fr"><div class="frbox${sold ? " red" : ""}"><div class="t">${WARN}${sold ? "Sold into the call" : "Holding before the tweet"}</div><p>${sentence}</p><div class="ev">${ev}${more}</div>
    <div class="ft">${source || "<span></span>"}<span class="mut">Indication only, not proof.</span></div></div></div>`;
}

// Chip text on a profile header: "CALL LOG · 6 Solana calls · median −71% · ⚠ 2 front-runs".
export function callLogChipText(log: CallLog): { main: string; warn: string } {
  const parts = [`${log.count} Solana call${log.count === 1 ? "" : "s"}`];
  if (log.medianPct !== null) parts.push(`median ${pct(log.medianPct)}`);
  if (log.receiptsSaved) parts.push(`🧾 ${log.receiptsSaved} saved on Solana`);
  return { main: parts.join(" · "), warn: log.frontRuns > 0 ? `⚠ ${log.frontRuns} sold into call` : "" };
}

const FR_LABEL: Record<string, [string, string]> = { sold_into_call: ["danger", "⚠ sold into call"], bought_before: ["hold", "holding before"] };

// The list behind the chip: newest calls first, each linked to its tweet.
export function callLogHtml(log: CallLog, pinned: boolean): string {
  const h = escapeHtml(log.handle);
  const rows = log.calls.map((e) => {
    const sym = e.symbol ? escapeHtml(e.symbol) : escapeHtml(`${e.tokenAddress.slice(0, 4)}…${e.tokenAddress.slice(-4)}`);
    const tweet = /^\d{15,20}$/.test(e.tweetId) ? `https://x.com/${encodeURIComponent(log.handle)}/status/${e.tweetId}` : null;
    const fr = e.frontRun && FR_LABEL[e.frontRun] ? `<span class="badge ${FR_LABEL[e.frontRun][0]}">${FR_LABEL[e.frontRun][1]}</span>` : "";
    const chg = e.changePct === null ? `<span class="mut">n/a</span>` : `<span class="${e.changePct >= 0 ? "up" : "down"}">${pct(e.changePct)}</span>`;
    const more = e.mentions > 1 ? ` · ${e.mentions} tweets` : "";
    const name = tweet ? `<a href="${tweet}" target="_blank" rel="noopener" title="Open the call tweet">${sym} ↗</a>` : sym;
    return `<div class="row cl"><div class="who"><div class="h">${name}${fr}</div><div class="m">${shortDate(e.tweetedAt)}${more}</div></div><span class="p">${chg}</span></div>`;
  }).join("");
  const chip = callLogChipText(log);
  const checked = log.hasWallet ? `Front-run checked on ${log.checked} of ${log.count} calls (public wallet on file). Indication only, not proof.` : `No public wallet on file for @${h}: no front-run check.`;
  return `<div class="top"><div class="glow"></div>${brandHtml(pinned)}
      <div class="cltitle"><div class="t">Call log · @${h}</div><div class="mono mut s">${escapeHtml(chip.main)}${chip.warn ? ` · <span class="down">${escapeHtml(chip.warn)}</span>` : ""}${log.holdingBefore ? ` · <span class="amber">${log.holdingBefore} holding before</span>` : ""}</div></div></div>
    <div class="sec scroll"><div class="hd mono"><span>Calls seen by Calltrace</span><span>since call</span></div>${rows}<div class="line mut sm">${checked}</div></div>
    ${footHtml(undefined)}`;
}

export const WEB_URL = "https://calltrace-web.vercel.app";

// Solana receipts of this call (tweet + token), and the button that opens the save page, where
// the user's own wallet signs a Memo transaction. Shown in Details; one compact row when empty.
export function receiptsHtml(list: Receipt[] | null | undefined, tweetId: string | undefined, handle: string | undefined, ca: string): string {
  const canSave = !!tweetId && /^\d{15,20}$/.test(tweetId) && !!handle && /^[A-Za-z0-9_]{1,15}$/.test(handle);
  const save = canSave ? `<a class="rcpt-save" href="${WEB_URL}/save?${new URLSearchParams({ tweet: tweetId!, handle: handle!, ca }).toString().replace(/&/g, "&amp;")}" target="_blank" rel="noopener" title="Write this call to Solana with your wallet (network fee only)">Save receipt</a>` : "";
  const n = list?.length ?? 0;
  if (!n && !canSave) return "";
  const rows = (list ?? []).slice(0, 5).map((r) => `<div class="rcpt-row"><span>${r.mcUsd !== null ? `MC ${usd(r.mcUsd)}` : "MC n/a"}</span><span class="mut">${escapeHtml(shortDate(r.savedAt))} · <a href="https://solscan.io/account/${encodeURIComponent(r.saver)}" target="_blank" rel="noopener" title="Saved by this wallet">${escapeHtml(r.saver.slice(0, 4))}…${escapeHtml(r.saver.slice(-4))}</a></span><a href="https://solscan.io/tx/${encodeURIComponent(r.sig)}" target="_blank" rel="noopener">Solscan ↗</a></div>`).join("");
  const head = n ? `🧾 Saved on Solana · ${n} receipt${n === 1 ? "" : "s"}` : "🧾 Save this call on Solana";
  const hint = canSave ? `<div class="rcpt-hint mut">Opens your wallet to approve. Costs only the Solana network fee (about 0.000006 SOL).</div>` : "";
  return `<div class="sec rcpt"><div class="rcpt-h"><span class="mono">${head}</span>${save}</div>${hint}${rows}${n > 5 ? `<a class="rcpt-more" href="${WEB_URL}/receipts?handle=${encodeURIComponent(handle ?? "")}" target="_blank" rel="noopener">+${n - 5} more on the receipts wall</a>` : ""}</div>`;
}

export function footHtml(url: string | undefined): string {
  return `<div class="foot">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">View on CoinGecko ↗</a>` : "<span></span>"}<a class="attr" href="https://www.coingecko.com/en/api?utm_source=calltrace&utm_medium=referral" target="_blank" rel="noopener">${ATTRIBUTION}</a></div>`;
}
