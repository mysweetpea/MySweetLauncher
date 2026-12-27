/**
 * scripts/rebucket-categories.mjs: legacy Playable categories (retired "Combat" bucket, or a
 * multiplayer category that still carries any genre) are rebuilt from the stored genres/tags; a
 * second run is a no-op. Migration v14 multiplayer-no-genre strips legacy multiplayer genres and
 * keeps the category row's identity (id + guid) when it renames in place.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { openDatabase, runMigrations } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const script = path.join(import.meta.dirname, "..", "scripts", "rebucket-categories.mjs");

const cleanup = (db, dir) => () => {
  try {
    db.close();
  } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
};

const categoriesOf = (db, id) =>
  db
    .prepare("SELECT c.id AS id, c.name AS name FROM game_categories gc JOIN categories c ON c.id = gc.category_id WHERE gc.game_id = ?")
    .all(id);

test("rebucket-categories rewrites a retired Combat category and is a no-op the second time", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-rebucket-"));
  const dbPath = path.join(dir, "test.db");
  const db = openDatabase(dbPath);
  t.after(cleanup(db, dir));
  const g = library.createGame(db, {
    name: "Brawlhalla",
    genres: ["Action", "Fighting"],
    tags: ["Fighting", "2D Fighter", "Local Multiplayer"],
    categories: ["Store: 🔵Steam🔵", "Playable: 👥Multiplayer 🐦Competitive🐦 ⚔️Combat⚔️"],
  });

  const legacy = categoriesOf(db, g.id).find(row => row.name.includes("Combat"));
  const legacyGuid = db.prepare("SELECT guid FROM categories WHERE id = ?").get(legacy.id).guid;

  const out = execFileSync(process.execPath, [script, dbPath], { encoding: "utf8" });
  assert.match(out, /backup: .*\.bak-rebucket-/);
  // a multiplayer category never keeps a genre: the rebuild drops the retired genre part
  assert.match(out, /Brawlhalla: Playable: 👥Multiplayer 🐦Competitive🐦 ⚔️Combat⚔️\s+->\s+Playable: 👥Multiplayer 🐦Competitive🐦/);
  // renamed in place: the category row keeps its id and guid (filter presets reference it)
  assert.match(out, /1 game\(s\) re-bucketed, 0 retired categories removed/);
  const renamed = categoriesOf(db, g.id).find(row => row.name === "Playable: 👥Multiplayer 🐦Competitive🐦");
  assert.ok(renamed, "renamed, not recreated");
  assert.equal(renamed.id, legacy.id);
  assert.equal(db.prepare("SELECT guid FROM categories WHERE id = ?").get(renamed.id).guid, legacyGuid);

  const names = categoriesOf(db, g.id).map(row => row.name);
  assert.ok(names.includes("Playable: 👥Multiplayer 🐦Competitive🐦"));
  assert.ok(!names.some(name => name.includes("Combat")));
  assert.ok(names.includes("Store: 🔵Steam🔵"));

  // already on a current bucket → nothing to rewrite
  const again = execFileSync(process.execPath, [script, dbPath], { encoding: "utf8" });
  assert.match(again, /0 game\(s\) re-bucketed, 0 retired categories removed/);
});

test("rebucket-categories also strips a current genre bucket from a multiplayer category", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-rebucket-multi-"));
  const dbPath = path.join(dir, "test.db");
  const db = openDatabase(dbPath);
  t.after(cleanup(db, dir));
  const g = library.createGame(db, {
    name: "Counter-Strike 2",
    genres: ["Shooter"],
    tags: ["FPS"],
    categories: ["Playable: 👥Multiplayer 🐦Competitive🐦 🎯Shooter🎯"],
  });

  const out = execFileSync(process.execPath, [script, dbPath], { encoding: "utf8" });
  assert.match(out, /Counter-Strike 2: Playable: 👥Multiplayer 🐦Competitive🐦 🎯Shooter🎯\s+->\s+Playable: 👥Multiplayer 🐦Competitive🐦/);
  assert.deepEqual(categoriesOf(db, g.id).map(row => row.name), ["Playable: 👥Multiplayer 🐦Competitive🐦"]);
});

test("migration v14 strips the genre part from legacy multiplayer categories, keeping the row identity", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-v14-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(cleanup(db, dir));
  const cs2 = library.createGame(db, { name: "CS2", categories: ["Playable: 👥Multiplayer 🐦Competitive🐦 🎯Shooter🎯"] });
  const brawl = library.createGame(db, {
    name: "Brawlhalla",
    categories: ["Playable: 👥Multiplayer 🐦Competitive🐦 🥊Fighting🥊"],
  });
  const doom = library.createGame(db, { name: "Doom", categories: ["Playable: 👤Singleplayer 🎯Shooter🎯"] });
  const cs2Before = categoriesOf(db, cs2.id)[0];
  const brawlBefore = categoriesOf(db, brawl.id)[0];
  const guidBefore = db.prepare("SELECT guid FROM categories WHERE id = ?").get(cs2Before.id).guid;

  db.exec("PRAGMA user_version = 13");
  runMigrations(db);

  // the first row is renamed in place: same id, same guid (filter presets reference the guid)
  const cs2After = categoriesOf(db, cs2.id);
  assert.deepEqual(cs2After.map(row => row.name), ["Playable: 👥Multiplayer 🐦Competitive🐦"]);
  assert.equal(cs2After[0].id, cs2Before.id);
  assert.equal(db.prepare("SELECT guid FROM categories WHERE id = ?").get(cs2After[0].id).guid, guidBefore);
  // the second legacy row merges into the renamed one and is dropped
  assert.deepEqual(categoriesOf(db, brawl.id).map(row => row.name), ["Playable: 👥Multiplayer 🐦Competitive🐦"]);
  assert.equal(db.prepare("SELECT id FROM categories WHERE id = ?").get(brawlBefore.id), undefined);
  // singleplayer genres stay untouched
  assert.deepEqual(categoriesOf(db, doom.id).map(row => row.name), ["Playable: 👤Singleplayer 🎯Shooter🎯"]);
  const left = db.prepare("SELECT name FROM categories WHERE name LIKE 'Playable:%' COLLATE NOCASE").all().map(r => r.name);
  assert.deepEqual(left.sort(), ["Playable: 👤Singleplayer 🎯Shooter🎯", "Playable: 👥Multiplayer 🐦Competitive🐦"]);
});

test("migration v14 drops an orphaned legacy multiplayer category without spawning an empty one", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-v14-orphan-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(cleanup(db, dir));
  db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run(
    "orphan-guid",
    "Playable: 👥Multiplayer 🐉Casual🐉 🎯Shooter🎯"
  );
  db.exec("PRAGMA user_version = 13");
  runMigrations(db);
  const left = db.prepare("SELECT name FROM categories WHERE name LIKE 'Playable:%' COLLATE NOCASE").all().map(r => r.name);
  assert.deepEqual(left, [], "the orphan row is gone and no genre-free row was created for it");
});

test("rebucket-categories fills a genre-less Playable category and --all re-derives current buckets", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-rebucket-all-"));
  const dbPath = path.join(dir, "test.db");
  const db = openDatabase(dbPath);
  t.after(cleanup(db, dir));
  const osu = library.createGame(db, {
    name: "osu!",
    genres: ["Music"],
    tags: ["Music"],
    categories: ["Playable: 👤Singleplayer"],
  });
  const wrong = library.createGame(db, {
    name: "Rhythm Quest",
    genres: ["Music"],
    tags: ["Rhythm", "Music"],
    categories: ["Playable: 👤Singleplayer 🎯Shooter🎯"],
  });

  // dry run reports the change and writes nothing
  const preview = execFileSync(process.execPath, [script, dbPath, "--all", "--dry-run"], { encoding: "utf8" });
  assert.match(preview, /dry run/);
  assert.match(preview, /osu!: Playable: 👤Singleplayer\s+->\s+Playable: 👤Singleplayer 🎵Music🎵/);
  assert.match(preview, /Rhythm Quest: Playable: 👤Singleplayer 🎯Shooter🎯\s+->\s+Playable: 👤Singleplayer 🎵Music🎵/);
  assert.deepEqual(categoriesOf(db, osu.id).map(row => row.name), ["Playable: 👤Singleplayer"]);
  assert.deepEqual(categoriesOf(db, wrong.id).map(row => row.name), ["Playable: 👤Singleplayer 🎯Shooter🎯"]);

  // default pass fills the genre-less row but leaves a current bucket alone
  execFileSync(process.execPath, [script, dbPath], { encoding: "utf8" });
  assert.deepEqual(categoriesOf(db, osu.id).map(row => row.name), ["Playable: 👤Singleplayer 🎵Music🎵"]);
  assert.deepEqual(categoriesOf(db, wrong.id).map(row => row.name), ["Playable: 👤Singleplayer 🎯Shooter🎯"]);

  // --all re-derives the stale bucket
  execFileSync(process.execPath, [script, dbPath, "--all"], { encoding: "utf8" });
  assert.deepEqual(categoriesOf(db, wrong.id).map(row => row.name), ["Playable: 👤Singleplayer 🎵Music🎵"]);
});


test("rebucket-categories default pass retires Signature-only cards, keeps promoted GENRES cards and manual pins", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-rebucket-broad-"));
  const dbPath = path.join(dir, "test.db");
  const db = openDatabase(dbPath);
  t.after(cleanup(db, dir));
  const borderlands = library.createGame(db, {
    name: "Borderlands 4",
    genres: ["Action", "Shooter"],
    tags: ["Looter Shooter", "FPS", "Open World"],
    categories: ["Playable: 👤Singleplayer 🎯Looter Shooter🎯"],
  });
  const pinned = library.createGame(db, {
    name: "Pinned Looter",
    genres: ["Action", "Shooter"],
    tags: ["Looter Shooter", "FPS"],
    categories: ["Playable: 👤Singleplayer 🎯Looter Shooter🎯"],
  });
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(`bucketmanual:${pinned.id}`, "1");
  const tower = library.createGame(db, {
    name: "Kingdom Rush 5",
    genres: ["Strategy"],
    tags: ["Tower Defense", "Tower Defence"],
    categories: ["Playable: 👤Singleplayer 🏰Tower Defense🏰"],
  });
  const metro = library.createGame(db, {
    name: "Supraland",
    genres: ["Adventure"],
    tags: ["Metroidvania"],
    categories: ["Playable: 👤Singleplayer 🍄Metroidvania🍄"],
  });
  const deck = library.createGame(db, {
    name: "Slay the Spire",
    genres: ["Strategy"],
    tags: ["Roguelike", "Deckbuilder", "Roguelike Deckbuilder"],
    categories: ["Playable: 👤Singleplayer 🃏Roguelike Deckbuilder🃏"],
  });
  const custom = library.createGame(db, {
    name: "Custom Novel",
    genres: ["Visual Novel"],
    tags: ["Story Rich"],
    categories: ["Playable: 👤Singleplayer 🎮Visual Novel🎮"],
  });
  const customTwo = library.createGame(db, {
    name: "Custom Novel 2",
    genres: ["Visual Novel"],
    tags: ["Story Rich"],
    categories: ["Playable: 👤Singleplayer 🎮Visual Novel🎮"],
  });

  const out = execFileSync(process.execPath, [script, dbPath], { encoding: "utf8" });
  assert.match(out, /Borderlands 4: Playable: 👤Singleplayer 🎯Looter Shooter🎯\s+->\s+Playable: 👤Singleplayer 🎯Shooter🎯/);
  assert.deepEqual(categoriesOf(db, borderlands.id).map(row => row.name), ["Playable: 👤Singleplayer 🎯Shooter🎯"]);
  assert.deepEqual(categoriesOf(db, pinned.id).map(row => row.name), ["Playable: 👤Singleplayer 🎯Looter Shooter🎯"]);
  assert.deepEqual(categoriesOf(db, tower.id).map(row => row.name), ["Playable: 👤Singleplayer 🏰Tower Defense🏰"]);
  assert.deepEqual(categoriesOf(db, metro.id).map(row => row.name), ["Playable: 👤Singleplayer 🍄Metroidvania🍄"]);
  assert.deepEqual(categoriesOf(db, deck.id).map(row => row.name), ["Playable: 👤Singleplayer 🃏Roguelike Deckbuilder🃏"]);
  assert.deepEqual(categoriesOf(db, custom.id).map(row => row.name), ["Playable: 👤Singleplayer 🎮Visual Novel🎮"]);
  assert.deepEqual(categoriesOf(db, customTwo.id).map(row => row.name), ["Playable: 👤Singleplayer 🎮Visual Novel🎮"]);
  execFileSync(process.execPath, [script, dbPath, "--all"], { encoding: "utf8" });
  assert.deepEqual(categoriesOf(db, custom.id).map(row => row.name), ["Playable: 👤Singleplayer 🎮Visual Novel🎮"]);
  assert.deepEqual(categoriesOf(db, customTwo.id).map(row => row.name), ["Playable: 👤Singleplayer 🎮Visual Novel🎮"]);
});
