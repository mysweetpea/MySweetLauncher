/**
 * Electron glue for achievements (Phase 9):
 *  - in-process watcher: every 3 s stats the emulator achievement files of each
 *    matched library game (rebuilt every 60 s), parses changed files, merges
 *    unlocks into the DB and pushes `msp:achievements:unlocked` to the window,
 *  - metadata: keyless Steam schema fetch (steamcommunity.com/achievements/<appid>)
 *    cached in the achievements table,
 *  - IPC: `msp:achievements:{state,game,refresh,rescan,linkAppid}`.
 */

const { app, ipcMain, BrowserWindow, Notification, desktopCapturer, screen, dialog, nativeImage } = require("electron");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const msp = require("./msp");
const ach = require("./achievements");
const schemaState = require("./achievement-schema");
const consoleAch = require("./consoleAchievements");
const { activeOwnPrefixRoot, parsePrefixSets } = require("./prefixPaths");
const { resolveLaunchDirs, emulatorScanRoots } = require("./launch");
const overlay = require("./overlay-host");
const toastIcons = require("./toast-icons");
const { getMainWindow, isOverlayWindow } = require("./window-identity");

const TICK_MS = 3000;
const PLAN_TTL_MS = 60000;
const CATCH_UP_WINDOW_S = 180; // unlocks older than this are backfilled: toast still fires, screenshot is skipped
const BURST_BACKFILL_THRESHOLD = 4; // more old unlocks than this in one tick → one summary toast
const TOAST_DEDUPE_MS = 4000;

let plan = [];
let planAt = 0;
let timer = null;
let scanning = false;
const mtimeCache = new Map();
const recentToastKeys = new Map(); // dedupe rapid duplicate unlock events
const schemaDeferLogged = new Map(); // gameId -> last logged schema-gate reason

// -------------------------------------------------------------------- kv

function kvGet(key) {
  const row = msp.getDb().prepare("SELECT value FROM kv WHERE key = ?").get(key);
  return row ? row.value : null;
}

function kvSet(key, value) {
  msp.getDb()
    .prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, String(value));
}

function kvDelete(key) {
  msp.getDb().prepare("DELETE FROM kv WHERE key = ?").run(key);
}

const schemaKv = { get: kvGet, set: kvSet, remove: kvDelete };

function appidOverrideKey(gameId) {
  return ach.appidBindingKey(gameId);
}

/** Explicit appid binding (the "Link appid" flow and the Goldberg switch sharing one key). */
function setAppidOverride(gameId, appid) {
  const clean = String(appid).trim();
  if (!/^[0-9]+$/.test(clean)) throw new Error("Steam appid must be a number");
  const db = msp.getDb();
  // a stale appid pin would outrank the new binding in buildPlan()/resolveAppid(); clear it first
  // so a failure cannot leave the kv binding and the pin disagreeing
  const pinned = ach.readEmulatorOverride(db, gameId);
  if (pinned && pinned.appid && pinned.appid !== clean) {
    ach.writeEmulatorOverride(db, gameId, { emulator: pinned.emulator, statePath: pinned.statePath }, { checkStatePath: false });
  }
  kvSet(appidOverrideKey(gameId), clean);
  // the schema gate and the auto-refresh clock must follow the new appid, not the old one
  const prev = schemaState.readSchemaState(schemaKv, gameId);
  if (!prev || String(prev.appid || "") !== clean) {
    ach.resetAppidFetchClock(db, gameId);
    schemaState.markPending(schemaKv, gameId, { appid: clean });
  }
}

function toastIconOptions() {
  return {
    cacheDir: path.join(app.getPath("userData"), "achievement-icon-cache"),
    dataDir: msp.xdgDataDir(),
  };
}

/** Toast payload icon: local/cached data URL when available; kick off a background cache on miss. */
function resolvePayloadIcon(icon) {
  if (!icon) return "";
  const options = toastIconOptions();
  const resolved = toastIcons.resolveIconSync(icon, options);
  if (resolved === icon && /^https?:\/\//i.test(icon)) toastIcons.cacheIcon(icon, options).catch(() => {});
  return resolved;
}

async function warmGameIcons(db, gameId) {
  try {
    const rows = db
      .prepare("SELECT DISTINCT icon_unlocked, icon_locked FROM achievements WHERE game_id = ? LIMIT 200")
      .all(gameId);
    const icons = [];
    for (const row of rows) {
      if (row.icon_unlocked) icons.push(row.icon_unlocked);
      if (row.icon_locked) icons.push(row.icon_locked);
    }
    await toastIcons.warmIcons(icons, toastIconOptions());
  } catch {
    // icon cache is best-effort; remote URL still works as fallback
  }
}

/** Bound the refresh wait; the warm keeps running in the background after the budget expires. */
const WARM_ICON_BUDGET_MS = 1400;

async function warmGameIconsBounded(db, gameId) {
  let timer = null;
  try {
    await Promise.race([
      warmGameIcons(db, gameId),
      new Promise(resolve => {
        timer = setTimeout(resolve, WARM_ICON_BUDGET_MS);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function hasOfficialSchema(db, gameId) {
  return Boolean(db.prepare("SELECT 1 FROM achievements WHERE game_id = ? AND origin != '' LIMIT 1").get(gameId));
}

function hasSteamSchema(db, gameId) {
  return Boolean(db.prepare("SELECT 1 FROM achievements WHERE game_id = ? AND origin = 'steam' LIMIT 1").get(gameId));
}

/**
 * On a fresh import the watcher can see emulator state before the official Steam schema lands.
 * Defer state-file parsing per game until the schema state machine says the appid's schema is
 * ready/empty (or the bounded fallback deadline expires). The env kill switch bypasses this for
 * tests/ops; the UI Auto-fetch toggle does not bypass it (pending falls back after 5 minutes).
 */
function awaitingOfficialSchema(db, entry) {
  if (!entry || entry.retro || !entry.appid) return false;
  try {
    const meta = db.prepare("SELECT excluded FROM achievement_game_meta WHERE game_id = ?").get(entry.gameId);
    if (meta && meta.excluded) return false;
    const decision = schemaState.gate(schemaKv, {
      gameId: entry.gameId,
      appid: entry.appid,
      hasOfficialSchema: hasSteamSchema(db, entry.gameId),
      envDisabled: autoRefreshEnvDisabled(),
      metaAt: kvGet(`achievement_meta:${entry.gameId}`) || "",
      attemptAt: kvGet(`achievement_attempt:${entry.gameId}`) || "",
    });
    const previous = schemaDeferLogged.get(entry.gameId) || "";
    let next = "";
    if (decision.defer) next = decision.reason;
    else if (decision.reason === "fallback-timeout") next = "fallback";
    if (next && next !== previous) {
      console.log(`[achievements] schema gate ${entry.gameId} (${entry.name || "?"}): ${next}`);
    }
    if (next) schemaDeferLogged.set(entry.gameId, next);
    else schemaDeferLogged.delete(entry.gameId);
    return decision.defer;
  } catch {
    return false;
  }
}

const SHOTS_KEY = "achievement_screenshots"; // legacy single-setting key

const NOTIFY_DEFAULTS = {
  screenshots: true,
  sound: true,
  volume: 0.7,
  durationMs: 6200,
  maxStack: 4,
  corner: "bottom-right",
  completionToast: true,
  autoComplete: true,
  autoRefresh: true,
  shotDelaySec: 0,
};
const CORNERS = ["bottom-right", "bottom-left", "top-right", "top-left", "bottom-center"];

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function notifySettings() {
  const read = (key, fallback) => {
    const row = kvGet(key);
    return row === null || row === undefined ? fallback : row;
  };
  const bool = (key, fallback) => {
    const v = read(key, null);
    return v === null ? fallback : v === "1";
  };
  const corner = String(read("achievement_notify_corner", NOTIFY_DEFAULTS.corner));
  return {
    screenshots: kvGet(SHOTS_KEY) !== "0",
    sound: bool("achievement_notify_sound", NOTIFY_DEFAULTS.sound),
    volume: clampNumber(read("achievement_notify_volume", NOTIFY_DEFAULTS.volume), 0, 1, NOTIFY_DEFAULTS.volume),
    durationMs: Math.round(clampNumber(read("achievement_notify_duration_ms", NOTIFY_DEFAULTS.durationMs), 2000, 20000, NOTIFY_DEFAULTS.durationMs)),
    maxStack: Math.round(clampNumber(read("achievement_notify_max_stack", NOTIFY_DEFAULTS.maxStack), 1, 5, NOTIFY_DEFAULTS.maxStack)),
    corner: CORNERS.includes(corner) ? corner : NOTIFY_DEFAULTS.corner,
    completionToast: bool("achievement_notify_completion", NOTIFY_DEFAULTS.completionToast),
    autoComplete: bool("achievement_notify_autocomplete", NOTIFY_DEFAULTS.autoComplete),
    autoRefresh: bool("achievement_auto_refresh", NOTIFY_DEFAULTS.autoRefresh),
    shotDelaySec: clampNumber(read("achievement_notify_shot_delay", NOTIFY_DEFAULTS.shotDelaySec), 0, 15, NOTIFY_DEFAULTS.shotDelaySec),
  };
}

function setNotifySettings(patch = {}) {
  const set = (key, value) => kvSet(key, value);
  if (patch.screenshots !== undefined) set(SHOTS_KEY, patch.screenshots ? "1" : "0");
  if (patch.sound !== undefined) set("achievement_notify_sound", patch.sound ? "1" : "0");
  if (patch.volume !== undefined) set("achievement_notify_volume", clampNumber(patch.volume, 0, 1, NOTIFY_DEFAULTS.volume));
  if (patch.durationMs !== undefined) set("achievement_notify_duration_ms", Math.round(clampNumber(patch.durationMs, 2000, 20000, NOTIFY_DEFAULTS.durationMs)));
  if (patch.maxStack !== undefined) set("achievement_notify_max_stack", Math.round(clampNumber(patch.maxStack, 1, 5, NOTIFY_DEFAULTS.maxStack)));
  if (patch.corner !== undefined && CORNERS.includes(String(patch.corner))) set("achievement_notify_corner", String(patch.corner));
  if (patch.completionToast !== undefined) set("achievement_notify_completion", patch.completionToast ? "1" : "0");
  if (patch.autoComplete !== undefined) set("achievement_notify_autocomplete", patch.autoComplete ? "1" : "0");
  if (patch.autoRefresh !== undefined) set("achievement_auto_refresh", patch.autoRefresh ? "1" : "0");
  if (patch.shotDelaySec !== undefined) set("achievement_notify_shot_delay", clampNumber(patch.shotDelaySec, 0, 15, NOTIFY_DEFAULTS.shotDelaySec));
  const settings = notifySettings();
  if (patch.durationMs !== undefined || patch.maxStack !== undefined || patch.corner !== undefined) {
    overlay.applyPreferences(settings);
  }
  return settings;
}

function screenshotsEnabled() {
  return notifySettings().screenshots;
}

function shotName(value) {
  return (
    String(value || "")
      .replace(/[^A-Za-z0-9_.-]+/g, "_")
      .slice(0, 80) || "achievement"
  );
}

// A real full-screen PNG is hundreds of KB; a solid frame is ~1-2 KB.
// Treat tiny buffers as failed captures (Electron returns a black frame on some Wayland sessions).
const MIN_SHOT_BYTES = 8192;

function runGrim(binary) {
  return new Promise(resolve => {
    try {
      execFile(binary, ["-t", "png", "-"], { encoding: "buffer", timeout: 8000, maxBuffer: 96 * 1024 * 1024 }, (error, stdout) => {
        if (error || !stdout || stdout.length < MIN_SHOT_BYTES) resolve(null);
        else resolve(Buffer.from(stdout));
      });
    } catch {
      resolve(null);
    }
  });
}

/** Full-screen grab: grim on Wayland (wlr-screencopy), Electron desktopCapturer elsewhere. */
async function grabScreenPng() {
  if (process.platform === "linux" && process.env.WAYLAND_DISPLAY) {
    for (const binary of ["grim", "/usr/sbin/grim", "/usr/bin/grim"]) {
      const png = await runGrim(binary);
      if (png) return png;
    }
  }
  try {
    const display = screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) },
    });
    const source = sources.find(item => String(item.display_id) === String(display.id)) || sources[0];
    if (!source || !source.thumbnail || source.thumbnail.isEmpty()) return null;
    const png = source.thumbnail.toPNG();
    return png && png.length >= MIN_SHOT_BYTES ? png : null;
  } catch {
    return null;
  }
}

/**
 * Capture the screen when a fresh unlock is detected and store it next to the game
 * (PA-style unlock screenshot). Best effort: when no capture backend works the
 * unlock simply keeps no screenshot.
 */
async function captureUnlockShot(entry, apiName, options = {}) {
  const settings = notifySettings();
  if (!settings.screenshots) return "";
  const delayMs = options.delay ? Math.max(0, Number(settings.shotDelaySec) || 0) * 1000 : 0;
  if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
  if (!notifySettings().screenshots) return "";
  const png = await grabScreenPng();
  if (!png) return "";
  try {
    const dir = path.join(msp.xdgDataDir(), "achievement-shots", entry.gameId);
    fs.mkdirSync(dir, { recursive: true });
    const file = `${shotName(apiName)}-${Date.now()}.png`;
    fs.writeFileSync(path.join(dir, file), png);
    const uri = `msp-artwork://achshot/${entry.gameId}/${file}`;
    msp
      .getDb()
      .prepare("UPDATE achievements SET screenshot_path = ?, updated_at = ? WHERE game_id = ? AND api_name = ?")
      .run(uri, new Date().toISOString(), entry.gameId, apiName);
    return uri;
  } catch (error) {
    console.error("[achievements] unlock screenshot failed:", error.message);
    return "";
  }
}

// ------------------------------------------------------------------ plan

/** Steam appid the game itself claims — override, fetched meta, imported entry, or a Steam link. */
function expectedSteamAppid(db, gameId) {
  return ach.resolveBoundAppid(db, gameId);
}

function buildPlan() {
  const db = msp.getDb();
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.install_dir, lc.runner, lc.executable, lc.working_dir, lc.prefix, lc.prefix_sets
       FROM games g JOIN launch_configs lc ON lc.game_id = g.id
       WHERE lc.runner NOT IN ('emulator', 'steam')`
    )
    .all();
  const next = [];
  const homedir = os.homedir();
  for (const row of rows) {
    const { workDir, exeDir } = resolveLaunchDirs(
      { executable: row.executable || "", workingDir: row.working_dir || "", installDir: row.install_dir || "", runner: row.runner || "" },
      { homedir, requireExePath: true }
    );
    const { appDir, extraDirs } = emulatorScanRoots({ workDir, exeDir });
    if (!appDir || !fs.existsSync(appDir)) continue;
    let detected = null;
    try {
      detected = ach.detectEmulator(appDir, extraDirs);
    } catch {
      detected = null;
    }
    const expectedAppid = expectedSteamAppid(db, row.id);
    const override = ach.readEmulatorOverride(db, row.id);
    const detectedAppid = detected && detected.appid ? String(detected.appid) : "";
    const appid = (override && override.appid) || expectedAppid || detectedAppid;
    // effective family: a manual override replaces detection outright and drives every check below
    let emulator = "unknown";
    if (detected && detected.emulator) emulator = detected.emulator;
    else if (expectedAppid) emulator = "manual";
    if (override) emulator = override.emulator;
    // Ubisoft-only folders (Uplay emulators) carry no Steam appid at all; keep them watched so
    // their Uplay saves / LumaPlay registry get read (definitions still come from a Steam link
    // when one exists)
    const ubisoftOnly = ["uplay_r2", "uplay_r1", "lumaplay"].includes(emulator);
    if (!appid && !ubisoftOnly) continue;
    const prefix =
      row.prefix ||
      activeOwnPrefixRoot({
        prefixesDir: path.join(msp.xdgDataDir(), "prefixes"),
        gameId: row.id,
        launchConfig: { prefixSets: parsePrefixSets(row.prefix_sets) },
      });
    // Ubisoft emulator saves are keyed by Ubisoft product id, not Steam appid — pick this game's
    // folders by matching the achievement names it lists, or its numeric ids (the save keys are
    // the same <N> the schema api names end in), so a renamed/localised display name still matches.
    const uplayEmu = emulator === "uplay_r2" || emulator === "uplay_r1";
    let uplayDirs = [];
    if (uplayEmu) {
      const defs = db.prepare("SELECT api_name, name FROM achievements WHERE game_id = ?").all(row.id);
      uplayDirs = ach.uplaySaveDirs({
        prefix,
        names: defs.map(item => item.name),
        ids: defs
          .map(item => {
            const match = /_(\d+)$/.exec(item.api_name);
            return match ? match[1] : "";
          })
          .filter(Boolean),
      });
    }
    next.push({
      gameId: row.id,
      name: row.name,
      appDir,
      exeDir,
      appid,
      // A launch pointing at another game's exe (or a leftover crack) can advertise a different appid;
      // never read that emulator's achievements into this game. The product-id-matched Uplay emulators
      // (uplay_r2/uplay_r1) are exempt — their folders are picked by achievement match, not appid.
      // LumaPlay is NOT exempt: its registry state is appid-less and generic, so a mismatched appid
      // must still block it.
      emulatorMismatch:
        !(override && (override.appid || override.statePath)) &&
        !uplayEmu &&
        Boolean(expectedAppid && detectedAppid && expectedAppid !== detectedAppid),
      emulator,
      statePath: override ? override.statePath : "",
      prefix,
      uplayDirs,
      skidrow: emulator === "skidrow" && detected && detected.skidrow ? detected.skidrow : null,
    });
  }
  // Local console emulator trophies (RPCS3 / PS3): matched retro games are mirrored as hidden
  // library rows so achievements + completion share the same tables; plan entries carry the
  // trophy folder for the watcher.
  try {
    const retroDir = path.join(app.getPath("userData"), "retro");
    next.push(...consoleAch.retroPlan(db, { retroDir, home: os.homedir() }));
  } catch (error) {
    console.error("[achievements] retro trophy scan failed:", error.message);
  }
  plan = next;
  planAt = Date.now();
  return plan;
}

// ---------------------------------------------------------------- watcher

/** Map an achievement definition row onto the overlay/unlock payload (shared by watcher + manual paths). */
function unlockPayloadFromRow(row, { gameId, apiName, gameName }) {
  const rarity = ach.rarityBucket(row.rarity, row.rarity_label);
  return {
    gameId,
    gameName: gameName || "",
    apiName,
    name: row.name || apiName,
    description: row.description || "",
    icon: resolvePayloadIcon(row.icon_unlocked || row.icon_locked || ""),
    tone: rarity.tone,
    rarityRated: rarity.rated,
    rarityPct: rarity.measured ? rarity.pct : null,
  };
}

function wasUnlocked(db, gameId, apiName) {
  if (!apiName) return false;
  const row = db.prepare("SELECT unlocked_at FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName);
  return Boolean(row && row.unlocked_at);
}

/** Toast + chime for an unlock that did not come through the watcher (manual toggle, manual add/edit). */
function announceManualUnlock(db, gameId, apiName) {
  const row = db
    .prepare(
      `SELECT a.name, a.description, a.icon_unlocked, a.icon_locked, a.rarity, a.rarity_label, a.unlocked_at, g.name AS game_name
       FROM achievements a JOIN games g ON g.id = a.game_id
       WHERE a.game_id = ? AND a.api_name = ?`
    )
    .get(gameId, apiName);
  if (!row) return;
  emitUnlock({
    ...unlockPayloadFromRow(row, { gameId, apiName, gameName: row.game_name }),
    unlockedAt: row.unlocked_at || new Date().toISOString(),
    unlockTime: Math.floor(Date.now() / 1000),
  });
}

function emitUnlock(payload) {
  const now = Date.now();
  const dedupeKey = [
    payload.gameId || "",
    payload.kind || "achievement",
    payload.apiName || payload.name || "",
    payload.unlockedAt || "",
  ].join("|");
  const previous = recentToastKeys.get(dedupeKey);
  if (previous && now - previous < TOAST_DEDUPE_MS) return;
  recentToastKeys.set(dedupeKey, now);
  if (recentToastKeys.size > 200) {
    for (const [key, at] of recentToastKeys) if (now - at > 60000) recentToastKeys.delete(key);
  }
  const settings = notifySettings();
  const main = getMainWindow();
  // Launcher focused → the toast renders inside the launcher DOM (no always-on-top window). Any
  // other foreground app (a game) → the desktop overlay toast.
  const inLauncher = Boolean(main && !main.isDestroyed() && main.isVisible() && main.isFocused());
  const enriched = {
    ...payload,
    sound: settings.sound,
    volume: settings.volume,
    ms: settings.durationMs,
    corner: settings.corner,
    maxStack: settings.maxStack,
  };
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || isOverlayWindow(win)) continue;
    win.webContents.send("msp:achievements:unlocked", { ...enriched, inApp: inLauncher });
  }
  if (inLauncher) return;
  overlay.showToast(enriched, settings);
}

function showDesktopUnlock(payload) {
  try {
    if (!Notification.isSupported()) return;
    const options = {
      title: payload.eyebrow || (payload.kind === "completion" ? "Game completed" : "Achievement unlocked"),
      body: payload.gameName ? `${payload.name} — ${payload.gameName}` : payload.name,
      // Overlay toast failed to open: fall back to the OS chime, but still honour the mute setting.
      silent: payload.sound === false
    };
    if (payload.icon && payload.icon.startsWith("data:image/")) {
      const image = nativeImage.createFromDataURL(payload.icon);
      if (!image.isEmpty()) options.icon = image;
    }
    const notification = new Notification(options);
    notification.on("click", () => {
      const win = getMainWindow();
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    });
    notification.show();
  } catch (error) {
    console.error("[achievements] desktop notification failed:", error.message);
  }
}

function emitFreshUnlocks(db, entry, fresh, bucket) {
  let count = 0;
  const defStmt = db.prepare("SELECT name, description, icon_unlocked, icon_locked, rarity, rarity_label FROM achievements WHERE game_id = ? AND api_name = ?");
  const items = [];
  for (const unlock of fresh) {
    count += 1;
    const nowS = Math.floor(Date.now() / 1000);
    const recent = !unlock.unlockTime || Math.abs(nowS - unlock.unlockTime) <= CATCH_UP_WINDOW_S;
    const def = defStmt.get(entry.gameId, unlock.apiName) || {};
    bucket.push({ unlock, recent });
    if (recent) captureUnlockShot(entry, unlock.apiName, { delay: true }).catch(() => {});
    items.push({ unlock, recent, def });
  }
  const backfilled = items.filter(item => !item.recent);
  // Fresh imports can backfill dozens of old unlocks from a save file. Rather than flooding the
  // toast stack (and queue-overflowing it), collapse the backfilled portion into one summary
  // when it is large; genuinely recent unlocks (even in the same tick) still toast individually.
  const summarizeBackfill = backfilled.length > BURST_BACKFILL_THRESHOLD;
  if (summarizeBackfill) {
    const first = backfilled[0];
    const def = first.def || {};
    const now = Math.floor(Date.now() / 1000);
    emitUnlock({
      gameId: entry.gameId,
      gameName: entry.name,
      apiName: "__backfill_burst__",
      eyebrow: "Achievements unlocked",
      name: `${backfilled.length} achievements unlocked`,
      description: "Backfilled from your save",
      icon: resolvePayloadIcon(def.icon_unlocked || def.icon_locked || ""),
      tone: "common",
      rarityRated: false,
      rarityPct: null,
      unlockedAt: first.unlock.unlockedAt || new Date().toISOString(),
      unlockTime: now,
    });
  }
  for (const item of items) {
    if (summarizeBackfill && !item.recent) continue;
    const nowS = Math.floor(Date.now() / 1000);
    emitUnlock({
      ...unlockPayloadFromRow(item.def, { gameId: entry.gameId, apiName: item.unlock.apiName, gameName: entry.name }),
      unlockedAt: item.unlock.unlockedAt,
      unlockTime: item.unlock.unlockTime || nowS,
    });
  }
  return count;
}

function tick({ force = false } = {}) {
  if (scanning) return { scanned: 0, unlocked: 0, at: Date.now() };
  scanning = true;
  try {
    if (force || Date.now() - planAt > PLAN_TTL_MS) buildPlan();
    const db = msp.getDb();
    const home = os.homedir();
    let unlockedNow = 0;
    for (const entry of plan) {
      // One bad game must never stop the rest of the scan from recording unlocks.
      let stateFiles = [];
      try {
        const wasCompleted = ach.achievementCompletion(db, entry.gameId).completed;
        const freshThisGame = [];
        if (entry.retro) {
          let set = null;
          try {
            set = consoleAch.readRpcs3Set(entry.trophyFolder, { force });
          } catch {
            set = null;
          }
          if (set) {
            const sigKey = `retro:${entry.gameId}`;
            // A pruned + re-matched retro game gets a fresh `games` row (achievements cascade),
            // so re-seed when the DB holds no rows even if the trophy files never changed.
            const changed = mtimeCache.get(sigKey) !== set.signature;
            if (force || changed || ach.achievementCounts(db, entry.gameId).total === 0) {
              mtimeCache.set(sigKey, set.signature);
              ach.upsertDefinitions(db, entry.gameId, set.definitions, "rpcs3");
              const fresh = ach.recordUnlocks(db, entry.gameId, set.states, "rpcs3");
              unlockedNow += emitFreshUnlocks(db, entry, fresh, freshThisGame);
            }
          }
        }
        const deferUntilSchema = awaitingOfficialSchema(db, entry);
        stateFiles =
          entry.retro || entry.emulatorMismatch || deferUntilSchema
            ? []
            : ach.stateFiles({
                prefix: entry.prefix,
                home,
                appid: entry.appid,
                gameDir: entry.appDir,
                exeDir: entry.exeDir,
                uplayDirs: entry.uplayDirs,
                emulator: entry.emulator,
                skidrow: entry.skidrow || null,
              });
        // a pinned state file needs a known appid: without one the schema gate is bypassed and
        // unknown api names would become ghost unlock rows
        if (entry.statePath && entry.appid && !deferUntilSchema) {
          const overrideFile = path.resolve(entry.statePath);
          if (!stateFiles.some(file => path.resolve(file.path) === overrideFile)) {
            stateFiles.push({ path: overrideFile, kind: entry.emulator });
          }
        }
        for (const file of stateFiles) {
          let stat;
          try {
            stat = fs.statSync(file.path);
          } catch {
            continue;
          }
          if (!force && mtimeCache.get(file.path) === stat.mtimeMs) continue;
          mtimeCache.set(file.path, stat.mtimeMs);
          let states = [];
          try {
            states = ach.parseStateFile(file.path);
          } catch {
            continue;
          }
          const fresh = ach.recordUnlocks(db, entry.gameId, states, file.kind);
          unlockedNow += emitFreshUnlocks(db, entry, fresh, freshThisGame);
        }
        if (freshThisGame.length) {
          const completion = ach.achievementCompletion(db, entry.gameId);
          if (!wasCompleted && completion.completed) {
            const settings = notifySettings();
            let statusLocked = false;
            try {
              const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(`manual:${entry.gameId}`);
              statusLocked = Boolean(row && JSON.parse(row.value || "{}").fields?.status);
            } catch {
              statusLocked = false;
            }
            // Never auto-complete from a partial schema: on a fresh import the watcher can record
            // emulator unlock rows seconds before the official Steam definitions land, and an
            // unlock-only table (1/1, 34/34) would falsely mark the game Completed.
            if (settings.autoComplete && !statusLocked && hasOfficialSchema(db, entry.gameId)) {
              const completedStatus = db.prepare("SELECT id FROM completion_statuses WHERE lower(name) = 'completed' LIMIT 1").get();
              if (completedStatus) {
                db.prepare(
                  `UPDATE games SET completion_status_id = ?, updated_at = ?
                   WHERE id = ? AND (completion_status_id IS NULL OR completion_status_id IN
                     (SELECT id FROM completion_statuses WHERE lower(name) IN ('not played', 'plan to play', 'playing')))`
                ).run(completedStatus.id, new Date().toISOString(), entry.gameId);
              }
            }
            if (settings.completionToast) {
              emitUnlock({
                gameId: entry.gameId,
                gameName: entry.name,
                apiName: "__completion__",
                kind: "completion",
                name: completion.total > 0 ? `All ${completion.total} achievements unlocked` : "Game completed",
                description: "Game completed",
                icon: "",
                tone: "completion",
                unlockedAt: new Date().toISOString(),
                unlockTime: Math.floor(Date.now() / 1000),
              });
            }
            const last = freshThisGame[freshThisGame.length - 1];
            if (last && !last.recent) captureUnlockShot(entry, last.unlock.apiName, { delay: true }).catch(() => {});
          }
        }
      } catch (error) {
        // Drop this game's cached mtimes/signatures so a transient failure is retried next tick.
        try {
          mtimeCache.delete(`retro:${entry.gameId}`);
          for (const file of stateFiles) mtimeCache.delete(file.path);
        } catch {
          // best effort — the forced rescan still recovers
        }
        console.error(`[achievements] tick failed for ${entry.name || entry.gameId}: ${error?.message ?? String(error)}`);
      }
    }
    // VG-04: GOG achievements from Heroic's cache (Ubisoft/local stores are Phase 12 store-account providers)
    try {
      ach.mergeHeroicGog(db);
    } catch (error) {
      console.error("[achievements] GOG cache merge failed:", error.message);
    }
    return { scanned: plan.length, unlocked: unlockedNow, at: Date.now() };
  } finally {
    scanning = false;
  }
}

function startWatcher() {
  if (timer) return;
  timer = setInterval(() => {
    try {
      tick();
    } catch (error) {
      console.error("[achievements] watcher tick failed:", error.message);
    }
  }, TICK_MS);
  timer.unref?.();
  setTimeout(() => {
    try {
      tick({ force: true });
    } catch (error) {
      console.error("[achievements] initial scan failed:", error.message);
    }
  }, 1500).unref?.();
}

function stopWatcher() {
  if (timer) clearInterval(timer);
  timer = null;
}

// ------------------------------------------------------------- view/state

function summaryOf(games) {
  return {
    games: games.length,
    total: games.reduce((sum, g) => sum + g.total, 0),
    unlocked: games.reduce((sum, g) => sum + g.unlocked, 0),
  };
}

function recentUnlocks(db, limit = 12) {
  return db
    .prepare(
      `SELECT a.game_id, g.name AS game_name, a.api_name, a.name, a.icon_unlocked, a.icon_locked, a.unlocked_at, a.rarity, a.rarity_label, a.trophy_type
       FROM achievements a JOIN games g ON g.id = a.game_id
       WHERE a.unlocked_at IS NOT NULL AND a.filtered = 0
       ORDER BY a.unlocked_at DESC LIMIT ?`
    )
    .all(limit)
    .map(row => ({
      gameId: row.game_id,
      gameName: row.game_name,
      apiName: row.api_name,
      name: row.name || row.api_name,
      icon: row.icon_unlocked || row.icon_locked || "",
      unlockedAt: row.unlocked_at,
      rarity: row.rarity,
      rarityLabel: row.rarity_label || "",
      trophyType: row.trophy_type || "",
    }));
}

function state() {
  if (Date.now() - planAt > PLAN_TTL_MS) buildPlan();
  const db = msp.getDb();
  const hub = ach.hubSummary(db);
  const byGame = new Map(hub.map(row => [row.gameId, row]));
  const iconMeta = new Map(
    db
      .prepare(
        `SELECT m.game_id AS gameId, g.updated_at AS updatedAt
         FROM media m JOIN games g ON g.id = m.game_id
         WHERE m.kind = 'icon'`
      )
      .all()
      .map(row => [row.gameId, row.updatedAt || ""])
  );
  const games = [];
  for (const entry of plan) {
    const row = byGame.get(entry.gameId) || { total: 0, unlocked: 0, lastUnlockedAt: null, playtimeSeconds: 0, completion: null };
    const completion = row.completion || { total: 0, unlocked: 0, percent: 0, completed: false, badge: "" };
    games.push({
      gameId: entry.gameId,
      name: entry.name,
      appid: entry.appid,
      emulator: entry.emulator,
      emulatorLabel: emulatorLabel(entry.emulator),
      emulatorMismatch: Boolean(entry.emulatorMismatch),
      watched: true,
      retro: Boolean(entry.retro),
      total: row.total,
      unlocked: row.unlocked,
      percent: completion.percent,
      completed: completion.completed,
      badge: completion.badge,
      lastUnlockedAt: row.lastUnlockedAt,
      playtimeSeconds: row.playtimeSeconds,
      icon: iconMeta.has(entry.gameId),
      updatedAt: iconMeta.get(entry.gameId) || "",
    });
    byGame.delete(entry.gameId);
  }
  for (const row of byGame.values()) {
    const resolved = resolveAppid(db, row.gameId);
    const completion = row.completion || { total: 0, unlocked: 0, percent: 0, completed: false, badge: "" };
    games.push({
      gameId: row.gameId,
      name: row.name,
      appid: resolved.appid,
      emulator: resolved.emulator,
      emulatorLabel: emulatorLabel(resolved.emulator),
      watched: false,
      retro: String(row.gameId).startsWith(consoleAch.RETRO_ID_PREFIX),
      total: row.total,
      unlocked: row.unlocked,
      percent: completion.percent,
      completed: completion.completed,
      badge: completion.badge,
      lastUnlockedAt: row.lastUnlockedAt,
      playtimeSeconds: row.playtimeSeconds,
      icon: iconMeta.has(row.gameId),
      updatedAt: iconMeta.get(row.gameId) || "",
    });
  }
  games.sort((a, b) => {
    if (Boolean(a.lastUnlockedAt) !== Boolean(b.lastUnlockedAt)) return a.lastUnlockedAt ? -1 : 1;
    if (a.lastUnlockedAt && b.lastUnlockedAt && a.lastUnlockedAt !== b.lastUnlockedAt) return a.lastUnlockedAt < b.lastUnlockedAt ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
  const recent = recentUnlocks(db);
  return {
    games,
    recent,
    summary: summaryOf(games),
    stats: ach.achievementStats(db),
    settings: notifySettings(),
    autoRefreshDisabled: autoRefreshEnvDisabled(),
    watcher: { running: Boolean(timer), intervalMs: TICK_MS, lastPlanAt: planAt },
  };
}

/** Data for the overlay menu: running sessions plus the current game's achievements. */
function overlayMenuData() {
  const db = msp.getDb();
  let sessions = [];
  try {
    const launch = require("./launch-ipc");
    sessions = (launch.state() || []).map(session => ({ ...session }));
  } catch (error) {
    console.error("[overlay] menu sessions failed:", error?.message ?? String(error));
  }
  let current = null;
  const active = sessions.filter(session => !session.pending);
  const latest = (active.length ? active : sessions)
    .slice()
    .sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0))[0];
  if (latest) {
    try {
      const detail = gameDetail(latest.gameId);
      const completion = detail.completion;
      current = {
        gameId: latest.gameId,
        name: detail.name,
        counts: { total: completion.total || 0, unlocked: completion.unlocked || 0 },
        items: detail.items
          .filter(item => !item.filtered)
          .map(item => {
            const unlocked = Boolean(item.unlockedAt);
            return {
              apiName: item.apiName,
              name: item.name,
              hidden: Boolean(item.hidden),
              icon: unlocked ? item.iconUnlocked || item.iconLocked || "" : item.iconLocked || item.iconUnlocked || "",
              unlockedAt: item.unlockedAt || null,
              rarity: item.rarity,
              rarityLabel: item.rarityLabel || "",
            };
          }),
      };
    } catch (error) {
      current = null;
      console.error("[overlay] menu game achievements failed:", error?.message ?? String(error));
    }
  }
  return {
    sessions,
    current,
    recent: recentUnlocks(db),
  };
}

function listShots() {
  return msp
    .getDb()
    .prepare(
      `SELECT a.game_id, g.name AS game_name, a.api_name, a.name, a.icon_unlocked, a.icon_locked, a.unlocked_at, a.screenshot_path
       FROM achievements a JOIN games g ON g.id = a.game_id
       WHERE a.screenshot_path != ''
       ORDER BY a.unlocked_at DESC LIMIT 300`
    )
    .all()
    .map(row => ({
      gameId: row.game_id,
      gameName: row.game_name,
      apiName: row.api_name,
      name: row.name || row.api_name,
      icon: row.icon_unlocked || row.icon_locked || "",
      unlockedAt: row.unlocked_at,
      screenshot: row.screenshot_path,
    }));
}

/** Human label for an emulator id; an empty id stays empty (untracked rows show no suffix). */
function emulatorLabel(id) {
  return id ? ach.emulatorInfo(id).label : "";
}

function resolveAppid(db, gameId) {
  if (Date.now() - planAt > PLAN_TTL_MS) buildPlan();
  const entry = plan.find(item => item.gameId === gameId) || null;
  const meta = ach.getAchievementMeta(db, gameId);
  const emulatorOverride = ach.readEmulatorOverride(db, gameId);
  const overrideRaw = String(kvGet(appidOverrideKey(gameId)) || "").trim();
  const override = /^\d+$/.test(overrideRaw) ? overrideRaw : "";
  const metaAppid = meta.provider === "steam" && /^\d+$/.test(String(meta.sourceId || "")) ? String(meta.sourceId) : "";
  const externalRow = db
    .prepare("SELECT external_id FROM external_entries WHERE game_id = ? AND source = 'steam' LIMIT 1")
    .get(gameId);
  const external = externalRow && /^\d+$/.test(String(externalRow.external_id || "")) ? String(externalRow.external_id) : "";
  let linkAppid = "";
  for (const row of db.prepare("SELECT url FROM game_links WHERE game_id = ?").all(gameId)) {
    const match = /(?:steamcommunity\.com|store\.steampowered\.com)\/app\/(\d+)/.exec(String(row.url || ""));
    if (match) {
      linkAppid = match[1];
      break;
    }
  }
  const pinnedFamily = emulatorOverride ? emulatorOverride.emulator : "";
  const boundAppid = ach.resolveBoundAppid(db, gameId);
  let appid = entry ? entry.appid : (emulatorOverride && emulatorOverride.appid) || boundAppid;
  let emulator = entry ? entry.emulator : pinnedFamily;
  if (appid && !entry) {
    if (metaAppid && appid === metaAppid) emulator = pinnedFamily || "linked";
    else if ((external && appid === external) || (linkAppid && appid === linkAppid)) emulator = pinnedFamily || "steam";
  }
  // Classify where the appid came from: only explicit bindings may drive store metadata;
  // "detected" means the watcher read steam_appid.txt/ini out of the executable's folder.
  let appidSource = "";
  if (appid) {
    if (emulatorOverride && emulatorOverride.appid && appid === emulatorOverride.appid) appidSource = "override";
    else if (override && appid === override) appidSource = "override";
    else if (metaAppid && appid === metaAppid) appidSource = "meta";
    else if (external && appid === external) appidSource = "import";
    else if (linkAppid && appid === linkAppid) appidSource = "link";
    else appidSource = "detected";
  }
  return { entry, appid, emulator, meta, appidSource };
}

function gameDetail(gameId) {
  const db = msp.getDb();
  const game = db.prepare("SELECT id, name FROM games WHERE id = ?").get(gameId);
  if (!game) throw new Error("Game not found");
  const resolved = resolveAppid(db, gameId);
  const retro = Boolean(resolved.entry && resolved.entry.retro) || String(gameId).startsWith(consoleAch.RETRO_ID_PREFIX);
  const items = ach.getGameAchievements(db, gameId);
  const counts = ach.achievementCounts(db, gameId);
  return {
    gameId,
    name: game.name,
    appid: resolved.appid,
    appidSource: resolved.appidSource,
    emulator: resolved.emulator,
    emulatorLabel: emulatorLabel(resolved.emulator),
    emulatorMismatch: Boolean(resolved.entry && resolved.entry.emulatorMismatch),
    watched: Boolean(resolved.entry),
    retro,
    meta: resolved.meta,
    metaAt: kvGet(`achievement_meta:${gameId}`) || null,
    counts,
    completion: ach.achievementCompletion(db, gameId),
    items,
  };
}

async function refresh(gameId, appid) {
  const db = msp.getDb();
  const retro = String(gameId).startsWith(consoleAch.RETRO_ID_PREFIX) || plan.some(entry => entry.gameId === gameId && entry.retro);
  if (retro) {
    tick({ force: true });
    return gameDetail(gameId);
  }
  if (appid !== undefined && appid !== null && String(appid).trim() !== "") {
    const clean = String(appid).trim();
    setAppidOverride(gameId, clean);
    ach.setAchievementMeta(db, gameId, { provider: "steam", sourceId: clean, excluded: false });
    planAt = 0; // rebuild plan with the override
  }
  const detail = gameDetail(gameId);
  if (detail.meta && detail.meta.excluded) throw new Error("This game is excluded from achievement refresh");
  if (!detail.appid) throw new Error("No Steam appid for this game yet — link one first (Link appid)");
  const schemaAppid = String(detail.appid);
  let parsed;
  try {
    parsed = await ach.fetchSteamSchema(schemaAppid);
  } catch (error) {
    // A page that answers but has no schema means the game has no achievements — mark it
    // fetched (so auto refresh does not retry it every boot); network errors still throw.
    if (/did not contain a schema|answered HTTP 404/.test(String(error.message || error))) {
      parsed = { achievements: [] };
    } else {
      schemaState.recordFailure(schemaKv, gameId, { appid: schemaAppid, error: error.message || String(error) });
      throw error;
    }
  }
  ach.upsertDefinitions(db, gameId, parsed.achievements, "steam");
  schemaState.recordSuccess(schemaKv, gameId, { appid: schemaAppid, empty: parsed.achievements.length === 0 });
  kvSet(`achievement_meta:${gameId}`, new Date().toISOString());
  kvDelete(`achievement_attempt:${gameId}`);
  try {
    const goldberg = require("./goldberg");
    const gameRow = require("./library").getGame(db, gameId);
    const cfg = gameRow && gameRow.launchConfig;
    if (cfg && parsed.achievements.length && cfg.runner !== "steam") {
      const { exePath } = require("./launch").resolveLaunchDirs(
        { ...cfg, installDir: gameRow.installDir || "" },
        { homedir: os.homedir(), requireExePath: true }
      );
      const dir = exePath ? path.dirname(exePath) : "";
      if (
        dir &&
        (goldberg.isLoaderName(path.basename(String(cfg.executable || ""))) ||
          (goldberg.standaloneApiInstalled(dir) &&
            goldberg.backupOwnedBy(goldberg.readBackupManifest(dir), gameId)))
      ) {
        const defs = db
          .prepare("SELECT api_name, name, description, hidden FROM achievements WHERE game_id = ? ORDER BY sort_order, id")
          .all(gameId);
        // schema-only sync: steam_appid.txt belongs to ColdClientLoader.ini and background refreshes
        // must not create or alter switch backup manifests. Standalone manifests may target a UE Steamworks folder.
        const mf = goldberg.readBackupManifest(dir);
        const targetHint = mf && Array.isArray(mf.files)
          ? mf.files.find(e => e && e.dir && e.path === "steam_settings/achievements.json")
          : null;
        goldberg.writeSteamSettings({
          gameDir: path.dirname(exePath),
          ...(targetHint ? { targetDir: targetHint.dir } : {}),
          appid: "",
          achievements: defs,
          update: true,
          backup: false,
        });
      }
    }
  } catch {
    // best effort — schema refresh itself already succeeded
  }
  await warmGameIconsBounded(db, gameId);
  tick({ force: true });
  return gameDetail(gameId);
}

// ------------------------------------------------------------- auto refresh (boot + imports)

const AUTO_REFRESH_TTL_MS = 7 * 24 * 3600 * 1000;
let autoRefreshTimer = null;
let autoRefreshRunning = false;
let autoRefreshQueued = false;

function autoRefreshEnvDisabled() {
  return process.env.MSP_DISABLE_AUTO_ACH === "1";
}

function autoRefreshEnabled() {
  return !autoRefreshEnvDisabled() && notifySettings().autoRefresh !== false;
}

/** Refresh every game that has never been fetched or whose schema is older than a week. */
async function refreshStale() {
  if (!autoRefreshEnabled()) return { skipped: true, due: 0, refreshed: 0, failed: 0 };
  if (autoRefreshRunning) {
    autoRefreshQueued = true;
    return { skipped: true, due: 0, refreshed: 0, failed: 0 };
  }
  autoRefreshRunning = true;
  const db = msp.getDb();
  const result = { due: 0, refreshed: 0, failed: 0 };
  let nextRetryAt = 0;
  try {
    const rows = db.prepare("SELECT id FROM games ORDER BY created_at DESC").all();
    for (const row of rows) {
      if (!autoRefreshEnabled()) break; // turned off mid-run (or env gate): stop fetching
      let detail;
      try {
        detail = gameDetail(row.id);
      } catch {
        continue;
      }
      if (!detail.appid || (detail.meta && detail.meta.excluded)) continue;
      const fetchedAt = detail.metaAt ? Date.parse(detail.metaAt) : 0;
      if (fetchedAt && Date.now() - fetchedAt < AUTO_REFRESH_TTL_MS) continue;
      const state = schemaState.readSchemaState(schemaKv, row.id);
      const scheduledNextAt = state ? Number(state.nextAt) || 0 : 0;
      if (scheduledNextAt > Date.now()) {
        nextRetryAt = nextRetryAt ? Math.min(nextRetryAt, scheduledNextAt) : scheduledNextAt;
        continue;
      }
      result.due += 1;
      try {
        await refresh(row.id);
        result.refreshed += 1;
      } catch (error) {
        result.failed += 1;
        let failedState = schemaState.readSchemaState(schemaKv, row.id);
        if (!failedState || !Number(failedState.nextAt)) {
          failedState = schemaState.recordFailure(schemaKv, row.id, {
            appid: detail.appid,
            error: error && error.message ? error.message : String(error),
          });
        }
        if (failedState && Number(failedState.nextAt)) {
          const at = Number(failedState.nextAt);
          nextRetryAt = nextRetryAt ? Math.min(nextRetryAt, at) : at;
        }
        console.error(`[achievements] auto refresh failed for ${row.id}:`, String(error.message || error));
      }
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  } finally {
    autoRefreshRunning = false;
  }
  if (result.due) console.log(`[achievements] auto refresh: ${result.refreshed}/${result.due} refreshed, ${result.failed} failed`);
  if (autoRefreshQueued) {
    autoRefreshQueued = false;
    scheduleAutoRefresh("queued", 800);
  } else if (nextRetryAt && autoRefreshEnabled()) {
    scheduleAutoRefresh("schema-retry", Math.max(500, nextRetryAt - Date.now()));
  }
  return result;
}

/** Debounced background refresh — called on boot and after any library import. */
function scheduleAutoRefresh(reason = "auto", delayMs = 4000) {
  if (!autoRefreshEnabled()) return;
  if (autoRefreshTimer) clearTimeout(autoRefreshTimer);
  autoRefreshTimer = setTimeout(() => {
    autoRefreshTimer = null;
    if (autoRefreshRunning) {
      autoRefreshQueued = true;
      return;
    }
    refreshStale().catch(error => console.error(`[achievements] auto refresh (${reason}) failed:`, String(error.message || error)));
  }, delayMs);
  autoRefreshTimer.unref?.();
}

/** Bulk Steam refresh for every game with a resolvable appid (skips excluded games). */
async function refreshAll() {
  const db = msp.getDb();
  const rows = db.prepare("SELECT id, name FROM games ORDER BY name COLLATE NOCASE").all();
  const result = { total: 0, refreshed: 0, skipped: 0, failed: [] };
  for (const row of rows) {
    const detail = gameDetail(row.id);
    if (!detail.appid || (detail.meta && detail.meta.excluded)) {
      result.skipped += 1;
      continue;
    }
    result.total += 1;
    try {
      await refresh(row.id);
      result.refreshed += 1;
    } catch (error) {
      result.failed.push({ gameId: row.id, name: row.name, error: String(error.message || error) });
    }
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  return result;
}

function registerHandlers() {
  overlay.initOverlayHost({ fallbackNotification: showDesktopUnlock });
  ipcMain.handle("msp:achievements:state", () => state());
  ipcMain.handle("overlay:menu-data", () => overlayMenuData());
  ipcMain.handle("msp:achievements:game", (_event, gameId) => gameDetail(gameId));
  ipcMain.handle("msp:achievements:refresh", (_event, payload = {}) => refresh(payload.gameId, payload.appid));
  ipcMain.handle("msp:achievements:rescan", () => tick({ force: true }));
  ipcMain.handle("msp:achievements:linkAppid", (_event, payload = {}) => refresh(payload.gameId, payload.appid));
  ipcMain.handle("msp:achievements:save", (_event, payload = {}) => {
    const db = msp.getDb();
    const target = payload.achievement || payload;
    const unlockedBefore = wasUnlocked(db, payload.gameId, target.apiName);
    const res = ach.saveAchievement(db, payload.gameId, target);
    if (wasUnlocked(db, payload.gameId, res.apiName) && !unlockedBefore) {
      announceManualUnlock(db, payload.gameId, res.apiName);
    }
    return { ...gameDetail(payload.gameId), saved: res };
  });
  ipcMain.handle("msp:achievements:delete", (_event, payload = {}) => {
    ach.deleteAchievement(msp.getDb(), payload.gameId, payload.apiName);
    return gameDetail(payload.gameId);
  });
  ipcMain.handle("msp:achievements:unlock", (_event, payload = {}) => {
    const db = msp.getDb();
    const wasAlreadyUnlocked = wasUnlocked(db, payload.gameId, payload.apiName);
    ach.setAchievementUnlock(db, payload.gameId, payload.apiName, { unlocked: payload.unlocked, time: payload.time });
    if (payload.unlocked && !wasAlreadyUnlocked) {
      announceManualUnlock(db, payload.gameId, payload.apiName);
    }
    return gameDetail(payload.gameId);
  });
  ipcMain.handle("msp:achievements:reorder", (_event, payload = {}) => {
    ach.reorderAchievements(msp.getDb(), payload.gameId, payload.order || []);
    return gameDetail(payload.gameId);
  });
  ipcMain.handle("msp:achievements:meta", (_event, payload = {}) => {
    const db = msp.getDb();
    ach.setAchievementMeta(db, payload.gameId, { provider: payload.provider, sourceId: payload.sourceId, excluded: payload.excluded });
    planAt = 0;
    return gameDetail(payload.gameId);
  });
  ipcMain.handle("msp:achievements:refreshAll", () => refreshAll());
  ipcMain.handle("msp:achievements:screenshots", (_event, enabled) => {
    kvSet(SHOTS_KEY, enabled ? "1" : "0");
    return { screenshots: screenshotsEnabled() };
  });
  ipcMain.handle("msp:achievements:settings", (_event, patch = {}) => {
    const before = notifySettings().autoRefresh;
    const settings = setNotifySettings(patch || {});
    const changed = Boolean(patch && patch.autoRefresh !== undefined && settings.autoRefresh !== before);
    if (!settings.autoRefresh) {
      if (autoRefreshTimer) {
        clearTimeout(autoRefreshTimer);
        autoRefreshTimer = null;
      }
    } else if (changed) {
      scheduleAutoRefresh("settings", 800);
    }
    return settings;
  });
  ipcMain.handle("msp:achievements:testToast", () => {
    emitUnlock({
      gameId: "",
      gameName: "MySweetLauncher",
      apiName: "__test__",
      name: "Test achievement unlocked",
      icon: "",
      tone: "rare",
      rarityRated: true,
      rarityPct: 1.6,
      unlockedAt: new Date().toISOString(),
      unlockTime: Math.floor(Date.now() / 1000),
    });
    return { ok: true };
  });
  ipcMain.handle("msp:achievements:shots", () => listShots());
  ipcMain.handle("msp:achievements:exportCsv", async (_event, gameId) => {
    const db = msp.getDb();
    const game = db.prepare("SELECT id, name FROM games WHERE id = ?").get(gameId);
    if (!game) throw new Error("Game not found");
    const name = String(game.name || "achievements").replace(/[^A-Za-z0-9_.-]+/g, "_").slice(0, 60) || "achievements";
    const picked = await dialog.showSaveDialog({ title: "Export achievements CSV", defaultPath: `${name}-achievements.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    const text = ach.achievementsToCsv(db, gameId);
    fs.writeFileSync(picked.filePath, text, "utf8");
    const rows = db.prepare("SELECT COUNT(*) AS n FROM achievements WHERE game_id = ?").get(gameId).n;
    return { canceled: false, path: picked.filePath, rows: Number(rows) || 0 };
  });
  ipcMain.handle("msp:achievements:importCsv", async (_event, gameId) => {
    const db = msp.getDb();
    const picked = await dialog.showOpenDialog({ title: "Import achievements CSV", properties: ["openFile"], filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) return { canceled: true };
    const text = fs.readFileSync(picked.filePaths[0], "utf8");
    const result = ach.importAchievementsCsv(db, gameId, text);
    planAt = 0;
    return { canceled: false, ...result, detail: gameDetail(gameId) };
  });
  startWatcher();
  scheduleAutoRefresh("boot", 5000);
  const autoInterval = setInterval(() => {
    refreshStale().catch(() => {});
  }, 6 * 3600 * 1000);
  autoInterval.unref?.();
  app.on("will-quit", stopWatcher);
}

/** Drop the cached watcher plan so resolveAppid()/gameDetail() rebuild it with fresh kv state. */
function invalidatePlan() {
  planAt = 0;
}

module.exports = {
  invalidatePlan,
  registerHandlers,
  tick,
  state,
  gameDetail,
  refresh,
  refreshAll,
  refreshStale,
  scheduleAutoRefresh,
  stopWatcher,
  notifySettings,
  setAppidOverride,
};
