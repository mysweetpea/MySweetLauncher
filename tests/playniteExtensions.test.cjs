const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ext = require("../electron/modules/core/playnite-extensions.js");
const ach = require("../electron/modules/core/achievements.js");
const { openDatabase } = require("../electron/modules/core/msp-db.js");

function buildFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnext-"));
  const extData = path.join(root, "ExtensionsData");
  const paDir = path.join(extData, "e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7b");
  fs.mkdirSync(path.join(paDir, "icon_cache", "g-1", "128"), { recursive: true });

  // Playnite Achievements cache (same table/column names the plugin uses)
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
  pa.prepare("INSERT INTO Games VALUES (1, 'Steam', NULL, 'game-1', 'Hollow Knight')").run();
  pa.prepare("INSERT INTO Games VALUES (2, 'Epic', NULL, 'game-not-in-library', 'Other')").run();
  pa.prepare("INSERT INTO Users VALUES (1, 'Steam', 'sweetpea', 'Steam', 1)").run();
  pa.prepare("INSERT INTO AchievementDefinitions VALUES (1, 1, 'CHARMED', 'Charmed', 'Acquire your first Charm', 0, ?, ?, 76.6, 5, 'Default', 'Base', 'silver', 0, 'Common', 0)").run(
    "icon_cache\\g-1\\128\\charmed.png",
    "icon_cache\\g-1\\128\\charmed.locked.png"
  );
  pa.prepare("INSERT INTO AchievementDefinitions VALUES (2, 1, 'SECRET', 'Secret Thing', 'Hidden', 1, ?, ?, 3.2, NULL, 'Collectibles', 'DLC', 'bronze', 1, 'Rare', 0)").run(
    "icon_cache\\g-1\\128\\secret.png",
    ""
  );
  pa.prepare("INSERT INTO UserGameProgress VALUES (10, 1, 1)").run();
  pa.prepare("INSERT INTO UserAchievements VALUES (100, 10, 1, 1, '2026-05-24T15:42:24.7468989Z', 0, 0)").run();
  pa.prepare("INSERT INTO UserAchievements VALUES (101, 10, 2, 0, NULL, 0, 0)").run();
  pa.close();
  fs.writeFileSync(path.join(paDir, "icon_cache", "g-1", "128", "charmed.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  fs.writeFileSync(path.join(paDir, "icon_cache", "g-1", "128", "charmed.locked.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]));

  // The tiny empty stub copy must NOT win
  const stub = path.join(extData, "e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7c");
  fs.mkdirSync(stub, { recursive: true });
  const stubDb = new DatabaseSync(path.join(stub, "achievement_cache.db"));
  stubDb.exec("CREATE TABLE AchievementDefinitions (Id INTEGER PRIMARY KEY);");
  stubDb.close();

  // HLTB
  const hltbDir = path.join(extData, "e08cd51f-9c9a-4ee3-a094-fde03b55492f");
  fs.mkdirSync(hltbDir, { recursive: true });
  fs.writeFileSync(
    path.join(hltbDir, "HltbUserStats.json"),
    JSON.stringify({
      Login: "sweetpea",
      TitlesList: [{ GameName: "Hollow Knight", Platform: "PC", CurrentTime: 7200, TimeToBeat: 14400, RemainingTime: 7200, GameStatuses: [] }],
    })
  );

  // SystemChecker
  const scDir = path.join(extData, "e248b230-6edf-41ea-a3c3-7861fa267263");
  fs.mkdirSync(path.join(scDir, "SystemChecker"), { recursive: true });
  fs.writeFileSync(
    path.join(scDir, "Configurations.json"),
    JSON.stringify([{ Name: "PC", Os: "Win11", Cpu: "AMD Ryzen 7 9700X 8-Core Processor", CpuMaxClockSpeed: 3800, GpuName: "NVIDIA GeForce RTX 4070 Ti SUPER", GpuRam: 4293918720, Ram: 34359738368, RamUsage: "32 GB", CurrentVerticalResolution: 2160, CurrentHorizontalResolution: 3840 }])
  );
  fs.writeFileSync(path.join(scDir, "CpuDataList.json"), JSON.stringify([{ Id: "cpu1", Name: "AMD Ryzen 7 9700X", Mark: 36929, Rank: 424 }]));
  fs.writeFileSync(path.join(scDir, "VideoCardDataList.json"), JSON.stringify([{ Id: "gpu1", Name: "GeForce RTX 4070 Ti SUPER", Mark: 31842, Rank: 16 }]));
  fs.writeFileSync(
    path.join(scDir, "SystemChecker", "game-1.json"),
    JSON.stringify({
      Id: "game-1",
      Name: "Hollow Knight",
      Items: [
        { IsMinimum: true, Os: ["10"], Cpu: ["Intel Core i3"], Gpu: ["GeForce GTX 560"], RamUsage: "8 GB", StorageUsage: "9 GB" },
        { IsMinimum: false, Os: [], Cpu: [], Gpu: [], RamUsage: "0.0 bytes", StorageUsage: "0.0 bytes" },
      ],
    })
  );

  // Steam Emu Utility Goldberg payload
  const goldDir = path.join(extData, "a237961d-d688-4be9-9576-fb635547f854", "Goldberg");
  fs.mkdirSync(path.join(goldDir, "extra_dlls"), { recursive: true });
  fs.writeFileSync(path.join(goldDir, "ColdClientLoader.ini"), "[SteamClient]\n");
  fs.writeFileSync(path.join(goldDir, "extra_dlls", "x.txt"), "y");

  const dataDir = path.join(root, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  return { root, dataDir };
}

test("playnite extensions: scan + import achievements, HLTB, SystemChecker, Goldberg (idempotent)", () => {
  const { root, dataDir } = buildFixture();
  try {
    const db = openDatabase(path.join(root, "app.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("game-1", "Hollow Knight", "hollow knight", now, now);

    const scan = ext.scanExtensions(db, root);
    assert.equal(scan.achievements.matchedGames, 1, "only the library game matches; the stub cache with 0 defs loses to the real one");
    assert.equal(scan.achievements.definitions, 2);
    assert.equal(scan.achievements.unlocked, 1);
    assert.deepEqual(scan.achievements.providers, ["steam"]);
    assert.equal(scan.hltb.titles, 1);
    assert.equal(scan.systemChecker.machine.cpu, "AMD Ryzen 7 9700X 8-Core Processor");
    assert.ok(scan.systemChecker.bench.cpu && scan.systemChecker.bench.cpu.Rank === 424);
    assert.ok(scan.systemChecker.bench.gpu && scan.systemChecker.bench.gpu.Rank === 16);
    assert.equal(scan.systemChecker.requirementsNonEmpty, 1);
    assert.equal(scan.goldberg.files, 2);

    const report = ext.importExtensions(db, root, { dataDir });
    assert.equal(report.achievements.games, 1);
    assert.equal(report.achievements.definitions, 2);
    assert.equal(report.achievements.unlocks, 1);
    assert.equal(report.achievements.iconsCopied, 2, "both the unlocked and the locked icon are copied");
    assert.equal(report.hltb.titles, 1);
    assert.equal(report.systemChecker.requirements, 1);
    assert.equal(report.goldberg.files, 2);
    assert.ok(fs.existsSync(path.join(dataDir, "goldberg", "ColdClientLoader.ini")));

    const items = ach.getGameAchievements(db, "game-1");
    assert.equal(items.length, 2);
    const charmed = items.find(i => i.apiName === "CHARMED");
    assert.equal(charmed.name, "Charmed");
    assert.equal(charmed.description, "Acquire your first Charm");
    assert.equal(charmed.rarity, 76.6);
    assert.equal(charmed.points, 5);
    assert.equal(charmed.unlockedAt, new Date("2026-05-24T15:42:24.000Z").toISOString());
    assert.equal(charmed.unlockSource, "playnite");
    assert.equal(charmed.iconUnlocked, "msp-artwork://ach/game-1/CHARMED.png");
    assert.ok(fs.existsSync(path.join(dataDir, "achievement-icons", "game-1", "CHARMED.png")));
    const secret = items.find(i => i.apiName === "SECRET");
    assert.equal(secret.hidden, true);
    assert.equal(secret.unlockedAt, null);

    const hltb = JSON.parse(db.prepare("SELECT value FROM kv WHERE key = 'hltbUserStats'").get().value);
    assert.equal(hltb.login, "sweetpea");
    assert.equal(hltb.titles[0].currentSeconds, 7200);
    const profile = JSON.parse(db.prepare("SELECT value FROM kv WHERE key = 'systemProfile'").get().value);
    assert.equal(profile.name, "PC");
    assert.equal(profile.bench.cpu.Rank, 424);
    const req = JSON.parse(db.prepare("SELECT value FROM kv WHERE key = 'systemRequirements:game-1'").get().value);
    assert.equal(req.items.length, 1);
    assert.equal(req.items[0].minimum, true);
    assert.deepEqual(req.items[0].cpu, ["Intel Core i3"]);

    // idempotent re-run: no new unlocks, same counts
    const again = ext.importExtensions(db, root, { dataDir });
    assert.equal(again.achievements.unlocks, 0);
    assert.equal(again.achievements.definitions, 2);
    assert.deepEqual(ach.achievementCounts(db, "game-1"), { total: 2, unlocked: 1, pointsEarned: 5, pointsTotal: 5 });
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("playnite extensions: a folder without ExtensionsData is an honest error", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnext-empty-"));
  try {
    const db = openDatabase(path.join(tmp, "app.db"));
    assert.throws(() => ext.scanExtensions(db, tmp), /ExtensionsData/);
    db.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
