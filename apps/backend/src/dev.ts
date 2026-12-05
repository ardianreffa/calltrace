import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

if (!process.env.CG_KEY?.trim()) {
  console.warn("WARNING: CG_KEY is empty. Put it in apps/backend/.env as CG_KEY=... and restart.");
}

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: createApp().fetch, port });
console.log(`Calltrace backend on http://localhost:${port}`);
