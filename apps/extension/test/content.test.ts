// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";

describe("content script", () => {
  beforeAll(async () => {
    (globalThis as any).chrome = {
      runtime: { id: "test-extension", sendMessage: vi.fn(async () => ({ ok: false, error: "test" })) },
      // Passive sighting off here; it has its own tests.
      storage: { local: { get: async () => ({ sighting: false }) }, onChanged: { addListener: () => {} } },
    };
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

  it("adds a pill to a cashtag outside the known text containers (translated tweet)", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div dir="auto"><span>Then, the </span><a href="/search?q=%24Suzy&src=cashtag_click">$Suzy</a><span> meme</span></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const a = art.querySelector("a")!;
    expect((a.nextElementSibling as HTMLElement)?.dataset.calltrace).toBe("pill");
    expect(art.querySelectorAll('[data-calltrace="pill"]').length).toBe(1);
  });

  it("gives every address in a multi-CA tweet its own pill, right after the address", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div data-testid="tweetText"><span>The </span><a href="/search?q=%24SUZY">$SUZY</a><span> cabal.\n✅ COMMUNITY :\nAUjM4bZpYBCSzsT4gLJUHfh61PJ4HnJXhCTenc15pump\n❌ CABAL : HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump</span></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const caPills = [...art.querySelectorAll<HTMLElement>('[data-calltrace="pill"][data-kind="ca"]')];
    expect(caPills.map((p) => p.dataset.q)).toEqual(["AUjM4bZpYBCSzsT4gLJUHfh61PJ4HnJXhCTenc15pump", "HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump"]);
    expect(caPills[0].previousSibling?.textContent?.endsWith("15pump")).toBe(true);
    expect(art.querySelectorAll('[data-calltrace="pill"]:not([data-kind="ca"])').length).toBe(1);
  });

  it("puts the pill right after a cashtag even when the whole text block is a role=link (translated timeline tweet)", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div role="link" tabindex="0"><div dir="auto"><span>Then, the </span><a href="/search?q=%24Suzy">$Suzy</a><span> meme pumped</span></div></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const a = art.querySelector("a")!;
    expect((a.nextElementSibling as HTMLElement)?.dataset.calltrace).toBe("pill");
    expect(art.querySelectorAll('[data-calltrace="pill"]').length).toBe(1);
  });

  it("handles a tweetText that sits inside a role=link block", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div role="link"><div data-testid="tweetText"><span>buy </span><a href="/search?q=%24BONKX">$BONKX</a><span> now</span></div></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const a = art.querySelector("a")!;
    expect((a.nextElementSibling as HTMLElement)?.dataset.calltrace).toBe("pill");
  });

  it("sends every CA of a multi-CA tweet with the cashtag, author's ❌ only as flagged", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const art = document.createElement("article");
    art.innerHTML = '<time datetime="2026-12-07T04:39:00.000Z"></time><div data-testid="tweetText"><span>The </span><a href="/search?q=%24SUZY">$SUZY</a><span> cabal.\n✅ COMMUNITY :\nAUjM4bZpYBCSzsT4gLJUHfh61PJ4HnJXhCTenc15pump\n❌ CABAL : HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump</span></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]:not([data-kind="ca"])')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 20));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "resolve", q: "$SUZY",
      cands: ["AUjM4bZpYBCSzsT4gLJUHfh61PJ4HnJXhCTenc15pump", "HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump"],
      flagged: ["HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump"],
    }));
  });

  it("steps the card size with the smaller / bigger buttons, within limits", async () => {
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    const c = host.shadowRoot!.querySelector<HTMLElement>(".card")!;
    const out = () => c.querySelector<HTMLButtonElement>(".zoomout")!;
    const inn = () => c.querySelector<HTMLButtonElement>(".zoomin")!;
    out().click();
    expect(c.style.transform).toBe("scale(0.9)");
    for (let i = 0; i < 5; i++) out().click();
    expect(c.style.transform).toBe("scale(0.75)");
    expect(out().disabled).toBe(true);
    for (let i = 0; i < 10; i++) inn().click();
    expect(c.style.transform).toBe("scale(1.3)");
    expect(inn().disabled).toBe(true);
    for (let i = 0; i < 3; i++) out().click();
    expect(c.style.transform).toBe("");
    expect(c.querySelector(":scope > .resize")).not.toBeNull();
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

  it("sends the tweet's contract address as a hint for a cashtag pill", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const art = document.createElement("article");
    art.innerHTML = '<time datetime="2026-11-16T01:20:00.000Z"></time><div data-testid="tweetText">CA: 4B8CdHPZ8ng1CtMP2Jk2W8wGAwJ5nJnap1deVsz2pump gm <a href="/x">$HINTED</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const p = [...art.querySelectorAll<HTMLElement>('[data-calltrace="pill"]')].find((x) => x.previousElementSibling?.textContent === "$HINTED" || x.parentElement?.textContent?.includes("$HINTED"))!;
    p.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "resolve", q: "$HINTED", ca: "4B8CdHPZ8ng1CtMP2Jk2W8wGAwJ5nJnap1deVsz2pump" }));
    // One pill per token per tweet: the cashtag pill covers the CA, no second pill.
    expect(art.querySelectorAll('[data-calltrace="pill"]')).toHaveLength(1);
    art.remove();
  });

  it("renders the full card with tweet time, change since tweet and CoinGecko link", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "$WIF / SOL", dex: "raydium", tokenAddress: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
        priceUsd: 2.5, liquidityUsd: 3_080_000, poolCreatedAt: "2023-11-20T00:00:00Z",
        change5mPct: 0.4, change1hPct: -2.1, change24hPct: -19.47, volume24hUsd: 8_400_000, marketCapUsd: 109_100_000, fdvUsd: 109_200_000,
        txns1h: { buys: 212, sells: 1830, buyers: 150, sellers: 900 } },
      safety: { holders: 228000, top10Pct: 23.5, mintAuthority: "revoked", freezeAuthority: "active", updatedAt: null },
      confidence: "high", ambiguous: false, alternatives: [], coingeckoUrl: "https://www.coingecko.com/en/coins/dogwifcoin",
      sinceTweet: { tweetedAt: "2026-12-05T10:02:00Z", priceAtTweet: 1, candleAt: "2026-12-05T10:00:00Z", changePct: 150, peakSinceTweet: 3, path: [1, 1.5, 3, 2.5] },
      attribution: "Data by CoinGecko API",
    }));
    const art = document.createElement("article");
    art.innerHTML = '<time datetime="2026-12-05T10:02:00.000Z"></time><div lang="en"><a href="/x">$FULL</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const p = art.querySelector<HTMLElement>('[data-calltrace="pill"]')!;
    expect(p.textContent).toBe("TRACE");
    p.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 50));
    expect(send).toHaveBeenLastCalledWith({ type: "resolve", q: "$FULL", t: Date.parse("2026-12-05T10:02:00Z") / 1000 });
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    expect(p.textContent).toBe("TRACE· +150%"); // the hover labels the pill
    const text = host.shadowRoot!.querySelector(".card")!.textContent!.replace(/\s+/g, " ");
    for (const s of ["$WIF", "5m ▲ 0.4%", "1h ▼ 2.1%", "24h ▼ 19.5%", "Buy/Sell 1h", "212/1.8K", "Top 10", "23.5%", "228K", "Revoked", "Active", "raydium", "Details", "EKpQ…zcjm", "Mcap", "$109.10M", "Vol 24h", "Since this tweet", "At tweet $1.00", "+150%", "▲ Peak $3.00", "View on CoinGecko", "Data by CoinGecko API"]) {
      expect(text).toContain(s);
    }
    const c = host.shadowRoot!.querySelector(".card")!;
    expect(c.querySelectorAll(".bars span")).toHaveLength(4);
    expect(c.querySelectorAll(".bars span.pk")).toHaveLength(1);
    // Chart, callers and safety sit under Details, closed by default; the toggle opens it.
    expect(c.querySelector(".details .bars")).not.toBeNull();
    expect(c.classList.contains("expanded")).toBe(false);
    c.querySelector<HTMLButtonElement>(".more")!.click();
    expect(c.classList.contains("expanded")).toBe(true);
    expect(c.querySelector(".more")!.textContent).toContain("Hide details");
    c.querySelector<HTMLButtonElement>(".more")!.click();
    expect(c.classList.contains("expanded")).toBe(false);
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
    expect(cardEl.querySelector(".hero")!.textContent).toContain("Unavailable (CoinGecko 429 on price history)");
    expect(cardEl.querySelector(".logo.fallback")?.textContent).toBe("W");
    expect(cardEl.querySelector(".sec")!.textContent).toContain("Unavailable (no data)");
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
    await new Promise((r) => setTimeout(r, 50));
    // 1996999999999999999 >> 22 + Twitter epoch = 2025-12-05T17:47:57Z
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "resolve", q: "$SNOW", t: 1764956877, tweet: "1996999999999999999", handle: "someone" }));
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
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "resolve", q: "$PEPE2", t: 1764956877, tweet: "1996999999999999999", handle: "big_kol" }));
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    const text = host.shadowRoot!.querySelector(".card")!.textContent!.replace(/\s+/g, " ");
    for (const s of ["Earliest seen", "5 credible", "01 @early_anon", "30m after pool", "+1900%", "at $0.100"]) {
      expect(text).toContain(s);
    }
    // The "Late #n/N" rank badge is gone; the launch badge needs on-chain prices (none here).
    expect(text).not.toContain("#5/5");
  });

  it("shows a front-run indication with evidence links and a disclaimer", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "FRT / SOL", dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 2, liquidityUsd: 1, poolCreatedAt: null },
      confidence: "high", ambiguous: false, alternatives: [], attribution: "Data by CoinGecko API",
      frontRun: {
        status: "sold_into_call", handle: "big_kol", wallet: "W", sourceUrl: "https://example.com/proof",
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
    for (const s of ["Sold into the call", "⚠ Sold into call", "@big_kol's wallet bought $5.0K before this tweet", "Indication only, not proof"]) expect(c.textContent).toContain(s);
    expect(c.querySelector('.brand .chain[title="Solana"]')?.textContent).toBe("SOLANA");
    const links = [...c.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toContain("https://solscan.io/tx/TxBuy1");
    expect(links).toContain("https://solscan.io/tx/TxSell1");
    expect(links).toContain("https://example.com/proof");
  });

  it("sends spam signals and features credible callers over a filtered first mention", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const e = (rank: number, handle: string, tweetId: string, at: string, mins: number, flags: string[]) =>
      ({ rank, handle, tweetId, tweetedAt: at, priceAtTweet: 1, minutesAfterPool: mins, changeSinceCallPct: 10, vsFirstCallPct: null, flags });
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "OLD / SOL", dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 2, liquidityUsd: 1, poolCreatedAt: "2023-01-01T00:00:00Z" },
      confidence: "high", ambiguous: false, alternatives: [], attribution: "Data by CoinGecko API",
      timeline: {
        poolCreatedAt: "2023-01-01T00:00:00Z", total: 3, thisRank: 3,
        first: [e(1, "shill_bot", "1", "2025-12-05T08:00:00Z", 1500000, ["reply", "6 cashtags"]), e(2, "real_one", "2", "2025-12-05T10:00:00Z", 1500120, []), e(3, "me", "3", "2025-12-05T11:00:00Z", 1500180, ["copy-paste text"])],
        credibleTotal: 1, thisCredibleRank: null, credible: [e(1, "real_one", "2", "2025-12-05T10:00:00Z", 1500120, [])],
        thisFlags: ["copy-paste text"],
      },
    }));
    const art = document.createElement("article");
    art.innerHTML = '<div><span>Replying to @someone</span></div><a href="/me/status/1996999999999999999"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a>' +
      '<div lang="en">buy <a href="/x">$OLD</a> and $ABC $old now https://t.co/xyz</div><a href="/me/status/1996999999999999999/analytics" aria-label="1,234 views. View post analytics">1.2K</a>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 80));
    const msg = send.mock.calls.at(-1)[0];
    expect(msg.signals).toMatchObject({ reply: true, tags: 2, views: 1234 });
    expect(msg.signals.th).toMatch(/^[0-9a-f]{64}$/);
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    const text = host.shadowRoot!.querySelector(".card")!.textContent!.replace(/\s+/g, " ");
    for (const s of ["1 credible · 3 mentions", "@real_one", "5 Dec 2025", "First mention: @shill_bot 2h earlier", "filtered: reply, 6 cashtags", "This tweet is not counted: copy-paste text"]) {
      expect(text).toContain(s);
    }
    expect(text).toMatch(/Age\s*\d\.\dy/);
    expect(text).not.toContain("after pool");
  });

  it("keeps the card of the pill hovered last when an earlier answer arrives late", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const answer = (sym: string, delay: number) => async () => {
      await new Promise((r) => setTimeout(r, delay));
      return { ok: true, pool: { poolAddress: "P", name: `${sym} / SOL`, dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 1, liquidityUsd: 1, poolCreatedAt: null },
        confidence: "high", ambiguous: false, alternatives: [], attribution: "Data by CoinGecko API" };
    };
    send.mockImplementationOnce(answer("SLOWA", 150)).mockImplementationOnce(answer("FASTB", 10));
    const a = document.createElement("article");
    a.innerHTML = '<a href="/a/status/1996999999999999990"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a><div lang="en"><a href="/x">$SLOWA</a></div>';
    const b = document.createElement("article");
    b.innerHTML = '<a href="/b/status/1996999999999999991"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a><div lang="en"><a href="/x">$FASTB</a></div>';
    document.body.append(a, b);
    await new Promise((r) => setTimeout(r, 50));
    a.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 20));
    b.querySelector<HTMLElement>('[data-calltrace="pill"]')!.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 250));
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    const text = host.shadowRoot!.querySelector(".card")!.textContent!;
    expect(text).toContain("FASTB");
    expect(text).not.toContain("SLOWA");
  });

  it("keeps the card on screen for a pill near the bottom and lets the user add an earlier tweet", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementationOnce(async () => ({
      ok: true,
      pool: { poolAddress: "P", name: "LOW / SOL", dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 2, liquidityUsd: 1, poolCreatedAt: null },
      confidence: "high", ambiguous: false, alternatives: [], attribution: "Data by CoinGecko API",
      timeline: { poolCreatedAt: null, total: 2, thisRank: 2, first: [], credibleTotal: 2, thisCredibleRank: 2, thisFlags: [],
        credible: [
          { rank: 1, handle: "checked", tweetId: "1", tweetedAt: "2026-12-05T10:00:00Z", priceAtTweet: 1, minutesAfterPool: 30, changeSinceCallPct: 100, vsFirstCallPct: null, flags: [], verified: true },
          { rank: 2, handle: "me", tweetId: "1996999999999999992", tweetedAt: "2026-12-05T11:00:00Z", priceAtTweet: 1.5, minutesAfterPool: 90, changeSinceCallPct: 33, vsFirstCallPct: 50, flags: [], verified: null },
        ] },
    }));
    const art = document.createElement("article");
    art.innerHTML = '<a href="/me/status/1996999999999999992"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a><div lang="en"><a href="/x">$LOW</a></div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const p = art.querySelector<HTMLElement>('[data-calltrace="pill"]')!;
    p.getBoundingClientRect = () => ({ top: innerHeight - 20, bottom: innerHeight - 4, left: innerWidth - 40, right: innerWidth - 10, width: 30, height: 16, x: 0, y: 0, toJSON() {} }) as DOMRect;
    p.dispatchEvent(new Event("mouseenter"));
    await new Promise((r) => setTimeout(r, 80));
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    const c = host.shadowRoot!.querySelector<HTMLElement>(".card")!;
    expect(parseFloat(c.style.top)).toBeLessThanOrEqual(innerHeight - 8 - 200);
    expect(parseFloat(c.style.left)).toBeLessThan(innerWidth - 40);
    const rowsEls = [...c.querySelectorAll(".details .row")];
    expect(rowsEls[0].textContent).toContain("@checked");
    expect(rowsEls[0].querySelector('svg[aria-label="Verified author"]')).not.toBeNull();
    expect(rowsEls[1].querySelector('svg[aria-label="Verified author"]')).toBeNull();
    expect(rowsEls[1].classList.contains("mine")).toBe(true);

    send.mockImplementationOnce(async () => ({ ok: true, handle: "OG_caller", tweetedAt: "2026-11-01T10:00:00Z" }));
    const form = c.querySelector<HTMLFormElement>(".earlier form")!;
    (form.elements.namedItem("url") as HTMLInputElement).value = "https://x.com/og_caller/status/1990000000000000000";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(send).toHaveBeenCalledWith({ type: "submit", url: "https://x.com/og_caller/status/1990000000000000000", token: "Mint1111111111111111111111111111111111111" });
    expect(c.querySelector(".earlier .msg")!.textContent).toContain("Added @OG_caller (1 Nov 2026)");
  });

  it("adds one pill when the cashtag link sits inside a wrapper span (tweet detail page)", async () => {
    const art = document.createElement("article");
    art.innerHTML = '<div data-testid="tweetText">Everyone faded <span class="r-wrap"><a href="/search?q=%24DUPE">$DUPE</a></span> at the bottom</div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    art.querySelector("[data-testid=tweetText]")!.append(document.createTextNode(" ")); // trigger another scan
    await new Promise((r) => setTimeout(r, 50));
    const pills = art.querySelectorAll('[data-calltrace="pill"]');
    expect(pills).toHaveLength(1);
  });

  it("asks the background for the cashtag when the pill is hovered", () => {
    const p = document.querySelector('[data-calltrace="pill"]') as HTMLElement;
    p.dispatchEvent(new Event("mouseenter"));
    expect((globalThis as any).chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "resolve", q: "$WIF" });
  });

  it("adds a Call Log chip on a profile header and opens the list on click", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const log = { ok: true, handle: "kol", count: 2, medianPct: -71, frontRuns: 1, checked: 2, hasWallet: true, calls: [
      { tokenAddress: "4B8CdHPZ8ng1CtMP2Jk2W8wGAwJ5nJnap1deVsz2pump", poolAddress: "P", symbol: "TIGRINO", tweetId: "2101171734749839495", tweetedAt: "2026-11-01T00:00:00Z", priceAtTweet: 1, priceNow: 0.005, changePct: -99.5, mentions: 3, frontRun: "bought_before" },
      { tokenAddress: "9Hy6aDD8atAoie2zXQK7SbxycjDb1pTqW1a5pj1tpump", poolAddress: "Q", symbol: null, tweetId: "2101171734749839400", tweetedAt: "2026-10-01T00:00:00Z", priceAtTweet: 1, priceNow: 0.6, changePct: -42.6, mentions: 1, frontRun: "no_trades" },
    ] };
    send.mockImplementation(async (m: any) => (m.type === "calllog" ? log : { ok: false, error: "test" }));
    history.pushState({}, "", "/kol");
    const col = document.createElement("div");
    col.dataset.testid = "primaryColumn";
    col.innerHTML = '<div data-testid="UserName"><span>KOL</span><span>@kol</span></div>';
    document.body.append(col);
    await new Promise((r) => setTimeout(r, 80));
    const chip = col.querySelector<HTMLElement>('[data-calltrace="calllog"]')!;
    expect(chip.textContent).toContain("CALL LOG·2 Solana calls · median −71.0%·⚠ 1 sold into call");
    chip.click();
    await new Promise((r) => setTimeout(r, 50));
    const host = [...document.documentElement.children].find((e) => (e as HTMLElement).shadowRoot) as HTMLElement;
    const text = host.shadowRoot!.querySelector(".card")!.textContent!.replace(/\s+/g, " ");
    expect(text).toContain("Call log · @kol");
    expect(text).toContain("TIGRINO ↗holding before");
    expect(text).toContain("3 tweets");
    expect(text).toContain("9Hy6…pump");
    expect(host.shadowRoot!.querySelector('.row.cl a')!.getAttribute("href")).toBe("https://x.com/kol/status/2101171734749839495");
    send.mockImplementation(async () => ({ ok: false, error: "test" }));
    col.remove();
    history.pushState({}, "", "/");
  });

  it("finds the profile header without X's UserName test id", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    send.mockImplementation(async (m: any) => (m.type === "calllog" ? { ok: true, handle: "sheep", count: 1, medianPct: -50, frontRuns: 0, checked: 0, hasWallet: false, calls: [] } : { ok: false, error: "test" }));
    history.pushState({}, "", "/Sheep");
    const col = document.createElement("div");
    col.dataset.testid = "primaryColumn";
    col.innerHTML = '<div><div><span>Sheep</span></div><div><span>@sheep</span></div></div><div>bio</div><article><span>@sheep</span></article>';
    document.body.append(col);
    await new Promise((r) => setTimeout(r, 80));
    const chip = col.querySelector<HTMLElement>('[data-calltrace="calllog"]');
    expect(chip).not.toBeNull();
    expect(chip!.closest("article")).toBeNull();
    expect(chip!.textContent).toContain("1 Solana call");
    send.mockImplementation(async () => ({ ok: false, error: "test" }));
    col.remove();
    history.pushState({}, "", "/");
  });

  it("labels every pill of the same token in a tweet, and shows ? for an unverified match", async () => {
    const send = (globalThis as any).chrome.runtime.sendMessage;
    const card = (ambiguous: boolean) => ({
      ok: true, ambiguous, alternatives: [], confidence: ambiguous ? "low" : "high", attribution: "Data by CoinGecko API",
      pool: { poolAddress: "P", name: "SUZY / SOL", dex: null, tokenAddress: "HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump", priceUsd: 2.45, liquidityUsd: 1, poolCreatedAt: null },
      sinceTweet: { tweetedAt: "2026-12-05T10:00:00Z", priceAtTweet: 1, candleAt: "2026-12-05T10:00:00Z", changePct: 145, peakSinceTweet: 3, path: [1, 2] },
    });
    send.mockImplementation(async (m: any) => (m.type === "resolve" ? card(false) : { ok: false, error: "test" }));
    const art = document.createElement("article");
    art.innerHTML = '<a href="/deg_ape/status/1997000000000000555"><time datetime="2026-12-05T10:00:00.000Z">1h</time></a><div data-testid="tweetText">bought <a href="/x">$SUZY</a> here. eyes on <a href="/y">$SUZY</a> HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump</div>';
    document.body.append(art);
    await new Promise((r) => setTimeout(r, 50));
    const pills = [...art.querySelectorAll<HTMLElement>('[data-calltrace="pill"]')];
    expect(pills).toHaveLength(2);
    pills[1].dispatchEvent(new Event("click"));
    await new Promise((r) => setTimeout(r, 60));
    expect(pills.map((p) => p.textContent)).toEqual(["TRACE· +145%", "TRACE· +145%"]);
    art.remove();

    send.mockImplementation(async (m: any) => (m.type === "resolve" ? card(true) : { ok: false, error: "test" }));
    const art2 = document.createElement("article");
    art2.innerHTML = '<a href="/alex/status/1997000000000000777"><time datetime="2026-12-05T10:00:00.000Z">1h</time></a><div data-testid="tweetText">the <a href="/x">$SUZY</a> run</div>';
    document.body.append(art2);
    await new Promise((r) => setTimeout(r, 50));
    const p2 = art2.querySelector<HTMLElement>('[data-calltrace="pill"]')!;
    p2.dispatchEvent(new Event("click"));
    await new Promise((r) => setTimeout(r, 60));
    expect(p2.textContent).toBe("TRACE· ?");
    art2.remove();
    send.mockImplementation(async () => ({ ok: false, error: "test" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
});
