// Bundles the extension into dist/. Load dist/ as an unpacked extension in Chrome.
// CALLTRACE_API sets the backend URL baked into the build (no secrets go here).
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const api = process.env.CALLTRACE_API ?? "http://localhost:8787";
mkdirSync("dist", { recursive: true });

await build({
  entryPoints: { content: "src/content.ts", background: "src/background.ts" },
  bundle: true,
  format: "esm",
  target: "chrome120",
  outdir: "dist",
  define: { __CALLTRACE_API__: JSON.stringify(api) },
});

cpSync("public", "dist", { recursive: true });
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
manifest.host_permissions = [...manifest.host_permissions, new URL(api).origin + "/*"];
writeFileSync("dist/manifest.json", JSON.stringify(manifest, null, 2));
console.log(`Built dist/ against ${api}`);
