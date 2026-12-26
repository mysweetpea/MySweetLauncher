/**
 * Opening a store target for an owned-but-not-installed game.
 *
 * shell.openExternal is not trustworthy for custom schemes on Linux: it resolves even when
 * xdg-open exits non-zero (no handler installed, or a broken handler like an SLSsteam-native.desktop
 * whose Exec names a missing steam-native), so the click just did nothing. Steam is handed its URL
 * directly through Steam's own launcher; other schemes go through xdg-open with the exit code
 * checked so their store-page fallback actually fires.
 */
const fs = require("node:fs");
const { spawn } = require("node:child_process");

const STEAM_BINS = ["/usr/bin/steam", "/usr/lib/steam/steam", "/usr/local/bin/steam"];

const isExecutable = candidate => {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** `steam` on PATH first (snap, ~/.local/bin, distro prefixes), then the fixed locations. */
function findSteamBin(access = isExecutable, pathVar = process.env.PATH || "") {
  for (const dir of String(pathVar).split(":")) {
    if (!dir) continue;
    const candidate = `${dir.replace(/\/+$/, "")}/steam`;
    if (access(candidate)) return candidate;
  }
  return STEAM_BINS.find(candidate => access(candidate));
}

/** Steam's launcher forwards the URL to the running client (or starts it). */
function openSteamUri(url, { spawnImpl = spawn, access = isExecutable, pathVar } = {}) {
  return new Promise((resolve, reject) => {
    let executable = findSteamBin(access, pathVar);
    let args = [url];
    if (!executable) {
      executable = "flatpak";
      args = ["run", "com.valvesoftware.Steam", url];
    }
    let child;
    try {
      child = spawnImpl(executable, args, { detached: true, stdio: "ignore" });
    } catch (error) {
      reject(error);
      return;
    }
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref?.();
      resolve();
    });
  });
}

/**
 * xdg-open with its exit code checked. Bounded wait: some xdg-open setups run a foreground browser
 * and never exit, so a spawned child that is still alive after XDG_OPEN_SETTLE_MS counts as opened.
 */
const XDG_OPEN_SETTLE_MS = 2500;
function openViaXdg(url, { spawnImpl = spawn, settleMs = XDG_OPEN_SETTLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl("xdg-open", [url], { stdio: "ignore" });
    } catch (error) {
      reject(error);
      return;
    }
    let timer = null;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    child.once("error", error => finish(error));
    child.once("exit", (code, signal) =>
      finish(
        code === 0
          ? null
          : new Error(`no handler for ${url.split(":")[0]}:// (xdg-open ${signal ? `killed by ${signal}` : `exited ${code}`})`)
      )
    );
    child.once("spawn", () => {
      // Do NOT unref the settle timer: it is the only thing holding the event loop open while a
      // hung xdg-open never exits, and unref'ing it lets the process (or a test runner) end with
      // the promise still pending.
      timer = setTimeout(() => finish(null), settleMs);
    });
  });
}

/** Open one install target ({store, url, fallbackUrl?}); `shell` is Electron's shell. */
async function openStoreTarget(target, { shell, platform = process.platform, ...impl } = {}) {
  // Electron's shell.openExternal is reliable for http(s) and on Windows/macOS custom schemes;
  // the xdg-open handling below is Linux-only.
  if (platform !== "linux" || /^https?:/i.test(target.url)) {
    try {
      await shell.openExternal(target.url);
    } catch (error) {
      if (!target.fallbackUrl) throw error;
      await shell.openExternal(target.fallbackUrl);
    }
    return;
  }
  if (target.store === "steam") {
    try {
      await openSteamUri(target.url, impl);
    } catch {
      await shell.openExternal(target.url); // exotic setups: fall back to the desktop handler
    }
    return;
  }
  try {
    await openViaXdg(target.url, impl);
  } catch (error) {
    if (!target.fallbackUrl) throw error;
    await shell.openExternal(target.fallbackUrl);
  }
}

module.exports = { STEAM_BINS, findSteamBin, openSteamUri, openViaXdg, openStoreTarget };
