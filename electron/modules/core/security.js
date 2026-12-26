const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const APP_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:46870",
  "http://127.0.0.1:46870",
]);

// Avoid wrapping the same ipcMain instance twice.
const guardedIpcMainInstances = new WeakSet();
const trustedWebContents = new WeakMap();
const trustedInternalWebContents = new WeakMap();

function registerTrustedWebContents(contents, origin) {
  if (!APP_ORIGINS.has(origin)) throw new Error("Invalid app origin");
  trustedWebContents.set(contents, origin);
}

// Launcher-owned internal pages (the overlay document) run from a bundled file:// URL, so
// they cannot use the app-origin trust map. Trust is limited to the exact bundled file path
// and an explicit channel allowlist, never file:// pages or guarded channels in general.
function canonicalExistingPath(targetPath) {
  const absolute = path.resolve(targetPath);
  let canonical;
  try {
    canonical = fs.realpathSync(absolute);
  } catch {
    // Electron's asar archive paths are virtual; patched fs still sees the file but
    // realpath can fail. Keep the normalized path only for an existing .asar entry.
    const inAsar = absolute.includes(`${path.sep}app.asar${path.sep}`) || absolute.endsWith(`${path.sep}app.asar`);
    if (!inAsar || !fs.existsSync(absolute)) return null;
    canonical = absolute;
  }
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

function inspectLocalFileUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { error: "Invalid internal web contents URL" };
  }
  if (parsed.protocol !== "file:" || parsed.username || parsed.password) {
    return { error: "Trusted internal web contents must use a file: URL" };
  }
  if (parsed.hostname && parsed.hostname !== "localhost") {
    return { error: "Trusted internal web contents must be a local file, not a UNC host" };
  }
  let filePath;
  try {
    filePath = fileURLToPath(parsed);
  } catch {
    return { error: "Invalid internal web contents file path" };
  }
  const pathKey = canonicalExistingPath(filePath);
  if (!pathKey) return { error: "Trusted internal file URL is not valid or does not exist" };
  return {
    pathKey,
    urlKey: pathKey + parsed.search + parsed.hash,
  };
}

function internalFileKey(rawUrl) {
  const info = inspectLocalFileUrl(rawUrl);
  return info.error ? null : info.urlKey;
}

function registerTrustedInternalWebContents(contents, exactUrl, allowedChannels, allowedRoot) {
  if (!contents || typeof exactUrl !== "string" || !exactUrl) throw new Error("Invalid internal web contents");
  const info = inspectLocalFileUrl(exactUrl);
  if (info.error) throw new Error(info.error);
  if (typeof allowedRoot !== "string" || !path.isAbsolute(allowedRoot)) {
    throw new Error("Trusted internal file root must be an absolute directory");
  }
  const rootKey = canonicalExistingPath(allowedRoot);
  if (!rootKey) throw new Error("Trusted internal file root does not exist");
  const relative = path.relative(rootKey, info.pathKey);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Trusted internal file must live inside its allowed directory");
  }
  if (!Array.isArray(allowedChannels) || allowedChannels.length === 0 ||
      allowedChannels.some(channel => typeof channel !== "string" || !channel)) {
    throw new Error("Trusted internal web contents need an explicit channel allowlist");
  }
  trustedInternalWebContents.set(contents, {
    registeredUrl: exactUrl,
    urlKey: info.urlKey,
    channels: new Set(allowedChannels),
  });
}

function parseHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

function isAllowedAppNavigation(rawUrl) {
  const parsed = parseHttpUrl(rawUrl);
  return Boolean(parsed && APP_ORIGINS.has(parsed.origin));
}

function getIpcSenderUrl(event) {
  if (typeof event?.senderFrame?.url === "string" && event.senderFrame.url) {
    return event.senderFrame.url;
  }

  try {
    return event?.sender?.getURL?.() || "";
  } catch {
    return "";
  }
}

function isTrustedIpcSender(event, channel) {
  const frame = event?.senderFrame;
  // A missing/destroyed frame must not inherit trust from its parent window.
  if (!frame || frame !== event.sender?.mainFrame) return false;
  const internal = trustedInternalWebContents.get(event.sender);
  if (internal) {
    const exactMatch = frame.url === internal.registeredUrl;
    const canonicalMatch = !exactMatch && internalFileKey(frame.url) === internal.urlKey;
    if (exactMatch || canonicalMatch) {
      return Boolean(typeof channel === "string" && internal.channels.has(channel));
    }
    return false;
  }
  return Boolean(
    trustedWebContents.get(event.sender) === frame.origin &&
    APP_ORIGINS.has(frame.origin) && isAllowedAppNavigation(frame.url)
  );
}

function isSafeExternalUrl(rawUrl) {
  const parsed = parseHttpUrl(rawUrl);
  return Boolean(parsed && !parsed.username && !parsed.password);
}

function isAllowedAuthPopup(rawUrl) {
  const parsed = parseHttpUrl(rawUrl);
  return Boolean(parsed && parsed.protocol === "https:" && !parsed.username &&
    !parsed.password && !parsed.port && (
      parsed.hostname === "accounts.google.com" ||
      parsed.hostname.endsWith(".firebaseapp.com") ||
      parsed.hostname === "googleapis.com" || parsed.hostname.endsWith(".googleapis.com")
    ));
}

function createTrustedIpcListener(channel, listener, onBlocked) {
  if (typeof listener !== "function") {
    throw new TypeError(`IPC handler for "${channel}" must be a function`);
  }

  return (event, ...args) => {
    if (!isTrustedIpcSender(event, channel)) {
      const senderUrl = getIpcSenderUrl(event) || "unknown";
      const error = new Error(`Blocked IPC channel "${channel}" from an untrusted renderer`);

      if (typeof onBlocked === "function") {
        onBlocked({ channel, senderUrl, error });
      } else {
        console.warn(`[Security] ${error.message}: ${senderUrl}`);
      }

      throw error;
    }

    return listener(event, ...args);
  };
}

// Validate every ipcMain.handle call registered after this point.
function installIpcMainGuard(ipcMain, options = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function") {
    throw new TypeError("A valid Electron ipcMain instance is required");
  }

  if (guardedIpcMainInstances.has(ipcMain)) return ipcMain;

  const originalHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    originalHandle(channel, createTrustedIpcListener(channel, listener, options.onBlocked));

  if (typeof ipcMain.handleOnce === "function") {
    const originalHandleOnce = ipcMain.handleOnce.bind(ipcMain);
    ipcMain.handleOnce = (channel, listener) =>
      originalHandleOnce(
        channel,
        createTrustedIpcListener(channel, listener, options.onBlocked)
      );
  }

  guardedIpcMainInstances.add(ipcMain);
  return ipcMain;
}

module.exports = {
  createTrustedIpcListener,
  getIpcSenderUrl,
  installIpcMainGuard,
  isAllowedAppNavigation,
  isAllowedAuthPopup,
  isSafeExternalUrl,
  isTrustedIpcSender,
  registerTrustedWebContents,
  registerTrustedInternalWebContents,
};
