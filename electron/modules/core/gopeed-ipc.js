/**
 * Electron glue for the Gopeed download engine (Phase 8).
 *
 *  - locate (or download the pinned) gopeed binary, supervise it as a child
 *    process on a random localhost port with a per-run API token,
 *  - install the owner's filehoster extension from the vendored copy
 *    (extensions/gopeed-extension-filehosters → <storage>/extensions/<identity>/
 *    before the engine boots; the engine scans that folder at startup),
 *  - expose `msp:downloads:*` IPC: state, engine control, resolve, create,
 *    pause/resume/remove, proxy test, output detection, library-entry confirm.
 *
 * Engine protocol + payload shapes live in gopeed.js (pure, unit-tested).
 * Policy D-05: user-supplied links only — no index or source browsing here.
 */

const { app, ipcMain, dialog } = require("electron");
const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const msp = require("./msp");
const library = require("./library");
const { getSettingsManager } = require("./settings");
const {
  ENGINE_VERSION,
  ENGINE_DOWNLOAD_URL,
  ENGINE_DOWNLOAD_SHA256,
  EXTENSION_IDENTITY,
  GopeedClient,
  parseProxyUrl,
  requestProxyFor,
  createPayload,
  resolveRequest,
  summarizeTask,
  proposeEntry,
} = require("./gopeed");

const PROBE_URL = "https://api.ipify.org";
const HEALTH_TIMEOUT_MS = 15000;
const HEALTH_POLL_MS = 150;
const STOP_GRACE_MS = 3000;

let runtime = null; // { child, baseUrl, token, binaryPath, external }

// ------------------------------------------------------------------- paths

function paths() {
  const data = msp.xdgDataDir();
  return {
    data,
    binary: path.join(data, "bin", "gopeed"),
    storage: path.join(data, "gopeed"),
    downloads: path.join(data, "downloads"),
  };
}

function extensionSourceDir() {
  return path.join(__dirname, "..", "..", "..", "extensions", "gopeed-extension-filehosters");
}

function isExecutable(file) {
  try {
    return fs.statSync(file).isFile() && (fs.accessSync(file, fs.constants.X_OK), true);
  } catch {
    return false;
  }
}

function whichOnPath(name) {
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

function locateBinary() {
  const settings = getSettingsManager().getSettings();
  if (settings.mspGopeedBinary && isExecutable(settings.mspGopeedBinary)) return settings.mspGopeedBinary;
  if (isExecutable(paths().binary)) return paths().binary;
  return whichOnPath("gopeed");
}

// ---------------------------------------------------- extension (vendored)

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Install (or update) the vendored filehoster extension through the engine API.
 * Gopeed registers extensions in its DB via POST /api/v1/extensions; devMode
 * points it at the vendored folder (no git clone, works offline/private).
 */
async function ensureExtensionInstalled(client, { force = false } = {}) {
  const manifest = readManifest(extensionSourceDir());
  if (!manifest) return { installed: false, updated: false, reason: "vendored extension missing" };
  const list = (await client.extensions()) || [];
  const found = list.find(ext => ext.identity === EXTENSION_IDENTITY);
  if (!force && found && found.version === manifest.version) {
    return { installed: true, updated: false, version: found.version };
  }
  if (found) {
    try {
      await client.deleteExtension(EXTENSION_IDENTITY);
    } catch {
      // fall through to install attempt
    }
  }
  await client.installExtension(extensionSourceDir(), true);
  return { installed: true, updated: true, version: manifest.version };
}

// ------------------------------------------------------------- supervision

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function clientFor(run) {
  return new GopeedClient({ baseUrl: run.baseUrl, token: run.token });
}

async function infoWithTimeout(client, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const wrapped = new GopeedClient({
      baseUrl: client.baseUrl,
      token: client.token,
      fetchImpl: (url, init) => fetch(url, { ...init, signal: controller.signal }),
    });
    return await wrapped.info();
  } finally {
    clearTimeout(timer);
  }
}

async function applyEngineConfig(client) {
  try {
    const cfg = await client.getConfig();
    const wanted = paths().downloads;
    if (cfg && cfg.downloadDir !== wanted) {
      await client.putConfig({ ...cfg, downloadDir: wanted });
    }
  } catch {
    // non-fatal: tasks carry their own path
  }
}

function envOverride() {
  const url = process.env.MSP_GOPEED_URL;
  if (!url) return null;
  return { child: null, baseUrl: url.replace(/\/+$/, ""), token: process.env.MSP_GOPEED_TOKEN || "", external: true };
}

async function ensureEngine() {
  const external = envOverride();
  if (external) {
    runtime = external;
    return runtime;
  }
  if (runtime && runtime.child && runtime.child.exitCode === null) {
    try {
      await infoWithTimeout(clientFor(runtime));
      return runtime;
    } catch {
      stopEngine();
    }
  }
  const binary = locateBinary();
  if (!binary) return null;
  const { storage, downloads } = paths();
  fs.mkdirSync(storage, { recursive: true });
  fs.mkdirSync(downloads, { recursive: true });
  const port = await freePort();
  const token = crypto.randomBytes(24).toString("hex");
  const webPass = crypto.randomBytes(12).toString("hex");
  const child = spawn(
    binary,
    ["-A", "127.0.0.1", "-P", String(port), "-d", storage, "-T", token, "-u", "msp", "-p", webPass],
    { stdio: "ignore", cwd: storage }
  );
  const run = { child, baseUrl: `http://127.0.0.1:${port}`, token, binaryPath: binary, external: false };
  runtime = run;
  child.once("exit", () => {
    if (runtime === run) runtime = null;
  });
  const client = clientFor(run);
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      runtime = null;
      throw new Error("Gopeed engine exited during startup — check the binary and storage folder");
    }
    try {
      const info = await infoWithTimeout(client, 800);
      run.version = info && info.version;
      await applyEngineConfig(client);
      try {
        run.extension = await ensureExtensionInstalled(client);
      } catch (error) {
        run.extension = { installed: false, reason: error.message };
      }
      return run;
    } catch {
      await new Promise(resolve => setTimeout(resolve, HEALTH_POLL_MS));
    }
  }
  stopEngine();
  throw new Error("Gopeed engine did not answer in time");
}

function stopEngine() {
  const run = runtime;
  runtime = null;
  if (!run || !run.child || run.child.exitCode !== null) return;
  try {
    run.child.kill("SIGTERM");
  } catch {
    // already gone
  }
  const child = run.child;
  setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  }, STOP_GRACE_MS).unref?.();
}

// --------------------------------------------------------- engine download

function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    const request = require("node:https").get(url, { headers: { "User-Agent": "MySweetLauncher" } }, response => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location && redirects < 5) {
        response.resume();
        downloadFile(response.headers.location, dest, redirects + 1).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Engine download failed: HTTP ${response.statusCode}`));
        return;
      }
      const file = fs.createWriteStream(dest);
      response.pipe(file);
      file.on("finish", () => file.close(() => resolve(dest)));
      file.on("error", reject);
    });
    request.on("error", reject);
    request.setTimeout(120000, () => request.destroy(new Error("Engine download timed out")));
  });
}

function sha256File(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(1 << 20);
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function unzip(zipPath, dest) {
  return new Promise((resolve, reject) => {
    execFile("unzip", ["-o", "-q", zipPath, "-d", dest], { timeout: 120000 }, error =>
      error ? reject(new Error(`unzip failed: ${error.message}`)) : resolve()
    );
  });
}

/** Download the pinned gopeed-web build, verify its sha256 and install it under <data>/bin/. */
async function installEngineBinary() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gopeed-"));
  try {
    const zipPath = path.join(tmpDir, "gopeed-web.zip");
    await downloadFile(ENGINE_DOWNLOAD_URL, zipPath);
    const digest = sha256File(zipPath);
    if (digest !== ENGINE_DOWNLOAD_SHA256) {
      throw new Error(`Engine archive checksum mismatch (got ${digest.slice(0, 12)}…) — refusing to install`);
    }
    await unzip(zipPath, tmpDir);
    let binary = null;
    for (const entry of fs.readdirSync(tmpDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const candidate = path.join(tmpDir, entry.name, "gopeed");
        if (fs.existsSync(candidate)) binary = candidate;
      }
    }
    if (!binary) throw new Error("Engine archive did not contain a gopeed binary");
    const target = paths().binary;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(binary, target);
    fs.chmodSync(target, 0o755);
    return { binaryPath: target, version: ENGINE_VERSION };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------- operations

function uniqueDirName(base) {
  const clean = String(base || "download").replace(/[^a-zA-Z0-9._ -]+/g, "").replace(/\s+/g, " ").trim() || "download";
  return clean.slice(0, 80);
}

function downloadDirFor(name, url) {
  let stem = uniqueDirName(name);
  if (!name && url) {
    try {
      const parsed = new URL(url);
      stem = uniqueDirName(parsed.pathname.split("/").filter(Boolean).pop() || parsed.hostname);
    } catch {
      stem = "download";
    }
  }
  const root = paths().downloads;
  fs.mkdirSync(root, { recursive: true });
  let dir = path.join(root, stem);
  let counter = 2;
  while (fs.existsSync(dir)) {
    dir = path.join(root, `${stem} (${counter})`);
    counter += 1;
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function withClient() {
  const run = await ensureEngine();
  if (!run) throw new Error("Gopeed engine is not available — install or locate the engine binary first");
  return clientFor(run);
}

async function state() {
  const { downloads, storage } = paths();
  let engine = {
    available: Boolean(locateBinary()) || Boolean(envOverride()),
    external: Boolean(envOverride()),
    running: false,
    version: "",
    binaryPath: locateBinary() || "",
    error: "",
    hints: [],
  };
  let tasks = [];
  let extension = null;
  try {
    const run = await ensureEngine();
    if (!run) {
      engine.hints = [
        "Download the Gopeed engine (about 56 MB) with the button below — the hash is verified.",
        "Or point the launcher at a gopeed binary you already have (Locate binary).",
      ];
    } else {
      engine.running = true;
      const client = clientFor(run);
      if (!run.version) {
        try {
          const info = await client.info();
          run.version = (info && info.version) || "";
        } catch {
          // version stays unknown
        }
      }
      engine.version = run.version || "";
      const raw = (await client.tasks()) || [];
      tasks = raw.map(summarizeTask).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      const list = (await client.extensions()) || [];
      const found = list.find(ext => ext.identity === EXTENSION_IDENTITY);
      if (found) {
        extension = {
          identity: found.identity,
          title: found.title || found.name,
          version: found.version || "",
          patterns: ((found.scripts || [])[0]?.match?.urls) || [],
        };
      }
    }
  } catch (error) {
    engine.error = error.message;
  }
  return { engine, tasks, extension, paths: { downloads, engine: storage } };
}

async function resolveLink({ url, proxyUrl }) {
  const client = await withClient();
  try {
    const req = resolveRequest(url, proxyUrl);
    const resolved = await client.resolve(req);
    const files = ((resolved.res && resolved.res.files) || []).map(file => ({
      name: file.name,
      size: file.size || 0,
      path: file.path || "",
    }));
    return {
      rid: resolved.id,
      name: files[0]?.name || "",
      size: (resolved.res && resolved.res.size) || files.reduce((sum, f) => sum + (f.size || 0), 0),
      files,
    };
  } catch (error) {
    throw new Error(error.message);
  }
}

async function createDownload({ url, rid, name, proxyUrl, autoExtract }) {
  const client = await withClient();
  const dir = downloadDirFor(name, url);
  try {
    const payload = createPayload({ url, rid, proxyUrl, name: name || "", dir, autoExtract: autoExtract !== false });
    const id = await client.createTask(payload);
    return { id, dir };
  } catch (error) {
    throw new Error(error.message);
  }
}

/** Download a tiny probe through `proxyUrl` with the engine and read the exit IP we got. */
async function testProxy({ url }) {
  parseProxyUrl(url); // validates scheme/host early with a readable error
  const client = await withClient();
  const started = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-proxy-test-"));
  let taskId = null;
  try {
    const resolved = await client.resolve(resolveRequest(PROBE_URL, url));
    taskId = await client.createTask(
      createPayload({ rid: resolved.id, name: "msp-proxy-test.txt", dir, autoExtract: false })
    );
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      const task = await client.task(taskId);
      if (task.status === "done") {
        const file = path.join(dir, task.name || "msp-proxy-test.txt");
        const ip = fs.readFileSync(file, "utf8").trim();
        return { ok: true, ip, ms: Date.now() - started };
      }
      if (task.status === "error") return { ok: false, error: task.error || "probe download failed" };
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    return { ok: false, error: "proxy did not answer within 25 s" };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    if (taskId) {
      try {
        await client.remove(taskId, true);
      } catch {
        // best effort cleanup
      }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function detectOutput({ id }) {
  const client = await withClient();
  const task = await client.task(id);
  if (!task) throw new Error("Download task not found");
  const dir = (task.meta && task.meta.opts && task.meta.opts.path) || "";
  if (!dir || !fs.existsSync(dir)) throw new Error("The download folder no longer exists on disk");
  const proposal = proposeEntry({ dir, fallbackName: task.name });
  return { task: summarizeTask(task), proposal };
}

async function finishDownload({ id, name, executable, installDir, runner }) {
  const db = msp.getDb();
  const title = String(name || "").trim();
  if (!title) throw new Error("A game name is required");
  if (!installDir || !fs.existsSync(installDir)) throw new Error("The install folder no longer exists on disk");
  if (!executable) throw new Error("Pick the executable to launch");
  if (!fs.existsSync(executable)) throw new Error(`Executable not found: ${executable}`);
  const launchRunner = runner === "native" ? "native" : "proton";
  const game = library.createGame(db, {
    name: title,
    platform: launchRunner === "proton" ? "PC (Windows)" : "Linux",
    source: "download",
    launchConfig: {
      runner: launchRunner,
      executable,
      workingDir: path.dirname(executable) || installDir,
    },
  });
  return { gameId: game.id, game };
}

// ------------------------------------------------------------------- IPC

function registerHandlers() {
  ipcMain.handle("msp:downloads:state", () => state());

  ipcMain.handle("msp:downloads:engine", async (_event, payload = {}) => {
    const action = payload.action;
    if (action === "start") {
      await ensureEngine();
      return state();
    }
    if (action === "stop") {
      stopEngine();
      return state();
    }
    if (action === "restart") {
      stopEngine();
      await ensureEngine();
      return state();
    }
    if (action === "install-engine") {
      await installEngineBinary();
      return state();
    }
    if (action === "pick-binary") {
      const result = await dialog.showOpenDialog({
        title: "Locate the gopeed binary",
        properties: ["openFile"],
        filters: [{ name: "Executable", extensions: ["*"] }],
      });
      if (result.canceled || !result.filePaths[0]) return state();
      const file = result.filePaths[0];
      if (!isExecutable(file)) throw new Error("That file is not executable");
      getSettingsManager().updateSetting("mspGopeedBinary", file);
      stopEngine();
      return state();
    }
    if (action === "clear-binary") {
      getSettingsManager().updateSetting("mspGopeedBinary", "");
      stopEngine();
      return state();
    }
    if (action === "reinstall-extension") {
      const client = await withClient();
      await ensureExtensionInstalled(client, { force: true });
      return state();
    }
    throw new Error(`Unknown engine action: ${action}`);
  });

  ipcMain.handle("msp:downloads:resolve", (_event, payload) => resolveLink(payload || {}));
  ipcMain.handle("msp:downloads:create", (_event, payload) => createDownload(payload || {}));

  ipcMain.handle("msp:downloads:pause", async (_event, id) => {
    const client = await withClient();
    await client.pause(id);
    return true;
  });

  ipcMain.handle("msp:downloads:resume", async (_event, id) => {
    const client = await withClient();
    await client.resume(id);
    return true;
  });

  ipcMain.handle("msp:downloads:remove", async (_event, payload = {}) => {
    const client = await withClient();
    await client.remove(payload.id, Boolean(payload.deleteFiles));
    return true;
  });

  ipcMain.handle("msp:downloads:testProxy", (_event, payload = {}) => testProxy(payload));
  ipcMain.handle("msp:downloads:detect", (_event, payload = {}) => detectOutput(payload));
  ipcMain.handle("msp:downloads:finish", (_event, payload = {}) => finishDownload(payload));

  app.on("will-quit", () => stopEngine());
}

/** Start a plain download task into `dir` (no library flow) — used by the Recomp installer. */
async function createRawTask({ url, dir, name }) {
  if (!url) throw new Error("A download URL is required");
  const client = await withClient();
  const payload = createPayload({ url, name: name || "", dir, autoExtract: false });
  const id = await client.createTask(payload);
  return { id, dir };
}

async function rawTaskStatus(id) {
  const client = await withClient();
  const raw = (await client.tasks()) || [];
  const task = raw.find(t => String(t.id) === String(id));
  if (!task) return null;
  const sum = summarizeTask(task);
  return { id: sum.id, status: sum.status, downloaded: sum.downloaded, error: sum.error, dir: sum.dir };
}

module.exports = { registerHandlers, ensureEngine, stopEngine, state, createRawTask, rawTaskStatus };

// Keep unused import referenced for the pure-module surface tests.
void requestProxyFor;
