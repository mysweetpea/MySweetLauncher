/**
 * Electron glue for launching games: spawn (detached process group), stop
 * (kill the whole tree), play-session lifecycle + heartbeat, running-state
 * broadcasts, and the `msp:launch:*` IPC surface.
 *
 * Command building and session SQL live in launch.js (pure, unit-tested).
 */

const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const { app, ipcMain, BrowserWindow, dialog } = require("electron");
const { getMainWindow, getDialogOwner } = require("./window-identity");
const msp = require("./msp");
const library = require("./library");
const launch = require("./launch");
const emulation = require("./emulation");

const HEARTBEAT_MS = 30000;
const STOP_GRACE_MS = 5000;
const FOLDER_POLL_MS = 5000;
const HANDOFF_POLL_MS = 2000; // tighter poll for the dynamic steam/xdg-open watcher (start/stop accuracy)
const FOCUS_POLL_MS = 2000; // how often a running game's window focus is checked
const FOLDER_GRACE_MS = 15000; // a short-lived wrapper may hand off to the real game (proton wineboot etc.)
const FOLDER_WAIT_MS = 20 * 60 * 1000; // Steam handoff: how long the real game may take to appear (shader compiles)
const FOLDER_MAX_MS = 12 * 60 * 60 * 1000;
const FAST_WRAPPER_MS = 10000;
const SCRIPT_WAIT_MS = 120000;

/** Install folder with ~ expanded (the same normalisation buildLaunchPlan applies). */
function installDirOf(game) {
  const dir = launch.expandHome(game.installDir || "", os.homedir());
  return dir && fs.existsSync(dir) ? dir : "";
}

/**
 * Run a per-game shell script (/bin/sh -c) with the game's context in the environment.
 * wait=true → pre-launch, blocks the game start until it exits (capped at SCRIPT_WAIT_MS).
 */
function runGameScript(script, { wait, game, plan, entry }) {
  const code = String(script || "").trim();
  if (!code) return Promise.resolve();
  const installDir = installDirOf(game);
  const env = {
    ...process.env,
    ...plan.env,
    MSP_GAME_ID: game.id,
    MSP_GAME_NAME: game.name,
    MSP_INSTALL_DIR: installDir,
    MSP_RUNNER: plan.runner,
  };
  let child;
  try {
    child = spawn("/bin/sh", ["-c", code], {
      cwd: installDir || plan.cwd,
      env,
      detached: true,
      stdio: "ignore",
    });
  } catch (error) {
    console.error("[msp-launch] script failed to start:", error.message);
    return Promise.resolve();
  }
  child.on("error", error => console.error("[msp-launch] script error:", error.message));
  if (!wait) {
    child.unref();
    return Promise.resolve();
  }
  if (entry) entry.preChild = child;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      console.error("[msp-launch] pre-launch script timed out after", SCRIPT_WAIT_MS, "ms");
      killGroup(child.pid, "SIGKILL");
      resolve();
    }, SCRIPT_WAIT_MS);
    child.once("exit", (exitCode, signal) => {
      clearTimeout(timer);
      if (exitCode) console.error(`[msp-launch] pre-launch script exited with code ${exitCode}${signal ? ` (${signal})` : ""}`);
      resolve();
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Read one launch-behaviour setting; undefined when the settings store is unavailable. */
function behaviour(key, fallback) {
  try {
    const value = require("./settings").getSettingsManager().getSettings()[key];
    return typeof value === "string" && value ? value : fallback;
  } catch {
    return fallback;
  }
}

function afterLaunchWindow() {
  const win = getMainWindow();
  if (!win) return;
  const mode = behaviour("mspAfterLaunch", "none");
  if (mode === "minimize" && !win.isMinimized()) win.minimize();
  else if (mode === "hide") win.hide();
}

/** Playnite parity: restore the launcher window when the game exits. */
function afterCloseWindow() {
  const win = getMainWindow();
  if (!win) return;
  if (behaviour("mspAfterClose", "restore") !== "restore") return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

/** gameId → { gameId, child, pid, startedMs, sessionId, stopping } */
const running = new Map();

function broadcast(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("msp:launch:state", payload);
  }
}

/** Time excluded from a session by the playtime pause shortcut (open pause included). */
function pauseMsOf(entry, now = Date.now()) {
  return (entry.pausedMs || 0) + (entry.pausedAt ? Math.max(0, now - entry.pausedAt) : 0);
}

/** Active playtime of a running entry, pause time excluded. */
function sessionSeconds(entry, now = Date.now()) {
  return Math.max(0, Math.floor((now - entry.startedMs - pauseMsOf(entry, now)) / 1000));
}

/** Heartbeat the open session row (pause-aware). Also restarts a paused entry's timer on resume. */
function startHeartbeat(entry) {
  if (entry.heartbeat) clearInterval(entry.heartbeat);
  entry.heartbeat = setInterval(() => {
    try {
      launch.heartbeatSession(entry.db, entry.sessionId, entry.startedMs, pauseMsOf(entry));
    } catch {}
  }, HEARTBEAT_MS);
}

/** Freeze a running session's playtime clock; the game itself keeps running. */
function pauseSession(entry, now = Date.now()) {
  if (!entry.sessionId || entry.finished || entry.pausedAt) return false;
  entry.pausedAt = now;
  if (entry.heartbeat) {
    clearInterval(entry.heartbeat);
    entry.heartbeat = null;
  }
  try {
    launch.heartbeatSession(entry.db, entry.sessionId, entry.startedMs, pauseMsOf(entry, now));
  } catch {}
  return true;
}

/** Resume a paused session's playtime clock. */
function resumeSession(entry, now = Date.now()) {
  if (!entry.sessionId || entry.finished || !entry.pausedAt) return false;
  entry.pausedMs = (entry.pausedMs || 0) + Math.max(0, now - entry.pausedAt);
  entry.pausedAt = null;
  startHeartbeat(entry);
  try {
    launch.heartbeatSession(entry.db, entry.sessionId, entry.startedMs, pauseMsOf(entry, now));
  } catch {}
  return true;
}

/**
 * Focus-aware auto-pause: freezes a running session's clock while the game window is not the
 * compositor's active window and resumes it when the game is focused again. The active window
 * comes from Hyprland (`hyprctl activewindow`); where that is unavailable the clock is left alone.
 */
let focusTimer = null;
let focusPolling = false;

function focusPauseEnabled() {
  try {
    return require("./settings").getSettingsManager().getSetting("mspPlaytimePauseUnfocused") !== false;
  } catch {
    return true;
  }
}

/** Parse `hyprctl -j activewindow` output; null when the command failed or printed non-JSON. */
function parseActiveWindow(out) {
  if (typeof out !== "string") return null;
  try {
    const info = JSON.parse(out);
    return info && typeof info === "object" && !Array.isArray(info) ? info : null;
  } catch {
    return null;
  }
}

/** Run `hyprctl -j activewindow`; null when Hyprland is absent or the answer does not parse. */
async function readActiveWindow() {
  const hyprland = require("./hyprland-hotkey");
  if (!hyprland.available()) return null;
  return parseActiveWindow(await hyprland.runHyprctlAsync(["-j", "activewindow"]));
}

/** Active window pid: >0 for a window, 0 = no active window, null = cannot tell. */
async function activeWindowPid() {
  const info = await readActiveWindow();
  if (!info) return null;
  if (!Object.keys(info).length) return 0; // no active window
  const pid = Number(info.pid);
  // A window without _NET_WM_PID (some XWayland clients) cannot be attributed: unknown, not unfocused
  return Number.isFinite(pid) && pid > 0 ? pid : null;
}

/** True when the compositor answers `activewindow -j` with a parseable object (capability probe). */
async function focusSupported() {
  return (await readActiveWindow()) !== null;
}

/** True when `pid` is the tracked game: the launcher child, a token-bearing process, or exe in the install folder. */
function pidIsGame(entry, pid) {
  if (!pid || pid <= 0) return false;
  if (entry.pid && pid === entry.pid) return true;
  if (entry.token && pidHasToken(pid, entry.token)) return true;
  return Boolean(entry.folderDir) && launch.pidInFolder(pid, entry.folderDir);
}

/** Effective pause = manual shortcut OR focus loss; pauses/resumes the clock to match. True when it changed. */
function syncPauseState(entry, now = Date.now()) {
  if (entry.manualPaused || entry.focusPaused) {
    if (entry.pausedAt) return false;
    return pauseSession(entry, now);
  }
  if (!entry.pausedAt) return false;
  return resumeSession(entry, now);
}

function broadcastEntry(entry, now) {
  broadcast({
    gameId: entry.gameId,
    name: entry.name || "",
    running: true,
    pid: entry.pid,
    startedAt: new Date(entry.startedMs).toISOString(),
    pending: false,
    paused: Boolean(entry.pausedAt),
    seconds: sessionSeconds(entry, now),
  });
}

async function pollFocus() {
  if (focusPolling) return;
  const entries = [...running.values()].filter(
    entry => !entry.finished && !entry.stopping && entry.sessionId && !entry.pending
  );
  if (!entries.length) return;
  focusPolling = true;
  try {
    const enabled = focusPauseEnabled();
    const activePid = enabled ? await activeWindowPid() : 0;
    const now = Date.now();
    for (const entry of entries) {
      // the hyprctl await can take a few ms: skip entries that started stopping or were released
      if (entry.finished || entry.stopping || running.get(entry.gameId) !== entry) continue;
      // an unknown compositor answer counts as focused: never freeze the clock on a guess
      const unfocused = enabled && activePid !== null && !(activePid > 0 && pidIsGame(entry, activePid));
      if (Boolean(entry.focusPaused) === unfocused) continue;
      entry.focusPaused = unfocused;
      if (syncPauseState(entry, now)) broadcastEntry(entry, now);
    }
  } catch {
    // focus polling must never crash the launcher
  } finally {
    focusPolling = false;
  }
}

function ensureFocusWatch() {
  if (focusTimer) return;
  focusTimer = setInterval(() => {
    if (!running.size) return;
    pollFocus();
  }, FOCUS_POLL_MS);
  focusTimer.unref?.();
}


/** Shared teardown: stop timers, release the slot, finalize the session row. Returns true when a session closed. */
function releaseEntry(entry, db) {
  if (entry.heartbeat) {
    clearInterval(entry.heartbeat);
    entry.heartbeat = null;
  }
  if (entry.folderPoll) {
    clearInterval(entry.folderPoll);
    entry.folderPoll = null;
  }
  if (running.get(entry.gameId) === entry) running.delete(entry.gameId);
  if (!entry.sessionId || !db) return false;
  try {
    launch.finishSession(db, {
      sessionId: entry.sessionId,
      gameId: entry.gameId,
      startedMs: entry.startedMs,
      pausedMs: pauseMsOf(entry),
    });
    return true;
  } catch (error) {
    console.error("[msp-launch] session finalize failed:", error.message);
    return false;
  }
}

async function play(_event, gameId) {
  if (typeof gameId !== "string" || !gameId) throw new Error("Game id is required");
  const db = msp.getDb();
  if (running.has(gameId)) throw new Error("Game is already running");
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");

  // Reserve the slot before any await: a double-click or stop() during the pre-launch
  // script must see the launch as in-flight instead of starting a second one.
  const entry = {
    gameId,
    name: game.name || "",
    db,
    child: null,
    preChild: null,
    pid: null,
    startedMs: Date.now(),
    sessionId: null,
    token: "",
    stopping: false,
    folderPoll: null,
    finished: false,
    heartbeat: null,
    pausedAt: null,
    pausedMs: 0,
    manualPaused: false,
    focusPaused: false,
    folderDir: "",
  };
  running.set(gameId, entry);

  let plan;
  try {
    const emulationCtx =
      game.launchConfig && game.launchConfig.runner === "emulator" ? emulation.emulationContext(db, gameId) : undefined;
    plan = launch.buildLaunchPlan(game, { dataDir: msp.xdgDataDir(), emulation: emulationCtx });
    if (plan.prefix) fs.mkdirSync(plan.prefix, { recursive: true });

    // Playnite-style pre-launch script: runs first and blocks the launch until it exits.
    await runGameScript(game.scripts?.preLaunch, { wait: true, game, plan, entry });
    if (entry.stopping) {
      if (running.get(gameId) === entry) running.delete(gameId);
      return { gameId, cancelled: true };
    }
  } catch (error) {
    if (running.get(gameId) === entry) running.delete(gameId);
    throw error;
  }

  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const tracking = game.trackingMode || "folder";
  // Steam links go through the Steam client, which starts the game later: there is no game child to
  // watch, so "process" mode falls back to watching the install folder for handoff launches too.
  const launcherLine = [plan.command, ...(plan.args || [])].join(" ");
  const handoff = plan.runner === "steam" || /steam:|xdg-open/.test(launcherLine);
  const folderDir = tracking === "folder" || (tracking === "process" && handoff) ? installDirOf(game) : "";
  // A handoff launch can take minutes before the real game process exists (prefix rebuilds, Vulkan
  // shader processing), so its session opens when the game is actually detected — never counting the
  // wait as playtime — and then runs until the game process is gone.
  const watchForGame = Boolean(folderDir) && handoff;
  let sessionId = tracking === "none" || watchForGame ? null : launch.openSession(db, gameId, startedAt);
  const token = `${gameId}:${startedMs}`;
  let child;
  try {
    child = spawn(plan.command, plan.args, {
      cwd: plan.cwd,
      env: { ...process.env, ...plan.env, MSP_LAUNCH_TOKEN: token },
      detached: true, // own process group → stop can kill the tree; survives app quit
      stdio: "ignore",
    });
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
  } catch (error) {
    if (running.get(gameId) === entry) running.delete(gameId);
    if (sessionId) launch.discardSession(db, sessionId);
    const code = error && error.code;
    const message =
      code === "ENOENT"
        ? `Command not found: ${plan.command}`
        : code === "EACCES"
          ? `Permission denied: ${plan.command}`
          : error.message || String(error);
    const wrapped = new Error(message);
    wrapped.code = "MSP_LAUNCH";
    throw wrapped;
  }
  child.on("error", () => {}); // late spawn-pipe errors must not crash main

  entry.child = child;
  entry.pid = child.pid;
  entry.startedMs = startedMs;
  entry.sessionId = sessionId;
  entry.token = token;
  entry.folderDir = folderDir;
  entry.watchForGame = watchForGame;
  entry.pending = watchForGame; // handoff launch: waiting for the game process to show up

  if (sessionId) startHeartbeat(entry);
  // Late session start for handoff launches: the play clock begins at the first sighting of the game.
  const startSession = ms => {
    sessionId = launch.openSession(db, gameId, new Date(ms).toISOString());
    entry.sessionId = sessionId;
    entry.startedMs = ms;
    entry.pending = false;
    startHeartbeat(entry);
    broadcast({ gameId, name: entry.name || "", running: true, pid: entry.pid, startedAt: new Date(ms).toISOString(), pending: false, paused: false });
  };

  const finishEntry = (code, signal) => {
    if (entry.finished) return;
    entry.finished = true;
    releaseEntry(entry, db);
    broadcast({ gameId, name: entry.name || "", running: false, pid: entry.pid, code, signal });
    runGameScript(game.scripts?.postExit, { wait: false, game, plan });
    afterCloseWindow();
  };
  entry.finish = finishEntry; // stop() ends poll-only (handoff) entries directly

  child.once("exit", (code, signal) => {
    entry.childExit = { code, signal };
    if (entry.stopping) {
      finishEntry(code, signal);
      return;
    }
    if (watchForGame) return; // the folder watcher decides when a handoff launch ends
    // Folder tracking: keep the session alive while a process from the install folder is still
    // running (wrappers/launchers that exit after handing off to the real game binary).
    if (!folderDir) {
      finishEntry(code, signal);
      return;
    }
    const aliveNow = launch.folderProcessRunning(folderDir);
    // A wrapper that exits within seconds may hand off after it exits: allow a start-up window.
    // A native exe is the game itself — its exit ends the session even when it quit early.
    const fastWrapper = Date.now() - startedMs < FAST_WRAPPER_MS;
    // native and emulator are the game process itself — no hand-off window (a fast emulator stub must
    // return the button to Play immediately); other short wrappers may still hand off after exiting.
    if (!aliveNow && (plan.runner === "native" || plan.runner === "emulator" || !fastWrapper)) {
      finishEntry(code, signal);
      return;
    }
    const hardStop = Date.now() + FOLDER_MAX_MS;
    const until = Date.now() + FOLDER_GRACE_MS;
    let seenRunning = aliveNow;
    entry.folderPoll = setInterval(() => {
      try {
        const alive = launch.folderProcessRunning(folderDir);
        if (alive) {
          seenRunning = true;
        } else if (seenRunning || Date.now() > until) {
          finishEntry(code, signal);
          return;
        }
        if (Date.now() > hardStop) finishEntry(code, signal);
      } catch {
        finishEntry(code, signal);
      }
    }, FOLDER_POLL_MS);
  });

  if (watchForGame) {
    // Dynamic watcher for steam:// and xdg-open launches: wait as long as the game needs to appear
    // (prefix upgrade, Vulkan shader compile), start counting only on the first folder-process
    // sighting, then keep counting until that process disappears.
    let seen = false;
    const waitUntil = startedMs + FOLDER_WAIT_MS;
    const hardStop = startedMs + FOLDER_MAX_MS;
    entry.folderPoll = setInterval(() => {
      try {
        if (entry.stopping) {
          finishEntry(null, null);
          return;
        }
        const now = Date.now();
        const alive = launch.folderProcessRunning(folderDir);
        if (alive) {
          if (!seen) {
            seen = true;
            startSession(now);
          }
        } else if (seen) {
          const exit = entry.childExit || {};
          finishEntry(exit.code ?? null, exit.signal ?? null);
          return;
        } else if (now > waitUntil) {
          finishEntry(null, null); // gave up: the game never appeared
          return;
        }
        if (now > hardStop) finishEntry(null, null);
      } catch {
        finishEntry(null, null);
      }
    }, HANDOFF_POLL_MS);
  }

  broadcast({ gameId, name: entry.name || "", running: true, pid: entry.pid, startedAt, pending: Boolean(entry.pending), paused: false });
  runGameScript(game.scripts?.postLaunch, { wait: false, game, plan });
  afterLaunchWindow();
  return { gameId, pid: entry.pid, startedAt, runner: plan.runner };
}

function killGroup(pid, signal) {
  try {
    process.kill(-pid, signal); // detached child = process group leader
  } catch {}
  try {
    process.kill(pid, signal);
  } catch {}
}

/** Snapshot /proc and return every descendant of rootPid (root included). */
function snapshotTree(rootPid) {
  const table = [];
  let entries = [];
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return new Set([rootPid]);
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
      const parsed = launch.parseProcStat(stat);
      if (parsed) table.push(parsed);
    } catch {}
  }
  return launch.collectDescendants(table, rootPid);
}

function alivePid(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True when `pid`'s environment carries our per-launch token. */
function pidHasToken(pid, token) {
  if (!token || !(Number(pid) > 0)) return false;
  try {
    const needle = Buffer.from(`MSP_LAUNCH_TOKEN=${token}\0`);
    return fs.readFileSync(`/proc/${pid}/environ`).includes(needle);
  } catch {
    return false;
  }
}

/**
 * Pids whose environment carries our per-launch token. Proton/umu/wine spawn
 * through pressure-vessel (new sessions) and can spawn during shutdown; the
 * token finds every process that escaped the descendant snapshot.
 */
function pidsWithToken(token) {
  const out = [];
  if (!token) return out;
  let entries = [];
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    if (pidHasToken(pid, token)) out.push(pid);
  }
  return out;
}

function waitForExit(entry, timeoutMs) {
  return new Promise(resolve => {
    if (!entry.child || entry.child.exitCode !== null || entry.child.signalCode) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => resolve(false), timeoutMs);
    entry.child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function stop(_event, gameId) {
  const entry = running.get(gameId);
  if (!entry) return { stopped: false };
  entry.stopping = true;
  if (!entry.child) {
    // Still running the pre-launch script: abort it, play() sees `stopping` and cancels the launch
    if (entry.preChild) killGroup(entry.preChild.pid, "SIGTERM");
    return { stopped: true };
  }
  // Proton/umu games setsid() into their own process groups, so snapshot the
  // descendant tree BEFORE signalling; the per-launch env token catches
  // anything that spawns during shutdown or escapes the ppid chain.
  const tree = snapshotTree(entry.pid);
  const gather = () => {
    for (const pid of pidsWithToken(entry.token)) tree.add(pid);
    return [...tree].filter(alivePid);
  };
  for (let pid of gather()) killGroup(pid, "SIGTERM");
  let exited = await waitForExit(entry, STOP_GRACE_MS);
  let survivors = gather();
  if (!exited || survivors.length) {
    for (const pid of survivors) killGroup(pid, "SIGKILL");
    await waitForExit(entry, 1500);
    await new Promise(resolve => setTimeout(resolve, 150));
    survivors = gather();
    for (const pid of survivors) killGroup(pid, "SIGKILL");
  }
  // Handoff launches are watched through the folder poll (their wrapper child is already gone):
  // finish here so the Stop click clears the running state immediately.
  if (entry.watchForGame && typeof entry.finish === "function") entry.finish(null, null);
  return { stopped: true };
}

/**
 * Launcher quit ends the tracked session now, like Playnite/Game Scrobbler on app stop: the game
 * keeps running detached, but no heartbeat survives the process, so leaving the row open would
 * only settle it at the last heartbeat next launch and drop the minutes after it.
 */
function settleRunningSessions() {
  if (!running.size) return 0;
  let db = null;
  try {
    db = msp.getDb();
  } catch {
    db = null;
  }
  let settled = 0;
  for (const entry of [...running.values()]) {
    if (entry.finished) continue;
    entry.finished = true;
    entry.stopping = true;
    if (releaseEntry(entry, db)) settled += 1;
  }
  return settled;
}

function state() {
  const now = Date.now();
  return [...running.values()].map(entry => ({
    gameId: entry.gameId,
    name: entry.name || "",
    pid: entry.pid,
    startedAt: new Date(entry.startedMs).toISOString(),
    seconds: sessionSeconds(entry, now),
    pending: Boolean(entry.pending),
    paused: Boolean(entry.pausedAt),
  }));
}

/**
 * Toggle the playtime pause for every game with an open session. The games keep running; only
 * their playtime clocks stop/resume. Returns what changed so the shortcut handler can notify.
 */
function togglePlaytimePause() {
  const entries = [...running.values()].filter(
    entry => !entry.finished && !entry.stopping && entry.sessionId && !entry.pending
  );
  if (!entries.length) return { ok: true, paused: false, count: 0, reason: "no-session" };
  const now = Date.now();
  const shouldPause = entries.some(entry => !entry.manualPaused);
  let pausedForMs = 0;
  for (const entry of entries) {
    if (!shouldPause && entry.pausedAt) pausedForMs = Math.max(pausedForMs, now - entry.pausedAt);
    entry.manualPaused = shouldPause;
    syncPauseState(entry, now);
  }
  // report the clock state the sessions actually end up in (a focus-paused game stays frozen)
  const paused = entries.some(entry => Boolean(entry.pausedAt));
  for (const entry of entries) broadcastEntry(entry, now);
  return {
    ok: true,
    paused,
    count: entries.length,
    reason: "",
    gameName: entries.map(entry => entry.name || entry.gameId).join(", "),
    seconds: sessionSeconds(entries[0], now),
    pausedForMs,
  };
}

async function pickPath(options) {
  const owner = getDialogOwner();
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
}

function registerHandlers() {
  // Settle sessions left open by a crash or a quit mid-game (ended_at IS NULL)
  try {
    const recovered = launch.recoverOpenSessions(msp.getDb());
    if (recovered) console.log(`[msp-launch] closed ${recovered} interrupted session(s)`);
  } catch (error) {
    console.error("[msp-launch] session recovery failed:", error.message);
  }
  app.on("before-quit", settleRunningSessions);
  ensureFocusWatch();
  ipcMain.handle("msp:launch:play", play);
  ipcMain.handle("msp:launch:stop", stop);
  ipcMain.handle("msp:launch:state", state);
  ipcMain.handle("msp:launch:pickExecutable", () =>
    pickPath({ title: "Choose executable", properties: ["openFile"] })
  );
  ipcMain.handle("msp:launch:protons", () => launch.collectProtonBuilds());
  ipcMain.handle("msp:launch:checkTarget", (_event, file, base) =>
    launch.probeTarget(typeof file === "string" ? file : "", { cwd: typeof base === "string" ? base : "" })
  );
  ipcMain.handle("msp:launch:pickDirectory", () =>
    pickPath({ title: "Choose folder", properties: ["openDirectory"] })
  );
}

module.exports = { registerHandlers, settleRunningSessions, togglePlaytimePause, state, focusSupported };
