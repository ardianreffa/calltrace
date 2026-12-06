// Vercel entry (zero-config Hono): a root-level index.ts that imports hono and default-exports
// the app. Kept at the root so Vercel does not pick src/app.ts (no default export) first.
import type { Hono } from "hono";
import { createApp } from "./src/app.js";

const app: Hono = createApp();
export default app;
