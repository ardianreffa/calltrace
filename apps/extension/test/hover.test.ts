// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";

const send = vi.fn(async () => ({
  ok: true,
  pool: { poolAddress: "P", name: "HOV / SOL", dex: null, tokenAddress: "Mint1111111111111111111111111111111111111", priceUsd: 1, liquidityUsd: 1, poolCreatedAt: null },
  confidence: "high", ambiguous: false, alternatives: [], attribution: "Powered by CoinGecko API",
}));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let card: HTMLElement;
let pillEl: HTMLElement;

describe("hover intent", () => {
  beforeAll(async () => {
    (globalThis as any).chrome = {
      runtime: { id: "test-extension", sendMessage: send },
      storage: { local: { get: async () => ({ sighting: false }) }, onChanged: { addListener: () => {} } },
    };
    document.body.innerHTML = `<article><a href="/a/status/1996999999999999999"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a>
      <div data-testid="tweetText">gm <a href="/x">$HOV</a></div></article><p id="outside">elsewhere</p>`;
    await import("../src/content");
    const host = [...document.documentElement.children].find((x) => (x as HTMLElement).shadowRoot) as HTMLElement;
    card = host.shadowRoot!.querySelector(".card")!;
    pillEl = document.querySelector('[data-calltrace="pill"]')!;
  });

  it("closes 300ms after the mouse leaves the pill, not sooner", async () => {
    pillEl.dispatchEvent(new Event("mouseenter"));
    await wait(30);
    pillEl.dispatchEvent(new Event("mouseleave"));
    await wait(150);
    expect(card.classList.contains("open")).toBe(true);
    await wait(250);
    expect(card.classList.contains("open")).toBe(false);
  });

  it("stays open after a click until Esc", async () => {
    pillEl.dispatchEvent(new Event("click"));
    await wait(30);
    pillEl.dispatchEvent(new Event("mouseleave"));
    await wait(400);
    expect(card.classList.contains("open")).toBe(true);
    expect(card.classList.contains("pinned")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(card.classList.contains("open")).toBe(false);
  });

  it("closes a pinned card on a click outside it, not on a click inside it", async () => {
    pillEl.dispatchEvent(new Event("click"));
    await wait(30);
    card.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    expect(card.classList.contains("open")).toBe(true);
    document.getElementById("outside")!.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    expect(card.classList.contains("open")).toBe(false);
  });

  it("does not reload when the same pill is hovered again while open", async () => {
    pillEl.dispatchEvent(new Event("mouseenter"));
    await wait(30);
    const calls = send.mock.calls.length;
    pillEl.dispatchEvent(new Event("mouseenter"));
    await wait(30);
    expect(send.mock.calls.length).toBe(calls);
  });

  it("drags by the header, pins the card and keeps it where it was dropped", async () => {
    pillEl.dispatchEvent(new Event("mouseenter"));
    await wait(50);
    const brand = card.querySelector(".brand .name")!;
    const ev = (type: string, x: number, y: number) =>
      new PointerEvent(type, { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: x, clientY: y });
    brand.dispatchEvent(ev("pointerdown", 100, 100));
    card.dispatchEvent(ev("pointermove", 140, 160));
    card.dispatchEvent(ev("pointerup", 140, 160));
    expect(card.classList.contains("pinned")).toBe(true);
    const left = card.style.left, top = card.style.top;
    pillEl.dispatchEvent(new Event("mouseleave"));
    await wait(400);
    expect(card.classList.contains("open")).toBe(true);
    expect([card.style.left, card.style.top]).toEqual([left, top]);
    // The whole header drags, not only the brand row; buttons inside it do not.
    const header = card.querySelector<HTMLElement>(".top")!;
    header.dispatchEvent(ev("pointerdown", 150, 120));
    expect(card.classList.contains("dragging")).toBe(true);
    card.dispatchEvent(ev("pointerup", 150, 120));
    card.querySelector(".top button")?.dispatchEvent(ev("pointerdown", 150, 120));
    expect(card.classList.contains("dragging")).toBe(false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(card.classList.contains("open")).toBe(false);
  });
});
