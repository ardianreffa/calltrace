import { describe, expect, it } from "vitest";
import { PART_MS, TimeoutError, withTimeout } from "../src/timeout.js";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store.js";
import { CoinGecko } from "../src/coingecko.js";
import { fixture } from "./helpers.js";

const TOKEN = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

describe("withTimeout", () => {
  it("rejects with TimeoutError after the deadline", async () => {
    await expect(withTimeout(new Promise(() => {}), 20, "slow part")).rejects.toBeInstanceOf(TimeoutError);
    await expect(withTimeout(Promise.resolve(1), 20, "fast")).resolves.toBe(1);
  });

  it("a slow front-run check does not hold back the card", async () => {
    const saved = PART_MS.frontRun;
    PART_MS.frontRun = 60;
    const fetchImpl = (async (input: URL) => {
      const url = new URL(input);
      if (url.pathname.includes("/wallets/")) return new Promise<Response>(() => {}); // never answers
      if (url.pathname.includes("/tokens/") && url.pathname.endsWith("/pools")) return new Response(JSON.stringify(fixture("token_pools_wif")), { status: 200 });
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const client = new CoinGecko({ apiKey: "k", fetch: fetchImpl });
    const store = new MemoryStore([{ handle: "kol", wallet: "W", sourceUrl: "https://example.com" }]);
    const started = Date.now();
    const res = await createApp(() => client, store).request(`/resolve?q=${TOKEN}&tweet=1996999999999999999&handle=kol`);
    const body = await res.json();
    PART_MS.frontRun = saved;
    expect(res.status).toBe(200);
    expect(body.pool.tokenAddress).toBe(TOKEN);
    expect(body.frontRun).toBeNull();
    expect(body.frontRunError).toContain("still loading");
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
