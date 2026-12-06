// KOL wallet tools, run locally with the keys in apps/backend/.env (never commit or paste them).
//
//   npm run kols:seed -- scripts/kol-wallets.json   add publicly attributed wallets to kol_wallets
//   npm run kols:remove -- <handle>                 remove a handle's wallets (e.g. suspended account)
//   npm run kols:scan                              list each KOL wallet's buys of the last 7 days and
//                                                   run the front-run check on every recorded call
//                                                   by that handle, to find REAL cases with evidence
//
// Rules: a wallet goes in only with a public https source that ties it to the X handle (the owner
// posting it, or a public tracker page). Results are indications, never proof.

import { readFileSync } from "node:fs";
import { CoinGecko } from "../src/coingecko.js";
import { checkFrontRun, type KolWallet } from "../src/frontrun.js";
import { snowflakeToUnix } from "../src/timeline.js";

const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HANDLE = /^\w{1,15}$/;

const url = process.env.SUPABASE_URL?.trim().replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in apps/backend/.env");
  process.exit(1);
}
const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  if (!res.ok) throw new Error(`supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
  // Inserts with "return=minimal" answer 201 with an empty body.
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function seed(file: string) {
  const rows = JSON.parse(readFileSync(file, "utf8")) as { handle: string; wallet: string; source_url: string }[];
  const ok = rows.filter((r) => {
    const bad = !HANDLE.test(r.handle) ? "handle" : !SOLANA.test(r.wallet) ? "wallet" : !/^https:\/\/\S+$/.test(r.source_url ?? "") ? "source_url (must be https)" : null;
    if (bad) console.warn(`skip ${r.handle ?? "?"}: bad ${bad}`);
    return !bad;
  });
  if (ok.length === 0) return console.log("Nothing to add.");
  await rest("kol_wallets?on_conflict=handle,wallet", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(ok.map((r) => ({ handle: r.handle.replace(/^@/, ""), wallet: r.wallet, source_url: r.source_url }))),
  });
  console.log(`Added or updated ${ok.length} KOL wallet(s).`);
}

async function remove(handle: string) {
  const h = handle.replace(/^@/, "");
  if (!HANDLE.test(h)) return console.log(`Not a valid X handle: ${handle}`);
  const gone = (await rest(`kol_wallets?handle=ilike.${h}`, { method: "DELETE", headers: { Prefer: "return=representation" } })) as any[] | null;
  console.log(gone && gone.length ? `Removed ${gone.length} wallet(s) of @${h}.` : `No wallets found for @${h}.`);
}

const isoMin = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const usd = (n: unknown) => (n === null || n === undefined ? "?" : `$${Math.round(Number(n)).toLocaleString("en-US")}`);

async function scan() {
  const cg = new CoinGecko();
  const wallets = (await rest("kol_wallets?select=handle,wallet,source_url&limit=200")) as any[];
  if (wallets.length === 0) return console.log("kol_wallets is empty. Run kols:seed first.");
  const now = Date.now();
  let found = 0;
  for (const w of wallets) {
    const kol: KolWallet = { handle: w.handle, wallet: w.wallet, sourceUrl: w.source_url };
    console.log(`\n## @${kol.handle}  ${kol.wallet}\n   source: ${kol.sourceUrl}`);
    // 1) Recent buys: what this wallet bought in the last 7 days (to look for matching tweets on X).
    try {
      const res = await cg.walletTrades(kol.wallet, { from: isoMin(now - 7 * 86_400_000), to: isoMin(now) });
      const buys = new Map<string, any>();
      for (const t of res.data ?? []) {
        const a = t.attributes ?? {};
        if (a.kind !== "buy" || buys.has(a.to_token_address)) continue;
        buys.set(a.to_token_address, a);
      }
      if (buys.size === 0) console.log("   no buys in the last 7 days");
      for (const [token, a] of [...buys].slice(0, 10)) {
        console.log(`   bought ${token}  ${a.block_timestamp}  ${usd(a.volume_in_usd)}  https://solscan.io/tx/${a.tx_hash}`);
      }
    } catch (e) {
      console.log(`   wallet trades failed: ${e instanceof Error ? e.message : e}`);
    }
    // 2) Front-run check on every call by this handle that Calltrace has recorded.
    const calls = (await rest(`calls?select=tweet_id,token_address&handle=ilike.${kol.handle}&limit=50`)) as any[];
    for (const c of calls) {
      const t = snowflakeToUnix(c.tweet_id);
      if (!t) continue;
      try {
        const r = await checkFrontRun(cg, kol.handle, [kol], c.token_address, t);
        if (r.status === "sold_into_call" || r.status === "bought_before") {
          found++;
          console.log(`   ⚠ ${r.status.toUpperCase()} on https://x.com/${kol.handle}/status/${c.tweet_id} (token ${c.token_address})`);
          console.log(`     bought before ${usd(r.boughtBeforeUsd)}, sold after ${usd(r.soldAfterUsd)}`);
          for (const e of r.evidence) console.log(`     ${e.side} ${usd(e.usd)} ${e.minutesFromTweet}m from tweet  https://solscan.io/tx/${e.tx}`);
        }
      } catch (e) {
        console.log(`   check failed for ${c.tweet_id}: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (calls.length === 0) console.log("   no recorded calls by this handle yet (scroll their X profile with Calltrace on)");
  }
  console.log(`\n${found} indication(s) found. Indication only, not proof: check the Solscan links.`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "seed" && arg) await seed(arg);
else if (cmd === "remove" && arg) await remove(arg);
else if (cmd === "scan") await scan();
else console.log("usage: kols.ts seed <file.json> | kols.ts remove <handle> | kols.ts scan");
