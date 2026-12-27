/**
 * Playnite-style library explorer: category label parsing + explorer() query.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");

test("parseCategoryLabel splits Playnite category names into prefix + icon parts", () => {
  assert.deepEqual(
    library.parseCategoryLabel("Playable:            👤Singleplayer            ⚔️Combat⚔️"),
    {
      prefix: "Playable",
      parts: [
        { icon: "👤", text: "Singleplayer" },
        { icon: "⚔️", text: "Combat" },
      ],
    }
  );
  assert.deepEqual(library.parseCategoryLabel("Store:                🔵Steam🔵"), {
    prefix: "Store",
    parts: [{ icon: "🔵", text: "Steam" }],
  });
  assert.deepEqual(library.parseCategoryLabel("Completed:             🏆(2025 | Q2)🏆"), {
    prefix: "Completed",
    parts: [{ icon: "🏆", text: "(2025 | Q2)" }],
  });
  assert.deepEqual(library.parseCategoryLabel("Abandoned:             🗑️Incomplete Games🗑️"), {
    prefix: "Abandoned",
    parts: [{ icon: "🗑️", text: "Incomplete Games" }],
  });
  assert.deepEqual(library.parseCategoryLabel("A Oath for my Brothers and Sisters in Gaza"), {
    prefix: "",
    parts: [{ icon: "", text: "A Oath for my Brothers and Sisters in Gaza" }],
  });
  assert.deepEqual(library.parseCategoryLabel("Playable:              🤝Local                    🛋️Co-op🛋️"), {
    prefix: "Playable",
    parts: [
      { icon: "🤝", text: "Local" },
      { icon: "🛋️", text: "Co-op" },
    ],
  });
  assert.deepEqual(library.parseCategoryLabel("Store:                 🏴‍☠️Sailor🏴‍☠️"), {
    prefix: "Store",
    parts: [{ icon: "🏴‍☠️", text: "Sailor" }],
  });
  // editor-saved names collapse the padding to single spaces
  assert.deepEqual(library.parseCategoryLabel("Playable: 👤Singleplayer ⚔️Combat⚔️"), {
    prefix: "Playable",
    parts: [
      { icon: "👤", text: "Singleplayer" },
      { icon: "⚔️", text: "Combat" },
    ],
  });
});

test("explorer(): categories ordered by group with counts and embedded games", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnl-explorer-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const insertCat = (name, guid) =>
    Number(db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run(guid, name).lastInsertRowid);

  const steam = insertCat("Store:                🔵Steam🔵", "guid-steam");
  const playable = insertCat("Playable:            👤Singleplayer            ⚔️Combat⚔️", "guid-combat");
  const abandoned = insertCat("Abandoned:             🗑️Incomplete Games🗑️", "guid-abandoned");
  const empty = insertCat("Completed:             🏆(2025 | Q2)🏆", "guid-empty");

  const nameOf = id => db.prepare("SELECT name FROM categories WHERE id = ?").get(id).name;
  const a = library.createGame(db, { name: "Elden Ring" });
  const b = library.createGame(db, { name: "Dark Souls" });
  library.updateGame(db, a.id, { categories: [nameOf(steam), nameOf(playable), nameOf(abandoned)] });
  library.updateGame(db, b.id, { categories: [nameOf(steam), nameOf(playable)] });

  const fsx = require("node:fs");
  const artDir = path.join(dir, "artwork");
  fsx.mkdirSync(path.join(artDir, a.id), { recursive: true });
  fsx.writeFileSync(path.join(artDir, a.id, "cover.png"), "x");
  db.prepare("INSERT INTO media (game_id, kind, file) VALUES (?, 'cover', 'cover.png')").run(a.id);

  const out = library.explorer(db);
  assert.equal(out.total, 2);
  assert.deepEqual(out.categories.map(c => c.prefix), ["Abandoned", "Playable", "Store"]);
  const ab = out.categories.find(c => c.id === abandoned);
  assert.equal(ab.count, 1);
  assert.equal(ab.games[0].id, a.id);
  assert.equal(ab.games[0].cover, true);
  assert.deepEqual(ab.parts, [{ icon: "🗑️", text: "Incomplete Games" }]);
  const st = out.categories.find(c => c.id === steam);
  assert.equal(st.count, 2);
  assert.deepEqual(st.games.map(g => g.name), ["Dark Souls", "Elden Ring"]);
  assert.equal(out.categories.find(c => c.id === empty), undefined, "empty categories are hidden");
});

test("description round-trips and uncategorised games get an explorer row", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnl-desc-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const g = library.createGame(db, { name: "Hand Added", description: "A long description " + "x".repeat(500) });
  assert.equal(library.getGame(db, g.id).description, "A long description " + "x".repeat(500));
  library.updateGame(db, g.id, { description: "Edited description" });
  assert.equal(library.getGame(db, g.id).description, "Edited description");

  const ex = library.explorer(db);
  const loose = ex.categories.find(c => c.id === "uncategorised");
  assert.ok(loose, "uncategorised row exists");
  assert.equal(loose.count, 1);
  assert.equal(loose.games[0].name, "Hand Added");
  assert.equal(loose.parts[0].text, "Uncategorised");
  assert.equal(ex.categories[ex.categories.length - 1].id, "uncategorised", "loose row sits last");
});

test("explorer merges categories that parse to the same semantic label", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnl-merge-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // legacy padded Playnite category + the compact wizard-built one
  db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run(
    "g-legacy",
    "Playable:            👤Singleplayer            ⚔️Combat⚔️"
  );
  const a = library.createGame(db, { name: "Legacy Game" });
  library.updateGame(db, a.id, { categories: ["Playable:            👤Singleplayer            ⚔️Combat⚔️"] });
  const b = library.createGame(db, { name: "Wizard Game" });
  library.updateGame(db, b.id, { categories: ["Playable: 👤Singleplayer ⚔️Combat⚔️"] });
  library.updateGame(db, a.id, { categories: ["Playable:            👤Singleplayer            ⚔️Combat⚔️", "Playable: 👤Singleplayer ⚔️Combat⚔️"] });

  const out = library.explorer(db);
  const rows = out.categories.filter(c => c.prefix === "Playable");
  assert.equal(rows.length, 1, "one merged Playable row");
  assert.deepEqual(rows[0].games.map(g => g.name), ["Legacy Game", "Wizard Game"]);
  assert.equal(rows[0].count, 2, "game in both source categories counted once");
  assert.deepEqual(rows[0].parts.map(p => p.text), ["Singleplayer", "Combat"]);
});

test("explorer hides orphaned categories and deletes prune them", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnl-prune-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run("g-orphan", "Store: 🔵Steam🔵");
  const a = library.createGame(db, { name: "Prune A", categories: ["Playable: 👤Singleplayer ⚔️Combat⚔️"] });
  const b = library.createGame(db, { name: "Prune B", categories: ["Playable: 👤Singleplayer ⚔️Combat⚔️"] });
  assert.equal(library.explorer(db).categories.some(c => c.parts.some(p => p.text === "Steam")), false, "orphan row hidden");
  assert.equal(library.explorer(db).categories.length, 1, "only the linked category shows");
  library.deleteGame(db, a.id);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM categories").get().n, 1, "category kept while one game uses it");
  library.deleteMany(db, [b.id]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM categories").get().n, 0, "last delete prunes the category");
  assert.deepEqual(library.explorer(db), { total: 0, categories: [] });
});

test("explorer carries version + Steam appid for update indicators", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-pnl-steamid-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  library.createGame(db, {
    name: "Versioned Game",
    version: "v1.1.2",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/4001890/How_to_Fish/" }],
    categories: ["Playable: 👤Singleplayer ⚔️Combat⚔️"],
  });
  const game = library.explorer(db).categories.flatMap(c => c.games).find(g => g.name === "Versioned Game");
  assert.equal(game.version, "v1.1.2");
  assert.equal(game.steamAppId, "4001890");
});

test("tagVotes round-trip through getGame and are cleaned up on delete", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-tagvotes-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const game = library.createGame(db, { name: "Resident Evil 4 Remake", tagVotes: { Horror: 10 } });
  assert.deepEqual(library.getGame(db, game.id).tagVotes, { Horror: 10 });
  library.updateGame(db, game.id, { tagVotes: null });
  assert.equal(library.getGame(db, game.id).tagVotes, null);
  library.updateGame(db, game.id, { tagVotes: { Horror: 760, Dark: 358.4, "Bogus": 0, "": 5 } });
  assert.deepEqual(library.getGame(db, game.id).tagVotes, { Horror: 760, Dark: 358 });
  library.updateGame(db, game.id, { tagVotes: null });
  assert.equal(library.getGame(db, game.id).tagVotes, null);
  library.updateGame(db, game.id, { tagVotes: { Horror: 760 } });
  assert.equal(!!db.prepare("SELECT 1 FROM kv WHERE key = ?").get(`tagvotes:${game.id}`), true);
  library.deleteGame(db, game.id);
  assert.equal(db.prepare("SELECT 1 FROM kv WHERE key = ?").get(`tagvotes:${game.id}`), undefined);
});

test("bucketManual persists and tags duplicating a genre label are dropped", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-genre-tag-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const game = library.createGame(db, { name: "Manual Entry", genres: ["Party"], tags: ["Cartoony", "Party"] });
  assert.deepEqual(library.getGame(db, game.id).tags.map(x => x.name), ["Cartoony"], "genre duplicate tag dropped on create");
  library.updateGame(db, game.id, { bucketManual: true });
  assert.equal(library.getGame(db, game.id).bucketManual, true);
  library.updateGame(db, game.id, { bucketManual: false });
  assert.equal(library.getGame(db, game.id).bucketManual, false);
  library.updateGame(db, game.id, { genres: ["Shooter"] });
  const saved = library.getGame(db, game.id);
  assert.deepEqual(saved.genres.map(x => x.name), ["Shooter"]);
  assert.deepEqual(saved.tags.map(x => x.name), ["Cartoony"]);
});
