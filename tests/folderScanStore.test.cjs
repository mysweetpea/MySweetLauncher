const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase, runMigrations } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");

function cleanup(db, dir) {
  return () => {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  };
}

function addEntry(db, gameId, source, externalId, installPath) {
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(gameId, source, externalId, installPath, now, now);
}

test("migration v15 moves folder-scan games from the Other store into Folder Scan", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-v15-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(cleanup(db, dir));
  db.exec("PRAGMA foreign_keys = ON");

  const folderGame = library.createGame(db, {
    name: "Scanned One",
    categories: ["Store: 📦Other📦", "Playable: 👤Singleplayer"],
  });
  const otherGame = library.createGame(db, { name: "Manual Other", categories: ["Store: 📦Other📦"] });
  const steamGame = library.createGame(db, { name: "Steam Game", categories: ["Store: 🔵Steam🔵"] });
  addEntry(db, folderGame.id, "folder", "ext-folder-1", "/games/x");
  addEntry(db, steamGame.id, "steam", "10", "");

  db.exec("PRAGMA user_version = 14");
  runMigrations(db);

  const cats = id => library.getGame(db, id).categories.map(c => c.name);
  assert.ok(cats(folderGame.id).includes("Store: 📦Folder Scan📦"), "folder entry moves to the Folder Scan store");
  assert.ok(!cats(folderGame.id).includes("Store: 📦Other📦"), "old Other row is dropped from the folder game");
  assert.ok(cats(folderGame.id).includes("Playable: 👤Singleplayer"), "other categories stay");
  assert.deepEqual(cats(otherGame.id), ["Store: 📦Other📦"], "a non-folder Other game is untouched");
  assert.deepEqual(cats(steamGame.id), ["Store: 🔵Steam🔵"]);

  // re-running v15 is a no-op: the target row is reused and nothing is duplicated
  db.exec("PRAGMA user_version = 14");
  runMigrations(db);
  assert.deepEqual(cats(folderGame.id), ["Playable: 👤Singleplayer", "Store: 📦Folder Scan📦"]);
  assert.equal(
    Number(db.prepare("SELECT COUNT(*) AS n FROM categories WHERE name = ? COLLATE NOCASE").get("Store: 📦Folder Scan📦").n),
    1
  );
});

test("migration v15 drops the Other category when it only held folder-scan games", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-v15-clean-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(cleanup(db, dir));
  db.exec("PRAGMA foreign_keys = ON");

  const folderGame = library.createGame(db, { name: "Scanned Two", categories: ["Store: 📦Other📦"] });
  addEntry(db, folderGame.id, "folder", "ext-folder-2", "/games/y");
  // an existing Folder Scan category (and another folder game already in it) is reused, not duplicated
  const already = library.createGame(db, { name: "Scanned Three", categories: ["Store: 📦Folder Scan📦"] });
  addEntry(db, already.id, "folder", "ext-folder-3", "/games/z");

  db.exec("PRAGMA user_version = 14");
  runMigrations(db);

  const names = db.prepare("SELECT name FROM categories WHERE name LIKE 'Store:%'").all().map(r => r.name);
  assert.deepEqual(names, ["Store: 📦Folder Scan📦"]);
  assert.deepEqual(library.getGame(db, folderGame.id).categories.map(c => c.name), ["Store: 📦Folder Scan📦"]);
});
