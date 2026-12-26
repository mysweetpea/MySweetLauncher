/**
 * Game data homes — where a Windows game keeps its saves, settings and local achievement
 * state (its Wine/Proton prefix). Each launcher keeps its own prefix, so the same game
 * added to MySweetLauncher starts blank unless the game entry points at the prefix the
 * other launcher already used. This module finds the prefixes other launchers left on
 * the machine (Ascendara, Lutris, Heroic, Steam, and MySweetLauncher's own) and describes
 * how much user data each one holds.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { winePrefixFor } = require("../core/prefixPaths");

const MAX_CANDIDATES = 4;
const DESCRIBE_MAX_ENTRIES = 2500;
const DESCRIBE_BUDGET_MS = 40;
const DEFAULT_TOTAL_BUDGET_MS = 2500;

const LAUNCHER_NAMES = {
  ascendara: "Ascendara",
  lutris: "Lutris",
  heroic: "Heroic",
  steam: "Steam",
  prefix: "Wine prefix",
};

function normalizeTitle(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function expandUser(value, homedir) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw === "~") return homedir;
  if (raw.startsWith("~/")) return path.join(homedir, raw.slice(2));
  return raw;
}

function normPath(value, homedir) {
  const expanded = expandUser(value, homedir);
  if (!expanded) return "";
  return path.resolve(expanded).replace(/\/+$/, "");
}

function isDir(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function safeDirNames(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
      .map(entry => entry.name);
  } catch {
    return [];
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function safeJson(file) {
  const text = readText(file);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function homeEntry({ source, gameName, root, installDir = "", appid = "", appKey = "", launcher = "" }) {
  const winePrefix = winePrefixFor(root);
  if (!winePrefix) return null;
  return {
    source,
    launcher: launcher || LAUNCHER_NAMES[source] || source,
    gameName: String(gameName || "").trim(),
    appKey: String(appKey || "").trim(),
    installDir: String(installDir || "").trim(),
    appid: String(appid || ""),
    root,
    winePrefix,
  };
}

function listAscendara({ homedir, deadline }) {
  const base = path.join(homedir, ".ascendara", "compatdata");
  const out = [];
  for (const name of safeDirNames(base)) {
    if (deadline && Date.now() > deadline) break;
    const entry = homeEntry({
      source: "ascendara",
      gameName: name.replace(/_+/g, " "),
      appKey: normalizeTitle(name),
      root: path.join(base, name),
    });
    if (entry) out.push(entry);
  }
  return out;
}

function defaultQueryLutris(dbPath) {
  if (!isDir(path.dirname(dbPath))) return [];
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    return [];
  }
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const columns = new Set(db.prepare("PRAGMA table_info(games)").all().map(col => col.name));
    let prefixCol = "'' AS wineprefix";
    if (columns.has("wineprefix")) prefixCol = "wineprefix";
    else if (columns.has("prefix")) prefixCol = "prefix AS wineprefix";
    const col = (name, alias = name) => (columns.has(name) ? `${name} AS ${alias}` : `'' AS ${alias}`);
    return db
      .prepare(
        `SELECT ${col("name")}, ${col("slug")}, ${col("directory")}, ${col("configpath")}, ${prefixCol} FROM games`
      )
      .all()
      .filter(row => row && String(row.name || "").trim());
  } catch {
    return [];
  } finally {
    try {
      if (db) db.close();
    } catch {
      // already closed
    }
  }
}

const LUTRIS_CONFIG_DIRS = [
  [".config", "lutris"],
  [".var", "app", "net.lutris.Lutris", "config", "lutris"],
];
const LUTRIS_DB_PATHS = [
  [".local", "share", "lutris", "pga.db"],
  [".var", "app", "net.lutris.Lutris", "data", "lutris", "pga.db"],
];

/** Lutris keeps <configdir>/games/<configpath>.yml (configpath is e.g. "slug-1791927968"). */
function lutrisGameConfigFiles(configDirs, configPath, slug) {
  const files = [];
  for (const dir of configDirs) {
    const gamesDir = path.join(dir, "games");
    if (configPath) {
      for (const name of [configPath, /\.ya?ml$/i.test(configPath) ? configPath : `${configPath}.yml`]) {
        files.push(path.join(gamesDir, name));
      }
    }
    if (!slug) continue;
    let names = [];
    try {
      names = fs.readdirSync(gamesDir).filter(name => /\.ya?ml$/i.test(name));
    } catch {
      names = [];
    }
    for (const name of names) {
      if (name === `${slug}.yml` || name.startsWith(`${slug}-`) || (configPath && name.startsWith(configPath))) {
        files.push(path.join(gamesDir, name));
      }
    }
  }
  return [...new Set(files)];
}

function lutrisPrefixFromConfigs(files, homedir) {
  for (const file of files) {
    const config = readText(file);
    if (!config) continue;
    // Lutris game yml keeps the prefix as wine.prefix; older configs use wineprefix
    const match = config.match(/^\s*(?:wineprefix|prefix):\s*['"]?([^'"\n]+?)['"]?\s*$/m);
    if (!match) continue;
    const wanted = expandUser(match[1].trim(), homedir);
    if (winePrefixFor(wanted)) return wanted;
  }
  return "";
}

function listLutris({ homedir, queryLutris, deadline }) {
  let rows = [];
  for (const rel of LUTRIS_DB_PATHS) {
    const dbPath = path.join(homedir, ...rel);
    if (!fs.existsSync(dbPath)) continue;
    try {
      rows = queryLutris ? queryLutris(dbPath) : defaultQueryLutris(dbPath);
    } catch {
      rows = [];
    }
    if (Array.isArray(rows) && rows.length) break;
  }
  if (!Array.isArray(rows) || !rows.length) return [];
  const configDirs = LUTRIS_CONFIG_DIRS.map(rel => path.join(homedir, ...rel));
  const out = [];
  for (const row of rows) {
    if (deadline && Date.now() > deadline) break;
    const name = String(row.name || "").trim();
    if (!name) continue;
    const slug = String(row.slug || "").trim();
    const directory = String(row.directory || "").trim();
    let root = "";
    const explicit = String(row.wineprefix || "").trim();
    if (explicit && winePrefixFor(expandUser(explicit, homedir))) root = expandUser(explicit, homedir);
    if (!root) {
      const configPath = expandUser(String(row.configpath || "").trim(), homedir);
      const files = path.isAbsolute(configPath) && configPath
        ? [configPath]
        : lutrisGameConfigFiles(configDirs, configPath, slug);
      root = lutrisPrefixFromConfigs(files, homedir);
    }
    if (!root) {
      // Lutris's default local install keeps the prefix in the game folder or ~/Games/<slug>
      const guesses = [
        directory,
        slug ? path.join(homedir, "Games", slug) : "",
        path.join(homedir, "Games", name),
        slug ? path.join(homedir, "Games", "lutris", slug) : "",
        slug ? path.join(homedir, ".local", "share", "lutris", "runners", "winesteam", slug) : "",
      ].filter(Boolean);
      root = guesses.find(guess => winePrefixFor(guess)) || "";
    }
    const entry = homeEntry({
      source: "lutris",
      gameName: name,
      appKey: normalizeTitle(name),
      root,
      installDir: directory,
    });
    if (entry) out.push(entry);
  }
  return out;
}

/** Heroic names per-game prefixes after the title with these characters removed (removeSpecialcharacters). */
function heroicPrefixName(title, appKey) {
  const name = String(title || appKey || "").trim();
  return name.replace(/[:|/*?<>\\&{}%$@`!™+'"®]/g, "").trim();
}

function listHeroic({ homedir, deadline }) {
  const out = [];
  const added = new Set();
  const pushEntry = opts => {
    const entry = homeEntry(opts);
    if (!entry) return;
    const key = realKey(entry.winePrefix);
    if (added.has(key)) return;
    added.add(key);
    out.push(entry);
  };
  const configDirs = [
    path.join(homedir, ".config", "heroic"),
    path.join(homedir, ".var", "app", "com.heroicgameslauncher.hgl", "config", "heroic"),
  ];
  for (const cfgDir of configDirs) {
    if (deadline && Date.now() > deadline) break;
    if (!isDir(cfgDir)) continue;
    const cfg = safeJson(path.join(cfgDir, "config.json")) || {};
    const defaults = cfg.defaultSettings && typeof cfg.defaultSettings === "object" ? cfg.defaultSettings : cfg;
    const baseDirs = [];
    const addBase = dir => {
      const resolved = expandUser(dir, homedir);
      if (resolved && isDir(resolved) && !baseDirs.includes(resolved)) baseDirs.push(resolved);
    };
    for (const raw of [defaults.defaultWinePrefixDir, defaults.defaultWinePrefix]) addBase(raw);
    const heroicPrefixes = path.join(homedir, "Games", "Heroic", "Prefixes");
    addBase(heroicPrefixes);
    addBase(path.join(heroicPrefixes, "default"));
    addBase(path.join(heroicPrefixes, "shared"));
    // per-game overrides heroically kept in config.json (older builds) — modern builds use GamesConfig/*.json
    const configGamePrefixes = new Map();
    for (const [appKey, info] of Object.entries(cfg.games || {})) {
      if (!info || typeof info !== "object") continue;
      const raw = info.winePrefix || info.wine_prefix || "";
      const dir = expandUser(raw, homedir);
      if (dir && isDir(dir)) configGamePrefixes.set(appKey, dir);
    }
    const installs = [];
    const epic = safeJson(path.join(cfgDir, "legendaryConfig", "legendary", "installed.json"));
    let epicEntries = [];
    if (Array.isArray(epic)) {
      epicEntries = epic.map(info => [String((info && (info.app_name || info.appName)) || ""), info]);
    } else if (epic && typeof epic === "object") {
      epicEntries = Object.entries(epic);
    }
    for (const [appKey, info] of epicEntries) {
      if (!appKey || !info || typeof info !== "object" || info.is_dlc === true) continue;
      installs.push({ appKey, title: info.title || appKey, installPath: info.install_path || "" });
    }
    const gog = safeJson(path.join(cfgDir, "gog_store", "installed.json"));
    // older Heroic wrote a bare array, newer wraps it in { installed: [...] }
    const gogRows = Array.isArray(gog) ? gog : Array.isArray(gog && gog.installed) ? gog.installed : [];
    for (const info of gogRows) {
      if (!info || typeof info !== "object") continue;
      const appKey = String(info.appName || info.app_name || "");
      if (!appKey) continue;
      installs.push({ appKey, title: info.title || appKey, installPath: info.install_path || info.installPath || "" });
    }
    const perGame = new Map();
    let configFiles = [];
    try {
      configFiles = fs.readdirSync(path.join(cfgDir, "GamesConfig")).filter(name => /\.json$/i.test(name));
    } catch {
      configFiles = [];
    }
    for (const file of configFiles) {
      if (deadline && Date.now() > deadline) break;
      const appKey = file.replace(/\.json$/i, "");
      const json = safeJson(path.join(cfgDir, "GamesConfig", file));
      if (!json || typeof json !== "object") continue;
      // Heroic nests the settings under the app name: { "<appName>": { winePrefix, … } }
      const nested = json[appKey] && typeof json[appKey] === "object" ? json[appKey] : null;
      const raw = json.winePrefix || json.wine_prefix || (nested && (nested.winePrefix || nested.wine_prefix)) || "";
      if (typeof raw === "string" && raw.trim()) perGame.set(appKey, expandUser(raw, homedir));
    }
    for (const game of installs) {
      if (deadline && Date.now() > deadline) break;
      const candidates = [];
      if (configGamePrefixes.get(game.appKey)) candidates.push(configGamePrefixes.get(game.appKey));
      if (perGame.get(game.appKey)) candidates.push(perGame.get(game.appKey));
      // Heroic's default per-game prefix is named after the title (special chars stripped), not the app key
      const names = [...new Set([heroicPrefixName(game.title, game.appKey), game.appKey].filter(Boolean))];
      for (const dir of baseDirs) {
        for (const name of names) candidates.push(path.join(dir, name));
      }
      const root = candidates.find(candidate => winePrefixFor(candidate));
      if (!root) continue;
      pushEntry({
        source: "heroic",
        gameName: game.title,
        appKey: normalizeTitle(game.title) || normalizeTitle(game.appKey),
        root,
        installDir: game.installPath,
      });
    }
    // every other prefix under the Heroic folders (old installs, renames, shared prefixes)
    const sweep = (dir, depth) => {
      for (const name of safeDirNames(dir)) {
        if (deadline && Date.now() > deadline) break;
        const root = path.join(dir, name);
        if (winePrefixFor(root)) {
          pushEntry({ source: "heroic", gameName: name, appKey: normalizeTitle(name), root });
        } else if (depth > 1 && (name === "default" || name === "shared")) {
          sweep(root, depth - 1);
        }
      }
    };
    for (const dir of baseDirs) {
      if (deadline && Date.now() > deadline) break;
      sweep(dir, 2);
    }
  }
  return out;
}

/** Prefixes left by any other Wine launcher (Bottles, PortProton, orphaned ~/Games folders). */
const GENERIC_PREFIX_ROOTS = [
  [".local/share/bottles/bottles", "Bottles"],
  [".var/app/com.usebottles.bottles/data/bottles/bottles", "Bottles"],
  [".local/share/PortWine/PortProton/data/prefixes", "PortProton"],
  ["Games", "Wine prefix"],
];

function listGenericPrefixes({ homedir, deadline }) {
  const out = [];
  for (const [rel, launcher] of GENERIC_PREFIX_ROOTS) {
    const dir = path.join(homedir, ...rel.split("/"));
    if (!isDir(dir)) continue;
    for (const name of safeDirNames(dir)) {
      if (deadline && Date.now() > deadline) break;
      const root = path.join(dir, name);
      const entry = homeEntry({
        source: "prefix",
        launcher,
        gameName: name,
        appKey: normalizeTitle(name),
        root,
      });
      if (entry) out.push(entry);
    }
  }
  return out;
}

const STEAM_ROOTS = [
  ".local/share/Steam",
  ".steam/steam",
  ".steam/debian-installation",
  ".var/app/com.valvesoftware.Steam/.local/share/Steam",
];

function realKey(target) {
  const raw = String(target || "");
  if (!raw) return "";
  try {
    return fs.realpathSync(raw);
  } catch {
    return path.resolve(raw);
  }
}

/** Every steamapps folder: the root install's plus the extra libraries in libraryfolders.vdf. */
function steamAppsDirs({ homedir }) {
  const dirs = [];
  for (const rel of STEAM_ROOTS) {
    const steamapps = path.join(homedir, rel, "steamapps");
    if (!isDir(steamapps)) continue;
    dirs.push(steamapps);
    const vdf = readText(path.join(steamapps, "libraryfolders.vdf"));
    for (const match of vdf.matchAll(/"path"\s+"([^"]+)"/g)) {
      const lib = match[1].replace(/\\\\/g, "/");
      const extra = path.join(lib, "steamapps");
      if (isDir(extra) && !dirs.includes(extra)) dirs.push(extra);
    }
  }
  return dirs;
}

function listSteam({ homedir, appid, steamDirs }) {
  const id = String(appid || "").trim();
  if (!/^\d{1,12}$/.test(id)) return [];
  const out = [];
  const seen = new Set();
  for (const steamapps of steamDirs || steamAppsDirs({ homedir })) {
    const root = path.join(steamapps, "compatdata", id);
    const entry = homeEntry({ source: "steam", gameName: "", appKey: "", root, appid: id });
    if (!entry) continue;
    // ~/.steam/steam and ~/.steam/debian-installation are usually symlinks to the same Steam
    const key = realKey(entry.winePrefix);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/** App id from an explicit value or any Steam link text (`steam://rungameid/123`, store URL). */
function appidOf(query) {
  const explicit = String((query && query.appid) || "").trim();
  if (/^\d{1,12}$/.test(explicit)) return explicit;
  const links = String((query && query.links) || "");
  const match = links.match(/rungameid\/(\d{1,12})|steam(?:powered|community)\.com\/app\/(\d{1,12})/i);
  return match ? match[1] || match[2] : "";
}

/** Case-insensitive child directory lookup (Wine's folder casing follows what the game asked for). */
function childDir(parent, wanted) {
  const key = wanted.toLowerCase();
  for (const name of safeDirNames(parent)) {
    if (name.toLowerCase() === key) return path.join(parent, name);
  }
  return "";
}

function walkUserData(roots, deadline, acc) {
  const queue = roots.filter(Boolean);
  while (queue.length) {
    if (acc.visited >= DESCRIBE_MAX_ENTRIES || Date.now() > deadline) {
      acc.truncated = true;
      break;
    }
    const dir = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      // a huge directory must not outrun the per-home / per-call deadline
      if (acc.visited >= DESCRIBE_MAX_ENTRIES || Date.now() > deadline) {
        acc.truncated = true;
        break;
      }
      acc.visited += 1;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const stat = fs.statSync(full);
        acc.bytes += stat.size;
        acc.files += 1;
        if (stat.mtimeMs > acc.lastModified) acc.lastModified = stat.mtimeMs;
      } catch {
        // file vanished while walking — ignore
      }
    }
  }
}

/** Sizes up the user data inside a prefix (Saved Games, Documents first, then AppData). */
function describeHome(home, deadline) {
  const driveC = path.join(home.winePrefix, "drive_c");
  const primary = [];
  const secondary = [];
  const usersDir = childDir(driveC, "users");
  for (const userName of safeDirNames(usersDir)) {
    const userDir = path.join(usersDir, userName);
    if (userName.toLowerCase() === "public") {
      // shared Documents (Steam RUNE/CODEX states); its own AppData is not game data
      primary.push(childDir(userDir, "Documents"));
      continue;
    }
    primary.push(childDir(userDir, "Saved Games"));
    primary.push(childDir(userDir, "Documents"));
    const appData = childDir(userDir, "AppData");
    if (appData) {
      secondary.push(childDir(appData, "Roaming"));
      secondary.push(childDir(appData, "Local"));
      secondary.push(childDir(appData, "LocalLow"));
    }
  }
  const acc = { bytes: 0, files: 0, lastModified: 0, visited: 0, truncated: false };
  // saves first, so an AppData full of caches cannot exhaust the budget before they are seen
  walkUserData(primary, deadline, acc);
  walkUserData(secondary, deadline, acc);
  // the local Goldberg dirs live outside any prefix — not part of a prefix's size
  return {
    bytes: acc.bytes,
    files: acc.files,
    lastModified: acc.lastModified,
    hasData: acc.files > 0,
    truncated: acc.truncated,
  };
}

function collectSharedSources({ homedir, queryLutris, deadline }) {
  return [
    ...listAscendara({ homedir, deadline }),
    ...listLutris({ homedir, queryLutris, deadline }),
    ...listHeroic({ homedir, deadline }),
    ...listGenericPrefixes({ homedir, deadline }),
  ];
}

function shortHash(value) {
  const str = String(value || "");
  let hash = 5381;
  for (let i = 0; i < str.length; i += 1) hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

/**
 * Find existing game data homes for one or more games.
 * queries: [{ name, installDir, appid, links }] → returns one array of candidates per query.
 */
function detectDataHomes(queries = [], options = {}) {
  const homedir = options.homedir || os.homedir();
  const list = Array.isArray(queries) ? queries : [];
  if (!list.length) return [];
  const budgetMs = Number(options.budgetMs) > 0 ? Number(options.budgetMs) : DEFAULT_TOTAL_BUDGET_MS;
  const deadline = Date.now() + budgetMs;
  const shared = collectSharedSources({ homedir, queryLutris: options.queryLutris, deadline });
  const steamDirs = Date.now() > deadline ? [] : steamAppsDirs({ homedir });
  const describeCache = new Map();

  const describe = home => {
    if (describeCache.has(home.winePrefix)) return describeCache.get(home.winePrefix);
    // one deadline covers the whole call; a per-home slice keeps a single big prefix bounded too
    const stat =
      Date.now() > deadline
        ? { bytes: 0, files: 0, lastModified: 0, hasData: false, checked: false }
        : { ...describeHome(home, Math.min(deadline, Date.now() + DESCRIBE_BUDGET_MS)) };
    describeCache.set(home.winePrefix, stat);
    return stat;
  };

  return list.map(raw => {
    const query = raw && typeof raw === "object" ? raw : {};
    const nameKey = normalizeTitle(query.name);
    const dirKey = normPath(query.installDir, homedir);
    const appid = appidOf(query);
    // another launcher's prefix only — the game's own MySweetLauncher prefix is never a source to copy from
    const homes = [...shared, ...listSteam({ homedir, appid, steamDirs })];

    const matched = [];
    for (const home of homes) {
      let score = 0;
      let match = "";
      if (home.appid && appid && home.appid === appid) {
        score = 12; // an app id match wins over the lower tiers
        match = "appid";
      } else if (home.installDir && dirKey && normPath(home.installDir, homedir) === dirKey) {
        score = 11;
        match = "install-dir";
      } else {
        const homeKey = home.appKey || normalizeTitle(home.gameName);
        if (nameKey && homeKey && homeKey === nameKey && score < 8) {
          score = 8;
          match = "name";
        }
      }
      if (score > 0) matched.push({ home, score, match });
    }

    matched.sort((a, b) => b.score - a.score);
    const seen = new Set();
    const picked = [];
    for (const entry of matched) {
      const key = realKey(entry.home.winePrefix);
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push(entry);
      if (picked.length >= MAX_CANDIDATES) break;
    }

    const out = picked.map(({ home, score, match }) => {
      const stat = describe(home);
      return {
        id: `${home.source}:${path.basename(home.root)}:${shortHash(realKey(home.winePrefix))}`,
        source: home.source,
        launcher: home.launcher,
        gameName: home.gameName,
        installDir: home.installDir,
        appid: home.appid,
        path: home.root,
        winePrefix: home.winePrefix,
        match,
        score,
        bytes: stat.bytes,
        files: stat.files,
        lastModified: stat.lastModified,
        hasData: stat.hasData,
        // a walk cut short before finding anything is "not checked", not "no saves"
        checked: stat.checked !== false && !(stat.truncated && !stat.hasData),
      };
    });
    out.sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.hasData) - Number(a.hasData) ||
        b.lastModified - a.lastModified ||
        a.launcher.localeCompare(b.launcher)
    );
    return out;
  });
}

module.exports = {
  normalizeTitle,
  expandUser,
  winePrefixFor,
  listAscendara,
  listLutris,
  listHeroic,
  listSteam,
  describeHome,
  detectDataHomes,
};
