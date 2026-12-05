import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { fakeClient, fixture } from "./helpers.js";

describe("GET /resolve", () => {
  it("resolves a cashtag to the deepest pool whose symbol matches", async () => {
    const { client } = fakeClient({ "/onchain/search/pools": fixture("search_pools_wif") });
    const res = await createApp(() => client).request("/resolve?q=$WIF");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pool.poolAddress).toBe("PoolDeep1111111111111111111111111111111");
    expect(body.pool.tokenAddress).toBe("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
    expect(body.attribution).toBe("Data by CoinGecko API");
  });

  it("uses token pools when given a contract address", async () => {
    const { client, calls } = fakeClient({ "/onchain/networks/solana/tokens/": fixture("search_pools_wif") });
    const res = await createApp(() => client).request("/resolve?q=EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
    expect(res.status).toBe(200);
    expect(calls[0].url.pathname).toContain("/tokens/EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm/pools");
  });

  it("hides upstream errors", async () => {
    const { client } = fakeClient({});
    const res = await createApp(() => client).request("/resolve?q=$NOPE");
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("test-key");
  });

  it("requires q", async () => {
    const { client } = fakeClient({});
    expect((await createApp(() => client).request("/resolve")).status).toBe(400);
  });
});

describe("missing key", () => {
  it("says the server is misconfigured instead of a vague upstream error", async () => {
    const saved = process.env.CG_KEY;
    process.env.CG_KEY = "   ";
    const res = await createApp().request("/resolve?q=$WIF");
    process.env.CG_KEY = saved;
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("CG_KEY");
  });
});
