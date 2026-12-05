// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";

describe("content script", () => {
  beforeAll(async () => {
    (globalThis as any).chrome = { runtime: { id: "test-extension", sendMessage: vi.fn(async () => ({ ok: false, error: "test" })) } };
    document.body.innerHTML = `
      <article><div data-testid="tweetText">aping <a href="/search?q=%24WIF&src=cashtag_click">$WIF</a> now</div></article>`;
    await import("../src/content");
  });

  it("adds a CT pill after a cashtag link on load", () => {
    const a = document.querySelector("a")!;
    expect((a.nextElementSibling as HTMLElement)?.dataset.calltrace).toBe("pill");
  });

  it("adds pills to tweets that render later, including a contract address", async () => {
    const t = document.createElement("div");
    t.setAttribute("data-testid", "tweetText");
    t.textContent = "CA 4nudep46jxo3zfFX17dtVGDSrw2PGGHuVioxXLbypump";
    document.body.append(t);
    await new Promise((r) => setTimeout(r, 50));
    expect(t.querySelector('[data-calltrace="pill"]')).not.toBeNull();
  });

  it("re-adds a pill after X re-renders the tweet text", async () => {
    const t = document.querySelector('[data-testid="tweetText"]')!;
    t.innerHTML = 'still <a href="/search?q=%24WIF&src=cashtag_click">$WIF</a>';
    await new Promise((r) => setTimeout(r, 50));
    expect(t.querySelectorAll('[data-calltrace="pill"]').length).toBe(1);
  });

  it("finds cashtag links with any href inside article div[lang]", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div lang="en">look <a href="/i/cashtag/BONK" role="link">$BONK</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    expect(art.querySelectorAll('[data-calltrace="pill"]').length).toBe(1);
  });

  it("handles a cashtag rendered as a span inside a role=link wrapper", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div lang="en">x <div role="link"><span><span>$JUP</span></span></div> y</div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    expect(art.querySelectorAll('[data-calltrace="pill"]').length).toBe(1);
  });

  it("shows an error instead of loading forever when the background fails", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => { throw new Error("Could not establish connection"); });
    const art = document.createElement("article");
    art.innerHTML = '<div lang="en"><a href="/x">$FAIL</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    expect(host.shadowRoot!.querySelector(".card")!.textContent).toContain("Could not load $FAIL");
  });

  it("tells the user to refresh when the extension was reloaded under an open tab", async () => {
    const rt = (globalThis as any).chrome.runtime;
    const id = rt.id;
    rt.id = undefined;
    const art = document.createElement("article");
    art.innerHTML = '<div lang="en"><a href="/x">$ORPHAN</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    rt.id = id;
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    expect(host.shadowRoot!.querySelector(".card")!.textContent).toContain("Refresh this tab");
  });

  it("renders the full card with tweet time, change since tweet and CoinGecko link", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "$WIF / SOL", dex: "raydium", tokenAddress: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
        priceUsd: 2.5, liquidityUsd: 3_080_000, poolCreatedAt: "2023-11-20T00:00:00Z",
        change24hPct: -19.47, volume24hUsd: 8_400_000, marketCapUsd: 109_100_000, fdvUsd: 109_200_000 },
      confidence: "high", ambiguous: false, alternatives: [], coingeckoUrl: "https://www.coingecko.com/en/coins/dogwifcoin",
      sinceTweet: { tweetedAt: "2026-12-05T10:02:00Z", priceAtTweet: 1, candleAt: "2026-12-05T10:00:00Z", changePct: 150, peakSinceTweet: 3 },
      attribution: "Data by CoinGecko API",
    }));
    const art = document.createElement("article");
    art.innerHTML = '<time datetime="2026-12-05T10:02:00.000Z"></time><div lang="en"><a href="/x">$FULL</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const p = art.querySelector<HTMLElement>('[data-calltrace="pill"]')!;
    expect(p.textContent).toBe("Trace");
    p.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    expect(send).toHaveBeenLastCalledWith({ type: "resolve", q: "$FULL", t: Date.parse("2026-12-05T10:02:00Z") / 1000 });
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    const text = host.shadowRoot!.querySelector(".card")!.textContent!;
    for (const s of ["$WIF", "-19.5% 24h", "EKpQ…zcjm", "Market cap", "$109.10M", "Volume 24h", "Since this tweet", "+150%", "View on CoinGecko", "Data by CoinGecko API"]) {
      expect(text).toContain(s);
    }
  });

  it("explains a missing since-tweet section and falls back to an initial when there is no logo", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "$WIF / SOL", dex: null, tokenAddress: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", priceUsd: 1, liquidityUsd: 1, poolCreatedAt: null },
      confidence: "high", ambiguous: false, alternatives: [], sinceTweet: null, sinceTweetError: "CoinGecko 429 on price history",
      imageUrl: null, attribution: "Data by CoinGecko API",
    }));
    const art = document.createElement("article");
    art.innerHTML = '<time datetime="2026-12-05T10:02:00.000Z"></time><div lang="en"><a href="/x">$NOLOGO</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    const cardEl = host.shadowRoot!.querySelector(".card")!;
    expect(cardEl.textContent).toContain("Since this tweet: unavailable (CoinGecko 429 on price history)");
    expect(cardEl.querySelector(".logo.fallback")?.textContent).toBe("W");
    expect(cardEl.textContent).toContain("First callersUnavailable (no data)");
  });

  it("finds the tweet time even when the tweet is not wrapped in <article>", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const cell = document.createElement("div");
    cell.setAttribute("data-testid", "cellInnerDiv");
    cell.innerHTML = '<div><a href="/u/status/1"><time datetime="2026-12-05T11:00:00.000Z">24m</time></a></div><div data-testid="tweetText">yo <a href="/x">$NOART</a></div>';
    document.body.append(cell);
    await new Promise((r) => setTimeout(r, 50));
    cell.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    expect(send).toHaveBeenLastCalledWith({ type: "resolve", q: "$NOART", t: Date.parse("2026-12-05T11:00:00Z") / 1000 });
  });

  it("falls back to the tweet id in the /status/ link when there is no <time datetime>", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const cell = document.createElement("div");
    cell.setAttribute("data-testid", "cellInnerDiv");
    cell.innerHTML = '<div><a href="/someone/status/1996999999999999999"><span>21m</span></a></div><div data-testid="tweetText">gm <a href="/x">$SNOW</a></div>';
    document.body.append(cell);
    await new Promise((r) => setTimeout(r, 50));
    cell.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    // 1996999999999999999 >> 22 + Twitter epoch = 2025-12-05T17:47:57Z
    expect(send).toHaveBeenLastCalledWith({ type: "resolve", q: "$SNOW", t: 1764956877, tweet: "1996999999999999999", handle: "someone" });
  });

  it("shows the first callers and highlights where this tweet sits", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const e = (rank: number, handle: string, tweetId: string, mins: number, price: number, change: number, vs: number | null) =>
      ({ rank, handle, tweetId, tweetedAt: "2026-12-05T10:00:00Z", priceAtTweet: price, minutesAfterPool: mins, changeSinceCallPct: change, vsFirstCallPct: vs });
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "PEPE2 / SOL", dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 2, liquidityUsd: 1, poolCreatedAt: null },
      confidence: "high", ambiguous: false, alternatives: [], attribution: "Data by CoinGecko API",
      timeline: { poolCreatedAt: null, total: 5, thisRank: 5, first: [e(1, "early_anon", "1", 30, 0.1, 1900, null), e(2, "mid", "2", 90, 0.5, 300, 400), e(3, "x", "3", 120, 1, 100, 900), e(4, "y", "4", 150, 1.5, 33, 1400), e(5, "big_kol", "5", 180, 1.9, 5, 1800)] },
    }));
    const art = document.createElement("article");
    art.innerHTML = '<a href="/big_kol/status/1996999999999999999"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a><div lang="en"><a href="/x">$PEPE2</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    expect(send).toHaveBeenLastCalledWith({ type: "resolve", q: "$PEPE2", t: 1764956877, tweet: "1996999999999999999", handle: "big_kol" });
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    const text = host.shadowRoot!.querySelector(".card")!.textContent!;
    for (const s of ["First callers", "(5 seen)", "#1 @early_anon", "30m after pool", "+1900%", "This tweet: call #5 of 5, price +1800% vs first caller"]) {
      expect(text).toContain(s);
    }
  });

  it("shows a front-run indication with evidence links and a disclaimer", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "FRT / SOL", dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 2, liquidityUsd: 1, poolCreatedAt: null },
      confidence: "high", ambiguous: false, alternatives: [], attribution: "Data by CoinGecko API",
      frontRun: {
        status: "indication", handle: "big_kol", wallet: "W", sourceUrl: "https://example.com/proof",
        boughtBeforeUsd: 5000, soldAfterUsd: 9000,
        evidence: [
          { tx: "TxBuy1", at: "2026-12-05T09:00:00Z", side: "buy", usd: 5000, minutesFromTweet: -45 },
          { tx: "TxSell1", at: "2026-12-05T11:00:00Z", side: "sell", usd: 9000, minutesFromTweet: 75 },
        ],
      },
    }));
    const art = document.createElement("article");
    art.innerHTML = '<a href="/big_kol/status/1996999999999999999"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a><div lang="en"><a href="/x">$FRT</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    const c = host.shadowRoot!.querySelector(".card")!;
    for (const s of ["Front-run check", "Front-run indication: @big_kol", "Indication only, not proof"]) expect(c.textContent).toContain(s);
    const links = [...c.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toContain("https://solscan.io/tx/TxBuy1");
    expect(links).toContain("https://solscan.io/tx/TxSell1");
    expect(links).toContain("https://example.com/proof");
  });

  it("asks the background for the cashtag when the pill is hovered", () => {
    const p = document.querySelector('[data-calltrace="pill"]') as HTMLElement;
    p.dispatchEvent(new Event("mouseenter"));
    expect((globalThis as any).chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "resolve", q: "$WIF" });
  });
});
