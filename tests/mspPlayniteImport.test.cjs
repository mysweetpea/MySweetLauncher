const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/playnite-backup.js");
const { writeLiteDb } = require("./helpers/litedb-v7-writer.cjs");

const REAL_BACKUP = "/mnt/software/misc/playnite-backup-20261022";
const hasRealBackup = fs.existsSync(path.join(REAL_BACKUP, "library", "games.db"));

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const FAKE_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const FAKE_ICO = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);

const G_PC = "10000000-0000-4000-8000-000000000001";
const G_MAC = "10000000-0000-4000-8000-000000000002";
const G_SWITCH = "10000000-0000-4000-8000-000000000003";
const G1 = "20000000-0000-4000-8000-000000000001";
const G2 = "20000000-0000-4000-8000-000000000002";
const MISSING_GENRE = "20000000-0000-4000-8000-0000000000ff";
const T1 = "30000000-0000-4000-8000-000000000001";
const F1 = "40000000-0000-4000-8000-000000000001";
const S1 = "50000000-0000-4000-8000-000000000001";
const C1 = "60000000-0000-4000-8000-000000000001";
const C2 = "60000000-0000-4000-8000-000000000002";
const SRC_STEAM = "70000000-0000-4000-8000-000000000001";
const SRC_MISSING = "70000000-0000-4000-8000-0000000000ff";

const HK_ID = "0a0a0a0a-1111-4222-8333-444444444444";
const CEL_ID = "0b0b0b0b-1111-4222-8333-444444444444";
const OLD_ID = "0c0c0c0c-1111-4222-8333-444444444444";

function freshDbAndPaths(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playnite-test-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db, artworkRoot: path.join(dir, "artwork") };
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function listFiles(dir) {
  const out = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

function backupFingerprint(dir) {
  return listFiles(dir).map(file => `${path.relative(dir, file)}:${sha256(file)}`);
}

/** Build a synthetic Playnite backup tree (same layout as the real one). */
function makeSyntheticBackup(root) {
  const lib = path.join(root, "library");
  fs.mkdirSync(path.join(lib, "files", HK_ID), { recursive: true });
  fs.mkdirSync(path.join(root, "ExtraMetadata", "games", HK_ID), { recursive: true });

  const writeDb = (file, collection, docs) => {
    fs.writeFileSync(path.join(lib, file), writeLiteDb(collection, docs));
  };

  writeDb("platforms.db", "Platform", [
    { _id: G_PC, Name: "PC (Windows)" },
    { _id: G_MAC, Name: "Macintosh" },
    { _id: G_SWITCH, Name: "Nintendo Switch" },
  ]);
  writeDb("genres.db", "Genre", [
    { _id: G1, Name: "Metroidvania" },
    { _id: G2, Name: "Action" },
  ]);
  writeDb("tags.db", "Tag", [{ _id: T1, Name: "favorite" }]);
  writeDb("features.db", "GameFeature", [{ _id: F1, Name: "Singleplayer" }]);
  writeDb("series.db", "Series", [{ _id: S1, Name: "Hollow Knight" }]);
  writeDb("companies.db", "Company", [
    { _id: C1, Name: "Team Cherry" },
    { _id: C2, Name: "Team Cherry Publishing" },
  ]);
  writeDb("sources.db", "GameSource", [{ _id: SRC_STEAM, Name: "Steam" }]);

  const added = new Date("2025-03-22T19:07:32.893Z");
  const modified = new Date("2026-03-20T13:13:52.828Z");
  const lastActivity = new Date("2025-06-20T22:49:21.301Z");

  writeDb("games.db", "Game", [
    {
      _id: HK_ID,
      Name: "Hollow Knight",
      SortingName: "Hollow 01",
      Playtime: 7200,
      PlayCount: 5,
      Favorite: true,
      Hidden: false,
      UserScore: 90,
      CommunityScore: 80,
      ReleaseDate: "2017-2-24",
      CompletionStatus: { _id: "80000000-0000-4000-8000-000000000002", Name: "Playing" },
      CompletionStatusId: "80000000-0000-4000-8000-000000000002",
      PlatformIds: [G_MAC, G_PC],
      GenreIds: [G1, G2],
      TagIds: [T1],
      FeatureIds: [F1],
      SeriesIds: [S1],
      DeveloperIds: [C1],
      PublisherIds: [C1, C2],
      SourceId: SRC_STEAM,
      Links: [
        { Name: "Community Hub", Url: "https://steamcommunity.com/app/367520" },
        { Name: "Official", Url: "https://hollowknight.com/" },
        { Name: "Wikipedia", Url: "https://en.wikipedia.org/wiki/Hollow_Knight" },
      ],
      InstallDirectory: "Z:\\Games\\Hollow Knight",
      GameActions: [
        {
          Type: "File",
          IsPlayAction: true,
          Path: "Z:\\Games\\Hollow Knight\\hollow_knight.exe",
          Arguments: "--fast",
        },
      ],
      CoverImage: `${HK_ID}\\cover.png`,
      BackgroundImage: `${HK_ID}\\bg.jpg`,
      Icon: `${HK_ID}\\icon.ico`,
      Added: added,
      Modified: modified,
      LastActivity: lastActivity,
      Notes: "A great metroidvania",
      Description: "Unmapped synopsis text",
    },
    {
      _id: CEL_ID,
      Name: "Celeste",
      Playtime: 0,
      PlayCount: 0,
      Favorite: false,
      Hidden: true,
      CommunityScore: 100,
      ReleaseDate: "2018-13-40",
      CompletionStatus: { _id: "80000000-0000-4000-8000-000000000005", Name: "Completed" },
      PlatformIds: [G_SWITCH],
      GenreIds: [],
      TagIds: [],
      Added: added,
      Modified: modified,
    },
    {
      _id: OLD_ID,
      Name: "Old Game",
      Playtime: 60,
      PlayCount: 1,
      CompletionStatus: { _id: "80000000-0000-4000-8000-000000000001", Name: "Played" },
      PlatformIds: [G_PC],
      GenreIds: [MISSING_GENRE],
      SourceId: SRC_MISSING,
      InstallDirectory: "{EmulatorDir}\\content\\old",
      GameActions: [{ Type: "Emulator", IsPlayAction: true, EmulatorId: C1 }],
      Roms: [{ Name: "Old Game (USA)", Path: "{InstallDir}\\old.bin" }],
      Added: added,
      Modified: modified,
    },
  ]);

  fs.writeFileSync(path.join(lib, "files", HK_ID, "cover.png"), TINY_PNG);
  fs.writeFileSync(path.join(lib, "files", HK_ID, "bg.jpg"), FAKE_JPG);
  fs.writeFileSync(path.join(lib, "files", HK_ID, "icon.ico"), FAKE_ICO);
  fs.writeFileSync(path.join(root, "ExtraMetadata", "games", HK_ID, "Logo.png"), TINY_PNG);
}

test("mapGame maps Playnite fields onto library inputs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playnite-map-"));
  try {
    makeSyntheticBackup(root);
    const backup = importer.loadBackup(root);
    const counters = {};
    const byName = name => {
      const doc = backup.games.find(g => g.Name === name);
      return importer.mapGame(doc, backup, counters);
    };

    const hk = byName("Hollow Knight");
    assert.equal(hk.input.id, HK_ID);
    assert.equal(hk.input.name, "Hollow Knight");
    assert.equal(hk.input.sortName, "Hollow 01");
    assert.equal(hk.input.status, "", "retired Playing folds to no status at mapping time");
    assert.equal(hk.input.rating, 4.5, "UserScore (0-100) / 20 wins over CommunityScore");
    assert.equal(hk.input.favorite, true);
    assert.equal(hk.input.hidden, false);
    assert.equal(hk.input.playtimeSeconds, 7200);
    assert.equal(hk.input.playCount, 5);
    assert.equal(hk.input.releaseDate, "2017-02-24", "unpadded date is normalized");
    assert.equal(hk.input.platform, "PC (Windows)", "preferred over Macintosh");
    assert.deepEqual(hk.input.genres, ["Metroidvania", "Action"]);
    assert.deepEqual(hk.input.tags, ["favorite"]);
    assert.deepEqual(hk.input.features, ["Singleplayer"]);
    assert.equal(hk.input.series, "Hollow Knight");
    assert.equal(hk.input.developer, "Team Cherry");
    assert.equal(hk.input.publisher, "Team Cherry", "first publisher kept");
    assert.equal(hk.input.source, "Steam");
    assert.equal(hk.input.notes, "A great metroidvania");
    assert.equal(hk.input.lastPlayedAt, "2025-06-20T22:49:21.301Z");
    assert.equal(hk.input.createdAt, "2025-03-22T19:07:32.893Z");
    assert.equal(hk.input.updatedAt, "2026-03-20T13:13:52.828Z");
    assert.deepEqual(
      hk.input.links.map(l => l.kind),
      ["community", "official", "wiki"]
    );
    assert.equal(hk.input.links[0].label, "Community Hub");
    assert.deepEqual(hk.input.launchConfig, {
      runner: "native",
      executable: "Z:\\Games\\Hollow Knight\\hollow_knight.exe",
      args: "--fast",
      workingDir: "Z:\\Games\\Hollow Knight",
      env: {},
      prefix: "",
    });
    assert.match(hk.artwork.cover, /cover\.png$/);

    const celeste = byName("Celeste");
    assert.equal(celeste.input.rating, 5, "CommunityScore fallback");
    assert.equal(celeste.input.releaseDate, null, "invalid date dropped");
    assert.equal(celeste.input.hidden, true);
    assert.equal(celeste.input.launchConfig, null);

    const old = byName("Old Game");
    assert.equal(old.input.status, "Completed", "Played folds into Completed at mapping time");
    assert.deepEqual(old.input.genres, [], "missing genre reference skipped");
    assert.equal(old.input.source, "", "missing source reference skipped");
    assert.equal(old.input.launchConfig.runner, "emulator");
    assert.equal(old.input.launchConfig.workingDir, "", "template dir is not a working dir");

    assert.equal(counters.extraPlatforms, 1);
    assert.equal(counters.extraPublishers, 1);
    assert.equal(counters.badReleaseDate, 1);
    assert.equal(counters.missingGenreRefs, 1);
    assert.equal(counters.missingSourceRefs, 1);
    assert.equal(counters.templateInstallDir, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("normalizeReleaseDate pads and validates dates", () => {
  assert.equal(importer.normalizeReleaseDate("2012-9-17"), "2012-09-17");
  assert.equal(importer.normalizeReleaseDate("2018-01-25"), "2018-01-25");
  assert.equal(importer.normalizeReleaseDate("2018-13-40"), null);
  assert.equal(importer.normalizeReleaseDate("2017-02-31"), null);
  assert.equal(importer.normalizeReleaseDate("not a date"), null);
  assert.equal(importer.normalizeReleaseDate(null), null);
});

test("scanBackup reports a dry-run report without writing anything", t => {
  const { dir, db } = freshDbAndPaths(t);
  const root = path.join(dir, "backup");
  makeSyntheticBackup(root);
  const before = backupFingerprint(root);

  const report = importer.scanBackup({ db, backupPath: root });
  assert.equal(report.total, 3);
  assert.equal(report.alreadyInLibrary, 0);
  assert.equal(report.newGames, 3);
  assert.equal(report.unreadable, 0);
  assert.equal(report.logos, 1);

  const field = key => report.fields.find(f => f.key === key);
  assert.equal(field("name").present, 3);
  assert.equal(field("name").mapped, 3);
  assert.equal(field("cover").present, 1);
  assert.equal(field("cover").mapped, 1);
  assert.equal(field("releaseDate").present, 2);
  assert.equal(field("releaseDate").mapped, 1, "the invalid date is not counted as mapped");
  assert.equal(field("rating").mapped, 2);
  // statuses: Completed + Played→Completed stored; Playing retired (reported, not counted as stored)
  assert.equal(field("status").present, 3);
  assert.equal(field("status").mapped, 2);
  assert.ok(
    report.warnings.some(w => /1 games had a retired completion status/.test(w)),
    report.warnings.join(" | ")
  );
  assert.ok(report.mappedPercent > 80 && report.mappedPercent <= 100, `percent ${report.mappedPercent}`);

  assert.ok(report.unmapped.some(item => item.field === "Description" && item.count === 1));
  assert.ok(report.unmapped.some(item => item.field === "Roms" && item.count === 1));

  const warningText = report.warnings.join("\n");
  assert.match(warningText, /1 release dates could not be parsed/);
  assert.match(warningText, /1 genre references/);
  assert.match(warningText, /1 install directories use Playnite placeholders/);

  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 0, "dry run writes nothing");
  assert.deepEqual(backupFingerprint(root), before, "dry run leaves the backup untouched");
});

test("scanBackup rejects a folder that is not a Playnite backup", t => {
  const { db } = freshDbAndPaths(t);
  assert.throws(
    () => importer.scanBackup({ db, backupPath: "/tmp" }),
    /library\/games\.db was not found/
  );
  assert.throws(
    () => importer.scanBackup({ db, backupPath: "" }),
    /Choose the Playnite backup folder/
  );
});

test("importBackup imports, copies artwork and re-import is idempotent", async t => {
  const { dir, db, artworkRoot } = freshDbAndPaths(t);
  const root = path.join(dir, "backup");
  makeSyntheticBackup(root);
  const before = backupFingerprint(root);

  const first = await importer.importBackup({ db, backupPath: root, artworkRoot, library });
  assert.equal(first.total, 3);
  assert.equal(first.imported, 3);
  assert.equal(first.skipped, 0);
  assert.equal(first.failed, 0);
  assert.deepEqual(first.failures, []);

  // Hollow Knight came through completely
  const hk = library.getGame(db, HK_ID);
  assert.equal(hk.name, "Hollow Knight");
  assert.equal(hk.sortName, "Hollow 01");
  assert.equal(hk.rating, 4.5);
  assert.equal(hk.favorite, true);
  assert.equal(hk.status, null, "the removed Playing status folds to no status on write");
  assert.equal(hk.platform.name, "PC (Windows)");
  assert.deepEqual(hk.genres.map(g => g.name), ["Action", "Metroidvania"]);
  assert.deepEqual(hk.tags.map(x => x.name), ["favorite"]);
  assert.equal(hk.developer.name, "Team Cherry");
  assert.equal(hk.source, "Steam");
  assert.equal(hk.releaseDate, "2017-02-24");
  assert.equal(hk.playtimeSeconds, 7200);
  assert.equal(hk.playCount, 5);
  assert.equal(hk.createdAt, "2025-03-22T19:07:32.893Z");
  assert.equal(hk.updatedAt, "2026-03-20T13:13:52.828Z", "Playnite Modified survives artwork setMedia");
  assert.equal(hk.launchConfig.runner, "native");
  assert.equal(hk.launchConfig.executable, "Z:\\Games\\Hollow Knight\\hollow_knight.exe");
  assert.equal(hk.launchConfig.args, "--fast");
  assert.equal(hk.launchConfig.workingDir, "Z:\\Games\\Hollow Knight");
  assert.equal(hk.links.length, 3);

  // artwork copied into our cache with sniffed extensions
  assert.equal(hk.media.cover, "cover.png");
  assert.equal(hk.media.background, "background.jpg");
  assert.equal(hk.media.icon, "icon.ico");
  assert.deepEqual(fs.readFileSync(path.join(artworkRoot, HK_ID, "cover.png")), TINY_PNG);
  assert.deepEqual(fs.readFileSync(path.join(artworkRoot, HK_ID, "background.jpg")), FAKE_JPG);
  assert.deepEqual(fs.readFileSync(path.join(artworkRoot, HK_ID, "icon.ico")), FAKE_ICO);

  const celeste = library.getGame(db, CEL_ID);
  assert.equal(celeste.rating, 5);
  assert.equal(celeste.hidden, true);
  assert.equal(celeste.releaseDate, null);
  assert.equal(celeste.platform.name, "Nintendo Switch");

  const old = library.getGame(db, OLD_ID);
  assert.equal(old.status.name, "Completed");
  assert.equal(old.launchConfig.runner, "emulator");

  assert.equal(library.listGames(db, { includeHidden: true }).length, 3);

  // re-import: nothing new
  const second = await importer.importBackup({ db, backupPath: root, artworkRoot, library });
  assert.equal(second.imported, 0);
  assert.equal(second.skipped, 3);
  assert.equal(second.failed, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 3);

  // scan now reports everything already in the library
  const report = importer.scanBackup({ db, backupPath: root });
  assert.equal(report.alreadyInLibrary, 3);
  assert.equal(report.newGames, 0);

  assert.deepEqual(backupFingerprint(root), before, "the backup is never modified");
});

test(
  "real Playnite backup dry-run report",
  { skip: !hasRealBackup && "backup not present on this machine" },
  t => {
    const { db } = freshDbAndPaths(t);
    const report = importer.scanBackup({ db, backupPath: REAL_BACKUP });
    assert.ok(report.total >= 1800, `expected ~1805 games, got ${report.total}`);
    assert.equal(report.unreadable, 0);
    assert.equal(report.alreadyInLibrary, 0);
    // "Not Played"/"Playing" retire to no status (reported in warnings), so stored-status coverage
    // is a little lower than the old floor.
    assert.ok(report.mappedPercent >= 92, `core-field coverage ${report.mappedPercent}% < 92%`);
    const field = key => report.fields.find(f => f.key === key);
    // the sample backup keeps ~395 statuses once Not Played/Playing retire (was ~1,805 present)
    assert.ok(
      field("status").mapped >= 350 && field("status").mapped < 600,
      `status mapped ${field("status").mapped}`
    );
    assert.ok(report.warnings.some(w => /games had a retired completion status/.test(w)));
    assert.equal(field("name").mapped, report.total);
    assert.ok(field("cover").mapped >= 1700, `covers mapped ${field("cover").mapped}`);
    assert.ok(field("releaseDate").mapped >= 1600);
    assert.ok(field("genres").mapped >= 1500);
    assert.ok(report.unmapped.some(item => item.field === "Description"));
    assert.ok(report.warnings.some(w => /release dates could not be parsed/.test(w)));
  }
);

test(
  "real Playnite backup imports into a temp database and re-import is idempotent",
  { skip: !hasRealBackup && "backup not present on this machine" },
  async t => {
    const { db, artworkRoot } = freshDbAndPaths(t);
    const gamesDb = path.join(REAL_BACKUP, "library", "games.db");
    const gamesDbHash = sha256(gamesDb);
    const libraryDirEntries = fs.readdirSync(path.join(REAL_BACKUP, "library")).sort();

    const summary = await importer.importBackup({
      db,
      backupPath: REAL_BACKUP,
      artworkRoot,
      library,
      copyArtwork: false,
    });
    assert.equal(summary.total, 1805);
    assert.equal(summary.imported, 1805);
    assert.equal(summary.skipped, 0);
    assert.equal(summary.failed, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 1805);

    // sampled game verified field by field against the backup document
    const borderlands = library.getGame(db, "435d0cff-c008-4510-baf7-50d630534760");
    assert.equal(borderlands.name, "Borderlands 2");
    assert.equal(borderlands.sortName, "Borderlands 02");
    assert.equal(borderlands.status.name, "Completed", "Played folds into Completed");
    assert.equal(borderlands.completedYear, null, "an imported legacy status keeps an unknown quarter");
    assert.equal(borderlands.completedQuarter, null);
    assert.equal(borderlands.rating, 4.7);
    assert.equal(borderlands.favorite, true);
    assert.equal(borderlands.hidden, false);
    assert.equal(borderlands.playtimeSeconds, 93395);
    assert.equal(borderlands.playCount, 37);
    assert.equal(borderlands.platform.name, "PC (Windows)");
    assert.equal(borderlands.source, "Steam");
    assert.equal(borderlands.releaseDate, "2012-09-17");
    assert.ok(borderlands.genres.some(g => g.name === "Shooter"));
    assert.ok(borderlands.tags.length > 5);
    assert.equal(borderlands.lastPlayedAt, "2025-06-20T22:49:21.301Z");
    assert.equal(borderlands.createdAt, "2025-03-22T19:07:32.893Z");
    assert.ok(borderlands.links.length >= 1);
    assert.equal(borderlands.media.cover, null, "artwork copy was disabled for this test");

    const again = await importer.importBackup({
      db,
      backupPath: REAL_BACKUP,
      artworkRoot,
      library,
      copyArtwork: false,
    });
    assert.equal(again.imported, 0);
    assert.equal(again.skipped, 1805);
    assert.equal(again.failed, 0);

    assert.equal(sha256(gamesDb), gamesDbHash, "games.db is untouched");
    assert.deepEqual(fs.readdirSync(path.join(REAL_BACKUP, "library")).sort(), libraryDirEntries);
  }
);
