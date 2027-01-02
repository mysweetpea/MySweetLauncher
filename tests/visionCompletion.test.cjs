/**
 * Vision-completion batch 1: schema v6 (categories, filter presets, logo media,
 * richer achievements), Playnite categories/presets/logo import, bulk edit,
 * duplicate finder, preset-aware listGames.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase, SCHEMA_VERSION } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/playnite-backup.js");
const { writeLiteDb } = require("./helpers/litedb-v7-writer.cjs");

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

const CAT_SP = "445b5c5d-4ea0-4e88-843e-472bb8b05c22";
const CAT_MP = "a4c76d70-17b0-40e8-b52f-21f32d2ae74a";
const G_PC = "10000000-0000-4000-8000-000000000001";
const G1 = "0a0a0a0a-1111-4222-8333-444444444444";
const G2 = "0b0b0b0b-1111-4222-8333-444444444444";
const G3 = "0c0c0c0c-1111-4222-8333-444444444444";

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-vision-b1-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

function makeBackup(root) {
  const lib = path.join(root, "library");
  fs.mkdirSync(lib, { recursive: true });
  const writeDb = (file, collection, docs) =>
    fs.writeFileSync(path.join(lib, file), writeLiteDb(collection, docs));

  writeDb("platforms.db", "Platform", [{ _id: G_PC, Name: "PC (Windows)" }]);
  writeDb("categories.db", "Category", [
    { _id: CAT_SP, Name: "singleplayer" },
    { _id: CAT_MP, Name: "multiplayer" },
  ]);
  writeDb("games.db", "Game", [
    {
      _id: G1,
      Name: "Alpha",
      Favorite: true,
      Playtime: 3600,
      CategoryIds: [CAT_SP],
      PlatformIds: [G_PC],
      Added: new Date("2025-01-01T00:00:00Z"),
    },
    {
      _id: G2,
      Name: "Alpha", // duplicate name, other category
      Favorite: false,
      Playtime: 7200,
      CategoryIds: [CAT_MP],
      PlatformIds: [G_PC],
      Added: new Date("2025-01-02T00:00:00Z"),
    },
    {
      _id: G3,
      Name: "Gamma",
      Favorite: false,
      Playtime: 60,
      PlatformIds: [G_PC],
      Added: new Date("2025-01-03T00:00:00Z"),
    },
  ]);
  writeDb("filterpresets.db", "FilterPreset", [
    {
      _id: "f1",
      Name: "All",
      Settings: { UseAndFilteringStyle: false, IsInstalled: false, IsUnInstalled: false, Hidden: false, Favorite: false },
      SortingOrder: "Name",
      SortingOrderDirection: "Ascending",
      GroupingOrder: "None",
    },
    {
      _id: "f2",
      Name: "Favorites",
      Settings: { Favorite: true },
      SortingOrder: "Name",
      SortingOrderDirection: "Ascending",
      GroupingOrder: "None",
    },
    {
      _id: "f3",
      Name: "Most Played",
      Settings: { Favorite: false },
      SortingOrder: "Playtime",
      SortingOrderDirection: "Descending",
      GroupingOrder: "None",
    },
    {
      _id: "f4",
      Name: "singleplayer",
      Settings: { Category: { Ids: [CAT_SP] } },
      SortingOrder: "Playtime",
      SortingOrderDirection: "Descending",
      GroupingOrder: "Category",
    },
  ]);
  fs.mkdirSync(path.join(root, "ExtraMetadata", "games", G1), { recursive: true });
  fs.writeFileSync(path.join(root, "ExtraMetadata", "games", G1, "Logo.png"), TINY_PNG);
}

test("schema v6 adds categories, presets, logo media, achievement richness", async t => {
  const { db } = freshDb(t);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  assert.ok(SCHEMA_VERSION >= 12, "schema keeps the v6+ additions (v12 smart collections, v13 genre taxonomy)");
  const cols = db.prepare("PRAGMA table_info(achievements)").all().map(c => c.name);
  for (const col of ["category", "category_type", "trophy_type", "is_capstone", "rarity_label"]) {
    assert.ok(cols.includes(col), `achievements.${col} exists`);
  }
  const game = library.createGame(db, { name: "Logo Game" });
  assert.deepEqual(library.setMedia(db, game.id, "logo", "logo.png").logo, "logo.png");
});

test("Playnite import maps categories, presets and ExtraMetadata logos", async t => {
  const { dir, db } = freshDb(t);
  const root = path.join(dir, "backup");
  makeBackup(root);
  const artworkRoot = path.join(dir, "artwork");

  const result = await importer.importBackup({ db, backupPath: root, artworkRoot, library });
  assert.equal(result.imported, 3);
  assert.equal(result.failed, 0);
  assert.equal(result.presets, 4);

  // categories with GUIDs
  const cats = library.lookups(db).categories;
  assert.deepEqual(
    cats.map(c => [c.name, c.guid]).sort(),
    [
      ["multiplayer", CAT_MP],
      ["singleplayer", CAT_SP],
    ]
  );
  const alpha = library.getGame(db, G1);
  assert.deepEqual(alpha.categories.map(c => c.name), ["singleplayer"]);
  assert.equal(alpha.media.logo, "logo.png");
  assert.ok(fs.existsSync(path.join(artworkRoot, G1, "logo.png")));

  // presets mapped (sort names translated)
  const presets = library.listPresets(db);
  assert.equal(presets.length, 4);
  const most = presets.find(p => p.name === "Most Played");
  assert.equal(most.sort, "playtime");
  assert.equal(most.dir, "desc");
  const sp = presets.find(p => p.name === "singleplayer");
  assert.equal(sp.grouping, "category");
  assert.equal(sp.settings.Category.Ids[0], CAT_SP);

  // preset filtering in listGames
  const spGames = library.listGames(db, { presetId: sp.id });
  assert.deepEqual(spGames.map(g => g.id), [G1]);
  const fav = presets.find(p => p.name === "Favorites");
  assert.deepEqual(library.listGames(db, { presetId: fav.id }).map(g => g.id), [G1]);
  const all = presets.find(p => p.name === "All");
  assert.equal(library.listGames(db, { presetId: all.id, sort: "playtime", dir: "desc" }).length, 3);

  // duplicates: two "Alpha" games
  const dups = library.findDuplicates(db);
  assert.equal(dups.length, 1);
  assert.deepEqual(dups[0].map(g => g.id).sort(), [G1, G2]);
});

test("bulk edit, tag add/remove, category and delete", async t => {
  const { db } = freshDb(t);
  const a = library.createGame(db, { name: "Bulk A", tags: ["keep"] });
  const b = library.createGame(db, { name: "Bulk B" });
  const c = library.createGame(db, { name: "Bulk C" });

  const out = library.updateMany(db, [a.id, b.id], {
    status: "Completed",
    favorite: true,
    tags: ["bulk-tag"],
    category: "singleplayer",
  });
  assert.equal(out.updated, 2);
  assert.equal(out.addedTags, 2);
  assert.equal(library.getGame(db, a.id).status.name, "Completed");
  assert.equal(library.getGame(db, b.id).favorite, true);
  assert.deepEqual(library.getGame(db, b.id).tags.map(x => x.name).sort(), ["bulk-tag"]);
  const categories = library.getGame(db, b.id).categories.map(x => x.name).sort();
  assert.ok(categories.includes("singleplayer"));
  assert.ok(categories.some(name => /^Completed: 🏆\(\d{4} \| Q[1-4]\)🏆$/.test(name)), "bulk Completed writes the period category");
  assert.equal(library.getGame(db, c.id).favorite, false);

  const removed = library.updateMany(db, [a.id], { removeTags: ["bulk-tag"] });
  assert.equal(removed.removedTags, 1);
  assert.deepEqual(library.getGame(db, a.id).tags.map(x => x.name), ["keep"]);

  // bulk Change Store replaces all Store: categories without touching Playable/custom categories or tags
  library.updateMany(db, [b.id], { category: "Store: 📦Old📦" });
  library.updateMany(db, [b.id], { category: "Store: Steam" });
  const storeCountBefore = library.getGame(db, b.id).categories.map(x => x.name).filter(n => /^Store\s*:/i.test(n));
  assert.equal(storeCountBefore.length, 2, "b starts with two Store: categories");
  library.updateMany(db, [a.id, b.id], { store: "Store: 🔵GOG🔵" });
  for (const id of [a.id, b.id]) {
    const cats = library.getGame(db, id).categories.map(x => x.name);
    assert.deepEqual(cats.filter(n => /^Store\s*:/i.test(n)), ["Store: 🔵GOG🔵"], "only one Store: category after bulk store change");
  }
  assert.ok(library.getGame(db, b.id).categories.some(x => x.name === "singleplayer"), "non-store category survives store change");
  assert.ok(library.getGame(db, a.id).tags.some(x => x.name === "keep"), "tags on a survive store change");
  assert.ok(library.getGame(db, b.id).tags.some(x => x.name === "bulk-tag"), "tags on b survive store change");
  assert.ok(!library.lookups(db).categories.some(x => x.name === "Store: 📦Old📦"), "orphan Store category pruned");
  // casing twin: lowercase row with a SMALLER id must still lose to the exact canonical name
  const twinLow = db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run("00000000-0000-4000-8000-00000000ca01", "store: 🔵itch🔵");
  const canonHigh = db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run("00000000-0000-4000-8000-00000000ca02", "Store: 🔵Itch🔵");
  assert.ok(Number(twinLow.lastInsertRowid) < Number(canonHigh.lastInsertRowid), "twin has smaller id than canonical");
  db.prepare("INSERT INTO game_categories (game_id, category_id) VALUES (?, ?)").run(b.id, Number(twinLow.lastInsertRowid));
  db.prepare("INSERT INTO game_categories (game_id, category_id) VALUES (?, ?)").run(b.id, Number(canonHigh.lastInsertRowid));
  library.updateMany(db, [b.id], { store: "Store: 🔵Itch🔵" });
  const bStoreCats = library.getGame(db, b.id).categories.map(x => x.name).filter(n => /^Store\s*:/i.test(n));
  assert.deepEqual(bStoreCats, ["Store: 🔵Itch🔵"], "case twin with smaller id replaced by exact canonical Store link");
  assert.ok(library.getGame(db, b.id).categories.some(x => x.name === "singleplayer"), "Playable category still intact");
  library.updateMany(db, [a.id], { store: "" });
  assert.deepEqual(library.getGame(db, a.id).categories.map(x => x.name).filter(n => /^Store\s*:/i.test(n)), [], "empty store clears store");
  const bStoreBeforeInvalid = library.getGame(db, b.id).categories.map(x => x.name);
  assert.throws(() => library.updateMany(db, [b.id], { store: "Steam" }), /Store: category/);
  assert.throws(() => library.updateMany(db, [b.id], { store: 42 }), /Store must be text/);
  assert.deepEqual(library.getGame(db, b.id).categories.map(x => x.name), bStoreBeforeInvalid, "rejected store updates change nothing");

  const del = library.deleteMany(db, [b.id, c.id]);
  assert.equal(del.removed, 2);
  assert.equal(library.listGames(db, {}).length, 1);
  assert.throws(() => library.updateMany(db, [], { favorite: true }), /Choose at least one game/);
});

test("category filter and single-game category edit", async t => {
  const { db } = freshDb(t);
  const g = library.createGame(db, { name: "Cat Game", categories: ["Puzzle"] });
  const cat = library.lookups(db).categories.find(x => x.name === "Puzzle");
  assert.deepEqual(library.listGames(db, { categoryId: cat.id }).map(x => x.id), [g.id]);
  library.updateGame(db, g.id, { categories: ["Puzzle", "RPG"] });
  assert.deepEqual(library.getGame(db, g.id).categories.map(x => x.name).sort(), ["Puzzle", "RPG"]);
});

test("Lutris importer: installed games from pga.db (wine + linux), executable from YAML", async t => {
  const { DatabaseSync } = require("node:sqlite");
  const { dir, db } = freshDb(t);
  const homedir = path.join(dir, "home");
  fs.mkdirSync(path.join(homedir, ".local", "share", "lutris"), { recursive: true });
  fs.mkdirSync(path.join(homedir, ".config", "lutris", "games"), { recursive: true });
  const gameDir = path.join(homedir, "Games", "wine-game");
  fs.mkdirSync(gameDir, { recursive: true });
  const linDir = path.join(homedir, "Games", "lin-game");
  fs.mkdirSync(linDir, { recursive: true });
  fs.writeFileSync(path.join(linDir, "game.sh"), "#!/bin/sh\n");
  const pga = new DatabaseSync(path.join(homedir, ".local", "share", "lutris", "pga.db"));
  pga.exec(
    "CREATE TABLE games (id INTEGER PRIMARY KEY, name TEXT, slug TEXT, runner TEXT, executable TEXT, directory TEXT, playtime REAL, lastplayed INTEGER, installed INTEGER)"
  );
  pga.prepare("INSERT INTO games VALUES (1, 'Wine Game', 'wine-game', 'wine', '', ?, 5400, 0, 1)").run(gameDir);
  pga.prepare("INSERT INTO games VALUES (2, 'Linux Game', 'lin-game', 'linux', ?, ?, 0, NULL, 1)").run(path.join(linDir, "game.sh"), linDir);
  pga.prepare("INSERT INTO games VALUES (3, 'Gone Game', 'gone', 'wine', '', '/nope', 0, NULL, 0)").run();
  pga.close();
  fs.writeFileSync(path.join(homedir, ".config", "lutris", "games", "wine-game.yml"), "game:\n  exe: drive_c/Game/game.exe\n");

  const importer = require("../electron/modules/core/library-import.js");
  const res = importer.scanSource("lutris", { homedir });
  assert.deepEqual(res.scannedSources, ["lutris"]);
  assert.equal(res.entries.length, 2);
  const wine = res.entries.find(e => e.externalId === "lutris:1");
  assert.equal(wine.windows, true);
  assert.equal(wine.executable, path.join(gameDir, "drive_c", "Game", "game.exe"));
  assert.ok(wine.prefix.includes(path.join("Games", "lutris")));
  const lin = res.entries.find(e => e.externalId === "lutris:2");
  assert.equal(lin.windows, false);
  assert.equal(lin.executable, path.join(linDir, "game.sh"));
  assert.equal(lin.prefix, "");

  const summary = await importer.importEntries({ db, entries: res.entries, library, scannedSources: res.scannedSources });
  assert.equal(summary.imported, 2);
  const listed = library.listGames(db, { sort: "name" });
  const wineGame = listed.find(g => g.name === "Wine Game");
  const detail = library.getGame(db, wineGame.id);
  assert.equal(detail.launchConfig.runner, "proton");
  assert.equal(detail.source, "Lutris");
  assert.equal(detail.imported.externalId, "lutris:1");
  assert.equal(detail.playtimeSeconds, 5400, "Lutris pga.db playtime (seconds) lands on the game");

  // a re-import never shrinks a larger total the user already has
  library.updateGame(db, wineGame.id, { playtimeSeconds: 9000 });
  await importer.importEntries({ db, entries: res.entries, library, scannedSources: res.scannedSources });
  assert.equal(library.getGame(db, wineGame.id).playtimeSeconds, 9000);

  // a lowered (non-manual) total is raised again by the next import
  library.updateGame(db, wineGame.id, { playtimeSeconds: 1000 });
  await importer.importEntries({ db, entries: res.entries, library, scannedSources: res.scannedSources });
  assert.equal(library.getGame(db, wineGame.id).playtimeSeconds, 5400);

  // a manual correction (setPlaytime) is authoritative and survives re-imports
  library.setPlaytime(db, wineGame.id, 1000);
  await importer.importEntries({ db, entries: res.entries, library, scannedSources: res.scannedSources });
  assert.equal(library.getGame(db, wineGame.id).playtimeSeconds, 1000);

  // a regular edit (updateGame) clears the manual lock so imports can sync it again
  library.updateGame(db, wineGame.id, { playtimeSeconds: 1200 });
  await importer.importEntries({ db, entries: res.entries, library, scannedSources: res.scannedSources });
  assert.equal(library.getGame(db, wineGame.id).playtimeSeconds, 5400);

  // the lock is per game and is cleaned up when the game is deleted
  const other = library.createGame(db, { name: "Other Manual", playtimeSeconds: 100 });
  library.setPlaytime(db, other.id, 500);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key = ?").get(library.playtimeLockKey(other.id)).n, 1);
  library.deleteGame(db, other.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key = ?").get(library.playtimeLockKey(other.id)).n, 0);
});
