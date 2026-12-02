import { execFileSync } from "node:child_process";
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

const targetUrl = prodVar("NOTATKI_URL").replace(/\/+$/, "");
if (!targetUrl) throw new Error("Set NOTATKI_URL in environment or .prod.vars");
const distHtmlPath = join(root, "dist", "client", "index.html");

function prodPassword() {
  return prodVar("NOTATKI_PROD_PASSWORD");
}

function extractAssets(html) {
  const js = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).sort();
  const css = [...html.matchAll(/href="(\/assets\/[^"]+\.css)"/g)].map((m) => m[1]).sort();
  return { js, css };
}

const liveHtmlRes = await fetch(`${targetUrl}/`, { cache: "no-store" });
if (!liveHtmlRes.ok) throw new Error(`GET ${targetUrl}/ failed with ${liveHtmlRes.status}`);
const liveHtml = await liveHtmlRes.text();
const liveAssets = extractAssets(liveHtml);
if (liveAssets.js.length === 0 || liveAssets.css.length === 0) {
  throw new Error(`Unexpected live HTML assets: ${JSON.stringify(liveAssets)}`);
}

const compareDist = !process.argv.includes("--no-dist-check") && existsSync(distHtmlPath);
if (compareDist) {
  const distAssets = extractAssets(readFileSync(distHtmlPath, "utf8"));
  if (JSON.stringify(liveAssets) !== JSON.stringify(distAssets)) {
    throw new Error(`Live assets ${JSON.stringify(liveAssets)} do not match dist/client ${JSON.stringify(distAssets)}`);
  }
}

const swUrl = `${targetUrl}/sw.js`;
const swRes = await fetch(swUrl, { cache: "no-store" });
if (!swRes.ok) throw new Error(`GET ${swUrl} returned ${swRes.status}`);
const swSource = await swRes.text();
const precacheList = swSource.match(/\bprecacheAndRoute\s*\(\s*(\[[^\]]*\])/u)?.[1];
if (!precacheList) throw new Error(`${swUrl} has no inline Workbox precache list`);
const precacheUrls = new Set(
  [...precacheList.matchAll(/[{,]\s*(?:url|"url"|'url')\s*:\s*(["'])([^"']+)\1/gu)]
    .map(([, , url]) => new URL(url, swUrl).href),
);

for (const path of [...liveAssets.js, ...liveAssets.css]) {
  const url = `${targetUrl}${path}`;
  if (!precacheUrls.has(url)) throw new Error(`${swUrl} does not precache ${path}`);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${url} returned ${res.status}`);
  if (compareDist && !Buffer.from(await res.arrayBuffer()).equals(readFileSync(join(root, "dist", "client", path)))) {
    throw new Error(`Live asset ${path} differs from dist/client`);
  }
}

const manifestUrl = `${targetUrl}/manifest.webmanifest`;
const manifestRes = await fetch(manifestUrl, { cache: "no-store" });
if (!manifestRes.ok) throw new Error(`GET ${manifestUrl} returned ${manifestRes.status}`);

for (const [method, path] of [
  ["POST", "/api/preview"],
  ["GET", "/api/notes?kind=inspiration"],
]) {
  const res = await fetch(`${targetUrl}${path}`, { method, cache: "no-store" });
  if (res.status !== 401) throw new Error(`${method} ${targetUrl}${path} returned ${res.status}, expected 401`);
}

const pyCheck = String.raw`
import json
import os
from playwright.sync_api import sync_playwright

cfg = json.loads(os.environ["NOTATKI_PROD_VERIFY"])
url = cfg["url"]
password = cfg["password"]
expected_assets = cfg["assets"]

with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(
        viewport={"width": 393, "height": 852},
        device_scale_factor=2,
        service_workers="block",
    )
    page = context.new_page()
    page_errors = []
    console_errors = []
    failed_assets = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    def on_console(msg):
        if msg.type != "error":
            return
        loc_url = (msg.location or {}).get("url", "")
        if loc_url.endswith("/api/session") and "401" in msg.text:
            return
        console_errors.append(msg.text)
    page.on("console", on_console)
    page.on("response", lambda res: failed_assets.append((res.status, res.url)) if "/assets/" in res.url and res.status >= 400 else None)

    page.goto(url, wait_until="networkidle")
    page.wait_for_selector('.login-card, .list-pane', timeout=15000)

    loaded_scripts = page.evaluate("() => Array.from(document.scripts).filter(s => s.src).map(s => new URL(s.src).pathname)")
    for js in expected_assets["js"]:
        assert js in loaded_scripts, f"Expected {js} in {loaded_scripts}"

    if password:
        if page.locator('input[type="password"]').count():
            page.fill('input[type="password"]', password)
            page.click('button[type="submit"]')
            page.wait_for_selector('.list-pane', timeout=15000)
        console_errors.clear()
        page.click('button[aria-label="Ustawienia"]')
        page.wait_for_selector('.usage-bar', timeout=10000)
        page.wait_for_timeout(340)
        info = page.evaluate("""async () => {
            const res = await fetch('/api/usage');
            const usage = await res.json();
            const d = document.querySelector('.modal-settings');
            return {
                limitBytes: usage.limitBytes,
                usageText: document.querySelector('.usage-row')?.textContent || '',
                rect: d.getBoundingClientRect().toJSON(),
            };
        }""")
        assert info["limitBytes"] == 9 * 1024 * 1024 * 1024, f"Unexpected prod limitBytes: {info}"
        assert "9 GB" in info["usageText"], f"Expected 9 GB in prod Settings: {info}"
        assert abs(info["rect"]["width"] - 393) < 1.0 and abs(info["rect"]["bottom"] - 852) < 1.0
        print(f"[deploy:verify] authenticated Settings check OK ({info['usageText']})")
    else:
        print("[deploy:verify] unauthenticated shell & asset check OK (put NOTATKI_PROD_PASSWORD in .prod.vars for the authenticated Settings check)")

    assert not failed_assets, f"Failed assets: {failed_assets}"
    assert not page_errors, f"Page errors: {page_errors}"
    assert not console_errors, f"Console errors: {console_errors}"
    context.close()
    browser.close()
`;

execFileSync("python", ["-"], {
  cwd: root,
  input: pyCheck,
  stdio: ["pipe", "inherit", "inherit"],
  env: {
    ...process.env,
    NOTATKI_PROD_VERIFY: JSON.stringify({
      url: targetUrl,
      password: prodPassword(),
      assets: liveAssets,
    }),
  },
});

console.log(`[deploy:verify] ${targetUrl} verified (${liveAssets.js.join(", ")})`);
