/**
 * Gopeed engine client + download helpers (Phase 8, pure — no Electron imports).
 *
 * Owns the REST contract with the gopeed v2 engine (token auth, /api/v1/*),
 * proxy-profile → per-task proxy mapping, task summaries for the UI, and the
 * download-output → library-entry detection (reusing Ascendara's executableScan).
 * The supervised child process lives in gopeed-ipc.js.
 */

const fs = require("node:fs");
const path = require("node:path");
const { findGameExecutable, findInstaller } = require("../downloads/executableScan.js");

const ENGINE_VERSION = "2.0.0";
const ENGINE_DOWNLOAD_URL =
  "https://github.com/GopeedLab/gopeed/releases/download/v2.0.0/gopeed-web-v2.0.0-linux-amd64.zip";
const ENGINE_DOWNLOAD_SHA256 = "53fab803dc7d927016370e440be34284da17e5a5c99f92575bea1019b7e3371d";
const EXTENSION_IDENTITY = "mysweetpea@gopeed-extension-filehosters";
const DEFAULT_TOR_URL = "socks5h://127.0.0.1:9050";
const PROXY_SCHEMES = { socks5: 1080, socks5h: 1080, http: 8080, https: 443 };
const MAX_SCAN_DEPTH = 5;
const MAX_CANDIDATES = 60;

function downloadError(message) {
  const error = new Error(message);
  error.code = "MSP_DOWNLOAD";
  return error;
}

// ------------------------------------------------------------------ proxies

/** Parse socks5://, socks5h://, http:// or https:// proxy URLs (user:pass@ allowed). */
function parseProxyUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) throw downloadError("Proxy URL is empty");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw downloadError(`Invalid proxy URL: ${raw}`);
  }
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (!(scheme in PROXY_SCHEMES)) {
    throw downloadError(`Unsupported proxy scheme "${scheme}" — use socks5, socks5h, http or https`);
  }
  if (!url.hostname) throw downloadError(`Proxy URL has no host: ${raw}`);
  const port = url.port || String(PROXY_SCHEMES[scheme]);
  return {
    scheme,
    host: `${url.hostname}:${port}`,
    usr: decodeURIComponent(url.username || ""),
    pwd: decodeURIComponent(url.password || ""),
  };
}

/**
 * Profile URL → gopeed Request.Proxy. Falsy or "none" = no proxy, "follow" =
 * engine default. Anything else is parsed as a custom proxy.
 */
function requestProxyFor(profileUrl) {
  const raw = String(profileUrl || "").trim();
  if (!raw || raw === "none") return { mode: "none" };
  if (raw === "follow") return { mode: "follow" };
  return { mode: "custom", ...parseProxyUrl(raw) };
}

// ------------------------------------------------------------------ client

class GopeedClient {
  constructor({ baseUrl, token, fetchImpl }) {
    this.baseUrl = String(baseUrl || "").replace(/\/+$/, "");
    this.token = token || "";
    this.fetchImpl = fetchImpl || globalThis.fetch;
  }

  async request(method, endpoint, body) {
    const headers = { Authorization: `Bearer ${this.token}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await this.fetchImpl(this.baseUrl + endpoint, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw downloadError(`Gopeed engine is unreachable (${error.message})`);
    }
    if (response.status === 401) throw downloadError("Gopeed engine rejected the API token");
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      throw downloadError(`Gopeed engine returned HTTP ${response.status}`);
    }
    if (!response.ok) {
      throw downloadError((payload && payload.msg) || `Gopeed engine HTTP ${response.status}`);
    }
    if (payload && typeof payload.code === "number" && payload.code !== 0) {
      throw downloadError(payload.msg || `Gopeed error ${payload.code}`);
    }
    return payload ? payload.data : null;
  }

  info() {
    return this.request("GET", "/api/v1/info");
  }

  tasks() {
    return this.request("GET", "/api/v1/tasks");
  }

  task(id) {
    return this.request("GET", `/api/v1/tasks/${encodeURIComponent(id)}`);
  }

  resolve(req) {
    return this.request("POST", "/api/v1/resolve", { req });
  }

  createTask(payload) {
    return this.request("POST", "/api/v1/tasks", payload);
  }

  pause(id) {
    return this.request("PUT", `/api/v1/tasks/${encodeURIComponent(id)}/pause`);
  }

  resume(id) {
    return this.request("PUT", `/api/v1/tasks/${encodeURIComponent(id)}/continue`);
  }

  remove(id, force = false) {
    return this.request("DELETE", `/api/v1/tasks/${encodeURIComponent(id)}?force=${force ? "true" : "false"}`);
  }

  stats(id) {
    return this.request("GET", `/api/v1/tasks/${encodeURIComponent(id)}/stats`);
  }

  extensions() {
    return this.request("GET", "/api/v1/extensions");
  }

  installExtension(url, devMode = true) {
    return this.request("POST", "/api/v1/extensions", { url, devMode });
  }

  deleteExtension(identity) {
    return this.request("DELETE", `/api/v1/extensions/${encodeURIComponent(identity)}`);
  }

  getConfig() {
    return this.request("GET", "/api/v1/config");
  }

  putConfig(config) {
    return this.request("PUT", "/api/v1/config", config);
  }
}

// ------------------------------------------------------------ task payloads

function taskOptions({ name, dir, autoExtract = true } = {}) {
  return {
    name: name || "",
    path: dir,
    skipAutoCategorize: true,
    extra: {
      autoExtract: Boolean(autoExtract),
      deleteAfterExtract: false,
      archivePassword: "",
    },
  };
}

/**
 * Create-task payload. With a resolved id (`rid` from client.resolve) the
 * engine reuses the resolved resource; otherwise it gets the request itself.
 */
function createPayload({ url, rid, proxyUrl, name, dir, autoExtract }) {
  const opts = taskOptions({ name, dir, autoExtract });
  if (rid) return { rid, opts };
  if (!url) throw downloadError("A link is required to start a download");
  return { req: { url, proxy: requestProxyFor(proxyUrl) }, opts };
}

function resolveRequest(url, proxyUrl) {
  if (!url || typeof url !== "string") throw downloadError("A link is required");
  return { url: url.trim(), proxy: requestProxyFor(proxyUrl) };
}

// --------------------------------------------------------------- summaries

const STATUS_WORDS = {
  ready: "queued",
  running: "downloading",
  pause: "paused",
  wait: "queued",
  error: "failed",
  done: "done",
};

function summarizeTask(task) {
  const progress = task.progress || {};
  const res = task.meta && task.meta.res;
  const downloaded = Number(progress.downloaded) || 0;
  const total = (res && Number(res.size)) || 0;
  const done = task.status === "done";
  const rawProxy = task.meta && task.meta.req && task.meta.req.proxy;
  return {
    id: task.id,
    name: task.name || (res && res.files && res.files[0] && res.files[0].name) || "download",
    status: STATUS_WORDS[task.status] || task.status || "unknown",
    rawStatus: task.status || "",
    size: total || downloaded,
    downloaded,
    speed: Number(progress.speed) || 0,
    percent: done ? 100 : total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0,
    extractStatus: progress.extractStatus || "",
    extractProgress: Number(progress.extractProgress) || 0,
    dir: (task.meta && task.meta.opts && task.meta.opts.path) || "",
    url: (task.meta && task.meta.req && (task.meta.req.rawUrl || task.meta.req.url)) || "",
    proxy: rawProxy && rawProxy.mode === "custom" ? `${rawProxy.scheme}://${rawProxy.host}` : "",
    createdAt: task.createdAt || null,
    doneAt: task.doneAt || null,
    error: task.status === "error" ? task.error || task.msg || "Download failed" : "",
  };
}

// ------------------------------------------------------------- detection

function isElfFile(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const magic = Buffer.alloc(4);
    return fs.readSync(fd, magic, 0, 4, 0) === 4 && magic.toString("latin1") === "\x7fELF";
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Strip archive suffixes and tidy a download name into a game title. */
function cleanGameName(rawName) {
  let name = String(rawName || "").trim();
  name = name.replace(/\.(part\d+\.)?(rar|zip|7z|tar|gz|iso|exe|msi)$/i, "");
  name = name.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!name) name = "Downloaded game";
  return name;
}

/** All launchable candidates under `dir` (exes, scripts, ELF programs, installers). */
function listCandidates(dir) {
  const out = [];
  const walk = (current, depth) => {
    if (depth > MAX_SCAN_DEPTH || out.length >= MAX_CANDIDATES) return;
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= MAX_CANDIDATES) return;
      const fullPath = path.join(current, entry.name);
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
      } catch {
        continue;
      }
      const rel = path.relative(dir, fullPath);
      if (lower.endsWith(".exe")) out.push({ path: fullPath, rel, size, kind: "windows" });
      else if (lower.endsWith(".msi")) out.push({ path: fullPath, rel, size, kind: "installer" });
      else if (lower.endsWith(".sh")) out.push({ path: fullPath, rel, size, kind: "script" });
      else if (!lower.includes(".") || /\.(x86_64|x86|bin|64)$/.test(lower)) {
        if (isElfFile(fullPath)) out.push({ path: fullPath, rel, size, kind: "linux" });
      }
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => b.size - a.size);
}

function scanDownloadOutput(dir) {
  const candidates = listCandidates(dir);
  const installer = findInstaller(dir);
  let winExe = null;
  let linuxExe = null;
  try {
    winExe = findGameExecutable(dir, "win32");
  } catch {
    winExe = null;
  }
  try {
    linuxExe = findGameExecutable(dir, "linux");
  } catch {
    linuxExe = null;
  }
  return { candidates, installer, winExe, linuxExe };
}

/**
 * Propose a library entry for a finished download folder: name, executable,
 * runner ("proton" for Windows exes/installers / "native" for Linux builds) and
 * the full candidate list for the confirm dialog.
 */
function proposeEntry({ dir, fallbackName }) {
  const scan = scanDownloadOutput(dir);
  const name = cleanGameName(fallbackName || path.basename(dir));
  const executable = scan.winExe || scan.installer || scan.linuxExe || null;
  const runner = scan.winExe || scan.installer ? "proton" : scan.linuxExe ? "native" : "";
  return {
    name,
    installDir: dir,
    executable,
    runner,
    installer: scan.installer,
    candidates: scan.candidates,
  };
}

module.exports = {
  ENGINE_VERSION,
  ENGINE_DOWNLOAD_URL,
  ENGINE_DOWNLOAD_SHA256,
  EXTENSION_IDENTITY,
  DEFAULT_TOR_URL,
  GopeedClient,
  parseProxyUrl,
  requestProxyFor,
  taskOptions,
  createPayload,
  resolveRequest,
  summarizeTask,
  cleanGameName,
  scanDownloadOutput,
  proposeEntry,
};
