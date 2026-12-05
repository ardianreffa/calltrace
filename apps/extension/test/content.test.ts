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

  it("asks the background for the cashtag when the pill is hovered", () => {
    const p = document.querySelector('[data-calltrace="pill"]') as HTMLElement;
    p.dispatchEvent(new Event("mouseenter"));
    expect((globalThis as any).chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "resolve", q: "$WIF" });
  });
});
