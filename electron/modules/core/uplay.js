/**
 * Goldberg Uplay R2 helper (Ubisoft Connect games on DRM-free copies).
 *
 * The Uplay emulator that ships with these releases (upc_r2_loader64.dll + upc_r2.ini) only records
 * unlocks when `Achievements = 1` sits in its ini AND an `achievements_schema.json` (keyed by the
 * numeric ids the UPC API reports) sits next to the game exe. The schema rows come from the game's
 * Steam achievements — their api names end in _<N> (ACObsidian_Ach_23), and N is the id the
 * emulator writes into `Goldberg UplayEmu Saves/<uplayId>/achievements.json`.
 *
 * `status()` is read-only (the card renders from it); `enable()` backs up the ini once, flips the
 * flag and writes the schema. The achievement watcher then reads unlocks on its own.
 */

const fs = require("fs");
const path = require("path");

const INI_NAMES = ["upc_r2.ini", "uplay_r2.ini"];
const LOADER_NAMES = ["upc_r2_loader64.dll", "upc_r2_loader.dll", "uplay_r2_loader64.dll", "uplay_r2_loader.dll"];
const SCHEMA_FILE = "achievements_schema.json";
const BACKUP_SUFFIX = ".msp-bak";

/** First of `names` that exists in `dir` (case-insensitive), in the caller's priority order. */
function findFile(dir, names) {
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return "";
  }
  for (const name of names) {
    const hit = entries.find(entry => entry.toLowerCase() === name.toLowerCase());
    if (hit) return path.join(dir, hit);
  }
  return "";
}

function locate(gameDir) {
  return {
    iniPath: findFile(gameDir, INI_NAMES),
    loaderPath: findFile(gameDir, LOADER_NAMES),
  };
}

function achievementsEnabled(iniText) {
  return /^[ \t]*Achievements[ \t]*=[ \t]*1[ \t]*$/mi.test(String(iniText || ""));
}

/** Older Goldberg Uplay R2 builds (Riders Republic's 192 KB loader) have no achievements layer at all. */
function loaderSupportsAchievements(loaderPath) {
  if (!loaderPath) return false;
  try {
    return fs.readFileSync(loaderPath).includes(SCHEMA_FILE);
  } catch {
    return false;
  }
}

/** Numeric ids the definitions map to (trailing _<N> of each api name). */
function definitionIds(definitions) {
  const ids = new Set();
  for (const def of definitions || []) {
    const match = /_(\d+)$/.exec(String((def && def.apiName) || ""));
    if (match) ids.add(match[1]);
  }
  return ids;
}

/** { "<N>": { displayName, description, earned: 0 } } from the game's achievement definitions. */
function schemaFromDefinitions(definitions) {
  const schema = {};
  for (const def of definitions || []) {
    const match = /_(\d+)$/.exec(String((def && def.apiName) || ""));
    if (!match || schema[match[1]]) continue;
    schema[match[1]] = {
      displayName: (def.name || def.apiName || `Achievement ${match[1]}`).trim(),
      description: String(def.description || "").trim(),
      earned: 0,
    };
  }
  return schema;
}

/** Detect the ini's line ending so appended lines match the file. */
function eolOf(text) {
  return /\r\n/.test(String(text || "")) ? "\r\n" : "\n";
}

function readSchema(schemaPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function status({ gameDir, definitions = [] } = {}) {
  const dir = String(gameDir || "");
  const { iniPath, loaderPath } = dir ? locate(dir) : { iniPath: "", loaderPath: "" };
  let iniText = "";
  if (iniPath) {
    try {
      iniText = fs.readFileSync(iniPath, "utf8");
    } catch {
      iniText = "";
    }
  }
  const enabled = Boolean(iniPath) && achievementsEnabled(iniText);
  const schemaPath = dir ? path.join(dir, SCHEMA_FILE) : "";
  const schema = schemaPath ? readSchema(schemaPath) : null;
  const schemaKeys = new Set(Object.keys(schema || {}));
  const schemaSize = schemaKeys.size;
  const mappedIds = definitionIds(definitions);
  const loaderSupports = loaderSupportsAchievements(loaderPath);
  // Any definition id the schema is missing means the emulator would not record it — the enable
  // action must stay reachable to rewrite the file (counts alone miss merges and renumbering).
  const staleSchema = schemaSize > 0 && [...mappedIds].some(id => !schemaKeys.has(id));
  return {
    present: Boolean(iniPath),
    iniName: iniPath ? path.basename(iniPath) : "",
    enabled,
    loader: loaderPath ? path.basename(loaderPath) : "",
    loaderSupports,
    schemaExists: Boolean(schema),
    schemaCount: schemaSize,
    mappedCount: mappedIds.size,
    staleSchema,
    // what the card needs: an enable action is possible when the loader knows the feature and there
    // are definitions to build a schema from (or one is already on disk)
    canEnable: Boolean(
      iniPath && loaderSupports && (!enabled || schemaSize === 0 || staleSchema) && (schemaSize > 0 || mappedIds.size > 0)
    ),
    ready: enabled && schemaSize > 0,
  };
}

function enable({ gameDir, definitions = [] } = {}) {
  const dir = String(gameDir || "");
  if (!dir) throw new Error("Game folder not found");
  const { iniPath, loaderPath } = locate(dir);
  if (!iniPath) throw new Error("No Goldberg Uplay R2 ini (upc_r2.ini / uplay_r2.ini) in the game folder.");
  if (!loaderSupportsAchievements(loaderPath)) {
    throw new Error(
      "This release's Uplay emulator build has no achievements layer (it predates the Achievements switch) — nothing to enable on this copy."
    );
  }
  const schemaPath = path.join(dir, SCHEMA_FILE);
  const existing = readSchema(schemaPath);
  const schema = schemaFromDefinitions(definitions);
  if (Object.keys(schema).length === 0 && !(existing && Object.keys(existing).length > 0)) {
    throw new Error(
      "No numbered achievement definitions yet — link the game on Steam and refresh its achievements first (Edit game → Find on Steam)."
    );
  }
  let schemaWritten = false;
  let schemaCount = existing ? Object.keys(existing).length : 0;
  if (schemaCount > 0 || Object.keys(schema).length > 0) {
    const merged = { ...(existing || {}), ...schema };
    // ids the definitions do not currently map are kept — the game may still earn them
    if (JSON.stringify(merged) !== JSON.stringify(existing)) {
      fs.writeFileSync(schemaPath, JSON.stringify(merged, null, 2));
      schemaWritten = true;
    }
    schemaCount = Object.keys(merged).length;
    const collided = definitionIds(definitions).size - Object.keys(schema).length;
    if (collided > 0) console.warn(`[uplay] ${collided} achievement definition(s) share a numeric id — only the first is written`);
  }
  let iniChanged = false;
  const iniText = fs.readFileSync(iniPath, "utf8");
  const eol = eolOf(iniText);
  if (!achievementsEnabled(iniText)) {
    const backup = iniPath + BACKUP_SUFFIX;
    if (!fs.existsSync(backup)) fs.copyFileSync(iniPath, backup);
    let next;
    if (/^[ \t]*Achievements[ \t]*=/mi.test(iniText)) {
      next = iniText.replace(/^([ \t]*Achievements[ \t]*=[ \t]*).*$/mi, (_line, prefix) => `${prefix}1`);
    } else if (/^\[Settings\][ \t]*(?:\r?\n|$)/mi.test(iniText)) {
      // insert right under the [Settings] header (also when it is the last line without a newline)
      next = iniText.replace(
        /^(\[Settings\][ \t]*)(\r?\n|$)/mi,
        (_line, head, tail) => `${head}${tail || eol}Achievements = 1${eol}`
      );
    } else {
      const sep = iniText && !/\n$/.test(iniText) ? eol : "";
      next = `${iniText}${sep}${eol}[Settings]${eol}Achievements = 1${eol}`;
    }
    fs.writeFileSync(iniPath, next);
    iniChanged = true;
  }
  return {
    ok: true,
    iniName: path.basename(iniPath),
    iniPath,
    iniChanged,
    schemaPath,
    schemaWritten,
    schemaCount,
    message: "Uplay achievements are on — unlocks will show up here after the next launch.",
  };
}

module.exports = { locate, achievementsEnabled, loaderSupportsAchievements, schemaFromDefinitions, status, enable };
