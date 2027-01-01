/**
 * Local achievement watcher core (Phase 9, pure — no Electron imports).
 *
 * DRM-free emulators write achievement state to disk (Goldberg/GSE, RUNE/CODEX,
 * OnlineFix, EMPRESS, …). This module knows where those files live (inside the
 * game's Proton prefix + native Linux Goldberg dirs), how to read them, and how
 * to merge unlocks into the launcher DB. The Steam metadata provider reads the
 * keyless public schema page steamcommunity.com/achievements/<appid>.
 *
 * Goldberg user file format (verified against gse_fork source):
 *   { "<api_name>": { "earned": true, "earned_time": <unix seconds> }, ... }
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { driveCsOf, isInsideDir } = require("./prefixPaths");

const MAX_SCAN_DIRS = 400;
const RAZOR_TAG_SCAN_BYTES = 1024 * 1024;
const RAZOR_STEAM_DLL_SCAN_BYTES = 2 * 1024 * 1024;
// Electron Steamworks packages sit 6 levels deep: resources/app.asar.unpacked/node_modules/steamworks.js/dist/win64
const MAX_SCAN_DEPTH = 8;
const UE_PROBE_MAX_LIFT = 4;
const SPACEWAR_APPID = "480";
const EMU_CONFIG_FILES = ["OnlineFix.ini", "steam_emu.ini", "valve.ini", "ALI213.ini", "hlm.ini", "ds.ini", "SteamConfig.ini"];
const EMU_CONFIG_LOWER = new Set(EMU_CONFIG_FILES.map(name => name.toLowerCase()));
const R1_LOADER_NAMES = new Set(["uplay_r1_loader.dll", "uplay_r1_loader64.dll", "uplay_r164.dll", "upc_r1_loader.dll", "upc_r1_loader64.dll"]);

/** Emulator families the watcher knows how to name and read (supported = state paths/parsers exist). */
const EMULATORS = {
  goldberg: { label: "Goldberg", supported: true },
  gse: { label: "Goldberg (GSE)", supported: true },
  rune: { label: "RUNE", supported: true },
  codex: { label: "CODEX", supported: true },
  cpy: { label: "CPY", supported: true },
  onlinefix: { label: "OnlineFix", supported: true },
  empress: { label: "EMPRESS", supported: true },
  tenoke: { label: "TENOKE", supported: true },
  hoodlum: { label: "Hoodlum", supported: true },
  steam_emu: { label: "Steam emu", supported: true },
  uplay_r2: { label: "Goldberg Uplay R2", supported: true },
  uplay_r1: { label: "Mini_Uplay R1", supported: true },
  uplay_orbit: { label: "RELOADED Uplay (Orbit)", supported: false },
  lumaplay: { label: "LumaPlay (Uplay R1)", supported: true },
  rpcs3: { label: "RPCS3 (PS3)", supported: true },
  manual: { label: "Steam link", supported: true },
  linked: { label: "Steam link", supported: true },
  steam: { label: "Steam", supported: true },
  sovereign: { label: "SOVEREIGN", supported: true },
  sse: { label: "SmartSteamEmu", supported: false },
  // Razor1911 releases come in two shapes: a fully patched crack with no Steam API layer (RDR2,
  // unsupported below) and a Razor1911 Steam emulator DLL with ISteamUserStats + .1911 state (RDR1).
  razor1911steam: { label: "Razor1911 Steam", supported: true },
  razor1911: { label: "Razor1911", supported: false },
  flt: { label: "FLT", supported: false },
  skidrow: { label: "SKIDROW", supported: true },
  unknown: { label: "Unknown emulator", supported: false },
};

function emulatorInfo(id) {
  const key = String(id || "").toLowerCase();
  const info = EMULATORS[key] || { label: key ? key.toUpperCase() : "Unknown emulator", supported: false };
  return { id: key || "unknown", label: info.label, supported: info.supported };
}

/** Whether unlocks are pulled automatically from a local state reader (not a manual checklist). */
function isAutoTracked({ retro, emulator, entry }) {
  if (retro) return true;
  if (!entry) return false;
  if (entry.emulatorMismatch) return false;
  return Boolean(emulatorInfo(emulator).supported);
}

const EMULATOR_OVERRIDE_PREFIX = "emulator_override:";
const APPID_BINDING_PREFIX = "achievement_appid:";
// a pinned state file is parsed with readFileSync on every change — keep it a sane size
const MAX_PINNED_STATE_BYTES = 5 * 1024 * 1024;

function appidBindingKey(gameId) {
  return `${APPID_BINDING_PREFIX}${gameId}`;
}

/** kv keys of the schema fetch clock (last success / last attempt) for a game. */
function appidFetchClockKeys(gameId) {
  return [`achievement_meta:${gameId}`, `achievement_attempt:${gameId}`];
}

/** Forget the old appid's fetch clock so refreshStale()/gate() treat the binding as unfetched. */
function resetAppidFetchClock(db, gameId) {
  for (const key of appidFetchClockKeys(gameId)) db.prepare("DELETE FROM kv WHERE key = ?").run(key);
}

/**
 * Explicit Steam appid binding for a game: achievement_appid kv → Steam meta → imported external
 * id → Steam store/community link. One resolver for the Goldberg card and the watcher.
 */
function resolveBoundAppid(db, gameId) {
  const kvRow = db.prepare("SELECT value FROM kv WHERE key = ?").get(appidBindingKey(gameId));
  if (kvRow && /^[0-9]+$/.test(String(kvRow.value || "").trim())) return String(kvRow.value).trim();
  const meta = getAchievementMeta(db, gameId);
  if (meta.provider === "steam" && /^[0-9]+$/.test(String(meta.sourceId || ""))) return String(meta.sourceId);
  const externalRow = db
    .prepare("SELECT external_id FROM external_entries WHERE game_id = ? AND source = 'steam' LIMIT 1")
    .get(gameId);
  if (externalRow && /^[0-9]+$/.test(String(externalRow.external_id || ""))) return String(externalRow.external_id);
  for (const link of db.prepare("SELECT url FROM game_links WHERE game_id = ?").all(gameId)) {
    const match = /(?:steamcommunity\.com|store\.steampowered\.com)\/app\/(\d+)/.exec(String(link.url || ""));
    if (match) return match[1];
  }
  return "";
}

/** Synthetic/aggregate ids that are never a real emulator family to pin (derived from EMULATORS). */
const SYNTHETIC_EMULATORS = new Set(["manual", "linked", "steam", "rpcs3", "unknown"]);
/** Real emulator families a user may pin in an override. */
const OVERRIDABLE_EMULATORS = Object.keys(EMULATORS).filter(id => EMULATORS[id].supported && !SYNTHETIC_EMULATORS.has(id));

function isOverridableEmulator(id) {
  return OVERRIDABLE_EMULATORS.includes(String(id || "").toLowerCase());
}

/** { id, label } options for the manual emulator picker. */
function emulatorFamilyOptions() {
  return OVERRIDABLE_EMULATORS.map(id => ({ id, label: EMULATORS[id].label }));
}

/** Nearest numeric (Steam appid shaped) folder name walking up from a state file / folder. */
function nearestNumericFolder(target, levels = 3) {
  let dir = target;
  try {
    if (fs.statSync(dir).isFile()) dir = path.dirname(dir);
  } catch {
    // keep the path as given
  }
  for (let i = 0; i < levels; i++) {
    const base = path.basename(dir);
    if (/^[0-9]{1,9}$/.test(base) && base !== String(SPACEWAR_APPID)) return base;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}

/** Emulator family implied by a save/state file path (Goldberg/GSE, RUNE, CODEX, ...). */
function stateFamilyFromPath(normPath) {
  if (/\/goldberg steamemu saves\//.test(normPath)) return "goldberg";
  if (/\/gse saves\//.test(normPath)) return "gse";
  if (/\/goldberg uplayemu saves\//.test(normPath)) return "uplay_r2";
  if (/\/r1 uplayemu saves\//.test(normPath)) return "uplay_r1";
  if (/\/steam\/rune\//.test(normPath)) return "rune";
  if (/\/(?:appdata\/roaming\/)?steam\/codex\//.test(normPath)) return "codex";
  if (/\/steam\/cpy\//.test(normPath)) return "cpy";
  if (/\/(?:steam\/)?empress\//.test(normPath)) return "empress";
  if (/\/onlinefix\//.test(normPath)) return "onlinefix";
  if (/\/steamdata\/user_stats\.ini$/.test(normPath)) return "tenoke";
  if (/\/\.1911\/achievement$/.test(normPath)) return "razor1911steam";
  if (/\/steamemu\/(?:userstats\/(?:achiev\.ini)?)?$/.test(normPath)) return "skidrow";
  return "";
}

/** Case-insensitive state-file lookup inside a folder (Wine paths are mixed-case; Linux is not). */
function findStateCandidate(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return "";
  }
  const files = entries.filter(entry => entry.isFile()).map(entry => entry.name);
  for (const wanted of ["achievements.json", "achievements.ini", "user_stats.ini", "SOVEREIGN.ini"]) {
    const hit = files.find(name => name.toLowerCase() === wanted.toLowerCase());
    if (hit) return path.join(dir, hit);
  }
  // SKIDROW keeps SteamEmu/UserStats/achiev.ini (distinct from RELOADED's RLD!/.../achiev.ini)
  const baseDir = path.basename(dir).toLowerCase();
  if (baseDir === "userstats" || baseDir === "steamemu") {
    const direct = baseDir === "userstats"
      ? files.find(name => name.toLowerCase() === "achiev.ini")
      : "";
    if (direct) return path.join(dir, direct);
    const usSub = entries.find(entry => entry.isDirectory() && entry.name.toLowerCase() === "userstats");
    if (usSub) {
      try {
        const hit = fs.readdirSync(path.join(dir, usSub.name)).find(name => name.toLowerCase() === "achiev.ini");
        if (hit) return path.join(dir, usSub.name, hit);
      } catch {
        // unreadable UserStats folder
      }
    }
  }
  const stats = entries.find(entry => entry.isDirectory() && entry.name.toLowerCase() === "stats");
  if (stats) {
    try {
      const hit = fs.readdirSync(path.join(dir, stats.name)).find(name => name.toLowerCase() === "achievements.ini");
      if (hit) return path.join(dir, stats.name, hit);
    } catch {
      // unreadable Stats folder
    }
  }
  return "";
}

/**
 * Inspect a user-picked emulator file or folder and infer what the manual override can fill:
 * family, appid and/or state file. Used by the "Browse file / Browse folder" pickers so users
 * never have to know family names or where an emulator keeps its saves.
 */
function inferEmulatorSource(targetPath) {
  const empty = { path: "", kind: "", emulator: "", appid: "", statePath: "" };
  const raw = String(targetPath || "").trim();
  if (!raw) return empty;
  let resolved;
  try {
    resolved = fs.realpathSync(path.resolve(raw));
  } catch {
    return empty;
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    return empty;
  }
  const result = { path: resolved, kind: stat.isDirectory() ? "dir" : "file", emulator: "", appid: "", statePath: "" };
  const setFamily = id => {
    if (id && isOverridableEmulator(id)) result.emulator = id;
  };
  const norm = resolved.replace(/\\/g, "/").toLowerCase();
  const base = path.basename(resolved).toLowerCase();
  if (stat.isDirectory()) {
    if (base === ".1911") {
      setFamily("razor1911steam");
      const stateFile = path.join(resolved, "achievement");
      if (fs.existsSync(stateFile) && fs.statSync(stateFile).isFile()) result.statePath = stateFile;
      return result;
    }
    if (base === "steam_settings") {
      setFamily("goldberg");
      const appid = goldbergSettingsAppid(resolved);
      if (appid) result.appid = appid;
    } else {
      const detected = detectEmulator(resolved, []);
      if (detected) {
        setFamily(detected.emulator);
        if (detected.appid) result.appid = detected.appid;
      }
      if (!result.emulator) setFamily(stateFamilyFromPath(`${norm}/`));
      const steamKeyed = result.emulator !== "uplay_r1" && result.emulator !== "uplay_r2" && result.emulator !== "lumaplay";
      if (!result.appid && steamKeyed) result.appid = nearestNumericFolder(resolved);
    }
    const stateFile = findStateCandidate(resolved);
    if (stateFile) result.statePath = stateFile;
    return result;
  }
  let readTextValue = null;
  const readText = () => {
    if (readTextValue === null) {
      readTextValue = /\.(ini|txt|json|cfg|conf)$/i.test(base) ? fileHead(resolved, 512 * 1024) : "";
    }
    return readTextValue;
  };
  const iniAppId = text => {
    const parsed = appidFromIni(parseIni(text));
    return parsed && parsed.appid ? parsed.appid : "";
  };
  if (isRazor1911SteamDllFile(base) && isRazor1911SteamDll(resolved)) {
    setFamily("razor1911steam");
    return result;
  }
  if (base === "steam_emu.ini") {
    setFamily(steamEmuFamily(readText()));
    result.appid = iniAppId(readText());
    return result;
  }
  if (base.endsWith(".rne")) {
    setFamily("rune");
    const sibling = path.join(path.dirname(resolved), "steam_emu.ini");
    if (fs.existsSync(sibling)) result.appid = iniAppId(fileHead(sibling, 512 * 1024));
    return result;
  }
  if (base === "coldclientloader.ini") {
    setFamily("goldberg");
    result.appid = iniAppId(readText());
    return result;
  }
  if (base === "tenoke.ini") {
    setFamily("tenoke");
    const parsed = parseTenokeIni(readText());
    if (parsed && parsed.appid && parsed.appid !== SPACEWAR_APPID) result.appid = parsed.appid;
    return result;
  }
  if (base === "sovereign.ini") {
    setFamily("sovereign");
    result.appid = iniAppId(readText());
    result.statePath = resolved;
    return result;
  }
  if (base === "onlinefix.ini") {
    const parsed = appidFromIni(parseIni(readText()));
    setFamily("onlinefix");
    result.appid = parsed && parsed.appid ? parsed.appid : "";
    return result;
  }
  if (EMU_CONFIG_LOWER.has(base)) {
    const parsed = appidFromIni(parseIni(readText()));
    setFamily(emulatorConfigFamily(base, parsed, readText()));
    result.appid = parsed && parsed.appid ? parsed.appid : "";
    return result;
  }
  const pathFamily = stateFamilyFromPath(norm);
  if (pathFamily) {
    setFamily(pathFamily);
    // Uplay saves are keyed by the Ubisoft product id, not a Steam appid
    if (pathFamily !== "uplay_r1" && pathFamily !== "uplay_r2") result.appid = nearestNumericFolder(resolved);
    if (/\.(json|ini)$/i.test(base) || (base === "achievement" && pathFamily === "razor1911steam")) result.statePath = resolved;
    return result;
  }
  if (base === "user.reg") {
    if (/lumaplay/i.test(fileHead(resolved, 512 * 1024))) {
      setFamily("lumaplay");
      result.statePath = resolved;
    }
    return result;
  }
  // unknown file: let emulator detection look at the folder it lives in
  const folder = detectEmulator(path.dirname(resolved), []);
  if (folder) {
    setFamily(folder.emulator);
    if (folder.appid) result.appid = folder.appid;
  }
  return result;
}

/**
 * Per-game manual emulator override (kv `emulator_override:<gameId>`): lets the user pin the
 * emulator family, appid, or state file when detection misses an emulator the watcher can read.
 */
function readEmulatorOverride(db, gameId) {
  try {
    const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(`${EMULATOR_OVERRIDE_PREFIX}${gameId}`);
    if (!row) return null;
    const data = JSON.parse(row.value || "{}");
    const emulator = String(data.emulator || "").toLowerCase();
    if (!isOverridableEmulator(emulator)) return null;
    return {
      emulator,
      appid: /^[0-9]+$/.test(String(data.appid || "")) ? String(data.appid) : "",
      statePath: typeof data.statePath === "string" ? data.statePath.trim() : "",
      // the explicit binding that existed before this pin overwrote it (restored on clear)
      prevBinding: /^[0-9]+$/.test(String(data.prevBinding || "")) ? String(data.prevBinding) : "",
    };
  } catch {
    return null;
  }
}

/** Save (or clear, when override is null/empty) a game's manual emulator override; returns the stored shape. */
function writeEmulatorOverride(db, gameId, override, { homedir = os.homedir(), checkStatePath = true } = {}) {
  const key = `${EMULATOR_OVERRIDE_PREFIX}${gameId}`;
  const bindingKey = appidBindingKey(gameId);
  const previous = readEmulatorOverride(db, gameId);
  const upsertBinding = value =>
    db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(bindingKey, value);
  const dropStaleBinding = () => {
    if (!previous || !previous.appid) return;
    const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(bindingKey);
    if (!row || String(row.value || "").trim() !== previous.appid) return;
    if (previous.prevBinding) upsertBinding(previous.prevBinding);
    else db.prepare("DELETE FROM kv WHERE key = ?").run(bindingKey);
  };
  if (override === null || override === undefined) {
    db.prepare("DELETE FROM kv WHERE key = ?").run(key);
    dropStaleBinding();
    return null;
  }
  if (typeof override !== "object" || Array.isArray(override)) throw new Error("Invalid emulator override payload.");
  const emulator = String(override.emulator || "").trim().toLowerCase();
  if (!emulator) throw new Error("Emulator family is required.");
  if (!isOverridableEmulator(emulator)) throw new Error("Unknown or unsupported emulator family.");
  const data = { emulator };
  const appid = String(override.appid || "").trim();
  if (appid && !/^[0-9]+$/.test(appid)) throw new Error("App id must be a number (or leave it empty).");
  if (appid) data.appid = appid;
  const rawPath = typeof override.statePath === "string" ? override.statePath.trim() : "";
  if (rawPath) {
    const expanded = rawPath.startsWith("~/") ? path.join(homedir, rawPath.slice(2)) : rawPath;
    if (!path.isAbsolute(expanded)) throw new Error("State file path must be absolute (or start with ~/).");
    const statePath = path.resolve(expanded);
    if (checkStatePath) {
      let stat = null;
      try {
        stat = fs.statSync(statePath);
      } catch {
        stat = null;
      }
      if (!stat) throw new Error(`State file not found: ${statePath}`);
      if (!stat.isFile()) throw new Error(`State path is not a file: ${statePath}`);
      if (stat.size > MAX_PINNED_STATE_BYTES) throw new Error(`State file is too large to parse: ${statePath}`);
    }
    data.statePath = statePath;
  }
  // keep the shared appid binding in sync: the pin IS an explicit appid binding for every consumer.
  // Remember the explicit binding this pin replaces (e.g. a Link appid) so clearing restores it;
  // a pin-owned binding carries the earlier prevBinding forward instead of nesting.
  if (data.appid) {
    const existingRow = db.prepare("SELECT value FROM kv WHERE key = ?").get(bindingKey);
    const existingBinding = existingRow ? String(existingRow.value || "").trim() : "";
    const pinOwned = Boolean(previous && previous.appid && existingBinding === previous.appid);
    let prevBinding = "";
    if (pinOwned) prevBinding = previous.prevBinding || "";
    else if (existingBinding) prevBinding = existingBinding;
    if (prevBinding) data.prevBinding = prevBinding;
  }
  db.prepare(
    "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, JSON.stringify(data));
  if (data.appid) {
    upsertBinding(data.appid);
    // a new binding invalidates the old appid's fetch clock, so clear meta/attempt like refresh() does
    const changed = !previous || previous.appid !== data.appid;
    if (changed) resetAppidFetchClock(db, gameId);
  } else {
    dropStaleBinding();
  }
  return data;
}

/** Which steam_emu.ini family this is (RUNE/CODEX/EMPRESS/Hoodlum banners, else generic). */
function steamEmuFamily(text) {
  const value = String(text || "");
  if (/-RUNE-|\\Steam\\RUNE|[/\\]RUNE[/\\]/i.test(value)) return "rune";
  if (/EMPRESS/i.test(value)) return "empress";
  if (/CODEX/i.test(value)) return "codex";
  if (/Hoodlum/i.test(value)) return "hoodlum";
  return "steam_emu";
}

// ------------------------------------------------------------------- utils

function nowIso() {
  return new Date().toISOString();
}

/** First `bytes` of a file as latin1 text (1 byte → 1 char), "" when unreadable. */
function fileHead(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buffer = Buffer.alloc(bytes);
    const read = fs.readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read).toString("latin1");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

/** Razor1911's Steam emulator DLL (RDR1) implements ISteamUserStats and keeps state in %APPDATA%/.1911. */
function isRazor1911SteamDllFile(name) {
  const lower = String(name || "").toLowerCase();
  return lower === "steam_api64.dll" || lower === "steam_api.dll";
}

function isRazor1911SteamDll(file) {
  const head = fileHead(file, RAZOR_STEAM_DLL_SCAN_BYTES);
  return head.includes("/.1911") && head.includes("getHomePath") && head.includes("ISteamUserStats");
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Steam appid from a Goldberg steam_settings folder ("" when missing or the Spacewar stub 480). */
function goldbergSettingsAppid(settingsDir) {
  let id = "";
  try {
    id = fs.readFileSync(path.join(settingsDir, "steam_appid.txt"), "utf8").trim();
  } catch {
    // steam_settings without steam_appid.txt — still a Goldberg layout
  }
  return /^[0-9]+$/.test(id) && id !== SPACEWAR_APPID ? id : "";
}

function normalizeName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** Minimal INI parser: [Section] + key=value, ; and # comments ignored. */
function parseIni(text) {
  const out = {};
  let section = "";
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#") || line.startsWith("//")) continue;
    const header = /^\[(.+)]$/.exec(line);
    if (header) {
      section = header[1].trim();
      if (!out[section]) out[section] = {};
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!out[section]) out[section] = {};
    out[section][key] = value;
  }
  return out;
}

function appidFromIni(ini) {
  let appid = null;
  for (const section of Object.values(ini || {})) {
    if (!section || typeof section !== "object") continue;
    for (const [key, value] of Object.entries(section)) {
      const id = String(value).trim();
      if (!/^[0-9]+$/.test(id)) continue;
      const lower = key.toLowerCase();
      if (lower === "realappid" && id !== SPACEWAR_APPID) return { appid: id, onlinefix: true };
      if (lower === "appid" && !appid && id !== SPACEWAR_APPID) appid = id;
    }
  }
  return appid ? { appid, onlinefix: false } : null;
}

/** TENOKE tenoke.ini: [TENOKE] id / account / account_type / user (values may carry inline # comments). */
function parseTenokeIni(text) {
  const block = (/\[TENOKE\]([\s\S]*?)(?:\r?\n\[|$)/i.exec(String(text || "")) || [])[1] || "";
  const pick = re => ((re.exec(block) || [])[1] || "").trim();
  return {
    appid: pick(/^\s*id\s*=\s*([0-9]+)/im),
    account: pick(/^\s*account\s*=\s*(0x[0-9a-f]+|[0-9]+)/im),
    accountType: Number(pick(/^\s*account_type\s*=\s*([0-9]+)/im)) || 1,
    user: pick(/^\s*user\s*=\s*"([^"]*)"/im),
  };
}

/** TENOKE user_stats.ini: [ACHIEVEMENTS] "api_name" = {unlocked = true, time = <unix>, ...} */
function parseTenokeStats(text) {
  const block = (/\[ACHIEVEMENTS\]([\s\S]*?)(?:\r?\n\s*\[|$)/i.exec(String(text || "")) || [])[1] || "";
  const out = [];
  for (const line of block.split(/\r?\n/)) {
    const match = /^\s*"([^"]+)"\s*=\s*\{(.*)\}\s*$/.exec(line);
    if (!match) continue;
    const body = match[2];
    const unlocked = /unlocked\s*=\s*(true|1)/i.test(body);
    const time = Number((/time\s*=\s*(\d+)/i.exec(body) || [])[1]) || 0;
    out.push({ apiName: match[1], earned: unlocked, unlockTime: normalizeUnlockTime(time) });
  }
  return out;
}

// --------------------------------------------------------------- discovery

/** Read an emulator INI and record (key, appid) under `family`; an unreadable file still marks the family. */
/**
 * SKIDROW's steam_api.ini (PepeLePew SteamEmulator, steam_32.dll) has a [GameSettings] section with
 * AppId, UserName and UserDataFolder. Returns null for other steam_api.ini files (e.g. RELOADED's).
 * Note: [GameSettings] alone is shared with Hoodlum/DARKSiDERS, so ini-only detection also requires
 * UserDataFolder, and steam_32.dll (DLL marker) always identifies SKIDROW.
 */
function skidrowConfigInfo(filePath) {
  try {
    const parsed = parseIni(fs.readFileSync(filePath, "utf8"));
    const gsKey = Object.keys(parsed).find(name => name.toLowerCase() === "gamesettings");
    if (!gsKey) return null;
    const gsLower = Object.fromEntries(Object.entries(parsed[gsKey]).map(([k, v]) => [k.toLowerCase(), v]));
    const rawId = String(gsLower.appid || "").trim();
    const stripped = rawId.replace(/^0+/, "");
    const appid = /^\d+$/.test(stripped) && stripped !== SPACEWAR_APPID ? stripped : "";
    return {
      appid,
      hasUserDataFolder: Object.prototype.hasOwnProperty.call(gsLower, "userdatafolder"),
      userName: String(gsLower.username || "STEAMRIP").trim() || "STEAMRIP",
      dataMode: String(gsLower.userdatafolder || "").trim(),
    };
  } catch {
    return null;
  }
}

/** Safe single directory name (not '.', '..', or containing path separators). */
function safeSkidrowUserName(value) {
  const name = String(value || "").trim() || "STEAMRIP";
  if (name === "." || name === ".." || /[\\/\u0000]/.test(name)) return "STEAMRIP";
  return name;
}

function markIniFamily(file, key, family, mark) {
  try {
    const parsed = appidFromIni(parseIni(fs.readFileSync(file, "utf8")));
    mark(key, parsed ? parsed.appid : "", family);
  } catch {
    mark(key, "", family);
  }
}

/** Family for a shared emulator config file (hlm.ini → Hoodlum, OnlineFix RealAppId, steam_emu banner). */
function emulatorConfigFamily(lower, parsed, text) {
  let family = "steam_emu";
  if (lower === "hlm.ini") family = "hoodlum";
  else if (lower === "steam_emu.ini") family = steamEmuFamily(text);
  if (parsed && parsed.onlinefix) family = "onlinefix";
  return family;
}

/**
 * Inspect one file entry inside a scanned directory and record any emulator marker it carries.
 * Shared by the breadth-first scan and the UE Steamworks probe (files in the same module folder).
 */
function inspectEmulatorFile(full, lower, mark, ctx) {
  if (lower === "steam_appid.txt" && !ctx.weakAppid) {
    try {
      const id = fs.readFileSync(full, "utf8").trim();
      if (/^[0-9]+$/.test(id) && id !== SPACEWAR_APPID) ctx.weakAppid = id;
    } catch {
      // unreadable
    }
  } else if (lower === "onlinefix.ini") {
    try {
      const parsed = appidFromIni(parseIni(fs.readFileSync(full, "utf8")));
      if (parsed && parsed.appid) mark("onlinefix", parsed.appid, "onlinefix");
    } catch {
      // ignore
    }
  } else if (lower === "tenoke.ini") {
    try {
      const parsed = parseTenokeIni(fs.readFileSync(full, "utf8"));
      if (parsed.appid && parsed.appid !== SPACEWAR_APPID) mark("tenoke", parsed.appid, "tenoke");
    } catch {
      // ignore
    }
  } else if (lower === "coldclientloader.ini") {
    // Goldberg ColdClientLoader (installed by MySweetLauncher's "Prepare Goldberg launch")
    try {
      const parsed = appidFromIni(parseIni(fs.readFileSync(full, "utf8")));
      if (parsed && parsed.appid) mark("goldbergLoader", parsed.appid, "goldberg");
    } catch {
      // ignore
    }
  } else if (lower === "steam_api.rne" || lower === "steam_api64.rne") {
    // RUNE keeps Valve's original Steam API DLL under *.rne
    mark("rune", "", "rune");
  } else if (lower === "smartsteamemu.ini") {
    // SmartSteamEmu (Game/BBT.exe SmartSteamLoader layout): AppId lives in [SmartSteamEmu]
    markIniFamily(full, "sse", "sse", mark);
  } else if (lower === "smartsteamemu.dll") {
    // marker only — the ini carries the appid (some setups ship the plugin alone)
    mark("sseDll", "", "sse");
  } else if (isRazor1911SteamDllFile(lower)) {
    // Razor1911 Steam emulator DLL (Red Dead Redemption 2010 re-release): implements
    // ISteamUserStats and stores state under %APPDATA%/.1911/achievement; the marker
    // strings sit ~1.2 MiB in, past the generic head scan.
    if (isRazor1911SteamDll(full)) mark("razor1911steam", "", "razor1911steam");
  } else if (lower === "launcher_with_cracktro.exe" || lower === "1911.dll") {
    // Razor1911 releases (e.g. RDR2 1491.50) ship a tagged cracktro launcher + 1911.dll; the tag
    // sits past 512 KiB, so read a bounded head and require it (a bare file name proves nothing)
    if (fileHead(full, RAZOR_TAG_SCAN_BYTES).toLowerCase().includes("razor1911")) mark("razor1911", "", "razor1911");
  } else if (lower === "flt.ini") {
    markIniFamily(full, "flt", "flt", mark);
  } else if (lower === "steam_api.ini") {
    // SKIDROW's steam_api.ini has [GameSettings] + UserDataFolder. Hoodlum/DARKSiDERS also use
    // [GameSettings], so without UserDataFolder (or steam_32.dll) never claim skidrow here.
    const info = skidrowConfigInfo(full);
    if (info && info.appid && info.hasUserDataFolder) {
      mark("skidrow", info.appid, "skidrow", {
        userName: info.userName,
        dataMode: info.dataMode || "mydocs",
        configDir: path.dirname(full),
      });
    }
  } else if (lower === "steam_32.dll") {
    // SKIDROW PepeLePew emulator core DLL ("SteamEmulator"); sibling steam_api.ini carries AppId.
    try {
      if (fs.statSync(full).size <= 8 * 1024 * 1024 && fileHead(full, 4 * 1024 * 1024).toLowerCase().includes("steamemulator")) {
        const dir = path.dirname(full);
        const info = skidrowConfigInfo(path.join(dir, "steam_api.ini"));
        mark("skidrow", info ? info.appid : "", "skidrow", {
          userName: info ? info.userName : "STEAMRIP",
          dataMode: info && info.dataMode ? info.dataMode : "mydocs",
          configDir: dir,
        });
      }
    } catch {
      // unreadable DLL — not a detection
    }
  } else if (lower === "sovereign.ini") {
    // SOVEREIGN (Rust Steam emulator): config + achievement flags in one INI; [Game] AppID
    markIniFamily(full, "sovereign", "sovereign", mark);
  } else if (lower === "sovereign64.dll" || lower === "sovereign.dll") {
    // emulator DLL shipped beside winmm.dll (its loader proxy); marker when SOVEREIGN.ini is gone
    mark("sovereignDll", "", "sovereign");
  } else if (lower === "upc_r2.ini" || lower === "uplay_r2.ini") {
    // Goldberg Uplay R2 emulator (Ubisoft Connect games): the Ubisoft app id comes from the
    // game at runtime (UPC_Init), so there is no appid to read out of the config
    mark("uplay_r2", "", "uplay_r2");
  } else if (lower === "orbit_api.ini") {
    // RELOADED Uplay R1 ("Orbit") emulator — writes saves to ProgramData\Orbit\<GameId>\<UserName>
    // but never persists achievement unlocks. GameId is Ubisoft's product id, not a Steam appid.
    mark("uplay_orbit", "", "uplay_orbit");
  } else if (lower === "lumaplay.ini" || lower === "lumaplay_x86.dll") {
    // LumaPlay — Uplay R1 emulator (older Ubisoft titles); achievements live in the registry
    mark("lumaplay", "", "lumaplay");
  } else if (R1_LOADER_NAMES.has(lower)) {
    // The genuine Ubisoft R1 loader ships with official games and records nothing; only the
    // emulator replacement (Mini_Uplay_API_Emu) carries these markers.
    try {
      // only the head of the loader is needed; read it bounded so large DLLs are not loaded whole
      const head = fileHead(full, 262144).toLowerCase();
      if (head.includes("mini_uplay") || head.includes("r1 uplayemu saves")) mark("uplay_r1", "", "uplay_r1");
    } catch {
      // unreadable DLL — not a detection
    }
  } else if (EMU_CONFIG_LOWER.has(lower)) {
    try {
      const text = fs.readFileSync(full, "utf8");
      const parsed = appidFromIni(parseIni(text));
      const appid = parsed ? parsed.appid : "";
      const family = emulatorConfigFamily(lower, parsed, text);
      mark(family, appid, family);
    } catch {
      // unreadable config — ignore
    }
  }
}

/**
 * UE games ship the Steamworks module as Engine/Binaries/ThirdParty/Steamworks/<version>/<Win64|Win32>
 * at the game root: too deep for the BFS above (depth 4) and outside the exe dir
 * (<Game>/<Project>/Binaries/Win64). The emulator lives beside steam_api64.dll there — Goldberg's
 * steam_settings folder, the voices38 GSE build (steam_api64.v38) which ships without one, or any
 * other family's config/marker files inspected by inspectEmulatorFile (e.g. RUNE's steam_emu.ini
 * plus steam_api64.rne).
 * Walks the app dir and up to 4 ancestors (covers any exe depth; cheap existsSync/readdir only),
 * stopping at the first level that yields a hit so a parent folder's Steamworks tree can never
 * override the game's own. Returns true when something was marked.
 */
function probeUeSteamworks(appDir, mark, ctx) {
  let base = appDir;
  for (let lift = 0; lift <= UE_PROBE_MAX_LIFT; lift += 1) {
    let hit = false;
    const markHit = (key, appid, emulator, extra) => {
      hit = true;
      mark(key, appid, emulator, extra);
    };
    const sw = path.join(base, "Engine", "Binaries", "ThirdParty", "Steamworks");
    const versions = safeReaddir(sw);
    for (const ver of versions) {
      if (!ver.isDirectory()) continue;
      const verDir = path.join(sw, ver.name);
      for (const arch of safeReaddir(verDir)) {
        if (!arch.isDirectory() || !/^win(32|64)$/i.test(arch.name)) continue;
        const archDir = path.join(verDir, arch.name);
        const entries = safeReaddir(archDir);
        // A real Steamworks module ships steam_api(64).dll beside the emulator files; without it
        // a stray Engine tree in a shared parent folder must not be claimed as this game's emulator.
        const hasSteamApi = entries.some(entry => entry.isFile() && /^steam_api(64)?\.dll$/i.test(entry.name));
        const settings = hasSteamApi
          ? entries.find(entry => entry.isDirectory() && entry.name.toLowerCase() === "steam_settings")
          : null;
        if (settings) {
          markHit("goldbergSettings", goldbergSettingsAppid(path.join(archDir, settings.name)), "goldberg");
        } else if (entries.some(entry => entry.isFile() && /^steam_api(64)?\.v38$/i.test(entry.name))) {
          markHit("goldbergV38", "", "goldberg");
        }
        // RUNE / steam_emu / other config markers can live in the same UE Steamworks folder — only
        // trusted when the Steamworks module itself is there (Valve DLL or a renamed *.rne / *.v38)
        const hasSteamModule =
          hasSteamApi || entries.some(entry => entry.isFile() && /^steam_api(64)?\.(rne|v38)$/i.test(entry.name));
        if (hasSteamModule) {
          for (const entry of entries) {
            // steam_appid.txt is a Valve dev file, not an emulator marker — skip it here so a plain
            // Steam install doesn't turn into "Unknown emulator" with a blocking appid mismatch
            if (!entry.isFile() || entry.name.toLowerCase() === "steam_appid.txt") continue;
            inspectEmulatorFile(path.join(archDir, entry.name), entry.name.toLowerCase(), markHit, ctx);
          }
        }
      }
    }
    // Stop at the first level that has a Steamworks tree at all: anything above it belongs to
    // another folder (shared library dir, engine build), never to this game.
    if (hit || fs.existsSync(sw)) return hit;
    const parent = path.dirname(base);
    if (!parent || parent === base) break;
    base = parent;
  }
  return false;
}

/**
 * Detect which Steam emulator a game folder uses and which appid it claims.
 * Returns { appid, emulator } — one of "goldberg"|"rune"|"codex"|"onlinefix"|"empress"|"tenoke"|
 * "hoodlum"|"steam_emu"|"flt"|"sovereign"|"sse"|"razor1911steam"|"razor1911"|"uplay_r2"|"uplay_r1"|"lumaplay"|"unknown" — or null.
 * Detection is order-independent: every marker is collected first, then the most specific family
 * wins (OnlineFix > Goldberg loader > Goldberg steam_settings > goldbergV38 > sovereign (SOVEREIGN.ini)
 * > sovereignDll > SmartSteamEmu > Razor1911 Steam > Razor1911 > TENOKE > RUNE > CODEX > EMPRESS > Hoodlum > generic
 * steam_emu > FLT > LumaPlay > Uplay R2 > Uplay R1 > weak steam_appid.txt). UE Steamworks trees are probed for emulator markers
 * (Goldberg steam_settings / *.v38, RUNE *.rne + steam_emu.ini, …) only when the game itself has no
 * other emulator marker. extraDirs seed the same breadth-first scan (e.g. the exe folder when the
 * launch working dir is the game root).
 */
function detectEmulator(appDir, extraDirs = []) {
  if (!appDir) return null;
  const ctx = { weakAppid: "" };
  const found = {};
  const mark = (key, appid, emulator, extra) => {
    if (!found[key]) found[key] = { appid: appid || "", emulator, ...(extra || {}) };
    else if (!found[key].appid && appid) {
      found[key].appid = appid;
      if (extra) Object.assign(found[key], extra);
    }
  };
  const queue = [{ dir: appDir, depth: 0 }];
  for (const extra of extraDirs || []) if (extra) queue.push({ dir: extra, depth: 0 });
  const seenDirs = new Set();
  let visited = 0;
  while (queue.length && visited < MAX_SCAN_DIRS) {
    const { dir, depth } = queue.shift();
    const resolved = path.resolve(dir);
    if (seenDirs.has(resolved)) continue;
    seenDirs.add(resolved);
    visited += 1;
    const entries = safeReaddir(dir);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (lower === "steam_settings") {
          mark("goldbergSettings", goldbergSettingsAppid(full), "goldberg");
        } else if (depth < MAX_SCAN_DEPTH && lower !== "drive_c" && lower !== "pfx" && !(depth === 0 && lower === "engine")) {
          // Only a scan root's top-level Engine tree is handled by probeUeSteamworks (enforces steam_api(64).dll)
          queue.push({ dir: full, depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      inspectEmulatorFile(full, lower, mark, ctx);
    }
  }
  // Probe only when the BFS found no other emulator marker: a UE tree in an ancestor folder must
  // never outrank an emulator already detected inside the game itself. A steam_settings without
  // an appid is still probed (the UE tree supplies the appid; mark() backfills it).
  const otherMarkers = Object.keys(found).some(key => key !== "goldbergSettings");
  if (!otherMarkers && (!found.goldbergSettings || !found.goldbergSettings.appid)) {
    for (const root of [appDir, ...(extraDirs || [])]) {
      try {
        if (probeUeSteamworks(root, mark, ctx)) break;
      } catch {
        // a odd filesystem layout never breaks detection
      }
    }
  }
  const order = [
    ["onlinefix", "onlinefix"],
    ["goldbergLoader", "goldberg"],
    ["goldbergSettings", "goldberg"],
    ["goldbergV38", "goldberg"],
    ["sovereign", "sovereign"],
    ["sovereignDll", "sovereign"],
    ["sse", "sse"],
    ["sseDll", "sse"],
    ["razor1911steam", "razor1911steam"],
    ["razor1911", "razor1911"],
    ["tenoke", "tenoke"],
    ["rune", "rune"],
    ["codex", "codex"],
    ["empress", "empress"],
    ["hoodlum", "hoodlum"],
    ["steam_emu", "steam_emu"],
    ["skidrow", "skidrow"],
    ["flt", "flt"],
    ["lumaplay", "lumaplay"],
    ["uplay_r2", "uplay_r2"],
    ["uplay_r1", "uplay_r1"],
    ["uplay_orbit", "uplay_orbit"],
  ];
  for (const [key, emulator] of order) {
    if (!found[key]) continue;
    if (emulator === "skidrow") {
      const sk = found[key];
      return {
        appid: sk.appid || ctx.weakAppid || "",
        emulator,
        skidrow: {
          userName: safeSkidrowUserName(sk.userName),
          dataMode: sk.dataMode || "mydocs",
          configDir: sk.configDir || "",
        },
      };
    }
    return { appid: found[key].appid || ctx.weakAppid || "", emulator };
  }
  if (ctx.weakAppid) return { appid: ctx.weakAppid, emulator: "unknown" };
  return null;
}

// Emulators write Windows-style mixed-case paths (e.g. OnlineFix's `Stats/Achievements.ini`);
// Linux/Wine prefix dirs are case-sensitive, so a hardcoded lowercase candidate silently misses.
// Directory chains resolve case-insensitively and cache by directory mtime; misses also expire so
// a same-timestamp file creation is picked up. State checks run every watcher tick, so missing
// emulator folders short-circuit before any readdir (no per-tick directory list of every game).
const statePathCache = new Map();
const resolvedDirCache = new Map();
const STATE_MISS_TTL_MS = 30 * 1000;
const STATE_PATH_CACHE_LIMIT = 4096;

function resolveDirPath(dirPath) {
  const key = String(dirPath || "");
  if (!key) return key;
  const now = Date.now();
  const cached = resolvedDirCache.get(key);
  if (cached && cached.until > now) return cached.path;
  const parsed = path.parse(key);
  const segments = key.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  let found = true;
  for (const segment of segments) {
    const direct = path.join(current, segment);
    if (fs.existsSync(direct)) {
      current = direct;
      continue;
    }
    const match = safeReaddir(current).find(entry => entry.name.toLowerCase() === segment.toLowerCase());
    if (!match) {
      found = false;
      break;
    }
    current = path.join(current, match.name);
  }
  const resolved = found ? current : key;
  if (resolvedDirCache.size >= STATE_PATH_CACHE_LIMIT) resolvedDirCache.delete(resolvedDirCache.keys().next().value);
  resolvedDirCache.set(key, { path: resolved, until: now + (found ? 60 * 1000 : 15 * 1000) });
  return resolved;
}

function resolveStatePath(filePath) {
  const key = String(filePath || "");
  if (!key) return key;
  if (fs.existsSync(key)) return key;
  const dir = resolveDirPath(path.dirname(key));
  let dirMtime = 0;
  try {
    dirMtime = fs.statSync(dir).mtimeMs;
  } catch {
    return key;
  }
  const now = Date.now();
  const cached = statePathCache.get(key);
  // A same-mtime write can land within the same timestamp resolution, so misses also expire.
  if (cached && cached.dir === dir && cached.dirMtime === dirMtime && (cached.path !== key || now - cached.at < STATE_MISS_TTL_MS)) {
    return cached.path;
  }
  const wanted = path.basename(key).toLowerCase();
  const match = safeReaddir(dir).find(entry => entry.name.toLowerCase() === wanted);
  const resolved = match ? path.join(dir, match.name) : key;
  if (statePathCache.size >= STATE_PATH_CACHE_LIMIT) statePathCache.delete(statePathCache.keys().next().value);
  statePathCache.set(key, { path: resolved, dir, dirMtime, at: now });
  return resolved;
}

/**
 * Goldberg UplayEmu saves are keyed by the game's Ubisoft product id (e.g. 66088), which the ini
 * does not carry — a prefix shared between two Ubisoft games would otherwise feed one game's
 * unlocks into the other. The save file lists every achievement's display name, so pick only the
 * folders whose names match this game's achievements.
 */
function uplaySaveDirs({ prefix, names, ids }) {
  const wanted = new Set((names || []).map(name => String(name || "").trim().toLowerCase()).filter(Boolean));
  const wantedIds = new Set((ids || []).map(String).filter(Boolean));
  if ((!wanted.size && !wantedIds.size) || !prefix) return [];
  const roots = [];
  for (const driveC of driveCsOf(prefix)) {
    const usersDir = path.join(driveC, "users");
    const users = new Set(["steamuser"]);
    for (const entry of safeReaddir(usersDir)) {
      if (entry.isDirectory()) users.add(entry.name);
    }
    for (const user of users) {
      const appdata = path.join(driveC, "users", user, "AppData", "Roaming");
      roots.push(path.join(appdata, "Goldberg UplayEmu Saves"), path.join(appdata, "R1 UplayEmu Saves"));
    }
  }
  // Score every save folder on both signals: a display-name match and how many of this game's
  // numeric ids it lists. Display names are the strong signal (Steam achievement names are specific
  // strings, while the ids are small integers every Ubisoft save starts at 1), so name-matched
  // folders win — the one holding the most of this game's ids breaks ties, and id coverage is only a
  // fallback for renamed/localised schemas with no name match at all (≥ half the ids there).
  const candidates = new Map();
  for (const root of roots) {
    for (const save of safeReaddir(root)) {
      if (!save.isDirectory() || candidates.has(save.name)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(root, save.name, "achievements.json"), "utf8"));
        const entries = Object.entries(parsed || {});
        const hits = wantedIds.size > 0 ? entries.filter(([key]) => wantedIds.has(String(key))).length : 0;
        const nameMatched =
          wanted.size > 0 &&
          entries.some(([, value]) => value && wanted.has(String(value.displayName || "").trim().toLowerCase()));
        candidates.set(save.name, { name: save.name, hits, byName: nameMatched });
      } catch {
        // not a readable state file — ignore this folder
      }
    }
  }
  const nameMatches = [...candidates.values()].filter(item => item.byName).sort((a, b) => b.hits - a.hits);
  if (nameMatches.length) return [nameMatches[0].name];
  const minHits = Math.ceil(wantedIds.size * 0.5);
  if (!minHits) return [];
  const best = [...candidates.values()].filter(item => item.hits >= minHits).sort((a, b) => b.hits - a.hits)[0];
  return best ? [best.name] : [];
}

/** Candidate achievement state files for a game's prefix and native homedir. */
function stateFiles({ prefix, home, appid, gameDir, exeDir, uplayDirs, emulator, skidrow = null }) {
  const id = String(appid || "");
  const skDataMode = skidrow ? String(skidrow.dataMode || "mydocs").toLowerCase() : "mydocs";
  const files = [];
  const add = (filePath, kind) => files.push({ path: resolveStatePath(filePath), kind });
  if (prefix) {
    // a compatdata root keeps the prefix in pfx/ (Steam, Ascendara) while a WINEPREFIX-style
    // path holds drive_c directly — accept either; realpath dedupes pfx -> . symlinks
    for (const driveC of driveCsOf(prefix)) {
      const usersDir = path.join(driveC, "users");
      const users = new Set(["steamuser"]);
      for (const entry of safeReaddir(usersDir)) {
        if (entry.isDirectory()) users.add(entry.name);
      }
      for (const user of users) {
        const appdata = path.join(driveC, "users", user, "AppData", "Roaming");
        // Goldberg Uplay R2 (Ubisoft Connect) keeps one folder per Ubisoft product id, which the
        // game hands to the emulator at runtime. buildPlan passes the folders whose names match
        // this game's achievements (uplayDirs); without that hint (direct callers/tests) take
        // whatever folders the prefix holds. Deliberately outside the appid guard: a Ubisoft-only
        // folder has no Steam appid to match.
        // Razor1911's Steam emulator keeps one appid-less profile per prefix at %APPDATA%/.1911.
        if (emulator === "razor1911steam") add(path.join(appdata, ".1911", "achievement"), "razor1911steam");
        const uplayRoots = ["Goldberg UplayEmu Saves", "R1 UplayEmu Saves"];
        const uplayKinds = ["uplay_r2", "uplay_r1"];
        uplayRoots.forEach((rootName, index) => {
          const root = path.join(appdata, rootName);
          const names = Array.isArray(uplayDirs) ? uplayDirs : safeReaddir(root).filter(entry => entry.isDirectory()).map(entry => entry.name);
          for (const name of names) add(path.join(root, name, "achievements.json"), uplayKinds[index]);
        });
        if (!id) continue;
        add(path.join(appdata, "Goldberg SteamEmu Saves", id, "achievements.json"), "goldberg");
        add(path.join(appdata, "GSE Saves", id, "achievements.json"), "gse");
        add(path.join(appdata, "EMPRESS", id, "remote", id, "achievements.json"), "empress");
        add(path.join(appdata, "Steam", "CODEX", id, "achievements.ini"), "codex");
        add(path.join(driveC, "users", user, "AppData", "Local", "SKIDROW", id, "achieve.dat"), "skidrow");
        // SKIDROW (PepeLePew steam_32.dll) with UserDataFolder=MyDocuments writes
        // <Documents>/<UserName>/<appid>/SteamEmu/UserStats/achiev.ini (Wine's Personal shell folder
        // defaults to Documents and is usually a symlink to the host's ~/Documents). Only probe the
        // configured UserName so stale profiles in Documents are never merged into this game.
        if (emulator === "skidrow" && skDataMode !== ".") {
          const userName = safeSkidrowUserName(skidrow && skidrow.userName);
          add(path.join(driveC, "users", user, "Documents", userName, id, "SteamEmu", "UserStats", "achiev.ini"), "skidrow");
        }
      }
      if (!id) continue;
      add(path.join(driveC, "users", "Public", "Documents", "Steam", "CODEX", id, "achievements.ini"), "codex");
      add(path.join(driveC, "users", "Public", "Documents", "Steam", "RUNE", id, "achievements.ini"), "rune");
      add(path.join(driveC, "users", "Public", "Documents", "Steam", "CPY", id, "achievements.ini"), "cpy");
      add(path.join(driveC, "users", "Public", "Documents", "Steam", "RLD!", id, "achiev.ini"), "reloaded");
      add(path.join(driveC, "users", "Public", "Documents", "Steam", "RLD!", id, "achievements.ini"), "reloaded");
      add(path.join(driveC, "users", "Public", "Documents", "OnlineFix", id, "Stats", "achievements.ini"), "onlinefix");
      add(path.join(driveC, "users", "Public", "Documents", "EMPRESS", id, "achievements.json"), "empress");
      add(path.join(driveC, "users", "Public", "Documents", "EMPRESS", id, "remote", id, "achievements.json"), "empress");
      add(path.join(driveC, "ProgramData", "Steam", id, "stats", "achievements.ini"), "programdata");
      add(path.join(driveC, "ProgramData", "Steam", id, "achievements.ini"), "programdata");
    }
    // LumaPlay keeps unlocks in the Wine registry (HKCU\Software\LumaPlay\<account>\<uplayId>\Achievements).
    // Only LumaPlay games read it: the registry keys are generic ACH_<N>, so any other game sharing
    // the prefix would map them onto its own _<N> schema rows.
    if (emulator === "lumaplay") {
      add(path.join(prefix, "user.reg"), "lumaplay");
      add(path.join(prefix, "pfx", "user.reg"), "lumaplay");
    }
  }
  // SKIDROW UserDataFolder=. writes locally beside/near the config as SteamEmu/UserStats/achiev.ini
  if (emulator === "skidrow" && skDataMode === ".") {
    const localBases = new Set();
    const configDir = skidrow && skidrow.configDir ? path.resolve(skidrow.configDir) : "";
    if (configDir) {
      localBases.add(configDir);
      let cur = configDir;
      for (let i = 0; i < 4; i++) {
        const parent = path.dirname(cur);
        if (parent === cur) break;
        localBases.add(parent);
        cur = parent;
        if (gameDir && path.resolve(gameDir) === cur) break;
      }
    }
    if (gameDir) localBases.add(path.resolve(gameDir));
    if (exeDir) localBases.add(path.resolve(exeDir));
    for (const base of localBases) {
      add(path.join(base, "SteamEmu", "UserStats", "achiev.ini"), "skidrow");
    }
  }
  if (gameDir && id) {
    // the launch working dir can be the game root while the emulator files sit beside a deeper
    // exe (UE Binaries/Win64): check both, gameDir first
    // the exe dir is seeded too when it sits inside the working dir (same rule as detection)
    const stateDirs = [gameDir, ...(isInsideDir(gameDir, exeDir, { allowSame: false }) ? [exeDir] : [])];
    for (const dir of stateDirs) {
      // TENOKE keeps its achievement state next to the game (SteamData/user_stats.ini)
      add(path.join(dir, "SteamData", "user_stats.ini"), "tenoke");
      // SOVEREIGN updates the [Achievements] flags in the ini beside the exe
      if (emulator === "sovereign") add(path.join(dir, "SOVEREIGN.ini"), "sovereign");
    }
  }
  if (home && id) {
    add(path.join(home, ".config", "Goldberg SteamEmu Saves", id, "achievements.json"), "goldberg");
    add(path.join(home, ".local", "share", "Goldberg SteamEmu Saves", id, "achievements.json"), "goldberg");
  }
  return files;
}

// ----------------------------------------------------------------- parsing

function normalizeUnlockTime(value) {
  let time = Number(value) || 0;
  if (time > 1e12) time = Math.floor(time / 1000);
  if (time && time < 946684800) time = 0; // before 2000 → invalid
  return time;
}

/** RELOADED / 3DM store numbers as 10-hex-char 5-byte little-endian blobs (the 5th byte is discarded). */
function decodeRldBlob(value) {
  const raw = String(value ?? "").trim();
  if (!/^[0-9a-f]{10}$/i.test(raw)) return null;
  const bytes = raw.match(/../g).slice(0, 4).map(pair => parseInt(pair, 16));
  return (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
}

/** Goldberg / GSE / EMPRESS style JSON: { "<api>": { earned, earned_time } } (also legacy shapes). */
function parseAchievementJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!data || typeof data !== "object") return [];
  // nested shape { earned: { API: true, API_time: N } }
  if (data.earned && typeof data.earned === "object" && !Array.isArray(data.earned)) {
    const out = [];
    for (const [apiName, flag] of Object.entries(data.earned)) {
      if (apiName.endsWith("_time")) continue;
      out.push({
        apiName,
        earned: flag === true || flag === 1 || flag === "1",
        unlockTime: normalizeUnlockTime(data.earned[`${apiName}_time`] ?? data.earned[apiName]?.earned_time),
      });
    }
    return out;
  }
  const out = [];
  for (const [key, value] of Object.entries(data)) {
    if (!value || typeof value !== "object") {
      if (value === true || value === 1 || value === "1") out.push({ apiName: key, earned: true, unlockTime: 0 });
      continue;
    }
    const earned = Boolean(value.earned === true || value.earned === 1 || value.Achieved === 1 || value.achieved === 1 || value.State === 1 || value.Unlocked === true);
    out.push({
      apiName: String(value.id || value.name || key),
      earned,
      unlockTime: normalizeUnlockTime(value.earned_time ?? value.unlock_time ?? value.UnlockTime ?? value.HaveAchievedTime ?? value.Time ?? value.time ?? 0),
    });
  }
  return out;
}

/**
 * One [API_NAME] section per achievement, matched case-insensitively:
 * RUNE uses Achieved=1 + UnlockTime=<unix seconds>; OnlineFix uses achieved=true +
 * timestamp=<unix seconds>; ALI213 uses HaveAchieved/HaveAchievedTime; RLD!/3DM use a
 * 5-byte little-endian hex blob for State and Time. RUNE's [SteamAchievements] index has
 * no flag keys and is skipped.
 */
function parsePerAchievementIni(ini, matchedNames = null) {
  const out = [];
  for (const [apiName, data] of Object.entries(ini || {})) {
    if (!data || typeof data !== "object") continue;
    const keys = new Map(Object.entries(data).map(([key, value]) => [key.toLowerCase(), value]));
    const achievedKey = ["achieved", "unlocked", "haveachieved"].find(key => keys.has(key)) || "";
    const timeKey = ["unlocktime", "unlock_time", "timestamp", "haveachievedtime", "havehaveachievedtime", "time"].find(key => keys.has(key));
    const rawTime = timeKey ? String(keys.get(timeKey) ?? "").trim() : "";
    // RELOADED stores the unlock time as a 5-byte LE hex blob, but a plain decimal unix timestamp
    // (RUNE/OnlineFix) also fits the 10-char hex shape. A decimal reading wins only when it is a
    // real past timestamp; otherwise (blob whose bytes hold no hex letters, or a far-future blob
    // decoded as decimal) fall back to the blob decode.
    const decimalTime = /^\d{9,10}$/.test(rawTime) ? normalizeUnlockTime(rawTime) : 0;
    const decimalPlausible = decimalTime > 0 && decimalTime <= Math.floor(Date.now() / 1000) + 86400;
    const timeBlob = !decimalPlausible && /^[0-9a-f]{10}$/i.test(rawTime) ? decodeRldBlob(rawTime) : null;
    const blobTime = timeBlob && timeBlob >= 946684800 && timeBlob <= 4102444800 ? timeBlob : 0;
    const unlockTime = normalizeUnlockTime(blobTime || decimalTime || rawTime);
    const stateRaw = keys.has("state") ? String(keys.get("state") ?? "").trim() : "";
    const stateBlob = /^[0-9a-f]{10}$/i.test(stateRaw) ? decodeRldBlob(stateRaw) : null;
    const stateOnly = stateBlob !== null || stateRaw === "0101";
    if (!achievedKey && unlockTime <= 0 && !stateOnly) continue;
    if (matchedNames) matchedNames.add(apiName);
    const achievedRaw = achievedKey ? String(keys.get(achievedKey) ?? "").trim().toLowerCase() : "";
    let earned = achievedKey ? achievedRaw === "1" || achievedRaw === "true" || achievedRaw === "yes" : unlockTime > 0;
    if (!earned && stateBlob !== null) earned = stateBlob === 1;
    if (!earned && stateRaw === "0101") earned = true; // 3DM [State] value for an unlocked achievement
    out.push({ apiName, earned, unlockTime });
  }
  return out;
}

function parseRuneAchievements(text) {
  return parsePerAchievementIni(parseIni(text));
}

/** INI emulator state (RUNE / CODEX / OnlineFix / hoodlum): per-achievement sections or
 * legacy [Achievements] + [AchievementsUnlockTimes] maps. */
function parseAchievementIni(text) {
  const ini = parseIni(text);
  const perNames = new Set();
  const perAchievement = parsePerAchievementIni(ini, perNames);
  const sections = Object.entries(ini).filter(([name]) => !perNames.has(name));
  const achievementSection = sections.find(([name]) => /^achievements$/i.test(name) || /achievements/i.test(name) && !/time|unlock/i.test(name));
  const timeSection = sections.find(([name]) => /unlocktim|achiev.*time|^times?$/i.test(name));
  const out = new Map();
  // 3DM layout: [State] maps every api name to "0101" (earned) and [Time] holds the unlock blob
  const stateSection = sections.find(([name]) => /^state$/i.test(name));
  if (!achievementSection && stateSection && timeSection) {
    for (const [apiName, raw] of Object.entries(stateSection[1])) {
      const flag = String(raw).trim();
      const rawTime = String(timeSection[1][apiName] ?? "").trim();
      const blob = decodeRldBlob(rawTime);
      out.set(apiName, {
        apiName,
        earned: flag === "1" || flag === "0101",
        unlockTime: normalizeUnlockTime(blob !== null ? blob : rawTime),
      });
    }
    return [...out.values()];
  }
  const source = achievementSection ? achievementSection[1] : {};
  const indexed = achievementSection && /^steamachievements$/i.test(achievementSection[0]);
  for (const [apiName, raw] of Object.entries(source)) {
    // RUNE's [SteamAchievements] index (00000=NAME, Count=N) is metadata, not achievement flags
    if (indexed && (/^\d+$/.test(apiName) || apiName.toLowerCase() === "count")) continue;
    const value = String(raw).trim().toLowerCase();
    const earned = value === "1" || value === "true" || value === "yes";
    const unlockTime = normalizeUnlockTime(timeSection && timeSection[1][apiName]);
    out.set(apiName, { apiName, earned, unlockTime });
  }
  for (const item of perAchievement) out.set(item.apiName, item);
  return [...out.values()];
}

/**
 * SOVEREIGN (Rust Steam emulator): the [Achievements] section of SOVEREIGN.ini maps each Steam
 * api name (Achievement_NN — same names as the official schema) to 0 = locked; any other value
 * is an unlock flag (1/true) or a unix timestamp. "; [rarity] Name :: Description" comments are
 * documentation for the overlay, not state.
 */
function parseSovereignAchievements(text) {
  const ini = parseIni(text);
  const key = Object.keys(ini).find(name => /^achievements$/i.test(name));
  if (!key) return [];
  const out = [];
  for (const [apiName, raw] of Object.entries(ini[key])) {
    if (!raw) continue;
    const num = Number(raw);
    const numeric = Number.isFinite(num);
    const earned = numeric ? num !== 0 : /^(true|yes|unlocked)$/i.test(raw);
    out.push({ apiName, earned, unlockTime: normalizeUnlockTime(num) });
  }
  return out;
}

/**
 * Wine `user.reg` text → LumaPlay (Uplay R1) unlocks. LumaPlay stores one DWORD per achievement
 * under HKCU\Software\LumaPlay\<account>\<uplayId>\Achievements as "ACH_<id>"=dword:00000001.
 */
function parseLumaPlayRegistry(text) {
  const source = String(text || "");
  if (!/lumaplay/i.test(source)) return [];
  const out = [];
  let inBucket = false;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[")) {
      const name = line.slice(1, line.indexOf("]") < 0 ? line.length : line.indexOf("]"));
      const parts = name.split(/\\+/).map(part => part.toLowerCase());
      inBucket =
        parts.length >= 4 &&
        parts[0] === "software" &&
        parts[1] === "lumaplay" &&
        parts[parts.length - 1] === "achievements";
      continue;
    }
    if (!inBucket) continue;
    const match = /^"(ACH_\d+)"=(.+)$/i.exec(line);
    if (!match) continue;
    const value = match[2].trim();
    let earned = false;
    if (/^dword:/i.test(value)) earned = Number.parseInt(value.slice(6).trim(), 16) === 1;
    else if (value.startsWith('"')) earned = value.replace(/^"|"$/g, "").trim() === "1";
    if (earned) out.push({ apiName: match[1], earned: true, unlockTime: 0 });
  }
  return out;
}

/** Razor1911 Steam emulator state: one "<api_name> <earned 0|1> <unix seconds>" per line. */
function parseRazor1911Achievements(text) {
  const out = [];
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.replace(/^\uFEFF/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const match = /^(\S+)\s+(\d+)\s+(\d+)$/.exec(line);
    if (!match) continue;
    const unlockTime = normalizeUnlockTime(match[3]);
    const earned = Number(match[2]) !== 0 || unlockTime > 0;
    out.push({ apiName: match[1], earned, unlockTime: earned ? unlockTime : 0 });
  }
  return out;
}

/** Parse any supported emulator state file. Returns [{apiName, earned, unlockTime}]. */
/**
 * SKIDROW (PepeLePew steam_32.dll) [Achievements] lines:
 *   <api> = <flag>@<api>@<displayName>@0@100@0@0@<unix timestamp>
 * Only flag === "1" is unlocked (verified against SKIDROW's own GetAchievement: 0 and 2 both read back 0).
 */
function parseSkidrowAchievIni(text) {
  const ini = parseIni(text);
  const key = Object.keys(ini).find(name => /^achievements$/i.test(name));
  if (!key) return [];
  const out = [];
  for (const [keyName, raw] of Object.entries(ini[key])) {
    const parts = String(raw).split("@");
    if (parts.length < 2) continue;
    const apiName = parts[1].trim() || keyName;
    out.push({
      apiName,
      earned: parts[0].trim() === "1",
      unlockTime: normalizeUnlockTime(parts[parts.length - 1]),
    });
  }
  return out;
}

function parseStateFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const lower = filePath.toLowerCase();
  if (path.basename(lower) === "achievement" || /\/\.1911\/achievement$/.test(lower)) return parseRazor1911Achievements(text);
  if (lower.endsWith("user.reg")) return parseLumaPlayRegistry(text);
  if (path.basename(lower) === "sovereign.ini") return parseSovereignAchievements(text);
  if (lower.endsWith("user_stats.ini")) return parseTenokeStats(text);
  if (lower.endsWith(".json")) return parseAchievementJson(text);
  if (lower.endsWith(".bin") && !/^[\s\uFEFF]*[[{]/.test(text)) return []; // SmartSteamEmu stats.bin is binary
  if (lower.endsWith(".ini") || lower.endsWith(".dat") || lower.endsWith(".cfg") || lower.endsWith(".bin")) {
    // hoodlum / SKIDROW files keep the achievement map inside [ACHIEVE_DATA]
    const ini = parseIni(text);
    if (ini.ACHIEVE_DATA) return parseAchievementJson(JSON.stringify(ini.ACHIEVE_DATA));
    const achKey = Object.keys(ini).find(name => /^achievements$/i.test(name));
    if (achKey && Object.values(ini[achKey]).some(v => String(v).includes("@"))) {
      return parseSkidrowAchievIni(text);
    }
    return parseAchievementIni(text);
  }
  return [];
}

// -------------------------------------------------- Steam schema provider

// Rarity tier thresholds (mirrored in src/shell/achievementFilters.mjs and migration v21 in msp-db.js).
const RARITY_THRESHOLDS = [
  [5, "UltraRare", "ultra"],
  [15, "Rare", "rare"],
  [30, "Uncommon", "uncommon"],
];

/** Rarity tier label from Steam's global unlock percentage (PA's tiers). */
function rarityLabelForPct(pct) {
  if (pct === null || pct === undefined || pct === "") return "";
  const n = Number(pct);
  if (!Number.isFinite(n)) return "";
  for (const [max, label] of RARITY_THRESHOLDS) if (n <= max) return label;
  return "Common";
}

function steamIconUrl(appid, file) {
  if (!file) return "";
  // shared.akamai / community_assets serves every app; the old /steamcommunity/public/images/apps path 404s for newer apps
  return `https://shared.akamai.steamstatic.com/community_assets/images/apps/${appid}/${file}`;
}

/**
 * Parse the public achievements page (https://steamcommunity.com/achievements/<appid>).
 * The page embeds a `valve-ssr-data` JSON blob whose renderContext.queryData holds the
 * schema (groups → achievements) plus global unlock percentages.
 */
function parseSteamSchemaHtml(html) {
  const match = /<script[^>]*id="valve-ssr-data"[^>]*>([\s\S]*?)<\/script>/.exec(String(html || ""));
  if (!match) return null;
  let root;
  try {
    root = JSON.parse(match[1]);
  } catch {
    return null;
  }
  let queryData;
  try {
    queryData = JSON.parse(root.renderContext.queryData);
  } catch {
    return null;
  }
  const queries = queryData.queries || [];
  const find = suffix => queries.find(q => Array.isArray(q.queryKey) && q.queryKey[0] === "achievements" && q.queryKey[2] === suffix);
  const schema = find("schema_v2")?.state?.data;
  if (!schema || !Array.isArray(schema.groups)) return null;
  const percentages = find("globalpercentages")?.state?.data?.percentages || {};
  const appid = String(schema.appid || "");
  const achievements = [];
  let order = 0;
  for (const group of schema.groups) {
    for (const item of group.achievements || []) {
      const rarity = percentages[String(item.internal_key)];
      const rarityValue = typeof rarity === "number" ? Math.round(rarity * 10) / 10 : null;
      achievements.push({
        apiName: item.api_name || String(item.internal_key),
        name: item.name || item.api_name || "",
        description: item.description || "",
        hidden: item.hidden ? 1 : 0,
        iconUnlocked: steamIconUrl(appid, item.icon_achieved),
        iconLocked: steamIconUrl(appid, item.icon_unachieved || item.icon_achieved),
        rarity: rarityValue,
        rarityLabel: rarityLabelForPct(rarityValue),
        sortOrder: order,
      });
      order += 1;
    }
  }
  return { appid, schemaHash: schema.schema_hash || null, achievements };
}

async function fetchSteamSchema(appid, fetchImpl = globalThis.fetch) {
  const url = `https://steamcommunity.com/achievements/${encodeURIComponent(appid)}`;
  const response = await fetchImpl(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!response.ok) throw new Error(`Steam achievements page answered HTTP ${response.status}`);
  const parsed = parseSteamSchemaHtml(await response.text());
  if (!parsed) throw new Error("Steam achievements page did not contain a schema");
  return parsed;
}

// --------------------------------------------------------------- DB rows

function getGameAchievements(db, gameId) {
  const rows = db
    .prepare(
      "SELECT api_name, name, description, hidden, icon_locked, icon_unlocked, rarity, points, sort_order, unlocked_at, unlock_source, category, category_type, trophy_type, is_capstone, rarity_label, progress_max, progress_num, progress_denom, notes, filtered, origin, screenshot_path FROM achievements WHERE game_id = ? ORDER BY sort_order ASC, api_name ASC"
    )
    .all(gameId);
  return rows.map(row => ({
    apiName: row.api_name,
    name: row.name,
    description: row.description,
    hidden: Boolean(row.hidden),
    iconLocked: row.icon_locked,
    iconUnlocked: row.icon_unlocked,
    rarity: row.rarity,
    points: row.points,
    category: row.category || "",
    categoryType: row.category_type || "",
    trophyType: row.trophy_type || "",
    isCapstone: !!row.is_capstone,
    rarityLabel: row.rarity_label || "",
    progressMax: Number(row.progress_max) || 0,
    progressNum: Number(row.progress_num) || 0,
    progressDenom: Number(row.progress_denom) || 0,
    notes: row.notes || "",
    filtered: Boolean(row.filtered),
    origin: row.origin || "",
    screenshot: row.screenshot_path || "",
    unlockedAt: row.unlocked_at,
    unlockSource: row.unlock_source,
  }));
}

function achievementCounts(db, gameId) {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END) AS unlocked, SUM(CASE WHEN unlocked_at IS NOT NULL AND points IS NOT NULL THEN points ELSE 0 END) AS points_earned, SUM(CASE WHEN points IS NOT NULL THEN points ELSE 0 END) AS points_total FROM achievements WHERE game_id = ?"
    )
    .get(gameId);
  return { total: Number(row.total) || 0, unlocked: Number(row.unlocked) || 0, pointsEarned: Number(row.points_earned) || 0, pointsTotal: Number(row.points_total) || 0 };
}

function upsertDefinitions(db, gameId, definitions, origin = "") {
  const now = nowIso();
  const stmt = db.prepare(
    `INSERT INTO achievements (game_id, api_name, name, description, hidden, icon_locked, icon_unlocked, rarity, rarity_label, points, sort_order, category, category_type, trophy_type, is_capstone, progress_max, origin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(game_id, api_name) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE achievements.name END,
       description = CASE WHEN excluded.description != '' THEN excluded.description ELSE achievements.description END,
       hidden = CASE WHEN excluded.hidden = 1 THEN 1 ELSE achievements.hidden END,
       icon_locked = CASE WHEN excluded.icon_locked != '' THEN excluded.icon_locked ELSE achievements.icon_locked END,
       icon_unlocked = CASE WHEN excluded.icon_unlocked != '' THEN excluded.icon_unlocked ELSE achievements.icon_unlocked END,
       rarity = COALESCE(excluded.rarity, achievements.rarity),
       rarity_label = CASE WHEN excluded.rarity_label != '' THEN excluded.rarity_label ELSE achievements.rarity_label END,
       points = COALESCE(excluded.points, achievements.points),
       sort_order = excluded.sort_order,
       category = CASE WHEN excluded.category != '' THEN excluded.category ELSE achievements.category END,
       category_type = CASE WHEN excluded.category_type != '' THEN excluded.category_type ELSE achievements.category_type END,
       trophy_type = CASE WHEN excluded.trophy_type != '' THEN excluded.trophy_type ELSE achievements.trophy_type END,
       is_capstone = CASE WHEN excluded.is_capstone = 1 THEN 1 ELSE achievements.is_capstone END,
       progress_max = CASE WHEN excluded.progress_max > 0 THEN excluded.progress_max ELSE achievements.progress_max END,
       origin = CASE WHEN achievements.origin = '' THEN excluded.origin ELSE achievements.origin END,
       updated_at = excluded.updated_at`
  );
  const allRows = db.prepare(
    "SELECT id, api_name, unlocked_at, unlock_source, rarity, rarity_label FROM achievements WHERE game_id = ?"
  ).all(gameId);
  const existingRows = new Map(allRows.map(row => [row.api_name, row]));
  // Emulator state recorded before the official schema exists creates lowercase unlock-only rows
  // (TENOKE: doc_im_from_the_future; CODEX: ach_1). When the canonical schema arrives, merge
  // those rows case-insensitively instead of leaving a duplicate pair with the real row locked.
  const rowsByCiName = new Map();
  for (const row of allRows) {
    const key = String(row.api_name || "").toLowerCase();
    if (!rowsByCiName.has(key)) rowsByCiName.set(key, []);
    rowsByCiName.get(key).push(row);
  }
  const carryUnlock = db.prepare(
    `UPDATE achievements SET unlocked_at = COALESCE(unlocked_at, ?),
       unlock_source = CASE WHEN unlock_source = '' THEN ? ELSE unlock_source END WHERE id = ?`
  );
  const renameRow = db.prepare("UPDATE achievements SET api_name = ? WHERE id = ?");
  const deleteRow = db.prepare("DELETE FROM achievements WHERE id = ?");
  for (const def of definitions) {
    const key = String(def.apiName || "").toLowerCase();
    const group = rowsByCiName.get(key) || [];
    const exact = group.find(row => row.api_name === def.apiName);
    const others = group.filter(row => row.api_name !== def.apiName);
    if (exact) {
      for (const other of others) {
        if (other.unlocked_at) carryUnlock.run(other.unlocked_at, other.unlock_source || "", exact.id);
        deleteRow.run(other.id);
        existingRows.delete(other.api_name);
      }
      rowsByCiName.set(key, [exact]);
    } else if (others.length) {
      const keep = others.find(row => row.unlocked_at) || others[0];
      renameRow.run(def.apiName, keep.id);
      for (const other of others) {
        if (other.id === keep.id) continue;
        if (other.unlocked_at) carryUnlock.run(other.unlocked_at, other.unlock_source || "", keep.id);
        deleteRow.run(other.id);
        existingRows.delete(other.api_name);
      }
      existingRows.delete(keep.api_name);
      keep.api_name = def.apiName;
      existingRows.set(def.apiName, keep);
      rowsByCiName.set(key, [keep]);
    }
    const rarityValue = def.rarity ?? null;
    let rarityLabel = String(def.rarityLabel || "").trim() || rarityLabelForPct(rarityValue);
    const existingRow = existingRows.get(def.apiName);
    if (existingRow) {
      const hadRarity = existingRow.rarity !== null && existingRow.rarity !== undefined && existingRow.rarity !== "";
      if (hadRarity && existingRow.rarity_label === "") {
        // A percentage with an empty tier means the user explicitly chose "None": keep it cleared.
        rarityLabel = "";
      } else if (existingRow.rarity_label) {
        // Preserve a user-chosen tier across refreshes: only auto-managed labels follow the source.
        const previousAuto = rarityLabelForPct(existingRow.rarity);
        if (existingRow.rarity_label !== previousAuto) rarityLabel = existingRow.rarity_label;
      }
    }
    stmt.run(
      gameId,
      def.apiName,
      def.name || def.apiName,
      def.description || "",
      def.hidden ? 1 : 0,
      def.iconLocked || "",
      def.iconUnlocked || "",
      rarityValue,
      rarityLabel,
      def.points ?? null,
      def.sortOrder ?? 0,
      def.category || "",
      def.categoryType || "",
      def.trophyType || "",
      def.isCapstone ? 1 : 0,
      Math.max(0, Math.round(Number(def.progressMax) || 0)),
      origin,
      now,
      now
    );
  }
  return definitions.length;
}

/** Merge parsed emulator state into the DB; returns only the unlocks that were new. */
function recordUnlocks(db, gameId, states, source) {
  const now = nowIso();
  const select = db.prepare("SELECT api_name, unlocked_at FROM achievements WHERE game_id = ? AND api_name = ? COLLATE NOCASE");
  const insert = db.prepare(
    `INSERT INTO achievements (game_id, api_name, name, description, sort_order, unlocked_at, unlock_source, created_at, updated_at)
     VALUES (?, ?, ?, '', 0, ?, ?, ?, ?)`
  );
  const update = db.prepare("UPDATE achievements SET unlocked_at = ?, unlock_source = ?, updated_at = ? WHERE game_id = ? AND api_name = ?");
  // Once a Steam schema exists, emulator state may only unlock rows in it; unknown API names
  // mean stale state from another game/appid and must not create ghost rows.
  const hasSteamSchema = db.prepare("SELECT 1 FROM achievements WHERE game_id = ? AND origin = 'steam' LIMIT 1").get(gameId);
  // Goldberg Uplay R2 keys its state by numeric Ubisoft achievement id; the Steam schema rows
  // carry it as the api-name suffix (ACObsidian_Ach_23 → "23"). Built lazily; first row in
  // sort order wins when two api names share a trailing number.
  let numericTargets = null;
  const numericApiName = id => {
    if (!numericTargets) {
      numericTargets = new Map();
      const rows = db.prepare("SELECT api_name FROM achievements WHERE game_id = ? ORDER BY sort_order, id").all(gameId);
      for (const row of rows) {
        const match = /_(\d+)$/.exec(row.api_name);
        if (match && !numericTargets.has(match[1])) numericTargets.set(match[1], row.api_name);
      }
    }
    return numericTargets.get(id);
  };
  const fresh = [];
  for (const state of states || []) {
    if (!state.earned) continue;
    const unlockedAt = state.unlockTime ? new Date(state.unlockTime * 1000).toISOString() : now;
    let existing = select.get(gameId, state.apiName);
    // Goldberg/Mini_Uplay state uses bare numeric ids; LumaPlay uses ACH_<N>
    const numericMatch = /^(?:ACH_)?(\d+)$/i.exec(String(state.apiName || ""));
    const bareNumeric = /^\d+$/.test(String(state.apiName || ""));
    if (!existing && numericMatch) {
      const mapped = numericApiName(numericMatch[1]);
      if (mapped) existing = select.get(gameId, mapped);
    }
    // TENOKE writes lowercase api names; map onto the canonical schema row (case-insensitively)
    const apiName = existing ? existing.api_name : state.apiName;
    if (!existing) {
      // bare numeric ids only exist to map onto schema rows (an unmapped one is another game's
      // state); unknown names are dropped once a Steam schema exists, else they insert as-is
      if (hasSteamSchema || bareNumeric) continue;
      insert.run(gameId, apiName, apiName, unlockedAt, source || "", now, now);
      fresh.push({ apiName, unlockedAt, unlockTime: state.unlockTime || 0 });
    } else if (!existing.unlocked_at) {
      update.run(unlockedAt, source || "", now, gameId, apiName);
      fresh.push({ apiName, unlockedAt, unlockTime: state.unlockTime || 0 });
    }
  }
  return fresh;
}

function completionFromCounts({ total = 0, unlocked = 0, capstonesTotal = 0, capstonesUnlocked = 0, platinums = 0 } = {}) {
  const t = Number(total) || 0;
  const u = Math.min(t, Number(unlocked) || 0);
  const ct = Number(capstonesTotal) || 0;
  const cu = Math.min(ct, Number(capstonesUnlocked) || 0);
  const completed = (t > 0 && u >= t) || (ct > 0 && cu >= ct);
  let badge = "";
  if (completed) badge = Number(platinums) > 0 ? "platinum" : "completed";
  return {
    total: t,
    unlocked: u,
    percent: t > 0 ? Math.round((u / t) * 100) : 0,
    capstonesTotal: ct,
    capstonesUnlocked: cu,
    completed,
    badge,
  };
}

/** Completion for one game (filtered rows ignored): all non-filtered achievements OR all capstones. */
function achievementCompletion(db, gameId) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked,
              COALESCE(SUM(CASE WHEN is_capstone = 1 THEN 1 ELSE 0 END), 0) AS capstones_total,
              COALESCE(SUM(CASE WHEN is_capstone = 1 AND unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS capstones_unlocked,
              COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL AND lower(trophy_type) = 'platinum' THEN 1 ELSE 0 END), 0) AS platinums
       FROM achievements WHERE game_id = ? AND filtered = 0`
    )
    .get(gameId);
  return completionFromCounts({
    total: row && row.total,
    unlocked: row && row.unlocked,
    capstonesTotal: row && row.capstones_total,
    capstonesUnlocked: row && row.capstones_unlocked,
    platinums: row && row.platinums,
  });
}

function hubSummary(db) {
  return db
    .prepare(
      `SELECT g.id AS game_id, g.name AS name, g.playtime_seconds AS playtime_seconds,
              COUNT(a.id) AS total,
              COALESCE(SUM(CASE WHEN a.unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked,
              MAX(a.unlocked_at) AS last_unlocked,
              COALESCE(SUM(CASE WHEN a.filtered = 0 THEN 1 ELSE 0 END), 0) AS counted_total,
              COALESCE(SUM(CASE WHEN a.filtered = 0 AND a.unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS counted_unlocked,
              COALESCE(SUM(CASE WHEN a.filtered = 0 AND a.is_capstone = 1 THEN 1 ELSE 0 END), 0) AS capstones_total,
              COALESCE(SUM(CASE WHEN a.filtered = 0 AND a.is_capstone = 1 AND a.unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS capstones_unlocked,
              COALESCE(SUM(CASE WHEN a.filtered = 0 AND a.unlocked_at IS NOT NULL AND lower(a.trophy_type) = 'platinum' THEN 1 ELSE 0 END), 0) AS platinums
       FROM games g
       JOIN achievements a ON a.game_id = g.id
       GROUP BY g.id
       ORDER BY CASE WHEN MAX(a.unlocked_at) IS NULL THEN 1 ELSE 0 END, MAX(a.unlocked_at) DESC, g.name COLLATE NOCASE ASC`
    )
    .all()
    .map(row => {
      const completion = completionFromCounts({
        total: row.counted_total,
        unlocked: row.counted_unlocked,
        capstonesTotal: row.capstones_total,
        capstonesUnlocked: row.capstones_unlocked,
        platinums: row.platinums,
      });
      return {
        gameId: row.game_id,
        name: row.name,
        playtimeSeconds: Number(row.playtime_seconds) || 0,
        total: Number(row.total) || 0,
        unlocked: Number(row.unlocked) || 0,
        lastUnlockedAt: row.last_unlocked || null,
        completion,
      };
    });
}

// ---------------------------------------------------- parity helpers (PA: manual / editing / meta)

function slugifyApiName(value) {
  return (
    String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "achievement"
  );
}

/** Accepts an ISO string or unix seconds/ms and returns an ISO string (or null). */
function isoFromValue(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value > 1e12 ? value : value * 1000).toISOString();
  }
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function getAchievementMeta(db, gameId) {
  const row = db.prepare("SELECT provider, source_id, excluded FROM achievement_game_meta WHERE game_id = ?").get(gameId);
  return row
    ? { provider: row.provider || "", sourceId: row.source_id || "", excluded: Boolean(row.excluded) }
    : { provider: "", sourceId: "", excluded: false };
}

function setAchievementMeta(db, gameId, patch = {}) {
  const game = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!game) throw new Error("Game not found");
  const cur = getAchievementMeta(db, gameId);
  const provider = patch.provider !== undefined ? String(patch.provider || "").trim().toLowerCase() : cur.provider;
  const sourceId = patch.sourceId !== undefined ? String(patch.sourceId || "").trim() : cur.sourceId;
  const excluded = patch.excluded !== undefined ? (patch.excluded ? 1 : 0) : cur.excluded ? 1 : 0;
  db.prepare(
    `INSERT INTO achievement_game_meta (game_id, provider, source_id, excluded, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(game_id) DO UPDATE SET provider = excluded.provider, source_id = excluded.source_id, excluded = excluded.excluded, updated_at = excluded.updated_at`
  ).run(gameId, provider, sourceId, excluded, nowIso());
  return getAchievementMeta(db, gameId);
}

/** Create or update an achievement (manual add included). Returns { apiName, created }. */
function saveAchievement(db, gameId, payload = {}) {
  const game = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!game) throw new Error("Game not found");
  const now = nowIso();
  let apiName = String(payload.apiName || "").trim();
  let existing = apiName ? db.prepare("SELECT * FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName) : null;
  if (!apiName) {
    const stem = `manual:${slugifyApiName(payload.name || "achievement")}`;
    apiName = stem;
    let n = 2;
    while (db.prepare("SELECT 1 FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName)) {
      apiName = `${stem}-${n++}`;
    }
  }
  const pick = (key, fallback) => (payload[key] !== undefined ? payload[key] : fallback);
  const intOrNull = value => (value === null || value === undefined || value === "" ? null : Math.max(0, Math.round(Number(value) || 0)));
  const numOrNull = value => (value === null || value === undefined || value === "" ? null : Number(value));
  const text = (key, col, fallback = "") => String(pick(key, existing ? existing[col] : fallback) ?? "");

  const values = {
    name: text("name", "name").trim() || (existing ? existing.name : "Achievement"),
    description: text("description", "description"),
    hidden: pick("hidden", existing ? Boolean(existing.hidden) : false) ? 1 : 0,
    icon_locked: text("iconLocked", "icon_locked"),
    icon_unlocked: text("iconUnlocked", "icon_unlocked"),
    rarity: numOrNull(pick("rarity", existing ? existing.rarity : null)),
    points: intOrNull(pick("points", existing ? existing.points : null)),
    sort_order: Math.round(Number(pick("sortOrder", existing ? existing.sort_order : 0)) || 0),
    category: text("category", "category"),
    category_type: text("categoryType", "category_type"),
    trophy_type: text("trophyType", "trophy_type"),
    is_capstone: pick("isCapstone", existing ? Boolean(existing.is_capstone) : false) ? 1 : 0,
    rarity_label: text("rarityLabel", "rarity_label"),
    progress_max: Math.max(0, Math.round(Number(pick("progressMax", existing ? existing.progress_max : 0)) || 0)),
    progress_num: Math.max(0, Math.round(Number(pick("progressNum", existing ? existing.progress_num : 0)) || 0)),
    progress_denom: Math.max(0, Math.round(Number(pick("progressDenom", existing ? existing.progress_denom : 0)) || 0)),
    notes: text("notes", "notes"),
    filtered: pick("filtered", existing ? Boolean(existing.filtered) : false) ? 1 : 0,
  };
  // Auto-derive the tier label only when the caller did not supply one (explicit "" clears it).
  // Re-derive only when the percentage actually changes, so a CSV round-trip that re-sends the
  // same % without a tier keeps a user-chosen tier.
  if (payload.rarityLabel === undefined) {
    const hadRarity = existing ? existing.rarity !== null && existing.rarity !== undefined && existing.rarity !== "" : false;
    const hasRarity = values.rarity !== null && Number.isFinite(values.rarity);
    const rarityChanged = !existing || hadRarity !== hasRarity || (hasRarity && Number(existing.rarity) !== Number(values.rarity));
    if (rarityChanged) values.rarity_label = hasRarity ? rarityLabelForPct(values.rarity) : "";
  }

  let unlockedAt = existing ? existing.unlocked_at : null;
  let unlockSource = existing ? existing.unlock_source : "";
  if (payload.unlocked !== undefined) {
    if (payload.unlocked) {
      unlockedAt = isoFromValue(payload.unlockedAt) || unlockedAt || now;
      unlockSource = "manual";
    } else {
      unlockedAt = null;
      unlockSource = "";
    }
  } else if (payload.unlockedAt !== undefined) {
    unlockedAt = isoFromValue(payload.unlockedAt);
    unlockSource = unlockedAt ? payload.unlockSource || "manual" : "";
  }

  if (existing) {
    db.prepare(
      `UPDATE achievements SET name = ?, description = ?, hidden = ?, icon_locked = ?, icon_unlocked = ?, rarity = ?, points = ?, sort_order = ?,
         category = ?, category_type = ?, trophy_type = ?, is_capstone = ?, rarity_label = ?, progress_max = ?, progress_num = ?, progress_denom = ?,
         notes = ?, filtered = ?, unlocked_at = ?, unlock_source = ?, updated_at = ? WHERE id = ?`
    ).run(
      values.name, values.description, values.hidden, values.icon_locked, values.icon_unlocked, values.rarity, values.points, values.sort_order,
      values.category, values.category_type, values.trophy_type, values.is_capstone, values.rarity_label, values.progress_max, values.progress_num,
      values.progress_denom, values.notes, values.filtered, unlockedAt, unlockSource, now, existing.id
    );
  } else {
    const maxOrder = db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM achievements WHERE game_id = ?").get(gameId).m;
    db.prepare(
      `INSERT INTO achievements (game_id, api_name, name, description, hidden, icon_locked, icon_unlocked, rarity, points, sort_order, category, category_type,
         trophy_type, is_capstone, rarity_label, progress_max, progress_num, progress_denom, notes, filtered, unlocked_at, unlock_source, origin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`
    ).run(
      gameId, apiName, values.name, values.description, values.hidden, values.icon_locked, values.icon_unlocked, values.rarity, values.points,
      payload.sortOrder !== undefined ? values.sort_order : maxOrder + 1, values.category, values.category_type, values.trophy_type, values.is_capstone,
      values.rarity_label, values.progress_max, values.progress_num, values.progress_denom, values.notes, values.filtered, unlockedAt, unlockSource, now, now
    );
  }
  return { apiName, created: !existing };
}

function deleteAchievement(db, gameId, apiName) {
  const row = db.prepare("SELECT origin FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName);
  if (!row) throw new Error("Achievement not found");
  if (row.origin !== "manual") throw new Error("Only manually added achievements can be deleted");
  db.prepare("DELETE FROM achievements WHERE game_id = ? AND api_name = ?").run(gameId, apiName);
  return { deleted: apiName };
}

function setAchievementUnlock(db, gameId, apiName, { unlocked, time } = {}) {
  const row = db.prepare("SELECT id FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName);
  if (!row) throw new Error("Achievement not found");
  if (unlocked) {
    const iso = isoFromValue(time) || nowIso();
    db.prepare("UPDATE achievements SET unlocked_at = ?, unlock_source = 'manual', updated_at = ? WHERE id = ?").run(iso, nowIso(), row.id);
  } else {
    db.prepare("UPDATE achievements SET unlocked_at = NULL, unlock_source = '', updated_at = ? WHERE id = ?").run(nowIso(), row.id);
  }
  return getGameAchievements(db, gameId).find(item => item.apiName === apiName) || null;
}

function reorderAchievements(db, gameId, order = []) {
  const now = nowIso();
  const stmt = db.prepare("UPDATE achievements SET sort_order = ?, updated_at = ? WHERE game_id = ? AND api_name = ?");
  db.exec("BEGIN");
  try {
    order.forEach((apiName, index) => stmt.run(index, now, gameId, String(apiName)));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return order.length;
}

/** Collection + Prestige scores following PlayniteAchievements' rarity weighting (filtered rows excluded). */
const COLLECTION_VALUE = { common: 15, uncommon: 30, rare: 90, ultra: 180 };
const PRESTIGE_POS = [0, 25, 50, 60, 65, 70, 75, 78, 80, 82, 85, 87.5, 90, 92, 94, 95, 96, 97.5, 99, 99.5, 99.9];
const PRESTIGE_SCORES = [1, 5, 10, 16, 22, 32, 50, 70, 90, 110, 130, 145, 162, 178, 195, 210, 225, 255, 282, 292, 300];

function rarityBucket(rarity, label) {
  const pct = rarity === null || rarity === undefined || rarity === "" ? NaN : Number(rarity);
  if (Number.isFinite(pct)) {
    const clamped = Math.max(0, Math.min(100, pct));
    let tone = "common";
    for (const [max, , t] of RARITY_THRESHOLDS) {
      if (clamped <= max) {
        tone = t;
        break;
      }
    }
    return { tone, pct: clamped, rated: true, measured: true };
  }
  const text = String(label || "").toLowerCase().replace(/[\s_-]+/g, "");
  if (text.includes("ultra")) return { tone: "ultra", pct: 2, rated: true, measured: false };
  if (text.includes("rare")) return { tone: "rare", pct: 10, rated: true, measured: false };
  if (text.includes("uncommon")) return { tone: "uncommon", pct: 20, rated: true, measured: false };
  if (text.includes("common")) return { tone: "common", pct: 50, rated: true, measured: false };
  return { tone: "common", pct: 50, rated: false, measured: false };
}

function prestigeForPct(pct) {
  const value = Math.max(0.1, Math.min(100, Number(pct) || 0.1));
  for (let i = 1; i < PRESTIGE_POS.length; i += 1) {
    if (value <= PRESTIGE_POS[i] || i === PRESTIGE_POS.length - 1) {
      const x0 = PRESTIGE_POS[i - 1];
      const x1 = PRESTIGE_POS[i];
      const y0 = PRESTIGE_SCORES[i - 1];
      const y1 = PRESTIGE_SCORES[i];
      const ratio = x1 === x0 ? 0 : (Math.min(value, x1) - x0) / (x1 - x0);
      return Math.round(y0 + (y1 - y0) * Math.max(0, Math.min(1, ratio)));
    }
  }
  return 1;
}

function achievementScores(db) {
  const rows = db
    .prepare(
      `SELECT rarity, rarity_label, COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked
       FROM achievements WHERE filtered = 0 GROUP BY rarity, rarity_label`
    )
    .all();
  let collection = 0;
  let collectionPossible = 0;
  let prestige = 0;
  let prestigePossible = 0;
  for (const row of rows) {
    const bucket = rarityBucket(row.rarity, row.rarity_label);
    if (!bucket.rated) continue;
    const cv = COLLECTION_VALUE[bucket.tone] || 15;
    const pv = prestigeForPct(bucket.pct);
    const total = Number(row.total) || 0;
    const unlocked = Number(row.unlocked) || 0;
    collection += cv * unlocked;
    collectionPossible += cv * total;
    prestige += pv * unlocked;
    prestigePossible += pv * total;
  }
  return { collection, collectionPossible, prestige, prestigePossible };
}

/** Hub stats: points, capstones, rarity tiers, completed games and Collection/Prestige scores. */
function achievementStats(db) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked,
        COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL AND points IS NOT NULL THEN points ELSE 0 END), 0) AS points_earned,
        COALESCE(SUM(CASE WHEN points IS NOT NULL THEN points ELSE 0 END), 0) AS points_total,
        COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL AND is_capstone = 1 THEN 1 ELSE 0 END), 0) AS capstones_unlocked,
        COALESCE(SUM(CASE WHEN is_capstone = 1 THEN 1 ELSE 0 END), 0) AS capstones_total,
        COUNT(DISTINCT CASE WHEN unlocked_at IS NOT NULL THEN game_id END) AS games_played
       FROM achievements WHERE filtered = 0`
    )
    .get();
  const rarity = db
    .prepare(
      // Tier labels are populated on write and backfilled by migration v21 (RARITY_THRESHOLDS).
      `SELECT CASE WHEN rarity_label != '' THEN rarity_label ELSE 'Unrated' END AS label, COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked
       FROM achievements WHERE filtered = 0 GROUP BY 1 ORDER BY 2 DESC, 1 ASC`
    )
    .all()
    .map(r => ({ label: r.label, total: Number(r.total) || 0, unlocked: Number(r.unlocked) || 0 }));
  const completedGames = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT game_id FROM achievements WHERE filtered = 0 GROUP BY game_id
         HAVING (COUNT(*) > 0 AND SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END) >= COUNT(*))
             OR (SUM(CASE WHEN is_capstone = 1 THEN 1 ELSE 0 END) > 0
                 AND SUM(CASE WHEN is_capstone = 1 AND unlocked_at IS NOT NULL THEN 1 ELSE 0 END)
                     >= SUM(CASE WHEN is_capstone = 1 THEN 1 ELSE 0 END))
       )`
    )
    .get();
  const scores = achievementScores(db);
  return {
    total: Number(row.total) || 0,
    unlocked: Number(row.unlocked) || 0,
    pointsEarned: Number(row.points_earned) || 0,
    pointsTotal: Number(row.points_total) || 0,
    capstonesUnlocked: Number(row.capstones_unlocked) || 0,
    capstonesTotal: Number(row.capstones_total) || 0,
    gamesPlayed: Number(row.games_played) || 0,
    completedGames: Number(completedGames.n) || 0,
    scores,
    rarity,
  };
}

// ---------------------------------------------------- CSV export / import (PA-compatible)

const ACH_CSV_HEADER = [
  "ID",
  "Title",
  "Description",
  "Points",
  "Trophy Type",
  "Hidden",
  "Rarity",
  "Category",
  "Progress",
  "Progress Total",
  "Unlocked",
  "Unlock Time",
  "Unlocked Icon",
  "Locked Icon",
];

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const src = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some(value => String(value).trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(value => String(value).trim() !== "")) rows.push(row);
  return rows;
}

function boolCell(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return undefined;
  return ["1", "true", "yes", "y", "x"].includes(text);
}

function csvDate(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(text) ? `${text.replace(" ", "T")}Z` : text;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

function achievementsToCsv(db, gameId) {
  const rows = db.prepare("SELECT * FROM achievements WHERE game_id = ? ORDER BY sort_order ASC, api_name ASC").all(gameId);
  const lines = [ACH_CSV_HEADER.join(",")];
  for (const row of rows) {
    const rarity = row.rarity !== null && row.rarity !== undefined && row.rarity !== "" ? `${row.rarity}%` : row.rarity_label || "";
    const unlockTime = row.unlocked_at ? String(row.unlocked_at).replace("T", " ").slice(0, 19) : "";
    lines.push(
      [
        row.api_name,
        row.name,
        row.description,
        row.points ?? "",
        row.trophy_type || "",
        row.hidden ? "yes" : "no",
        rarity,
        row.category || "",
        row.progress_num || "",
        row.progress_denom || "",
        row.unlocked_at ? "yes" : "no",
        unlockTime,
        row.icon_unlocked || "",
        row.icon_locked || "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\r\n");
}

function importAchievementsCsv(db, gameId, text) {
  const game = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!game) throw new Error("Game not found");
  const rows = parseCsvRows(text);
  if (rows.length < 2) return { imported: 0, created: 0, updated: 0 };
  const header = rows[0].map(value => String(value || "").trim().toLowerCase());
  const index = Object.fromEntries(header.map((name, i) => [name, i]));
  const cell = (row, ...names) => {
    for (const name of names) {
      const at = index[name];
      if (at !== undefined && at < row.length) return String(row[at] ?? "").trim();
    }
    return "";
  };
  let created = 0;
  let updated = 0;
  for (const row of rows.slice(1)) {
    const apiName = cell(row, "id");
    const title = cell(row, "title");
    if (!apiName || (!title && !db.prepare("SELECT 1 FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName))) continue;
    const existing = db.prepare("SELECT * FROM achievements WHERE game_id = ? AND api_name = ?").get(gameId, apiName);
    const payload = { apiName };
    if (title) payload.name = title;
    const description = cell(row, "description");
    if (description) payload.description = description;
    const points = cell(row, "points");
    if (points !== "") payload.points = Number(points) || 0;
    const trophy = cell(row, "trophy type", "trophy");
    if (trophy) payload.trophyType = trophy.toLowerCase();
    const hidden = boolCell(cell(row, "hidden"));
    if (hidden !== undefined) payload.hidden = hidden;
    const rarityText = cell(row, "rarity");
    if (rarityText) {
      if (/%$/.test(rarityText) || /^\d+(\.\d+)?$/.test(rarityText)) payload.rarity = Number(rarityText.replace("%", ""));
      else {
        const labels = { common: "Common", uncommon: "Uncommon", rare: "Rare", ultrarare: "UltraRare", "ultra rare": "UltraRare" };
        const label = labels[rarityText.toLowerCase().replace(/[\s_-]+/g, "")] || labels[rarityText.toLowerCase()];
        if (label) payload.rarityLabel = label;
      }
    }
    const category = cell(row, "category");
    if (category) payload.category = category;
    const progress = cell(row, "progress");
    if (progress !== "") payload.progressNum = Number(progress) || 0;
    const progressTotal = cell(row, "progress total", "progress denom");
    if (progressTotal !== "") payload.progressDenom = Number(progressTotal) || 0;
    const unlockedCell = boolCell(cell(row, "unlocked"));
    if (unlockedCell === true) payload.unlockedAt = csvDate(cell(row, "unlock time")) || new Date().toISOString();
    else if (unlockedCell === false) payload.unlocked = false;
    const iconUnlocked = cell(row, "unlocked icon");
    if (iconUnlocked) payload.iconUnlocked = iconUnlocked;
    const iconLocked = cell(row, "locked icon");
    if (iconLocked) payload.iconLocked = iconLocked;
    // A CSV without a Title should not rename an existing achievement to nothing.
    if (existing && !title) delete payload.name;
    saveAchievement(db, gameId, payload);
    if (existing) updated += 1;
    else created += 1;
  }
  return { imported: created + updated, created, updated };
}

// ---------------------------------------------------- Heroic GOG achievements (VG-04)

function gogUnlockTime(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  }
  return normalizeUnlockTime(value);
}

function normalizeGogAchievement(item) {
  if (!item || typeof item !== "object") return null;
  const apiName = item.achievement_key || item.key || item.achievement_id || item.id;
  if (!apiName) return null;
  const unlockedRaw = item.unlocked !== undefined ? item.unlocked : item.is_unlocked !== undefined ? item.is_unlocked : item.date_unlocked;
  const timeRaw = item.unlock_time || item.unlockTime || item.date_unlocked || item.unlocked_at || item.unlock_date;
  return {
    apiName: String(apiName),
    name: String(item.name || item.title || apiName),
    description: String(item.description || ""),
    hidden: Boolean(item.hidden ?? item.is_hidden),
    unlocked: Boolean(unlockedRaw) && (typeof unlockedRaw !== "string" || unlockedRaw !== ""),
    unlockTime: gogUnlockTime(timeRaw),
  };
}

/**
 * Heroic's GOG achievement cache (~/.config/heroic/store_cache/gog_achievements.json).
 * Tolerant of the cache shapes: { appName: { achievements: [...] } }, { appName: [...] }.
 */
function parseHeroicGogAchievements(raw) {
  const out = new Map();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [appName, value] of Object.entries(raw)) {
    const list = Array.isArray(value)
      ? value
      : value && typeof value === "object" && Array.isArray(value.achievements)
        ? value.achievements
        : value && typeof value === "object" && Array.isArray(value.items)
          ? value.items
          : null;
    if (!list) continue;
    const defs = list.map(normalizeGogAchievement).filter(Boolean);
    if (defs.length) out.set(appName, defs);
  }
  return out;
}

function readHeroicGogAchievements(heroicDir) {
  const dir = heroicDir || path.join(require("node:os").homedir(), ".config", "heroic");
  const file = path.join(dir, "store_cache", "gog_achievements.json");
  try {
    return parseHeroicGogAchievements(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return new Map();
  }
}

/**
 * Merge the Heroic GOG achievements cache into games linked to GOG entries
 * (`external_entries.source = 'gog'`, external_id = GOG appName).
 */
function mergeHeroicGog(db, heroicDir) {
  const cache = readHeroicGogAchievements(heroicDir);
  if (!cache.size) return { games: 0, defs: 0, unlocked: 0 };
  const links = db
    .prepare("SELECT game_id, external_id FROM external_entries WHERE source = 'gog'")
    .all();
  let games = 0;
  let defs = 0;
  let unlocked = 0;
  for (const link of links) {
    const list = cache.get(link.external_id);
    if (!list || !list.length) continue;
    upsertDefinitions(
      db,
      link.game_id,
      list.map((def, index) => ({
        apiName: def.apiName,
        name: def.name,
        description: def.description,
        hidden: def.hidden,
        sortOrder: index,
      }))
    );
    defs += list.length;
    const states = list.filter(d => d.unlocked).map(d => ({ apiName: d.apiName, earned: true, unlockTime: d.unlockTime }));
    const fresh = recordUnlocks(db, link.game_id, states, "gog");
    unlocked += fresh.length;
    games += 1;
  }
  return { games, defs, unlocked };
}

/**
 * Merge Steam's local cache state (electron/modules/core/steam-local.js) into a game:
 * the on-disk schema seeds definitions (icons, rarity and hidden still come from the
 * keyless community scrape) and the unlock bits record unlocks with source "steam-local".
 */
function mergeSteamLocal(db, gameId, local) {
  const list = Array.isArray(local?.achievements) ? local.achievements : [];
  if (!list.length) return { defs: 0, unlocked: 0 };
  // The owned-library fold runs on every Refresh and startup: when the local schema and unlock
  // state are already in the table (the steady state), skip the row-by-row upsert — 8k rows of
  // it per import was ~25 s of the import.
  if (steamLocalSynced(db, gameId, list)) return { defs: 0, unlocked: 0 };
  upsertDefinitions(
    db,
    gameId,
    list.map((ach, index) => ({
      apiName: ach.achID,
      name: ach.message || ach.achID,
      description: ach.description || "",
      sortOrder: index,
    })),
    "steam"
  );
  const states = list
    .filter(ach => ach.achieved)
    .map(ach => ({ apiName: ach.achID, earned: true, unlockTime: Number(ach.unlockTime) || 0 }));
  const fresh = recordUnlocks(db, gameId, states, "steam-local");
  return { defs: list.length, unlocked: fresh.length };
}

/**
 * Would upsertDefinitions + recordUnlocks change anything for this game? The api_name (matched
 * case-insensitively, like recordUnlocks) already carries the same display text and sort order,
 * a non-empty origin (rows recordUnlocks inserted start as '' with name = api_name) and the
 * unlock bits are recorded.
 */
function steamLocalSynced(db, gameId, list) {
  const rows = db
    .prepare("SELECT api_name, name, description, sort_order, origin, unlocked_at FROM achievements WHERE game_id = ?")
    .all(gameId);
  if (!rows.length) return false;
  // Case-insensitive lookup: upsertDefinitions conflicts on the exact api_name, so a differing-case
  // row must not force the slow path (it would only add a duplicate). Prefer the row with an origin.
  const byName = new Map();
  for (const row of rows) {
    const key = String(row.api_name || "").toLowerCase();
    const prev = byName.get(key);
    if (!prev || (!prev.origin && row.origin)) byName.set(key, row);
  }
  return list.every((ach, index) => {
    const row = byName.get(String(ach.achID || "").toLowerCase());
    if (!row) return false;
    if (String(row.name || "") !== String(ach.message || ach.achID || "")) return false;
    // upsertDefinitions keeps a stored description when the incoming one is empty — mirror that
    const localDescription = String(ach.description || "");
    if (localDescription && String(row.description || "") !== localDescription) return false;
    if (!row.origin) return false; // rows recordUnlocks created start empty; the upsert fills them once
    if (Number(row.sort_order || 0) !== index) return false;
    return !ach.achieved || Boolean(row.unlocked_at);
  });
}

module.exports = {
  parseHeroicGogAchievements,
  readHeroicGogAchievements,
  mergeHeroicGog,
  mergeSteamLocal,
  parseIni,
  appidFromIni,
  parseTenokeIni,
  parseTenokeStats,
  detectEmulator,
  SPACEWAR_APPID,
  emulatorInfo,
  isAutoTracked,
  emulatorFamilyOptions,
  inferEmulatorSource,
  readEmulatorOverride,
  writeEmulatorOverride,
  resolveBoundAppid,
  appidBindingKey,
  appidFetchClockKeys,
  resetAppidFetchClock,
  EMULATORS,
  stateFiles,
  uplaySaveDirs,
  parseAchievementJson,
  parseAchievementIni,
  parseSkidrowAchievIni,
  parseRuneAchievements,
  parseLumaPlayRegistry,
  parseStateFile,
  decodeRldBlob,
  normalizeUnlockTime,
  parseSteamSchemaHtml,
  fetchSteamSchema,
  rarityLabelForPct,
  rarityBucket,
  steamIconUrl,
  getGameAchievements,
  achievementCounts,
  upsertDefinitions,
  recordUnlocks,
  hubSummary,
  achievementCompletion,
  completionFromCounts,
  achievementScores,
  achievementsToCsv,
  importAchievementsCsv,
  achievementStats,
  getAchievementMeta,
  setAchievementMeta,
  saveAchievement,
  deleteAchievement,
  setAchievementUnlock,
  reorderAchievements,
  normalizeName,
};
