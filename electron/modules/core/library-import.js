/**
 * Unified library importers (Phase 5) — pure module, no Electron imports.
 *
 * Sources:
 *   steam   — every installed Steam game from libraryfolders.vdf + appmanifest_*.acf
 *   epic    — installed Epic titles from Heroic (legendary installed.json)
 *   gog     — installed GOG titles from Heroic (gog_store/installed.json)
 *   folder  — user-picked roots, one folder = one game, executable heuristics
 *
 * Every imported/linked game gets an `external_entries` row (source + external_id
 * = appid / Epic app name / GOG appName / install path). That row is the
 * idempotency key: a rescan updates it, links by install path or name to an
 * existing game instead of duplicating, and flags entries that disappeared
 * (`installed = 0`) without deleting the game.
 *
 * VDF parsing + executable-name heuristics are reused from the fork's
 * launcher-discovery.js.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("node:crypto");
const { winePrefixFor, activeOwnPrefixRoot } = require("./prefixPaths");
const { copyGamePrefix } = require("./prefixCopy");
const gameData = require("./gameData");
const goldberg = require("./goldberg");
const { steamLocalStats, steamRoots: defaultSteamRoots } = require("./steam-local");
const {
  parseVdf,
  NON_GAME_EXECUTABLE,
  HELPER,
  SUPPORT_TITLE,
} = require("../library/launcher-discovery");

/** Category every folder-scan import lands in — mirrors the "Folder Scan" custom store. */
const FOLDER_SCAN_CATEGORY = "Store: 📦Folder Scan📦";

const SOURCE_LABELS = {
  steam: "Steam",
  epic: "Epic Games",
  gog: "GOG",
  lutris: "Lutris",
  folder: "Folder scan",
};

function sourceLabel(source) {
  if (SOURCE_LABELS[source]) return SOURCE_LABELS[source];
  if (typeof source === "string" && source.startsWith("rom:")) return "ROM scan";
  return "";
}

function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function normName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function compact(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, m => `\\${m}`);
}

function expandHome(value, homedir) {
  const trimmed = String(value || "").trim();
  if (trimmed === "~") return homedir;
  if (trimmed.startsWith("~/")) return path.join(homedir, trimmed.slice(2));
  return trimmed;
}

// ------------------------------------------------------------------ Steam

/** Every Steam library dir (realpaths, deduped): the roots plus libraryfolders.vdf entries. */
function steamLibraries({ roots, warnings = [] }) {
  const libraries = new Map();
  const add = candidate => {
    if (!candidate || typeof candidate !== "string") return;
    if (!isDirectory(candidate)) return;
    let real;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      real = path.resolve(candidate);
    }
    libraries.set(real, true);
  };
  for (const dir of roots) {
    add(dir);
    for (const vdf of [path.join(dir, "steamapps", "libraryfolders.vdf"), path.join(dir, "config", "libraryfolders.vdf")]) {
      if (!fs.existsSync(vdf)) continue;
      try {
        const folders = parseVdf(fs.readFileSync(vdf, "utf8")).libraryfolders;
        if (!folders) continue;
        for (const [key, value] of Object.entries(folders)) {
          if (/^\d+$/.test(key)) add(typeof value === "string" ? value : value && value.path);
        }
      } catch (error) {
        warnings.push(`libraryfolders.vdf (${vdf}): ${error.message}`);
      }
    }
  }
  return [...libraries.keys()];
}

function scanSteam(options = {}) {
  const homedir = options.homedir || os.homedir();
  const env = options.env || process.env;
  const xdgDataHome = options.xdgDataHome || env.XDG_DATA_HOME || path.join(homedir, ".local", "share");
  const roots = options.steamRoots || defaultSteamRoots({ homedir, env, xdgDataHome });
  // Local Steam account cache (playtime + unlocks) — null when Steam never signed in here
  const stats = steamLocalStats(roots);
  const warnings = [];
  const libraries = steamLibraries({ roots, warnings });

  const entries = [];
  for (const library of libraries) {
    const appsDir = path.join(library, "steamapps");
    let names = [];
    try {
      names = fs.readdirSync(appsDir);
    } catch {
      continue;
    }
    for (const name of names) {
      const match = /^appmanifest_(\d+)\.acf$/i.exec(name);
      if (!match) continue;
      try {
        const data = parseVdf(fs.readFileSync(path.join(appsDir, name), "utf8")).appstate;
        if (!data || typeof data !== "object" || !data.name) {
          warnings.push(`${name}: missing AppState/name`);
          continue;
        }
        if (String(data.appid) !== match[1]) {
          warnings.push(`${name}: appid mismatch`);
          continue;
        }
        // support content, not games
        if (
          String(data.appid) === "228980" ||
          SUPPORT_TITLE.test(data.name) ||
          /^(dlc|tool|music|config)$/i.test(String(data.type || ""))
        ) {
          continue;
        }
        if (data.stateflags !== undefined) {
          if (!/^\d+$/.test(String(data.stateflags)) || !(Number(data.stateflags) & 4)) continue;
        }
        const installdir = String(data.installdir || "");
        if (!installdir || path.isAbsolute(installdir) || /^[a-z]:/i.test(installdir)) {
          warnings.push(`${data.name}: unusable installdir`);
          continue;
        }
        const installPath = path.join(appsDir, "common", installdir);
        const lastPlayed = Number(data.lastplayed);
        const local = stats ? stats.playtime(data.appid) : null;
        const manifestLastPlayed = lastPlayed > 0 ? new Date(lastPlayed * 1000).toISOString() : null;
        const localLastPlayed = (local && local.lastPlayed) || null;
        const localIsNewer =
          Boolean(manifestLastPlayed && localLastPlayed) &&
          Date.parse(localLastPlayed) > Date.parse(manifestLastPlayed);
        const lastPlayedIso = localIsNewer ? localLastPlayed : manifestLastPlayed || localLastPlayed;
        const localAchievements = stats ? stats.achievements(data.appid) : null;
        entries.push({
          source: "steam",
          externalId: String(data.appid),
          name: String(data.name).trim(),
          installPath,
          executable: "",
          installed: isDirectory(installPath),
          sizeBytes: /^\d+$/.test(String(data.sizeondisk)) ? Number(data.sizeondisk) : null,
          lastPlayed: lastPlayedIso,
          ...(local && local.seconds > 0 ? { playtimeSeconds: local.seconds } : {}),
          ...(localAchievements ? { steamAchievements: localAchievements } : {}),
        });
      } catch (error) {
        warnings.push(`${name}: ${error.message}`);
      }
    }
  }
  if (!libraries.length) warnings.push("No Steam library was found");
  return {
    source: "steam",
    entries,
    warnings,
    roots: libraries,
    scannedSources: libraries.length ? ["steam"] : [],
  };
}

// ----------------------------------------------------------------- Heroic

/**
 * Steam install state for one appid, read from the appmanifest in every Steam library:
 * "installed" once StateFlags has bit 4, "installing" while the manifest exists without it
 * (queued / downloading / paused), "none" when no library has the manifest.
 */
function steamInstallStatus(appid, options = {}) {
  const id = String(appid || "").trim();
  if (!/^\d{1,12}$/.test(id)) return { state: "none" };
  const homedir = options.homedir || os.homedir();
  const env = options.env || process.env;
  const xdgDataHome = options.xdgDataHome || env.XDG_DATA_HOME || path.join(homedir, ".local", "share");
  const roots = options.steamRoots || defaultSteamRoots({ homedir, env, xdgDataHome });
  for (const library of steamLibraries({ roots })) {
    const manifest = path.join(library, "steamapps", `appmanifest_${id}.acf`);
    if (!fs.existsSync(manifest)) continue;
    try {
      const data = parseVdf(fs.readFileSync(manifest, "utf8")).appstate;
      if (!data) continue;
      const flags = data.stateflags;
      const installed = flags === undefined || (Number(flags) & 4) === 4;
      const installdir = String(data.installdir || "");
      return {
        state: installed ? "installed" : "installing",
        installDir: installdir ? path.join(library, "steamapps", "common", installdir) : "",
      };
    } catch {
      // truncated manifest (Steam rewrites it mid-install): report installing and let the next poll re-read
      return { state: "installing", installDir: "" };
    }
  }
  return { state: "none" };
}

function scanHeroic(options = {}) {
  const homedir = options.homedir || os.homedir();
  const dir = options.heroicDir || path.join(homedir, ".config", "heroic");
  const warnings = [];
  const entries = [];
  const scannedSources = [];

  let gameConfigs = {};
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    if (cfg && cfg.games && typeof cfg.games === "object") gameConfigs = cfg.games;
  } catch {}

  const makeEntry = (source, item, appName) => {
    if (!appName || !item) return;
    const name = String(item.title || appName).trim();
    const installPath = item.install_path ? String(item.install_path) : "";
    const executableRaw = item.executable ? String(item.executable) : "";
    const executable = executableRaw
      ? path.isAbsolute(executableRaw)
        ? executableRaw
        : path.join(installPath, executableRaw)
      : "";
    const linux = String(item.platform || "").toLowerCase() === "linux" || /\.sh$/i.test(executableRaw);
    const gameConfig = gameConfigs[appName] || {};
    let prefix = linux ? "" : gameConfig.winePrefix || gameConfig.wine_prefix || "";
    if (!linux && !prefix) {
      const guess = path.join(homedir, "Games", "Heroic", "Prefixes", appName);
      if (isDirectory(guess)) prefix = guess;
    }
    entries.push({
      source,
      externalId: String(appName),
      name,
      installPath,
      executable,
      prefix,
      windows: !linux,
      installed: !!installPath && isDirectory(installPath),
      sizeBytes: null,
      lastPlayed: null,
    });
  };

  // Epic (legendary): { AppName: { app_name, title, install_path, executable, is_dlc } }
  let epicStatus = "missing";
  const epicFile = path.join(dir, "legendaryConfig", "legendary", "installed.json");
  if (fs.existsSync(epicFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(epicFile, "utf8"));
      const pairs = Array.isArray(data)
        ? data.map(item => [item.app_name || item.appName, item])
        : Object.entries(data || {});
      for (const [key, item] of pairs) {
        if (!item || item.is_dlc === true) continue;
        makeEntry("epic", item, item.app_name || item.appName || key);
      }
      scannedSources.push("epic");
      epicStatus = "ok";
    } catch (error) {
      epicStatus = "unreadable";
      warnings.push(`Heroic Epic installed.json: ${error.message}`);
    }
  } else {
    warnings.push("Heroic Epic library (legendary installed.json) not found");
  }

  // GOG: { installed: [ { appName, title, install_path, executable, platform } ] }
  let gogStatus = "missing";
  const gogFile = path.join(dir, "gog_store", "installed.json");
  if (fs.existsSync(gogFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(gogFile, "utf8"));
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.installed)
          ? parsed.installed
          : [];
      for (const item of list) {
        if (!item) continue;
        makeEntry("gog", item, item.appName || item.app_name);
      }
      scannedSources.push("gog");
      gogStatus = "ok";
    } catch (error) {
      gogStatus = "unreadable";
      warnings.push(`Heroic GOG installed.json: ${error.message}`);
    }
  } else {
    warnings.push("Heroic GOG library (gog_store/installed.json) not found");
  }

  return {
    source: "heroic",
    entries,
    warnings,
    roots: [dir],
    scannedSources,
    status: { epic: epicStatus, gog: gogStatus },
  };
}

// ------------------------------------------------------------- Epic (native)

const EPIC_APP_NAME_RE = /^[A-Za-z0-9_.:-]+$/;
const EPIC_DEEP_LINK = appName =>
  `com.epicgames.launcher://apps/${appName}?action=launch&silent=true`;

/** Index of the last `/drive_c` path segment in a normalized absolute path, or -1. */
function findDriveC(norm) {
  const markerRe = /\/drive_c(?=\/|$)/gi;
  let at = -1;
  for (let match = markerRe.exec(norm); match; match = markerRe.exec(norm)) at = match.index;
  return at;
}

/** Root of the Wine/Proton prefix containing this manifest directory, or "" if none. */
function winePrefixRoot(manifestDir) {
  const norm = path.resolve(String(manifestDir || "")).replace(/\\/g, "/");
  const at = findDriveC(norm);
  if (at <= 0) return "";
  return path.resolve(norm.slice(0, at));
}

/** Map a Windows path from an Epic manifest (`C:/Program Files/...`) onto the Wine prefix's drive_c. */
function windowsPathInPrefix(raw, manifestDir) {
  const text = String(raw || "").trim();
  const drive = text.match(/^([A-Za-z]):[\\/](.*)$/);
  if (!drive || drive[1].toLowerCase() !== "c") return text;
  const norm = path.resolve(String(manifestDir || "")).replace(/\\/g, "/");
  const at = findDriveC(norm);
  if (at === -1) return text;
  const driveC = path.resolve(norm.slice(0, at + "/drive_c".length));
  const rel = drive[2].replace(/\\/g, "/").split("/").filter(Boolean);
  const candidate = path.resolve(driveC, ...rel);
  // Reject a manifest whose InstallLocation escapes drive_c through ".." segments.
  if (candidate !== driveC && !candidate.startsWith(driveC + path.sep)) return text;
  return candidate;
}

/**
 * Installed games from the official Epic Games Launcher (EGL v2 on Linux, plus
 * classic .item manifests in Wine prefixes). Playnite's Epic integration reads the
 * launcher's .item manifests; EGL v2 keeps the same identity in a JSON-lines journal:
 * namespace:itemId:artifactId is AppName, the launcher's own id for the title.
 */
function scanEpicLocal(options = {}) {
  const homedir = options.homedir || os.homedir();
  const env = options.env || process.env;
  const xdgDataHome = options.xdgDataHome || env.XDG_DATA_HOME || path.join(homedir, ".local", "share");
  const warnings = [];
  const entries = [];
  const roots = [];

  let journalParsed = false;
  const addEntry = raw => {
    const appName = String((raw && raw.appName) || "").trim();
    const installPath = raw && raw.installPath;
    if (!appName) return;
    if (!EPIC_APP_NAME_RE.test(appName)) {
      warnings.push(`Epic game id skipped (unsupported characters): ${appName}`);
      return;
    }
    if (!installPath || !isDirectory(installPath)) return;
    if (entries.some(entry => entry.externalId === appName)) return;
    const basePath = path.resolve(installPath);
    let executable = "";
    if (raw.launchExecutable) {
      // Manifest executables are Windows paths (`Game\Binaries\Win64\Game.exe`); normalize the
      // separators and accept only a relative path that stays inside the install folder.
      const normalized = String(raw.launchExecutable).trim().replace(/\\/g, "/");
      const absoluteOrDrive = normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized);
      const candidate = absoluteOrDrive ? "" : path.resolve(basePath, ...normalized.split("/").filter(Boolean));
      if (candidate && candidate !== basePath && candidate.startsWith(basePath + path.sep)) executable = candidate;
      else warnings.push(`Epic launch executable skipped (outside install folder): ${appName}`);
    }
    entries.push({
      source: "epic",
      externalId: appName,
      name: String(raw.name || path.basename(installPath)).trim(),
      installPath: basePath,
      executable,
      windows: raw.windows !== undefined ? Boolean(raw.windows) : /\.exe$/i.test(raw.launchExecutable || ""),
      installed: true,
      sizeBytes: null,
      lastPlayed: null,
      provider: raw.provider || "",
      launchUri: raw.provider === "egl" ? EPIC_DEEP_LINK(appName) : "",
      prefix: raw.prefix || "",
    });
  };

  const eglDirs = options.epicDataDirs
    ? options.epicDataDirs
    : [path.join(xdgDataHome, "com.epicgames.eglv2"), path.join(homedir, ".local", "share", "com.epicgames.eglv2")];
  const seenDirs = new Set();
  for (const rawDir of eglDirs) {
    const raw = String(rawDir || "").trim();
    if (!raw) continue;
    const dir = path.resolve(raw);
    if (seenDirs.has(dir)) continue;
    seenDirs.add(dir);
    const journal = path.join(dir, "installations.jsonl");
    if (!fs.existsSync(journal)) continue;
    roots.push(dir);
    const latest = new Map();
    try {
      const lines = fs.readFileSync(journal, "utf8").split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        let record;
        try {
          record = JSON.parse(line);
        } catch {
          continue; // torn tail line while the launcher is writing
        }
        if (!record || typeof record !== "object") continue;
        // A header or any Epic installation record proves the journal is readable; random JSON does not.
        if (
          record.version !== undefined ||
          record.writtenAt !== undefined ||
          record.entries !== undefined ||
          record.installationId ||
          record.namespace ||
          record.dir
        ) {
          journalParsed = true;
        }
        // Ignore incomplete/progress records so a pending update never hides an installed game.
        if (record.complete !== true || !record.installationId) continue;
        if (!record.namespace || !record.itemId || !record.artifactId || !record.dir) continue;
        // JSONL is append-only; key by AppName so a re-install (new installationId) replaces the old record.
        latest.set(`${record.namespace}:${record.itemId}:${record.artifactId}`, record);
      }
    } catch (error) {
      warnings.push(`Epic Games Launcher journal (${journal}): ${error.message}`);
    }
    for (const record of latest.values()) {
      addEntry({
        appName: `${record.namespace}:${record.itemId}:${record.artifactId}`,
        name: path.basename(String(record.dir).replace(/[\\/]+$/, "")),
        installPath: String(record.dir),
        launchExecutable: String(record.launchExecutable || ""),
        windows: String(record.platform || "").toLowerCase() === "windows" || /\.exe$/i.test(String(record.launchExecutable || "")),
        provider: "egl",
      });
    }
  }

  // Classic manifests (Playnite's Epic source): C:/ProgramData/Epic/EpicGamesLauncher/Data/Manifests/*.item
  const manifestDirs = options.epicManifestDirs
    ? options.epicManifestDirs
    : [
        path.join(homedir, ".wine", "drive_c", "ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests"),
        String(env.MSP_EPIC_MANIFEST_DIRS || "")
          .split(path.delimiter)
          .map(item => item.trim())
          .filter(Boolean),
      ].flat();
  const manifestSeen = new Set();
  for (const rawDir of manifestDirs) {
    const raw = String(rawDir || "").trim();
    if (!raw) continue;
    const dir = path.resolve(raw);
    if (manifestSeen.has(dir) || !isDirectory(dir)) continue;
    manifestSeen.add(dir);
    roots.push(dir);
    let names = [];
    try {
      names = fs.readdirSync(dir).filter(name => /\.item$/i.test(name));
    } catch (error) {
      warnings.push(`Epic manifests (${dir}): ${error.message}`);
      continue;
    }
    for (const name of names) {
      try {
        const item = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        if (!item || typeof item !== "object" || item.bIsIncompleteInstall === true) continue;
        const appName = String(item.AppName || "").trim();
        if (!appName || !item.InstallLocation) continue;
        const installPath = windowsPathInPrefix(item.InstallLocation, dir);
        if (!isDirectory(installPath)) {
          warnings.push(`${name}: install folder not found (${String(item.InstallLocation)})`);
          continue;
        }
        addEntry({
          appName,
          name: String(item.DisplayName || path.basename(installPath)).trim(),
          installPath,
          launchExecutable: String(item.LaunchExecutable || ""),
          windows: true,
          prefix: winePrefixRoot(dir),
        });
      } catch (error) {
        warnings.push(`${name}: ${error.message}`);
      }
    }
  }

  return {
    source: "epic",
    entries,
    warnings,
    roots,
    // Only a parsed EGL journal may flag Epic rows missing; classic manifests alone cannot tell
    // whether an EGL-only install still exists.
    scannedSources: journalParsed ? ["epic"] : [],
  };
}

// ------------------------------------------------------------------ lutris

/**
 * Installed Lutris games from pga.db (`installed = 1`). The executable normally
 * lives in the per-game YAML config (~/.config/lutris/games/<slug>.yml); the
 * pga.db `executable` column is tried first for older Lutris versions.
 */
function scanLutris(options = {}) {
  const { DatabaseSync } = require("node:sqlite");
  const homedir = options.homedir || os.homedir();
  const dbPath = options.lutrisDb || path.join(homedir, ".local", "share", "lutris", "pga.db");
  const warnings = [];
  const entries = [];
  const scannedSources = [];
  if (!fs.existsSync(dbPath)) {
    warnings.push("Lutris library database (pga.db) not found");
    return { source: "lutris", entries, warnings, roots: [path.dirname(dbPath)], scannedSources };
  }
  let rows = [];
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      rows = db
        .prepare(
          "SELECT id, slug, name, runner, executable, directory, playtime, lastplayed FROM games WHERE installed = 1 ORDER BY name COLLATE NOCASE"
        )
        .all();
    } finally {
      db.close();
    }
    scannedSources.push("lutris");
  } catch (error) {
    warnings.push(`Lutris pga.db: ${error.message}`);
  }
  const configDir = path.join(homedir, ".config", "lutris", "games");
  const defaultPrefix = options.winePrefix || path.join(homedir, "Games", "lutris");
  for (const row of rows) {
    const directory = row.directory ? String(row.directory) : "";
    let executable = row.executable ? String(row.executable) : "";
    if (!executable && row.slug) {
      try {
        const yaml = fs.readFileSync(path.join(configDir, `${row.slug}.yml`), "utf8");
        const match = /^\s*exe:\s*(.+)$/m.exec(yaml);
        if (match) {
          const raw = match[1].trim().replace(/^["']|["']$/g, "");
          executable = path.isAbsolute(raw) ? raw : path.join(directory, raw);
        }
      } catch {
        // no per-game config — executable stays empty (set it in Launch options)
      }
    }
    const runner = String(row.runner || "").toLowerCase();
    const windows = runner === "wine";
    const name = String(row.name || row.slug || "").trim();
    if (!name) continue;
    entries.push({
      source: "lutris",
      externalId: `lutris:${row.id}`,
      name,
      installPath: directory,
      executable,
      prefix: windows ? row.prefix || defaultPrefix : "",
      windows,
      installed: !!directory && isDirectory(directory),
      sizeBytes: null,
      lastPlayed: row.lastplayed ? new Date(Number(row.lastplayed) * 1000).toISOString() : null,
      playtimeSeconds: Number(row.playtime) > 0 ? Math.round(Number(row.playtime)) : 0,
    });
  }
  return { source: "lutris", entries, warnings, roots: [path.dirname(dbPath)], scannedSources };
}

// ------------------------------------------------------------ folder scan

const EXE_EXT = /\.(exe|sh|appimage|x86_64|x86|amd64|arm64|aarch64|bin)$/i;
const ELF_MAGIC = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
/**
 * A game executable: .exe, a Linux launch script or named binary suffix, or an
 * extensionless ELF program (Unity/LÖVE native exports ship as `Game`).
 */
function isGameExecutable(name, fullPath) {
  if (EXE_EXT.test(name)) return true;
  if (path.extname(name) || name.startsWith(".")) return false;
  let fd;
  try {
    fd = fs.openSync(fullPath, "r");
    const header = Buffer.alloc(4);
    return fs.readSync(fd, header, 0, 4, 0) === 4 && header.equals(ELF_MAGIC);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
const SKIP_DIR =
  /^(redist|_redist|redistributables?|__installer|__redist|support|docs?|manual|soundtrack|extras?|tools?|engine|crashreporter)$/i;

const NOISE_EXECUTABLE =
  /crs[-_]|checkenv|bootstrapper|attestation|injector|cleaner|selector|walkthrough|\bguide\b|crashlogs|start_protected_game|bugsplat|bssndrpt/i;
// Real game-folder markers used as evidence when no embedded Steam App ID is present.
const GAME_MARKER_FILES = new Map([
  ["steam_api.dll", "Steam API libraries"],
  ["steam_api64.dll", "Steam API libraries"],
  ["steamclient.dll", "Steam API libraries"],
  ["steamclient64.dll", "Steam API libraries"],
  ["unityplayer.dll", "Unity runtime"],
  ["gameassembly.dll", "Unity runtime"],
  ["unitycrashhandler64.exe", "Unity runtime"],
  ["unitycrashhandler32.exe", "Unity runtime"],
  ["data.win", "GameMaker data"],
]);

/**
 * Every plausible game executable inside `dir` (up to 4 folders deep), best match first:
 * name similarity, file size (the game binary is usually the largest), depth, and noise words.
 * Same-named copies in nested folders are collapsed to one entry.
 */
function collectExecutables(dir, dirName) {
  const candidates = [];
  const queue = [{ dir, depth: 0 }];
  let visited = 0;
  while (queue.length && visited <= 400) {
    const { dir: current, depth } = queue.shift();
    let listing;
    try {
      listing = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of listing) {
      if (++visited > 400) break;
      if (entry.name.startsWith(".")) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < 4 && !SKIP_DIR.test(entry.name) && !JUNK_DIR.test(entry.name)) {
          queue.push({ dir: full, depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile() || !isGameExecutable(entry.name, full)) continue;
      if (NON_GAME_EXECUTABLE.test(entry.name) || HELPER.test(entry.name) || SUPPORT_TITLE.test(entry.name)) continue;
      candidates.push({ path: full, depth, name: entry.name });
    }
  }
  const dirKey = compact(dirName);
  const scored = candidates.map(candidate => {
    const base = compact(candidate.name.replace(EXE_EXT, ""));
    let score = 0;
    if (base && base === dirKey) score += 100;
    else if (base && dirKey && (dirKey.startsWith(base) || base.startsWith(dirKey) || (base.length >= 4 && dirKey.endsWith(base)))) score += 60;
    else if (base && dirKey && base.length >= 5 && dirKey.includes(base)) score += 30;
    score -= candidate.depth * 10;
    score -= candidate.name.length / 20;
    // noise words sink helper binaries, but a title that literally matches its folder keeps its name score
    if (base !== dirKey && NOISE_EXECUTABLE.test(candidate.name)) score -= 80;
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(candidate.path).size;
    } catch {}
    // big binaries are almost always the game itself; log-scaled so a 200 MB exe does not bury an exact name match
    if (sizeBytes > 0) score += Math.min(60, Math.log2(sizeBytes / (1024 * 1024) + 1) * 9);
    return { ...candidate, sizeBytes, score };
  });
  scored.sort((a, b) => b.score - a.score);
  // collapse same-named copies (platform/x64 mirrors etc.) to the highest-scoring one
  const seenNames = new Set();
  return scored.filter(candidate => {
    const key = candidate.name.toLowerCase();
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });
}

function findGameExecutable(dir, dirName) {
  return collectExecutables(dir, dirName)[0] || null;
}

function folderGameEntry(installPath, name) {
  const exe = findGameExecutable(installPath, name);
  if (!exe) return null;
  return {
    source: "folder",
    externalId: installPath,
    name: String(name || "").trim(),
    installPath,
    executable: exe.path,
    windows: /\.exe$/i.test(exe.path),
    installed: true,
    sizeBytes: null,
    lastPlayed: null,
  };
}

function subdirectories(root, warnings) {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter(child => child.isDirectory())
      .map(child => child.name)
      .filter(name => !name.startsWith(".") && !/^(lost\+found|system volume information)$/i.test(name));
  } catch (error) {
    if (warnings) warnings.push(`${root}: ${error.message}`);
    return [];
  }
}

/**
 * One root → game entries. Handles the three layouts bulk folders use:
 *   root/Game/…game.exe          (one folder = one game, the common case)
 *   root/Publisher/Game/…game.exe (a folder whose sub-folders are games)
 *   root/…game.exe                (the root itself is a single game)
 */
const GENERIC_GAME_DIRS = /^(bin|binaries|win64|win32|x64|x86|64|32|game|build|exe)$/i;
// Junk / helper folders that are never games (redistributables, installers, crash handlers…)
const JUNK_DIR =
  /^(?:_.*|.*redist.*|redistributables?|directx.*|vcredist.*|dotnet.*|prerequisites?|support|docs?|manuals?|soundtracks?|ost|installers?|easyanticheat|battleye|unitycrashhandler.*|crashreport.*|dxsetup)$/i;

/** Real path (symlinks resolved) for reliable folder comparisons. */
function canonicalPath(value) {
  const resolved = path.resolve(String(value || ""));
  try {
    const real = fs.realpathSync(resolved);
    return process.platform === "win32" ? real.toLowerCase() : real;
  } catch {
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  }
}

/** Folders owned by official launchers (Steam, Epic, GOG, Lutris): folder scans never import them. */
function officialLauncherPaths({ db, homedir = os.homedir(), env = process.env, warnings = [] }) {
  const out = new Set();
  const addEntries = entries => {
    for (const entry of entries || []) {
      if (entry && entry.installPath) out.add(canonicalPath(entry.installPath));
    }
  };
  if (db) {
    try {
      const rows = db
        .prepare(
          "SELECT install_path FROM external_entries WHERE source IN ('steam','epic','gog','lutris') AND install_path IS NOT NULL AND install_path <> ''"
        )
        .all();
      for (const row of rows) out.add(canonicalPath(row.install_path));
    } catch {}
  }
  let steamScan = null;
  try {
    steamScan = scanSteam({ homedir, env });
    addEntries(steamScan.entries);
  } catch (error) {
    warnings.push(`Steam records unavailable: ${error.message}`);
  }
  try {
    const heroic = scanHeroic({ homedir, env });
    addEntries(heroic.entries);
    for (const warning of heroic.warnings || []) {
      if (!/not found/i.test(warning)) warnings.push(warning); // surface corrupt files, not "Heroic not installed"
    }
  } catch (error) {
    warnings.push(`Heroic records unavailable: ${error.message}`);
  }
  try {
    addEntries(scanEpicLocal({ homedir, env }).entries);
  } catch (error) {
    warnings.push(`Epic records unavailable: ${error.message}`);
  }
  try {
    addEntries(scanLutris({ homedir, env }).entries);
  } catch (error) {
    warnings.push(`Lutris records unavailable: ${error.message}`);
  }
  return { list: [...out], steamScan };
}

function scanFolderRoot(root, warnings) {
  const folders = collectRootCandidates(root);
  if (warnings) {
    const covered = new Set(folders.map(folder => path.relative(root, folder.dir).split(path.sep)[0]));
    for (const child of subdirectories(root)) {
      if (SKIP_DIR.test(child) || JUNK_DIR.test(child) || GENERIC_GAME_DIRS.test(child)) continue;
      if (!covered.has(child)) warnings.push(`${child}: no game executable found — skipped`);
    }
  }
  if (!folders.length) return [];
  return folders
    .map(folder => {
      const exe = folder.direct[0];
      if (!exe) return null;
      return {
        source: "folder",
        externalId: folder.dir,
        name: folder.name,
        installPath: folder.dir,
        executable: exe.path,
        windows: /\.exe$/i.test(exe.path),
        installed: true,
        sizeBytes: null,
        lastPlayed: null,
      };
    })
    .filter(Boolean);
}

function scanFolders(options = {}) {
  const homedir = options.homedir || os.homedir();
  const warnings = [];
  const entries = [];
  const { list: officialList } = officialLauncherPaths({
    db: options.db,
    homedir,
    env: options.env || process.env,
    warnings,
  });
  const isOfficialFolder = dir => {
    const canonical = canonicalPath(dir);
    return officialList.some(base => canonical === base || canonical.startsWith(base + path.sep));
  };
  const roots = (options.roots || []).filter(root => typeof root === "string" && root.trim());
  for (const rootRaw of roots) {
    const root = path.resolve(expandHome(rootRaw, homedir));
    let stat;
    try {
      stat = fs.statSync(root);
    } catch (error) {
      warnings.push(`${root}: ${error.message}`);
      continue;
    }
    if (!stat.isDirectory()) {
      warnings.push(`${root}: not a folder`);
      continue;
    }
    if (isOfficialFolder(root)) continue; // official launcher library — handled by its own importer
    entries.push(...scanFolderRoot(root, warnings).filter(entry => !isOfficialFolder(entry.installPath)));
  }
  return {
    source: "folders",
    entries,
    warnings,
    roots,
    scannedSources: roots.length ? ["folder"] : [],
  };
}

/** Executables directly in `dir` (plus generic sub-folders like bin/ or Binaries/Win64). */
function directExecutables(dir) {
  const out = [];
  const queue = [{ dir, depth: 0 }];
  while (queue.length) {
    const { dir: current, depth } = queue.shift();
    let listing;
    try {
      listing = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of listing) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(current, entry.name);
      if (entry.isFile()) {
        if (isGameExecutable(entry.name, full) && !NON_GAME_EXECUTABLE.test(entry.name) && !HELPER.test(entry.name)) {
          out.push({ path: full, name: entry.name, depth });
        }
      } else if (depth < 3 && entry.isDirectory() && GENERIC_GAME_DIRS.test(entry.name)) {
        queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return out;
}

/** One bounded folder walk: embedded Steam App ID (steam_appid.txt / *.ini) + game-folder markers. */
function inspectFolder(dir) {
  const markers = new Set();
  const queue = [{ dir, depth: 0 }];
  let visited = 0;
  while (queue.length && visited < 800) {
    const { dir: current, depth } = queue.shift();
    let listing;
    try {
      listing = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of listing) {
      if (++visited > 800) break;
      if (entry.name.startsWith(".")) continue;
      const full = path.join(current, entry.name);
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (depth < 2 && lower === "engine") markers.add("Unreal Engine content");
        if (depth < 4 && !SKIP_DIR.test(entry.name) && !JUNK_DIR.test(entry.name)) {
          queue.push({ dir: full, depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (markers.size < 3) {
        if (GAME_MARKER_FILES.has(lower)) markers.add(GAME_MARKER_FILES.get(lower));
        else if (/\.(ucas|utoc)$/i.test(entry.name)) markers.add("Unreal content");
        else if (/\.pck$/i.test(entry.name)) markers.add("Godot data");
      }
      try {
        if (lower === "steam_appid.txt") {
          const raw = fs.readFileSync(full, "utf8").slice(0, 64).trim();
          const match = /^(\d{2,10})/.exec(raw);
          if (match && match[1] !== "480") {
            return { appid: match[1], file: entry.name, markers: [...markers].slice(0, 3) };
          }
        } else if (lower.endsWith(".ini")) {
          if (fs.statSync(full).size > 1024 * 1024) continue;
          const raw = fs.readFileSync(full, "utf8");
          const match = /\b(?:AppId|AppID|SteamAppId)\s*=\s*"?([0-9]{2,10})"?/i.exec(raw);
          if (match && match[1] !== "480") {
            return { appid: match[1], file: entry.name, markers: [...markers].slice(0, 3) };
          }
        }
      } catch {}
    }
  }
  return { appid: null, file: null, markers: [...markers].slice(0, 3) };
}

/**
 * Walk one root up to `maxDepth` folders deep and return the game folders found
 * (a folder whose own level — or a generic bin/ sub-folder — holds a game executable).
 */
function collectRootCandidates(root, maxDepth = 4, budget = { visited: 0, capped: false }, onVisit = null) {
  const out = [];
  let children = [];
  try {
    children = subdirectories(root);
  } catch {
    children = [];
  }
  for (const child of children) {
    if (SKIP_DIR.test(child) || JUNK_DIR.test(child) || GENERIC_GAME_DIRS.test(child)) continue;
    if (++budget.visited > 20000) {
      budget.capped = true;
      break;
    }
    if (onVisit) onVisit(budget.visited);
    const childPath = path.join(root, child);
    // A folder with its own game executable (directly or in a generic bin/ folder) is ONE game —
    // helper sub-folders like t2r-steam/ or t2r-maps/ never split it into extra entries.
    if (directExecutables(childPath).length === 0) {
      // A "publisher" folder: two or more sub-folders that each hold a game with a DIFFERENT
      // executable. Same-named executables (steam/PBZ.exe + platform/steam/PBZ.exe) are
      // alternative launches of ONE game, so that folder stays a single entry.
      const nested = [];
      let nestedSubs = [];
      try {
        nestedSubs = subdirectories(childPath);
      } catch {
        nestedSubs = [];
      }
      for (const subName of nestedSubs) {
        if (SKIP_DIR.test(subName) || JUNK_DIR.test(subName)) continue;
        if (++budget.visited > 20000) {
          budget.capped = true;
          break;
        }
        if (onVisit) onVisit(budget.visited);
        const subPath = path.join(childPath, subName);
        const exes = collectExecutables(subPath, subName);
        if (exes.length) nested.push({ dir: subPath, name: subName, direct: exes });
      }
      const nestedExeNames = new Set(
        nested.map(item => String((item.direct[0] || {}).name || "").toLowerCase()).filter(Boolean)
      );
      if (nested.length >= 2 && nestedExeNames.size === nested.length) {
        out.push(...nested);
        continue;
      }
    }
    // One folder = one game: gather every executable inside it (wrappers and the real exe
    // both offered) and let the embedded-app-id / name checks run across the whole folder.
    const exes = collectExecutables(childPath, child);
    if (exes.length) out.push({ dir: childPath, name: child, direct: exes });
  }
  if (!out.length) {
    const direct = collectExecutables(root, path.basename(root));
    if (direct.length) out.push({ dir: root, name: path.basename(root), direct });
  }
  return out;
}

const folderKey = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * AnkerGames-style scan across several "Where to look" folders: rates every game folder
 * Sure (matches a Steam record by appid/name), Likely (embedded Steam App ID or game-file
 * evidence) or Possible (names only, with or without a clear executable), exposes every
 * executable in the folder so the user can pick the right one, and skips anything already in
 * the library (folder scans add no duplicates).
 */
function scanFolderCandidates({ db, roots = [], homedir = os.homedir(), env = process.env, onProgress = null }) {
  const normalizedRoots = [];
  const normalizedInputs = [];
  const canonicalRoots = [];
  const skippedRoots = [];
  const dedupedRoots = [];
  const warnings = [];
  const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
  for (const raw of roots) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const expanded = expandHome(raw, homedir);
    if (!expanded) continue;
    const dir = path.resolve(expanded);
    if (!isDirectory(dir)) {
      skippedRoots.push({ path: dir, error: "Folder not found" });
      continue;
    }
    // canonical paths so symlinked / nested roots never scan the same folder twice
    const canonical = canonicalPath(dir);
    const coveredIdx = canonicalRoots.findIndex(existing => inside(canonical, existing));
    if (coveredIdx !== -1) {
      dedupedRoots.push({ path: dir, input: raw, coveredBy: normalizedRoots[coveredIdx] });
      continue;
    }
    for (let i = canonicalRoots.length - 1; i >= 0; i -= 1) {
      if (inside(canonicalRoots[i], canonical)) {
        dedupedRoots.push({ path: normalizedRoots[i], input: normalizedInputs[i], coveredBy: dir });
        canonicalRoots.splice(i, 1);
        normalizedRoots.splice(i, 1);
        normalizedInputs.splice(i, 1);
      }
    }
    canonicalRoots.push(canonical);
    normalizedRoots.push(dir);
    normalizedInputs.push(raw);
  }

  // Steam records: installed Steam games (local manifests) + Steam-imported library entries
  const steamRows = db
    .prepare(
      "SELECT e.external_id AS appid, g.name AS name FROM external_entries e JOIN games g ON g.id = e.game_id WHERE e.source = 'steam'"
    )
    .all();
  const steamByAppid = new Map();
  const steamByName = new Map();
  for (const row of steamRows) {
    steamByAppid.set(String(row.appid), row.name);
    steamByName.set(folderKey(row.name), row.name);
  }
  // Official launcher games (Steam / Epic / GOG / Lutris) are handled by their own importers, never by a folder scan
  const { list: officialList, steamScan } = officialLauncherPaths({ db, homedir, env, warnings });
  for (const entry of (steamScan && steamScan.entries) || []) {
    const appid = String(entry.externalId || "");
    if (appid && !steamByAppid.has(appid)) steamByAppid.set(appid, entry.name);
    const key = folderKey(entry.name);
    if (key && !steamByName.has(key)) steamByName.set(key, entry.name);
  }
  // callers pass the already-resolved canonical folder so we do not realpath twice per candidate
  const isOfficialFolder = canonical =>
    officialList.some(base => canonical === base || canonical.startsWith(base.endsWith(path.sep) ? base : base + path.sep));

  const groups = { sure: [], likely: [], possible: [] };
  const seenPaths = new Set();
  const budget = { visited: 0, capped: false };
  let alreadyInLibrary = 0;
  let officialSkipped = 0;
  for (let rootIndex = 0; rootIndex < normalizedRoots.length; rootIndex += 1) {
    const root = normalizedRoots[rootIndex];
    const reportVisit = visited =>
      onProgress?.({ root, rootIndex, roots: normalizedRoots.length, visited, folders: seenPaths.size });
    for (const folder of collectRootCandidates(root, 4, budget, reportVisit)) {
      const canonicalFolder = canonicalPath(folder.dir);
      if (seenPaths.has(canonicalFolder)) continue;
      seenPaths.add(canonicalFolder);
      if (JUNK_DIR.test(folder.name)) continue;
      if (isOfficialFolder(canonicalFolder)) {
        officialSkipped += 1;
        continue;
      }
      const executables = (folder.direct || [])
        .slice(0, 12)
        .map(candidate => ({ path: candidate.path, name: candidate.name }));
      const inspected = inspectFolder(folder.dir);
      const embedded = inspected.appid ? { appid: inspected.appid, file: inspected.file } : null;
      const byAppid = embedded ? steamByAppid.get(embedded.appid) : null;
      const byName = steamByName.get(folderKey(folder.name)) || null;
      const name = byAppid || byName || folder.name;
      const evidence = [];
      let confidence = "possible";
      if (embedded) {
        evidence.push(`Steam App ID ${embedded.appid} in ${embedded.file}`);
        confidence = byAppid ? "sure" : "likely";
        if (byAppid) evidence.push("Matches Steam library record");
      }
      if (byName) {
        confidence = "sure";
        if (!byAppid) evidence.push(`Matches Steam library: ${byName}`);
      }
      // _CommonRedist alone is weak evidence (repack boilerplate); only engine/runtime markers promote.
      if (confidence === "possible" && inspected.markers.length) {
        evidence.push(`Game files: ${inspected.markers.join(", ")}`);
        confidence = "likely";
      }
      const entry = {
        source: "folder",
        externalId: folder.dir,
        name,
        installPath: folder.dir,
        executable: executables[0]?.path || "",
        windows: /\.exe$/i.test(executables[0]?.path || ""),
        installed: true,
      };
      reportVisit(budget.visited);
      const row = {
        root,
        rootName: path.basename(root),
        relativePath: path.relative(root, folder.dir).split(path.sep).join("/"),
        installPath: folder.dir,
        name,
        confidence,
        evidence,
        executables,
        appid: embedded ? embedded.appid : "",
      };
      const plan = planEntry(db, entry);
      if (plan.action !== "new") {
        // Already in the library: still listed (the UI greys it out, unticked) so the scan shows
        // why the folder was left out and "Not this game" can correct a wrong match.
        alreadyInLibrary += 1;
        const known = libraryFolderOf(db, plan.gameId);
        row.inLibrary = true;
        row.inLibraryName = known.name;
        row.inLibraryPath = known.path;
        // flagged "from another folder" unless one of the existing game's folders is this one
        row.inLibraryElsewhere =
          known.paths.length > 0 && !known.paths.some(dir => canonicalPath(dir) === canonicalFolder);
      }
      groups[confidence].push(row);
    }
  }
  if (budget.capped) warnings.push("Scan stopped early after 20,000 folders — add a narrower folder to see the rest");
  return {
    roots: normalizedRoots,
    skippedRoots,
    dedupedRoots,
    warnings,
    groups,
    counts: {
      found: groups.sure.length + groups.likely.length + groups.possible.length,
      alreadyInLibrary,
      officialSkipped,
      sure: groups.sure.length,
      likely: groups.likely.length,
      possible: groups.possible.length,
    },
  };
}

/** Import the ticked scan results with the executable the user chose for each folder. */
async function importFolderSelections({ db, library, selections = [], prefixesDir = "", homedir = os.homedir(), onProgress = null, isCancelled = null }) {
  const entries = [];
  const warnings = [];
  const seen = new Set();
  for (const selection of Array.isArray(selections) ? selections : []) {
    const installPath = selection && typeof selection.installPath === "string" ? selection.installPath.trim() : "";
    const canonical = installPath ? canonicalPath(installPath) : "";
    if (!installPath || seen.has(canonical)) continue;
    seen.add(canonical);
    if (!isDirectory(installPath)) {
      warnings.push(`${installPath}: no longer found`);
      continue;
    }
    const name = (String((selection && selection.name) || "").trim()) || path.basename(installPath);
    let executable = selection && typeof selection.executable === "string" ? selection.executable.trim() : "";
    if (executable) {
      // Only a launch target that really lives inside the game folder is accepted from the renderer
      const resolved = path.resolve(executable);
      const folderRoot = path.resolve(installPath);
      if (!resolved.startsWith(folderRoot + path.sep) || !isGameExecutable(path.basename(resolved), resolved)) executable = "";
    }
    if (!executable || !fs.existsSync(executable)) {
      const found = findGameExecutable(installPath, name);
      executable = found ? found.path : "";
    }
    if (!executable) {
      warnings.push(`${installPath}: no game executable found`);
      continue;
    }
    // an adopted game-data prefix (another launcher's saves) must be an existing absolute folder
    let prefix = selection && typeof selection.prefix === "string" ? selection.prefix.trim() : "";
    if (prefix) {
      const expanded = expandHome(prefix, homedir);
      prefix = path.isAbsolute(expanded) ? path.resolve(expanded) : "";
      // only a real prefix (drive_c or pfx/ inside) is accepted — never an arbitrary folder
      if (!prefix || !winePrefixFor(prefix)) {
        warnings.push(`${name}: game data folder is not a Wine prefix — a new prefix will be created`);
        prefix = "";
      }
    }
    entries.push({
      source: "folder",
      externalId: installPath,
      name,
      installPath,
      executable,
      windows: /\.exe$/i.test(executable),
      installed: true,
      sizeBytes: null,
      lastPlayed: null,
      appid: /^\d+$/.test(String((selection && selection.appid) || "")) ? String(selection.appid) : "",
      // "Add anyway": the folder matches a game already in the library, but the user wants a
      // separate Folder Scan entry for it (its own game row, original untouched)
      addAnyway: Boolean(selection && selection.addAnyway),
      prefix,
      // "copy" (default for the folder-scan picker) clones the prefix into the game's own prefix;
      // without the flag the prefix is shared in place
      prefixCopy: Boolean(prefix && selection && selection.copyPrefix),
    });
  }
  const summary = await importEntries({ db, entries, library, scannedSources: [], prefixesDir, onProgress, isCancelled });
  const { copyFailures = [], failed = [], ...rest } = summary;
  const failedLines = (Array.isArray(failed) ? failed : []).map(item => `${item.name}: ${item.error}`);
  return { ...rest, warnings: [...warnings, ...copyFailures, ...failedLines] };
}

/**
 * "Where is this game already installed?" — asked by the Add game wizard after a metadata pick so the
 * How to run step can be prefilled. Order: Steam manifest by app id (else title), Epic/GOG/Lutris
 * records, then the user's scan folders (name match only, same walk as the folder scan).
 * Returns { found: true, source, appid, name, installPath, executable, sizeBytes, windows, matchedBy, capped }
 * (capped = the folder walk hit its 20k-folder budget) or { found: false } / { found: false, capped: true }.
 */
function locateInstalledGame({ name = "", appid = "", roots = [], homedir = os.homedir(), env = process.env } = {}) {
  const wantedAppid = /^\d+$/.test(String(appid || "")) ? String(appid) : "";
  const wantedName = folderKey(name);
  const looseName = compact(name);
  if (!wantedAppid && !wantedName) return { found: false };

  // "Brawlhalla: Digital Deluxe" still finds "Brawlhalla" — but only when BOTH keys are long enough
  // that a short entry like "Do" cannot prefix-match half the library.
  const closeName = candidate => {
    if (!looseName || looseName.length < 4) return false;
    const key = compact(candidate);
    return Boolean(key) && key.length >= 4 && (key.startsWith(looseName) || looseName.startsWith(key));
  };
  const pick = (entries, byAppid) => {
    // entries whose install folder is gone (manifest left behind after an uninstall) do not count
    const list = (entries || []).filter(entry => entry.installed !== false);
    if (wantedAppid && byAppid) {
      const hit = list.find(entry => String(entry.externalId || "") === wantedAppid);
      if (hit) return { entry: hit, matchedBy: "appid" };
    }
    if (wantedName) {
      const exact = list.find(entry => folderKey(entry.name) === wantedName);
      if (exact) return { entry: exact, matchedBy: "name" };
    }
    const partial = list.find(entry => closeName(entry.name));
    if (partial) return { entry: partial, matchedBy: "partial" };
    return null;
  };

  let match = null;
  try {
    match = pick(scanSteam({ homedir, env }).entries, true);
  } catch {}
  if (!match) {
    try {
      match = pick(scanEpicLocal({ homedir, env }).entries, false);
    } catch {}
  }
  if (!match) {
    try {
      match = pick(scanHeroic({ homedir, env }).entries, false);
    } catch {}
  }
  if (!match) {
    try {
      match = pick(scanLutris({ homedir, env }).entries, false);
    } catch {}
  }
  if (match) {
    const entry = match.entry;
    const folderThere = Boolean(entry.installPath) && isDirectory(entry.installPath);
    let executable = entry.executable || "";
    if (!executable && folderThere) {
      const found = findGameExecutable(entry.installPath, entry.name);
      executable = found ? found.path : "";
    }
    if (folderThere) {
      return {
        found: true,
        source: entry.source,
        appid: entry.source === "steam" ? String(entry.externalId || wantedAppid) : "",
        name: entry.name,
        installPath: entry.installPath || "",
        executable,
        sizeBytes: entry.sizeBytes === undefined ? null : entry.sizeBytes,
        windows: entry.windows !== undefined ? Boolean(entry.windows) : /\.exe$/i.test(executable),
        matchedBy: match.matchedBy,
      };
    }
  }

  // Scan folders the user added in the Scan folder tab (names only — the folder scan's own walk).
  const scanRoots = (Array.isArray(roots) ? roots : []).map(root => String(root || "").trim()).filter(Boolean);
  let capped = false;
  if (scanRoots.length && wantedName) {
    const budget = { visited: 0, capped: false };
    for (const rootRaw of scanRoots) {
      const root = path.resolve(expandHome(rootRaw, homedir));
      if (!isDirectory(root)) continue;
      for (const folder of collectRootCandidates(root, 4, budget)) {
        if (folderKey(folder.name) !== wantedName && !closeName(folder.name)) continue;
        const exe = folder.direct[0];
        if (!exe) continue;
        return {
          found: true,
          source: "folder",
          appid: "",
          name: folder.name,
          installPath: folder.dir,
          executable: exe.path,
          sizeBytes: null,
          windows: /\.exe$/i.test(exe.path),
          matchedBy: "folder",
          capped: budget.capped,
        };
      }
    }
    capped = budget.capped;
  }
  return capped ? { found: false, capped: true } : { found: false };
}

/** Default "Where to look" folder: ~/Games (official launcher libraries are handled by their own importers). */
function suggestScanRoots(options = {}) {
  const homedir = options.homedir || os.homedir();
  const out = [];
  const games = path.resolve(path.join(homedir, "Games"));
  if (isDirectory(games)) out.push(games);
  return { roots: out };
}

// --------------------------------------------------------------- launching

function buildLaunchConfig(entry) {
  if (typeof entry.source === "string" && entry.source.startsWith("rom:")) {
    // emulator games resolve the binary + args from the platform's emulator profile at launch
    return { runner: "emulator", executable: "", args: "", workingDir: "", env: {}, prefix: "" };
  }
  if (entry.source === "steam") {
    return {
      runner: "steam",
      executable: `steam://rungameid/${entry.externalId}`,
      args: "",
      workingDir: "",
      env: {},
      prefix: "",
    };
  }
  if (entry.provider === "egl" && entry.launchUri) {
    // EGL owns the game's install + runtime; its deep link starts the title through the launcher.
    return {
      runner: "command",
      executable: "xdg-open",
      args: entry.launchUri,
      workingDir: entry.installPath || "",
      env: {},
      prefix: "",
    };
  }
  const windows = entry.windows !== undefined ? entry.windows : /\.exe$/i.test(entry.executable || "");
  return {
    runner: windows ? "proton" : "native",
    executable: entry.executable || "",
    args: "",
    workingDir: entry.installPath || "",
    env: {},
    prefix: windows ? entry.prefix || "" : "",
  };
}

// ----------------------------------------------------------- import/merge

function insertEntry(db, gameId, entry, now, installed) {
  db.prepare(
    `INSERT INTO external_entries
       (game_id, source, external_id, install_path, installed, size_bytes, last_played, executable, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, external_id) DO UPDATE SET
       game_id = excluded.game_id,
       install_path = excluded.install_path,
       installed = excluded.installed,
       size_bytes = COALESCE(excluded.size_bytes, external_entries.size_bytes),
       last_played = COALESCE(excluded.last_played, external_entries.last_played),
       executable = excluded.executable,
       last_seen_at = excluded.last_seen_at`
  ).run(
    gameId,
    entry.source,
    entry.externalId,
    entry.installPath || "",
    installed,
    entry.sizeBytes === undefined ? null : entry.sizeBytes,
    entry.lastPlayed || null,
    entry.executable || "",
    now,
    now
  );
}

/** The external_entries row for a store link (source + external id), if any. */
function externalLinkFor(db, source, externalId) {
  return db.prepare("SELECT id, game_id FROM external_entries WHERE source = ? AND external_id = ?").get(source, externalId);
}

/**
 * Find the game an entry belongs to: the existing external link first, then a
 * game whose launch config points inside the install path, then a game with
 * the same name (preferring the same source).
 */
function planEntry(db, entry) {
  const link = externalLinkFor(db, entry.source, entry.externalId);
  if (link && db.prepare("SELECT 1 AS ok FROM games WHERE id = ?").get(link.game_id)) {
    return { action: "existing", gameId: link.game_id, linkId: Number(link.id) };
  }
  if (entry.installPath) {
    const install = trimSlash(entry.installPath);
    const byPath = db
      .prepare(
        `SELECT game_id FROM launch_configs
          WHERE rtrim(working_dir, '/') = ? OR executable = ? OR executable LIKE ? ESCAPE '\\'
          ORDER BY (rtrim(working_dir, '/') = ?) DESC LIMIT 1`
      )
      .get(install, install, `${escapeLike(install)}/%`, install);
    if (byPath) return { action: "link", gameId: byPath.game_id };
  }
  const wantSource = sourceLabel(entry.source);
  const byName = db
    .prepare(
      "SELECT id FROM games WHERE lower(trim(name)) = ? ORDER BY (source = ?) DESC, id LIMIT 1"
    )
    .get(normName(entry.name), wantSource);
  if (byName) return { action: "link", gameId: byName.id };
  const fuzzy = fuzzyConsoleMatch(db, entry);
  if (fuzzy) return { action: "link", gameId: fuzzy };
  return { action: "new" };
}

/**
 * Where an existing library game lives: install folder, launch working dir, executable folder.
 * Folder scans use it to tell "already in your library" from "…from another folder".
 */
function libraryFolderOf(db, gameId) {
  const row = db
    .prepare(
      `SELECT g.name AS name, g.install_dir AS installDir, lc.working_dir AS workingDir, lc.executable AS executable
         FROM games g LEFT JOIN launch_configs lc ON lc.game_id = g.id
        WHERE g.id = ?`
    )
    .get(gameId);
  if (!row) return { name: "", path: "", paths: [] };
  const paths = [row.installDir, row.workingDir, row.executable ? path.dirname(row.executable) : ""].filter(
    dir => dir && path.isAbsolute(dir)
  );
  return { name: row.name || "", path: paths[0] || "", paths };
}

/** Diacritic/punctuation-free lowercase form used to compare ROM titles with library names. */
function slugName(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * ROM scans only: match a ROM title against existing games on the same console
 * when one slug contains the other ("Pokémon Diamond" ↔ "Pokemon Diamond USA
 * NDS-LGC", "Pokémon FireRed" ↔ "Pokemon - FireRed Version"). Exact name
 * matching already ran, so this only catches release-name variants.
 */
function fuzzyConsoleMatch(db, entry) {
  if (!entry.platform || !String(entry.source).startsWith("rom:")) return null;
  const entrySlug = slugName(entry.name);
  if (entrySlug.length < 5) return null;
  const rows = db
    .prepare(
      "SELECT g.id, g.name FROM games g JOIN platforms p ON p.id = g.platform_id WHERE lower(p.name) = lower(?)"
    )
    .all(entry.platform);
  let best = null;
  let bestLen = 0;
  for (const row of rows) {
    const slug = slugName(row.name);
    if (slug.length < 5) continue;
    if (slug === entrySlug) return row.id;
    const [longer, shorter] = entrySlug.startsWith(slug) ? [entrySlug, slug] : slug.startsWith(entrySlug) ? [slug, entrySlug] : [null, null];
    if (!longer) continue;
    // "…version2" must not link to "…version": a numeric-only tail is a different game
    if (/^v?\d/.test(longer.slice(shorter.length))) continue;
    if (slug.length > bestLen) {
      best = row.id;
      bestLen = slug.length;
    }
  }
  return best;
}

/** Steam store link for an app id found in a scanned folder (never the 480 placeholder). */
function steamLinkFor(appid) {
  const clean = String(appid || "").trim();
  if (!/^\d+$/.test(clean) || clean === "480") return null;
  return { kind: "store", label: "Steam", url: `https://store.steampowered.com/app/${clean}` };
}

/** Fill missing source / launch config / last-played on an existing game. */
async function mergeIntoGame(db, library, gameId, entry, prefixesDir = "", copyFailures = [], onCopy = null, isCancelled = null) {
  const game = library.getGame(db, gameId);
  if (!game) return;
  const manualEdits = library.getManualEdits ? library.getManualEdits(db, gameId) : { fields: {}, art: {} };
  const lockedLaunch = Boolean(manualEdits.fields && manualEdits.fields.launchConfig);
  let launchRepair = false;
  const patch = {};
  const label = sourceLabel(entry.source);
  if (!game.source && label) patch.source = label;
  const link = steamLinkFor(entry.appid);
  if (link && !(game.links || []).some(item => /steampowered\.com\/app\//i.test(item.url || ""))) {
    patch.links = [...(game.links || []), link];
  }
  if (!game.installDir && entry.installPath) patch.installDir = entry.installPath;
  const current = game.launchConfig;
  const wanted = buildLaunchConfig(entry);
  const usablePrefix = Boolean(wanted.prefix && winePrefixFor(wanted.prefix));
  const needsFullConfig = !current || !String(current.executable || "").trim();
  const wineCapableCurrent = Boolean(
    current &&
      !needsFullConfig &&
      !String(current.prefix || "").trim() &&
      (current.runner === "proton" || current.runner === "wine" || /\.exe$/i.test(String(current.executable || "")))
  );
  // a re-import must not clone over the prefix this game already took its copy from
  const alreadyCopiedFromSource = Boolean(
    current && !String(current.prefix || "") && current.prefixSource === wanted.prefix
  );
  const adoptPrefix =
    Boolean(entry.prefixCopy && usablePrefix) &&
    !alreadyCopiedFromSource &&
    ((needsFullConfig && (wanted.executable || wanted.runner === "emulator")) || wineCapableCurrent);
  let copySource = "";
  if (adoptPrefix && prefixesDir) {
    try {
      const targetDir = activeOwnPrefixRoot({
        prefixesDir,
        gameId,
        launchConfig: current || {},
      });
      if (onCopy) onCopy(entry.name || game.name);
      await gameData.copyOrReusePrefix({ db, prefixesDir, gameId, targetDir, source: wanted.prefix, isCancelled });
      copySource = wanted.prefix;
    } catch (error) {
      if (error && error.code === "MSP_CANCELLED") throw error;
      copyFailures.push(`${entry.name || game.name}: ${error.message} — a new prefix will be created`);
    }
  }
  const copiedAt = new Date().toISOString();
  const copiedConfig = copySource
    ? {
        ...wanted,
        prefix: "",
        prefixSource: copySource,
        prefixCopiedAt: copiedAt,
        prefixSets: gameData.rememberActiveCopy({
          prefixesDir,
          gameId,
          launchConfig: current || wanted,
          source: copySource,
          copiedAt,
        }).prefixSets,
      }
    : null;
  if (!lockedLaunch) {
    if (needsFullConfig) {
      // emulator games carry no binary here — the profile supplies it at launch
      if (copiedConfig) patch.launchConfig = copiedConfig;
      else if (adoptPrefix) patch.launchConfig = { ...wanted, prefix: "" };
      else if (wanted.executable || wanted.runner === "emulator") patch.launchConfig = wanted;
    } else if (wineCapableCurrent && usablePrefix) {
      if (entry.prefixCopy) {
        if (copiedConfig) {
          patch.launchConfig = {
            ...current,
            prefix: "",
            prefixSource: copySource,
            prefixCopiedAt: copiedAt,
            prefixSets: copiedConfig.prefixSets || current.prefixSets,
          };
        } else if (adoptPrefix) {
          patch.launchConfig = { ...current, prefix: "" };
        }
      } else {
        // an adopted data home still applies when an existing Wine/Proton launch has no prefix yet
        patch.launchConfig = { ...current, prefix: wanted.prefix };
      }
    }
  }
  // The Epic launcher owns its installs, but never rewrite a hand-tuned launch config:
  // only an empty config gets the EGL deep link, and installDir follows the journal only when
  // it is empty or the old folder is gone (e.g. after a move/reinstall).
  if (entry.provider === "egl" && wanted.runner === "command") {
    const currentIsEgl =
      current && current.runner === "command" && /com\.epicgames\.launcher:\/\//.test(String(current.args || ""));
    if (currentIsEgl) {
      // Epic can re-publish a title under a new app path; repoint the deep link's base while
      // keeping the user's extra query args and env.
      const currentArgs = String(current.args || "");
      const wantedBase = String(wanted.args || "").split("?")[0];
      const currentBase = currentArgs.split("?")[0];
      if (wantedBase && currentBase !== wantedBase) {
        // Keep the user's query verbatim (encoding, order, duplicates); only ensure the
        // launcher's own action/silent flags exist.
        const qIndex = currentArgs.indexOf("?");
        const currentQuery = qIndex === -1 ? "" : currentArgs.slice(qIndex + 1);
        const fallbackQuery = String(wanted.args || "").split("?").slice(1).join("?");
        let query = currentQuery || fallbackQuery;
        if (!/(?:^|&)action=/.test(query) || !/(?:^|&)silent=/.test(query)) {
          const flags = [];
          if (!/(?:^|&)action=/.test(query)) flags.push("action=launch");
          if (!/(?:^|&)silent=/.test(query)) flags.push("silent=true");
          query = query ? `${query}&${flags.join("&")}` : flags.join("&");
        }
        patch.launchConfig = { ...current, args: `${wantedBase}?${query}` };
        launchRepair = true;
      }
    } else if (!lockedLaunch && !String((current && current.executable) || "").trim()) {
      patch.launchConfig = { ...wanted, env: (current && current.env) || wanted.env };
    }
    const currentDir = trimSlash(game.installDir || "");
    if (entry.installPath && (!currentDir || !isDirectory(game.installDir))) {
      patch.installDir = entry.installPath;
    }
  }
  // Categories handed in on the entry (store-account owned imports carry their Store: category)
  const extraCategories = Array.isArray(entry.categories) ? entry.categories.filter(Boolean) : [];
  if (extraCategories.length) {
    const have = new Set((game.categories || []).map(item => item.name));
    const missing = extraCategories.filter(name => !have.has(name));
    if (missing.length) patch.categories = [...(game.categories || []).map(item => item.name), ...missing];
  }
  if (!game.lastPlayedAt && entry.lastPlayed) patch.lastPlayedAt = entry.lastPlayed;
  // A launcher's own playtime is only ever raised: it must never shrink a total the user already has.
  // A total the user corrected by hand (setPlaytime) stays authoritative across re-imports.
  const importedPlaytime = Number(entry.playtimeSeconds) || 0;
  const manualPlaytime = db.prepare("SELECT 1 AS ok FROM kv WHERE key = ?").get(library.playtimeLockKey(gameId));
  if (!manualPlaytime && importedPlaytime > 0 && Number(game.playtimeSeconds || 0) < importedPlaytime) {
    patch.playtimeSeconds = Math.round(importedPlaytime);
  }
  if (Object.keys(patch).length) {
    const updated = library.updateGame(db, gameId, patch, {
      automatic: true,
      overrideFields: launchRepair ? ["launchConfig"] : [],
    });
    // copying data into a Goldberg-launched game: carry the copied emulator's SteamID into Goldberg
    if (copySource && updated) {
      const lc = (updated.launchConfig) || {};
      if (lc.executable && goldberg.isLoaderName(path.basename(lc.executable))) {
        try {
          goldberg.preserveIdentity({
            gameDir: path.dirname(lc.executable),
            prefix: lc.prefix || path.join(prefixesDir, gameId),
          });
        } catch {
          // identity carry-over must never fail an import
        }
      }
    }
  }
}

function epicPrunedKeys(db, entries) {
  const scannedEpicIds = new Set(entries.filter(entry => entry.source === "epic" && entry.externalId).map(entry => String(entry.externalId)));
  const gameIds = new Set();
  for (const entry of entries) {
    if (entry.source !== "epic" || entry.provider !== "egl" || !entry.externalId) continue;
    const plan = planEntry(db, entry);
    if (plan && plan.gameId) gameIds.add(plan.gameId);
  }
  const pruned = new Set();
  for (const gameId of gameIds) {
    for (const row of db.prepare("SELECT external_id FROM external_entries WHERE game_id = ? AND source = 'epic'").all(gameId)) {
      if (!scannedEpicIds.has(String(row.external_id))) pruned.add(`epic\u0000${row.external_id}`);
    }
  }
  return pruned;
}

function missingCandidates(db, entries, scannedSources) {
  const seen = new Set(entries.map(entry => `${entry.source}\u0000${entry.externalId}`));
  const pruned = epicPrunedKeys(db, entries);
  const out = [];
  for (const source of scannedSources) {
    for (const row of db
      .prepare("SELECT external_id FROM external_entries WHERE source = ? AND installed = 1")
      .all(source)) {
      const key = `${source}\u0000${row.external_id}`;
      if (!seen.has(key) && !pruned.has(key)) out.push(row.external_id);
    }
  }
  return out;
}

/** Dry-run: what would an import do? Writes nothing. */
function previewImport({ db, entries, scannedSources }) {
  const actions = { new: [], linked: [], existing: [] };
  const seen = new Set();
  for (const entry of entries) {
    const key = `${entry.source}\u0000${entry.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const plan = planEntry(db, entry);
    if (plan.action === "new") actions.new.push(entry.name);
    else if (plan.action === "link") actions.linked.push(entry.name);
    else actions.existing.push(entry.name);
  }
  const sources = scannedSources || [...new Set(entries.map(entry => entry.source))];
  const missing = missingCandidates(db, entries, sources);
  return {
    total: actions.new.length + actions.linked.length + actions.existing.length,
    newCount: actions.new.length,
    linkedCount: actions.linked.length,
    existingCount: actions.existing.length,
    missingCount: missing.length,
    newNames: actions.new.slice(0, 20),
    linkedNames: actions.linked.slice(0, 20),
    missingNames: missing.slice(0, 20),
    warnings: [],
  };
}

/** Run the import. Existing links are updated, vanished entries flagged installed=0. */
async function importEntries({ db, entries, library, scannedSources, prefixesDir = "", onProgress = null, isCancelled = null }) {
  const now = new Date().toISOString();
  const seen = new Set();
  const importedIds = [];
  const copyFailures = [];
  let imported = 0;
  let linked = 0;
  let existing = 0;
  let flaggedInstalledMissing = 0;

  // Steam's local stats ride on the entry: schema → definitions, unlock bits → unlocks
  let achievementsUnlocked = 0;
  const applyLocalAchievements = (gameId, entry) => {
    if (!entry.steamAchievements || !Array.isArray(entry.steamAchievements.achievements)) return;
    try {
      const merged = require("./achievements").mergeSteamLocal(db, gameId, entry.steamAchievements);
      achievementsUnlocked += Number((merged && merged.unlocked) || 0);
    } catch (error) {
      console.error(`[import] Steam local achievements for ${entry.name}: ${error.message}`);
    }
  };

  const failed = [];
  let cancelled = false;
  const copyTotal = entries.filter(item => item && item.prefixCopy).length;
  let copyIndex = 0;
  const reportCopy = name => {
    copyIndex += 1;
    if (onProgress) onProgress({ phase: "copy", index: copyIndex, total: Math.max(copyTotal, copyIndex), name });
  };
  let processed = 0;
  for (const entry of entries) {
    if (isCancelled && isCancelled()) {
      cancelled = true;
      break;
    }
    // yield to the event loop on large imports so IPC, timers and window events keep flowing
    if (processed++ % 8 === 0) await new Promise(resolve => setImmediate(resolve));
    if (!entry || !entry.source || !entry.externalId || !entry.name) continue;
    const key = `${entry.source}\u0000${entry.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let createdId = null;
    let createdPrefixDir = null;
    try {
      const installed = entry.installed === false ? 0 : 1;
      const plan = entry.addAnyway ? { action: "new" } : planEntry(db, entry);

      if (plan.action === "existing") {
        // keep the stored install path / executable when the incoming entry has none (an owned-list
        // import knows only ids/names — it must not wipe what the installed-game scanner found)
        db.prepare(
          `UPDATE external_entries SET install_path = CASE WHEN ? != '' THEN ? ELSE install_path END,
             installed = ?, size_bytes = COALESCE(?, size_bytes),
             last_played = COALESCE(?, last_played),
             executable = CASE WHEN ? != '' THEN ? ELSE executable END, last_seen_at = ? WHERE id = ?`
        ).run(
          entry.installPath || "",
          entry.installPath || "",
          installed,
          entry.sizeBytes === undefined ? null : entry.sizeBytes,
          entry.lastPlayed || null,
          entry.executable || "",
          entry.executable || "",
          now,
          plan.linkId
        );
        await mergeIntoGame(db, library, plan.gameId, entry, prefixesDir, copyFailures, reportCopy, isCancelled);
        applyLocalAchievements(plan.gameId, entry);
        existing++;
      } else if (plan.action === "link") {
        insertEntry(db, plan.gameId, entry, now, installed);
        await mergeIntoGame(db, library, plan.gameId, entry, prefixesDir, copyFailures, reportCopy, isCancelled);
        applyLocalAchievements(plan.gameId, entry);
        linked++;
      } else {
        let launchConfig = buildLaunchConfig(entry);
        let newId = null;
        // copy mode: clone the source prefix into the game's own prefix before the row is created
        if (entry.prefixCopy && launchConfig.prefix && winePrefixFor(launchConfig.prefix)) {
          const source = launchConfig.prefix;
          if (prefixesDir) {
            try {
              newId = crypto.randomUUID();
              reportCopy(entry.name);
              await gameData.copyOrReusePrefix({ db, prefixesDir, gameId: newId, source, isCancelled });
              createdPrefixDir = path.join(prefixesDir, newId);
              const lcBase = {
                ...launchConfig,
                prefix: "",
                prefixSource: source,
                prefixCopiedAt: now,
              };
              launchConfig = {
                ...lcBase,
                prefixSets: gameData.rememberActiveCopy({
                  prefixesDir,
                  gameId: newId,
                  launchConfig: lcBase,
                  source,
                  copiedAt: now,
                }).prefixSets,
              };
            } catch (error) {
              if (error && error.code === "MSP_CANCELLED") throw error;
              copyFailures.push(`${entry.name}: ${error.message} — a new prefix will be created`);
              launchConfig = { ...launchConfig, prefix: "" };
              newId = null;
            }
          } else {
            launchConfig = { ...launchConfig, prefix: "" };
          }
        }
        const input = {
          name: entry.name,
          source: sourceLabel(entry.source),
          launchConfig,
        };
        if (newId) input.id = newId;
        // games added from the folder scan belong to the "Folder Scan" store (a user-editable store)
        if (entry.source === "folder") input.categories = [FOLDER_SCAN_CATEGORY];
        if (Array.isArray(entry.categories) && entry.categories.length) {
          input.categories = [...(input.categories || []), ...entry.categories.filter(Boolean)];
        }
        if (entry.installPath) input.installDir = entry.installPath;
        if (entry.platform) input.platform = entry.platform;
        if (entry.lastPlayed) input.lastPlayedAt = entry.lastPlayed;
        if (Number(entry.playtimeSeconds) > 0) input.playtimeSeconds = Math.round(Number(entry.playtimeSeconds));
        const link = steamLinkFor(entry.appid);
        if (link) input.links = [link];
        const game = library.createGame(db, input);
        createdId = game.id;
        // "Add anyway" duplicates must not steal the folder's existing external link (insertEntry
        // upserts on source+external_id): only link when nothing owns that key yet
        const keyTaken = Boolean(entry.addAnyway && externalLinkFor(db, entry.source, entry.externalId));
        if (!keyTaken) insertEntry(db, game.id, entry, now, installed);
        applyLocalAchievements(game.id, entry);
        importedIds.push(game.id);
        createdId = null;
        createdPrefixDir = null;
        imported++;
      }
      if (!installed) flaggedInstalledMissing++;
    } catch (error) {
      // One bad entry must not abort the rest of the import: report it and keep going.
      if (createdPrefixDir) {
        try {
          fs.rmSync(createdPrefixDir, { recursive: true, force: true });
        } catch {
          // orphan cleanup is best effort
        }
      }
      if (createdId) {
        try {
          library.deleteGame(db, createdId);
        } catch {
          // leave the row rather than lose the original failure
        }
      }
      if (error && error.code === "MSP_CANCELLED") {
        if (error.partial) copyFailures.push(`${entry.name || entry.externalId}: ${error.message}`);
        cancelled = true;
        break;
      }
      const message = error && error.message ? error.message : String(error);
      failed.push({ name: entry.name || entry.externalId || "Unknown", source: entry.source, error: message });
      console.error(`[import] ${entry.name || entry.externalId}: ${message}`);
    }
  }

  // A cancelled run leaves the rest of the scan unvisited — never prune links or flag games
  // missing from a partial pass.
  const toFlag = [];
  if (!cancelled) {
    // An Epic republish changes the AppName: drop superseded/missing Epic links for games that now
    // have an EGL entry, while keeping every Epic link that is still present in this scan.
    const scannedEpicIds = new Set(entries.filter(entry => entry.source === "epic" && entry.externalId).map(entry => String(entry.externalId)));
    const eglGameIds = new Set();
    for (const entry of entries) {
      if (entry.source !== "epic" || entry.provider !== "egl" || !entry.externalId) continue;
      const row = externalLinkFor(db, "epic", entry.externalId);
      if (row) eglGameIds.add(row.game_id);
    }
    for (const gameId of eglGameIds) {
      for (const row of db.prepare("SELECT id, external_id FROM external_entries WHERE game_id = ? AND source = 'epic'").all(gameId)) {
        if (!scannedEpicIds.has(String(row.external_id))) db.prepare("DELETE FROM external_entries WHERE id = ?").run(row.id);
      }
    }

    // entries of the scanned sources that did not show up this scan → flagged missing
    const sources = scannedSources || [...new Set(entries.map(entry => entry.source))];
    for (const source of sources) {
      for (const row of db
        .prepare("SELECT id, external_id FROM external_entries WHERE source = ? AND installed = 1")
        .all(source)) {
        if (!seen.has(`${source}\u0000${row.external_id}`)) toFlag.push(row.id);
      }
    }
    for (const id of toFlag) {
      db.prepare("UPDATE external_entries SET installed = 0 WHERE id = ?").run(id);
    }
  }

  return {
    total: seen.size,
    imported,
    importedIds,
    linked,
    existing,
    missing: toFlag.length,
    missingInstalls: flaggedInstalledMissing,
    achievementsUnlocked,
    copyFailures,
    failed,
    failedCount: failed.length,
    cancelled,
  };
}

/** Run the right scanner for a source id (shared by IPC + tests). */
function scanSource(source, options = {}) {
  if (source === "steam") return scanSteam(options);
  if (source === "heroic") {
    // Heroic's Epic entries import under `epic`; flag them missing only when this machine has no
    // official EGL/classic Epic source (otherwise EGL-only rows would be falsely flagged).
    const heroic = scanHeroic(options);
    const local = scanEpicLocal(options);
    const hasLocalEpic = local.scannedSources.includes("epic") || (local.roots || []).length > 0;
    return {
      ...heroic,
      scannedSources: heroic.scannedSources.filter(item => item === "gog" || (item === "epic" && !hasLocalEpic)),
      warnings: heroic.warnings || [],
    };
  }
  if (source === "epic") {
    const local = scanEpicLocal(options);
    const heroic = scanHeroic(options);
    const entries = [...local.entries];
    for (const entry of heroic.entries.filter(item => item.source === "epic")) {
      if (!entries.some(existing => existing.externalId === entry.externalId)) entries.push(entry);
    }
    // An unreadable EGL journal must not flag existing Epic rows missing, even when Heroic's
    // Epic list is readable; only treat epic as scanned when our own source parsed, or when no
    // local EGL/classic source exists at all (Heroic-only setups).
    let scannedSources = [];
    const heroicEpicUnreadable = Boolean(heroic.status && heroic.status.epic === "unreadable");
    if (!heroicEpicUnreadable) {
      if (local.scannedSources.includes("epic")) scannedSources = ["epic"];
      else if (!(local.roots || []).length) {
        scannedSources = heroic.scannedSources.filter(item => item === "epic");
      }
    }
    const warnings = [...local.warnings];
    for (const warning of heroic.warnings || []) {
      if (/GOG/i.test(warning)) continue;
      // "Heroic Epic library not found" is noise when the official launcher answered.
      if (/not found/i.test(warning) && (local.entries.length || local.roots.length)) continue;
      warnings.push(warning);
    }
    return {
      source,
      entries,
      warnings,
      roots: [...local.roots, ...(heroic.roots || [])],
      scannedSources,
    };
  }
  if (source === "gog") {
    const heroic = scanHeroic(options);
    return {
      ...heroic,
      source,
      entries: heroic.entries.filter(entry => entry.source === source),
      scannedSources: heroic.scannedSources.filter(item => item === source),
      warnings: (heroic.warnings || []).filter(warning => !/Epic/i.test(warning)),
    };
  }
  if (source === "lutris") return scanLutris(options);
  if (source === "folders") return scanFolders(options);
  throw new Error(`Unknown import source: ${source}`);
}

module.exports = {
  scanSteam,
  steamInstallStatus,
  scanHeroic,
  scanEpicLocal,
  scanLutris,
  scanFolders,
  scanSource,
  sourceLabel,
  buildLaunchConfig,
  previewImport,
  importEntries,
  scanFolderCandidates,
  importFolderSelections,
  suggestScanRoots,
  locateInstalledGame,
  planEntry,
  SOURCE_LABELS,
  findGameExecutable,
  collectExecutables,
};
