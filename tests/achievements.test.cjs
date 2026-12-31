const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ach = require("../electron/modules/core/achievements.js");
const { isInsideDir } = require("../electron/modules/core/prefixPaths.js");
const { openDatabase, SCHEMA_VERSION } = require("../electron/modules/core/msp-db.js");

const FIXTURE_HTML = `<html><body><script type="application/json" id="valve-ssr-data">${fs.readFileSync(
  path.join(__dirname, "fixtures", "steam-achievements-367520.json"),
  "utf8"
)}</script></body></html>`;

test("achievements: parseIni + appidFromIni (steam_emu AppId, OnlineFix RealAppId wins over fake 480)", () => {
  const emu = ach.parseIni("[Settings]\nAppId=1196590\nPlayerName=steamuser\n");
  assert.deepEqual(ach.appidFromIni(emu), { appid: "1196590", onlinefix: false });

  const onlinefix = ach.parseIni("[Main]\nRealAppId=284160\nFakeAppId=480\n");
  assert.deepEqual(ach.appidFromIni(onlinefix), { appid: "284160", onlinefix: true });

  const spacewar = ach.parseIni("[Settings]\nAppId=480\n");
  assert.equal(ach.appidFromIni(spacewar), null);
});

test("achievements: detectEmulator finds Goldberg, steam_emu, OnlineFix and nothing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-detect-"));
  try {
    // Goldberg: steam_settings/steam_appid.txt nested two levels down
    const goldberg = path.join(root, "goldberg", "Game", "Binaries");
    fs.mkdirSync(path.join(goldberg, "steam_settings"), { recursive: true });
    fs.writeFileSync(path.join(goldberg, "steam_settings", "steam_appid.txt"), "1175460\n");
    assert.deepEqual(ach.detectEmulator(path.join(root, "goldberg")), { appid: "1175460", emulator: "goldberg" });

    // steam_emu.ini at the game root
    const rune = path.join(root, "rune");
    fs.mkdirSync(rune, { recursive: true });
    fs.writeFileSync(path.join(rune, "steam_emu.ini"), "[Settings]\nAppId=1196590\n");
    assert.deepEqual(ach.detectEmulator(rune), { appid: "1196590", emulator: "steam_emu" });

    // OnlineFix pair: OnlineFix.ini RealAppId beats steam_emu.ini's fake id
    const of = path.join(root, "onlinefix");
    fs.mkdirSync(path.join(of, "Bin64"), { recursive: true });
    fs.writeFileSync(path.join(of, "Bin64", "steam_emu.ini"), "[Settings]\nAppId=480\n");
    fs.writeFileSync(path.join(of, "Bin64", "OnlineFix.ini"), "[Main]\nRealAppId=284160\nFakeAppId=480\n");
    assert.deepEqual(ach.detectEmulator(of), { appid: "284160", emulator: "onlinefix" });

    // Goldberg ColdClientLoader installed by "Prepare Goldberg launch" (ColdClientLoader.ini AppId)
    const ccl = path.join(root, "ccl");
    fs.mkdirSync(ccl, { recursive: true });
    fs.writeFileSync(
      path.join(ccl, "ColdClientLoader.ini"),
      "[SteamClient]\nExe=GoW.exe\nAppId=1593500\nSteamClient64Dll=steamclient64.dll\n"
    );
    assert.deepEqual(ach.detectEmulator(ccl), { appid: "1593500", emulator: "goldberg" });

    // plain folder → null
    const empty = path.join(root, "empty");
    fs.mkdirSync(empty, { recursive: true });
    assert.equal(ach.detectEmulator(empty), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: detectEmulator identifies RUNE/CODEX/EMPRESS/FLT markers and emulator support flags", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-emufam-"));
  try {
    const makeGame = (name, files) => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir, { recursive: true });
      for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), content);
      return dir;
    };
    // RUNE: steam_emu.ini banner + Valve original kept as steam_api.rne
    const rune = makeGame("rune", {
      "steam_emu.ini": "### -RUNE- ###\n### Game data is stored at %SystemDrive%\\Users\\Public\\Documents\\Steam\\RUNE\\2849080\n[Settings]\nAppId=2849080\nUserName=STEAMRIP\n",
      "steam_api.rne": "valve",
    });
    assert.deepEqual(ach.detectEmulator(rune), { appid: "2849080", emulator: "rune" });
    // the .rne marker alone still identifies RUNE and falls back to steam_appid.txt for the id
    const rneOnly = makeGame("rne", { "steam_api64.rne": "valve", "steam_appid.txt": "2849080" });
    assert.deepEqual(ach.detectEmulator(rneOnly), { appid: "2849080", emulator: "rune" });
    // CODEX + EMPRESS banners in steam_emu.ini
    const codex = makeGame("codex", { "steam_emu.ini": "### CODEX ###\n[Settings]\nAppId=1196590\n" });
    assert.deepEqual(ach.detectEmulator(codex), { appid: "1196590", emulator: "codex" });
    const empress = makeGame("empress", { "steam_emu.ini": "### EMPRESS ###\n[Settings]\nAppId=1091500\n" });
    assert.deepEqual(ach.detectEmulator(empress), { appid: "1091500", emulator: "empress" });
    // FLT is detected (unsupported) with its appid
    const flt = makeGame("flt", { "flt.ini": "[GameSettings]\nAppId=1593500\nUserName=STEAMRIP\n" });
    assert.deepEqual(ach.detectEmulator(flt), { appid: "1593500", emulator: "flt" });
    assert.equal(ach.emulatorInfo("flt").supported, false);
    // steam_settings folder without steam_appid.txt is still Goldberg; appid from steam_appid.txt beside it
    const gs = makeGame("gs", { "steam_appid.txt": "1175460" });
    fs.mkdirSync(path.join(gs, "steam_settings"), { recursive: true });
    assert.deepEqual(ach.detectEmulator(gs), { appid: "1175460", emulator: "goldberg" });
    // support table
    assert.deepEqual(ach.emulatorInfo("rune"), { id: "rune", label: "RUNE", supported: true });
    assert.deepEqual(ach.emulatorInfo("tenoke"), { id: "tenoke", label: "TENOKE", supported: true });
    assert.equal(ach.emulatorInfo("skidrow").supported, true);
    assert.equal(ach.emulatorInfo("mystery").supported, false);
    assert.equal(ach.emulatorInfo("mystery").label, "MYSTERY");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: stateFiles lists the Goldberg prefix path and native Linux paths", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-files-"));
  try {
    const prefix = path.join(root, "prefix");
    const driveC = path.join(prefix, "pfx", "drive_c");
    fs.mkdirSync(path.join(driveC, "users", "steamuser"), { recursive: true });
    fs.mkdirSync(path.join(driveC, "users", "bob"), { recursive: true });
    const files = ach.stateFiles({ prefix, home: root, appid: "1175460" });
    const paths = files.map(f => f.path);
    assert.ok(paths.includes(path.join(driveC, "users", "steamuser", "AppData", "Roaming", "Goldberg SteamEmu Saves", "1175460", "achievements.json")));
    assert.ok(paths.includes(path.join(driveC, "users", "bob", "AppData", "Roaming", "Goldberg SteamEmu Saves", "1175460", "achievements.json")));
    assert.ok(paths.includes(path.join(driveC, "users", "Public", "Documents", "Steam", "RUNE", "1175460", "achievements.ini")));
    // GSE (Goldberg fork) saves live under Roaming/GSE Saves — what the ColdClientLoader payload writes
    assert.ok(paths.includes(path.join(driveC, "users", "steamuser", "AppData", "Roaming", "GSE Saves", "1175460", "achievements.json")));
    assert.ok(paths.includes(path.join(root, ".config", "Goldberg SteamEmu Saves", "1175460", "achievements.json")));
    const kinds = new Map(files.map(f => [f.path, f.kind]));
    assert.equal(kinds.get(path.join(driveC, "users", "steamuser", "AppData", "Roaming", "Goldberg SteamEmu Saves", "1175460", "achievements.json")), "goldberg");
    // no appid → nothing appid-gated; only the appid-free candidates (LumaPlay's registry) remain
    assert.deepEqual(ach.stateFiles({ prefix, home: root, appid: "" }).filter(f => f.kind !== "lumaplay"), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: parseGoldbergJson handles the gse_fork format, ms timestamps and legacy shapes", () => {
  const parsed = ach.parseAchievementJson(
    JSON.stringify({
      CHARMED: { earned: true, earned_time: 1700000000 },
      LOCKED: { earned: false, earned_time: 0 },
      FUTURE: { earned: true, earned_time: 1700000000000 },
      OLD: { earned: true, earned_time: 123 },
    })
  );
  const byApi = Object.fromEntries(parsed.map(item => [item.apiName, item]));
  assert.equal(byApi.CHARMED.earned, true);
  assert.equal(byApi.CHARMED.unlockTime, 1700000000);
  assert.equal(byApi.LOCKED.earned, false);
  assert.equal(byApi.FUTURE.unlockTime, 1700000000, "milliseconds normalised to seconds");
  assert.equal(byApi.OLD.unlockTime, 0, "pre-2000 timestamps invalidated");

  const nested = ach.parseAchievementJson(JSON.stringify({ earned: { ACH_A: true, ACH_A_time: 1690000000 } }));
  assert.deepEqual(nested, [{ apiName: "ACH_A", earned: true, unlockTime: 1690000000 }]);
});

test("achievements: RUNE achievements.ini parses per-achievement sections and ignores the Count index", () => {
  const text = [
    "[FIELD_TRIP_RUINER]",
    "Achieved=1",
    "CurProgress=0",
    "MaxProgress=0",
    "UnlockTime=1798073074",
    "",
    "[LEARNING_THE_ROPES]",
    "Achieved=1",
    "CurProgress=0",
    "MaxProgress=0",
    "UnlockTime=1798073158",
    "",
    "[SteamAchievements]",
    "00000=TIPPING_THE_SCALES",
    "00001=FIELD_TRIP_RUINER",
    "00002=LEARNING_THE_ROPES",
    "Count=3",
    "",
    "[LOCKED_ONE]",
    "Achieved=0",
    "UnlockTime=0",
    "",
  ].join("\r\n");
  const parsed = ach.parseRuneAchievements(text);
  const byApi = Object.fromEntries(parsed.map(item => [item.apiName, item]));
  assert.deepEqual(parsed.map(p => p.apiName).sort(), ["FIELD_TRIP_RUINER", "LEARNING_THE_ROPES", "LOCKED_ONE"]);
  assert.equal(byApi.FIELD_TRIP_RUINER.earned, true);
  assert.equal(byApi.FIELD_TRIP_RUINER.unlockTime, 1798073074);
  assert.equal(byApi.LEARNING_THE_ROPES.unlockTime, 1798073158);
  assert.equal(byApi.LOCKED_ONE.earned, false);
  assert.equal(byApi.Count, undefined, "Count index is never an achievement");
  // parseAchievementIni routes RUNE files through the same parser
  assert.equal(ach.parseAchievementIni(text).length, 3);
  // a RUNE file with only the index block yields no fake achievements
  assert.deepEqual(ach.parseAchievementIni("[SteamAchievements]\r\n00000=A\r\nCount=1\r\n"), []);
});

test("achievements: parseAchievementIni reads [Achievements] + [AchievementsUnlockTimes]", () => {
  const ini = "[Achievements]\nACH_1=1\nACH_2=0\n[AchievementsUnlockTimes]\nACH_1=1700000000\n";
  const parsed = ach.parseAchievementIni(ini);
  const byApi = Object.fromEntries(parsed.map(item => [item.apiName, item]));
  assert.equal(byApi.ACH_1.earned, true);
  assert.equal(byApi.ACH_1.unlockTime, 1700000000);
  assert.equal(byApi.ACH_2.earned, false);
});

test("achievements: parseStateFile reads real files from disk (json and ini)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-parse-"));
  try {
    const jsonPath = path.join(root, "achievements.json");
    fs.writeFileSync(jsonPath, JSON.stringify({ WON: { earned: true, earned_time: 1700000100 } }));
    assert.deepEqual(ach.parseStateFile(jsonPath), [{ apiName: "WON", earned: true, unlockTime: 1700000100 }]);

    const iniPath = path.join(root, "achievements.ini");
    fs.writeFileSync(iniPath, "[Achievements]\nFIRST=1\n[AchievementsUnlockTimes]\nFIRST=1700000200\n");
    assert.deepEqual(ach.parseStateFile(iniPath), [{ apiName: "FIRST", earned: true, unlockTime: 1700000200 }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: parseSteamSchemaHtml extracts names, icons, hidden flags and rarity from the Steam page", () => {
  const parsed = ach.parseSteamSchemaHtml(FIXTURE_HTML);
  assert.ok(parsed, "schema parsed");
  assert.equal(parsed.appid, "367520");
  assert.equal(parsed.achievements.length, 63);
  const charmed = parsed.achievements.find(a => a.apiName === "CHARMED");
  assert.equal(charmed.name, "Charmed");
  assert.equal(charmed.description, "Acquire your first Charm");
  assert.equal(charmed.hidden, 0);
  assert.match(charmed.iconUnlocked, /^https:\/\/shared\.akamai\.steamstatic\.com\/community_assets\/images\/apps\/367520\/[a-f0-9]+\.jpg$/);
  assert.ok(charmed.rarity > 70 && charmed.rarity < 80, `rarity ${charmed.rarity}`);
  const hidden = parsed.achievements.find(a => a.hidden === 1);
  assert.ok(hidden, "has hidden achievements");
  assert.equal(ach.parseSteamSchemaHtml("<html>no data</html>"), null);
});

test("achievements: TENOKE detection, state file and user_stats.ini parser", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-tenoke-"));
  try {
    fs.writeFileSync(
      path.join(root, "tenoke.ini"),
      "[TENOKE]\n# appid\nid = 4259190 # Kingdom Rush 6: Genesis TD\nuser = \"AnkerGames\"\naccount = 0x1234\naccount_type = 1\n"
    );
    assert.deepEqual(ach.parseTenokeIni(fs.readFileSync(path.join(root, "tenoke.ini"), "utf8")), {
      appid: "4259190",
      account: "0x1234",
      accountType: 1,
      user: "AnkerGames",
    });
    assert.deepEqual(ach.detectEmulator(root), { appid: "4259190", emulator: "tenoke" });

    const stats = [
      "# achievement 'time' field is UTC Unix epoch (seconds)",
      "[STATS]",
      "",
      "[ACHIEVEMENTS]",
      '"coward_spies" = {unlocked = true, time = 1798070994, unlocked_at_iso = "2026-12-24T00:09:54Z"}',
      '"not_yet" = {unlocked = false, time = 0}',
      "",
    ].join("\r\n");
    fs.mkdirSync(path.join(root, "SteamData"), { recursive: true });
    fs.writeFileSync(path.join(root, "SteamData", "user_stats.ini"), stats);
    assert.deepEqual(ach.parseTenokeStats(stats), [
      { apiName: "coward_spies", earned: true, unlockTime: 1798070994 },
      { apiName: "not_yet", earned: false, unlockTime: 0 },
    ]);
    const files = ach.stateFiles({ prefix: "", home: "", appid: "4259190", gameDir: root });
    assert.deepEqual(files, [{ path: path.join(root, "SteamData", "user_stats.ini"), kind: "tenoke" }]);
    const parsed = ach.parseStateFile(files[0].path);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].earned, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: TENOKE lowercase api names map onto the canonical schema row (no duplicate)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-tenoke-db-"));
  try {
    const db = openDatabase(path.join(root, "test.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g2", "Kingdom Rush", "kingdom rush", now, now);
    ach.upsertDefinitions(db, "g2", [
      { apiName: "COWARD_SPIES", name: "COW-ARD SPIES", description: "", hidden: 0, sortOrder: 0 },
      { apiName: "DOC_IM_FROM_THE_FUTURE", name: "DOC, I'M FROM THE FUTURE", description: "", hidden: 0, sortOrder: 1 },
    ]);
    const fresh = ach.recordUnlocks(
      db,
      "g2",
      [{ apiName: "coward_spies", earned: true, unlockTime: 1798070994 }],
      "tenoke"
    );
    assert.deepEqual(fresh.map(f => f.apiName), ["COWARD_SPIES"]);
    const rows = ach.getGameAchievements(db, "g2");
    assert.equal(rows.length, 2, "no lowercase duplicate row");
    assert.equal(rows.find(r => r.apiName === "COWARD_SPIES").unlockedAt, new Date(1798070994 * 1000).toISOString());
    assert.equal(rows.find(r => r.apiName === "COWARD_SPIES").unlockSource, "tenoke");
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: lowercase unlock-only rows merge into later official Steam definitions", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-merge-"));
  try {
    const db = openDatabase(path.join(root, "test.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g3", "Kingdom Rush 6", "kingdom rush 6", now, now);
    // Watcher runs before the official schema: two TENOKE unlocks become ghost rows.
    const fresh = ach.recordUnlocks(db, "g3", [
      { apiName: "doc_im_from_the_future", earned: true, unlockTime: 1792450884 },
      { apiName: "checkmate", earned: true, unlockTime: 1792451245 },
    ], "tenoke");
    assert.equal(fresh.length, 2);
    assert.equal(ach.getGameAchievements(db, "g3").length, 2);
    // Official schema arrives with canonical uppercase names plus a locked third achievement.
    ach.upsertDefinitions(db, "g3", [
      { apiName: "DOC_IM_FROM_THE_FUTURE", name: "DOC, I'M FROM THE FUTURE", description: "Tutorial", hidden: 0, sortOrder: 0 },
      { apiName: "CHECKMATE", name: "CHECKMATE!", description: "Chess", hidden: 0, sortOrder: 1 },
      { apiName: "MY_CABBAGES", name: "MY CABBAGES!", description: "Cart", hidden: 0, sortOrder: 2 },
    ], "steam");
    const rows = ach.getGameAchievements(db, "g3");
    assert.equal(rows.length, 3, "ghosts merged into canonical definitions (no duplicates)");
    const doc = rows.find(r => r.apiName === "DOC_IM_FROM_THE_FUTURE");
    assert.equal(doc.name, "DOC, I'M FROM THE FUTURE");
    assert.ok(doc.unlockedAt, "unlock carried onto the official row");
    assert.equal(doc.unlockSource, "tenoke");
    assert.equal(doc.origin, "steam");
    assert.equal(rows.find(r => r.apiName === "MY_CABBAGES").unlockedAt, null);
    assert.deepEqual(ach.achievementCounts(db, "g3"), { total: 3, unlocked: 2, pointsEarned: 0, pointsTotal: 0 });
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: DB repo records definitions, unlocks (fresh only) and hub summary", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-db-"));
  try {
    const db = openDatabase(path.join(root, "test.db"));
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g1", "RealQuest", "realquest", now, now);

    // unlock arrives before metadata exists
    const first = ach.recordUnlocks(db, "g1", [{ apiName: "ACH_1", earned: true, unlockTime: 1700000000 }], "goldberg");
    assert.equal(first.length, 1);
    assert.equal(first[0].unlockedAt, new Date(1700000000 * 1000).toISOString());

    // metadata upsert fills the name without clearing unlocked_at
    ach.upsertDefinitions(db, "g1", [
      { apiName: "ACH_1", name: "Your Lucky Day", description: "Learn the ropes", hidden: 0, iconLocked: "l.jpg", iconUnlocked: "u.jpg", rarity: 80.6, sortOrder: 0 },
      { apiName: "ACH_2", name: "Second", description: "Do more", hidden: 1, iconLocked: "l2.jpg", iconUnlocked: "u2.jpg", rarity: 3.2, sortOrder: 1 },
    ], "steam");
    const items = ach.getGameAchievements(db, "g1");
    assert.equal(items.length, 2);
    const one = items.find(i => i.apiName === "ACH_1");
    assert.equal(one.name, "Your Lucky Day");
    assert.equal(one.unlockedAt, new Date(1700000000 * 1000).toISOString());
    assert.equal(one.unlockSource, "goldberg");
    assert.equal(items.find(i => i.apiName === "ACH_2").unlockedAt, null);
    assert.equal(items.find(i => i.apiName === "ACH_2").hidden, true);

    // re-reading the same file adds nothing; a new unlock is reported once
    assert.equal(ach.recordUnlocks(db, "g1", [{ apiName: "ACH_1", earned: true, unlockTime: 1700000000 }], "goldberg").length, 0);
    assert.equal(ach.recordUnlocks(db, "g1", [{ apiName: "ACH_2", earned: true, unlockTime: 1700000300 }], "goldberg").length, 1);
    // state from another game/appid must not append ghost rows once definitions exist
    assert.equal(ach.recordUnlocks(db, "g1", [{ apiName: "foreign_ach", earned: true, unlockTime: 1700000400 }], "tenoke").length, 0);
    assert.deepEqual(ach.achievementCounts(db, "g1"), { total: 2, unlocked: 2, pointsEarned: 0, pointsTotal: 0 });

    db.prepare("UPDATE games SET playtime_seconds = 7260 WHERE id = 'g1'").run();
    const hub = ach.hubSummary(db);
    assert.equal(hub.length, 1);
    assert.equal(hub[0].name, "RealQuest");
    assert.equal(hub[0].total, 2);
    assert.equal(hub[0].unlocked, 2);
    assert.equal(hub[0].playtimeSeconds, 7260);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: stateFiles finds OnlineFix's mixed-case Achievements.ini on Linux", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-onlinefix-"));
  try {
    const prefix = path.join(root, "prefix");
    const driveC = path.join(prefix, "pfx", "drive_c");
    const stats = path.join(driveC, "users", "Public", "Documents", "OnlineFix", "4001890", "Stats");
    fs.mkdirSync(stats, { recursive: true });
    const stateFile = path.join(stats, "Achievements.ini");
    fs.writeFileSync(stateFile, "[A01_FirstCreature]\r\nachieved=true\r\ntimestamp=1798152875\r\n");
    const files = ach.stateFiles({ prefix, home: root, appid: "4001890" });
    const onlinefix = files.find(file => file.kind === "onlinefix");
    assert.equal(onlinefix.path.toLowerCase(), stateFile.toLowerCase());
    if (process.platform === "linux") assert.equal(onlinefix.path, stateFile, "real casing on case-sensitive filesystems");
    assert.ok(fs.existsSync(onlinefix.path), "candidate path exists with its real casing");
    assert.deepEqual(ach.parseStateFile(onlinefix.path), [
      { apiName: "A01_FirstCreature", earned: true, unlockTime: 1798152875 },
    ]);
    const missing = ach.stateFiles({ prefix, home: root, appid: "999" });
    const missingOnlineFix = missing.find(file => file.kind === "onlinefix");
    assert.equal(
      missingOnlineFix.path,
      path.join(driveC, "users", "Public", "Documents", "OnlineFix", "999", "Stats", "achievements.ini"),
      "a missing state file falls back to the raw lowercase candidate"
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: parseAchievementIni reads OnlineFix per-achievement sections", () => {
  const parsed = ach.parseAchievementIni(
    "[A01_FirstCreature]\r\nachieved=true\r\ntimestamp=1798152875\r\n\r\n[A02_Seagull]\r\nachieved=false\r\ntimestamp=0\r\n"
  );
  assert.deepEqual(parsed, [
    { apiName: "A01_FirstCreature", earned: true, unlockTime: 1798152875 },
    { apiName: "A02_Seagull", earned: false, unlockTime: 0 },
  ]);
});

test("achievements: parseAchievementIni merges legacy and per-achievement sections; timestamp-only counts as earned", () => {
  const mixed = ach.parseAchievementIni(
    "[Achievements]\r\nLEGACY=1\r\n[A01_FirstCreature]\r\nachieved=true\r\ntimestamp=1798152875\r\n[A02_OnlyTime]\r\ntimestamp=1798152900\r\n[A03_ExplicitNo]\r\nachieved=false\r\ntimestamp=1798152950\r\n[A04_UnknownFlag]\r\nachieved=maybe\r\ntimestamp=1798152960\r\n"
  );
  const byApi = Object.fromEntries(mixed.map(item => [item.apiName, item]));
  assert.equal(byApi.LEGACY.earned, true);
  assert.equal(byApi.A01_FirstCreature.earned, true);
  assert.equal(byApi.A02_OnlyTime.earned, true, "a positive timestamp alone means earned");
  assert.equal(byApi.A03_ExplicitNo.earned, false, "explicit achieved=false stays locked");
  assert.equal(byApi.A04_UnknownFlag.earned, false, "an unrecognized explicit flag stays locked");
  const rune = ach.parseAchievementIni(
    "[SteamAchievements]\r\n00000=A01_FirstCreature\r\nCount=1\r\n[A01_FirstCreature]\r\nAchieved=1\r\nUnlockTime=1798152875\r\n"
  );
  assert.deepEqual(rune, [{ apiName: "A01_FirstCreature", earned: true, unlockTime: 1798152875 }], "the SteamAchievements index is skipped");
});

test("achievements: Goldberg Uplay R2 — detects upc_r2.ini, reads UplayEmu saves, maps numeric ids to the Steam schema", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-uplay-"));
  try {
    const game = path.join(root, "game");
    fs.mkdirSync(game, { recursive: true });
    fs.writeFileSync(path.join(game, "upc_r2.ini"), "[Settings]\nUsername = STEAMRIP\nAchievements = 1\n");
    assert.deepEqual(ach.detectEmulator(game), { appid: "", emulator: "uplay_r2" });
    assert.deepEqual(ach.emulatorInfo("uplay_r2"), { id: "uplay_r2", label: "Goldberg Uplay R2", supported: true });

    const saves = path.join(
      root,
      "prefix",
      "pfx",
      "drive_c",
      "users",
      "steamuser",
      "AppData",
      "Roaming",
      "Goldberg UplayEmu Saves",
      "66088"
    );
    fs.mkdirSync(saves, { recursive: true });
    const stateFile = path.join(saves, "achievements.json");
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        "23": { description: "Get a tour of Havana", displayName: "Lively Havana", earned: 1, earned_time: 1798215172 },
        "4": { description: "Fill all slots", displayName: "Dilettante", earned: 0 },
      })
    );
    const files = ach.stateFiles({ prefix: path.join(root, "prefix"), home: root, appid: "3751950", gameDir: game });
    const hit = files.find(f => f.path === stateFile);
    assert.ok(hit, "UplayEmu saves file is listed for the prefix");
    assert.equal(hit.kind, "uplay_r2");
    // a Ubisoft-only folder has no Steam appid — the UplayEmu saves must still be found
    const noAppid = ach.stateFiles({ prefix: path.join(root, "prefix"), home: root, appid: "", gameDir: game });
    assert.deepEqual(noAppid.filter(f => f.kind === "uplay_r2").map(f => [f.path, f.kind]), [[stateFile, "uplay_r2"]]);
    const states = ach.parseStateFile(stateFile);
    assert.deepEqual(states.map(s => [s.apiName, s.earned]), [
      ["4", false],
      ["23", true],
    ]);

    const db = openDatabase(path.join(root, "test.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g3", "AC Black Flag", "ac black flag", now, now);
    ach.upsertDefinitions(db, "g3", [
      { apiName: "ACObsidian_Ach_4", name: "Dilettante", description: "", hidden: 0, sortOrder: 0 },
      { apiName: "ACObsidian_Ach_23", name: "Lively Havana", description: "", hidden: 0, sortOrder: 1 },
      { apiName: "ACObsidian_Ach_123", name: "Other", description: "", hidden: 0, sortOrder: 2 },
    ]);
    const fresh = ach.recordUnlocks(db, "g3", states, "uplay_r2");
    assert.deepEqual(fresh.map(f => f.apiName), ["ACObsidian_Ach_23"], "numeric id maps to the _23 schema row, not _123");
    const row = ach.getGameAchievements(db, "g3").find(r => r.apiName === "ACObsidian_Ach_23");
    assert.equal(row.unlockedAt, new Date(1798215172 * 1000).toISOString());
    assert.equal(row.unlockSource, "uplay_r2");
    // an unmatched numeric id never creates a ghost row named "99"
    const unknown = ach.recordUnlocks(db, "g3", [{ apiName: "99", earned: true, unlockTime: 0 }], "uplay_r2");
    assert.equal(unknown.length, 0);
    assert.equal(ach.getGameAchievements(db, "g3").length, 3);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: reads SKIDROW, ALI213, RLD!/3DM and LumaPlay state formats", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-formats-"));
  try {
    const write = (name, body) => {
      const file = path.join(root, name);
      fs.writeFileSync(file, body);
      return file;
    };
    // SKIDROW: achieve.dat is an INI with the achievement map under [ACHIEVE_DATA]
    assert.deepEqual(
      ach.parseStateFile(write("achieve.dat", "[ACHIEVE_DATA]\r\nACH_1=1\r\nACH_2=0\r\n")).map(s => [s.apiName, s.earned]),
      [["ACH_1", true]]
    );
    // ALI213: per-achievement sections with HaveAchieved / HaveAchievedTime
    assert.deepEqual(
      ach.parseStateFile(write("ali213.ini", "[ACH_2]\nHaveAchieved=1\nHaveAchievedTime=1700000000\n")).map(s => [s.apiName, s.earned, s.unlockTime]),
      [["ACH_2", true, 1700000000]]
    );
    // RELOADED: state and time are 5-byte little-endian hex blobs (0x6553F100 = 1700000000)
    assert.equal(ach.decodeRldBlob("00f1536500"), 1700000000);
    assert.deepEqual(
      ach.parseStateFile(write("achiev.ini", "[ACH_3]\nState=0100000000\nTime=00f1536500\n")).map(s => [s.apiName, s.earned, s.unlockTime]),
      [["ACH_3", true, 1700000000]]
    );
    // 3DM: [State] holds "0101" flags and [Time] the blobs, keyed by api name
    assert.deepEqual(
      ach.parseStateFile(write("3dm.ini", "[State]\nACH_4=0101\nACH_5=0000\n[Time]\nACH_4=00f1536500\n")).map(s => [s.apiName, s.earned, s.unlockTime]),
      [["ACH_4", true, 1700000000], ["ACH_5", false, 0]]
    );
    // LumaPlay: Wine user.reg bucket HKCU\Software\LumaPlay\<account>\<uplayId>\Achievements, ACH_<N> dwords
    const reg = write(
      "user.reg",
      [
        "WINE REGISTRY Version 2",
        "[Software\\\\LumaPlay\\\\abc123\\\\4120\\\\Achievements] 1766000000",
        '"ACH_7"=dword:00000001',
        '"ACH_8"=dword:00000000',
        '"ACH_7_Report"=dword:00000001',
        "[Software\\\\LumaPlay\\\\abc123\\\\4120\\\\Other] 1766000000",
        '"ACH_9"=dword:00000001',
      ].join("\r\n")
    );
    assert.deepEqual(ach.parseLumaPlayRegistry(fs.readFileSync(reg, "utf8")), [
      { apiName: "ACH_7", earned: true, unlockTime: 0 },
    ]);
    assert.deepEqual(ach.parseStateFile(reg).map(s => s.apiName), ["ACH_7"]);

    // ACH_<N> keys map onto the _N schema row like Goldberg's bare numeric ids
    const db = openDatabase(path.join(root, "test.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g4", "Rayman Legends", "rayman legends", now, now);
    ach.upsertDefinitions(db, "g4", [
      { apiName: "RaymanLegends_Ach_7", name: "Dreamer", description: "", hidden: 0, sortOrder: 0 },
      { apiName: "RaymanLegends_Ach_8", name: "Teensy", description: "", hidden: 0, sortOrder: 1 },
    ]);
    const fresh = ach.recordUnlocks(db, "g4", [{ apiName: "ACH_7", earned: true, unlockTime: 0 }], "lumaplay");
    assert.deepEqual(fresh.map(f => f.apiName), ["RaymanLegends_Ach_7"]);
    assert.equal(ach.getGameAchievements(db, "g4").find(r => r.apiName === "RaymanLegends_Ach_7").unlockSource, "lumaplay");
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: stateFiles lists CPY/RELOADED/EMPRESS/R1 paths and scopes UplayEmu folders by name", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-extra-"));
  try {
    const prefix = path.join(root, "prefix");
    const driveC = path.join(prefix, "pfx", "drive_c");
    const appdata = path.join(driveC, "users", "steamuser", "AppData", "Roaming");
    const mk = file => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "{}\n");
      return file;
    };
    const cpy = mk(path.join(driveC, "users", "Public", "Documents", "Steam", "CPY", "1716740", "achievements.ini"));
    const rld = mk(path.join(driveC, "users", "Public", "Documents", "Steam", "RLD!", "1716740", "achiev.ini"));
    const empress = mk(path.join(driveC, "users", "Public", "Documents", "EMPRESS", "1716740", "achievements.json"));
    const r1 = mk(path.join(appdata, "R1 UplayEmu Saves", "4120", "achievements.json"));
    const mine = path.join(appdata, "Goldberg UplayEmu Saves", "66088", "achievements.json");
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.writeFileSync(mine, JSON.stringify({ "23": { displayName: "Lively Havana", earned: 1 } }));
    const other = path.join(appdata, "Goldberg UplayEmu Saves", "999", "achievements.json");
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.writeFileSync(other, JSON.stringify({ "1": { displayName: "Another Game", earned: 1 } }));

    const files = ach.stateFiles({ prefix, home: root, appid: "1716740", gameDir: "" });
    const paths = new Map(files.map(f => [f.path, f.kind]));
    assert.equal(paths.get(cpy), "cpy");
    assert.equal(paths.get(rld), "reloaded");
    assert.equal(paths.get(empress), "empress");
    assert.equal(paths.get(r1), "uplay_r1");

    // the Uplay folder is chosen by matching its achievement names, never another Ubisoft game's
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Lively Havana", "Dilettante"] }), ["66088"]);
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Nothing In Common"] }), []);
    const scoped = ach.stateFiles({ prefix, home: root, appid: "1716740", gameDir: "", uplayDirs: ["66088"] }).filter(f => f.kind === "uplay_r2");
    assert.ok(scoped.length > 0);
    assert.ok(scoped.every(f => f.path.includes("/66088/")), "only the matched Uplay folder is read");
    assert.ok(scoped.some(f => f.path === mine));
    const none = ach.stateFiles({ prefix, home: root, appid: "1716740", gameDir: "", uplayDirs: [] }).filter(f => f.kind === "uplay_r2");
    assert.deepEqual(none, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: detectEmulator is case-insensitive on config names and finds Uplay R1 emulators", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-detect2-"));
  try {
    const mixed = path.join(root, "mixed");
    fs.mkdirSync(mixed, { recursive: true });
    fs.writeFileSync(path.join(mixed, "Steam_emu.ini"), "[Settings]\nAppId=1196590\n");
    assert.deepEqual(ach.detectEmulator(mixed), { appid: "1196590", emulator: "steam_emu" });

    // LumaPlay ships uplay_r1_loader.dll too — LumaPlay must win so its registry state is read
    const luma = path.join(root, "luma");
    fs.mkdirSync(luma, { recursive: true });
    fs.writeFileSync(path.join(luma, "LumaPlay.ini"), "[LumaPlay]\n");
    fs.writeFileSync(path.join(luma, "uplay_r1_loader.dll"), "");
    assert.deepEqual(ach.detectEmulator(luma), { appid: "", emulator: "lumaplay" });

    const r1 = path.join(root, "r1");
    fs.mkdirSync(r1, { recursive: true });
    fs.writeFileSync(path.join(r1, "uplay_r1_loader.dll"), "MZ ... mini_uplay ... R1 UplayEmu Saves ...");
    assert.deepEqual(ach.detectEmulator(r1), { appid: "", emulator: "uplay_r1" });

    // the genuine Ubisoft R1 loader carries none of those markers — not an emulator
    const genuine = path.join(root, "genuine");
    fs.mkdirSync(genuine, { recursive: true });
    fs.writeFileSync(path.join(genuine, "uplay_r1_loader.dll"), "MZ Ubisoft loader, official");
    assert.equal(ach.detectEmulator(genuine), null);

    // RELOADED Uplay R1 (Orbit) emulator: orbit_api.ini beside a forwarder-only uplay_r1_loader64.dll
    const orbit = path.join(root, "orbit");
    const orbitBin = path.join(orbit, "bin");
    fs.mkdirSync(orbitBin, { recursive: true });
    fs.writeFileSync(
      path.join(orbitBin, "orbit_api.ini"),
      "[Orbit]\nGameId = 420\nFlags = 137\n\n[Settings]\nUserName =AnkerGames\n"
    );
    fs.writeFileSync(path.join(orbitBin, "uplay_r1_loader64.dll"), "MZ Ubisoft forwarder");
    assert.deepEqual(ach.detectEmulator(orbit, [orbitBin]), { appid: "", emulator: "uplay_orbit" });
    assert.deepEqual(ach.emulatorInfo("uplay_orbit"), {
      id: "uplay_orbit",
      label: "RELOADED Uplay (Orbit)",
      supported: false,
    });
    // a trackable family in the same folder still wins over Orbit (which cannot record unlocks)
    fs.writeFileSync(path.join(orbitBin, "steam_emu.ini"), "[Settings]\nAppId=298110\n");
    assert.deepEqual(ach.detectEmulator(orbit, [orbitBin]), { appid: "298110", emulator: "steam_emu" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: LumaPlay registry is only read for LumaPlay games, UplayEmu folders also match by numeric id", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-luma-"));
  try {
    const prefix = path.join(root, "prefix");
    const driveC = path.join(prefix, "pfx", "drive_c");
    fs.mkdirSync(path.join(driveC, "users", "steamuser"), { recursive: true });
    fs.writeFileSync(path.join(prefix, "user.reg"), "[Software\\\\LumaPlay\\\\acc\\\\4120\\\\Achievements] 1\r\n\"ACH_3\"=dword:00000001\r\n");
    const save = path.join(driveC, "users", "steamuser", "AppData", "Roaming", "Goldberg UplayEmu Saves", "777", "achievements.json");
    fs.mkdirSync(path.dirname(save), { recursive: true });
    fs.writeFileSync(save, JSON.stringify({ "3": { displayName: "Some Name", earned: 0 } }));

    const asLuma = ach.stateFiles({ prefix, home: root, appid: "1234", emulator: "lumaplay" }).filter(f => f.kind === "lumaplay");
    assert.ok(asLuma.some(f => f.path === path.join(prefix, "user.reg")), "LumaPlay game reads the registry");
    const asGoldberg = ach.stateFiles({ prefix, home: root, appid: "1234", emulator: "goldberg" }).filter(f => f.kind === "lumaplay");
    assert.deepEqual(asGoldberg, [], "other emulators sharing the prefix never read LumaPlay state");
    // an id match alone selects the Uplay folder even when the display name differs
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Different Name"], ids: ["3"] }), ["777"]);
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Different Name"], ids: ["4"] }), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: a 10-digit decimal unlock time is not mistaken for a RELOADED hex blob", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-dec-"));
  try {
    const file = path.join(root, "achievements.ini");
    // 1767225600 reversed as bytes would land in 2000..2100 (1445095191) — decimal must win
    fs.writeFileSync(file, "[ACH_1]\nAchieved=1\nUnlockTime=1767225600\n");
    assert.deepEqual(ach.parseStateFile(file), [{ apiName: "ACH_1", earned: true, unlockTime: 1767225600 }]);
    // a genuine blob (with hex letters) still decodes
    fs.writeFileSync(file, "[ACH_2]\nState=0100000000\nTime=00f1536500\n");
    assert.deepEqual(ach.parseStateFile(file), [{ apiName: "ACH_2", earned: true, unlockTime: 1700000000 }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: an all-digit RELOADED time blob still decodes when the decimal reading is impossible", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-blob2-"));
  try {
    const file = path.join(root, "achiev.ini");
    // "4040306000" is a 5-byte blob (2021-02-19); read as decimal it would be 2098 → blob wins
    fs.writeFileSync(file, "[ACH_1]\nTime=4040306000\n");
    assert.deepEqual(ach.parseStateFile(file), [{ apiName: "ACH_1", earned: true, unlockTime: 1613774912 }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: Uplay folder ranking favours a display-name match, breaking ties on id coverage", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-rank-"));
  try {
    const prefix = path.join(root, "prefix");
    const appdata = path.join(prefix, "pfx", "drive_c", "users", "steamuser", "AppData", "Roaming");
    const put = (id, map) => {
      const file = path.join(appdata, "Goldberg UplayEmu Saves", id, "achievements.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(map));
    };
    // 111: one shared display name, none of the ids
    put("111", { "900": { displayName: "Shared Name", earned: 0 } });
    // 222: the game's ids 1..4 under generic names + one shared name
    put("222", {
      "1": { displayName: "Other", earned: 0 },
      "2": { displayName: "Other", earned: 0 },
      "3": { displayName: "Other", earned: 0 },
      "4": { displayName: "Shared Name", earned: 0 },
    });
    // 444: a unique name only; 555: id-only folder covering ids 1..5
    put("444", { "900": { displayName: "Unique Name", earned: 0 } });
    put("555", {
      "1": { displayName: "Nope", earned: 0 },
      "2": { displayName: "Nope", earned: 0 },
      "3": { displayName: "Nope", earned: 0 },
      "4": { displayName: "Nope", earned: 0 },
      "5": { displayName: "Nope", earned: 0 },
    });
    // among name-matched folders the one holding more of the game's ids wins
    assert.deepEqual(
      ach.uplaySaveDirs({ prefix, names: ["Shared Name", "Gone", "Other"], ids: ["1", "2", "3", "4", "5"] }),
      ["222"]
    );
    // a name match beats an id-only folder even when that folder covers every id
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Unique Name"], ids: ["1", "2", "3", "4", "5"] }), ["444"]);
    // no name match anywhere → the folder covering the most ids (≥ half) is used
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Gone"], ids: ["1", "2", "3", "4", "5"] }), ["555"]);
    assert.deepEqual(ach.uplaySaveDirs({ prefix, names: ["Gone"], ids: ["7"] }), []);
    // names only: either name match is acceptable (ties resolve by directory order)
    assert.ok(["111", "222"].includes(ach.uplaySaveDirs({ prefix, names: ["Shared Name"] })[0]));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: mergeSteamLocal skips the upsert when the local state is already stored, and still records new unlocks", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-local-"));
  try {
    const db = openDatabase(path.join(root, "test.db"));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO games (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("g-steam", "Local Game", "local game", now, now);
    const local = {
      achievements: [
        { achID: "ACH_ONE", message: "First", description: "First one", achieved: true, unlockTime: 1700000000 },
        { achID: "ACH_TWO", message: "Second", description: "Second one", achieved: false, unlockTime: 0 },
      ],
    };
    const first = ach.mergeSteamLocal(db, "g-steam", local);
    assert.equal(first.defs, 2);
    assert.equal(first.unlocked, 1);
    // The owned fold re-runs on every refresh/startup: unchanged state must not re-upsert 8k rows.
    const second = ach.mergeSteamLocal(db, "g-steam", local);
    assert.equal(second.defs, 0, "a synced local schema is skipped");
    // A new unlock is not skipped: the signature check fails and recordUnlocks stores it.
    const grown = { achievements: local.achievements.map(a => (a.achID === "ACH_TWO" ? { ...a, achieved: true, unlockTime: 1700000500 } : a)) };
    const third = ach.mergeSteamLocal(db, "g-steam", grown);
    assert.equal(third.unlocked, 1, "the new unlock lands");
    const unlocked = ach.getGameAchievements(db, "g-steam").filter(a => a.unlockedAt).map(a => a.apiName).sort();
    assert.deepEqual(unlocked, ["ACH_ONE", "ACH_TWO"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("prefixPaths: isInsideDir is segment-based and strict when allowSame is off", () => {
  const strict = { allowSame: false };
  assert.equal(isInsideDir("/g/Game", "/g/Game/OakGame/Binaries/Win64", strict), true);
  assert.equal(isInsideDir("/g/Game", "/g/Game/OakGame/Binaries/Win64"), true);
  assert.equal(isInsideDir("/g/Game", "/g/Game"), true);
  assert.equal(isInsideDir("/g/Game", "/g/Game", strict), false);
  assert.equal(isInsideDir("/g/Game", "/g/Game/..cache", strict), true);
  assert.equal(isInsideDir("/g/Game", "/g/Game2", strict), false);
  assert.equal(isInsideDir("/g/Game", "/g/Game/../Other", strict), false);
  assert.equal(isInsideDir("/g/Game", "", strict), false);
});

test("achievements: detectEmulator finds RUNE markers inside a UE Steamworks tree", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-uerune-"));
  try {
    const game = path.join(root, "Atomic Heart");
    const sw = path.join(game, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv151", "Win64");
    const exeDir = path.join(game, "AtomicHeart", "Binaries", "Win64");
    fs.mkdirSync(sw, { recursive: true });
    fs.mkdirSync(exeDir, { recursive: true });
    fs.writeFileSync(path.join(sw, "steam_api64.rne"), "MZ");
    fs.writeFileSync(path.join(sw, "steam_emu.ini"), "### = -RUNE- =\n[Settings]\nAppId=668580\n");
    fs.writeFileSync(path.join(exeDir, "AtomicHeart-Win64-Shipping.exe"), "MZ");
    assert.deepEqual(ach.detectEmulator(game), { appid: "668580", emulator: "rune" });
    assert.deepEqual(ach.detectEmulator(exeDir), { appid: "668580", emulator: "rune" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: emulator override round-trips through kv and validates its fields", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ov-"));
  const db = openDatabase(path.join(root, "test.db"));
  try {
    const gid = "game-1";
    const stateFile = path.join(root, "state.ini");
    fs.writeFileSync(stateFile, "[Achievements]\n");
    assert.equal(ach.readEmulatorOverride(db, gid), null);
    const saved = ach.writeEmulatorOverride(db, gid, { emulator: "RUNE", appid: " 668580 ", statePath: ` ${stateFile} ` });
    assert.deepEqual(saved, { emulator: "rune", appid: "668580", statePath: stateFile });
    assert.deepEqual(ach.readEmulatorOverride(db, gid), { ...saved, prevBinding: "" });
    // ~/ is expanded before saving; non-file paths and unknown/synthetic families are rejected
    assert.equal(
      ach.writeEmulatorOverride(db, gid, { emulator: "rune", statePath: "~/state.ini" }, { homedir: root }).statePath,
      stateFile
    );
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "rune", statePath: path.join(root, "missing.ini") }), /State file not found/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "rune", statePath: root }), /not a file/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "rune", statePath: "relative/state.ini" }), /must be absolute/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, {}), /Emulator family is required/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { appid: "123" }), /Emulator family is required/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, []), /Invalid emulator override payload/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "not-a-family" }), /Unknown or unsupported/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "flt" }), /Unknown or unsupported/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "steam" }), /Unknown or unsupported/);
    assert.throws(() => ach.writeEmulatorOverride(db, gid, { emulator: "rune", appid: "abc" }), /App id must be a number/);
    // the pinned appid also becomes the shared explicit binding; clearing the pin removes it again
    const kvSet = (key, value) => db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
    const kvHas = key => Boolean(db.prepare("SELECT value FROM kv WHERE key = ?").get(key));
    kvSet("achievement_meta:clock", "1");
    kvSet("achievement_attempt:clock", "1");
    const bound = ach.writeEmulatorOverride(db, gid, { emulator: "rune", appid: "668580" });
    assert.equal(bound.appid, "668580");
    assert.equal(ach.resolveBoundAppid(db, gid), "668580");
    // a new appid resets the schema fetch clock (meta/attempt), the same appid keeps it
    kvSet("achievement_meta:clock", "1");
    kvSet("achievement_attempt:clock", "1");
    ach.writeEmulatorOverride(db, gid, { emulator: "rune", appid: "668580" });
    assert.equal(kvHas("achievement_meta:clock"), true);
    assert.equal(kvHas("achievement_attempt:clock"), true);
    kvSet(`achievement_attempt:${gid}`, "1");
    kvSet(`achievement_meta:${gid}`, "1");
    ach.writeEmulatorOverride(db, gid, { emulator: "rune", appid: "999" });
    assert.equal(kvHas(`achievement_meta:${gid}`), false);
    assert.equal(kvHas(`achievement_attempt:${gid}`), false);
    ach.writeEmulatorOverride(db, gid, null);
    // both pins owned the binding (no Link binding underneath), so clearing removes it
    assert.equal(ach.resolveBoundAppid(db, gid), "");
    // pinning over an existing explicit binding restores it when the pin is cleared
    kvSet(`achievement_appid:${gid}`, "111");
    ach.writeEmulatorOverride(db, gid, { emulator: "rune", appid: "222" });
    assert.equal(ach.resolveBoundAppid(db, gid), "222");
    assert.equal(ach.readEmulatorOverride(db, gid).prevBinding, "111");
    ach.writeEmulatorOverride(db, gid, null);
    assert.equal(ach.resolveBoundAppid(db, gid), "111");
    db.prepare("DELETE FROM kv WHERE key = ?").run(`achievement_appid:${gid}`);
    // internal callers can keep a moved state path without re-validating it
    const kept = ach.writeEmulatorOverride(
      db,
      gid,
      { emulator: "rune", statePath: path.join(root, "moved.ini") },
      { checkStatePath: false }
    );
    assert.equal(kept.statePath, path.join(root, "moved.ini"));
    assert.equal(ach.writeEmulatorOverride(db, gid, null), null);
    assert.equal(ach.readEmulatorOverride(db, gid), null);
    // corrupt or unsupported stored values read as no override
    db.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run(`emulator_override:${gid}`, "{not json");
    assert.equal(ach.readEmulatorOverride(db, gid), null);
    db.prepare("UPDATE kv SET value = ? WHERE key = ?").run(JSON.stringify({ emulator: "steam" }), `emulator_override:${gid}`);
    assert.equal(ach.readEmulatorOverride(db, gid), null);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: detectEmulator names SmartSteamEmu (unsupported) from its ini or plugin dll", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-sse-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const game = path.join(dir, "Game");
  fs.mkdirSync(game, { recursive: true });
  fs.writeFileSync(
    path.join(game, "SmartSteamEmu.ini"),
    "[SmartSteamEmu]\nAppId = 238460\nSteamIdGeneration = Manual\n"
  );
  assert.deepEqual(ach.detectEmulator(dir), { appid: "238460", emulator: "sse" });
  const info = ach.emulatorInfo("sse");
  assert.equal(info.label, "SmartSteamEmu");
  assert.equal(info.supported, false);
  // ini missing → the plugin DLL alone still names the family (no appid)
  const bare = path.join(dir, "bare");
  fs.mkdirSync(bare, { recursive: true });
  fs.writeFileSync(path.join(bare, "SmartSteamEmu.dll"), "x");
  assert.deepEqual(ach.detectEmulator(bare), { appid: "", emulator: "sse" });
});

test("achievements: detectEmulator names Razor1911 patched releases and blocks a Goldberg switch", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-r1911-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "1911.dll"), "xx Razor1911 yy");
  assert.deepEqual(ach.detectEmulator(dir), { appid: "", emulator: "razor1911" });
  assert.equal(ach.emulatorInfo("razor1911").supported, false);
  // a 1911.dll / cracktro launcher without the tag is not a Razor1911 marker
  const other = path.join(dir, "other");
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, "1911.dll"), "plain");
  fs.writeFileSync(path.join(other, "launcher_with_cracktro.exe"), "plain");
  assert.equal(ach.detectEmulator(other), null);
  fs.writeFileSync(path.join(other, "launcher_with_cracktro.exe"), "cracktro by Razor1911");
  assert.deepEqual(ach.detectEmulator(other), { appid: "", emulator: "razor1911" });
  const goldberg = require("../electron/modules/core/goldberg.js");
  assert.equal(goldberg.emulatorBlocker("razor1911").code, "razor1911");
  assert.equal(goldberg.switchRefusal({ detectedEmulator: "razor1911" }).code, "razor1911");
});

test("achievements: detectEmulator finds SOVEREIGN and parseStateFile reads its [Achievements] flags", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-sov-"));
  try {
    const dir = path.join(root, "Borderlands 4", "OakGame", "Binaries", "Win64");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "SOVEREIGN.ini"),
      "[Game]\nAppID=1285190\n\n[SteamStub]\nEnabled=1\n\n[Profile]\nSteamID=76561197960287930\n\n[Achievements]\n" +
        "; [82.3] Crimson Rising :: Reach player level 10.\nAchievement_00=0\n" +
        "; [2.6] Area of Expertise :: Complete any Gear Challenge category.\nAchievement_01=1\n" +
        "Achievement_02=1700000000\n"
    );
    // no steam_appid.txt: the appid must come from [Game] AppID in the ini
    assert.deepEqual(ach.detectEmulator(dir), { appid: "1285190", emulator: "sovereign" });
    assert.deepEqual(ach.parseStateFile(path.join(dir, "SOVEREIGN.ini")), [
      { apiName: "Achievement_00", earned: false, unlockTime: 0 },
      { apiName: "Achievement_01", earned: true, unlockTime: 0 },
      { apiName: "Achievement_02", earned: true, unlockTime: 1700000000 },
    ]);
    const files = ach.stateFiles({ prefix: "", home: "", appid: "1285190", gameDir: dir, uplayDirs: [], emulator: "sovereign" });
    assert.ok(files.some(file => file.kind === "sovereign" && file.path.endsWith("SOVEREIGN.ini")));
    // working dir = game root while the exe (and ini) sit deeper: the exe dir candidate is included
    const rootFiles = ach.stateFiles({ prefix: "", home: "", appid: "1285190", gameDir: root, exeDir: dir, uplayDirs: [], emulator: "sovereign" });
    const rootPaths = rootFiles.filter(file => file.kind === "sovereign").map(file => file.path);
    assert.ok(rootPaths.includes(path.join(dir, "SOVEREIGN.ini")));
    // a second scan root (the exe dir when working_dir is the game root) joins the same pass
    fs.mkdirSync(path.join(root, "root weak"), { recursive: true });
    fs.writeFileSync(path.join(root, "root weak", "steam_appid.txt"), "1285190\n");
    assert.deepEqual(ach.detectEmulator(path.join(root, "root weak"), [dir]), { appid: "1285190", emulator: "sovereign" });

    // the emulator DLL alone still identifies the family when the ini is gone
    fs.rmSync(path.join(dir, "SOVEREIGN.ini"));
    fs.writeFileSync(path.join(dir, "SOVEREIGN64.dll"), "MZ");
    assert.deepEqual(ach.detectEmulator(dir), { appid: "", emulator: "sovereign" });
    fs.writeFileSync(path.join(dir, "steam_appid.txt"), "1285190\n");
    assert.deepEqual(ach.detectEmulator(dir), { appid: "1285190", emulator: "sovereign" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("achievements: detectEmulator finds the UE Steamworks emulator from the game root or the exe dir", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-ach-ue-"));
  try {
    const ueGame = (name, { versions = ["Steamv157"], settingsVersions = versions, arch = "Win64", appid = "1941540" } = {}) => {
      const game = path.join(root, name);
      const exeDir = path.join(game, name.replace(/ /g, ""), "Binaries", "Win64");
      fs.mkdirSync(exeDir, { recursive: true });
      fs.writeFileSync(path.join(exeDir, `${name.replace(/ /g, "")}.exe`), "MZ");
      for (const version of versions) {
        const dir = path.join(game, "Engine", "Binaries", "ThirdParty", "Steamworks", version, arch);
        fs.mkdirSync(dir, { recursive: true });
        if (settingsVersions.includes(version)) {
          fs.mkdirSync(path.join(dir, "steam_settings"), { recursive: true });
          fs.writeFileSync(path.join(dir, /^win32$/i.test(arch) ? "steam_api.dll" : "steam_api64.dll"), "MZ");
          if (appid !== null) fs.writeFileSync(path.join(dir, "steam_settings", "steam_appid.txt"), `${appid}\n`);
        } else if (settingsVersions.length === 0 && version === versions[versions.length - 1]) {
          fs.writeFileSync(path.join(dir, "steam_api64.v38"), "MZ");
        }
      }
      return { game, exeDir };
    };

    // steam_settings under the UE Steamworks tree, reachable from root and exe dir
    const mafia = ueGame("Mafia The Old Country");
    assert.deepEqual(ach.detectEmulator(mafia.game), { appid: "1941540", emulator: "goldberg" });
    assert.deepEqual(ach.detectEmulator(mafia.exeDir), { appid: "1941540", emulator: "goldberg" });

    // settings only in the second Steamworks version dir, Win32 arch, Spacewar appid ignored
    const multi = ueGame("Multi Version", { versions: ["Steamv150", "Steamv157"], settingsVersions: ["Steamv157"], arch: "Win32", appid: "480" });
    assert.deepEqual(ach.detectEmulator(multi.game), { appid: "", emulator: "goldberg" });

    // voices38 GSE build without steam_settings: steam_api64.v38 still identifies Goldberg
    const v38 = ueGame("Voices V38", { settingsVersions: [] });
    assert.deepEqual(ach.detectEmulator(v38.game), { appid: "", emulator: "goldberg" });

    // a root steam_settings without an appid still gets its appid from the UE tree
    const half = ueGame("Half Settings", { appid: "1941540" });
    fs.mkdirSync(path.join(half.game, "steam_settings"), { recursive: true });
    assert.deepEqual(ach.detectEmulator(half.game), { appid: "1941540", emulator: "goldberg" });

    // an Engine folder without a Steamworks tree is not a detection; the empty Steamworks tree at
    // the fixture root (an ancestor) also shadows whatever Engine trees exist above tmpdir
    fs.mkdirSync(path.join(root, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv157"), { recursive: true });
    const noSw = path.join(root, "No Steamworks");
    fs.mkdirSync(path.join(noSw, "Engine", "Binaries"), { recursive: true });
    assert.equal(ach.detectEmulator(noSw), null);

    // an emulator detected inside the game itself outranks a UE Steamworks tree in an ancestor
    const outer = path.join(root, "Outer");
    const outerArch = path.join(outer, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv157", "Win64");
    fs.mkdirSync(path.join(outerArch, "steam_settings"), { recursive: true });
    fs.writeFileSync(path.join(outerArch, "steam_api64.dll"), "MZ");
    fs.writeFileSync(path.join(outerArch, "steam_settings", "steam_appid.txt"), "1941540\n");
    const inner = path.join(outer, "Inner Game");
    fs.mkdirSync(inner, { recursive: true });
    fs.writeFileSync(path.join(inner, "steam_emu.ini"), "[Settings]\nAppId=1196590\n");
    assert.deepEqual(ach.detectEmulator(inner), { appid: "1196590", emulator: "steam_emu" });

    // settings without steam_api(64).dll beside them are not claimed (stray engine tree)
    const stray = path.join(root, "Stray Engine");
    const strayArch = path.join(stray, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv157", "Win64");
    fs.mkdirSync(path.join(strayArch, "steam_settings"), { recursive: true });
    fs.writeFileSync(path.join(strayArch, "steam_settings", "steam_appid.txt"), "1941540\n");
    assert.equal(ach.detectEmulator(stray), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("inferEmulatorSource fills family/appid/state file from emulator files, folders and state paths", () => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "msp-infer-emu-"));
  try {
    // RUNE steam_emu.ini + steam_api64.rne (Atomic Heart layout)
    const win64 = path.join(root, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv151", "Win64");
    fs.mkdirSync(win64, { recursive: true });
    fs.writeFileSync(path.join(win64, "steam_api64.rne"), "MZ");
    fs.writeFileSync(path.join(win64, "steam_emu.ini"), "-RUNE- banner\n[Settings]\nAppId=668580\n");
    const emuIni = ach.inferEmulatorSource(path.join(win64, "steam_emu.ini"));
    assert.deepEqual({ emulator: emuIni.emulator, appid: emuIni.appid }, { emulator: "rune", appid: "668580" });
    const rne = ach.inferEmulatorSource(path.join(win64, "steam_api64.rne"));
    assert.equal(rne.emulator, "rune");
    assert.equal(rne.appid, "668580");
    const folder = ach.inferEmulatorSource(win64);
    assert.equal(folder.emulator, "rune");
    assert.equal(folder.appid, "668580");

    // RUNE state file under the Wine prefix Public Documents path
    const runeState = path.join(root, "pfx", "drive_c", "users", "Public", "Documents", "Steam", "RUNE", "668580", "achievements.ini");
    fs.mkdirSync(path.dirname(runeState), { recursive: true });
    fs.writeFileSync(runeState, "[SteamAchievements]\n");
    const rune = ach.inferEmulatorSource(runeState);
    assert.equal(rune.emulator, "rune");
    assert.equal(rune.appid, "668580");
    assert.equal(rune.statePath, fs.realpathSync(runeState));

    // Goldberg save file under its AppData folder
    const gseState = path.join(root, "pfx", "drive_c", "users", "steamuser", "AppData", "Roaming", "GSE Saves", "440", "achievements.json");
    fs.mkdirSync(path.dirname(gseState), { recursive: true });
    fs.writeFileSync(gseState, "{}");
    const gse = ach.inferEmulatorSource(gseState);
    assert.equal(gse.emulator, "gse");
    assert.equal(gse.appid, "440");
    assert.equal(gse.statePath, fs.realpathSync(gseState));

    // ColdClientLoader.ini and a steam_settings folder
    const cclDir = path.join(root, "Game");
    fs.mkdirSync(cclDir, { recursive: true });
    const ccl = path.join(cclDir, "ColdClientLoader.ini");
    fs.writeFileSync(ccl, "[SteamClient]\nAppId=1593500\n");
    const cclInfo = ach.inferEmulatorSource(ccl);
    assert.equal(cclInfo.emulator, "goldberg");
    assert.equal(cclInfo.appid, "1593500");
    const settings = path.join(cclDir, "steam_settings");
    fs.mkdirSync(settings, { recursive: true });
    fs.writeFileSync(path.join(settings, "steam_appid.txt"), "1234560\n");
    const settingsInfo = ach.inferEmulatorSource(settings);
    assert.equal(settingsInfo.emulator, "goldberg");
    assert.equal(settingsInfo.appid, "1234560");

    // a random file in its own temp tree infers nothing
    const isolated = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "msp-infer-unknown-"));
    const random = path.join(isolated, "notes.txt");
    fs.writeFileSync(random, "hello");
    const unknown = ach.inferEmulatorSource(random);
    fs.rmSync(isolated, { recursive: true, force: true });
    assert.equal(unknown.emulator, "");
    assert.equal(unknown.appid, "");
    assert.equal(unknown.statePath, "");

    // OnlineFix state folder: mixed-case Stats/Achievements.ini resolves case-insensitively
    const onlineFix = path.join(root, "pfx", "drive_c", "users", "Public", "Documents", "OnlineFix", "4001890", "Stats");
    fs.mkdirSync(onlineFix, { recursive: true });
    const ofState = path.join(onlineFix, "Achievements.ini");
    fs.writeFileSync(ofState, "[ACH_1]\nachieved=true\n");
    const ofDir = ach.inferEmulatorSource(path.dirname(onlineFix));
    assert.equal(ofDir.emulator, "onlinefix");
    assert.equal(ofDir.appid, "4001890");
    assert.equal(ofDir.statePath, fs.realpathSync(ofState));
    // picking the nested Stats folder still finds the numeric appid one level up
    const ofStats = ach.inferEmulatorSource(onlineFix);
    assert.equal(ofStats.appid, "4001890");
    assert.equal(ofStats.emulator, "onlinefix");

    // LumaPlay registry picks infer from user.reg content
    const regDir = path.join(root, "luma-prefix");
    fs.mkdirSync(regDir, { recursive: true });
    const reg = path.join(regDir, "user.reg");
    fs.writeFileSync(reg, "WINE REGISTRY Version 2\n[Software\\\\LumaPlay\\\\x]\n");
    const regInfo = ach.inferEmulatorSource(reg);
    assert.equal(regInfo.emulator, "lumaplay");
    assert.equal(regInfo.statePath, fs.realpathSync(reg));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Razor1911 Steam emulator (RDR1): detection, state path, parser and picker inference", () => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "msp-razor-steam-"));
  try {
    const game = path.join(root, "Red Dead Redemption");
    fs.mkdirSync(game, { recursive: true });
    // small stand-in for the 1.8 MB emulator DLL: markers are what detection reads
    fs.writeFileSync(
      path.join(game, "steam_api64.dll"),
      "MZ... /.1911 ... getHomePath ... ISteamUserStats ... StoreStats ... achievements"
    );
    const detected = ach.detectEmulator(game);
    assert.deepEqual(detected, { appid: "", emulator: "razor1911steam" });
    assert.equal(ach.emulatorInfo("razor1911steam").supported, true);
    assert.equal(ach.emulatorFamilyOptions().some(item => item.id === "razor1911steam"), true);
    const goldberg = require("../electron/modules/core/goldberg.js");
    assert.equal(goldberg.emulatorBlocker("razor1911steam"), null);
    const inferredDll = ach.inferEmulatorSource(path.join(game, "steam_api64.dll"));
    assert.equal(inferredDll.emulator, "razor1911steam");
    assert.equal(ach.inferEmulatorSource(game).emulator, "razor1911steam");

    // state file: "%APPDATA%/.1911/achievement", lines "<name> <earned 0|1> <unix time>"
    const roaming = path.join(root, "pfx", "drive_c", "users", "steamuser", "AppData", "Roaming");
    const stateDir = path.join(roaming, ".1911");
    fs.mkdirSync(stateDir, { recursive: true });
    const stateFile = path.join(stateDir, "achievement");
    fs.writeFileSync(
      stateFile,
      "\uFEFFACH_NO_WITNESS 1 1730000000\r\nACH_FORGOTTEN 0 0\nACH_TIME_ONLY 0 1730000060\nbroken line\n"
    );
    const inferredState = ach.inferEmulatorSource(stateFile);
    assert.equal(inferredState.emulator, "razor1911steam");
    assert.equal(inferredState.statePath, fs.realpathSync(stateFile));
    const inferredDir = ach.inferEmulatorSource(stateDir);
    assert.equal(inferredDir.emulator, "razor1911steam");
    assert.equal(inferredDir.statePath, fs.realpathSync(stateFile));
    const parsed = ach.parseStateFile(stateFile);
    assert.deepEqual(parsed, [
      { apiName: "ACH_NO_WITNESS", earned: true, unlockTime: 1730000000 },
      { apiName: "ACH_FORGOTTEN", earned: false, unlockTime: 0 },
      { apiName: "ACH_TIME_ONLY", earned: true, unlockTime: 1730000060 },
    ]);
    const files = ach.stateFiles({ prefix: path.join(root, "pfx"), appid: "2668510", emulator: "razor1911steam" });
    const hit = files.find(file => file.kind === "razor1911steam" && path.basename(file.path) === "achievement");
    assert.ok(hit, "stateFiles lists %APPDATA%/.1911/achievement for a Razor1911 Steam emulator");
    assert.equal(fs.realpathSync(hit.path), fs.realpathSync(stateFile));
    // the family is opt-in for prefixes: other emulator families do not read .1911
    const other = ach.stateFiles({ prefix: path.join(root, "pfx"), appid: "2668510", emulator: "rune" });
    assert.equal(other.some(file => file.kind === "razor1911steam"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("achievements: SKIDROW (steam_32.dll + steam_api.ini [GameSettings]) detection, state paths and achiev.ini parser", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-skidrow-"));
  try {
    // 1) real Human Fall Flat layout: exe at root, SKIDROW files in Human_Data/Plugins
    const game = path.join(dir, "game");
    const plugs = path.join(game, "Human_Data", "Plugins");
    fs.mkdirSync(plugs, { recursive: true });
    fs.writeFileSync(path.join(game, "Human.exe"), "MZ");
    const iniText =
      "; S K i D R O W banner\r\n[GameSettings]\r\nAppName=Human Fall Flat Candyland\r\nAppId=0000477160\r\nUserName=STEAMRIP\r\nUserDataFolder=MyDocuments\r\nOffline=0\r\n[Steam]\r\n";
    fs.writeFileSync(path.join(plugs, "steam_api.ini"), iniText);
    fs.writeFileSync(path.join(plugs, "steam_api.dll"), Buffer.from("MZ proxy imports steam_32.dll", "latin1"));
    fs.writeFileSync(path.join(plugs, "steam_32.dll"), Buffer.from("MZ ... SteamEmulator ... achiev.ini ... UserDataFolder", "latin1"));

    const detMain = ach.detectEmulator(game, [plugs]);
    assert.equal(detMain.emulator, "skidrow");
    assert.equal(detMain.appid, "477160");
    assert.deepEqual(detMain.skidrow, { userName: "STEAMRIP", dataMode: "MyDocuments", configDir: plugs });
    // also detected from AppId stripped of leading zeros (case-insensitive AppID key) without steam_32.dll
    const onlyIni = path.join(dir, "only-ini");
    fs.mkdirSync(onlyIni);
    fs.writeFileSync(path.join(onlyIni, "steam_api.ini"), iniText.replace("AppId=", "AppID="));
    assert.equal(ach.detectEmulator(onlyIni).emulator, "skidrow");
    assert.equal(ach.detectEmulator(onlyIni).appid, "477160");
    // Hoodlum/DARKSiDERS also use [GameSettings] — a config without UserDataFolder is NOT SKIDROW
    const sharedIni = path.join(dir, "shared-ini");
    fs.mkdirSync(sharedIni);
    fs.writeFileSync(path.join(sharedIni, "steam_api.ini"), "[GameSettings]\nAppId=12345\nUserName=VALVE\n");
    assert.notEqual((ach.detectEmulator(sharedIni) || {}).emulator, "skidrow");
    // steam_emu.ini / hlm.ini alongside an ini-only steam_api.ini outrank skidrow
    const mixed = path.join(dir, "mixed");
    fs.mkdirSync(mixed);
    fs.writeFileSync(path.join(mixed, "steam_api.ini"), iniText);
    fs.writeFileSync(path.join(mixed, "hlm.ini"), "[Settings]\nAppId=777\n");
    assert.equal(ach.detectEmulator(mixed).emulator, "hoodlum");

    // 2) RELOADED steam_api.ini (Far Cry 4 style — no [GameSettings], no steam_32.dll) must NOT claim skidrow
    const rld = path.join(dir, "rld");
    fs.mkdirSync(rld);
    fs.writeFileSync(path.join(rld, "steam_api.ini"), "[Steam]\nAppId=0000298110\nUserName=AnkerGames\n");
    assert.notEqual((ach.detectEmulator(rld) || {}).emulator, "skidrow");
    fs.writeFileSync(path.join(rld, "orbit_api.ini"), "[Orbit]\nGameId = 420\n[Settings]\nUserName = AnkerGames\n");
    assert.deepEqual(ach.detectEmulator(rld), { appid: "", emulator: "uplay_orbit" });

    // 2b) an unrelated Hoodlum/DARKSiDERS steam_api.ini in a subfolder cannot clobber skidrow metadata
    const toolDir = path.join(game, "extra-tool");
    fs.mkdirSync(toolDir, { recursive: true });
    fs.writeFileSync(path.join(toolDir, "steam_api.ini"), "[GameSettings]\nAppId=999\nUserName=VALVE\n");
    fs.writeFileSync(path.join(plugs, "steam_api.ini"), iniText.replace("UserName=STEAMRIP", "UserName=CustomUser"));
    const detWithTool = ach.detectEmulator(game, [plugs]);
    assert.equal(detWithTool.emulator, "skidrow");
    assert.equal(detWithTool.skidrow.userName, "CustomUser");
    assert.equal(detWithTool.skidrow.configDir, plugs);

    fs.writeFileSync(path.join(plugs, "steam_api.ini"), iniText);
    detMain.skidrow = ach.detectEmulator(game, [plugs]).skidrow;

    // 2c) steam_32.dll in dirA (no ini) backfills appid AND profile metadata together from dirB ini
    const dirA = path.join(dir, "dirA"), dirB = path.join(dir, "dirB");
    fs.mkdirSync(dirA); fs.mkdirSync(dirB);
    fs.writeFileSync(path.join(dirA, "steam_32.dll"), Buffer.from("SteamEmulator steam_32", "latin1"));
    fs.writeFileSync(path.join(dirB, "steam_api.ini"), "[GameSettings]\nAppId=555\nUserName=FromB\nUserDataFolder=MyDocuments\n");
    const paired = ach.detectEmulator(dirA, [dirB]);
    assert.equal(paired.emulator, "skidrow");
    assert.equal(paired.appid, "555");
    assert.equal(paired.skidrow.userName, "FromB");
    assert.equal(paired.skidrow.configDir, dirB);

    // 2d) UE Steamworks probe path (markHit wrapper) also forwards SKIDROW profile metadata
    const ueGame = path.join(dir, "ue-ski");
    const ueMod = path.join(ueGame, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv153", "Win64");
    fs.mkdirSync(ueMod, { recursive: true });
    fs.writeFileSync(path.join(ueMod, "steam_api.dll"), "MZ");
    fs.writeFileSync(path.join(ueMod, "steam_32.dll"), Buffer.from("SteamEmulator steam_32", "latin1"));
    fs.writeFileSync(path.join(ueMod, "steam_api.ini"), "[GameSettings]\nAppId=777\nUserName=UEUser\nUserDataFolder=MyDocuments\n");
    const ueDet = ach.detectEmulator(ueGame, []);
    assert.equal(ueDet.emulator, "skidrow");
    assert.equal(ueDet.appid, "777");
    assert.equal(ueDet.skidrow.userName, "UEUser");

    // 3) stateFiles finds achiev.ini under <Documents>/<UserName>/<appid>/SteamEmu/UserStats/achiev.ini,
    //    including when Documents is a symlink to a host directory (real Wine behavior)
    const pfx = path.join(dir, "pfx");
    const hostDocs = path.join(dir, "host-documents");
    fs.mkdirSync(path.join(pfx, "drive_c", "users", "steamuser"), { recursive: true });
    fs.symlinkSync(hostDocs, path.join(pfx, "drive_c", "users", "steamuser", "Documents"), "dir");
    const userStats = path.join(hostDocs, "STEAMRIP", "477160", "SteamEmu", "UserStats");
    fs.mkdirSync(userStats, { recursive: true });
    const iniAchiev = [
      "[Achievements]",
      "Achievement000=1@Achievement000@Achievement000@0@100@0@0@1798749191",
      "Achievement001=0@Achievement001@Achievement001@0@100@0@0@0",
      "BogusTwo=2@BogusTwo@Weird@0@100@0@0@12345",
      "",
    ].join("\r\n");
    const achPath = path.join(userStats, "achiev.ini");
    fs.writeFileSync(achPath, iniAchiev);

    const skFiles = ach.stateFiles({
      prefix: pfx,
      appid: "477160",
      gameDir: game,
      emulator: "skidrow",
      skidrow: detMain.skidrow,
    });
    const hit = skFiles.find(f => f.kind === "skidrow" && f.path.endsWith("SteamEmu/UserStats/achiev.ini"));
    assert.ok(hit, "stateFiles includes SKIDROW SteamEmu/UserStats/achiev.ini");
    assert.ok(fs.existsSync(hit.path));
    // non-skidrow games never get that path in their stateFiles
    const otherFiles = ach.stateFiles({ prefix: pfx, appid: "477160", gameDir: game, emulator: "rune" });
    assert.ok(!otherFiles.some(f => f.path.includes("SteamEmu/UserStats")));

    const parsed = ach.parseStateFile(hit.path);
    const byApi = Object.fromEntries(parsed.map(p => [p.apiName, p]));
    assert.deepEqual(byApi.Achievement000, { apiName: "Achievement000", earned: true, unlockTime: 1798749191 });
    assert.equal(byApi.Achievement001.earned, false);
    assert.equal(byApi.BogusTwo.earned, false);

    // 4) profile isolation: only the configured UserName is read, never other profiles in Documents
    const staleUs = path.join(hostDocs, "OldProfile", "477160", "SteamEmu", "UserStats");
    fs.mkdirSync(staleUs, { recursive: true });
    fs.writeFileSync(path.join(staleUs, "achiev.ini"), iniAchiev);
    const profFiles = ach.stateFiles({
      prefix: pfx,
      appid: "477160",
      emulator: "skidrow",
      skidrow: { userName: "STEAMRIP", dataMode: "MyDocuments", configDir: plugs },
    }).filter(f => f.path.endsWith("achiev.ini") && f.path.includes("SteamEmu"));
    assert.equal(profFiles.length, 1);
    assert.ok(profFiles[0].path.includes(`${path.sep}STEAMRIP${path.sep}`));
    const badSeg = ach.stateFiles({
      prefix: pfx,
      appid: "477160",
      emulator: "skidrow",
      skidrow: { userName: "../escape", dataMode: "MyDocuments" },
    }).filter(f => f.path.endsWith("achiev.ini") && f.path.includes("SteamEmu"));
    assert.ok(badSeg.every(f => !f.path.includes("escape")));

    // 5) UserDataFolder=. local layout: <dir>/SteamEmu/UserStats/achiev.ini up the tree from configDir
    const localCfg = path.join(game, "Plugins");
    const localState = path.join(game, "SteamEmu", "UserStats");
    fs.mkdirSync(localCfg, { recursive: true });
    fs.mkdirSync(localState, { recursive: true });
    fs.writeFileSync(path.join(localState, "achiev.ini"), iniAchiev);
    const localFiles = ach.stateFiles({
      gameDir: game,
      exeDir: game,
      emulator: "skidrow",
      skidrow: { userName: "STEAMRIP", dataMode: ".", configDir: localCfg },
    });
    assert.ok(localFiles.some(f => f.path === path.join(localState, "achiev.ini")));

    // 6) manual override picker recognizes achiev.ini file, UserStats folder, and SteamEmu folder
    const pickFile = ach.inferEmulatorSource(achPath);
    assert.equal(pickFile.emulator, "skidrow");
    assert.equal(pickFile.appid, "477160");
    assert.equal(pickFile.statePath, fs.realpathSync(achPath));
    const pickUserStats = ach.inferEmulatorSource(path.dirname(achPath));
    assert.equal(pickUserStats.emulator, "skidrow");
    assert.equal(pickUserStats.statePath, fs.realpathSync(achPath));
    const pickSteamEmu = ach.inferEmulatorSource(path.dirname(path.dirname(achPath)));
    assert.equal(pickSteamEmu.emulator, "skidrow");

  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("achievements: Electron steamworks.js deep node_modules layout detected at depth 6 (Happy Wheels)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-electron-steam-"));
  try {
    const win64 = path.join(dir, "resources", "app.asar.unpacked", "node_modules", "steamworks.js", "dist", "win64");
    fs.mkdirSync(path.join(win64, "steam_settings"), { recursive: true });
    fs.writeFileSync(path.join(dir, "Happy Wheels.exe"), "MZ");
    fs.writeFileSync(path.join(win64, "steam_api64.dll"), Buffer.from("MZ steam_api64 steamworks", "latin1"));
    fs.writeFileSync(path.join(win64, "steam_settings", "steam_appid.txt"), "4705510\n");
    // noisy sibling asset tree at depth 4-5 should not prevent finding it within the 400-dir budget
    for (let i = 0; i < 40; i++) fs.mkdirSync(path.join(dir, "resources", "webroot", `assets-${i}`, "animate", `c${i}`), { recursive: true });

    assert.deepEqual(ach.detectEmulator(dir, []), { appid: "4705510", emulator: "goldberg" });
    assert.deepEqual(ach.detectEmulator(dir, [path.join(dir, "resources")]), { appid: "4705510", emulator: "goldberg" });

    // still bounded: emulator markers deeper than MAX_SCAN_DEPTH=8 from root are not crawled blindly
    const deepRoot = path.join(dir, "only-deep-probe");
    const tooDeep = path.join(deepRoot, "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "online");
    fs.mkdirSync(tooDeep, { recursive: true });
    fs.writeFileSync(path.join(tooDeep, "OnlineFix.ini"), "[Main]\nRealAppId=12345\n");
    assert.equal(ach.detectEmulator(deepRoot, []), null);

    // nested non-root Engine folder is still covered by BFS (probeUeSteamworks only probes scan roots)
    const nestedRoot = path.join(dir, "nested-proj");
    const nestedWin = path.join(nestedRoot, "Project", "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv157", "Win64");
    fs.mkdirSync(path.join(nestedWin, "steam_settings"), { recursive: true });
    fs.writeFileSync(path.join(nestedWin, "steam_api64.dll"), "MZ");
    fs.writeFileSync(path.join(nestedWin, "steam_settings", "steam_appid.txt"), "777777\n");
    assert.deepEqual(ach.detectEmulator(nestedRoot, []), { appid: "777777", emulator: "goldberg" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
