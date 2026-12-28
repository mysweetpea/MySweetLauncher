/**
 * Launcher overlay host: one owner for every topmost overlay surface.
 *
 * - Toast mode: one transparent surface that hugs the cards pixel-for-pixel — the page measures the
 *   stack (overlay:resize) and main re-anchors the window to the notification corner at that exact
 *   height, so no transparent rectangle surrounds the toast. It collapses to 1px + hides when the
 *   stack empties, lingers briefly, then is destroyed (never left mapped), or on any failure.
 * - Menu mode: a compact topmost panel summoned by the global shortcut or the tray.
 *
 * The renderer is bundled HTML + a narrow preload bridge; main owns the lifecycle, queue,
 * dismiss timers and bounds. The overlay page owns the unlock chime so sound and motion come from
 * the same surface. No executeJavaScript string injection and no persistent hidden window.
 */
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { registerTrustedInternalWebContents } = require("./security");
const { markOverlayWindow, isOverlayWindow } = require("./window-identity");
const { createShortcutHost } = require("./shortcut-host");
const { OVERLAY_HOTKEY: DEFAULT_OVERLAY_HOTKEY } = require("./hotkey-defaults");
const hyprlandWindow = require("./hyprland-window");

const TOAST_W = 430;
// The toast window is sized by the page to the exact pixel height of the cards currently on screen
// (reported through overlay:resize), so the OS window never shows a transparent rectangle around
// the toast — when the stack is empty the window collapses to 1px and hides until the next card.
const MENU_W = 760;
const MENU_H = 480;
const MAX_QUEUE = 30;
const ACK_TIMEOUT_MS = 1500;
const MENU_READY_TIMEOUT_MS = 2000;
const STAGGER_MS = 110; // cascade: each queued card slides in just after the previous one
const IDLE_LINGER_MS = 8000; // keep the composited surface warm briefly across quick unlock bursts
const HYPRLAND_TRIGGER_FILE = "overlay-hotkey.trigger";
const HYPRLAND_RECORD_FILE = "overlay-hotkey.json";
const OVERLAY_IPC_CHANNELS = [
  "overlay:menu-action",
  "overlay:menu-data",
  "msp:launch:state",
  "msp:launch:stop",
];
// Distinct titles let Hyprland (and hyprland-window) tell the toast window from the menu window;
// both are loaded from the same bundled page, so the title is set again on overlay:init.
const TOAST_TITLE = "MySweetLauncher Overlay";
const MENU_TITLE = "MySweetLauncher Overlay Menu";
let rendererOpenAt = 0;

let initialized = false;
let shuttingDown = false;
let overlayWin = null;
let windowMode = null; // "toast" | "menu"
let readyPromise = null;
let menuOpen = false;
let busy = false;
let seq = 0;
let hideTimer = null;
let menuReadyWaiter = null;
let prefs = { corner: "bottom-right", maxStack: 4, durationMs: 6200 };
let activeToasts = [];
let pendingToasts = [];
let fallbackNotification = () => {};
let focusReturnWin = null;
const ackWaiters = new Map(); // toast id -> { resolve, reject, timer }

// Overlay shortcut: one shared shortcut host (Electron globalShortcut or the Hyprland bind)
// owns registration; this module toggles the menu from its trigger callback.
let shortcutHost = null;

function overlayShortcut() {
  if (!shortcutHost) {
    shortcutHost = createShortcutHost({
      name: "overlay",
      defaultAccelerator: DEFAULT_OVERLAY_HOTKEY,
      acceleratorKey: "mspOverlayHotkey",
      enabledKey: "mspOverlayHotkeyEnabled",
      triggerFile: HYPRLAND_TRIGGER_FILE,
      recordFile: HYPRLAND_RECORD_FILE,
      stateChannel: "msp:overlay:hotkey-state",
      onTrigger: () => toggleMenu(),
      onStateChange: () => announceHotkey(),
    });
  }
  return shortcutHost;
}

function hintedHotkeyLabel() {
  return overlayShortcut().hintLabel();
}

/** Retry a chord that failed to register; opening the menu is a user action so it forces. */
function retryFailedHotkey(force = false) {
  overlayShortcut().retryFailed(force);
}

function activeDisplay() {
  // Like Steam's overlay, notifications follow the window the user is looking at (the game or the
  // launcher) — fall back to the display under the pointer when nothing relevant is focused.
  try {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && !focused.isDestroyed() && focused.isVisible() && !isOverlayWindow(focused)) {
      const display = screen.getDisplayMatching(focused.getBounds());
      if (display) return display;
    }
  } catch {
    // fall through to the cursor display
  }
  try {
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  } catch {
    return screen.getPrimaryDisplay();
  }
}

function toastPlacement(width, height, bounds) {
  let x = bounds.x + bounds.width - width;
  let y = bounds.y + bounds.height - height;
  const corner = prefs.corner;
  if (corner === "bottom-left" || corner === "top-left") x = bounds.x;
  else if (corner === "bottom-center") x = bounds.x + Math.round((bounds.width - width) / 2);
  if (corner.startsWith("top")) y = bounds.y;
  return { x, y, width, height };
}

function toastBounds(height = 1) {
  const display = activeDisplay();
  const width = Math.min(TOAST_W, display.bounds.width);
  return toastPlacement(width, height, display.bounds);
}

/**
 * Native Wayland ignores BrowserWindow x/y, so Hyprland places a new toast window in the middle
 * of the screen. Ask the compositor to move it onto the configured corner once it is mapped.
 */
let toastTarget = null;

function moveToastOnHyprland(target) {
  if (!target || !overlayWin || overlayWin.isDestroyed() || windowMode !== "toast") return;
  hyprlandWindow.moveOverlay(target.x, target.y, TOAST_TITLE).catch(() => {});
}

function ensureToastTarget() {
  if (toastTarget) return toastTarget;
  const current = overlayWin.getBounds();
  const display = screen.getDisplayMatching(current);
  toastTarget = toastPlacement(Math.min(TOAST_W, display.bounds.width), Math.max(1, current.height), display.bounds);
  return toastTarget;
}

/** Re-anchor the toast window after the page reports a new content height (window hugs the cards). */
function resizeToast(height) {
  if (!overlayWin || overlayWin.isDestroyed() || windowMode !== "toast") return;
  const h = Math.max(1, Math.min(900, Math.round(Number(height) || 1)));
  const current = overlayWin.getBounds();
  const display = screen.getDisplayMatching(current);
  const width = Math.min(TOAST_W, display.bounds.width);
  const next = toastPlacement(width, h, display.bounds);
  const changed =
    next.x !== current.x || next.y !== current.y || next.width !== current.width || next.height !== current.height;
  if (changed) overlayWin.setBounds(next);
  toastTarget = h > 1 ? next : null;
  if (h > 1 && changed && overlayWin.isVisible()) moveToastOnHyprland(next);
  if (h <= 1 && overlayWin.isVisible()) overlayWin.hide();
}

/** Keep an open toast/menu on-screen after a monitor change or resolution/scale change. */
function reanchorOverlay() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  try {
    if (windowMode === "toast") {
      const { height } = overlayWin.getBounds();
      if (height > 1) resizeToast(height);
    } else if (windowMode === "menu") {
      overlayWin.setBounds(menuBounds());
    }
  } catch {
    // the window may be going away mid-change
  }
}

function menuBounds() {
  const { bounds } = activeDisplay();
  const width = Math.max(360, Math.min(MENU_W, bounds.width - 64));
  const height = Math.max(360, Math.min(MENU_H, bounds.height - 64));
  return {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y + Math.round((bounds.height - height) / 2),
    width,
    height,
  };
}

function cancelHideTimer() {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

function settleMenuReady(value) {
  if (!menuReadyWaiter) return;
  const waiter = menuReadyWaiter;
  menuReadyWaiter = null;
  clearTimeout(waiter.timer);
  waiter.resolve(value);
}

function teardown({ keepPending = true } = {}) {
  cancelHideTimer();
  const win = overlayWin;
  overlayWin = null;
  windowMode = null;
  toastTarget = null;
  hyprlandWindow.reset();
  readyPromise = null;
  for (const entry of activeToasts) clearTimeout(entry.timer);
  activeToasts = [];
  for (const waiter of ackWaiters.values()) {
    clearTimeout(waiter.timer);
    const cancelled = new Error("Overlay window closed");
    cancelled.cancelled = true;
    waiter.reject(cancelled);
  }
  ackWaiters.clear();
  settleMenuReady(false);
  if (win && !win.isDestroyed()) {
    try {
      win.destroy();
    } catch {
      try {
        win.hide();
      } catch {
        // already gone
      }
    }
  }
  if (keepPending && !menuOpen && !shuttingDown && pendingToasts.length > 0) {
    queueMicrotask(() => pumpToasts().catch(() => {}));
  }
}

function createWindow(mode) {
  if (overlayWin && !overlayWin.isDestroyed()) teardown({ keepPending: false });
  windowMode = mode;
  const isMenu = mode === "menu";
  const win = new BrowserWindow({
    ...(isMenu ? menuBounds() : toastBounds()),
    title: isMenu ? MENU_TITLE : TOAST_TITLE,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: isMenu,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    type: process.platform === "linux" && !isMenu ? "notification" : undefined,
    webPreferences: {
      preload: path.join(__dirname, "overlay-preload.js"),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      // the toast page plays the unlock chime without a user gesture
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  markOverlayWindow(win);
  const pageUrl = pathToFileURL(path.join(__dirname, "overlay-page.html")).href;
  registerTrustedInternalWebContents(win.webContents, pageUrl, OVERLAY_IPC_CHANNELS, __dirname);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(!isMenu);
  win.on("closed", () => {
    if (overlayWin !== win) return;
    teardown({ keepPending: true });
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    console.error(`[overlay] renderer gone in ${mode} mode:`, details && details.reason);
    if (overlayWin !== win) return;
    const lost = mode === "toast" ? activeToasts.map(entry => entry.payload) : [];
    teardown({ keepPending: true });
    for (const payload of lost) {
      try {
        fallbackNotification(payload);
      } catch {
        // fallback must never break the watcher
      }
    }
  });
  overlayWin = win;
  readyPromise = win.loadFile(path.join(__dirname, "overlay-page.html")).then(() => {
    // toast mode initialises once per surface; later cards animate inside the same window
    if (!win.isDestroyed() && windowMode === "toast" && mode === "toast") {
      win.webContents.send("overlay:init", { mode: "toast", corner: prefs.corner, title: TOAST_TITLE });
    }
    return win;
  });
  return win;
}

async function ensureWindow(mode) {
  if (overlayWin && !overlayWin.isDestroyed()) {
    if (windowMode !== mode) teardown({ keepPending: false });
    else return readyPromise;
  }
  if (!overlayWin || overlayWin.isDestroyed()) createWindow(mode);
  return readyPromise;
}

function waitForToastAck(id, timeoutMs = ACK_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ackWaiters.delete(id);
      reject(new Error("Overlay toast render timed out"));
    }, timeoutMs);
    ackWaiters.set(id, { resolve, reject, timer });
  });
}

function toastPayload(entry) {
  const p = entry.payload || {};
  return {
    id: entry.id,
    name: p.name || p.apiName || "Achievement unlocked",
    game: p.gameName || "",
    eyebrow: p.eyebrow || "",
    icon: String(p.icon || ""),
    kind: p.kind || "",
    tone: p.tone || "",
    rarityRated: Boolean(p.rarityRated),
    rarityPct: p.rarityPct === null || p.rarityPct === undefined ? null : Number(p.rarityPct),
    sound: p.sound !== false,
    volume: typeof p.volume === "number" ? p.volume : 0.7,
    ms: prefs.durationMs,
  };
}

function scheduleTeardown(delay = IDLE_LINGER_MS) {
  cancelHideTimer();
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (!activeToasts.length && !pendingToasts.length && windowMode === "toast" && !menuOpen) {
      teardown({ keepPending: true });
    }
  }, delay);
}

function expireToast(id) {
  const index = activeToasts.findIndex(entry => entry.id === id);
  if (index === -1) return;
  const [entry] = activeToasts.splice(index, 1);
  clearTimeout(entry.timer);
  if (overlayWin && !overlayWin.isDestroyed() && windowMode === "toast") {
    try {
      overlayWin.webContents.send("overlay:toast-remove", id);
    } catch {
      teardown({ keepPending: true });
      return;
    }
  }
  if (pendingToasts.length > 0 && activeToasts.length < prefs.maxStack) {
    pumpToasts().catch(() => {});
  }
  if (activeToasts.length === 0 && pendingToasts.length === 0 && windowMode === "toast") {
    scheduleTeardown();
  }
}

async function pumpToasts() {
  if (busy || menuOpen || shuttingDown || windowMode === "menu") return;
  busy = true;
  cancelHideTimer();
  try {
    while (!menuOpen && windowMode !== "menu" && activeToasts.length < prefs.maxStack && pendingToasts.length > 0) {
      const entry = pendingToasts.shift();
      let shown = false;
      try {
        const win = await ensureWindow("toast");
        if (!win || win.isDestroyed()) throw new Error("Overlay window unavailable");
        if (menuOpen || windowMode !== "toast") {
          pendingToasts.unshift(entry);
          break;
        }
        win.webContents.send("overlay:toast", toastPayload(entry));
        await waitForToastAck(entry.id);
        if (menuOpen || windowMode !== "toast" || !overlayWin || overlayWin.isDestroyed()) {
          pendingToasts.unshift(entry);
          break;
        }
        activeToasts.push(entry);
        entry.timer = setTimeout(() => expireToast(entry.id), prefs.durationMs);
        shown = true;
        if (!overlayWin.isVisible()) {
          overlayWin.showInactive();
          moveToastOnHyprland(ensureToastTarget());
        }
        if (activeToasts.length < prefs.maxStack && pendingToasts.length > 0) {
          await new Promise(resolve => setTimeout(resolve, STAGGER_MS));
        }
      } catch (error) {
        if (error && error.cancelled) {
          pendingToasts.unshift(entry);
          break;
        }
        console.error("[overlay] toast failed:", error && error.message ? error.message : String(error));
        if (shown) expireToast(entry.id);
        try {
          fallbackNotification(entry.payload);
        } catch {
          // fallback must never break the watcher
        }
        if (activeToasts.length === 0 && windowMode === "toast" && !menuOpen) {
          const remaining = pendingToasts.splice(0);
          teardown({ keepPending: false });
          for (const item of remaining) {
            try {
              fallbackNotification(item.payload);
            } catch {
              // ignore
            }
          }
          break;
        }
      }
    }
  } finally {
    busy = false;
  }
  if (!activeToasts.length && !pendingToasts.length && windowMode === "toast") scheduleTeardown();
}

function normalizePrefs(settings, current = prefs) {
  return {
    corner: settings && settings.corner ? settings.corner : current.corner,
    maxStack: settings && settings.maxStack ? settings.maxStack : current.maxStack,
    durationMs: settings && settings.durationMs ? settings.durationMs : current.durationMs,
  };
}

function showToast(payload, settings) {
  if (shuttingDown) return;
  if (settings) prefs = normalizePrefs(settings, prefs);
  pendingToasts.push({ id: `t${++seq}`, payload, timer: null });
  if (pendingToasts.length > MAX_QUEUE) {
    const dropped = pendingToasts.splice(0, pendingToasts.length - MAX_QUEUE);
    for (const item of dropped) {
      try {
        fallbackNotification(item.payload);
      } catch {
        // fallback must never break the watcher
      }
    }
  }
  if (!menuOpen) pumpToasts().catch(() => {});
}

function applyPreferences(settings) {
  if (!settings) return;
  prefs = normalizePrefs(settings, prefs);
  if (windowMode === "toast" && overlayWin && !overlayWin.isDestroyed()) {
    try {
      resizeToast(overlayWin.getBounds().height);
      overlayWin.webContents.send("overlay:prefs", { corner: prefs.corner });
    } catch {
      // window is going away
    }
  }
}

async function openMenu() {
  if (shuttingDown) return { ok: false };
  if (menuOpen) return { ok: true };
  // opening from the tray retries a chord that failed earlier (e.g. another app had it then) —
  // the user's own action, so the throttle does not apply
  retryFailedHotkey(true);
  menuOpen = true;
  try {
    cancelHideTimer();
    const focused = BrowserWindow.getFocusedWindow();
    focusReturnWin = focused && !isOverlayWindow(focused) && !focused.isDestroyed() ? focused : null;
    teardown({ keepPending: true });
    const win = await ensureWindow("menu");
    const ready = new Promise(resolve => {
      const timer = setTimeout(() => {
        if (menuReadyWaiter) settleMenuReady(false);
      }, MENU_READY_TIMEOUT_MS);
      menuReadyWaiter = { resolve, timer };
    });
    win.webContents.send("overlay:init", { mode: "menu", hotkeyLabel: hintedHotkeyLabel(), title: MENU_TITLE });
    const ok = await ready;
    if (!ok || !menuOpen || !overlayWin || overlayWin.isDestroyed()) throw new Error("Overlay menu did not become ready");
    overlayWin.setIgnoreMouseEvents(false);
    overlayWin.show();
    overlayWin.focus();
    overlayWin.webContents.focus();
    // A fullscreen game keeps Hyprland's focus, which leaves the visible menu unclickable.
    hyprlandWindow.focusOverlay(MENU_TITLE).catch(() => {});
    return { ok: true };
  } catch (error) {
    console.error("[overlay] menu failed:", error && error.message ? error.message : String(error));
    menuOpen = false;
    focusReturnWin = null;
    teardown({ keepPending: true });
    return { ok: false, error: String((error && error.message) || error) };
  }
}

function closeMenu() {
  if (!menuOpen && windowMode !== "menu") return { ok: true };
  menuOpen = false;
  const returnTo = focusReturnWin;
  focusReturnWin = null;
  teardown({ keepPending: true });
  if (returnTo && !returnTo.isDestroyed() && returnTo.isVisible()) {
    setImmediate(() => {
      if (!returnTo.isDestroyed() && returnTo.isVisible()) returnTo.focus();
    });
  }
  return { ok: true };
}

function toggleMenu() {
  // The renderer also handles the chord while the launcher is focused. If the OS shortcut
  // delivers a duplicate toggle right after that open, do not immediately close the menu.
  if (menuOpen && Date.now() - rendererOpenAt < 400) return { ok: true };
  if (menuOpen || windowMode === "menu") return closeMenu();
  return openMenu();
}

function registerIpc() {
  ipcMain.on("overlay:toast-ready", (event, id) => {
    if (!overlayWin || overlayWin.isDestroyed() || event.sender !== overlayWin.webContents) return;
    const waiter = ackWaiters.get(id);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    ackWaiters.delete(id);
    waiter.resolve();
  });
  ipcMain.on("overlay:resize", (event, size = {}) => {
    if (!overlayWin || overlayWin.isDestroyed() || event.sender !== overlayWin.webContents) return;
    resizeToast(size && size.height);
  });
  ipcMain.on("overlay:toast-failed", (event, payload = {}) => {
    if (!overlayWin || overlayWin.isDestroyed() || event.sender !== overlayWin.webContents) return;
    const waiter = ackWaiters.get(payload.id);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    ackWaiters.delete(payload.id);
    waiter.reject(new Error(payload.message || "Overlay toast failed"));
  });
  ipcMain.on("overlay:menu-ready", event => {
    if (!overlayWin || overlayWin.isDestroyed() || event.sender !== overlayWin.webContents) return;
    settleMenuReady(true);
  });
  ipcMain.handle("overlay:menu-action", async (event, action) => {
    if (!overlayWin || overlayWin.isDestroyed() || event.sender !== overlayWin.webContents) {
      return { ok: false, error: "Not an overlay window" };
    }
    if (action === "close") {
      setImmediate(() => closeMenu());
      return { ok: true };
    }
    if (action === "open-launcher") {
      setImmediate(() => {
        closeMenu();
        try {
          require("../app/window").showWindow();
        } catch (error) {
          console.error("[overlay] open launcher failed:", error && error.message ? error.message : String(error));
        }
      });
      return { ok: true };
    }
    return { ok: false, error: `Unknown overlay action: ${action}` };
  });
  ipcMain.handle("msp:overlay:toggle", () => toggleMenu());
  ipcMain.handle("msp:overlay:open", () => {
    rendererOpenAt = Date.now();
    return openMenu();
  });
}

/** Re-send the corner and armed chord label to an open menu after the shortcut state changes. */
function announceHotkey() {
  if (!menuOpen || !overlayWin || overlayWin.isDestroyed()) return;
  try {
    overlayWin.webContents.send("overlay:prefs", { corner: prefs.corner, hotkeyLabel: hintedHotkeyLabel() });
  } catch {
    // window is going away
  }
}

function shutdown() {
  shuttingDown = true;
  if (shortcutHost) shortcutHost.shutdown();
  menuOpen = false;
  pendingToasts = [];
  teardown({ keepPending: false });
}

function initOverlayHost(options = {}) {
  if (options.fallbackNotification) fallbackNotification = options.fallbackNotification;
  if (initialized) return;
  initialized = true;
  overlayShortcut().init();
  registerIpc();
  try {
    screen.on("display-added", reanchorOverlay);
    screen.on("display-removed", reanchorOverlay);
    screen.on("display-metrics-changed", reanchorOverlay);
  } catch {
    // display events are unavailable on some headless sessions
  }
  app.on("before-quit", shutdown);
}

module.exports = {
  initOverlayHost,
  showToast,
  applyPreferences,
  openMenu,
  closeMenu,
  toggleMenu,
  shutdown,
};
