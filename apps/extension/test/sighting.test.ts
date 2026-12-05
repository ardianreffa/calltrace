// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";

const send = vi.fn(async (msg: any) => (msg.type === "sightings" ? { ok: true, recorded: msg.items.length } : { ok: false, error: "test" }));

describe("passive sighting", () => {
  beforeAll(async () => {
    (globalThis as any).chrome = {
      runtime: { id: "test-extension", sendMessage: send },
      storage: { local: { get: async () => ({ sighting: true }) }, onChanged: { addListener: () => {} } },
    };
    document.body.innerHTML = `
      <article><a href="/early_anon/status/1996999999999999999"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a>
        <div data-testid="tweetText">aping <a href="/x">$WIF</a> and <a href="/y">$bonk</a> and $wif again</div></article>
      <article><a href="/someone/status/1996999999999999998"><time datetime="2025-12-05T17:47:57.000Z">1h</time></a>
        <div data-testid="tweetText">gm, no tokens here</div></article>
      <article><div data-testid="tweetText">$POPCAT without a permalink</div></article>`;
    await import("../src/content");
  });

  it("batches visible cashtag tweets with their tokens and signals, once per tweet", async () => {
    await new Promise((r) => setTimeout(r, 2800));
    const batches = send.mock.calls.map((c) => c[0]).filter((m) => m.type === "sightings");
    expect(batches).toHaveLength(1);
    expect(batches[0].items).toHaveLength(1);
    const [item] = batches[0].items;
    expect(item).toMatchObject({ tweet: "1996999999999999999", handle: "early_anon", qs: ["$WIF", "$BONK"] });
    expect(item.signals).toMatchObject({ reply: false, tags: 2 });
    expect(item.signals.th).toMatch(/^[0-9a-f]{64}$/);
    // Re-rendering the same tweet does not send it again.
    document.querySelector("article")!.append(document.createElement("span"));
    await new Promise((r) => setTimeout(r, 2800));
    expect(send.mock.calls.filter((c) => c[0].type === "sightings")).toHaveLength(1);
    expect((globalThis as any).__calltrace.stats).toMatchObject({ sightingsQueued: 1, sightingsSent: 1, sightingsRecorded: 1 });
  }, 10_000);
});
