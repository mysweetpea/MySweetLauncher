/**
 * Goldberg ColdClientLoader helpers (VG-14, pure — no Electron imports).
 *
 * The Goldberg ColdClientLoader package (the "Steam Emu Utility" payload: steamclient
 * DLLs + loader exe + ColdClientLoader.ini template) ships bundled in binaries/goldberg
 * and an older Playnite import in <data>/goldberg is preferred when present. Installing
 * it into a Windows game folder and pointing the game's launch config at the loader runs
 * Steam-less Windows games through Proton/Wine the same way SteamEmuUtility does on Windows.
 * Every file prepare() touches is recorded in _msp-goldberg-backup/ so the switch can be undone.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { driveCsOf } = require("./prefixPaths");

const LOADER = "steamclient_loader_x64.exe";
const LOADER_X86 = "steamclient_loader_x86.exe";
const LOADERS = [LOADER, LOADER_X86];
const PAYLOAD_FILES = [
  "steamclient64.dll",
  "steamclient.dll",
  "GameOverlayRenderer64.dll",
  "GameOverlayRenderer.dll",
];

const CLIENT_DLLS = { [LOADER]: "steamclient64.dll", [LOADER_X86]: "steamclient.dll" };

/** Canonical loader name (case-insensitive), or "" when it is not one of the bundled loaders. */
function canonicalLoader(name) {
  const lower = String(name || "").toLowerCase();
  return LOADERS.find(loader => loader.toLowerCase() === lower) || "";
}

/** Client DLL a ColdClientLoader build loads: x86 → steamclient.dll, x64 → steamclient64.dll. */
function clientDllFor(loader) {
  const canonical = canonicalLoader(loader);
  const dll = canonical ? CLIENT_DLLS[canonical] : "";
  if (!dll) throw new Error(`No Goldberg client DLL for loader: ${loader}`);
  return dll;
}

/** Loader + matching client DLL missing from a payload folder (empty = architecture complete). */
function missingLoaderFiles(dir, loader) {
  const canonical = canonicalLoader(loader);
  if (!canonical) return [String(loader || "").trim()].filter(Boolean);
  return [canonical, clientDllFor(canonical)].filter(file => !fs.existsSync(path.join(dir, file)));
}

/** Imported Playnite copy in <data>/goldberg first, else the bundled binaries/goldberg. */
function payloadDir(dataDir, requiredLoader = "") {
  const usable = dir => payloadStatus(dir).ready && (!requiredLoader || missingLoaderFiles(dir, requiredLoader).length === 0);
  const custom = path.join(dataDir, "goldberg");
  if (usable(custom)) return custom;
  const bundled = [
    typeof process !== "undefined" && process.resourcesPath ? path.join(process.resourcesPath, "goldberg") : "",
    path.resolve(__dirname, "../../../binaries/goldberg"),
  ].filter(Boolean);
  for (const dir of bundled) if (usable(dir)) return dir;
  // nothing matches the needed arch: return a ready folder so status()/prepare() can report the missing file
  for (const dir of [custom, ...bundled]) if (payloadStatus(dir).ready) return dir;
  return custom;
}

/** payloadStatus for a target architecture: ready only when its loader AND matching client DLL exist. */
function payloadStatusFor(dataDir, loader = "") {
  const dir = payloadDir(dataDir, loader);
  const status = payloadStatus(dir);
  if (!loader) return status;
  const missing = missingLoaderFiles(dir, loader);
  return { ...status, ready: status.ready && missing.length === 0, missing: status.ready ? missing : status.missing };
}

function payloadStatus(dir) {
  const present = fs.existsSync(dir) && LOADERS.some(f => fs.existsSync(path.join(dir, f)));
  const missing = present ? [] : [...LOADERS, ...PAYLOAD_FILES].filter(f => !fs.existsSync(path.join(dir, f)));
  return { dir, ready: present, missing };
}

/** ColdClientLoader ships an x64 and an x86 loader — pick the one matching the target exe's PE machine. */
function exeMachine(exePath) {
  try {
    const fd = fs.openSync(exePath, "r");
    try {
      const head = Buffer.alloc(0x40);
      if (fs.readSync(fd, head, 0, head.length, 0) < 0x40) return null;
      if (head.toString("ascii", 0, 2) !== "MZ") return null;
      const peOff = head.readUInt32LE(0x3c);
      const pe = Buffer.alloc(6);
      if (fs.readSync(fd, pe, 0, pe.length, peOff) < 6) return null;
      if (pe.toString("ascii", 0, 4) !== "PE\0\0") return null;
      return pe.readUInt16LE(4);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function loaderForExe(exePath, knownMachine) {
  const machine = knownMachine === undefined ? exeMachine(exePath) : knownMachine;
  if (machine === 0x14c) return LOADER_X86;
  // unparseable headers (wrappers, packed stubs) keep the historical x64 default
  if (machine === null || machine === 0x8664) return LOADER;
  throw new Error(`Unsupported executable architecture (PE machine 0x${machine.toString(16)}) — Goldberg ships no matching loader`);
}

function isLoaderName(name) {
  return Boolean(canonicalLoader(name));
}

// ------------------------------------------------------------ backup / restore

const BACKUP_DIR = "_msp-goldberg-backup";

function backupRoot(gameDir) {
  return path.join(gameDir, BACKUP_DIR);
}

function safeRelPath(rel) {
  const value = String(rel || "").replace(/\\/g, "/");
  if (!value || value.startsWith("/") || value.includes("\0")) return "";
  if (value.split("/").some(part => part === ".." || part === "")) return "";
  return value;
}

function readBackupManifest(gameDir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(backupRoot(gameDir), "manifest.json"), "utf8"));
    return data && typeof data === "object" && Array.isArray(data.files) ? data : null;
  } catch {
    return null;
  }
}

/** Compute the per-directory hashed backup path for a non-default install folder. */
function hashedDirBackupPath(root, rel, filesDir) {
  const tag = require("crypto").createHash("sha1").update(String(filesDir)).digest("hex").slice(0, 12);
  return path.join(root, "files-dirs", tag, rel);
}

function savedBackupWritePath(root, rel, filesDir, gameDir, hasLegacyTopDir) {
  if (filesDir === gameDir && !hasLegacyTopDir) return path.join(root, "files", rel);
  return hashedDirBackupPath(root, rel, filesDir);
}

/** Directory a standalone backup's schema/settings live in (reads per-entry dir and legacy top-level filesDir). */
function manifestTargetDir(manifest) {
  if (!manifest || !Array.isArray(manifest.files)) return "";
  const withDir = manifest.files.find(e => e && (e.dir || manifest.filesDir));
  return (withDir && (withDir.dir || manifest.filesDir)) || manifest.filesDir || "";
}

/** Remember the pre-Goldberg state of relPaths (once per directory and path) before we write them. */
function recordBackup(gameDir, relPaths, extra = {}) {
  const root = backupRoot(gameDir);
  const manifest = readBackupManifest(gameDir) || {
    version: 1,
    createdAt: new Date().toISOString(),
    previous: extra.previous || null,
    files: [],
  };
  if (extra.previous && !manifest.previous) manifest.previous = extra.previous;
  if (extra.gameId && !manifest.gameId) manifest.gameId = extra.gameId;
  let changed = false;
  if (extra.standaloneApi && !manifest.standaloneApi) {
    manifest.standaloneApi = true;
    changed = true;
  }
  const filesDir = extra.targetDir || gameDir;
  const seenIn = new Set(manifest.files.map(item => `${item.dir || manifest.filesDir || gameDir}\0${item.path}`));
  for (const raw of relPaths) {
    const rel = safeRelPath(raw);
    const key = `${filesDir}\0${rel}`;
    if (!rel || seenIn.has(key)) continue;
    const target = path.join(filesDir, rel);
    const existed = fs.existsSync(target);
    const item = { path: rel, existed };
    if (existed) {
      const saved = savedBackupWritePath(root, rel, filesDir, gameDir, Boolean(manifest.filesDir));
      fs.mkdirSync(path.dirname(saved), { recursive: true });
      fs.copyFileSync(target, saved);
      item.saved = path.relative(root, saved);
    }
    if (filesDir !== gameDir || manifest.filesDir) item.dir = filesDir;
    manifest.files.push(item);
    seenIn.add(key);
    changed = true;
  }
  if (changed || !fs.existsSync(path.join(root, "manifest.json"))) {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest, null, 2));
  }
  return manifest;
}

function hasBackup(gameDir) {
  return Boolean(readBackupManifest(gameDir));
}

/** Backups record the library entry that made them; legacy manifests without a gameId stay valid. */
function backupOwnedBy(manifest, gameId) {
  if (!manifest) return false;
  return !manifest.gameId || !gameId || manifest.gameId === gameId;
}

/** Decide whether a restore may run BEFORE any file is touched. */
function restorePolicy({ manifest, gameId = "", usingLoader = false }) {
  if (!manifest) return { ok: false, message: "No Goldberg backup found for this game." };
  if (!backupOwnedBy(manifest, gameId)) {
    return {
      ok: false,
      message: "This Goldberg backup belongs to another library entry that uses the same game folder.",
    };
  }
  if (usingLoader && !(manifest.previous && manifest.previous.executable)) {
    return {
      ok: false,
      message: "The backup has no launch target recorded — set the executable again in Edit game → How to run.",
    };
  }
  return { ok: true };
}

/** Emulator families whose achievements a Goldberg Steam switch would break (code + message). */
const EMULATOR_BLOCKERS = Object.freeze({
  sovereign: Object.freeze({
    code: "sovereign",
    message:
      "This game uses the SOVEREIGN emulator, which records achievements already — switching to Goldberg would stack a second emulator over it.",
  }),
  uplay_r2: Object.freeze({
    code: "uplay",
    message:
      "This game uses Ubisoft's Connect emulator (Goldberg Uplay R2), not Steam achievements — use the Uplay achievements switch on this card.",
  }),
  uplay_r1: Object.freeze({
    code: "uplay",
    message:
      "This game uses a Ubisoft Connect R1 emulator (Mini_Uplay), not Steam achievements — a Goldberg Steam switch would track nothing.",
  }),
  uplay_orbit: Object.freeze({
    code: "uplay_orbit",
    message:
      "Detected a RELOADED Uplay R1 (Orbit) emulator (orbit_api.ini), which only saves game progress and never writes achievement state to disk. Switching to Goldberg cannot track achievements here; earned achievements can be marked manually below.",
  }),
  onlinefix: Object.freeze({
    code: "onlinefix",
    message: "OnlineFix already records achievements and needs Steam running for its online features — it is left as is.",
  }),
  razor1911: Object.freeze({
    code: "razor1911",
    message:
      "This Razor1911 release is a fully patched crack with no Steam API layer, so a Goldberg switch cannot add achievement tracking.",
  }),
});

/** Blocker ({ code, message }) refusing a Goldberg switch for this emulator family, or null. */
function emulatorBlocker(emulatorId) {
  return Object.prototype.hasOwnProperty.call(EMULATOR_BLOCKERS, emulatorId) ? EMULATOR_BLOCKERS[emulatorId] : null;
}

/** Effective emulator family for the switch gate: a pinned override wins, else detection; an
 *  active Goldberg loader target only repairs its appid, so it carries no family gate. */
const GATE_OPTION_KEYS = new Set(["loaderActive", "overrideEmulator", "detectedEmulator"]);
const GATE_OPTIONS_ERROR = "switchGateFamily/switchRefusal take { loaderActive, overrideEmulator, detectedEmulator }";

function assertGateOptions(options) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new Error(GATE_OPTIONS_ERROR);
  for (const key of Object.keys(options)) {
    if (!GATE_OPTION_KEYS.has(key)) throw new Error(GATE_OPTIONS_ERROR);
  }
  if (options.loaderActive !== undefined && typeof options.loaderActive !== "boolean") throw new Error(GATE_OPTIONS_ERROR);
  for (const key of ["overrideEmulator", "detectedEmulator"]) {
    const value = options[key];
    // callers pass `override && override.emulator`, so null/undefined mean "no family"
    if (value !== undefined && value !== null && typeof value !== "string") {
      throw new Error(`${GATE_OPTIONS_ERROR} (bad ${key})`);
    }
  }
}

function switchGateFamily(options = {}) {
  assertGateOptions(options);
  const { loaderActive = false, overrideEmulator = "", detectedEmulator = "" } = options;
  return loaderActive ? "" : overrideEmulator || detectedEmulator || "";
}

/** Blocker refusing a switch for the effective family (see switchGateFamily), or null. */
function switchRefusal(options = {}) {
  return emulatorBlocker(switchGateFamily(options));
}

/**
 * Switch-specific blockers (everything except payload/appid prerequisites) for a fresh
 * Goldberg switch. Shared by status() policy and prepare() so button and backend agree:
 * a game with no Steam achievements on Steam, a refusing family (Ubisoft, OnlineFix,
 * SOVEREIGN, non-recording cracks), or an already-active trackable Steam emulator.
 * Only TENOKE's Finish switch (tenokePending) is exempt from active-trackable.
 */
function switchBlockers({
  family = "",
  active = false,
  usingLoader = false,
  tenokePending = false,
  emulatorLabel = "",
  noSteamAchievements = false,
  standaloneApi = false,
  gdkOnlineFix = false,
} = {}) {
  const blockers = [];
  if (gdkOnlineFix && !usingLoader && !standaloneApi) {
    blockers.push({
      code: "gdk-onlinefix-build",
      message:
        "This is the Xbox Game Pass (WinGDK) build with online-fix.me's multiplayer crack. Its achievements use Xbox Live (and EOS) rather than Steamworks, and this crack writes no Steam achievement files, so a Steam emulator like Goldberg cannot record them on this copy. A Steam Win64 build of the game is needed to track its Steam achievements.",
    });
  }
  if (noSteamAchievements && !usingLoader && !standaloneApi) {
    blockers.push({
      code: "no-steam-achievements",
      message:
        "This game has no Steam achievements on Steam, so a Steam emulator has nothing to record and switching to Goldberg cannot add achievements.",
    });
  }
  const familyBlocker = emulatorBlocker(family);
  if (familyBlocker) blockers.push(familyBlocker);
  else if (active && !usingLoader && !tenokePending && !standaloneApi) {
    const label = String(emulatorLabel || "The detected emulator").trim() || "The detected emulator";
    blockers.push({
      code: "active-trackable",
      message: `${label} is already active and records achievements to files the watcher reads, so switching to Goldberg is not needed.`,
    });
  }
  return blockers;
}

/**
 * GOG offline installer build ("galaxy" when Galaxy.dll ships, else "offline" wrapper) or "".
 * Only describes a card with no detected Steam emulator — never blocks the switch, because
 * some GOG builds also include a working Steam client achievement mode.
 */
function detectGogBuild(appDir, exeDir, exeName = "") {
  const dirs = [...new Set([appDir, exeDir].filter(Boolean).map(dir => path.resolve(dir)))];
  let found = false;
  for (const dir of dirs) {
    try {
      if (fs.readdirSync(dir).some(name => /^goggame-.+\.info$/i.test(name))) {
        found = true;
        break;
      }
    } catch {
      // unreadable directory
    }
  }
  if (!found) return "";
  const base = String(exeName || "").replace(/\.exe$/i, "");
  const dllNames = new Set(["galaxy.dll", "galaxy64.dll"]);
  const searchDirs = [...dirs];
  if (base) {
    for (const dir of dirs) {
      searchDirs.push(path.join(dir, `${base}_Data`, "Plugins"));
      searchDirs.push(path.join(dir, `${base}_Data`, "Plugins", "x86_64"));
    }
  }
  const hasGalaxyDll = dir => {
    try {
      return fs.readdirSync(dir).some(name => dllNames.has(name.toLowerCase()));
    } catch {
      return false;
    }
  };
  return searchDirs.some(hasGalaxyDll) ? "galaxy" : "offline";
}

/**
 * Xbox Game Pass (WinGDK) build cracked with online-fix.me's GDK multiplayer patch:
 * OnlineFix.ini carries a Microsoft Store ProductId (12-char alphanumeric like 9NKV34XDW014) instead
 * of Steam's numeric RealAppId, plus OnlineFix64.dll + WinGDK exe folder / MicrosoftGame.config.
 * This crack hooks GDK/Xbox Live & EOS for multiplayer, not Steamworks achievements.
 */
function isGDKOnlineFixBuild(appDir, exeDir) {
  if (!exeDir) return false;
  const findCI = (dir, lowerName) => {
    try {
      const hit = fs.readdirSync(dir).find(n => n.toLowerCase() === lowerName);
      return hit ? path.join(dir, hit) : "";
    } catch {
      return "";
    }
  };
  let ini = "";
  for (const dir of [...new Set([exeDir, appDir].filter(Boolean))]) {
    const iniPath = findCI(dir, "onlinefix.ini");
    if (iniPath && findCI(dir, "onlinefix64.dll")) {
      try {
        ini = fs.readFileSync(iniPath, "utf8");
      } catch {
        ini = "";
      }
      if (ini) break;
    }
  }
  if (!ini) return false;
  if (/^\s*(?:RealAppId|AppId)\s*=\s*["']?\d+["']?\s*$/im.test(ini)) return false;
  const pid = (/^\s*ProductId\s*=\s*["']?([A-Za-z0-9]{10,16})["']?\s*$/im.exec(ini) || [])[1] || "";
  if (!pid || !/[A-Za-z]/.test(pid)) return false;

  const inWinGDK = path.resolve(exeDir).split(/[\\/]/).some(seg => seg.toLowerCase() === "wingdk");
  if (inWinGDK) return true;
  let cur = path.resolve(exeDir);
  for (let i = 0; i < 5; i++) {
    if (findCI(cur, "microsoftgame.config")) return true;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  const root = appDir ? path.resolve(appDir) : "";
  return Boolean(root && findCI(root, "microsoftgame.config"));
}

/**
 * What the emulator card may offer for a game: "install" (nothing trackable), "finish-tenoke",
 * "repair" (Goldberg loader with the wrong AppId in its ini) or "already". Blockers carry the
 * reason the switch cannot run yet (payload missing, no Steam appid, Ubisoft or SOVEREIGN emulator).
 */
function preparePolicy({
  payloadReady = false,
  appid = "",
  emulatorId = "",
  usingLoader = false,
  standaloneApi = false,
  tenokePending = false,
  appidMismatch = false,
  foreignBackup = false,
  active = false,
  emulatorLabel = "",
  noSteamAchievements = false,
  gdkOnlineFix = false,
} = {}) {
  const blockers = [];
  let mode = "install";
  if (standaloneApi) mode = appidMismatch ? "repair" : "already";
  else if (usingLoader && appidMismatch) mode = "repair";
  else if (tenokePending) mode = "finish-tenoke";
  else if (usingLoader) mode = "already";
  if (foreignBackup) {
    blockers.push({
      code: "foreign-backup",
      message:
        "This game folder already has a Goldberg backup from another library entry — restore or clear it there first.",
    });
  }
  const gateBlockers = switchBlockers({
    family: emulatorId,
    active,
    usingLoader,
    tenokePending,
    emulatorLabel,
    noSteamAchievements: mode === "repair" || mode === "already" ? false : noSteamAchievements,
    standaloneApi,
    gdkOnlineFix,
  });
  blockers.push(...gateBlockers);
  if (!payloadReady && mode !== "repair" && mode !== "already") {
    blockers.push({
      code: "payload",
      message: "The Goldberg payload is missing from this build (expected in binaries/goldberg).",
    });
  }
  if (mode !== "already" && !/^\d+$/.test(String(appid || ""))) {
    blockers.push({
      code: "appid",
      message:
        "No Steam appid for this game yet — link it on Steam (Edit game → Find on Steam), then switch again.",
    });
  }
  return { mode, canPrepare: mode !== "already" && blockers.length === 0, blockers, switchBlockers: gateBlockers };
}

/** Undo prepare: restore overwritten files, delete files Goldberg created, remove the backup folder. */
function restoreBackup(gameDir) {
  const manifest = readBackupManifest(gameDir);
  if (!manifest) return null;
  const root = backupRoot(gameDir);
  let restored = 0;
  let removed = 0;
  for (const entry of manifest.files) {
    const rel = safeRelPath(entry && entry.path);
    if (!rel) continue;
    const target = path.join(entry.dir || manifest.filesDir || gameDir, rel);
    if (entry.existed) {
      let saved = path.join(root, "files", rel);
      if (entry.saved) {
        saved = path.join(root, entry.saved);
      } else {
        const entryDir = entry.dir || manifest.filesDir || gameDir;
        if (entryDir !== gameDir) {
          const legacyHashed = hashedDirBackupPath(root, rel, entryDir);
          if (fs.existsSync(legacyHashed)) saved = legacyHashed;
        }
      }
      if (fs.existsSync(saved)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(saved, target);
        restored += 1;
      }
    } else if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
      removed += 1;
    }
  }
  const dirs = new Set([gameDir]);
  if (manifest.filesDir) dirs.add(manifest.filesDir);
  for (const entry of manifest.files) {
    if (entry && (entry.dir || manifest.filesDir)) dirs.add(entry.dir || manifest.filesDir);
  }
  for (const base of dirs) {
    try {
      const steamSettings = path.join(base, "steam_settings");
      if (fs.existsSync(steamSettings) && fs.readdirSync(steamSettings).length === 0) fs.rmdirSync(steamSettings);
    } catch {
      // ignore
    }
  }
  fs.rmSync(root, { recursive: true, force: true });
  return { restored, removed, previous: manifest.previous || null, gameId: manifest.gameId || "" };
}

/** ColdClientLoader.ini content. `exe` is relative to the loader (both sit in the game exe folder). */
function iniText({ exe, args = "", appid = "" }) {
  const cleanArgs = String(args || "").replace(/[\r\n]+/g, " ").slice(0, 500);
  const cleanAppId = /^\d+$/.test(String(appid || "")) ? String(appid) : "";
  return [
    "[SteamClient]",
    `Exe=${exe}`,
    "ExeRunDir=",
    `ExeCommandLine=${cleanArgs}`,
    `AppId=${cleanAppId}`,
    "SteamClientDll=steamclient.dll",
    "SteamClient64Dll=steamclient64.dll",
    "",
    "[Injection]",
    "ForceInjectSteamClient=0",
    "ForceInjectGameOverlayRenderer=0",
    "DllsToInjectFolder=",
    "IgnoreInjectionError=1",
    "IgnoreLoaderArchDifference=0",
    "",
    "[Persistence]",
    "Mode=0",
    "",
    "[Debug]",
    "ResumeByDebugger=0",
    "",
  ].join("\n");
}

function validExeName(name) {
  if (typeof name !== "string" || !name.trim()) throw new Error("Executable name is required");
  const base = name.trim();
  if (base.includes("/") || base.includes("\\") || base.includes("..") || base.includes("\0")) {
    throw new Error("Executable name must be a bare file name");
  }
  return base;
}

/** Snapshot of the exact files a prepare call is about to touch (temp dir outside the game folder). */
function makeRollbackSnapshot(gameDir, relPaths, targetDir) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-goldberg-rollback-"));
  const base = targetDir || gameDir;
  const entries = [];
  relPaths.forEach((raw, index) => {
    const rel = safeRelPath(raw);
    if (!rel) return;
    const target = path.join(base, rel);
    let stat = null;
    try {
      stat = fs.statSync(target);
    } catch {
      stat = null;
    }
    if (stat && stat.isFile()) {
      fs.copyFileSync(target, path.join(dir, `f${index}`));
      entries.push({ path: rel, existed: true, saved: `f${index}` });
    } else {
      entries.push({ path: rel, existed: Boolean(stat), saved: "" });
    }
  });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ gameDir, filesDir: base, entries }));
  return { gameDir, filesDir: base, dir, entries };
}

/** Put every file touched by prepare back exactly as it was (or delete files prepare created). */
function rollbackPrepare(snapshot) {
  if (!snapshot || !snapshot.dir) return null;
  const base = snapshot.filesDir || snapshot.gameDir;
  let restored = 0;
  let removed = 0;
  for (const entry of snapshot.entries || []) {
    const rel = safeRelPath(entry.path);
    if (!rel) continue;
    const target = path.join(base, rel);
    if (entry.existed) {
      if (!entry.saved) continue; // directory or unreadable pre-state: leave it alone
      const saved = path.join(snapshot.dir, entry.saved);
      if (fs.existsSync(saved)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(saved, target);
        restored += 1;
      }
    } else if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true, recursive: true });
      removed += 1;
    }
  }
  discardRollback(snapshot);
  return { restored, removed };
}

function discardRollback(snapshot) {
  if (!snapshot || !snapshot.dir) return;
  try {
    fs.rmSync(snapshot.dir, { recursive: true, force: true });
  } catch {
    // temp dir cleanup is best effort
  }
}

/**
 * Copy the payload next to the game exe and write ColdClientLoader.ini.
 * Returns the loader path + ini path; throws when the payload is incomplete. With
 * `rollback: true` the returned `rollback` snapshot stays alive so the caller can undo the
 * whole switch if a later step fails (call discardRollback on success).
 */
function prepare({ payload, gameDir, exeName, args = "", appid = "", previous = null, gameId = "", rollback = false, loaderName: presetLoader = "" }) {
  const status = payloadStatus(payload);
  if (!status.ready) {
    throw new Error("Goldberg payload is not available — it ships with MySweetLauncher in binaries/goldberg");
  }
  if (!fs.existsSync(gameDir)) throw new Error("Game folder not found");
  const name = validExeName(exeName);
  const exePath = path.join(gameDir, name);
  if (!fs.existsSync(exePath)) throw new Error(`Executable not found: ${name}`);
  const canonical = canonicalLoader(presetLoader);
  if (presetLoader && !canonical) throw new Error(`Unknown Goldberg loader: ${presetLoader}`);
  // only a parseable PE machine can contradict the preset — packed wrappers keep the caller's pick
  const machine = exeMachine(exePath);
  const detectedLoader = machine !== null ? loaderForExe(exePath, machine) : canonical || LOADER;
  if (canonical && canonical !== detectedLoader) {
    throw new Error(`${canonical} does not match the executable architecture (${detectedLoader} expected)`);
  }
  const loaderName = canonical || detectedLoader;
  const missing = missingLoaderFiles(payload, loaderName);
  if (missing.length) {
    throw new Error(`Goldberg payload is missing ${missing.join(", ")} — it ships with MySweetLauncher in binaries/goldberg`);
  }
  const files = [loaderName, ...PAYLOAD_FILES].filter(file => fs.existsSync(path.join(payload, file)));
  // the other architecture's loader may be left over from an earlier switch — drop it, but track it
  // in the backup/rollback set so restore puts it back
  const staleLoaders = LOADERS.filter(name => name !== loaderName);
  const swaps = tenokeDllSwaps(gameDir);
  const existing = readBackupManifest(gameDir);
  if (existing && existing.gameId && gameId && existing.gameId !== gameId) {
    throw new Error(
      "This game folder already has a Goldberg backup from another library entry — restore or clear it there first."
    );
  }
  const hadManifest = Boolean(existing);
  const touched = [
    ...files,
    "ColdClientLoader.ini",
    ...staleLoaders,
    ...swaps.map(pair => pair[0]),
    // also backed up and covered by the per-run rollback snapshot: writeSteamSettings(update) writes these
    "steam_settings/steam_appid.txt",
    "steam_settings/achievements.json",
  ];
  const snapshot = makeRollbackSnapshot(gameDir, touched);
  try {
    // snapshot whatever we are about to overwrite so the switch is reversible
    recordBackup(gameDir, touched, { previous, gameId });
    const copied = [];
    for (const file of files) {
      fs.copyFileSync(path.join(payload, file), path.join(gameDir, file));
      copied.push(file);
    }
    for (const name of staleLoaders) fs.rmSync(path.join(gameDir, name), { force: true });
    const ini = path.join(gameDir, "ColdClientLoader.ini");
    fs.writeFileSync(ini, iniText({ exe: name, args, appid }));
    // TENOKE: put Valve's original steam_api(64).dll back in place so the game's Steam calls go through Goldberg
    for (const [emu, orig] of swaps) {
      fs.copyFileSync(path.join(gameDir, orig), path.join(gameDir, emu));
    }
    const out = { loader: path.join(gameDir, loaderName), ini, copied, backupDir: backupRoot(gameDir), swapped: swaps.map(pair => pair[0]) };
    if (rollback) out.rollback = snapshot;
    else discardRollback(snapshot);
    return out;
  } catch (error) {
    // Never leave a half-applied switch (some DLLs copied/overwritten, ini or launch not switched).
    try {
      rollbackPrepare(snapshot);
    } catch {
      // best effort — surface the original failure
    }
    if (!hadManifest) {
      try {
        fs.rmSync(backupRoot(gameDir), { recursive: true, force: true });
      } catch {
        // best effort — surface the original failure
      }
    }
    throw error;
  }
}

/** steam_api(64).dll filename matching the game executable's architecture. */
function steamApiFileForExe(exePath) {
  return exeMachine(exePath) === 0x14c ? "steam_api.dll" : "steam_api64.dll";
}

/**
 * ColdClientLoader's steamclient mode hooks underneath Valve's steam_api(64).dll, so a Steamless
 * build with no steam_api(64).dll beside its exe (e.g. Untitled Goose Game) cannot be hooked by the
 * loader (LoadLibrary fails with ERROR_MOD_NOT_FOUND). Those builds get GSE's regular steam_api(64).dll
 * installed directly next to the exe instead.
 */
function needsStandaloneSteamApi(gameDir, exePath) {
  return !fs.existsSync(path.join(gameDir, steamApiFileForExe(exePath)));
}

/**
 * Where a UE Windows build loads steam_api(64).dll from: UE4 OnlineSubsystemSteam builds
 * <EngineDir>/Binaries/ThirdParty/Steamworks/Steamv<ver>/Win(64)/steam_api(64).dll via GetDllHandle,
 * so a non-emu DLL there (e.g. GOG's Galaxy bridge steam_api64.dll) is NOT bypassed by a DLL beside the exe.
 * Falls back to the exe folder when no UE Steamworks folder with steam_api(64).dll exists.
 */
function resolveStandaloneSteamApiDir(exePath) {
  const dir = path.dirname(exePath);
  const dllName = steamApiFileForExe(exePath);
  const archDir = dllName === "steam_api64.dll" ? "Win64" : "Win32";
  let cur = dir;
  for (let up = 0; up < 6; up++) {
    const sw = path.join(cur, "Engine", "Binaries", "ThirdParty", "Steamworks");
    if (fs.existsSync(sw)) {
      let versions = [];
      try {
        versions = fs.readdirSync(sw).sort().reverse();
      } catch {
        versions = [];
      }
      versions.sort((a, b) => (Number.parseInt(String(b).replace(/\D+/g, ""), 10) || 0) - (Number.parseInt(String(a).replace(/\D+/g, ""), 10) || 0));
      for (const ver of versions) {
        const candidate = path.join(sw, ver, archDir);
        if (fs.existsSync(path.join(candidate, dllName))) return candidate;
      }
      // Stop at the first level that has a Steamworks tree so a parent's Engine tree is never claimed
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dir;
}

/**
 * True once this card installed GSE's regular steam_api(64).dll directly. Recognizes both current
 * manifests (`standaloneApi: true`) and pre-marker manifests that recorded steam_api(64).dll in
 * `files` without `ColdClientLoader.ini` (ColdClientLoader installs always record that ini).
 */
function standaloneApiInstalled(gameDir) {
  const manifest = readBackupManifest(gameDir);
  if (!manifest) return false;
  if (manifest.standaloneApi === true) return true;
  const files = Array.isArray(manifest.files) ? manifest.files.map(f => f && f.path) : [];
  const hasApi = files.some(rel => rel === "steam_api.dll" || rel === "steam_api64.dll");
  return hasApi && !files.includes("ColdClientLoader.ini");
}

/** Bundled regular GSE steam_api(64).dll folder (binaries/goldberg/steam-api or packaged goldberg/steam-api). */
function steamApiPayloadDir() {
  const bundled = [
    typeof process !== "undefined" && process.resourcesPath ? path.join(process.resourcesPath, "goldberg", "steam-api") : "",
    path.resolve(__dirname, "../../../binaries/goldberg/steam-api"),
  ].filter(Boolean);
  for (const dir of bundled) {
    if (fs.existsSync(path.join(dir, "steam_api64.dll")) || fs.existsSync(path.join(dir, "steam_api.dll"))) return dir;
  }
  return bundled[bundled.length - 1] || path.resolve(__dirname, "../../../binaries/goldberg/steam-api");
}

/**
 * Direct regular-Goldberg steam_api(64).dll install for Steamless games without a Steam API DLL.
 * Does not touch launch config or install ColdClientLoader: the game exe keeps loading
 * steam_api(64).dll normally and writes GSE Saves/<appid>/achievements.json.
 * Rollback/backup contract matches prepare() (originals backed up once; rollback removes new files).
 */
function installSteamApi({ gameDir, exeName, appid, gameId = "", rollback = false, previous = null, installDir = "" }) {
  if (!fs.existsSync(gameDir)) throw new Error("Game folder not found");
  const cleanAppid = String(appid || "").trim();
  if (!/^\d+$/.test(cleanAppid)) throw new Error("A numeric Steam appid is required to install Goldberg steam_api.");
  const name = validExeName(exeName);
  const exePath = path.join(gameDir, name);
  if (!fs.existsSync(exePath)) throw new Error(`Executable not found: ${name}`);
  const outDir = installDir || gameDir;
  fs.mkdirSync(outDir, { recursive: true });
  const payload = steamApiPayloadDir();
  const dllName = steamApiFileForExe(exePath);
  const src = path.join(payload, dllName);
  if (!fs.existsSync(src)) {
    throw new Error(`Goldberg steam-api payload is missing ${dllName} in ${payload}.`);
  }
  const existing = readBackupManifest(gameDir);
  if (existing && existing.gameId && gameId && existing.gameId !== gameId) {
    throw new Error(
      "This game folder already has a Goldberg backup from another library entry — restore or clear it there first."
    );
  }
  const interfacesSrc = path.join(payload, "steam_interfaces.txt");
  if (!fs.existsSync(interfacesSrc)) {
    throw new Error(`Goldberg steam-api payload is missing steam_interfaces.txt in ${payload}.`);
  }
  const touched = [
    dllName,
    "steam_settings/steam_appid.txt",
    "steam_settings/achievements.json",
    "steam_settings/steam_interfaces.txt",
    "steam_settings/configs.user.ini",
  ];
  const snapshot = makeRollbackSnapshot(gameDir, touched, outDir);
  const hadManifest = Boolean(existing);
  try {
    recordBackup(gameDir, touched, { previous, gameId, standaloneApi: true, targetDir: outDir });
    fs.copyFileSync(src, path.join(outDir, dllName));
    fs.mkdirSync(path.join(outDir, "steam_settings"), { recursive: true });
    fs.copyFileSync(interfacesSrc, path.join(outDir, "steam_settings", "steam_interfaces.txt"));
    const out = { loader: null, exePath, installDir: outDir, copied: [dllName], backupDir: backupRoot(gameDir), swapped: [], standaloneApi: true };
    if (rollback) out.rollback = snapshot;
    else discardRollback(snapshot);
    return out;
  } catch (error) {
    try {
      rollbackPrepare(snapshot);
    } catch {
      // best effort — surface the original failure
    }
    if (!hadManifest) {
      try {
        fs.rmSync(backupRoot(gameDir), { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
    throw error;
  }
}

/** Point an installed ColdClientLoader.ini (and steam_settings/steam_appid.txt if present) at another appid. */
function setLoaderAppId(gameDir, appid) {
  const clean = String(appid || "").trim();
  if (!/^\d+$/.test(clean)) throw new Error("A numeric Steam appid is required");
  const ini = path.join(gameDir, "ColdClientLoader.ini");
  if (!fs.existsSync(ini)) throw new Error("ColdClientLoader.ini not found in the game folder");
  let text = readTextSafe(ini);
  if (/^\s*AppId\s*=.*$/m.test(text)) {
    text = text.replace(/^\s*AppId\s*=.*$/m, `AppId=${clean}`);
  } else if (/^\[SteamClient\]\s*$/m.test(text)) {
    text = text.replace(/^\[SteamClient\]\s*$/m, `[SteamClient]\nAppId=${clean}`);
  } else {
    text = `[SteamClient]\nAppId=${clean}\n${text}`;
  }
  fs.writeFileSync(ini, text);
  const idFile = path.join(gameDir, "steam_settings", "steam_appid.txt");
  if (fs.existsSync(idFile)) fs.writeFileSync(idFile, `${clean}\n`);
  return { ini, appid: clean };
}

/**
 * Write a Goldberg steam_settings/achievements.json (array schema) + steam_appid.txt
 * next to the loader so the emulator knows the achievement list (and our watcher
 * can pick the game up by appid). Existing files from the game are left alone.
 */
/** Accepts either DB rows (api_name) or raw parseSteamSchemaHtml items (apiName). */
function goldbergSchemaEntries(items) {
  return (items || []).map(item => ({
    name: item.apiName || item.api_name,
    displayName: item.name || item.apiName || item.api_name,
    description: item.description || "",
    hidden: item.hidden ? 1 : 0,
    icon: "",
    icongray: "",
  }));
}

function writeSteamSettings({ gameDir, targetDir = "", appid = "", achievements = [], update = false, backup = true }) {
  const filesDir = targetDir || gameDir;
  const dir = path.join(filesDir, "steam_settings");
  const written = [];
  const writeItem = (rel, content) => {
    const file = path.join(dir, path.basename(rel));
    const exists = fs.existsSync(file);
    if (exists && !update) return;
    try {
      if (exists && fs.readFileSync(file, "utf8") === content) return;
    } catch {
      // fall through to write
    }
    if (backup) recordBackup(gameDir, [rel], { targetDir: filesDir });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, content);
    written.push(file);
  };
  if (appid && /^[0-9]+$/.test(String(appid))) {
    writeItem("steam_settings/steam_appid.txt", `${appid}\n`);
  }
  if (achievements.length) {
    writeItem("steam_settings/achievements.json", JSON.stringify(goldbergSchemaEntries(achievements), null, 2));
  }
  return written;
}

// ------------------------------------------------------- identity carry-over

const STEAMID64_BASE = 76561197960265728n;
const EMU_ID_FILES = ["steam_emu.ini", "valve.ini", "ALI213.ini", "hlm.ini", "SteamConfig.ini", "OnlineFix.ini"];

function readTextSafe(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** `key = value` lookup across every [section] (case-insensitive keys, first match wins). */
function readIniValue(text, keys) {
  const wanted = keys.map(key => key.toLowerCase());
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || !wanted.includes(match[1].toLowerCase())) continue;
    const value = match[2].replace(/^["']|["']$/g, "").trim();
    if (value) return value;
  }
  return "";
}

/** 7656119… SteamID64 from a SteamID64 or a 32-bit account id (0 = random → ignored). */
function normalizeSteamId(value) {
  const raw = String(value || "").trim();
  if (/^7656\d{13}$/.test(raw)) return raw;
  if (/^\d{1,10}$/.test(raw) && raw !== "0") {
    return (STEAMID64_BASE + BigInt(raw)).toString();
  }
  return "";
}

function subdirs(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter(name => {
    try {
      return fs.statSync(path.join(dir, name)).isDirectory();
    } catch {
      return false;
    }
  });
}

const TENOKE_DLL_PAIRS = [
  ["steam_api.dll", "steam_api_o.dll"],
  ["steam_api64.dll", "steam_api64_o.dll"],
];

/**
 * TENOKE releases ship their emulator as steam_api(64).dll and keep Valve's original beside it
 * (*_o.dll). ColdClientLoader only works with the Valve DLL in place (it forwards to Goldberg's
 * steamclient*.dll), so prepare() swaps the original over the emulator after backing it up.
 * Returns the pairs still waiting to be swapped ([] when not a TENOKE layout or already swapped).
 */
function tenokeDllSwaps(gameDir) {
  if (!gameDir || !fs.existsSync(path.join(gameDir, "tenoke.ini"))) return [];
  const out = [];
  for (const [emu, orig] of TENOKE_DLL_PAIRS) {
    const emuPath = path.join(gameDir, emu);
    const origPath = path.join(gameDir, orig);
    if (!fs.existsSync(emuPath) || !fs.existsSync(origPath)) continue;
    try {
      if (!fs.readFileSync(emuPath).equals(fs.readFileSync(origPath))) out.push([emu, orig]);
    } catch {
      // unreadable — leave it alone
    }
  }
  return out;
}

function tenokeSwapped(gameDir) {
  if (!gameDir || !fs.existsSync(path.join(gameDir, "tenoke.ini"))) return true;
  return tenokeDllSwaps(gameDir).length === 0;
}

/**
 * Pick the Steam identity the game's previous emulator used, so switching to Goldberg keeps
 * the same SteamID / account id (games key their save folders off it — e.g. God of War stores
 * saves in Saved Games/God of War/<accountId>/). Checks FLT, TENOKE, RUNE/CODEX-style steam_emu.ini
 * files and an existing Goldberg/GSE config, in that order.
 */
function readExistingIdentity({ gameDir, prefix } = {}) {
  const driveCs = prefix ? driveCsOf(prefix) : [];
  for (const driveC of driveCs) {
    for (const user of subdirs(path.join(driveC, "users"))) {
      const fltId = readTextSafe(path.join(driveC, "users", user, "AppData", "Roaming", "FLT", "steam_id.txt")).trim();
      const steamId = normalizeSteamId(fltId);
      if (!steamId) continue;
      const accountName = readIniValue(readTextSafe(path.join(gameDir || "", "flt.ini")), ["username", "account_name"]) || "";
      return { steamId, accountName };
    }
  }
  if (gameDir) {
    const tenoke = readTextSafe(path.join(gameDir, "tenoke.ini"));
    if (tenoke) {
      const block = (/\[TENOKE\]([\s\S]*?)(?:\r?\n\[|$)/i.exec(tenoke) || [])[1] || "";
      const accountRaw = ((/^\s*account\s*=\s*(0x[0-9a-f]+|[0-9]+)/im.exec(block) || [])[1] || "").trim();
      const accountType = Number(((/^\s*account_type\s*=\s*([0-9]+)/im.exec(block) || [])[1] || "1"));
      const userName = ((/^\s*user\s*=\s*"([^"]*)"/im.exec(block) || [])[1] || "").trim();
      const account = accountRaw
        ? Number.parseInt(accountRaw, accountRaw.toLowerCase().startsWith("0x") ? 16 : 10)
        : NaN;
      // account_type 1 = individual account → SteamID64 = 76561197960265728 + account id
      if (accountType === 1 && Number.isFinite(account) && account > 0 && account < 4294967296) {
        return { steamId: String(76561197960265728n + BigInt(account)), accountName: userName };
      }
    }
  }
  const ini = gameDir
    ? EMU_ID_FILES.map(name => readTextSafe(path.join(gameDir, name))).find(text => {
        const value =
          readIniValue(text, ["accountid", "account_id", "steamid", "steam_id", "steamid64"]) ||
          readIniValue(text, ["accountname", "account_name", "username"]);
        return Boolean(normalizeSteamId(value) || value);
      })
    : "";
  if (ini) {
    const rawId = readIniValue(ini, ["steamid", "steam_id", "steamid64", "accountid", "account_id"]);
    const steamId = normalizeSteamId(rawId);
    if (steamId) {
      const accountName = readIniValue(ini, ["accountname", "account_name", "username"]) || "";
      return { steamId, accountName };
    }
  }
  for (const driveC of driveCs) {
    for (const user of subdirs(path.join(driveC, "users"))) {
      for (const dir of ["GSE Saves", "Goldberg SteamEmu Saves"]) {
        const text = readTextSafe(path.join(driveC, "users", user, "AppData", "Roaming", dir, "settings", "configs.user.ini"));
        const steamId = normalizeSteamId(readIniValue(text, ["account_steamid", "account_steamid64"]));
        if (steamId) return { steamId, accountName: readIniValue(text, ["account_name"]) || "" };
      }
    }
  }
  if (gameDir) {
    const text = readTextSafe(path.join(gameDir, "steam_settings", "configs.user.ini"));
    const steamId = normalizeSteamId(readIniValue(text, ["account_steamid", "account_steamid64"]));
    if (steamId) return { steamId, accountName: readIniValue(text, ["account_name"]) || "" };
  }
  return null;
}

/**
 * The user's own Steam account identity from Steam's loginusers.vdf (the AutoLogin account,
 * else the one used most recently). Used when a game has no previous emulator identity at all,
 * so Goldberg runs under the same SteamID as the user's real Steam / Steam Cloud saves.
 */
function readSteamLoginIdentity(home = os.homedir()) {
  const files = [
    path.join(home, ".local/share/Steam/config/loginusers.vdf"),
    path.join(home, ".steam/steam/config/loginusers.vdf"),
    path.join(home, ".var/app/com.valvesoftware.Steam/.local/share/Steam/config/loginusers.vdf"),
  ];
  for (const file of files) {
    const text = readTextSafe(file);
    if (!text) continue;
    const users = [...text.matchAll(/"\d{17}"\s*\{([^}]*)\}/g)]
      .map(match => {
        const id = match[0].match(/"\d{17}"/)[0].replace(/"/g, "");
        const body = match[1];
        const pick = key => (body.match(new RegExp(`"${key}"\\s*"([^"]*)"`, "i")) || [])[1] || "";
        return {
          steamId: id,
          accountName: pick("AccountName"),
          autoLogin: /"AutoLogin"\s*"1"/i.test(body),
          timestamp: Number(pick("timestamp")) || 0,
        };
      })
      .filter(user => normalizeSteamId(user.steamId));
    if (!users.length) continue;
    users.sort((a, b) => Number(b.autoLogin) - Number(a.autoLogin) || b.timestamp - a.timestamp);
    const best = users[0];
    if (best.accountName) return { steamId: normalizeSteamId(best.steamId), accountName: best.accountName };
    return { steamId: normalizeSteamId(best.steamId), accountName: "" };
  }
  return null;
}

const STEAMID64_OFFSET = 76561197960265728n;

/** 32-bit Steam account id used by many games as a save-folder name (SteamID64 − 76561197960265728). */
function steamAccountId(steamId) {
  try {
    const value = BigInt(normalizeSteamId(steamId) || "0");
    if (value <= STEAMID64_OFFSET) return "";
    return String(value - STEAMID64_OFFSET);
  } catch {
    return "";
  }
}

/**
 * True when the prefix holds save/profile folders stamped with this Steam account id
 * (e.g. Saved Games/<Game>/<accountId>/…), i.e. the saves came from that Steam account
 * (Windows Steam / Steam Cloud) so Goldberg running under it will find them.
 */
function prefixMatchesSteamAccount(prefix, steamId) {
  const accountId = steamAccountId(steamId);
  const id64 = normalizeSteamId(steamId);
  if (!accountId || !id64) return false;
  const names = new Set([accountId, id64]);
  const driveCs = driveCsOf(prefix);
  if (!driveCs.length) return false;
  const MAX_ENTRIES = 4000;
  const MAX_DEPTH = 4;
  let seen = 0;
  const visit = (dir, depth) => {
    if (depth > MAX_DEPTH || seen > MAX_ENTRIES) return false;
    let listing;
    try {
      listing = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of listing) {
      if (++seen > MAX_ENTRIES) return false;
      if (!entry.isDirectory()) continue; // Dirent skips symlinks (Wine alias loops) too
      if (names.has(entry.name)) return true;
      if (depth < MAX_DEPTH && visit(path.join(dir, entry.name), depth + 1)) return true;
    }
    return false;
  };
  for (const driveC of driveCs) {
    for (const root of [path.join(driveC, "users"), path.join(driveC, "ProgramData")]) {
      if (visit(root, 0)) return true;
    }
  }
  return false;
}

/** Upsert account_name / account_steamid in a Goldberg configs.user.ini (create if missing). */
function upsertUserConfig(file, { steamId, accountName }) {
  let text = readTextSafe(file);
  if (!text) {
    text = `[user::general]\naccount_name=${accountName || "player"}\naccount_steamid=${steamId}\n`;
  } else {
    const setKey = (key, value) => {
      const re = new RegExp(`^(\\s*${key}\\s*=\\s*).*$`, "m");
      if (re.test(text)) text = text.replace(re, `$1${value}`);
      else if (/^\[user::general\]/m.test(text)) text = text.replace(/^\[user::general\]/m, `[user::general]\n${key}=${value}`);
      else text = `[user::general]\n${key}=${value}\n${text}`;
    };
    setKey("account_steamid", steamId);
    if (accountName) setKey("account_name", accountName);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

/**
 * Carry the previous emulator's SteamID into Goldberg's configs so the game keeps finding its
 * existing saves after switching emulators. Returns the identity used (or null).
 */
function preserveIdentity({ gameDir, targetDir = "", prefix, home } = {}) {
  if (!prefix) return null;
  const previous = readExistingIdentity({ gameDir, prefix });
  let identity = previous;
  let from = "emulator";
  if (!identity) {
    // Only fall back to the user's real Steam account when the prefix actually holds saves
    // stamped with that account (Steam Cloud / Windows Steam) — never on a bare prefix.
    const login = readSteamLoginIdentity(home);
    if (login && prefixMatchesSteamAccount(prefix, login.steamId)) {
      identity = login;
      from = "steam";
    }
  }
  if (!identity) return null;
  // a brand-new own prefix has no pfx yet — write into drive_c at the root so launch's pfx -> . link works
  const driveC = driveCsOf(prefix)[0] || path.join(prefix, "drive_c");
  const written = [
    upsertUserConfig(
      path.join(driveC, "users", "steamuser", "AppData", "Roaming", "GSE Saves", "settings", "configs.user.ini"),
      identity
    ),
  ];
  if (gameDir) {
    const filesDir = targetDir || gameDir;
    recordBackup(gameDir, ["steam_settings/configs.user.ini"], { targetDir: filesDir });
    written.push(upsertUserConfig(path.join(filesDir, "steam_settings", "configs.user.ini"), identity));
  }
  return { ...identity, from, written };
}

/**
 * Carry a TENOKE release's existing unlocks (SteamData/user_stats.ini, written by the TENOKE
 * emulator) into Goldberg's achievement state (GSE Saves/<appid>/achievements.json) when switching.
 * Names are mapped case-insensitively onto the Goldberg schema (steam_settings/achievements.json).
 */
function seedFromTenoke({ gameDir, prefix, appid }) {
  if (!gameDir || !prefix || !appid) return null;
  const stats = readTextSafe(path.join(gameDir, "SteamData", "user_stats.ini"));
  if (!stats) return null;
  let states = [];
  try {
    states = require("./achievements").parseTenokeStats(stats).filter(state => state.earned);
  } catch {
    return null;
  }
  if (!states.length) return null;
  let schema = [];
  try {
    schema = JSON.parse(readTextSafe(path.join(gameDir, "steam_settings", "achievements.json")) || "[]");
  } catch {
    schema = [];
  }
  const byLower = new Map(
    (Array.isArray(schema) ? schema : []).map(item => [String(item.name || "").toLowerCase(), String(item.name || "")])
  );
  const driveC = driveCsOf(prefix)[0] || path.join(prefix, "drive_c");
  const stateFile = path.join(driveC, "users", "steamuser", "AppData", "Roaming", "GSE Saves", String(appid), "achievements.json");
  let existing = {};
  try {
    const parsed = JSON.parse(readTextSafe(stateFile) || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed;
  } catch {
    existing = {};
  }
  let seeded = 0;
  const now = Math.floor(Date.now() / 1000);
  for (const state of states) {
    const name = byLower.get(String(state.apiName).toLowerCase()) || state.apiName;
    if (existing[name] && (existing[name].earned === true || existing[name].earned === 1)) continue;
    existing[name] = { earned: true, earned_time: state.unlockTime || now };
    seeded += 1;
  }
  if (!seeded) return { file: stateFile, seeded: 0 };
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(existing, null, 2));
  return { file: stateFile, seeded };
}

function loaderInstalled(gameDir) {
  return LOADERS.some(name => fs.existsSync(path.join(gameDir, name))) && fs.existsSync(path.join(gameDir, "ColdClientLoader.ini"));
}

module.exports = {
  emulatorBlocker,
  detectGogBuild,
  switchRefusal,
  switchBlockers,
  switchGateFamily,
  LOADER,
  LOADER_X86,
  LOADERS,
  canonicalLoader,
  clientDllFor,
  missingLoaderFiles,
  payloadStatusFor,
  isLoaderName,
  loaderForExe,
  exeMachine,
  PAYLOAD_FILES,
  BACKUP_DIR,
  payloadDir,
  payloadStatus,
  iniText,
  prepare,
  rollbackPrepare,
  discardRollback,
  setLoaderAppId,
  backupOwnedBy,
  restorePolicy,
  preparePolicy,
  loaderInstalled,
  validExeName,
  writeSteamSettings,
  steamApiFileForExe,
  needsStandaloneSteamApi,
  isGDKOnlineFixBuild,
  resolveStandaloneSteamApiDir,
  steamApiPayloadDir,
  manifestTargetDir,
  standaloneApiInstalled,
  installSteamApi,
  goldbergSchemaEntries,
  normalizeSteamId,
  readExistingIdentity,
  readSteamLoginIdentity,
  steamAccountId,
  prefixMatchesSteamAccount,
  preserveIdentity,
  backupRoot,
  readBackupManifest,
  recordBackup,
  hasBackup,
  restoreBackup,
  tenokeDllSwaps,
  tenokeSwapped,
  seedFromTenoke,
};
