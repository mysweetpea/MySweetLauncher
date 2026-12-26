/**
 * Launcher overlay host: one owner for every topmost overlay surface.
 *
 * - Toast mode: one transparent surface sized once for the full stack capacity and anchored to the
 *   notification corner; cards cascade inside it (directional slide + FLIP re-stack) so no OS window
 *   is resized or remapped per toast. It lingers briefly after the last card and is then destroyed
 *   (never left mapped), or on any failure.
 * - Menu mode: a compact topmost panel summoned by the global shortcut or the tray.
 *
 * The renderer is bundled HTML + a narrow preload bridge; main owns the lifecycle, queue,
 * dismiss timers and bounds. The overlay page also owns the unlock chime so sound and motion come
 * from the same surface. No executeJavaScript string injection and no persistent hidden window.
 */
const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { registerTrustedInternalWebContents } = require("./security");
const { markOverlayWindow, isOverlayWindow } = require("./window-identity");
const hyprland = require("./hyprland-hotkey");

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
const DEFAULT_OVERLAY_HOTKEY = "CommandOrControl+Alt+O";
const HYPRLAND_TRIGGER_FILE = "overlay-hotkey.trigger";
const HYPRLAND_RECORD_FILE = "overlay-hotkey.json";
const HYPRLAND_WATCH_MS = 150;
const HYPRLAND_BURST_MS = 250;
const HYPRLAND_REASSERT_MS = 10000;
const OVERLAY_IPC_CHANNELS = [
  "overlay:menu-action",
  "get-running-game-sessions",
  "stop-game",
  "msp:achievements:state",
];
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

// Mirror of src/shell/hotkeys.mjs formatAccelerator — the main process is CommonJS.
const ACCEL_LABELS = {
  commandorcontrol: "primary",
  cmdorctrl: "primary",
  command: "primary",
  cmd: "primary",
  control: "ctrl",
  ctrl: "ctrl",
  meta: "meta",
  super: "meta",
  win: "meta",
  alt: "alt",
  option: "alt",
  shift: "shift",
};

function acceleratorTokens(value) {
  return String(value || "")
    .split("+")
    .map(token => token.trim())
    .filter(Boolean);
}

const isModifierToken = token => Object.prototype.hasOwnProperty.call(ACCEL_LABELS, token.toLowerCase());

function formatAccelerator(accelerator) {
  const isMac = process.platform === "darwin";
  const tokens = acceleratorTokens(accelerator || DEFAULT_OVERLAY_HOTKEY);
  const flags = { primary: false, ctrl: false, meta: false, alt: false, shift: false };
  let key = "";
  for (const token of tokens) {
    if (isModifierToken(token)) flags[ACCEL_LABELS[token.toLowerCase()]] = true;
    else if (!key) key = token.toLowerCase() === "plus" ? "+" : token.length === 1 ? token.toUpperCase() : token;
  }
  const parts = [];
  if (flags.primary) parts.push(isMac ? "⌘" : "Ctrl");
  if (flags.ctrl) parts.push(isMac ? "⌃" : "Ctrl");
  if (flags.meta) parts.push(isMac ? "⌘" : "Super");
  if (flags.alt) parts.push(isMac ? "Option" : "Alt");
  if (flags.shift) parts.push("Shift");
  if (key) parts.push(key === "+" && !isMac ? "Plus" : key);
  return parts.join(isMac ? " " : "+");
}

/** Same rule as the settings recorder: a modifier (or a function key) plus exactly one key. */
function isSafeAccelerator(accelerator) {
  const tokens = acceleratorTokens(accelerator);
  const modifier = tokens.some(isModifierToken);
  const keys = tokens.filter(token => !isModifierToken(token));
  if (keys.length !== 1) return false;
  return modifier || /^F\d{1,2}$/i.test(keys[0]);
}

let hotkeyState = { accelerator: DEFAULT_OVERLAY_HOTKEY, enabled: true, ok: true, error: "", backend: "global" };
let hotkeyRequest = { accelerator: DEFAULT_OVERLAY_HOTKEY, enabled: true }; // last values applied
let registeredHotkey = "";
let lastHotkeyRetry = 0;
const HOTKEY_RETRY_MS = 5000; // a failed chord retries, but not on every unrelated settings write

// Hyprland shortcut bridge state (see hyprland-hotkey.js): on Hyprland the chord is bound with
// `hyprctl eval` to a shell append on the trigger file the watcher below turns into a toggle.
let hyprReady = false;
let hyprTriggerFile = "";
let hyprRecordFile = "";
let hyprChord = ""; // the chord we bound (persisted so a restart still recognises its own bind)
let hyprTriggerSize = 0;
let hyprBurst = null;
let hyprTimer = null;

function overlaySettings() {
  try {
    return require("./settings").getSettingsManager().getSettings() || {};
  } catch {
    return {};
  }
}

function hotkeyLabel() {
  return formatAccelerator(hotkeyState.accelerator);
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

/** Re-anchor the toast window after the page reports a new content height (window hugs the cards). */
function resizeToast(height) {
  if (!overlayWin || overlayWin.isDestroyed() || windowMode !== "toast") return;
  const h = Math.max(1, Math.min(900, Math.round(Number(height) || 1)));
  const current = overlayWin.getBounds();
  const display = screen.getDisplayMatching(current);
  const width = Math.min(TOAST_W, display.bounds.width);
  const next = toastPlacement(width, h, display.bounds);
  if (next.x !== current.x || next.y !== current.y || next.width !== current.width || next.height !== current.height) {
    overlayWin.setBounds(next);
  }
  if (h <= 1 && overlayWin.isVisible()) overlayWin.hide();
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
      win.webContents.send("overlay:init", { mode: "toast", corner: prefs.corner });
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
        if (!overlayWin.isVisible()) overlayWin.showInactive();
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
      const current = overlayWin.getBounds();
      const display = screen.getDisplayMatching(current);
      const width = Math.min(TOAST_W, display.bounds.width);
      overlayWin.setBounds(toastPlacement(width, current.height, display.bounds));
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
    win.webContents.send("overlay:init", { mode: "menu", hotkeyLabel: hintedHotkeyLabel() });
    const ok = await ready;
    if (!ok || !menuOpen || !overlayWin || overlayWin.isDestroyed()) throw new Error("Overlay menu did not become ready");
    overlayWin.setIgnoreMouseEvents(false);
    overlayWin.show();
    overlayWin.focus();
    overlayWin.webContents.focus();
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
  ipcMain.handle("msp:overlay:hotkey-state", () => hotkeyState);
  // the settings manager announces every write (the whole settings object) — only re-register
  // when the shortcut values actually changed
  ipcMain.on("settings-updated", updated => {
    if (!updated) return;
    const next = requestedHotkey(updated);
    const nextEnabled = updated.mspOverlayHotkeyEnabled !== false;
    const same = next === hotkeyRequest.accelerator && nextEnabled === hotkeyRequest.enabled;
    if (same) {
      retryFailedHotkey();
      return;
    }
    applyHotkey(updated);
  });
  ipcMain.handle("msp:overlay:open", () => {
    rendererOpenAt = Date.now();
    return openMenu();
  });
}

/**
 * (Re)register the global overlay shortcut from the settings: unregisters the previous one, skips
 * registration while the user has it turned off, and remembers whether the OS accepted it.
 */
function requestedHotkey(settings) {
  const raw = settings && typeof settings.mspOverlayHotkey === "string" ? settings.mspOverlayHotkey.trim() : "";
  // a hand-edited bare key ("O") would swallow that key system-wide — fall back to the default
  return isSafeAccelerator(raw) ? raw : DEFAULT_OVERLAY_HOTKEY;
}

/** Retry a chord that failed to register — throttled for passive writes, immediate when forced. */
function retryFailedHotkey(force = false) {
  if (!hotkeyState.enabled || hotkeyState.ok) return;
  if (!force && Date.now() - lastHotkeyRetry < HOTKEY_RETRY_MS) return;
  lastHotkeyRetry = Date.now();
  applyHotkey();
}

/** The footer hint only names a shortcut that really opens the menu. */
function hintedHotkeyLabel() {
  return hotkeyState.enabled && hotkeyState.ok ? hotkeyLabel() : "";
}

function announceHotkey() {
  if (!menuOpen || !overlayWin || overlayWin.isDestroyed()) return;
  try {
    overlayWin.webContents.send("overlay:prefs", { corner: prefs.corner, hotkeyLabel: hintedHotkeyLabel() });
  } catch {
    // window is going away
  }
}

// ---- Hyprland shortcut bridge ----
// Electron's `globalShortcut` on Wayland goes through the XDG GlobalShortcuts portal, which on
// Hyprland registers the shortcut but never binds a key chord (Hyprland only dispatches chords
// from its own config binds), so the chord is dead as soon as the launcher loses focus — e.g.
// while a game is. Bind it in Hyprland instead: the bind appends to a trigger file and the
// watcher toggles the menu. Hyprland drops runtime binds on config reload; the re-assert timer
// reinstalls it when it disappears.

function saveHyprChord() {
  if (!hyprRecordFile) return;
  try {
    if (hyprChord) fs.writeFileSync(hyprRecordFile, JSON.stringify({ chord: hyprChord }));
    else fs.rmSync(hyprRecordFile, { force: true });
  } catch {
    // a lost record only means the next run treats the chord as foreign
  }
}

function stopHyprTimer() {
  if (!hyprTimer) return;
  clearInterval(hyprTimer);
  hyprTimer = null;
}

async function ensureHyprBind() {
  if (!hyprReady || !hyprChord) return { ok: true, error: "" };
  const chord = hyprChord;
  const command = hyprland.triggerCommand(hyprTriggerFile);
  const binds = await hyprland.readBindsAsync();
  if (!hyprReady || chord !== hyprChord) return { ok: true, error: "" }; // state moved while hyprctl ran
  if (!binds) return { ok: false, error: "Hyprland is not responding" };
  if (hyprland.chordTaken(chord, binds)) return { ok: true, error: "" };
  const result = await hyprland.installAsync(chord, command);
  if (!result.ok) {
    console.error(`[overlay] Hyprland shortcut ${chord} not restored: ${result.error}`);
    return result;
  }
  if (!hyprReady || chord !== hyprChord) {
    // the user turned it off or changed the chord while the bind was in flight: undo it
    const undo = await hyprland.removeAsync(chord);
    if (!undo.ok) console.error(`[overlay] Hyprland shortcut ${chord} not released: ${undo.error}`);
    return { ok: true, error: "" };
  }
  return result;
}

function startHyprTimer() {
  if (!hyprReady || hyprTimer) return;
  hyprTimer = setInterval(() => {
    ensureHyprBind().catch(() => {});
  }, HYPRLAND_REASSERT_MS);
  if (typeof hyprTimer.unref === "function") hyprTimer.unref();
}

function setupHyprland() {
  if (hyprReady || !hyprland.available()) return;
  const dir = app.getPath("userData");
  const triggerFile = path.join(dir, HYPRLAND_TRIGGER_FILE);
  const recordFile = path.join(dir, HYPRLAND_RECORD_FILE);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(triggerFile, "");
  } catch {
    return;
  }
  // hyprctl missing or Hyprland not answering: keep the globalShortcut path only
  if (!hyprland.readBinds()) return;
  hyprTriggerFile = triggerFile;
  hyprRecordFile = recordFile;
  hyprTriggerSize = 0;
  try {
    const saved = JSON.parse(fs.readFileSync(recordFile, "utf8"));
    if (saved && typeof saved.chord === "string" && hyprland.parseChord(saved.chord)) hyprChord = saved.chord;
  } catch {
    // first run: no record yet
  }
  fs.watchFile(triggerFile, { interval: HYPRLAND_WATCH_MS }, current => {
    if (current.size < hyprTriggerSize) {
      hyprTriggerSize = current.size; // file was reset
      return;
    }
    if (current.size === hyprTriggerSize) return;
    hyprTriggerSize = current.size;
    if (hyprBurst) return; // one toggle per key press, whatever the poll coalesced
    hyprBurst = setTimeout(() => {
      hyprBurst = null;
    }, HYPRLAND_BURST_MS);
    toggleMenu();
  });
  hyprReady = true;
}

/** Bind (or release) the chord in Hyprland; null when Hyprland is not in play. */
function applyHyprlandHotkey(accelerator, enabled) {
  if (!hyprReady) return null;
  if (!enabled) {
    if (hyprChord) hyprland.remove(hyprChord);
    hyprChord = "";
    saveHyprChord();
    stopHyprTimer();
    return { ok: true, error: "" };
  }
  const chord = hyprland.toHyprChord(accelerator);
  const previous = hyprChord;
  if (!chord) {
    if (previous) hyprland.remove(previous);
    hyprChord = "";
    saveHyprChord();
    stopHyprTimer();
    return { ok: false, error: "That key cannot be bound in Hyprland" };
  }
  const restorePrevious = () => {
    if (!previous || previous === chord) return;
    const restored = hyprland.install(previous, hyprland.triggerCommand(hyprTriggerFile));
    hyprChord = restored.ok ? previous : "";
    saveHyprChord();
    if (restored.ok) startHyprTimer();
    else stopHyprTimer();
  };
  if (previous && previous !== chord) hyprland.remove(previous);
  const binds = hyprland.readBinds();
  if (!binds) {
    restorePrevious();
    return { ok: false, error: "Hyprland is not responding" };
  }
  const taken = hyprland.chordTaken(chord, binds);
  if (taken && previous !== chord) {
    restorePrevious();
    return { ok: false, error: "That shortcut is already used in Hyprland" };
  }
  if (!taken) {
    const result = hyprland.install(chord, hyprland.triggerCommand(hyprTriggerFile));
    if (!result.ok) {
      restorePrevious();
      return { ok: false, error: result.error || "Hyprland rejected the shortcut" };
    }
  }
  hyprChord = chord;
  saveHyprChord();
  startHyprTimer();
  return { ok: true, error: "" };
}

function applyHotkey(settings) {
  if (shuttingDown) return hotkeyState; // a late settings write must not re-arm a shortcut while quitting
  const source = settings && typeof settings === "object" ? settings : overlaySettings();
  const accelerator = requestedHotkey(source);
  const enabled = source.mspOverlayHotkeyEnabled !== false;
  const previous = registeredHotkey;
  let ok = true;
  let error = "";
  if (hyprReady) {
    // the Hyprland bind is the only shortcut path there; Electron's Wayland registration is inert
    // and would double-toggle the menu if the portal ever started dispatching the chord
    if (previous) {
      try {
        globalShortcut.unregister(previous);
      } catch {
        // already gone
      }
      registeredHotkey = "";
    }
  } else if (!enabled) {
    if (previous) {
      try {
        globalShortcut.unregister(previous);
      } catch {
        // already gone
      }
    }
    registeredHotkey = "";
  } else if (previous !== accelerator) {
    try {
      if (previous) globalShortcut.unregister(previous);
    } catch {
      // already gone
    }
    registeredHotkey = "";
    try {
      ok = globalShortcut.register(accelerator, () => {
        toggleMenu();
      });
    } catch (e) {
      ok = false;
      error = e && e.message ? e.message : String(e);
    }
    if (ok) registeredHotkey = accelerator;
    else {
      if (!error) error = "That shortcut may already be in use";
      console.error(`[overlay] could not register ${accelerator}: ${error}`);
      // put the old shortcut back so a taken chord never leaves the user with nothing
      if (previous) {
        try {
          if (globalShortcut.register(previous, () => toggleMenu())) registeredHotkey = previous;
        } catch {
          // nothing left to fall back to
        }
      }
    }
  }
  hotkeyRequest = { accelerator, enabled };
  let backend = "global";
  if (hyprReady) {
    const bridged = applyHyprlandHotkey(accelerator, enabled);
    if (bridged) {
      backend = "hyprland";
      ok = bridged.ok;
      error = bridged.error || "";
    }
  }
  hotkeyState = { accelerator, enabled, ok, error, backend };
  announceHotkey();
  return hotkeyState;
}

function shutdown() {
  shuttingDown = true;
  try {
    if (registeredHotkey) globalShortcut.unregister(registeredHotkey);
  } catch {
    // app is already tearing down
  }
  if (hyprReady) {
    if (hyprChord) hyprland.remove(hyprChord);
    hyprChord = "";
    saveHyprChord();
    stopHyprTimer();
    if (hyprTriggerFile) fs.unwatchFile(hyprTriggerFile);
    hyprTriggerFile = "";
    hyprRecordFile = "";
    hyprReady = false; // a late settings write must not rebind with an empty trigger path
    if (hyprBurst) {
      clearTimeout(hyprBurst);
      hyprBurst = null;
    }
  }
  menuOpen = false;
  pendingToasts = [];
  teardown({ keepPending: false });
}

function initOverlayHost(options = {}) {
  if (options.fallbackNotification) fallbackNotification = options.fallbackNotification;
  if (initialized) return;
  initialized = true;
  setupHyprland();
  registerIpc();
  if (app.isReady()) applyHotkey();
  else app.whenReady().then(() => applyHotkey()).catch(() => {});
  app.on("before-quit", shutdown);
}

module.exports = {
  initOverlayHost,
  showToast,
  applyPreferences,
  applyHotkey,
  openMenu,
  closeMenu,
  toggleMenu,
  shutdown,
};
