// Builds the production extension against the deployed backend and zips it into public/
// so the landing page can serve it. The backend URL is public; no keys are baked in.
// Usage (from repo root): npm run pack:extension -w @calltrace/web
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const ext = resolve(here, "../../extension");
const out = resolve(here, "../public/calltrace-extension.zip");
const api = process.env.CALLTRACE_API ?? "https://calltrace-nine.vercel.app";

rmSync(resolve(ext, "dist"), { recursive: true, force: true });
execFileSync("node", ["build.mjs"], { cwd: ext, stdio: "inherit", env: { ...process.env, CALLTRACE_API: api, CALLTRACE_DEBUG: "0" } });
if (existsSync(out)) rmSync(out);
// Zip the contents of dist/ under a "calltrace" folder so "Load unpacked" points at a folder with manifest.json.
rmSync(resolve(ext, "calltrace"), { recursive: true, force: true });
execFileSync("cp", ["-R", "dist", "calltrace"], { cwd: ext });
execFileSync("zip", ["-rqX", out, "calltrace"], { cwd: ext });
rmSync(resolve(ext, "calltrace"), { recursive: true, force: true });
console.log(`Packed ${out} against ${api}`);
