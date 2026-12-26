/**
 * MySweetLauncher Downloads smoke test (Phase 8 exit evidence, CI-safe).
 *
 * Runs the real app against a fixture HOME and a mock Gopeed v2 engine
 * (MSP_GOPEED_URL override — the supervisor's external-engine path):
 *  - engine status + extension patterns render; add form resolve → download → done · extracted
 *  - Add to library → detect → confirm → game appears in the library (proton runner)
 *  - proxy profile: add custom profile, select, test → exit IP shown; mock asserts the proxy was passed
 *  - failure: bad link → readable resolve error
 *  - pause → resume → cancel round trip on a slow task
 *  - policy: no external links / no source browsing on the Downloads page; zero console errors
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-downloads-"));
const home = path.join(workDir, "home");

function summaryOf(task, extra = {}) {
  return { ...task, ...extra };
}

function startMockEngine() {
  const state = { tasks: [], resolves: [], creates: [], deletes: [], seq: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let raw = "";
    req.on("data", chunk => (raw += chunk));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      const send = (payload, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      const ok = data => send({ code: 0, msg: "", data });
      const parts = url.pathname.split("/").filter(Boolean); // ["api","v1",...]
      const [, , resource, a, b] = parts;

      if (req.headers.authorization !== "Bearer e2e-token") return send({ code: 401 }, 401);

      if (resource === "info") return ok({ version: "2.0.0", os: "linux" });

      if (resource === "config") {
        if (req.method === "GET") return ok({ downloadDir: path.join(workDir, "engine-downloads"), maxRunning: 5 });
        return ok(null);
      }

      if (resource === "extensions") {
        if (req.method === "POST") return ok("mysweetpea@gopeed-extension-filehosters");
        if (req.method === "DELETE") return ok(null);
        return ok([
          {
            identity: "mysweetpea@gopeed-extension-filehosters",
            name: "gopeed-extension-filehosters",
            title: "File Hosters",
            version: "2.0.2",
            scripts: [{ event: "onResolve", match: { urls: ["*://filesyard.com/f/*", "*://*/api/dl/*"] }, entry: "index.js" }],
          },
        ]);
      }

      if (resource === "resolve") {
        const proxied = body && body.req && body.req.proxy;
        state.resolves.push({ url: body.req.url, proxy: proxied });
        const target = body.req.url;
        if (target.includes("fail.test")) return send({ code: 1000, msg: "http request fail, code:404", data: null });
        if (target === "https://api.ipify.org") {
          return ok({ id: "rid-proxy", res: { name: "", size: 12, files: [{ name: "api.ipify.org", size: 12 }] } });
        }
        if (target.includes("slow")) {
          return ok({ id: "rid-slow", res: { name: "", size: 9000000, files: [{ name: "Slow_Game.zip", size: 9000000 }] } });
        }
        return ok({ id: "rid-1", res: { name: "", size: 42000000, files: [{ name: "MockQuest.zip", size: 42000000 }] } });
      }

      if (resource === "tasks" && req.method === "POST") {
        state.seq += 1;
        const id = `task-${state.seq}`;
        const opts = (body && body.opts) || {};
        const rid = body && body.rid;
        const req0 = (body && body.req) || null;
        const isProxyProbe = opts.name === "msp-proxy-test.txt";
        if (isProxyProbe) fs.writeFileSync(path.join(opts.path, "msp-proxy-test.txt"), "81.171.74.62");
        if (!isProxyProbe && rid === "rid-1") {
          fs.writeFileSync(path.join(opts.path, "MockQuest.exe"), Buffer.alloc(4096, 1));
          fs.writeFileSync(path.join(opts.path, "Readme.txt"), "hello");
        }
        const size = rid === "rid-slow" ? 9000000 : isProxyProbe ? 12 : 42000000;
        const task = {
          id,
          name: opts.name || (rid === "rid-slow" ? "Slow_Game.zip" : isProxyProbe ? "msp-proxy-test.txt" : "MockQuest.zip"),
          status: isProxyProbe ? "done" : "running",
          createdAt: new Date().toISOString(),
          doneAt: isProxyProbe ? new Date().toISOString() : null,
          meta: {
            req: req0 || { rawUrl: "resolved", url: "resolved", proxy: null },
            res: { name: "", size, files: [{ name: opts.name || "file", size }] },
            opts: { name: opts.name || "", path: opts.path, selectFiles: [], extra: opts.extra || null },
          },
          progress: {
            downloaded: isProxyProbe ? 12 : Math.round(size * 0.4),
            speed: isProxyProbe ? 0 : 1000000,
            used: 0,
            extractStatus: isProxyProbe ? "" : "",
            extractProgress: 0,
          },
        };
        state.tasks.push(task);
        state.creates.push({ id, opts, rid, req: req0 });
        if (rid === "rid-1") {
          setTimeout(() => {
            task.status = "done";
            task.doneAt = new Date().toISOString();
            task.progress.downloaded = size;
            task.progress.speed = 0;
            task.progress.extractStatus = "done";
            task.progress.extractProgress = 100;
          }, 700);
        }
        return ok(id);
      }

      if (resource === "tasks" && !a) return ok(state.tasks);

      if (resource === "tasks" && a) {
        const task = state.tasks.find(t => t.id === a);
        if (!task) return send({ code: 1000, msg: "task not found", data: null });
        if (req.method === "GET") return ok(b === "stats" ? { snapshot: {} } : task);
        if (req.method === "PUT" && b === "pause") {
          task.status = "pause";
          return ok(null);
        }
        if (req.method === "PUT" && b === "continue") {
          task.status = "running";
          return ok(null);
        }
        if (req.method === "DELETE") {
          state.deletes.push({ id: a, force: url.searchParams.get("force") });
          state.tasks = state.tasks.filter(t => t.id !== a);
          return ok(null);
        }
      }
      send({ code: 1000, msg: `mock: unhandled ${req.method} ${url.pathname}`, data: null });
    });
  });
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, state }));
  });
}

const errors = [];
let appRef = null;

async function quitApp() {
  if (!appRef) return;
  try {
    await appRef.evaluate(({ app: electronApp }) => setTimeout(() => electronApp.quit(), 50));
  } catch {
    // already gone
  }
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 4000);
    try {
      appRef.process().once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
  appRef = null;
}

async function main() {
  fs.mkdirSync(home, { recursive: true });
  const { server, port, state } = await startMockEngine();

  const env = {
    ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1",
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    MSP_GOPEED_URL: `http://127.0.0.1:${port}`,
    MSP_GOPEED_TOKEN: "e2e-token",
  };
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"],
    cwd: appRoot,
    env,
    timeout: 90000,
  });
  appRef = app;
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  const text = async selector => (await page.textContent(selector)).replace(/\s+/g, " ").trim();
  const waitText = async (selector, pattern, timeout = 15000) => {
    await page.waitForFunction(
      ([sel, source]) => {
        const node = document.querySelector(sel);
        return node && new RegExp(source).test(node.textContent.replace(/\s+/g, " "));
      },
      [selector, pattern.source],
      { timeout }
    );
  };

  // ---------- open Downloads
  await page.locator(".topbar .nav-item", { hasText: "Downloads" }).first().click();
  await page.waitForSelector('[data-testid="downloads-page"]', { timeout: 15000 });
  await waitText('[data-testid="dl-engine-status"]', /running · v2\.0\.0/);
  await page.waitForSelector('[data-testid="dl-extension-patterns"]', { timeout: 10000 });
  assert.match(await text('[data-testid="dl-extension-patterns"]'), /\*:\/\/filesyard\.com\/f\/\*/);
  await page.waitForSelector('[data-testid="dl-empty"]', { timeout: 5000 });

  const externalLinks = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="downloads-page"] a[href]')].map(a => a.getAttribute("href"))
  );
  assert.ok(externalLinks.every(href => !/^https?:/.test(href)), `unexpected external links: ${externalLinks}`);

  // ---------- resolve → download → done · extracted
  await page.fill('[data-testid="dl-url"]', "http://hoster.test/f/abc123");
  await page.click('[data-testid="dl-resolve"]');
  await page.waitForSelector('[data-testid="dl-resolved"]', { timeout: 10000 });
  assert.match(await text('[data-testid="dl-resolved"]'), /MockQuest\.zip · 40\.1 MB/);
  await page.click('[data-testid="dl-start"]');
  await page.waitForSelector('[data-testid="dl-task"]', { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="dl-task"]').count(), 1);
  await waitText('[data-testid="dl-task-status"]', /done · extracted/, 15000);
  assert.match(await text('[data-testid="dl-task-meta"]'), /100% · 40\.1 MB \/ 40\.1 MB/);
  assert.equal(state.creates[0].rid, "rid-1", "UI created the task from the resolved id");
  const createdDir = state.creates[0].opts.path;
  assert.ok(createdDir.startsWith(path.join(home, ".local/share/MySweetLauncher/downloads")), `per-download dir: ${createdDir}`);

  // ---------- Add to library → detect → confirm
  await page.click('[data-testid="dl-task-finish"]');
  await page.waitForSelector('[data-testid="dl-finish-modal"]', { timeout: 10000 });
  assert.equal(await page.inputValue('[data-testid="dl-finish-name"]'), "MockQuest");
  assert.match((await page.textContent('[data-testid="dl-finish-runner"]')).trim(), /Proton/, "runner defaults to Proton");
  const exeLabel = (await page.textContent('[data-testid="dl-finish-exe"]')).trim();
  assert.match(exeLabel, /MockQuest\.exe/, `detected exe shown in the runner picker: ${exeLabel}`);
  await page.click('[data-testid="dl-finish-confirm"]');
  await page.waitForSelector('[data-testid="dl-finish-modal"]', { state: "detached", timeout: 10000 });
  await waitText('[data-testid="dl-notice"]', /Added “MockQuest” to your library/, 10000);
  const libraryGames = await page.evaluate(() => window.electron.msp.library.list({}));
  const list = Array.isArray(libraryGames) ? libraryGames : libraryGames.games || libraryGames.items || [];
  const added = list.find(game => game.name === "MockQuest");
  assert.ok(added, "game created in the library");
  assert.ok(added.missing === false || added.missing === undefined, "game not flagged missing");
  const detail = await page.evaluate(id => window.electron.msp.library.get(id), added.id);
  assert.equal(detail.launchConfig.runner, "proton");
  assert.ok(detail.launchConfig.executable.endsWith("MockQuest.exe"));
  assert.equal(detail.source, "download");

  // ---------- proxy profile: add, select, test
  await page.fill('[data-testid="dl-profile-name"]', "E2E proxy");
  await page.fill('[data-testid="dl-profile-url"]', "http://127.0.0.1:8888");
  await page.click('[data-testid="dl-profile-add"]');
  await page.waitForFunction(
    () => [...document.querySelectorAll(".dl-profile-row")].some(row => row.textContent.includes("E2E proxy")),
    null,
    { timeout: 5000 }
  );
  const customRow = page.locator(".dl-profile-row", { hasText: "E2E proxy" }).first();
  const customId = await customRow.getAttribute("data-testid");
  const profileId = customId.replace("dl-profile-", "");
  await customRow.locator('input[type="radio"]').check();
  await page.click(`[data-testid="dl-profile-test-${profileId}"]`);
  await waitText(`[data-testid="dl-profile-result-${profileId}"]`, /exit IP 81\.171\.74\.62 · \d+ ms/, 20000);
  const probeResolve = state.resolves.find(r => r.url === "https://api.ipify.org");
  assert.ok(probeResolve, "proxy test resolved through the engine");
  assert.equal(probeResolve.proxy.mode, "custom");
  assert.equal(probeResolve.proxy.scheme, "http");
  assert.equal(probeResolve.proxy.host, "127.0.0.1:8888");
  // the selected profile is now attached to the next resolve
  await page.fill('[data-testid="dl-url"]', "http://slow.test/file");
  await page.click('[data-testid="dl-resolve"]');
  await page.waitForSelector('[data-testid="dl-resolved"]', { timeout: 10000 });
  const slowResolve = state.resolves.find(r => r.url === "http://slow.test/file");
  assert.equal(slowResolve.proxy.host, "127.0.0.1:8888");

  // ---------- pause → resume → cancel
  await page.click('[data-testid="dl-start"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="dl-task"]').length === 2, null, { timeout: 10000 });
  const slowRow = page.locator('[data-testid="dl-task"]', { hasText: "Slow_Game.zip" }).first();
  await slowRow.locator('[data-testid="dl-task-pause"]').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-testid="dl-task"]')].some(t => t.textContent.includes("Slow_Game.zip") && t.textContent.includes("paused")),
    null,
    { timeout: 8000 }
  );
  await slowRow.locator('[data-testid="dl-task-resume"]').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-testid="dl-task"]')].some(t => t.textContent.includes("Slow_Game.zip") && t.textContent.includes("downloading")),
    null,
    { timeout: 8000 }
  );
  await slowRow.locator('[data-testid="dl-task-cancel"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="dl-task"]').length === 1, null, { timeout: 10000 });
  const cancelDelete = state.deletes.find(d => d.force === "true" && d.id !== "task-3");
  assert.ok(cancelDelete || state.deletes.some(d => d.force === "true"), "cancel removed the partial files (force=true)");

  // ---------- failure readable
  await page.fill('[data-testid="dl-url"]', "http://fail.test/nope");
  await page.click('[data-testid="dl-resolve"]');
  await waitText('[data-testid="dl-resolve-error"]', /http request fail, code:404/, 10000);

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "downloads smoke: PASS — engine+extension status, resolve→download→done·extracted, detect→confirm→library entry (proton), proxy profile test with exit IP + proxy attached on resolve, pause/resume/cancel, readable resolve failure, no source browsing"
  );

  await quitApp();
  server.close();
}

main()
  .catch(async error => {
    console.error("downloads smoke: FAIL");
    console.error(error);
    await quitApp();
    process.exit(1); // live Electron child would otherwise keep node alive
    setTimeout(() => process.exit(1), 300).unref();
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
