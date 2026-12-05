import { readFileSync } from "node:fs";
import { CoinGecko } from "../src/coingecko.js";

export const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));

export interface Call { url: URL; headers: Record<string, string> }

// A CoinGecko client whose fetch serves fixtures by path prefix and records every call.
export function fakeClient(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: URL, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const path = url.pathname.replace("/api/v3", "");
    const hit = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    if (!hit) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(hit[1]), { status: 200 });
  }) as typeof fetch;
  return { client: new CoinGecko({ apiKey: "test-key", fetch: fetchImpl }), calls };
}
