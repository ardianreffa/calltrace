// Bundles the extension into dist/. Load dist/ as an unpacked extension in Chrome.
// CALLTRACE_API sets the backend URL baked into the build (no secrets go here).
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const api = process.env.CALLTRACE_API ?? "http://localhost:8787";
const version = JSON.parse(readFileSync("manifest.json", "utf8")).version;
// Debug marker on for local builds, off when building against a deployed backend.
const debug = process.env.CALLTRACE_DEBUG ? process.env.CALLTRACE_DEBUG === "1" : api.includes("localhost");
mkdirSync("dist", { recursive: true });

await build({
  entryPoints: { content: "src/content.ts", background: "src/background.ts", popup: "src/popup.ts", sidepanel: "src/sidepanel.ts" },
  bundle: true,
  format: "esm",
  target: "chrome120",
  outdir: "dist",
  define: { __CALLTRACE_API__: JSON.stringify(api), __CALLTRACE_VERSION__: JSON.stringify(version), __CALLTRACE_DEBUG__: String(debug) },
});

// Content scripts run as classic scripts: a stray `export` makes Chrome reject the whole file.
if (/^export\b/m.test(readFileSync("dist/content.js", "utf8"))) {
  console.error("dist/content.js contains an export statement; content scripts cannot be modules.");
  process.exit(1);
}

cpSync("public", "dist", { recursive: true });
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
manifest.host_permissions = [...manifest.host_permissions, new URL(api).origin + "/*"];
writeFileSync("dist/manifest.json", JSON.stringify(manifest, null, 2));
console.log(`Built Calltrace v${version} dist/ against ${api} (debug marker ${debug ? "on" : "off"})`);
