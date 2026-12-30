/**
 * Playtime pause shortcut: a global hotkey that freezes/resumes the playtime clock of the running
 * game session (the game itself keeps running). Registration rides the shared shortcut host, so
 * the chord is configurable in Settings and works in fullscreen games on Hyprland too.
 *
 * Toasts: when the launcher window is focused the notice renders in-app (msp:playtime:notice →
 * InAppToasts); otherwise the desktop overlay toast shows over the game.
 */
const { ipcMain, BrowserWindow } = require("electron");
const launchIpc = require("./launch-ipc");
const overlay = require("./overlay-host");
const { getMainWindow, isOverlayWindow } = require("./window-identity");
const { createShortcutHost } = require("./shortcut-host");
const { PLAYTIME_HOTKEY: DEFAULT_HOTKEY } = require("./hotkey-defaults");
const DEDUPE_MS = 300; // the in-launcher chord and the OS shortcut can fire together for one press

let host = null;
let lastToggleAt = 0;

function formatPlaytime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

function noticeFor(result) {
  if (result.reason === "no-session") {
    return {
      kind: "playtime",
      tone: "idle",
      eyebrow: "Playtime",
      name: "No game running",
      gameName: "Playtime is tracked while a game is running.",
      sound: false,
    };
  }
  if (result.paused) {
    return {
      kind: "playtime",
      tone: "pause",
      eyebrow: "Playtime paused",
      name: result.gameName,
      gameName: `${formatPlaytime(result.seconds)} played this session`,
      sound: false,
    };
  }
  const pausedFor = Math.round((Number(result.pausedForMs) || 0) / 1000);
  return {
    kind: "playtime",
    tone: "resume",
    eyebrow: "Playtime resumed",
    name: result.gameName,
    gameName: pausedFor >= 1 ? `Paused for ${formatPlaytime(pausedFor)}` : "Playtime is counting again",
    sound: false,
  };
}

function emitNotice(payload) {
  let settings = {};
  try {
    settings = require("./achievements-ipc").notifySettings();
  } catch {
    settings = {};
  }
  const main = getMainWindow();
  const inLauncher = Boolean(main && !main.isDestroyed() && main.isVisible() && main.isFocused());
  const enriched = {
    ...payload,
    ms: settings.durationMs,
    corner: settings.corner,
    maxStack: settings.maxStack,
    inApp: inLauncher,
  };
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || isOverlayWindow(win)) continue;
    try {
      win.webContents.send("msp:playtime:notice", enriched);
    } catch {
      // window is going away
    }
  }
  if (inLauncher) return;
  overlay.showToast(enriched, settings);
}

/** Toggle playtime pause for every running session and announce the new state. */
function toggle() {
  const now = Date.now();
  if (now - lastToggleAt < DEDUPE_MS) return { ok: true, deduped: true };
  const result = launchIpc.togglePlaytimePause();
  lastToggleAt = now;
  emitNotice(noticeFor(result));
  return result;
}

function registerHandlers() {
  if (host) return;
  ipcMain.handle("msp:playtime:toggle", () => toggle());
  // Focus-aware auto-pause needs the compositor's active window (Hyprland today); probe hyprctl
  // for real so a session without a working hyprctl does not present an enabled switch.
  ipcMain.handle("msp:playtime:focus-supported", async () => {
    const hyprland = require("./hyprland-hotkey");
    if (!hyprland.available()) return false;
    return typeof (await hyprland.runHyprctlAsync(["-j", "activewindow"])) === "string";
  });
  host = createShortcutHost({
    name: "playtime",
    defaultAccelerator: DEFAULT_HOTKEY,
    acceleratorKey: "mspPlaytimeHotkey",
    enabledKey: "mspPlaytimeHotkeyEnabled",
    triggerFile: "playtime-hotkey.trigger",
    recordFile: "playtime-hotkey.json",
    stateChannel: "msp:playtime:hotkey-state",
    onTrigger: () => toggle(),
  });
  host.init();
}

module.exports = { registerHandlers, toggle, formatPlaytime, noticeFor };
