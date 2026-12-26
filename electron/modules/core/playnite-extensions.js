/**
 * Playnite extensions data importer (Phase 9 add-on, pure — no Electron imports).
 *
 * Reads the read-only Playnite backup's `ExtensionsData/` and imports what the
 * installed extensions left behind into the launcher:
 *  - Playnite Achievements (Justin Delano): achievement definitions + unlocked
 *    state + unlock timestamps for the matched library games (+ unlocked icons)
 *  - HowLongToBeat: the user's HLTB tracking list
 *  - SystemChecker: this PC's hardware profile, benchmark rows and per-game
 *    system requirements
 *  - Steam Emu Utility: the Goldberg runtime payload (ColdClientLoader + DLLs)
 *
 * Everything is idempotent: re-running only fills what is missing.
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const PA_DATA_GUIDS = ["e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7b", "e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7c"];
const HLTB_DIR = "e08cd51f-9c9a-4ee3-a094-fde03b55492f";
const SYSTEM_CHECKER_DIR = "e248b230-6edf-41ea-a3c3-7861fa267263";
const STEAM_EMU_DIR = "a237961d-d688-4be9-9576-fb635547f854";
const GAME_SCROBBLER_DIR = "32975fed-6915-4dd3-a230-030cdc5265ae";

function nowIso() {
  return new Date().toISOString();
}

function safeName(value) {
  return String(value || "")
    .replace(/[^A-Za-z0-9_.-]+/g, "_")
    .slice(0, 120) || "ach";
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function dirSize(dir) {
  let files = 0;
  let bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of listDir(current)) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        files += 1;
        try {
          bytes += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  }
  return { files, bytes };
}

function extensionsDataDir(backupDir) {
  return path.join(String(backupDir || ""), "ExtensionsData");
}

/** Find the Playnite Achievements cache dir that actually has rows (the other copy is a tiny shell). */
function findAchievementsDir(extDataDir) {
  const found = [];
  for (const guid of PA_DATA_GUIDS) {
    const dir = path.join(extDataDir, guid);
    if (fs.existsSync(path.join(dir, "achievement_cache.db"))) found.push(dir);
  }
  for (const entry of listDir(extDataDir)) {
    if (entry.isDirectory() && !PA_DATA_GUIDS.includes(entry.name)) {
      const dir = path.join(extDataDir, entry.name);
      if (fs.existsSync(path.join(dir, "achievement_cache.db"))) found.push(dir);
    }
  }
  let best = null;
  let bestRows = 0;
  for (const dir of found) {
    try {
      const db = new DatabaseSync(path.join(dir, "achievement_cache.db"), { readOnly: true });
      const rows = Number(db.prepare("SELECT COUNT(*) AS n FROM AchievementDefinitions").get().n) || 0;
      db.close();
      if (rows > bestRows) {
        bestRows = rows;
        best = { dir, rows };
      }
    } catch {
      // unreadable cache — ignore
    }
  }
  return best ? best.dir : null;
}

function readPaCache(paDir) {
  const db = new DatabaseSync(path.join(paDir, "achievement_cache.db"), { readOnly: true });
  try {
    // older PlayniteAchievements caches predate the ProviderGameId column — read it as NULL there
    const cols = new Set(db.prepare("PRAGMA table_info(Games)").all().map(col => col.name));
    const providerGameId = cols.has("ProviderGameId") ? "ProviderGameId" : "NULL AS ProviderGameId";
    const games = db.prepare(`SELECT Id, ProviderKey, ${providerGameId}, PlayniteGameId, GameName FROM Games`).all();
    const definitions = db
      .prepare(
        "SELECT GameId, ApiName, DisplayName, Description, Hidden, UnlockedIconPath, LockedIconPath, GlobalPercentUnlocked, Points, Category, CategoryType, TrophyType, IsCapstone, Rarity, ProgressMax FROM AchievementDefinitions ORDER BY Id"
      )
      .all();
    const progress = db
      .prepare(
        `SELECT ugp.GameId AS GameId, d.ApiName AS ApiName, ua.Unlocked AS Unlocked, ua.UnlockTimeUtc AS UnlockTimeUtc,
                ua.ProgressNum AS ProgressNum, ua.ProgressDenom AS ProgressDenom, d.ProgressMax AS ProgressMax
         FROM UserAchievements ua
         JOIN UserGameProgress ugp ON ugp.Id = ua.UserGameProgressId
         JOIN AchievementDefinitions d ON d.Id = ua.AchievementDefinitionId
         JOIN Users u ON u.Id = ugp.UserId
         WHERE u.IsCurrentUser = 1`
      )
      .all();
    const unlocked = progress.filter(row => Number(row.Unlocked) === 1);
    return { games, definitions, unlocked, progress };
  } finally {
    db.close();
  }
}

// ------------------------------------------------------------- matching (Playnite -> our library)

function normalizeTitle(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Launcher-side lookup tables: exact Playnite id, Steam appid, unique normalized name. */
function buildLauncherMatcher(db) {
  const games = db.prepare("SELECT id, name FROM games").all();
  const byId = new Map(games.map(game => [game.id, game]));
  const byName = new Map();
  for (const game of games) {
    const key = normalizeTitle(game.name);
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, new Set());
    byName.get(key).add(game.id);
  }
  const byAppid = new Map();
  const addAppid = (appid, gameId) => {
    const clean = String(appid || "").trim();
    if (!/^\d+$/.test(clean) || !byId.has(gameId)) return;
    if (!byAppid.has(clean)) byAppid.set(clean, gameId);
  };
  for (const row of db.prepare("SELECT game_id, external_id FROM external_entries WHERE source = 'steam'").all()) {
    addAppid(row.external_id, row.game_id);
  }
  for (const row of db.prepare("SELECT game_id, url FROM game_links").all()) {
    const match = /(?:steamcommunity\.com|store\.steampowered\.com)\/app\/(\d+)/.exec(String(row.url || ""));
    if (match) addAppid(match[1], row.game_id);
  }
  for (const row of db.prepare("SELECT key, value FROM kv WHERE key LIKE 'achievement_appid:%'").all()) {
    addAppid(row.value, String(row.key).slice("achievement_appid:".length));
  }
  for (const row of db.prepare("SELECT game_id, source_id FROM achievement_game_meta WHERE provider = 'steam' AND source_id != ''").all()) {
    addAppid(row.source_id, row.game_id);
  }
  return { byId, byName, byAppid };
}

/** Which of our library games a Playnite Achievements `Games` row belongs to (or null). */
function matchPaGame(matcher, paGame) {
  if (!paGame) return null;
  if (paGame.PlayniteGameId && matcher.byId.has(paGame.PlayniteGameId)) {
    return { gameId: paGame.PlayniteGameId, method: "id" };
  }
  const provider = String(paGame.ProviderKey || "");
  const sourceId = paGame.ProviderGameId === null || paGame.ProviderGameId === undefined ? "" : String(paGame.ProviderGameId);
  if ((provider === "Steam" || provider === "Manual") && /^\d+$/.test(sourceId) && matcher.byAppid.has(sourceId)) {
    return { gameId: matcher.byAppid.get(sourceId), method: "appid" };
  }
  const key = normalizeTitle(paGame.GameName);
  if (key && matcher.byName.has(key) && matcher.byName.get(key).size === 1) {
    return { gameId: [...matcher.byName.get(key)][0], method: "name" };
  }
  return null;
}

function readPaCustomData(paDir) {
  const file = path.join(paDir, "game_custom_data.db");
  if (!fs.existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare("SELECT PlayniteGameId, PayloadJson FROM GameCustomData")
      .all()
      .map(row => {
        let payload = null;
        try {
          payload = JSON.parse(String(row.PayloadJson || "").replace(/^\uFEFF/, ""));
        } catch {
          payload = null;
        }
        return { playniteGameId: row.PlayniteGameId, payload };
      })
      .filter(row => row.payload && typeof row.payload === "object");
  } finally {
    db.close();
  }
}

/** Game Scrobbler library hashes: playniteGameId -> "playtimeSeconds|playCount|lastPlayedIso|hash" (Playnite's own Playtime field, in seconds). */
function readScrobblerEntries(extDataDir) {
  const data = readJson(path.join(extDataDir, GAME_SCROBBLER_DIR, "gs_library_hashes.json"));
  const entries = data && data.Entries;
  return entries && typeof entries === "object" ? entries : null;
}

function parseScrobblerValue(raw) {
  const parts = String(raw || "").split("|");
  const seconds = Math.max(0, parseInt(parts[0], 10) || 0);
  const count = Math.max(0, parseInt(parts[1], 10) || 0);
  const lastPlayedMs = parts[2] ? Date.parse(parts[2]) : NaN;
  return { seconds, count, lastPlayed: Number.isFinite(lastPlayedMs) ? new Date(lastPlayedMs).toISOString() : "" };
}

// ------------------------------------------------------------------- scan

function scanSystemChecker(extDataDir, db) {
  const dir = path.join(extDataDir, SYSTEM_CHECKER_DIR);
  const result = { available: false, machine: null, cpus: 0, gpus: 0, requirementFiles: 0, requirementsNonEmpty: 0, matchedLibraryGames: 0 };
  if (!fs.existsSync(dir)) return result;
  result.available = true;
  const configurations = readJson(path.join(dir, "Configurations.json"), []);
  const machine = Array.isArray(configurations) && configurations.length ? configurations[0] : null;
  const cpus = readJson(path.join(dir, "CpuDataList.json"), []);
  const gpus = readJson(path.join(dir, "VideoCardDataList.json"), []);
  result.cpus = Array.isArray(cpus) ? cpus.length : 0;
  result.gpus = Array.isArray(gpus) ? gpus.length : 0;
  if (machine) {
    result.machine = { name: machine.Name, cpu: machine.Cpu, gpu: machine.GpuName, ram: machine.RamUsage, os: machine.Os };
    const cpuRow = (Array.isArray(cpus) ? cpus : []).find(row => row.Name && machine.Cpu && (machine.Cpu.includes(row.Name) || row.Name.includes(machine.Cpu)));
    const gpuRow = (Array.isArray(gpus) ? gpus : []).find(row => row.Name && machine.GpuName && (machine.GpuName.includes(row.Name) || row.Name.includes(machine.GpuName)));
    result.bench = { cpu: cpuRow || null, gpu: gpuRow || null };
  }
  const ids = new Set(db.prepare("SELECT id FROM games").all().map(row => row.id));
  for (const entry of listDir(path.join(dir, "SystemChecker"))) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    result.requirementFiles += 1;
    const data = readJson(path.join(dir, "SystemChecker", entry.name));
    const items = (data && data.Items) || [];
    if (items.some(item => (item.Cpu && item.Cpu.length) || (item.Gpu && item.Gpu.length) || (item.Ram && item.Ram > 0))) {
      result.requirementsNonEmpty += 1;
      if (data.Id && ids.has(data.Id)) result.matchedLibraryGames += 1;
    }
  }
  return result;
}

function scanExtensions(db, backupDir) {
  const root = String(backupDir || "");
  const extDataDir = extensionsDataDir(root);
  if (!root || !fs.existsSync(extDataDir)) {
    throw new Error("No ExtensionsData folder in that backup — pick the Playnite appdata folder (the one that has library/games.db and ExtensionsData/)");
  }
  const report = { backupDir: root, extDataDir };
  const matcher = buildLauncherMatcher(db);
  let paGames = null;

  // Playnite Achievements
  const paDir = findAchievementsDir(extDataDir);
  if (paDir) {
    try {
      const pa = readPaCache(paDir);
      paGames = pa.games;
      const gameForPa = new Map();
      const methods = {};
      const matchedIds = new Set();
      for (const game of pa.games) {
        const hit = matchPaGame(matcher, game);
        if (!hit) continue;
        gameForPa.set(game.Id, hit.gameId);
        matchedIds.add(hit.gameId);
        methods[hit.method] = (methods[hit.method] || 0) + 1;
      }
      const paProvider = p => (p === "Manual" ? "steam" : String(p || "").toLowerCase());
      report.achievements = {
        available: true,
        games: pa.games.length,
        matchedGames: matchedIds.size,
        matchedBy: methods,
        definitions: pa.definitions.filter(def => gameForPa.has(def.GameId)).length,
        unlocked: pa.unlocked.filter(row => gameForPa.has(row.GameId)).length,
        unlockedGames: new Set(pa.unlocked.filter(row => gameForPa.has(row.GameId)).map(row => gameForPa.get(row.GameId))).size,
        progress: pa.progress.filter(row => gameForPa.has(row.GameId) && Number(row.ProgressDenom) > 1).length,
        manualLinks: readPaCustomData(paDir).filter(row => row.payload.ManualLink).length,
        providers: [...new Set(pa.games.filter(g => gameForPa.has(g.Id)).map(g => paProvider(g.ProviderKey)).filter(Boolean))].sort(),
      };
    } catch (error) {
      report.achievements = { available: false, error: error.message };
    }
  } else {
    report.achievements = { available: false };
  }

  // Game Scrobbler (historical playtime / play count / last played)
  const scrobbler = readScrobblerEntries(extDataDir);
  if (scrobbler) {
    const paByPlaynite = new Map((paGames || []).filter(g => g.PlayniteGameId).map(g => [g.PlayniteGameId, g]));
    let matched = 0;
    let withPlaytime = 0;
    let totalSeconds = 0;
    for (const [pid, raw] of Object.entries(scrobbler)) {
      const value = parseScrobblerValue(raw);
      let target = null;
      const paGame = paByPlaynite.get(pid);
      if (paGame) target = matchPaGame(matcher, paGame);
      if (!target && matcher.byId.has(pid)) target = { gameId: pid };
      if (!target) continue;
      matched += 1;
      if (value.seconds > 0) {
        withPlaytime += 1;
        totalSeconds += value.seconds;
      }
    }
    report.scrobbler = { available: true, entries: Object.keys(scrobbler).length, matched, withPlaytime, totalSeconds };
  } else {
    report.scrobbler = { available: false };
  }

  // HLTB
  const hltbFile = path.join(extDataDir, HLTB_DIR, "HltbUserStats.json");
  const hltb = fs.existsSync(hltbFile) ? readJson(hltbFile) : null;
  report.hltb = { available: Boolean(hltb), titles: hltb && Array.isArray(hltb.TitlesList) ? hltb.TitlesList.length : 0 };

  // SystemChecker
  report.systemChecker = scanSystemChecker(extDataDir, db);

  // Steam Emu Utility (Goldberg payload)
  const goldbergDir = path.join(extDataDir, STEAM_EMU_DIR, "Goldberg");
  if (fs.existsSync(goldbergDir)) {
    const size = dirSize(goldbergDir);
    report.goldberg = { available: true, files: size.files, bytes: size.bytes };
  } else {
    report.goldberg = { available: false };
  }

  // Data present in the backup but with nothing portable to import
  report.notes = [];
  const friendsFile = path.join(extDataDir, "3dbe2ee4-d6c9-4c09-b377-7a086369603e", "FriendsData.json");
  if (fs.existsSync(friendsFile)) {
    const friends = readJson(friendsFile);
    report.notes.push(`PlayerActivities: ${((friends && friends.PlayerFriends) || []).length} friends recorded (empty feed — nothing to import)`);
  }
  return report;
}

// ----------------------------------------------------------------- import

function normalizeRequirementItem(item) {
  return {
    minimum: Boolean(item.IsMinimum),
    os: Array.isArray(item.Os) ? item.Os : [],
    cpu: Array.isArray(item.Cpu) ? item.Cpu : [],
    gpu: Array.isArray(item.Gpu) ? item.Gpu : [],
    ram: item.RamUsage && item.RamUsage !== "0.0 bytes" ? item.RamUsage : "",
    storage: item.StorageUsage && item.StorageUsage !== "0.0 bytes" ? item.StorageUsage : "",
  };
}

function parseUtc(value) {
  if (!value) return 0;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

function kvSet(db, key, value) {
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
}

function importAchievements(db, paDir, matcher, dataDir) {
  const pa = readPaCache(paDir);
  const achMod = require("./achievements");

  // one Playnite game per launcher game: prefer exact-id > appid > name matches, then the one with the most definitions
  const defCount = new Map();
  for (const def of pa.definitions) defCount.set(def.GameId, (defCount.get(def.GameId) || 0) + 1);
  const methodRank = { id: 3, appid: 2, name: 1 };
  const best = new Map(); // gameId -> { paGame, method, score }
  for (const game of pa.games) {
    const hit = matchPaGame(matcher, game);
    if (!hit) continue;
    const score = methodRank[hit.method] * 100000 + (defCount.get(game.Id) || 0);
    const current = best.get(hit.gameId);
    if (!current || score > current.score) best.set(hit.gameId, { paGame: game, method: hit.method, score });
  }
  const gameForPaId = new Map([...best].map(([gameId, entry]) => [entry.paGame.Id, gameId]));

  const defsByGame = new Map();
  for (const def of pa.definitions) {
    const gameId = gameForPaId.get(def.GameId);
    if (!gameId) continue;
    if (!defsByGame.has(gameId)) defsByGame.set(gameId, []);
    defsByGame.get(gameId).push(def);
  }
  const unlockedByGame = new Map();
  const progressByGame = new Map();
  for (const row of pa.progress) {
    const gameId = gameForPaId.get(row.GameId);
    if (!gameId) continue;
    if (Number(row.Unlocked) === 1) {
      if (!unlockedByGame.has(gameId)) unlockedByGame.set(gameId, []);
      unlockedByGame.get(gameId).push(row);
    }
    if (Number(row.ProgressDenom) > 0 || Number(row.ProgressNum) > 0) {
      if (!progressByGame.has(gameId)) progressByGame.set(gameId, []);
      progressByGame.get(gameId).push(row);
    }
  }

  const iconsRoot = path.join(dataDir, "achievement-icons");
  const insertDef = db.prepare(
    `INSERT INTO achievements (game_id, api_name, name, description, hidden, icon_locked, icon_unlocked, rarity, points, sort_order, category, category_type, trophy_type, is_capstone, rarity_label, progress_max, origin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'playnite', ?, ?)
     ON CONFLICT(game_id, api_name) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE achievements.name END,
       description = CASE WHEN excluded.description != '' THEN excluded.description ELSE achievements.description END,
       hidden = CASE WHEN excluded.hidden = 1 THEN 1 ELSE achievements.hidden END,
       icon_locked = CASE WHEN excluded.icon_locked != '' THEN excluded.icon_locked ELSE achievements.icon_locked END,
       icon_unlocked = CASE WHEN excluded.icon_unlocked != '' THEN excluded.icon_unlocked ELSE achievements.icon_unlocked END,
       rarity = COALESCE(excluded.rarity, achievements.rarity),
       points = COALESCE(excluded.points, achievements.points),
       sort_order = CASE WHEN excluded.sort_order > 0 THEN excluded.sort_order ELSE achievements.sort_order END,
       category = CASE WHEN excluded.category != '' THEN excluded.category ELSE achievements.category END,
       category_type = CASE WHEN excluded.category_type != '' THEN excluded.category_type ELSE achievements.category_type END,
       trophy_type = CASE WHEN excluded.trophy_type != '' THEN excluded.trophy_type ELSE achievements.trophy_type END,
       is_capstone = CASE WHEN excluded.is_capstone = 1 THEN 1 ELSE achievements.is_capstone END,
       rarity_label = CASE WHEN excluded.rarity_label != '' THEN excluded.rarity_label ELSE achievements.rarity_label END,
       progress_max = CASE WHEN excluded.progress_max > 0 THEN excluded.progress_max ELSE achievements.progress_max END,
       origin = CASE WHEN achievements.origin = '' THEN 'playnite' ELSE achievements.origin END,
       updated_at = excluded.updated_at`
  );
  const updateProgress = db.prepare(
    "UPDATE achievements SET progress_num = ?, progress_denom = ?, progress_max = CASE WHEN ? > 0 THEN ? ELSE progress_max END, updated_at = ? WHERE game_id = ? AND api_name = ?"
  );

  // Playnite stores icon paths relative to the plugin data dir with Windows separators
  const resolveIcon = rel => {
    if (!rel) return null;
    const normalized = String(rel).replace(/\\/g, "/");
    if (!normalized.startsWith("icon_cache/")) return null;
    const file = path.join(paDir, ...normalized.split("/"));
    return fs.existsSync(file) ? file : null;
  };

  let definitions = 0;
  let iconsCopied = 0;
  let unlocks = 0;
  let progressRows = 0;
  let metaLinked = 0;
  const now = nowIso();

  for (const [gameId, entry] of best) {
    const paGame = entry.paGame;
    const meta = achMod.getAchievementMeta(db, gameId);
    if (!meta.provider && !meta.sourceId) {
      const provider = paGame.ProviderKey === "Manual" ? "steam" : String(paGame.ProviderKey || "").toLowerCase();
      const sourceId = paGame.ProviderGameId === null || paGame.ProviderGameId === undefined ? "" : String(paGame.ProviderGameId);
      if (provider) {
        achMod.setAchievementMeta(db, gameId, { provider, sourceId });
        metaLinked += 1;
      }
    }

    const defs = defsByGame.get(gameId) || [];
    const unlockedRows = unlockedByGame.get(gameId) || [];
    if (!defs.length && !unlockedRows.length) continue;

    let iconDirWritten = false;
    const copyIcon = (rel, fileName) => {
      const src = resolveIcon(rel);
      if (!src) return "";
      try {
        if (!iconDirWritten) {
          fs.mkdirSync(path.join(iconsRoot, gameId), { recursive: true });
          iconDirWritten = true;
        }
        fs.copyFileSync(src, path.join(iconsRoot, gameId, fileName));
        iconsCopied += 1;
        return `msp-artwork://ach/${gameId}/${fileName}`;
      } catch {
        return "";
      }
    };

    defs.forEach((def, index) => {
      const apiName = String(def.ApiName || "").trim();
      if (!apiName) return;
      const base = safeName(apiName);
      const iconUnlocked = copyIcon(def.UnlockedIconPath, `${base}.png`);
      const iconLocked = copyIcon(def.LockedIconPath, `${base}-locked.png`);
      insertDef.run(
        gameId,
        apiName,
        String(def.DisplayName || apiName),
        String(def.Description || ""),
        def.Hidden ? 1 : 0,
        iconLocked,
        iconUnlocked,
        def.GlobalPercentUnlocked === null || def.GlobalPercentUnlocked === undefined ? null : Number(def.GlobalPercentUnlocked),
        def.Points === null || def.Points === undefined ? null : Number(def.Points),
        index,
        String(def.Category || ""),
        String(def.CategoryType || ""),
        String(def.TrophyType || ""),
        def.IsCapstone ? 1 : 0,
        String(def.Rarity || ""),
        Math.max(0, Number(def.ProgressMax) || 0),
        now,
        now
      );
      definitions += 1;
    });

    for (const row of progressByGame.get(gameId) || []) {
      const apiName = String(row.ApiName || "");
      if (!apiName) continue;
      const max = Math.max(0, Number(row.ProgressMax) || 0);
      updateProgress.run(Math.max(0, Number(row.ProgressNum) || 0), Math.max(0, Number(row.ProgressDenom) || 0), max, max, now, gameId, apiName);
      progressRows += 1;
    }

    if (unlockedRows.length) {
      const states = unlockedRows.map(row => ({
        apiName: String(row.ApiName),
        earned: true,
        unlockTime: parseUtc(row.UnlockTimeUtc),
      }));
      unlocks += achMod.recordUnlocks(db, gameId, states, "playnite").length;
    }
  }

  // game_custom_data.db: ManualLink (manual source link + unlock state/time overrides)
  let manualLinks = 0;
  let customApplied = 0;
  const customRows = readPaCustomData(paDir);
  for (const row of customRows) {
    const link = row.payload && row.payload.ManualLink;
    if (!link) continue;
    const appid = String(link.SourceGameId || "").trim();
    let gameId = gameForPaId.get(row.playniteGameId) || null;
    if (!gameId && /^\d+$/.test(appid) && matcher.byAppid.has(appid)) gameId = matcher.byAppid.get(appid);
    if (!gameId) continue;
    if (String(link.SourceKey || "").toLowerCase() === "steam" && /^\d+$/.test(appid)) {
      const meta = achMod.getAchievementMeta(db, gameId);
      if (!meta.provider && !meta.sourceId) achMod.setAchievementMeta(db, gameId, { provider: "steam", sourceId: appid });
    }
    manualLinks += 1;
    const statesObj = link.UnlockStates && typeof link.UnlockStates === "object" ? link.UnlockStates : {};
    const timesObj = link.UnlockTimes && typeof link.UnlockTimes === "object" ? link.UnlockTimes : {};
    for (const [apiName, state] of Object.entries(statesObj)) {
      try {
        achMod.setAchievementUnlock(db, gameId, apiName, { unlocked: Boolean(state), time: state ? timesObj[apiName] : undefined });
      } catch {
        // override for an achievement that was not imported for this game
      }
    }
  }

  // game_custom_data.db: remaining portable custom data (notes, filters, order, category/type
  // overrides, capstones, exclusion, provider override, custom achievements). Icon override paths
  // are Playnite-local files, so they are skipped.
  const updateNotes = db.prepare("UPDATE achievements SET notes = ?, updated_at = ? WHERE game_id = ? AND api_name = ?");
  const updateCategory = db.prepare("UPDATE achievements SET category = ?, updated_at = ? WHERE game_id = ? AND api_name = ?");
  const updateCategoryType = db.prepare("UPDATE achievements SET category_type = ?, updated_at = ? WHERE game_id = ? AND api_name = ?");
  const updateFiltered = db.prepare("UPDATE achievements SET filtered = 1, updated_at = ? WHERE game_id = ? AND api_name = ?");
  const updateCapstone = db.prepare("UPDATE achievements SET is_capstone = 1, updated_at = ? WHERE game_id = ? AND api_name = ?");
  let customAchievements = 0;
  for (const row of customRows) {
    const payload = row.payload || {};
    let gameId = gameForPaId.get(row.playniteGameId) || null;
    if (!gameId && matcher.byId && matcher.byId.has(row.playniteGameId)) {
      const hit = matcher.byId.get(row.playniteGameId);
      gameId = (hit && hit.id) || row.playniteGameId;
    }
    if (!gameId) {
      const link = payload.ManualLink;
      const appid = link ? String(link.SourceGameId || "").trim() : "";
      if (/^\d+$/.test(appid) && matcher.byAppid) gameId = matcher.byAppid.get(appid) || null;
    }
    if (!gameId) continue;
    let touched = false;
    if (payload.ExcludedFromRefreshes === true) {
      achMod.setAchievementMeta(db, gameId, { excluded: true });
      touched = true;
    }
    const override = payload.ProviderOverride;
    if (override && override.ProviderKey) {
      const provider = String(override.ProviderKey).toLowerCase();
      const sourceId = override.Value === null || override.Value === undefined ? "" : String(override.Value);
      if (provider === "steam" && /^\d+$/.test(sourceId)) {
        achMod.setAchievementMeta(db, gameId, { provider: "steam", sourceId });
        touched = true;
      }
    }
    const notes = payload.AchievementNotes;
    if (notes && typeof notes === "object") {
      for (const [apiName, note] of Object.entries(notes)) {
        if (note === null || note === undefined || note === "") continue;
        updateNotes.run(String(note), now, gameId, String(apiName));
        touched = true;
      }
    }
    const filteredNames = payload.FilteredAchievementApiNames;
    if (Array.isArray(filteredNames)) {
      for (const apiName of filteredNames) {
        updateFiltered.run(now, gameId, String(apiName));
        touched = true;
      }
    }
    const categories = payload.AchievementCategoryOverrides;
    if (categories && typeof categories === "object") {
      for (const [apiName, category] of Object.entries(categories)) {
        if (!category) continue;
        updateCategory.run(String(category), now, gameId, String(apiName));
        touched = true;
      }
    }
    const categoryTypes = payload.AchievementCategoryTypeOverrides;
    if (categoryTypes && typeof categoryTypes === "object") {
      for (const [apiName, type] of Object.entries(categoryTypes)) {
        if (!type) continue;
        updateCategoryType.run(String(type), now, gameId, String(apiName));
        touched = true;
      }
    }
    const capstone = payload.ManualCapstoneApiName;
    if (capstone) {
      updateCapstone.run(now, gameId, String(capstone));
      touched = true;
    }
    if (Array.isArray(payload.AchievementOrder) && payload.AchievementOrder.length) {
      const existing = db.prepare("SELECT api_name FROM achievements WHERE game_id = ?").all(gameId).map(r => r.api_name);
      const known = new Set(existing);
      const ordered = payload.AchievementOrder.map(String).filter(name => known.has(name));
      const seen = new Set(ordered);
      for (const name of existing) if (!seen.has(name)) ordered.push(name);
      if (ordered.length) {
        // importExtensions already holds a transaction; do not call reorderAchievements (it BEGINs).
        const setOrder = db.prepare("UPDATE achievements SET sort_order = ?, updated_at = ? WHERE game_id = ? AND api_name = ?");
        ordered.forEach((name, index) => setOrder.run(index, now, gameId, name));
        touched = true;
      }
    }
    if (Array.isArray(payload.CustomAchievements) && payload.CustomAchievements.length) {
      for (const custom of payload.CustomAchievements) {
        const apiName = String(custom.Id || custom.ApiName || "").trim();
        const name = String(custom.DisplayName || custom.Name || apiName).trim();
        if (!apiName || !name) continue;
        const rarity = custom.GlobalPercentUnlocked === null || custom.GlobalPercentUnlocked === undefined ? undefined : Number(custom.GlobalPercentUnlocked);
        const created = achMod.saveAchievement(db, gameId, {
          apiName,
          name,
          description: String(custom.Description || ""),
          hidden: Boolean(custom.Hidden),
          points: custom.Points === null || custom.Points === undefined ? undefined : Number(custom.Points),
          trophyType: String(custom.TrophyType || ""),
          rarityLabel: String(custom.Rarity || ""),
          rarity,
          category: String(custom.Category || ""),
          categoryType: String(custom.CategoryKind || ""),
          progressNum: Number(custom.ProgressNum) || 0,
          progressDenom: Number(custom.ProgressDenom) || 0,
          isCapstone: Boolean(custom.IsCapstone),
          unlockedAt: custom.Unlocked ? parseUtc(custom.UnlockTimeUtc) ? new Date(parseUtc(custom.UnlockTimeUtc) * 1000).toISOString() : now : undefined,
        });
        if (created && created.created) customAchievements += 1;
        touched = true;
      }
    }
    if (touched) customApplied += 1;
  }

  return { games: best.size, definitions, unlocks, iconsCopied, progressRows, metaLinked, manualLinks, customApplied, customAchievements };
}

/** Game Scrobbler: import historical playtime (seconds), play count and last played from gs_library_hashes.json. */
function importGameScrobbler(db, extDataDir, matcher, paGames) {
  const entries = readScrobblerEntries(extDataDir);
  if (!entries) return { entries: 0, matched: 0, playtimeApplied: 0, totalSeconds: 0 };
  const paByPlaynite = new Map((paGames || []).filter(g => g.PlayniteGameId).map(g => [g.PlayniteGameId, g]));
  const update = db.prepare(
    `UPDATE games SET
       playtime_seconds = MAX(COALESCE(playtime_seconds, 0), ?),
       play_count = MAX(COALESCE(play_count, 0), ?),
       last_played_at = CASE WHEN ? != '' AND COALESCE(last_played_at, '') < ? THEN ? ELSE last_played_at END,
       updated_at = ?
     WHERE id = ?`
  );
  const now = nowIso();
  const report = { entries: Object.keys(entries).length, matched: 0, playtimeApplied: 0, totalSeconds: 0 };
  for (const [pid, raw] of Object.entries(entries)) {
    const value = parseScrobblerValue(raw);
    let target = null;
    const paGame = paByPlaynite.get(pid);
    if (paGame) target = matchPaGame(matcher, paGame);
    if (!target && matcher.byId.has(pid)) target = { gameId: pid };
    if (!target) continue;
    report.matched += 1;
    update.run(value.seconds, value.count, value.lastPlayed, value.lastPlayed, value.lastPlayed, now, target.gameId);
    if (value.seconds > 0) {
      report.playtimeApplied += 1;
      report.totalSeconds += value.seconds;
    }
  }
  return report;
}

function importExtensions(db, backupDir, { dataDir } = {}) {
  const root = String(backupDir || "");
  const extDataDir = extensionsDataDir(root);
  if (!root || !fs.existsSync(extDataDir)) {
    throw new Error("No ExtensionsData folder in that backup — pick the Playnite appdata folder");
  }
  if (!dataDir) throw new Error("dataDir is required");
  const ours = new Set(db.prepare("SELECT id FROM games").all().map(row => row.id));
  const report = { backupDir: root, warnings: [] };

  db.exec("BEGIN");
  try {
    // --- Playnite Achievements
    const paDir = findAchievementsDir(extDataDir);
    let paGames = null;
    if (paDir) {
      try {
        paGames = readPaCache(paDir).games;
      } catch {
        paGames = null;
      }
      report.achievements = importAchievements(db, paDir, buildLauncherMatcher(db), dataDir);
    } else {
      report.achievements = { games: 0, definitions: 0, unlocks: 0, iconsCopied: 0, skipped: "no Playnite Achievements cache found" };
    }

    // --- Game Scrobbler: historical playtime / play count / last played (gs_library_hashes.json)
    try {
      report.scrobbler = importGameScrobbler(db, extDataDir, buildLauncherMatcher(db), paGames);
    } catch (error) {
      report.warnings.push(`scrobbler: ${error.message}`);
      report.scrobbler = { entries: 0, matched: 0, playtimeApplied: 0, totalSeconds: 0 };
    }

    // --- HLTB user stats
    const hltb = readJson(path.join(extDataDir, HLTB_DIR, "HltbUserStats.json"));
    if (hltb && Array.isArray(hltb.TitlesList)) {
      const titles = hltb.TitlesList.map(item => ({
        name: item.GameName || item.Name || "",
        platform: item.Platform || "",
        currentSeconds: Number(item.CurrentTime) || 0,
        timeToBeatSeconds: Number(item.TimeToBeat) || 0,
        remainingSeconds: Number(item.RemainingTime) || 0,
        retired: Boolean(item.IsRetired),
        replay: Boolean(item.IsReplay),
        statuses: (item.GameStatuses || []).map(status => ({ status: status.Status, time: status.Time })),
        lastUpdate: item.LastUpdate || null,
      })).filter(title => title.name);
      kvSet(db, "hltbUserStats", JSON.stringify({ login: hltb.Login || null, titles, importedAt: nowIso() }));
      report.hltb = { titles: titles.length };
    } else {
      report.hltb = { titles: 0 };
    }

    // --- SystemChecker: hardware profile + benchmark rows + per-game requirements
    const scDir = path.join(extDataDir, SYSTEM_CHECKER_DIR);
    const configurations = readJson(path.join(scDir, "Configurations.json"), []);
    const machine = Array.isArray(configurations) && configurations.length ? configurations[0] : null;
    let requirementCount = 0;
    if (machine) {
      const cpus = readJson(path.join(scDir, "CpuDataList.json"), []);
      const gpus = readJson(path.join(scDir, "VideoCardDataList.json"), []);
      const cpuRow = (Array.isArray(cpus) ? cpus : []).find(row => row.Name && machine.Cpu && (machine.Cpu.includes(row.Name) || row.Name.includes(machine.Cpu)));
      const gpuRow = (Array.isArray(gpus) ? gpus : []).find(row => row.Name && machine.GpuName && (machine.GpuName.includes(row.Name) || row.Name.includes(machine.GpuName)));
      kvSet(
        db,
        "systemProfile",
        JSON.stringify({
          name: machine.Name,
          os: machine.Os,
          cpu: machine.Cpu,
          cpuClockMhz: machine.CpuMaxClockSpeed,
          gpu: machine.GpuName,
          gpuRamBytes: machine.GpuRam,
          ramBytes: machine.Ram,
          ramLabel: machine.RamUsage,
          resolution: `${machine.CurrentHorizontalResolution}x${machine.CurrentVerticalResolution}`,
          disks: machine.Disks || [],
          bench: { cpu: cpuRow || null, gpu: gpuRow || null },
          counts: { cpus: (Array.isArray(cpus) ? cpus.length : 0), gpus: (Array.isArray(gpus) ? gpus.length : 0) },
          importedAt: nowIso(),
        })
      );
      for (const entry of listDir(path.join(scDir, "SystemChecker"))) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const data = readJson(path.join(scDir, "SystemChecker", entry.name));
        if (!data || !data.Id || !ours.has(data.Id)) continue;
        const items = (data.Items || []).map(normalizeRequirementItem).filter(item => item.cpu.length || item.gpu.length || item.ram);
        if (!items.length) continue;
        kvSet(db, `systemRequirements:${data.Id}`, JSON.stringify({ name: data.Name || "", items, importedAt: nowIso() }));
        requirementCount += 1;
      }
      report.systemChecker = {
        machine: machine.Name || null,
        cpu: machine.Cpu || null,
        gpu: machine.GpuName || null,
        requirements: requirementCount,
        benchMatched: { cpu: Boolean(cpuRow), gpu: Boolean(gpuRow) },
      };
    } else {
      report.systemChecker = { requirements: 0 };
    }

    // --- Steam Emu Utility: Goldberg runtime payload
    const goldbergSrc = path.join(extDataDir, STEAM_EMU_DIR, "Goldberg");
    if (fs.existsSync(goldbergSrc)) {
      const goldbergDst = path.join(dataDir, "goldberg");
      fs.mkdirSync(goldbergDst, { recursive: true });
      fs.cpSync(goldbergSrc, goldbergDst, { recursive: true, force: true });
      const size = dirSize(goldbergDst);
      report.goldberg = { dir: goldbergDst, files: size.files, bytes: size.bytes };
    } else {
      report.goldberg = { files: 0, bytes: 0 };
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return report;
}

module.exports = {
  scanExtensions,
  importExtensions,
  findAchievementsDir,
  extensionsDataDir,
  safeName,
  normalizeTitle,
  buildLauncherMatcher,
  matchPaGame,
  readPaCustomData,
  readScrobblerEntries,
  parseScrobblerValue,
  importGameScrobbler,
};
