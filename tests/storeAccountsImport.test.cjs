// Store accounts → library import (electron/modules/core/store-accounts-import.js):
// owned games land in their Store category, installed flag comes from the scanners, Steam
// playtime raises the library total, the wishlist merges, and a game owned on two stores stays
// installed when either copy is installed (MAX(installed)).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/library-import.js");
const { importFromAccounts, importOptions } = require("../electron/modules/core/store-accounts-import.js");

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function freshDb(t) {
  const db = openDatabase(path.join(tmpDir(t, "msp-store-import-"), "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  return db;
}

const steamAccount = {
  store: "steam",
  connected: true,
  games: [
    { id: "620", name: "Portal 2", playTime: 7200, lastPlayed: "2026-01-02T00:00:00.000Z" },
    { id: "440", name: "Team Fortress 2" },
    { id: "999", name: "Half-Life 3" },
  ],
  wishlist: [{ id: "400", name: "Portal", addedAt: "2024-01-01T00:00:00.000Z" }],
};
const epicAccount = { store: "epic", connected: true, games: [{ id: "ns:cat:AlanWake2", name: "Alan Wake 2" }] };

function explorerGames(db) {
  return library.explorer(db).categories.flatMap(category => category.games.map(game => ({ ...game, cats: category.name })));
}

test("owned games import into their Store category with installed / not-installed flags", async t => {
  const db = freshDb(t);
  const summary = await importFromAccounts({
    db,
    library,
    importer,
    accounts: [steamAccount, epicAccount],
    options: { games: true, playtime: true, wishlist: true, steamLocal: null },
    settings: { mspWishlist: [{ appid: "500", name: "Left 4 Dead", addedAt: "2023-01-01" }] },
    detectInstalled: store => (store === "steam" ? new Set(["620"]) : new Set()),
  });
  assert.equal(summary.imported, 4);
  assert.equal(summary.errors.length, 0);
  assert.equal(new Set(summary.importedIds).size, 4, "imported ids are unique");
  const byId = new Map(library.listGames(db).map(game => [game.id, game.name]));
  assert.deepEqual(
    summary.importedIds.map(id => byId.get(id)).sort(),
    ["Alan Wake 2", "Half-Life 3", "Portal 2", "Team Fortress 2"],
    "imported ids resolve to the newly created games"
  );

  const portal = library.listGames(db).find(game => game.name === "Portal 2");
  assert.ok(portal, "Portal 2 is in the library");
  assert.equal(portal.playtimeSeconds, 7200, "Steam playtime (seconds) seeded the game");
  const detail = library.getGame(db, portal.id);
  assert.equal(detail.lastPlayedAt, "2026-01-02T00:00:00.000Z");

  // Store category exists and lists every owned game, installed or not
  const storeCat = library.explorer(db).categories.find(category => category.name === "Store: 🔵Steam🔵");
  assert.ok(storeCat, "Store: Steam category created");
  assert.deepEqual(storeCat.games.map(game => game.name).sort(), ["Half-Life 3", "Portal 2", "Team Fortress 2"]);
  const tf2 = storeCat.games.find(game => game.name === "Team Fortress 2");
  assert.equal(tf2.installed, false, "not installed");
  assert.equal(storeCat.games.find(game => game.name === "Portal 2").installed, true, "detected installed");

  const epicCat = library.explorer(db).categories.find(category => category.name === "Store: 🔵Epic Games🔵");
  assert.ok(epicCat);
  assert.equal(epicCat.games[0].installed, false);

  // wishlist merged without clobbering existing entries
  assert.equal(summary.wishlistAdded, 1);
  assert.deepEqual(summary.wishlist.map(item => item.appid).sort(), ["400", "500"]);
  assert.equal(summary.wishlist.find(item => item.appid === "500").addedAt, "2023-01-01");

  // second run is a no-op
  const again = await importFromAccounts({
    db,
    library,
    importer,
    accounts: [steamAccount, epicAccount],
    options: { games: true, playtime: true, wishlist: true, steamLocal: null },
    settings: { mspWishlist: summary.wishlist },
    detectInstalled: store => (store === "steam" ? new Set(["620"]) : new Set()),
  });
  assert.equal(again.imported, 0);
  assert.equal(again.importedIds.length, 0, "a no-op refresh marks nothing new");
  assert.equal(again.existing, 4);
  assert.equal(again.wishlistAdded, 0);
  assert.equal(again.playtimeChanged, 0);
});

test("a game owned on two stores stays installed when either copy is installed", async t => {
  const db = freshDb(t);
  const linkedSummary = await importFromAccounts({
    db,
    library,
    importer,
    accounts: [
      {
        store: "steam",
        connected: true,
        games: [{ id: "620", name: "Portal 2" }],
      },
      {
        store: "epic",
        connected: true,
        games: [{ id: "ns:cat:portal2", name: "Portal 2" }],
      },
    ],
    options: { games: true, playtime: true, wishlist: true, steamLocal: null },
    settings: {},
    detectInstalled: store => (store === "steam" ? new Set(["620"]) : new Set()),
  });
  assert.equal(linkedSummary.importedIds.length, 1, "only the newly created row is marked new");
  // Portal 2 was matched by name: the Epic owned entry links to the same game row
  const games = library.listGames(db).filter(game => game.name === "Portal 2");
  assert.equal(games.length, 1, "one library row for both stores");
  const row = db
    .prepare("SELECT game_id, source, installed FROM external_entries WHERE game_id = ? ORDER BY source")
    .all(games[0].id);
  assert.deepEqual(
    row.map(entry => [entry.source, Number(entry.installed)]),
    [
      ["epic", 0],
      ["steam", 1],
    ]
  );
  const explorerRow = explorerGames(db).find(game => game.id === games[0].id);
  assert.equal(explorerRow.installed, true, "installed if ANY store copy is installed");
});

test("import options can be switched off individually", async t => {
  const db = freshDb(t);
  const summary = await importFromAccounts({
    db,
    library,
    importer,
    accounts: [steamAccount],
    options: { games: false, playtime: true, wishlist: true, steamLocal: null },
    settings: {},
    detectInstalled: () => new Set(),
  });
  assert.equal(summary.imported, 0);
  assert.equal(library.listGames(db).length, 0, "games off → nothing imported");
  assert.equal(summary.wishlistAdded, 1, "wishlist still merges");
});

test("re-importing an owned game keeps the install path the scanner stored", async t => {
  const db = freshDb(t);
  // what scanSteam would have written for an installed copy
  const game = library.createGame(db, { name: "Portal 2", source: "steam" });
  const seen = new Date().toISOString();
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, executable, first_seen_at, last_seen_at) VALUES (?, 'steam', '620', '/games/Portal 2', 1, 'portal2.exe', ?, ?)"
  ).run(game.id, seen, seen);

  await importFromAccounts({
    db,
    library,
    importer,
    accounts: [steamAccount],
    options: { games: true, playtime: false, wishlist: false, steamLocal: null },
    settings: {},
    detectInstalled: store => (store === "steam" ? new Set(["620"]) : new Set()),
  });

  const row = db.prepare("SELECT install_path, executable FROM external_entries WHERE source = 'steam' AND external_id = '620'").get();
  assert.equal(row.install_path, "/games/Portal 2", "owned-list import must not wipe install_path");
  assert.equal(row.executable, "portal2.exe", "owned-list import must not wipe executable");
});

test("importOptions forces playtime off when owned games are switched off", async () => {
  assert.deepEqual(importOptions({ mspStoreImportOptions: { games: false, playtime: true, wishlist: true } }), {
    games: false,
    playtime: false,
    wishlist: true,
  });
  assert.deepEqual(importOptions({}), { games: true, playtime: true, wishlist: true });
});

test("an install appearing or vanishing flips installedChanged on the summary", async t => {
  const db = freshDb(t);
  const run = detectInstalled =>
    importFromAccounts({
      db,
      library,
      importer,
      accounts: [steamAccount],
      options: { games: true, playtime: false, wishlist: false, steamLocal: null },
      settings: {},
      detectInstalled,
    });
  const first = await run(() => new Set());
  assert.equal(first.installedChanged, 0);
  const second = await run(() => new Set(["620"]));
  assert.equal(second.installedChanged, 1, "installed 0 -> 1 is reported");
  // the owned list is sticky: an entry that is installed stays installed (the local scanners are
  // what flag a vanished install), so a later empty scan is not a change
  assert.equal((await run(() => new Set())).installedChanged, 0);
});

test("owned Steam import brings local Steam unlocks and playtime fallback with it", async t => {
  const db = freshDb(t);
  const local = {
    playtime: id => (id === "620" ? { seconds: 999, lastPlayed: "2026-02-02T00:00:00.000Z" } : null),
    achievements: id =>
      id === "620"
        ? {
            appid: "620",
            achievements: [
              { achID: "ACH_ONE", message: "First", description: "Do the first thing", achieved: true, unlockTime: "1700000000" },
              { achID: "ACH_TWO", message: "Second", description: "", achieved: false, unlockTime: null },
            ],
          }
        : null,
  };
  const call = () =>
    importFromAccounts({
      db,
      library,
      importer,
      accounts: [{ store: "steam", connected: true, games: [{ id: "620", name: "Portal 2" }, { id: "440", name: "Team Fortress 2" }] }],
      options: { games: true, playtime: true, wishlist: false, steamLocal: local },
      settings: {},
      detectInstalled: () => new Set(),
    });
  const summary = await call();
  assert.equal(summary.achievementsUnlocked, 1, "summary reports the newly unlocked count");
  assert.equal((await call()).achievementsUnlocked, 0, "a re-import unlocks nothing new");
  const game = library.listGames(db).find(item => item.name === "Portal 2");
  assert.ok(game, "owned game created");
  assert.equal(game.playtimeSeconds, 999, "local playtime fills in when the account had none");
  const rows = db
    .prepare("SELECT api_name, unlocked_at, unlock_source, origin FROM achievements WHERE game_id = ? ORDER BY sort_order")
    .all(game.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].api_name, "ACH_ONE");
  assert.equal(rows[0].origin, "steam");
  assert.equal(rows[0].unlock_source, "steam-local");
  assert.equal(rows[0].unlocked_at, new Date(1700000000 * 1000).toISOString());
  assert.equal(rows[1].unlocked_at, null);
});
