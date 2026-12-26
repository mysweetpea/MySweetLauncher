const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ach = require("../electron/modules/core/achievements.js");
const ext = require("../electron/modules/core/playnite-extensions.js");
const { openDatabase } = require("../electron/modules/core/msp-db.js");

function tempDb() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-achparity-"));
  const db = openDatabase(path.join(root, "app.db"));
  const now = new Date().toISOString();
  db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g1", "Brawlhalla", "brawlhalla", now, now);
  return { root, db };
}

test("achievements: manual add, edit, unlock, reorder, meta, stats and delete guard", () => {
  const { root, db } = tempDb();
  try {
    // add two manual achievements
    const first = ach.saveAchievement(db, "g1", { name: "First Blood", description: "Win one match", points: 10, rarity: 55.5, rarityLabel: "Common", category: "Base", trophyType: "bronze", progressMax: 10 });
    assert.equal(first.created, true);
    assert.equal(first.apiName, "manual:first_blood");
    const second = ach.saveAchievement(db, "g1", { name: "First Blood" });
    assert.equal(second.apiName, "manual:first_blood-2", "duplicate manual names get a suffix");

    // update in place
    const edit = ach.saveAchievement(db, "g1", { apiName: "manual:first_blood-2", name: "Veteran", isCapstone: true, notes: "seen on stream" });
    assert.equal(edit.created, false);
    let items = ach.getGameAchievements(db, "g1");
    assert.equal(items.length, 2);
    const vet = items.find(i => i.apiName === "manual:first_blood-2");
    assert.equal(vet.name, "Veteran");
    assert.equal(vet.isCapstone, true);
    assert.equal(vet.notes, "seen on stream");
    assert.equal(vet.origin, "manual");

    // manual unlock toggle
    let unlocked = ach.setAchievementUnlock(db, "g1", "manual:first_blood", { unlocked: true, time: "2026-06-01T10:00:00Z" });
    assert.equal(unlocked.unlockedAt, "2026-06-01T10:00:00.000Z");
    assert.equal(unlocked.unlockSource, "manual");
    unlocked = ach.setAchievementUnlock(db, "g1", "manual:first_blood", { unlocked: false });
    assert.equal(unlocked.unlockedAt, null);
    assert.equal(unlocked.unlockSource, "");

    // reorder + progress values round-trip
    assert.equal(ach.reorderAchievements(db, "g1", ["manual:first_blood-2", "manual:first_blood"]), 2);
    items = ach.getGameAchievements(db, "g1");
    assert.equal(items[0].apiName, "manual:first_blood-2");
    assert.equal(items[0].progressMax, 0);
    assert.equal(items[1].progressMax, 10);

    // per-game meta (provider link / exclusion)
    assert.deepEqual(ach.getAchievementMeta(db, "g1"), { provider: "", sourceId: "", excluded: false });
    assert.deepEqual(ach.setAchievementMeta(db, "g1", { provider: "Steam", sourceId: " 291550 " }), { provider: "steam", sourceId: "291550", excluded: false });
    assert.equal(ach.setAchievementMeta(db, "g1", { excluded: true }).excluded, true);

    // provider definitions are protected from deletion, manual rows are not
    ach.upsertDefinitions(db, "g1", [{ apiName: "STEAM_ONLY", name: "Steam only", description: "from steam", points: 5 }], "steam");
    assert.throws(() => ach.deleteAchievement(db, "g1", "STEAM_ONLY"), /manually added/);
    ach.deleteAchievement(db, "g1", "manual:first_blood");
    assert.equal(ach.getGameAchievements(db, "g1").length, 2);

    // a refresh with blank fields never blanks the description the row already had
    ach.saveAchievement(db, "g1", { apiName: "STEAM_ONLY", description: "kept across refresh" });
    ach.upsertDefinitions(db, "g1", [{ apiName: "STEAM_ONLY", name: "Steam only", description: "", points: 5 }], "steam");
    const steamRow = ach.getGameAchievements(db, "g1").find(i => i.apiName === "STEAM_ONLY");
    assert.equal(steamRow.description, "kept across refresh");

    // hub stats exclude filtered rows
    ach.saveAchievement(db, "g1", { apiName: "STEAM_ONLY", filtered: true });
    ach.saveAchievement(db, "g1", { apiName: "manual:first_blood-2", unlocked: true, points: 4 });
    const stats = ach.achievementStats(db);
    assert.equal(stats.total, 1);
    assert.equal(stats.unlocked, 1);
    assert.equal(stats.pointsEarned, 4);
    assert.equal(stats.capstonesTotal, 1);
    assert.deepEqual(stats.rarity, [{ label: "Unrated", total: 1, unlocked: 1 }]);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function buildParityFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnext-parity-"));
  const extData = path.join(root, "ExtensionsData");
  const paDir = path.join(extData, "e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7b");
  fs.mkdirSync(path.join(paDir, "icon_cache", "g-9", "128"), { recursive: true });

  const pa = new DatabaseSync(path.join(paDir, "achievement_cache.db"));
  pa.exec(`
    CREATE TABLE Games (Id INTEGER PRIMARY KEY, ProviderKey TEXT, ProviderGameId TEXT, PlayniteGameId TEXT, GameName TEXT);
    CREATE TABLE AchievementDefinitions (Id INTEGER PRIMARY KEY, GameId INTEGER, ApiName TEXT, DisplayName TEXT, Description TEXT,
      Hidden INTEGER, UnlockedIconPath TEXT, LockedIconPath TEXT, GlobalPercentUnlocked REAL, Points INTEGER,
      Category TEXT, CategoryType TEXT, TrophyType TEXT, IsCapstone INTEGER, Rarity TEXT, ProgressMax INTEGER);
    CREATE TABLE Users (Id INTEGER PRIMARY KEY, ProviderKey TEXT, DisplayName TEXT, ProviderName TEXT, IsCurrentUser INTEGER);
    CREATE TABLE UserGameProgress (Id INTEGER PRIMARY KEY, UserId INTEGER, GameId INTEGER);
    CREATE TABLE UserAchievements (Id INTEGER PRIMARY KEY, UserGameProgressId INTEGER, AchievementDefinitionId INTEGER,
      Unlocked INTEGER, UnlockTimeUtc TEXT, ProgressNum INTEGER, ProgressDenom INTEGER);
  `);
  // matched to our library game by Steam appid (external_entries)
  pa.prepare("INSERT INTO Games VALUES (9, 'Steam', '291550', 'pa-9', 'Brawlhalla')").run();
  pa.prepare("INSERT INTO Users VALUES (1, 'Steam', 'sweetpea', 'Steam', 1)").run();
  pa.prepare("INSERT INTO AchievementDefinitions VALUES (1, 9, 'GRIND', 'Grind Master', 'Do the thing 5 times', 0, ?, ?, 12.5, 20, 'Challenges', 'Base', 'gold', 1, 'Rare', 5)").run(
    "icon_cache\\g-9\\128\\grind.png",
    "icon_cache\\g-9\\128\\grind.locked.png"
  );
  pa.prepare("INSERT INTO UserGameProgress VALUES (90, 1, 9)").run();
  pa.prepare("INSERT INTO UserAchievements VALUES (900, 90, 1, 0, NULL, 2, 5)").run();
  pa.close();
  fs.writeFileSync(path.join(paDir, "icon_cache", "g-9", "128", "grind.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 7]));
  fs.writeFileSync(path.join(paDir, "icon_cache", "g-9", "128", "grind.locked.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 8]));

  // game_custom_data.db: a manual-link override (unlock state forced true)
  const custom = new DatabaseSync(path.join(paDir, "game_custom_data.db"));
  custom.exec("CREATE TABLE GameCustomData (PlayniteGameId TEXT PRIMARY KEY, PayloadJson TEXT, UpdatedUtc TEXT);");
  custom
    .prepare("INSERT INTO GameCustomData VALUES (?, ?, ?)")
    .run(
      "pa-9",
      JSON.stringify({
        SchemaVersion: 1,
        PlayniteGameId: "pa-9",
        ManualLink: { SourceKey: "Steam", SourceGameId: "291550", UnlockStates: { GRIND: true }, UnlockTimes: { GRIND: "2026-03-04T05:06:07Z" } },
      }),
      "2026-03-04T05:06:07Z"
    );
  custom.close();

  // Game Scrobbler library hashes: minutes|playCount|lastPlayed|hash
  const gsDir = path.join(extData, "32975fed-6915-4dd3-a230-030cdc5265ae");
  fs.mkdirSync(gsDir, { recursive: true });
  fs.writeFileSync(
    path.join(gsDir, "gs_library_hashes.json"),
    JSON.stringify({ Entries: { "pa-9": "120|3|2026-01-02T03:04:05Z|deadbeef", "elsewhere": "999|9||cafe" } })
  );

  const dataDir = path.join(root, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  return { root, dataDir };
}

test("playnite extensions: appid matching, progress, manual link override + Game Scrobbler playtime import", () => {
  const { root, dataDir } = buildParityFixture();
  try {
    const db = openDatabase(path.join(root, "app.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g1", "Brawlhalla", "brawlhalla", now, now);
    db.prepare("INSERT INTO external_entries (game_id, source, external_id, first_seen_at, last_seen_at) VALUES (?, 'steam', ?, ?, ?)").run("g1", "291550", now, now);

    const scan = ext.scanExtensions(db, root);
    assert.equal(scan.achievements.matchedGames, 1);
    assert.deepEqual(scan.achievements.matchedBy, { appid: 1 });
    assert.equal(scan.achievements.progress, 1);
    assert.equal(scan.achievements.manualLinks, 1);
    assert.deepEqual(scan.achievements.providers, ["steam"]);
    assert.deepEqual(scan.scrobbler, { available: true, entries: 2, matched: 1, withPlaytime: 1, totalSeconds: 120 });

    const report = ext.importExtensions(db, root, { dataDir });
    assert.equal(report.achievements.games, 1);
    assert.equal(report.achievements.progressRows, 1);
    assert.equal(report.achievements.manualLinks, 1);
    assert.equal(report.achievements.metaLinked, 1);
    assert.equal(report.achievements.iconsCopied, 2);
    assert.equal(report.scrobbler.matched, 1);
    assert.equal(report.scrobbler.playtimeApplied, 1);

    // progress imported from the cache
    const item = ach.getGameAchievements(db, "g1").find(i => i.apiName === "GRIND");
    assert.equal(item.progressMax, 5);
    assert.equal(item.progressNum, 2);
    assert.equal(item.progressDenom, 5);
    assert.equal(item.rarityLabel, "Rare");
    assert.equal(item.trophyType, "gold");
    assert.equal(item.isCapstone, true);
    assert.equal(item.origin, "playnite");
    assert.equal(item.iconUnlocked, "msp-artwork://ach/g1/GRIND.png");
    assert.equal(item.iconLocked, "msp-artwork://ach/g1/GRIND-locked.png");
    // ManualLink forced the unlock state + time
    assert.equal(item.unlockedAt, "2026-03-04T05:06:07.000Z");
    assert.equal(item.unlockSource, "manual");

    // per-game meta took the Steam appid from the matched Playnite game
    assert.deepEqual(ach.getAchievementMeta(db, "g1"), { provider: "steam", sourceId: "291550", excluded: false });

    // Game Scrobbler playtime landed on the game
    const game = db.prepare("SELECT playtime_seconds, play_count, last_played_at FROM games WHERE id = 'g1'").get();
    assert.equal(game.playtime_seconds, 120, "the hash field is Playtime in seconds, like Playnite's own field");
    assert.equal(game.play_count, 3);
    assert.equal(game.last_played_at, "2026-01-02T03:04:05.000Z");

    // re-run: idempotent, never lowers the values
    const again = ext.importExtensions(db, root, { dataDir });
    assert.equal(again.scrobbler.matched, 1);
    const game2 = db.prepare("SELECT playtime_seconds, play_count FROM games WHERE id = 'g1'").get();
    assert.equal(game2.playtime_seconds, 120);
    assert.equal(game2.play_count, 3);
    assert.equal(ach.getGameAchievements(db, "g1").length, 1);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("matchPaGame: unique name matches, ambiguous names do not", () => {
  const { root, db } = tempDb();
  try {
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g2", "Hades", "hades", now, now);
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g3", "Dup", "dup", now, now);
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g4", "Dup", "dup", now, now);
    const matcher = ext.buildLauncherMatcher(db);
    assert.deepEqual(ext.matchPaGame(matcher, { ProviderKey: "Steam", PlayniteGameId: "nope", GameName: "Hades™" }), { gameId: "g2", method: "name" });
    assert.equal(ext.matchPaGame(matcher, { ProviderKey: "Steam", PlayniteGameId: "nope", GameName: "Dup" }), null);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
