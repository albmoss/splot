import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function freePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

function readDevPassword() {
  const varsPath = join(root, ".dev.vars");
  if (!existsSync(varsPath)) throw new Error("Missing .dev.vars in project root");
  for (const line of readFileSync(varsPath, "utf8").split(/\r?\n/)) {
    const match = /^APP_PASSWORD=(.+)$/.exec(line.trim());
    if (match) return match[1].trim();
  }
  throw new Error("APP_PASSWORD not found in .dev.vars");
}

async function waitReady(url, proc) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`wrangler dev exited early (${proc.exitCode})`);
    try {
      const res = await fetch(`${url}/api/auth/me`);
      if (res.status === 200 || res.status === 401) return;
    } catch {
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function runPython(script, env) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn("python", ["-"], {
      cwd: root,
      stdio: ["pipe", "inherit", "inherit"],
      env: { ...process.env, ...env },
    });
    child.on("error", rejectRun);
    child.on("close", (code) => {
      if (code === 0) resolveRun();
      else rejectRun(new Error(`Python driver exited with code ${code}`));
    });
    child.stdin.end(script);
  });
}

function stopTree(proc) {
  if (!proc.pid || proc.exitCode !== null) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/F", "/T", "/PID", String(proc.pid)], { stdio: "ignore" });
    } catch {
    }
  } else {
    proc.kill("SIGTERM");
  }
}

function createTestCert(dir) {
  const keyPath = join(dir, "key.pem");
  const certPath = join(dir, "cert.pem");
  const candidates = ["openssl", "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"];
  for (const bin of candidates) {
    try {
      execFileSync(
        bin,
        ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath, "-days", "1", "-subj", "/CN=127.0.0.1"],
        { stdio: "ignore" },
      );
      return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
    } catch {
    }
  }
  throw new Error("openssl not found for HTTPS WebKit test proxy");
}

function startSwProxy(targetPort, httpPort, httpsPort, tls) {
  let swVersion = 1;

  function makeHandler(isHttps) {
    return (req, res) => {
      const reqUrl = new URL(req.url || "/", `${isHttps ? "https" : "http"}://127.0.0.1:${isHttps ? httpsPort : httpPort}`);
      if (reqUrl.pathname === "/__test_reset_sw" && req.method === "POST") {
        swVersion = 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ swVersion }));
        return;
      }
      if (reqUrl.pathname === "/__test_bump_sw" && req.method === "POST") {
        swVersion += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ swVersion }));
        return;
      }

      const reqHeaders = { ...req.headers };
      if (isHttps) {
        reqHeaders.host = `127.0.0.1:${targetPort}`;
        if (reqHeaders.origin) reqHeaders.origin = `http://127.0.0.1:${targetPort}`;
      }
      if (reqUrl.pathname === "/sw.js" && swVersion > 1) {
        delete reqHeaders["if-none-match"];
        delete reqHeaders["if-modified-since"];
        reqHeaders["accept-encoding"] = "identity";
      }
      const upReq = http.request(
        {
          host: "127.0.0.1",
          port: targetPort,
          method: req.method,
          path: req.url,
          headers: reqHeaders,
        },
        (upRes) => {
          if (reqUrl.pathname === "/sw.js" && swVersion > 1) {
            const chunks = [];
            upRes.on("data", (c) => chunks.push(c));
            upRes.on("end", () => {
              const body = Buffer.concat([...chunks, Buffer.from(`\n/* ui-test-sw-v${swVersion} */\n`)]);
              const headers = {
                ...upRes.headers,
                "cache-control": "no-cache",
                etag: `"ui-test-sw-v${swVersion}"`,
                "content-length": String(body.length),
              };
              delete headers["transfer-encoding"];
              res.writeHead(upRes.statusCode || 200, headers);
              res.end(body);
            });
            return;
          }
          res.writeHead(upRes.statusCode || 500, upRes.headers);
          upRes.pipe(res);
        },
      );
      upReq.on("error", (err) => {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err));
      });
      req.pipe(upReq);
    };
  }

  function attachUpgrade(server, isHttps) {
    server.on("upgrade", (req, socket, head) => {
      const upstream = connect(targetPort, "127.0.0.1", () => {
        let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          const k = req.rawHeaders[i];
          let v = req.rawHeaders[i + 1];
          if (isHttps && k.toLowerCase() === "origin") v = `http://127.0.0.1:${targetPort}`;
          if (isHttps && k.toLowerCase() === "host") v = `127.0.0.1:${targetPort}`;
          raw += `${k}: ${v}\r\n`;
        }
        raw += "\r\n";
        upstream.write(raw);
        if (head.length) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("error", () => upstream.destroy());
    });
  }

  const httpServer = http.createServer(makeHandler(false));
  const httpsServer = https.createServer(tls, makeHandler(true));
  attachUpgrade(httpServer, false);
  attachUpgrade(httpsServer, true);

  return Promise.all([
    new Promise((resolveHttp) => httpServer.listen(httpPort, "127.0.0.1", resolveHttp)),
    new Promise((resolveHttps) => httpsServer.listen(httpsPort, "127.0.0.1", resolveHttps)),
  ]).then(() => ({
    close() {
      httpServer.close();
      httpsServer.close();
    },
  }));
}

const pyDriver = String.raw`
import json
import os
import re
from time import time
from playwright.sync_api import sync_playwright

cfg = json.loads(os.environ["NOTATKI_UI_TEST"])
urls = cfg["urls"]
password = cfg["password"]

def tx_y(transform_value):
    m = re.match(r"matrix\([^,]+,\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([^)]+)\)", transform_value or "")
    return float(m.group(1)) if m else 0.0

def open_settings(page):
    page.wait_for_selector('.list-pane', timeout=10000)
    settings = page.get_by_role("button", name="Ustawienia", exact=True)
    if not settings.count():
        page.click('.list-view .nav-back')
    settings.click(timeout=10000)

NAV_STATE = """() => {
    const nav = history.state && history.state.nav;
    const stack = document.querySelector('.stack');
    return {
        nav: nav ? nav.screen + (nav.note ? '+note' : '') : null,
        screen: document.querySelector('.folder-pane') ? 'folders' : 'list',
        note: Boolean(document.querySelector('.note-view')),
        sx: stack ? Math.round(stack.scrollLeft) : 0,
        max: stack ? stack.scrollWidth - stack.clientWidth : 0,
        len: history.length,
        vt: document.documentElement.hasAttribute('data-vt'),
    };
}"""

def expect_nav(page, browser_name, label, screen, note):
    want = screen + ('+note' if note else '')
    state = None
    for _ in range(40):
        page.wait_for_timeout(100)
        state = page.evaluate(NAV_STATE)
        settled = state["sx"] >= state["max"] - 1 if note else state["sx"] == 0
        shown = state["screen"] + ('+note' if state["note"] and state["sx"] > 0 else '')
        if state["nav"] == want and shown == want and settled and not state["vt"]:
            page.wait_for_timeout(100)
            return state
    raise AssertionError(f"{browser_name} nav '{label}': expected {want}, got {state}")

def check_history_nav(page, browser_name):
    js_back = "() => history.back()"
    js_forward = "() => history.forward()"
    expect_nav(page, browser_name, "start", "folders", False)
    page.click('.list-footer button[aria-label="Nowa strona"]')
    expect_nav(page, browser_name, "compose", "list", True)
    page.click('.note-content .ProseMirror')
    page.keyboard.type("Historia")
    page.wait_for_timeout(500)
    page.click('.note-pane .nav-back')
    expect_nav(page, browser_name, "note back button", "list", False)
    page.click('.list-view .nav-back')
    expect_nav(page, browser_name, "list back button", "folders", False)
    page.evaluate(js_forward)
    expect_nav(page, browser_name, "forward to list", "list", False)
    page.evaluate(js_forward)
    expect_nav(page, browser_name, "forward to note", "list", True)
    page.evaluate(js_back)
    expect_nav(page, browser_name, "system back from note", "list", False)
    page.evaluate(js_forward)
    expect_nav(page, browser_name, "forward before scroll close", "list", True)
    page.mouse.move(200, 400)
    page.mouse.wheel(-400, 0)
    expect_nav(page, browser_name, "scroll close", "list", False)
    page.evaluate(js_back)
    expect_nav(page, browser_name, "system back to folders", "folders", False)
    lengths = []
    for cycle in range(3):
        page.click('.treemap-tile >> nth=0')
        expect_nav(page, browser_name, f"cycle {cycle} open folder", "list", False)
        page.click('button.row >> nth=0')
        expect_nav(page, browser_name, f"cycle {cycle} open note", "list", True)
        page.evaluate(js_forward)
        expect_nav(page, browser_name, f"cycle {cycle} forward at top", "list", True)
        page.click('.note-pane .nav-back')
        expect_nav(page, browser_name, f"cycle {cycle} note back", "list", False)
        page.evaluate(js_back)
        state = expect_nav(page, browser_name, f"cycle {cycle} system back", "folders", False)
        page.evaluate(js_forward)
        expect_nav(page, browser_name, f"cycle {cycle} forward again", "list", False)
        page.click('.list-view .nav-back')
        state = expect_nav(page, browser_name, f"cycle {cycle} list back", "folders", False)
        lengths.append(state["len"])
    assert len(set(lengths)) == 1, f"{browser_name}: history grows per cycle {lengths}"

def check_mobile_pages(page, browser_name):
    page.set_viewport_size({"width": 320, "height": 720})
    for kind in ("Feed", "Panele"):
        page.click('.list-footer button[aria-label="Nowa strona"]', timeout=5000)
        expect_nav(page, browser_name, "new page", "list", True)
        page.click(f'.page-starter button:has-text("{kind}")', timeout=5000)
        bar = page.locator('.page-toolbar')
        bar.wait_for(timeout=5000)
        assert bar.evaluate("el => el.scrollWidth <= el.clientWidth")
        page.click('.page-toolbar [aria-label="Szukaj"]')
        assert bar.evaluate("el => el.scrollWidth <= el.clientWidth")
        page.click('.page-search-clear')
        if kind == "Panele":
            assert page.locator('.panel-column').count() == 0
            page.click('.page-empty-state button', timeout=5000)
            page.fill('.card-name', 'Dokumentacja')
            page.fill('.card-address', 'example.org')
            page.click('.card-editor button[type="submit"]')
            page.wait_for_selector('.card-editor[open]', state="hidden", timeout=5000)
            page.wait_for_selector('.panel-card-title:has-text("Dokumentacja")', timeout=5000)
            page.click('.panel-card button[aria-haspopup="menu"]', timeout=5000)
            page.click('.context-menu:popover-open button:has-text("Edytuj")', timeout=5000)
            editor = page.locator('.card-editor[open] .modal-body')
            assert editor.evaluate("el => el.scrollWidth <= el.clientWidth")
            assert editor.locator('.card-name').input_value() == "Dokumentacja"
            editor.locator('button[type="submit"]').click()
            editor.wait_for(state="hidden", timeout=5000)
        page.click('.note-view .nav-back', timeout=5000)
        expect_nav(page, browser_name, "leave page", "list", False)
    page.click('.order-button')
    page.click('.order-menu button:has-text("Ręcznie")')
    rows = page.locator('.row-item:has(.page-steps)')
    rows.nth(1).wait_for(timeout=5000)
    before = rows.locator('.row-title').all_text_contents()
    assert len(before) > 1
    rows.first.locator('.page-steps button:last-child').click()
    page.wait_for_function("title => document.querySelector('.row-item:has(.page-steps) .row-title')?.textContent === title", arg=before[1], timeout=5000)
    # Hold the tile itself and move it twice, without using the arrow controls.
    for expected in [before[0], before[1]]:
        first, second = [rows.nth(i).locator('.row').bounding_box() for i in range(2)]
        page.mouse.move(first["x"] + first["width"] / 2, first["y"] + first["height"] / 2)
        page.mouse.down()
        page.wait_for_selector('.row-item[data-lifted]', timeout=3000)
        page.mouse.move(second["x"] + second["width"] * .75, second["y"] + second["height"] * .75, steps=6)
        page.wait_for_selector('.row-item[data-insert="after"]', timeout=3000)
        page.mouse.up()
        page.wait_for_function("title => document.querySelector('.row-item:has(.page-steps) .row-title')?.textContent === title", arg=expected, timeout=5000)
    page.click('.list-view .nav-back')
    expect_nav(page, browser_name, "leave ordered list", "folders", False)
    page.click('.treemap-tile >> nth=0')
    page.wait_for_selector('.page-steps', timeout=5000)
    assert rows.locator('.row-title').all_text_contents()[:2] == before[:2][::-1]
    expect_nav(page, browser_name, "reopen folder", "list", False)
    page.click('.row:has(.tile-squares)', timeout=5000)
    expect_nav(page, browser_name, "reopen panel", "list", True)
    page.wait_for_selector('.panel-card-title:has-text("Dokumentacja")', timeout=5000)

    page.click('.note-view .nav-back', timeout=5000)
    expect_nav(page, browser_name, "leave panel", "list", False)
    page.click('.list-view .nav-back')
    expect_nav(page, browser_name, "return to folders", "folders", False)
    page.set_viewport_size({"width": 393, "height": 852})

def check_wide_features(page, browser_name):
    assert page.locator('.folder-pane button', has_text="Edytuj").locator('visible=true').count() == 0, f"{browser_name}: wide should hide Edytuj"
    footer = page.locator('.folder-view .folder-tools')
    assert footer.get_by_role("button", name=re.compile("^Kosz")).count() == 1
    assert footer.get_by_role("button", name="Ustawienia", exact=True).count() == 1
    open_settings(page)
    page.wait_for_selector('.modal-settings[data-open="true"]', timeout=5000)
    page.click('.modal-settings .modal-header button')
    page.wait_for_selector('.modal-settings[open]', state="hidden", timeout=5000)
    footer.get_by_role("button", name=re.compile("^Kosz")).click()
    page.wait_for_selector('.list-view h1:has-text("Kosz")', timeout=5000)

    page.click('.folder-pane button[aria-label="Nowy folder"]')
    page.wait_for_selector('.modal-prompt[data-open="true"]', timeout=5000)
    page.fill('.modal-prompt .prompt-input', "Zakupy")
    page.click('.modal-prompt button[type="submit"]')
    page.wait_for_selector('.treemap-tile:has-text("Zakupy")', timeout=5000)
    page.wait_for_timeout(280)

    page.locator('.treemap-tile:has-text("Zakupy")').click(button="right")
    page.wait_for_selector('.context-menu:popover-open', timeout=5000)
    page.locator('.context-menu:popover-open button', has_text="Zmień nazwę").click()
    page.wait_for_selector('.modal-prompt[data-open="true"]', timeout=5000)
    assert page.input_value('.modal-prompt .prompt-input') == "Zakupy"
    page.fill('.modal-prompt .prompt-input', "Dom")
    page.click('.modal-prompt button[type="submit"]')
    page.wait_for_selector('.treemap-tile:has-text("Dom")', timeout=5000)
    page.wait_for_timeout(280)

    page.locator('.all-folders-pill').click()
    page.click('.list-pane button[aria-label="Nowa strona"]')
    page.click('.page-starter button:has-text("Lista")')
    page.wait_for_selector('.page-type-trigger:has-text("Lista")', timeout=5000)
    page.wait_for_selector('.note-content .ProseMirror', timeout=5000)
    page.focus('.note-content .ProseMirror')
    page.keyboard.type("Lista zakupów")
    page.wait_for_selector('.note-content .list-ghost', state="visible", timeout=5000)
    assert page.locator('.note-content ul[data-type="taskList"]').count() == 0
    progress = page.get_by_role("progressbar", name="Postęp listy")
    assert progress.count() == 0
    page.click('.note-content .list-ghost')
    page.keyboard.type("chleb")
    page.wait_for_selector('.note-content .list-ghost', state="detached", timeout=5000)
    page.keyboard.press("Enter")
    page.keyboard.type("mleko")
    page.wait_for_timeout(550)
    assert page.locator('.row[aria-current="true"] .tile-progress > span').evaluate("e => e.style.width") == "0%"
    assert progress.get_attribute("aria-valuetext") == "0 z 2"
    assert page.locator('.note-editor > :is(h1,p):first-child + .list-progress + ul[data-type="taskList"]').count() == 1

    page.locator('.note-content ul[data-type="taskList"] > li > label').first.click()
    page.wait_for_selector('.list-progress progress[aria-valuetext="1 z 2"]', timeout=5000)
    page.wait_for_timeout(1200)
    items = page.evaluate("""() => Array.from(document.querySelectorAll('.note-content ul[data-type="taskList"] > li')).map(li => ({
        text: li.querySelector(':scope > div')?.textContent.trim(),
        checked: Boolean(li.querySelector('input[type="checkbox"]')?.checked),
    }))""")
    assert items == [{"text": "mleko", "checked": False}, {"text": "chleb", "checked": True}], f"{browser_name}: unexpected list order {items}"
    assert page.locator('.row[aria-current="true"] .tile-progress > span').evaluate("e => e.style.width") == "50%"

    def folder_tiles():
        return page.locator('.folder-view .treemap-tile').evaluate_all("""tiles => tiles.map(tile => ({
            count: Number(tile.querySelector('.treemap-count').textContent),
            height: tile.getBoundingClientRect().height,
            top: tile.getBoundingClientRect().top,
            font: getComputedStyle(tile.querySelector('.treemap-name')).fontSize,
            nameLeft: tile.querySelector('.treemap-name').getBoundingClientRect().left,
        }))""")
    tiles = folder_tiles()
    folded_width = page.locator('.app[data-folded] .folder-view').bounding_box()['width']
    assert len(tiles) >= 2 and tiles[0]['count'] > 0 and tiles[-1]['count'] == 0, tiles
    assert tiles[-1]['height'] < tiles[0]['height'], tiles
    if len(tiles) == 2:
        assert tiles[0]['height'] >= 160, tiles
        assert abs(tiles[0]['nameLeft'] - tiles[1]['nameLeft']) < 1, tiles
    for label in ('Inspiracje', 'Kosz', 'Ustawienia'):
        shortcut = page.locator('.app[data-folded] .folder-view').get_by_role('button', name=re.compile('^' + label))
        assert shortcut.is_visible() and shortcut.locator('svg').is_visible()
        assert shortcut.get_attribute('title').startswith(label) and label not in shortcut.inner_text()
    assert page.locator('.folder-view .folder-tools').is_visible()
    assert page.locator('.app[data-folded] .folder-tools button[aria-label="Nowy folder"]').count() == 0, f"{browser_name}: Nowy folder should not be in folded footer"
    treemap_box = page.locator('.app[data-folded] .folder-treemap').bounding_box()
    add_folder_box = page.locator('.app[data-folded] .treemap-add-folder').bounding_box()
    assert treemap_box and add_folder_box, f"{browser_name}: missing folded treemap or add-folder button"
    assert add_folder_box['y'] >= treemap_box['y'] + treemap_box['height'] - 2, f"{browser_name}: + button not below treemap"
    assert add_folder_box['y'] < page.locator('.app[data-folded] .folder-tools').bounding_box()['y'], f"{browser_name}: + button not above footer"
    footer_items = page.locator('.app[data-folded] .folder-tools .folder-item').evaluate_all("els => els.map(e => e.getBoundingClientRect())")
    assert len(footer_items) == 2 and abs(footer_items[0]['y'] - footer_items[1]['y']) < 12, f"{browser_name}: folded footer not on one row {footer_items}"
    for selector in ('.folder-view', '.list-view'):
        title = page.locator(selector + ' .large-title').first
        assert title.evaluate("el => el.scrollWidth <= el.clientWidth")
    assert abs(page.locator('.folder-view .large-title').bounding_box()['y'] - page.locator('.list-view .large-title').bounding_box()['y']) < 1
    page.click('.folder-reveal')
    page.wait_for_function("() => !document.querySelector('.stack').getAnimations().length")
    expanded_width = page.locator('.folder-view').bounding_box()['width']
    assert 0.8 * expanded_width <= folded_width < expanded_width, (folded_width, expanded_width)
    expanded_tiles = folder_tiles()
    assert len(tiles) == len(expanded_tiles)
    for small, large in zip(tiles, expanded_tiles):
        assert small['count'] == large['count'] and small['font'] == large['font'], (small, large)
        assert abs(small['height'] - large['height']) < 1 and abs(small['top'] - large['top']) < 1, (small, large)
    page.click('.note-toolbar .more-button')
    switch = page.get_by_role("menuitemcheckbox", name="Automatycznie na dół")
    privacy_switch = page.get_by_role("menuitemcheckbox", name="Prywatne")
    assert switch.is_checked()
    assert page.locator('#note-menu .menu-tiles button').all_inner_texts() == ["Przypnij", "Kopiuj", "Przenieś"]
    assert not page.locator('#note-menu :text("Uporządkuj teraz")').count()
    switch.click()
    assert page.locator('#note-menu:popover-open').is_visible(), f"{browser_name}: #note-menu closed after toggling Automatycznie na dół"
    assert not switch.is_checked()
    privacy_switch.click()
    assert page.locator('#note-menu:popover-open').is_visible(), f"{browser_name}: #note-menu closed after toggling Prywatne"
    row = page.locator('.row[aria-current="true"]')
    row.locator('[aria-label="Prywatne"]').wait_for()
    assert privacy_switch.is_checked()
    page.keyboard.press('Escape')
    page.wait_for_selector('#note-menu:popover-open', state="detached", timeout=3000)
    row.click(button="right")
    page.wait_for_selector('.context-menu:popover-open .menu-switch')
    assert page.locator('.context-menu:popover-open .menu-tiles button').count() == 2
    page.click('.context-menu:popover-open [role="menuitemcheckbox"][aria-checked="true"]')
    row.locator('[aria-label="Prywatne"]').wait_for(state="detached")
    assert page.locator('.context-menu:popover-open [role="menuitemcheckbox"][aria-checked="false"]').is_visible(), f"{browser_name}: context menu closed on toggle"
    page.click('.context-menu:popover-open [role="menuitemcheckbox"][aria-checked="false"]')
    page.wait_for_selector('.row[aria-current="true"] [aria-label="Prywatne"]', timeout=5000)
    assert page.locator('.context-menu:popover-open [role="menuitemcheckbox"][aria-checked="true"]').is_visible(), f"{browser_name}: context menu closed on 2nd toggle"
    page.keyboard.press('Escape')
    page.wait_for_selector('.context-menu:popover-open', state="detached", timeout=3000)
    tasks = page.locator('.note-content ul[data-type="taskList"] > li')
    tasks.last.locator('label').click()
    tasks.first.locator('label').click()
    page.wait_for_timeout(800)
    assert tasks.first.locator('input').is_checked()
    assert tasks.first.locator(':scope > div').inner_text().strip() == "mleko"
    page.click('.note-toolbar .more-button')
    page.click('#note-menu [role="menuitemcheckbox"][aria-checked="true"]', timeout=5000)
    page.wait_for_selector('.row[aria-current="true"] [aria-label="Prywatne"]', state="detached", timeout=5000)
    assert page.locator('#note-menu:popover-open').is_visible(), f"{browser_name}: #note-menu closed on Prywatne off"
    assert not switch.is_checked()
    page.get_by_role("menuitem", name="Przenieś teraz na dół").click()
    assert not tasks.first.locator('input').is_checked()
    assert tasks.last.locator('input').is_checked()
    tasks.last.locator('label').click()
    tasks.first.locator('label').click()
    page.click('.note-toolbar .more-button')
    assert not switch.is_checked()
    switch.click()
    assert page.locator('#note-menu:popover-open').is_visible()
    assert switch.is_checked()
    assert not tasks.first.locator('input').is_checked()
    assert tasks.last.locator('input').is_checked()
    page.keyboard.press('Escape')

    # Notion-like page type switching on an existing page with content
    assert page.locator('.page-type-trigger').inner_text().strip() == "Lista"
    undo = page.get_by_role("button", name="Cofnij", exact=True)
    redo = page.get_by_role("button", name="Ponów", exact=True)
    def checklist():
        return tasks.evaluate_all("items => items.map(el => [el.querySelector('div').textContent, el.querySelector('input').checked])")
    original = checklist()
    page.click('.page-type-trigger')
    page.locator('#page-type-menu button', has_text="Feed").click()
    page.wait_for_selector('.note-pane[data-structured="feed"]', timeout=5000)
    assert page.locator('.feed-circle-check').count() == len(original)
    page.locator('.feed-circle-check').first.click()
    page.wait_for_function("() => [...document.querySelectorAll('.feed-circle-check')].every(e => e.ariaChecked === 'true')", timeout=5000)
    undo.click()
    page.wait_for_selector('.feed-circle-check[aria-checked="false"]', timeout=5000)
    page.click('.page-type-trigger')
    page.locator('#page-type-menu button', has_text="Lista").click()
    page.wait_for_selector('.page-type-trigger:has-text("Lista")', timeout=5000)
    assert checklist() == original
    page.keyboard.press("Control+z")
    page.wait_for_selector('.note-pane[data-structured="feed"]', timeout=5000)
    redo.click()
    page.wait_for_selector('.page-type-trigger:has-text("Lista")', timeout=5000)
    assert checklist() == original
    page.locator('.note-content .ProseMirror').focus()
    page.keyboard.press('Control+Home')
    page.keyboard.insert_text("ABC ")
    page.wait_for_timeout(650)
    page.keyboard.press("Control+z")
    page.locator('.note-content .ProseMirror').get_by_text('ABC ', exact=False).first.wait_for(state='detached', timeout=5000)
    page.keyboard.press("Control+Shift+z")
    page.wait_for_selector('.note-content .ProseMirror:has-text("ABC")', timeout=5000)
    undo.click()
    page.wait_for_selector('.note-content .ProseMirror:has-text("ABC")', state="detached", timeout=5000)
    assert checklist() == original
    page.click('.page-type-trigger')
    page.wait_for_selector('#page-type-menu:popover-open', timeout=5000)
    page.locator('#page-type-menu button', has_text="Tabela").click()
    page.wait_for_selector('.note-content table', timeout=5000)
    page.wait_for_selector('.page-type-trigger:has-text("Tabela")', timeout=5000)
    assert "mleko" in page.locator('.note-content').inner_text()
    page.click('.page-type-trigger')
    page.wait_for_selector('#page-type-menu:popover-open', timeout=5000)
    page.locator('#page-type-menu button', has_text="Panele").click()
    page.wait_for_selector('.note-pane[data-structured="panels"]', timeout=5000)
    page.wait_for_selector('.page-type-trigger:has-text("Panele")', timeout=5000)
    assert "mleko" in page.locator('.note-pane').inner_text()
    page.click('.note-toolbar .more-button')
    page.wait_for_selector('#note-menu .menu-type-grid', timeout=5000)
    page.locator('#note-menu .menu-type-grid button', has_text="Feed").click()
    page.wait_for_selector('.note-pane[data-structured="feed"]', timeout=5000)
    page.wait_for_selector('.page-type-trigger:has-text("Feed")', timeout=5000)
    assert "mleko" in page.locator('.note-pane').inner_text()
    page.click('.page-type-trigger')
    page.wait_for_selector('#page-type-menu:popover-open', timeout=5000)
    page.locator('#page-type-menu button', has_text="Galeria").click()
    page.wait_for_selector('.note-pane[data-structured="gallery"]', timeout=5000)
    page.wait_for_selector('.page-type-trigger:has-text("Galeria")', timeout=5000)
    assert "mleko" in page.locator('.note-pane').inner_text()
    page.click('.note-toolbar .more-button')
    page.locator('#note-menu .menu-type-grid button', has_text="Notatka").click()
    page.wait_for_selector('.note-content', timeout=5000)
    page.wait_for_selector('.page-type-trigger:has-text("Notatka")', timeout=5000)
    assert "mleko" in page.locator('.note-content').inner_text()

    # A tag typed into the body must keep protecting the page outside the JSON fence.
    page.locator('.note-content .ProseMirror').focus()
    page.keyboard.press('Control+End')
    page.keyboard.insert_text(" #prywatne zakupy")
    page.click('.page-type-trigger')
    page.locator('#page-type-menu button', has_text="Feed").click()
    page.wait_for_selector('.note-pane[data-structured="feed"]', timeout=5000)
    row.locator('[aria-label="Prywatne"]').wait_for(timeout=5000)
    assert "mleko" in page.locator('.note-pane').inner_text()
    undo.click()
    page.wait_for_selector('.note-content .ProseMirror:has-text("#prywatne zakupy")', timeout=5000)
    redo.click()
    page.wait_for_selector('.note-pane[data-structured="feed"]', timeout=5000)
    row.locator('[aria-label="Prywatne"]').wait_for(timeout=5000)

    # Verify list-pane scrollbar stability (no horizontal squeeze/jump when overflow toggles)
    search_input = page.locator('.list-header .search input')
    width_before = page.locator('.list-header .search').bounding_box()['width']
    search_input.fill("zzz_no_match_999")
    page.wait_for_timeout(150)
    width_filtered = page.locator('.list-header .search').bounding_box()['width']
    search_input.fill("")
    page.wait_for_timeout(150)
    width_after = page.locator('.list-header .search').bounding_box()['width']
    assert abs(width_before - width_filtered) <= 1 and abs(width_before - width_after) <= 1, f"{browser_name}: list-pane width shifted on scroll toggle ({width_before}, {width_filtered}, {width_after})"

    page.get_by_role("button", name=re.compile("^Inspiracje, tablica:")).click()
    page.wait_for_selector('.board-pane .board-add', timeout=5000)
    board_search = page.evaluate("""() => {
        const box = document.querySelector('.board-actions .search');
        const input = box?.querySelector('input');
        return { box: box?.getBoundingClientRect().width || 0, input: input?.getBoundingClientRect().width || 0 };
    }""")
    assert board_search["box"] >= 200 and board_search["input"] >= 150, f"{browser_name}: board search collapsed {board_search}"
    page.click('.board-pane .board-add')
    page.wait_for_selector('.modal-add[data-open="true"]', timeout=5000)
    page.fill('.modal-add .add-link input', "example.com/styl")
    page.press('.modal-add .add-link input', "Enter")
    page.wait_for_selector('.modal-add .add-form', timeout=5000)
    assert page.input_value('.modal-add input[aria-label="Link"]') == "example.com/styl"
    page.fill('.modal-add textarea[aria-label="Co się podoba?"]', "Czysta forma")
    assert not page.is_checked('.modal-add input[type="checkbox"]')
    page.click('.modal-add button[type="submit"]')
    page.wait_for_selector('.board-grid .tile:has-text("example.com")', timeout=5000)
    page.wait_for_timeout(280)

    page.locator('.board-grid .tile:has-text("example.com")').click(button="right")
    page.wait_for_selector('.context-menu:popover-open', timeout=5000)
    page.locator('.context-menu:popover-open button', has_text="Przypnij").click()
    page.wait_for_selector('.board-pinned .tile:has-text("example.com") .tile-pin', timeout=5000)
    assert page.locator('.board-label').inner_text().strip() == "Przypięte"
    page.locator('.all-folders-pill').click()
    page.wait_for_function("() => !document.documentElement.hasAttribute('data-vt')")
    page.wait_for_timeout(100)

    page.set_viewport_size({"width": 393, "height": 852})
    page.wait_for_function("() => document.querySelector('.app')?.dataset.layout === 'narrow'")
    if page.locator('.list-view .nav-back:visible').count():
        page.click('.list-view .nav-back')
    page.wait_for_selector('.folder-pane button:has-text("Edytuj")', timeout=5000)
    assert page.locator('.treemap-tile[data-editable]').count() > 0, f"{browser_name}: expected editable user folder on narrow"
    page.click('.folder-pane button:has-text("Edytuj")')
    page.click('.treemap-tile[data-editable]')
    page.wait_for_selector('.modal-prompt[data-open="true"]', timeout=5000)
    page.keyboard.press('Escape')
    assert page.locator('.treemap-delete').count() > 0
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_function("() => document.querySelector('.app')?.dataset.layout === 'wide'")
    assert page.locator('.treemap-delete').count() == 0, f"{browser_name}: editing leaked into wide"
    check_desktop_new_features(page, browser_name)


def check_desktop_new_features(page, browser_name):
    prop_title = f"Płaszcz wełniany {browser_name}"
    idea_title = f"Lniana marynarka {browser_name}"
    page.wait_for_selector('.folder-view', timeout=5000)

    if page.locator('.folder-reveal').count():
        page.click('.folder-reveal')
    page.get_by_role("button", name=re.compile("^Inspiracje, tablica:")).click()
    page.wait_for_selector('.board-pane .board-add', timeout=5000)
    before_tiles = page.locator('.board-grid .tile').count()
    page.evaluate("""async () => {
        const blob = await new Promise((resolve) => {
            const c = document.createElement('canvas');
            c.width = 24;
            c.height = 24;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#0a84ff';
            ctx.fillRect(0, 0, 24, 24);
            c.toBlob(resolve, 'image/png');
        });
        const file = new File([blob], 'dropped-insp.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
        if (!ev.dataTransfer || !ev.dataTransfer.files || !ev.dataTransfer.files.length) {
            Object.defineProperty(ev, 'dataTransfer', { value: dt });
        }
        document.querySelector('.board-pane').dispatchEvent(ev);
    }""")
    page.wait_for_function("n => document.querySelectorAll('.board-grid .tile').length > n", arg=before_tiles, timeout=5000)
    page.wait_for_selector('.board-grid .tile img', timeout=5000)
    assert page.locator('.modal-add[open]').count() == 0, f"{browser_name}: drop on board should not open modal"

    page.locator('.all-folders-pill').click()
    page.wait_for_selector('.note-pane .empty-create', timeout=5000)
    page.evaluate("""async () => {
        const blob = await new Promise((resolve) => {
            const c = document.createElement('canvas');
            c.width = 20;
            c.height = 20;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#34c759';
            ctx.fillRect(0, 0, 20, 20);
            c.toBlob(resolve, 'image/png');
        });
        const file = new File([blob], 'pasted-note.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        if (!ev.clipboardData || !ev.clipboardData.files || !ev.clipboardData.files.length) {
            Object.defineProperty(ev, 'clipboardData', { value: dt });
        }
        document.dispatchEvent(ev);
    }""")
    page.wait_for_selector('.note-content .ProseMirror img:not(.ProseMirror-separator)', timeout=5000)

    token_info = page.evaluate("""async (args) => {
        const res = await fetch('/api/tokens', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'ui-agent', scope: 'read_write', folders: null, board: true, ideas: true, approval: 'all' }),
        });
        if (!res.ok) throw new Error('Token create failed: ' + res.status);
        const data = await res.json();
        const blob = await new Promise((resolve) => {
            const c = document.createElement('canvas');
            c.width = 32;
            c.height = 32;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#af52de';
            ctx.fillRect(0, 0, 32, 32);
            c.toBlob(resolve, 'image/png');
        });
        const upProp = await fetch('/api/v1/files', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + data.secret, 'Content-Type': 'image/png', 'X-File-Name': 'coat.png' },
            body: blob,
        });
        if (!upProp.ok) throw new Error('Prop upload failed: ' + upProp.status);
        const propFile = await upProp.json();
        const propRes = await fetch('/api/v1/notes', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + data.secret, 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'inspiration', body: args.propTitle + '\\n\\n' + propFile.markdown }),
        });
        if (propRes.status !== 202) throw new Error('Expected 202 proposal, got ' + propRes.status);

        const upIdea = await fetch('/api/v1/files', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + data.secret, 'Content-Type': 'image/png', 'X-File-Name': 'jacket.png' },
            body: blob,
        });
        if (!upIdea.ok) throw new Error('Idea upload failed: ' + upIdea.status);
        const ideaFile = await upIdea.json();
        const ideaRes = await fetch('/api/v1/ideas', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + data.secret, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                category: 'styl',
                title: args.ideaTitle,
                url: 'https://atelier.test/jacket',
                images: [ideaFile.file.url],
                body: 'Pasuje do spodni',
            }),
        });
        if (ideaRes.status !== 201) throw new Error('Expected 201 idea, got ' + ideaRes.status);
        return { id: data.token.id, secret: data.secret };
    }""", {"propTitle": prop_title, "ideaTitle": idea_title})

    page.click('.folder-reveal')
    page.wait_for_selector('.review-shortcut', timeout=5000)
    assert page.locator('.review-shortcut-count').inner_text().strip() == "1"
    assert not page.locator('.folder-pane .ideas-shortcut').count()

    page.locator('.review-shortcut').click()
    page.wait_for_selector('.proposals-pane .proposal-card', timeout=5000)
    page.wait_for_function("() => { const img = document.querySelector('.proposal-card .proposal-media img'); return Boolean(img && img.complete && img.naturalWidth > 0); }")
    page.click('.proposal-card .proposal-accept')
    page.wait_for_selector('.proposals-pane .list-empty:has-text("Brak propozycji")', timeout=5000)

    if page.locator('.folder-reveal').count():
        page.click('.folder-reveal')
    page.get_by_role("button", name=re.compile("^Inspiracje, tablica:")).click()
    page.wait_for_selector(f'.board-grid .tile:has-text("{prop_title}")', timeout=5000)
    assert page.locator(f'.board-grid .tile:has-text("{idea_title}")').count() == 0, f"{browser_name}: idea leaked into Inspiracje"

    page.wait_for_selector('.review-shortcut', state="detached", timeout=5000)
    open_settings(page)
    page.fill('.dash-search input', 'sugestie')
    page.click('button:has-text("Sugestie od agentów")')
    page.wait_for_selector(f'.ideas-pane .idea-card:has-text("{idea_title}")', timeout=5000)
    page.wait_for_function("() => { const img = document.querySelector('.idea-card img'); return Boolean(img && img.complete && img.naturalWidth > 0); }")
    page.click('.idea-card .idea-rate-btn[data-choice="like"]')
    page.wait_for_selector('.idea-card .idea-reason-input', timeout=5000)
    page.fill('.idea-card .idea-reason-input', "Świetny krój")
    page.press('.idea-card .idea-reason-input', "Enter")
    page.wait_for_selector('.idea-card .idea-reason-save:has-text("Zapisano")', timeout=5000)
    page.click('.idea-card .idea-promote-btn')
    page.wait_for_selector('.idea-card .idea-promote-btn[data-promoted="true"]', timeout=5000)
    page.click('.idea-card .idea-promote-btn[data-promoted="true"]')
    page.wait_for_selector(f'.board-grid .tile:has-text("{idea_title}")', timeout=5000)

    rated_lines = page.evaluate("""async (token) => {
        const res = await fetch('/api/v1/ideas?rating=rated&format=lines', {
            headers: { Authorization: 'Bearer ' + token.secret },
        });
        if (!res.ok) throw new Error('GET /api/v1/ideas failed: ' + res.status);
        const text = await res.text();
        await fetch('/api/tokens/' + token.id, { method: 'DELETE' });
        return text;
    }""", token_info)
    assert f"styl | like | {idea_title} | Świetny krój" in rated_lines, f"{browser_name}: unexpected rated lines {rated_lines}"
    page.click('.note-pane button[aria-label="Zamknij stronę"]')
    page.locator('.all-folders-pill').click()
    page.wait_for_function("() => !document.documentElement.hasAttribute('data-vt')")
    page.wait_for_timeout(100)

    check_legacy_tasks(page, browser_name)


def check_legacy_tasks(page, browser_name):
    # Older notes can have a separate task list node for each checkbox.
    title = f"Zadania z odstępami {browser_name}"
    body = title + "\n\n- [x] A\n\n- [ ] B\n\n- [x] C\n\n## Jutro\n\n- [ ] D"
    now = int(time() * 1000)
    change = {"id": f"legacy-tasks-{browser_name}", "kind": "note", "body": body, "baseRev": 0,
              "createdAt": now, "editedAt": now, "updatedAt": now, "deletedAt": None, "pinned": False}
    assert page.evaluate("""async change => (await fetch('/api/sync', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({lastRev: 0, changes: [change]})
    })).ok""", change)
    page.locator('.row-title', has_text=title).first.click(timeout=8000)
    tasks = page.locator('.note-content ul[data-type="taskList"] > li')
    tasks.nth(3).wait_for(timeout=5000)
    page.click('.note-toolbar .more-button')
    page.get_by_role("menuitem", name="Przenieś teraz na dół").click()
    labels = tasks.locator(':scope > div')
    assert labels.all_inner_texts() == ["B", "A", "C", "D"]
    tasks.first.locator('label').click()
    assert labels.all_inner_texts() == ["A", "C", "B", "D"]
    page.click('.note-pane button[aria-label="Zamknij stronę"]')

BOARD_DOCK_CARDS = 8


def seed_board_dock(request):
    login = request.post("/api/login", data={"password": password})
    assert login.ok, f"Board fixture login failed: HTTP {login.status}"
    now = int(time() * 1000)
    body = "Pierwszy wiersz.\n\nDrugi wiersz.\n\nTrzeci wiersz."
    changes = [
        {"id": f"board-dock-{i}", "kind": "inspiration", "body": f"Karta przewijania {i}\n\n{body}",
         "baseRev": 0, "createdAt": now - i, "editedAt": now - i, "updatedAt": now - i, "deletedAt": None, "pinned": False}
        for i in range(BOARD_DOCK_CARDS)
    ]
    sync = request.post("/api/sync", data={"lastRev": 0, "changes": changes})
    assert sync.ok, f"Could not seed board cards: HTTP {sync.status}"


def check_board_dock(page):
    if page.locator('.folder-reveal').count():
        page.click('.folder-reveal')
    page.get_by_role("button", name=re.compile("^Inspiracje, tablica:")).click()
    expect_nav(page, "webkit", "open board", "list", False)
    cards = page.locator('.board-grid .tile', has_text="Karta przewijania")
    cards.nth(BOARD_DOCK_CARDS - 1).wait_for()
    page.wait_for_function("""() => {
        if (document.querySelector('.board-grid .tile-placeholder')) return false;
        return Array.from(document.querySelectorAll('.board-grid .tile img')).every(img => img.complete && img.naturalWidth > 0);
    }""", timeout=10000)
    pane = page.locator('.board-pane')
    viewport = page.viewport_size
    height = pane.evaluate("""pane => {
        const cards = Array.from(pane.querySelectorAll('.board-grid .tile'));
        return Math.ceil(Math.max(...cards.map(card => card.getBoundingClientRect().bottom))) + 24;
    }""")
    page.set_viewport_size({**viewport, "height": height})
    page.wait_for_function("height => document.querySelector('.board-pane').clientHeight === height", arg=height)
    bounds = pane.evaluate("""async (pane) => {
        const footer = document.querySelector('.list-footer');
        await Promise.allSettled(footer.getAnimations().filter(animation => animation.timeline === document.timeline).map(animation => animation.finished));
        const cards = pane.querySelectorAll('.board-grid .tile');
        const lowest = () => Math.max(...[...cards].map(card => card.getBoundingClientRect().bottom));
        const before = lowest();
        pane.scrollTo({top: pane.scrollHeight, behavior: 'instant'});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {before, after: lowest(), dock: footer.getBoundingClientRect().top};
    }""")
    assert bounds["dock"] < bounds["before"] <= height, f"Expected a board that fits the viewport but not above the dock: {bounds}"
    assert bounds["after"] <= bounds["dock"], f"Board card covered by dock after scrolling: {bounds}"
    page.set_viewport_size(viewport)
    page.click('.list-view .nav-back')
    expect_nav(page, "webkit", "leave board", "folders", False)
    print("[test:ui] WebKit board dock OK", flush=True)


def run_engine(browser_name):
    print(f"[test:ui] running {browser_name}...", flush=True)
    url = urls[browser_name]
    with sync_playwright() as p:
        if browser_name == "webkit" and not cfg["wideFeaturesOnly"]:
            request = p.request.new_context(base_url=url, ignore_https_errors=True, extra_http_headers={"Origin": url})
            try:
                seed_board_dock(request)
            finally:
                request.dispose()
        launcher = getattr(p, browser_name)
        browser = launcher.launch()
        context = browser.new_context(viewport={"width": 393, "height": 852}, device_scale_factor=2, ignore_https_errors=True)
        page = context.new_page()
        page_errors = []
        console_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

        page.goto(url, wait_until="networkidle")
        page.wait_for_selector('input[type="password"], .list-pane', timeout=15000)
        if page.locator('input[type="password"]').count():
            page.fill('input[type="password"]', password)
            page.click('button[type="submit"]')
            page.wait_for_selector('.list-pane', timeout=15000)

        console_errors.clear()
        if cfg["wideFeaturesOnly"]:
            page.set_viewport_size({"width": 1280, "height": 800})
            page.wait_for_selector('.folder-view', timeout=5000)
            check_wide_features(page, browser_name)
            assert not page_errors and not console_errors, (page_errors, console_errors)
            context.close()
            browser.close()
            print(f"[test:ui] {browser_name} desktop features OK", flush=True)
            return
        if browser_name == "webkit":
            check_board_dock(page)
        if cfg["boardDockOnly"]:
            assert not page_errors and not console_errors, (page_errors, console_errors)
            context.close()
            browser.close()
            return

        footer_box = page.evaluate("""() => {
            const footer = document.querySelector('.list-footer');
            const btns = Array.from(footer.querySelectorAll('button:not([hidden])')).map(b => b.getBoundingClientRect().right);
            return { vw: window.innerWidth, footerRight: footer.getBoundingClientRect().right, maxBtnRight: Math.max(...btns) };
        }""")
        assert footer_box["maxBtnRight"] <= footer_box["footerRight"] + 0.5 and footer_box["maxBtnRight"] <= footer_box["vw"] - 15, f"{browser_name}: narrow footer overflow {footer_box}"
        check_history_nav(page, browser_name)
        check_mobile_pages(page, browser_name)
        open_settings(page)
        page.wait_for_selector('.modal-settings[open]', timeout=5000)
        page.wait_for_timeout(70)
        mid_open = page.evaluate("""() => {
            const d = document.querySelector('.modal-settings');
            return { open: d.open, transform: getComputedStyle(d.querySelector('.modal-body')).transform };
        }""")
        assert mid_open["open"] is True
        assert tx_y(mid_open["transform"]) > 1.0, f"{browser_name}: expected opening slide animation, got {mid_open}"

        page.wait_for_selector('.modal-settings[data-open="true"]', timeout=5000)
        page.wait_for_selector('.usage-bar', timeout=10000)
        page.wait_for_timeout(340)
        end_open = page.evaluate("""async () => {
            const d = document.querySelector('.modal-settings');
            const usageRes = await fetch('/api/usage');
            const usage = await usageRes.json();
            return {
                transform: getComputedStyle(d.querySelector('.modal-body')).transform,
                limitBytes: usage.limitBytes,
                usageText: document.querySelector('.usage-row')?.textContent || '',
                rect: d.getBoundingClientRect().toJSON(),
            };
        }""")
        assert abs(tx_y(end_open["transform"])) < 0.5, f"{browser_name}: expected settled sheet at y=0, got {end_open}"
        assert end_open["limitBytes"] == 9 * 1024 * 1024 * 1024, f"Unexpected limitBytes: {end_open}"
        assert "9 GB" in end_open["usageText"], f"Expected 9 GB in usage row, got {end_open}"
        assert abs(end_open["rect"]["width"] - 393) < 1.0

        page.click('.segmented button:nth-child(2)')
        page.wait_for_timeout(240)
        seg = page.evaluate("""() => {
            const s = document.querySelector('.segmented');
            return { index: s.getAttribute('data-index'), checked: s.querySelector('button:nth-child(2)').getAttribute('aria-checked') };
        }""")
        assert seg == {"index": "1", "checked": "true"}, f"{browser_name}: segmented mismatch {seg}"

        token_name = f"ui-test-{browser_name}"
        page.fill('.settings-input', token_name)
        page.click('.settings-submit[type="submit"]')
        page.wait_for_selector('.secret', timeout=5000)
        page.evaluate("""(name) => {
            const li = Array.from(document.querySelectorAll('.token-list li')).find(el => el.textContent.includes(name));
            li?.querySelector('button.danger')?.click();
        }""", token_name)
        page.wait_for_selector('.modal-confirm[data-open="true"]', timeout=5000)
        page.wait_for_timeout(240)
        page.click('.modal-confirm .danger')
        page.wait_for_timeout(380)

        nested_state = page.evaluate("""(name) => {
            const s = document.querySelector('.modal-settings');
            const c = document.querySelector('.modal-confirm');
            return {
                settingsOpen: Boolean(s && s.open && s.querySelector('.modal-body')),
                confirmClosed: Boolean(c && !c.open && !c.querySelector('.modal-body')),
                tokenPresent: Array.from(document.querySelectorAll('.token-list li')).some(el => el.textContent.includes(name)),
            };
        }""", token_name)
        assert nested_state == {"settingsOpen": True, "confirmClosed": True, "tokenPresent": False}, f"{browser_name}: nested confirm bug {nested_state}"

        page.click('.modal-settings .modal-header button')
        page.wait_for_timeout(80)
        mid_close = page.evaluate("""() => {
            const d = document.querySelector('.modal-settings');
            return {
                open: d.open,
                dataOpen: d.getAttribute('data-open'),
                hasBody: Boolean(d.querySelector('.modal-body')),
                transform: d.querySelector('.modal-body') ? getComputedStyle(d.querySelector('.modal-body')).transform : 'none',
            };
        }""")
        assert mid_close["open"] is True and mid_close["dataOpen"] is None and mid_close["hasBody"] is True, f"{browser_name}: mid-close invalid {mid_close}"
        assert tx_y(mid_close["transform"]) > 5.0, f"{browser_name}: expected closing slide animation, got {mid_close}"
        page.wait_for_timeout(340)
        end_close = page.evaluate("""() => {
            const d = document.querySelector('.modal-settings');
            return { open: d.open, hasBody: Boolean(d.querySelector('.modal-body')) };
        }""")
        assert end_close == {"open": False, "hasBody": False}, f"{browser_name}: modal did not finish closing {end_close}"

        page.set_viewport_size({"width": 1280, "height": 800})
        open_settings(page)
        page.wait_for_selector('.modal-settings[data-open="true"]', timeout=5000)
        page.wait_for_timeout(260)
        wide = page.evaluate("""() => {
            const d = document.querySelector('.modal-settings');
            return { width: d.getBoundingClientRect().width, radius: getComputedStyle(d).borderRadius };
        }""")
        assert abs(wide["width"] - 492) < 1.0 and wide["radius"] == "23px", f"{browser_name}: wide modal invalid {wide}"
        modal = page.locator('.modal-settings')
        modal.locator('.dash-search input').fill("zdjecia")
        slider = modal.get_by_label(re.compile("Inspiracje.*Automatycznie"))
        checked = slider.is_checked()
        slider.click()
        assert slider.is_checked() != checked
        slider.click()
        modal.locator('.dash-search input').fill("")
        modal.locator('button:has-text("Ogólne")').click()
        assert modal.get_by_label(re.compile("Listy.*Przenoś")).count() == 1
        modal.locator('[aria-label="Wstecz"]').click()
        modal.locator('button:has-text("Agenci AI")').click()
        modal.locator('button:has-text("Nowy token")').click()
        form = modal.locator('form')
        form.locator('input[placeholder="Nazwa agenta"]').fill("Test UI")
        write = form.get_by_label(re.compile("Tworzenie, edycja"))
        assert not write.is_checked()
        write.click()
        form.get_by_label("Pytaj przed zmianą notatki").click()
        form.get_by_label("Pytaj też o nowe notatki").click()
        form.locator('button[type="submit"]').click()
        modal.locator('.secret').wait_for(timeout=5000)
        modal.locator('button:has-text("Test UI")').click()
        assert form.get_by_label("Pytaj też o nowe notatki").is_checked()
        write.click()
        form.locator('button[type="submit"]').click()
        modal.locator('button:has-text("Test UI"):has-text("Tylko odczyt")').click(timeout=5000)
        assert not write.is_checked()
        form.locator('button:has-text("Unieważnij")').click()
        page.click('.modal-confirm[open] button:has-text("Unieważnij")')
        modal.locator('.dash-actions button:has-text("Nowy token")').wait_for(timeout=5000)
        assert modal.locator('button:has-text("Test UI")').count() == 0
        modal.locator('[aria-label="Wstecz"]').click()
        assert page.locator('.modal-settings .settings-action', has_text="Zapisuj gesty").count() == 0, f"{browser_name}: trace should start hidden"
        for _ in range(5):
            page.click('.modal-settings .modal-header h2')
        page.locator('.modal-settings .settings-action', has_text="Zapisuj gesty").wait_for(state="visible", timeout=5000)
        page.click('.modal-settings .modal-header button')
        page.wait_for_timeout(280)
        check_wide_features(page, browser_name)

        if browser_name == "chromium":
            page.set_viewport_size({"width": 393, "height": 852})
            page.evaluate("""async () => {
                const reg = await navigator.serviceWorker.ready;
                if (!reg.active) throw new Error('SW did not become active');
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_selector('.list-pane', timeout=10000)
            page.wait_for_timeout(6500)
            controlled = page.evaluate("""async () => {
                await navigator.serviceWorker.ready;
                await fetch('/__test_bump_sw', { method: 'POST' });
                return Boolean(navigator.serviceWorker.controller);
            }""")
            assert controlled, "Expected SW to control the page after reload"
            open_settings(page)
            page.wait_for_selector('.modal-settings[data-open="true"]', timeout=5000)
            update_btn = page.locator('.modal-settings .settings-card button.settings-action', has_text="Aktualizuj aplikację")
            try:
                update_btn.wait_for(state="visible", timeout=5000)
            except Exception:
                sw_diag = page.evaluate("""async () => {
                    const r = await navigator.serviceWorker.getRegistration();
                    const text = await (await fetch('/sw.js')).text();
                    return {
                        ctrl: Boolean(navigator.serviceWorker.controller),
                        active: r?.active?.state,
                        waiting: r?.waiting?.state,
                        installing: r?.installing?.state,
                        tail: text.slice(-40),
                        actions: Array.from(document.querySelectorAll('.settings-action')).map(e => e.textContent),
                    };
                }""")
                raise AssertionError(f"SW update button missing: {sw_diag}")
            with page.expect_navigation(timeout=10000):
                update_btn.click()
            open_settings(page)
            page.wait_for_selector('.modal-settings[data-open="true"]', timeout=5000)
            page.wait_for_timeout(250)
            assert page.locator('.modal-settings .settings-card button.settings-action', has_text="Aktualizuj aplikację").count() == 0, "Expected update banner to disappear after reload"
            page.click('.modal-settings .modal-header button')
            page.wait_for_timeout(320)

        assert not page_errors, f"{browser_name} page errors: {page_errors}"
        assert not console_errors, f"{browser_name} console errors: {console_errors}"
        context.close()
        browser.close()
        print(f"[test:ui] {browser_name} OK", flush=True)

for name in (("webkit",) if cfg["boardDockOnly"] else ("chromium", "webkit")):
    run_engine(name)
`;

const skipBuild = process.argv.includes("--no-build");
if (!skipBuild) {
  execFileSync(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "build"], {
    cwd: root,
    stdio: "inherit",
  });
}

const password = readDevPassword();
const wranglerPort = await freePort();
const proxyPort = await freePort();
const httpsPort = await freePort();
const inspectorPort = await freePort();
const stateDir = mkdtempSync(join(tmpdir(), "notatki-ui-"));
const wranglerUrl = `http://127.0.0.1:${wranglerPort}`;
const urls = {
  chromium: `http://127.0.0.1:${proxyPort}`,
  webkit: `https://127.0.0.1:${httpsPort}`,
};
const wranglerConfig = join(root, "dist", "notatki", "wrangler.json");
const server = spawn(
  process.execPath,
  [
    join(root, "node_modules", "wrangler", "bin", "wrangler.js"),
    "dev",
    "--config",
    wranglerConfig,
    "--persist-to",
    stateDir,
    "--port",
    String(wranglerPort),
    "--inspector-port",
    String(inspectorPort),
    "--show-interactive-dev-session",
    "false",
  ],
  {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let logs = "";
server.stdout?.on("data", (chunk) => {
  logs += String(chunk);
});
server.stderr?.on("data", (chunk) => {
  logs += String(chunk);
});

const tls = createTestCert(stateDir);
const proxy = await startSwProxy(wranglerPort, proxyPort, httpsPort, tls);

try {
  await waitReady(wranglerUrl, server);
  await runPython(pyDriver, {
    NOTATKI_UI_TEST: JSON.stringify({
      urls,
      password,
      boardDockOnly: process.argv.includes("--board-dock-only"),
      wideFeaturesOnly: process.argv.includes("--wide-features-only"),
    }),
  });
} catch (err) {
  console.error(logs);
  throw err;
} finally {
  proxy.close();
  stopTree(server);
  await new Promise((r) => setTimeout(r, 300));
  rmSync(stateDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
