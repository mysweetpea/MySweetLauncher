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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-achc-"));
  const db = openDatabase(path.join(root, "app.db"));
  const now = new Date().toISOString();
  db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g1", "Celeste", "celeste", now, now);
  return { root, db };
}

test("migration v21 backfills rarity tier labels from Steam percentages", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-achr-"));
  const file = path.join(root, "app.db");
  try {
    let db = openDatabase(file);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g1", "Celeste", "celeste", now, now);
    db.prepare("INSERT INTO achievements (game_id, api_name, name, rarity, rarity_label, created_at, updated_at) VALUES ('g1', 'A', 'A', 10.7, '', ?, ?)").run(now, now);
    db.prepare("INSERT INTO achievements (game_id, api_name, name, rarity, rarity_label, created_at, updated_at) VALUES ('g1', 'B', 'B', 4.2, '', ?, ?)").run(now, now);
    db.prepare("INSERT INTO achievements (game_id, api_name, name, rarity, rarity_label, created_at, updated_at) VALUES ('g1', 'C', 'C', 67, 'Common', ?, ?)").run(now, now);
    db.exec("PRAGMA user_version = 20");
    db.close();
    db = openDatabase(file);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, require("../electron/modules/core/msp-db.js").SCHEMA_VERSION);
    const labels = Object.fromEntries(db.prepare("SELECT api_name, rarity_label FROM achievements").all().map(r => [r.api_name, r.rarity_label]));
    assert.deepEqual(labels, { A: "Rare", B: "UltraRare", C: "Common" });
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("completion: all achievements OR all capstones, filtered rows ignored, platinum badge", () => {
  const { root, db } = tempDb();
  try {
    ach.saveAchievement(db, "g1", { apiName: "A", name: "A", isCapstone: true });
    ach.saveAchievement(db, "g1", { apiName: "B", name: "B", unlocked: true, trophyType: "platinum", rarity: 4 });
    ach.saveAchievement(db, "g1", { apiName: "C", name: "C", unlocked: true });
    let completion = ach.achievementCompletion(db, "g1");
    assert.equal(completion.total, 3);
    assert.equal(completion.unlocked, 2);
    assert.equal(completion.completed, false);
    assert.equal(completion.badge, "");
    assert.equal(ach.achievementStats(db).completedGames, 0);

    // Unlock the capstone → all achievements unlocked and all capstones unlocked → completed + platinum.
    ach.setAchievementUnlock(db, "g1", "A", { unlocked: true });
    completion = ach.achievementCompletion(db, "g1");
    assert.equal(completion.completed, true);
    assert.equal(completion.badge, "platinum");
    const hub = ach.hubSummary(db);
    assert.equal(hub[0].completion.completed, true);
    assert.equal(ach.achievementStats(db).completedGames, 1);

    // Filtering the capstone leaves the two other achievements unlocked → still completed via 100%.
    ach.saveAchievement(db, "g1", { apiName: "A", filtered: true });
    assert.equal(ach.achievementCompletion(db, "g1").completed, true);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("scores: Collection rarity weights and Prestige curve", () => {
  const { root, db } = tempDb();
  try {
    ach.saveAchievement(db, "g1", { apiName: "RARE", name: "Rare", rarity: 10, unlocked: true });
    ach.saveAchievement(db, "g1", { apiName: "COMMON", name: "Common", rarity: 80 });
    const stats = ach.achievementStats(db);
    assert.equal(stats.scores.collection, 90, "unlocked rare = 90");
    assert.equal(stats.scores.collectionPossible, 90 + 15, "locked common = 15 possible");
    // Prestige curve: pct 10 → between (0,1) and (25,5) → 1 + 4 * 10/25 = 2.6 → 3
    assert.equal(stats.scores.prestige, 3);
    assert.ok(stats.scores.prestigePossible > stats.scores.prestige);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("partial rarity updates re-derive the tier label, and clearing rarity clears it", () => {
  const { root, db } = tempDb();
  try {
    ach.saveAchievement(db, "g1", { apiName: "X", name: "X", rarity: 10 });
    assert.equal(ach.getGameAchievements(db, "g1")[0].rarityLabel, "Rare");
    ach.saveAchievement(db, "g1", { apiName: "X", rarity: 2 });
    assert.equal(ach.getGameAchievements(db, "g1")[0].rarityLabel, "UltraRare");
    // Explicitly selecting "None" (rarityLabel: "") must persist, not re-derive.
    ach.saveAchievement(db, "g1", { apiName: "X", rarity: 2, rarityLabel: "" });
    assert.equal(ach.getGameAchievements(db, "g1")[0].rarityLabel, "");
    ach.upsertDefinitions(db, "g1", [{ apiName: "X", name: "X", rarity: 2, rarityLabel: "UltraRare", sortOrder: 0 }], "steam");
    assert.equal(ach.getGameAchievements(db, "g1")[0].rarityLabel, "");
    ach.saveAchievement(db, "g1", { apiName: "X", rarity: null });
    const clear = ach.getGameAchievements(db, "g1")[0];
    assert.equal(clear.rarity, null);
    assert.equal(clear.rarityLabel, "");
    // A user-chosen tier survives a definitions refresh (auto-managed labels still follow %).
    ach.saveAchievement(db, "g1", { apiName: "M", name: "M", rarity: 25, rarityLabel: "Rare" });
    ach.upsertDefinitions(db, "g1", [{ apiName: "M", name: "M", rarity: 25, rarityLabel: "Uncommon", sortOrder: 0 }], "steam");
    assert.equal(ach.getGameAchievements(db, "g1").find(i => i.apiName === "M").rarityLabel, "Rare");
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("CSV: PA-compatible export and import round-trip (quotes, fields, new manual rows)", () => {
  const { root, db } = tempDb();
  try {
    ach.saveAchievement(db, "g1", {
      apiName: "FIRST",
      name: "First, \"quoted\"",
      description: "Line one\nLine two",
      points: 12,
      trophyType: "gold",
      hidden: true,
      rarity: 4.5,
      rarityLabel: "UltraRare",
      category: "Story",
      progressNum: 2,
      progressDenom: 5,
      unlocked: true,
      unlockedAt: "2026-05-24T15:42:24Z",
    });
    const csv = ach.achievementsToCsv(db, "g1");
    assert.ok(csv.startsWith("ID,Title,Description,Points,Trophy Type,Hidden,Rarity,Category,Progress,Progress Total,Unlocked,Unlock Time,Unlocked Icon,Locked Icon"));
    assert.match(csv, /"First, ""quoted"""/);
    assert.match(csv, /4\.5%/);

    // Import into a second game: creates a manual row with the exported values.
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g2", "Hades", "hades", now, now);
    const res = ach.importAchievementsCsv(db, "g2", csv);
    assert.deepEqual({ imported: res.imported, created: res.created, updated: res.updated }, { imported: 1, created: 1, updated: 0 });
    const restored = ach.getGameAchievements(db, "g2")[0];
    assert.equal(restored.name, 'First, "quoted"');
    assert.equal(restored.description, "Line one\nLine two");
    assert.equal(restored.points, 12);
    assert.equal(restored.trophyType, "gold");
    assert.equal(restored.hidden, true);
    assert.equal(restored.rarity, 4.5);
    assert.equal(restored.rarityLabel, "UltraRare");
    assert.equal(restored.category, "Story");
    assert.equal(restored.progressNum, 2);
    assert.equal(restored.progressDenom, 5);
    assert.equal(restored.unlockedAt, "2026-05-24T15:42:24.000Z");

    // Partial edit: only the title and unlocked flag change; existing fields survive.
    const edited = "ID,Title,Unlocked\nFIRST,First Redux,yes\n";
    const edit = ach.importAchievementsCsv(db, "g2", edited);
    assert.equal(edit.updated, 1);
    const row = ach.getGameAchievements(db, "g2")[0];
    assert.equal(row.name, "First Redux");
    assert.equal(row.description, "Line one\nLine two");
    assert.equal(row.unlockedAt !== null, true);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("PA custom data import: notes, filters, order, category overrides, excluded, custom achievements", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pacustom-"));
  const db = openDatabase(path.join(root, "app.db"));
  try {
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g1", "Celeste", "celeste", now, now);
    const extData = path.join(root, "ExtensionsData");
    const paDir = path.join(extData, "e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7b");
    fs.mkdirSync(paDir, { recursive: true });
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
    pa.prepare("INSERT INTO Games VALUES (1, 'Steam', NULL, 'g1', 'Celeste')").run();
    pa.prepare("INSERT INTO Users VALUES (1, 'Steam', 'me', 'Steam', 1)").run();
    pa.prepare("INSERT INTO AchievementDefinitions VALUES (1, 1, 'A', 'Alpha', '', 0, NULL, NULL, 50, 5, 'Default', 'Base', '', 0, 'Common', 0)").run();
    pa.prepare("INSERT INTO AchievementDefinitions VALUES (2, 1, 'B', 'Beta', '', 0, NULL, NULL, 50, 5, 'Default', 'Base', '', 0, 'Common', 0)").run();
    pa.prepare("INSERT INTO UserGameProgress VALUES (10, 1, 1)").run();
    pa.close();

    const custom = new DatabaseSync(path.join(paDir, "game_custom_data.db"));
    custom.exec("CREATE TABLE GameCustomData (PlayniteGameId TEXT PRIMARY KEY, PayloadJson TEXT NOT NULL);");
    custom
      .prepare("INSERT INTO GameCustomData VALUES (?, ?)")
      .run(
        "g1",
        JSON.stringify({
          SchemaVersion: 8,
          ExcludedFromRefreshes: true,
          AchievementOrder: ["B", "A"],
          FilteredAchievementApiNames: ["A"],
          AchievementNotes: { B: "my note" },
          AchievementCategoryOverrides: { B: "Story" },
          AchievementCategoryTypeOverrides: { B: "DLC" },
          ManualCapstoneApiName: "B",
          CustomAchievements: [{ Id: "CUSTOM_1", DisplayName: "Custom One", Description: "made by hand", Points: 7, Unlocked: true, UnlockTimeUtc: "2026-05-24T15:42:24Z" }],
        })
      );
    custom.close();

    const report = ext.importExtensions(db, root, { dataDir: path.join(root, "data") });
    assert.equal(report.achievements.definitions, 2);
    assert.ok(report.achievements.customApplied >= 1);
    assert.equal(report.achievements.customAchievements, 1);

    const items = ach.getGameAchievements(db, "g1");
    const a = items.find(i => i.apiName === "A");
    const b = items.find(i => i.apiName === "B");
    assert.equal(a.filtered, true);
    assert.equal(b.notes, "my note");
    assert.equal(b.category, "Story");
    assert.equal(b.categoryType, "DLC");
    assert.equal(b.isCapstone, true);
    assert.ok((b.sortOrder ?? 0) >= 0);
    assert.equal(items.find(i => i.apiName === "CUSTOM_1").name, "Custom One");
    assert.equal(items.find(i => i.apiName === "CUSTOM_1").points, 7);
    assert.equal(ach.getAchievementMeta(db, "g1").excluded, true);
    // Order: B before A
    assert.ok(items.indexOf(b) < items.indexOf(a));
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
