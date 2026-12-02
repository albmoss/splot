import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function prodVar(name) {
  if (process.env[name]) return process.env[name];
  const file = join(root, ".prod.vars");
  if (!existsSync(file)) return "";
  const match = readFileSync(file, "utf8").match(new RegExp(`^\\s*${name}\\s*=\\s*"?([^"\\r\\n]*?)"?\\s*$`, "m"));
  return match?.[1] ?? "";
}

const rawTargetUrl = prodVar("NOTATKI_URL").replace(/\/+$/, "");
if (!rawTargetUrl) {
  console.log("[check-icon-urls] skipped (set NOTATKI_URL in env or .prod.vars)");
  process.exit(0);
}
const targetUrl = rawTargetUrl;
const distDir = join(root, "dist", "client");
const manifestPath = join(distDir, "manifest.webmanifest");

if (!existsSync(manifestPath)) throw new Error(`Missing ${manifestPath}; run vite build first`);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const srcs = new Set([
  ...(manifest.icons ?? []).map((icon) => icon.src),
  ...(manifest.shortcuts ?? []).flatMap((shortcut) => (shortcut.icons ?? []).map((icon) => icon.src)),
]);

const stale = [];
for (const src of srcs) {
  const local = readFileSync(join(distDir, src.replace(/^\/+/, "")));
  const res = await fetch(`${targetUrl}${src}`, { cache: "no-store" });
  if (res.status === 404) continue;
  if (!res.ok) throw new Error(`GET ${targetUrl}${src} failed with ${res.status}`);
  const live = Buffer.from(await res.arrayBuffer());
  if (!live.equals(local)) stale.push(src);
}

if (stale.length > 0) {
  throw new Error(
    `Manifest icons changed under URLs already live: ${stale.join(", ")}. Chromium keeps installed app icons per URL, so give the new files new names.`,
  );
}
console.log(`[check-icon-urls] ${srcs.size} manifest icon URL(s) OK`);
