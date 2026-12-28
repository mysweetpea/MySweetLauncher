/**
 * Shared global-shortcut host for MySweetLauncher's user-configurable hotkeys (overlay menu,
 * playtime pause).
 *
 * One accelerator string lives in settings. Registration uses Electron's `globalShortcut`
 * everywhere except Hyprland: Electron's Wayland registration goes through the XDG
 * GlobalShortcuts portal, which on Hyprland records the shortcut but never binds a chord, so the
 * shortcut dies as soon as the launcher loses focus (e.g. while a game is focused). There the
 * chord is bound with `hyprctl eval 'hl.bind(...)'` to a shell append on a per-shortcut trigger
 * file that this module watches (see hyprland-hotkey.js). Hyprland drops runtime binds on config
 * reload, so a timer re-asserts the bind when it disappears.
 *
 * State exposed to the settings card: { accelerator, enabled, ok, error, backend }.
 */
const { app, globalShortcut, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const hyprland = require("./hyprland-hotkey");

const HYPRLAND_WATCH_MS = 150;
const HYPRLAND_BURST_MS = 250;
const HYPRLAND_REASSERT_MS = 10000;
const HYPRLAND_RETRY_MS = 2500; // startup hyprctl can time out under load; keep retrying the bridge
const HOTKEY_RETRY_MS = 5000; // a failed chord retries, but not on every unrelated settings write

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

function formatAccelerator(accelerator, fallback = "") {
  const isMac = process.platform === "darwin";
  const tokens = acceleratorTokens(accelerator || fallback);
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

function createShortcutHost(options) {
  const {
    name,
    defaultAccelerator,
    acceleratorKey,
    enabledKey,
    triggerFile: triggerFileName,
    recordFile: recordFileName,
    onTrigger,
    onStateChange,
    stateChannel,
    getSettings,
    retryMs = HOTKEY_RETRY_MS,
  } = options || {};
  if (!defaultAccelerator || !acceleratorKey || !enabledKey) {
    throw new Error("createShortcutHost requires defaultAccelerator, acceleratorKey and enabledKey");
  }
  if (!triggerFileName || !recordFileName) {
    throw new Error("createShortcutHost requires triggerFile and recordFile");
  }
  const tag = name || "shortcut";
  const fireTrigger = () => {
    if (typeof onTrigger === "function") onTrigger();
  };
  const readSettings =
    typeof getSettings === "function"
      ? getSettings
      : () => {
          try {
            return require("./settings").getSettingsManager().getSettings() || {};
          } catch {
            return {};
          }
        };

  let initialized = false;
  let shuttingDown = false;
  let state = { accelerator: defaultAccelerator, enabled: true, ok: true, error: "", backend: "global" };
  let request = { accelerator: defaultAccelerator, enabled: true }; // last values applied
  let registered = "";
  let lastRetry = 0;

  // Hyprland shortcut bridge state.
  let hyprReady = false;
  let hyprTriggerFile = "";
  let hyprRecordFile = "";
  let hyprChord = ""; // the chord we bound (persisted so a restart still recognises its own bind)
  let hyprTriggerSize = 0;
  let hyprBurst = null;
  let hyprTimer = null;
  let hyprRetryTimer = null;

  function label() {
    return formatAccelerator(state.accelerator, defaultAccelerator);
  }

  /** The label only names a shortcut that really fires. */
  function hintLabel() {
    return state.enabled && state.ok ? label() : "";
  }

  function notifyChange() {
    if (typeof onStateChange === "function") {
      try {
        onStateChange(state);
      } catch {
        // a listener failure must not break shortcut registration
      }
    }
  }

  function requested(source) {
    const raw = source && typeof source[acceleratorKey] === "string" ? source[acceleratorKey].trim() : "";
    // a hand-edited bare key ("O") would swallow that key system-wide — fall back to the default
    return isSafeAccelerator(raw) ? raw : defaultAccelerator;
  }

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

  function clearHyprRetry() {
    if (!hyprRetryTimer) return;
    clearTimeout(hyprRetryTimer);
    hyprRetryTimer = null;
  }

  function scheduleHyprSetup() {
    if (hyprReady || hyprRetryTimer || shuttingDown || !hyprland.available()) return;
    hyprRetryTimer = setTimeout(() => {
      hyprRetryTimer = null;
      if (shuttingDown) return;
      if (setupHyprland()) apply();
      else scheduleHyprSetup();
    }, HYPRLAND_RETRY_MS);
    if (typeof hyprRetryTimer.unref === "function") hyprRetryTimer.unref();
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
      console.error(`[${tag}] Hyprland shortcut ${chord} not restored: ${result.error}`);
      return result;
    }
    if (!hyprReady || chord !== hyprChord) {
      // the user turned it off or changed the chord while the bind was in flight: undo it
      const undo = await hyprland.removeAsync(chord);
      if (!undo.ok) console.error(`[${tag}] Hyprland shortcut ${chord} not released: ${undo.error}`);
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
    if (hyprReady) return true;
    if (!hyprland.available()) return false;
    const dir = app.getPath("userData");
    const triggerFile = path.join(dir, triggerFileName);
    const recordFile = path.join(dir, recordFileName);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(triggerFile, "");
    } catch {
      return false;
    }
    // hyprctl missing or Hyprland not answering yet: retry rather than settling on the inert
    // Wayland globalShortcut portal for the whole session.
    if (!hyprland.readBinds()) return false;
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
      fireTrigger();
    });
    hyprReady = true;
    clearHyprRetry();
    return true;
  }

  /** Bind (or release) the chord in Hyprland; null when Hyprland is not in play. */
  function applyHyprland(accelerator, enabled) {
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

  /**
   * (Re)register the global shortcut from the settings: unregisters the previous one, skips
   * registration while the user has it turned off, and remembers whether the OS accepted it.
   */
  function apply(settings) {
    if (shuttingDown) return state; // a late settings write must not re-arm a shortcut while quitting
    const source = settings && typeof settings === "object" ? settings : readSettings() || {};
    const accelerator = requested(source);
    const enabled = source[enabledKey] !== false;
    const previous = registered;
    let ok = true;
    let error = "";
    const hyprSession = hyprland.available();
    if (hyprReady) {
      // the Hyprland bind is the only shortcut path there; Electron's Wayland registration is inert
      // and would double-trigger if the portal ever started dispatching the chord
      if (previous) {
        try {
          globalShortcut.unregister(previous);
        } catch {
          // already gone
        }
        registered = "";
      }
    } else if (hyprSession) {
      // Never fall back to Electron's inert Wayland portal while Hyprland is present: hold the
      // state as pending and let the bridge setup retry until hyprctl answers.
      if (previous) {
        try {
          globalShortcut.unregister(previous);
        } catch {
          // already gone
        }
      }
      registered = "";
      scheduleHyprSetup();
    } else if (!enabled) {
      if (previous) {
        try {
          globalShortcut.unregister(previous);
        } catch {
          // already gone
        }
      }
      registered = "";
    } else if (previous !== accelerator) {
      try {
        if (previous) globalShortcut.unregister(previous);
      } catch {
        // already gone
      }
      registered = "";
      try {
        ok = globalShortcut.register(accelerator, fireTrigger);
      } catch (e) {
        ok = false;
        error = e && e.message ? e.message : String(e);
      }
      if (ok) registered = accelerator;
      else {
        if (!error) error = "That shortcut may already be in use";
        console.error(`[${tag}] could not register ${accelerator}: ${error}`);
        // put the old shortcut back so a taken chord never leaves the user with nothing
        if (previous) {
          try {
            if (globalShortcut.register(previous, fireTrigger)) {
              registered = previous;
            }
          } catch {
            // nothing left to fall back to
          }
        }
      }
    }
    request = { accelerator, enabled };
    let backend = "global";
    if (hyprReady) {
      const bridged = applyHyprland(accelerator, enabled);
      if (bridged) {
        backend = "hyprland";
        ok = bridged.ok;
        error = bridged.error || "";
      }
    } else if (hyprSession) {
      backend = "hyprland";
      if (enabled) {
        ok = false;
        error = "Waiting for Hyprland to accept the shortcut";
      }
    }
    state = { accelerator, enabled, ok, error, backend };
    notifyChange();
    return state;
  }

  /** Retry a chord that failed to register — throttled for passive writes, immediate when forced. */
  function retryFailed(force = false) {
    if (!state.enabled || state.ok) return;
    if (!force && Date.now() - lastRetry < retryMs) return;
    lastRetry = Date.now();
    apply();
  }

  function handleSettingsUpdate(updated) {
    if (!updated) return;
    const next = requested(updated);
    const nextEnabled = updated[enabledKey] !== false;
    const same = next === request.accelerator && nextEnabled === request.enabled;
    if (same) {
      retryFailed();
      return;
    }
    apply(updated);
  }

  function shutdown() {
    shuttingDown = true;
    clearHyprRetry();
    try {
      if (registered) globalShortcut.unregister(registered);
    } catch {
      // app is already tearing down
    }
    registered = "";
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
  }

  function init() {
    if (initialized) return;
    initialized = true;
    setupHyprland();
    if (!hyprReady) scheduleHyprSetup();
    if (stateChannel) ipcMain.handle(stateChannel, () => state);
    ipcMain.on("settings-updated", updated => handleSettingsUpdate(updated));
    if (app.isReady()) apply();
    else app.whenReady().then(() => apply()).catch(() => {});
    app.on("before-quit", shutdown);
  }

  return {
    init,
    apply,
    retryFailed,
    handleSettingsUpdate,
    state: () => state,
    label,
    hintLabel,
    shutdown,
  };
}

module.exports = { createShortcutHost, isSafeAccelerator, formatAccelerator };
