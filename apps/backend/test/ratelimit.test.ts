import { describe, expect, it } from "vitest";
import { RateLimiter, clientIp } from "../src/ratelimit.js";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store.js";
import { fakeClient } from "./helpers.js";

describe("rate limiter", () => {
  it("allows the limit per window, then blocks until the window resets", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    expect([rl.take("a"), rl.take("a"), rl.take("a")]).toEqual([true, true, false]);
    expect(rl.take("b")).toBe(true);
    t = 1000;
    expect(rl.take("a")).toBe(true);
  });

  it("reads the client IP from x-forwarded-for", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers())).toBe("unknown");
  });

  it("answers 429 once an IP passes the resolve limit", async () => {
    process.env.RL_RESOLVE_PER_MIN = "2";
    const { client } = fakeClient({});
    const app = createApp(() => client, new MemoryStore());
    const h = { "x-forwarded-for": "9.9.9.9" };
    await app.request("/resolve?q=", { headers: h });
    await app.request("/resolve?q=", { headers: h });
    const res = await app.request("/resolve?q=", { headers: h });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    delete process.env.RL_RESOLVE_PER_MIN;
  });

  it("gives CORS access to the extension only", async () => {
    const { client } = fakeClient({});
    const app = createApp(() => client, new MemoryStore());
    const ext = await app.request("/health", { headers: { origin: "chrome-extension://abc" } });
    expect(ext.headers.get("access-control-allow-origin")).toBe("chrome-extension://abc");
    const web = await app.request("/health", { headers: { origin: "https://evil.example" } });
    expect(web.headers.get("access-control-allow-origin")).toBeNull();
  });
});
