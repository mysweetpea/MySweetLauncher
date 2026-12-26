/**
 * Steam's on-disk playtime and achievement state for the signed-in account, read
 * synchronously so scanSteam can attach it (no API key, no sign-in):
 *
 *   userdata/<account>/config/localconfig.vdf         playtime (minutes) + last played
 *   appcache/stats/UserGameStatsSchema_<app>.bin      the game's achievement list
 *   appcache/stats/UserGameStats_<account>_<app>.bin  the account's unlocks
 *
 * The binary KeyValues parser is upstream's (electron/modules/library/steam-stats.js),
 * kept sync here so the importer's scanSteam stays synchronous.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { parseVdf } = require("../library/launcher-discovery");
const { parseBinaryKeyValues } = require("../library/steam-stats");

const STEAM_ID64_BASE = 76561197960265728n;
const MAX_CONFIG_BYTES = 64 * 1024 * 1024;
const MAX_STATS_BYTES = 8 * 1024 * 1024;
const ACHIEVEMENT_STAT_TYPE = 4;

// Candidate Steam roots for this machine, in probe order (Steam's own dirs first).
function steamRoots({
  homedir = os.homedir(),
  env = process.env,
  xdgDataHome = env.XDG_DATA_HOME || path.join(homedir, ".local", "share"),
} = {}) {
  return [
    path.join(homedir, ".steam", "steam"),
    path.join(homedir, ".steam", "root"),
    path.join(xdgDataHome, "Steam"),
    path.join(homedir, ".local", "share", "Steam"),
    path.join(homedir, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
  ];
}

function readText(file, limit = MAX_CONFIG_BYTES) {
  try {
    const info = fs.statSync(file);
    if (!info.isFile() || info.size > limit) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readKeyValues(file) {
  try {
    const info = fs.statSync(file);
    if (!info.isFile() || info.size > MAX_STATS_BYTES) return null;
    return parseBinaryKeyValues(fs.readFileSync(file));
  } catch {
    return null;
  }
}

// Case-insensitive child lookup, since Steam isn't consistent about casing
function child(map, key) {
  if (!map || typeof map !== "object") return undefined;
  if (key in map) return map[key];
  const wanted = key.toLowerCase();
  const found = Object.keys(map).find(name => name.toLowerCase() === wanted);
  return found === undefined ? undefined : map[found];
}

function localized(value, language) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  for (const key of [language, "english", "token"]) {
    const text = key && child(value, key);
    if (typeof text === "string" && text) return text;
  }
  return "";
}

// The account to read local stats for, as a 32-bit account ID.
// Steam does not always write `mostrecent` into loginusers.vdf (a machine with two saved
// accounts shows neither): fall back to the newest login timestamp, then to the newest
// localconfig.vdf — an account listed in loginusers may never have run on this PC.
function steamAccountId(root) {
  const hasConfig = id => {
    try {
      return fs.statSync(path.join(root, "userdata", id, "config", "localconfig.vdf")).isFile();
    } catch {
      return false;
    }
  };
  const text = readText(path.join(root, "config", "loginusers.vdf"));
  if (text) {
    try {
      const users = Object.entries(parseVdf(text).users || {}).filter(([id]) => /^\d{17}$/.test(id));
      const recent =
        users.find(([, user]) => user?.mostrecent === "1") ||
        [...users].sort((a, b) => Number(b[1]?.timestamp || 0) - Number(a[1]?.timestamp || 0))[0];
      if (recent) {
        const id = String(BigInt(recent[0]) - STEAM_ID64_BASE);
        if (hasConfig(id)) return id;
      }
    } catch {
      // Fall back to the userdata folders
    }
  }
  try {
    const accounts = fs
      .readdirSync(path.join(root, "userdata"))
      .filter(name => /^\d+$/.test(name) && name !== "0");
    if (accounts.length === 1) return accounts[0];
    let newest = null;
    let newestAt = -1;
    for (const id of accounts) {
      try {
        const at = fs.statSync(path.join(root, "userdata", id, "config", "localconfig.vdf")).mtimeMs;
        if (at > newestAt) {
          newestAt = at;
          newest = id;
        }
      } catch {
        // account folder without a config cannot be read anyway
      }
    }
    return newest;
  } catch {
    return null;
  }
}

// appid -> { seconds, lastPlayed } for the account's played games
function readPlaytimes(root, accountId) {
  const playtimes = new Map();
  const text = readText(path.join(root, "userdata", accountId, "config", "localconfig.vdf"));
  if (!text) return playtimes;
  let apps;
  try {
    apps = parseVdf(text.replace(/^\uFEFF/, "")).userlocalconfigstore?.software?.valve?.steam?.apps;
  } catch {
    return playtimes;
  }
  for (const [appid, app] of Object.entries(apps || {})) {
    if (!/^\d+$/.test(appid) || !app || typeof app !== "object") continue;
    const minutes = Number(app.playtime);
    const lastPlayed = Number(app.lastplayed);
    playtimes.set(appid, {
      seconds: Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) * 60 : 0,
      lastPlayed:
        Number.isFinite(lastPlayed) && lastPlayed > 0 ? new Date(lastPlayed * 1000).toISOString() : null,
    });
  }
  return playtimes;
}

// The game's achievements with the account's unlocks (achievement-watcher shape), or null
function readAchievements(root, accountId, appid, language = "english") {
  const stats = path.join(root, "appcache", "stats");
  const schemaFile = readKeyValues(path.join(stats, `UserGameStatsSchema_${appid}.bin`));
  const schema = child(child(schemaFile, String(appid)), "stats");
  if (!schema || typeof schema !== "object") return null;
  const saves = readKeyValues(path.join(stats, `UserGameStats_${accountId}_${appid}.bin`));
  const progress = child(saves, "cache") || {};
  const achievements = [];
  for (const [statId, stat] of Object.entries(schema)) {
    if (!stat || typeof stat !== "object") continue;
    // Steam's schema writes `type` as a string ("ACHIEVEMENTS"); older/other builds carry the
    // numeric type_int 4 — accept both
    const rawType = child(stat, "type_int") ?? child(stat, "type");
    const isAchievementStat = Number(rawType) === ACHIEVEMENT_STAT_TYPE || /^achievements?$/i.test(String(rawType ?? ""));
    const bits = child(stat, "bits");
    if (!isAchievementStat || !bits || typeof bits !== "object") continue;
    const saved = child(progress, statId);
    const data = Number(child(saved, "data")) | 0;
    const times = child(saved, "AchievementTimes") || {};
    for (const [bitKey, bit] of Object.entries(bits)) {
      const name = child(bit, "name");
      if (!bit || typeof bit !== "object" || typeof name !== "string" || !name) continue;
      const index = Number(child(bit, "bit") ?? bitKey);
      if (!Number.isInteger(index) || index < 0 || index > 31) continue;
      const display = child(bit, "display") || {};
      const achieved = ((data >>> index) & 1) === 1;
      const unlocked = Number(child(times, String(index)));
      achievements.push({
        message: localized(child(display, "name"), language) || name,
        achieved,
        unlockTime: achieved && unlocked > 0 ? String(unlocked) : null,
        achID: name,
        icon: child(display, "icon") || null,
        description: localized(child(display, "desc"), language),
      });
    }
  }
  if (!achievements.length) return null;
  return { appid: String(appid), achievements };
}

/** Playtime + unlocks from the first Steam root that has a signed-in account, or null. */
function steamLocalStats(roots) {
  for (const root of roots || []) {
    if (!root) continue;
    const accountId = steamAccountId(root);
    if (!accountId) continue;
    const playtimes = readPlaytimes(root, accountId);
    return {
      root,
      accountId,
      playtime(appid) {
        return playtimes.get(String(appid)) || null;
      },
      achievements(appid) {
        return readAchievements(root, accountId, appid);
      },
    };
  }
  return null;
}

module.exports = { steamLocalStats, steamRoots, steamAccountId, readPlaytimes, readAchievements };
