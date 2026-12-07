import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { fakeClient, fixture } from "./helpers.js";

const wifRoutes = () => ({
  "/onchain/search/pools": fixture("search_pools_wif"),
  "/onchain/networks/solana/tokens/EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm/pools": fixture("token_pools_wif"),
  "/onchain/networks/solana/tokens/EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": { data: { attributes: { image_url: "https://assets.coingecko.com/coins/images/33566/small/wif.png" } } },
  "/onchain/networks/solana/tokens/": fixture("token_pools_wif"),
  "/search": fixture("search_coins_wif"),
  "/coins/wif-copycat-eth": { id: "wif-copycat-eth", platforms: { ethereum: "0xabc" } },
  "/coins/dogwifcoin": fixture("coin_dogwifcoin"),
});

describe("GET /resolve", () => {
  it("resolves $WIF to the CoinGecko-listed dogwifhat mint, not the pump.fun copycat", async () => {
    const { client } = fakeClient(wifRoutes());
    const res = await createApp(() => client).request("/resolve?q=$WIF");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pool.tokenAddress).toBe("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
    expect(body.pool.poolAddress).toBe("PoolDeep1111111111111111111111111111111");
    expect(body.source).toBe("coingecko_listing");
    expect(body.confidence).toBe("high");
    expect(body.coingeckoUrl).toBe("https://www.coingecko.com/en/coins/dogwifcoin");
    expect(body.imageUrl).toBe("https://assets.coingecko.com/coins/images/33566/small/wif.png");
    expect(body.pool).toMatchObject({ change24hPct: -19.47, volume24hUsd: 8400000, marketCapUsd: 109100000, fdvUsd: 109200000 });
    expect(body.ambiguous).toBe(false);
    // The pump.fun copycat "wif" has dust liquidity: not offered as an alternative.
    expect(body.alternatives.map((p: any) => p.tokenAddress)).not.toContain("CaPnzdWpN7NJyEAZV2umZd1Pp5xfEbqMYxRwJaL7pump");
    expect(body.attribution).toBe("Powered by CoinGecko API");
  });

  it("without a listing, skips thin or brand-new pools and flags low confidence", async () => {
    const routes = { ...wifRoutes(), "/search": { coins: [] } };
    const { client } = fakeClient(routes);
    const res = await createApp(() => client).request("/resolve?q=$WIF");
    const body = await res.json();
    // The copycat ($1.3K liquidity) fails the floor; WIF2 has a different symbol.
    expect(body.pool.tokenAddress).toBe("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
    expect(body.source).toBe("onchain_search");
    expect(body.ambiguous).toBe(true);
  });

  it("returns 404 when only copycats exist", async () => {
    const pools = fixture("search_pools_wif");
    pools.data = pools.data.filter((p: any) => p.attributes.name === "wif / SOL");
    const { client } = fakeClient({ ...wifRoutes(), "/search": { coins: [] }, "/onchain/search/pools": pools });
    expect((await createApp(() => client).request("/resolve?q=$WIF")).status).toBe(404);
  });

  it("uses token pools when given a contract address", async () => {
    const { client, calls } = fakeClient(wifRoutes());
    const res = await createApp(() => client).request("/resolve?q=EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
    expect(res.status).toBe(200);
    expect((await res.json()).source).toBe("contract_address");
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
