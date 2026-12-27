/**
 * Small icon cache for achievement toasts: resolve remote Steam icons to cached data URLs so the
 * overlay/in-app toast never depends on the network at display time. Also turns the importer's
 * local msp-artwork://ach/ URLs into data URLs the toast renderers accept.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_ICON_BYTES = 2 * 1024 * 1024;
const MAX_CACHED_ICONS = 800;
const ICON_CONCURRENCY = 16;
const ICON_TIMEOUT_MS = 1200;

function sniffImageMime(buffer) {
  if (!buffer || !buffer.length) return "";
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return "image/jpeg";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer.slice(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (buffer.slice(0, 4).toString("ascii") === "RIFF" && buffer.slice(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "";
}

function toDataUrl(buffer) {
  const mime = sniffImageMime(buffer);
  if (!mime) return "";
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

function cacheFile(cacheDir, iconUrl) {
  const hash = crypto.createHash("sha1").update(String(iconUrl)).digest("hex");
  return path.join(cacheDir, `${hash}.img`);
}

function readCached(cacheDir, iconUrl) {
  if (!cacheDir) return "";
  try {
    return toDataUrl(fs.readFileSync(cacheFile(cacheDir, iconUrl)));
  } catch {
    return "";
  }
}

function localIconPath(dataDir, iconUrl) {
  if (!dataDir || !iconUrl.startsWith("msp-artwork://ach/")) return "";
  let url;
  try {
    url = new URL(iconUrl);
  } catch {
    return "";
  }
  if (url.hostname !== "ach") return "";
  let segments;
  try {
    segments = url.pathname.split("/").filter(Boolean).map(part => decodeURIComponent(part));
  } catch {
    return "";
  }
  if (segments.length < 2) return "";
  const gameId = path.basename(segments[0]);
  const fileName = path.basename(segments[segments.length - 1]);
  if (!gameId || !fileName || gameId === "." || gameId === ".." || fileName === "." || fileName === "..") return "";
  return path.join(dataDir, "achievement-icons", gameId, fileName);
}

/** Sync resolution for toast payloads: data URL when cached/local, otherwise the original URL. */
function resolveIconSync(icon, { cacheDir = "", dataDir = "" } = {}) {
  if (!icon || typeof icon !== "string") return "";
  if (icon.startsWith("data:image/")) return icon;
  if (icon.startsWith("msp-artwork://ach/")) {
    const file = localIconPath(dataDir, icon);
    if (!file) return "";
    try {
      return toDataUrl(fs.readFileSync(file));
    } catch {
      return "";
    }
  }
  if (/^https?:\/\//i.test(icon)) return readCached(cacheDir, icon) || icon;
  return "";
}

async function cacheIcon(icon, { cacheDir = "", timeoutMs = ICON_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  if (!/^https?:\/\//i.test(String(icon || "")) || !cacheDir) return "";
  const file = cacheFile(cacheDir, icon);
  const cached = readCached(cacheDir, icon);
  if (cached) return cached;
  try {
    const response = await fetchImpl(icon, { signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
    if (!response.ok) return "";
    const declared = Number(response.headers?.get?.("content-length") || 0);
    if (declared > MAX_ICON_BYTES) return "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_ICON_BYTES) return "";
    const dataUrl = toDataUrl(buffer);
    if (!dataUrl) return "";
    await fs.promises.mkdir(cacheDir, { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    await fs.promises.writeFile(tmp, buffer);
    await fs.promises.rename(tmp, file);
    schedulePrune(cacheDir, file);
    return dataUrl;
  } catch {
    return "";
  }
}

let pruneRunning = false;
let pruneQueued = null;

function schedulePrune(cacheDir, keepFile) {
  pruneQueued = { cacheDir, keepFile };
  if (pruneRunning) return;
  pruneRunning = true;
  (async () => {
    try {
      while (pruneQueued) {
        const job = pruneQueued;
        pruneQueued = null;
        await pruneCache(job.cacheDir, job.keepFile);
      }
    } finally {
      pruneRunning = false;
    }
  })().catch(() => {});
}

async function pruneCache(cacheDir, keepFile) {
  if (!cacheDir) return;
  try {
    const entries = await fs.promises.readdir(cacheDir);
    if (entries.length <= MAX_CACHED_ICONS) return;
    const stats = [];
    for (const name of entries) {
      const file = path.join(cacheDir, name);
      if (file === keepFile) continue;
      try {
        const stat = await fs.promises.stat(file);
        stats.push({ file, mtime: stat.mtimeMs });
      } catch {
        // ignore racing files
      }
    }
    stats.sort((a, b) => a.mtime - b.mtime);
    for (const item of stats.slice(0, Math.max(0, entries.length - MAX_CACHED_ICONS))) {
      await fs.promises.unlink(item.file).catch(() => {});
    }
  } catch {
    // cache pruning is best-effort
  }
}

async function warmIcons(icons, options = {}) {
  const unique = [...new Set((icons || []).filter(icon => /^https?:\/\//i.test(String(icon || ""))))];
  let index = 0;
  const workers = Array.from({ length: Math.min(ICON_CONCURRENCY, unique.length) }, async () => {
    while (index < unique.length) {
      const icon = unique[index++];
      await cacheIcon(icon, options);
    }
  });
  await Promise.all(workers);
  return unique.length;
}

module.exports = { sniffImageMime, toDataUrl, resolveIconSync, cacheIcon, warmIcons };
