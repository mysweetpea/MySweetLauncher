const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { openDatabase, runMigrations, SCHEMA_VERSION } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");

const FIXTURE = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures/library-fixture.json"), "utf8")
);

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-lib-test-"));
  const file = path.join(dir, "test.db");
  const db = openDatabase(file);
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir, file };
}

function seed(db) {
  return FIXTURE.map(input => library.createGame(db, input));
}

function names(games) {
  return games.map(game => game.name);
}

test("fresh database migrates to the library schema", t => {
  const { db } = freshDb(t);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map(row => row.name);
  for (const table of [
    "kv",
    "games",
    "platforms",
    "genres",
    "tags",
    "features",
    "series",
    "companies",
    "completion_statuses",
    "game_genres",
    "game_tags",
    "game_features",
    "game_links",
    "media",
    "launch_configs",
    "play_sessions",
  ]) {
    assert.ok(tables.includes(table), `missing table ${table}`);
  }
  const statuses = db.prepare("SELECT COUNT(*) AS n FROM completion_statuses").get().n;
  assert.equal(statuses, 4, "seeded completion statuses");
});

test("upgrade from v1 keeps existing rows and adds the library tables", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-lib-upgrade-"));
  const file = path.join(dir, "test.db");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const legacy = new DatabaseSync(file);
  legacy.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  legacy.exec("INSERT INTO kv (key, value) VALUES ('keep', 'me')");
  legacy.exec("PRAGMA user_version = 1");
  legacy.close();

  const db = openDatabase(file);
  t.after(() => db.close());
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare("SELECT value FROM kv WHERE key = 'keep'").get().value, "me");
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'games'").get());
});

test("createGame validates input", t => {
  const { db } = freshDb(t);
  assert.throws(() => library.createGame(db, { name: "" }), /Name is required/);
  assert.throws(() => library.createGame(db, { name: "x", rating: 9 }), /Rating must be/);
  assert.throws(() => library.createGame(db, { name: "x", rating: "abc" }), /Rating must be/);
  assert.throws(() => library.createGame(db, { name: "x", releaseDate: "2017-2-1" }), /YYYY-MM-DD/);
  assert.throws(() => library.createGame(db, { name: "x", releaseDate: "2017-02-31" }), /real date/);
  assert.throws(
    () => library.createGame(db, { name: "x", links: [{ url: "ftp://example.com/x" }] }),
    /http/
  );
  assert.throws(
    () => library.createGame(db, { name: "x", links: [{ url: "not a url" }] }),
    /valid URL/
  );
  assert.equal(library.listGames(db).length, 0, "nothing written after validation failures");
});

test("create, read, update and delete a game with relations", t => {
  const { db } = freshDb(t);

  const created = library.createGame(db, {
    name: "  Hollow Knight  ",
    platform: "PC",
    status: "On Hold",
    rating: 4,
    releaseDate: "2017-02-24",
    developer: "Team Cherry",
    publisher: "Team Cherry",
    series: "Hollow Knight",
    genres: ["Metroidvania", "Action", "metroidvania"],
    tags: ["favorite"],
    features: ["Singleplayer"],
    source: "Steam",
    notes: "Great.",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/367520/" }],
    playtimeSeconds: 5400,
    playCount: 3,
  });

  assert.ok(created.id);
  assert.equal(created.name, "Hollow Knight");
  assert.equal(created.sortName, "hollow knight");
  assert.deepEqual(created.platform, { id: created.platform.id, name: "PC" });
  assert.equal(created.status.name, "On Hold");
  assert.equal(created.rating, 4);
  assert.equal(created.developer.name, "Team Cherry");
  assert.equal(created.publisher.name, "Team Cherry");
  assert.equal(created.series.name, "Hollow Knight");
  assert.deepEqual(
    created.genres.map(g => g.name),
    ["Action", "Metroidvania"],
    "genres deduped (case-insensitive) and ordered"
  );
  assert.deepEqual(created.tags.map(t => t.name), ["favorite"]);
  assert.deepEqual(created.features.map(f => f.name), ["Singleplayer"]);
  assert.equal(created.links.length, 1);
  assert.equal(created.links[0].kind, "store");
  assert.equal(created.links[0].label, "Steam");
  assert.equal(created.playtimeSeconds, 5400);
  assert.equal(created.playCount, 3);
  assert.equal(created.favorite, false);
  assert.equal(created.hidden, false);
  assert.equal(created.releaseDate, "2017-02-24");
  assert.equal(created.notes, "Great.");
  assert.equal(created.source, "Steam");
  assert.deepEqual(created.media, { cover: null, background: null, icon: null, logo: null });
  assert.equal(created.launchConfig, null);
  assert.deepEqual(created.sessions, []);

  // update: partial patch only touches what is given
  const updated = library.updateGame(db, created.id, {
    rating: 5,
    tags: ["favorite", "indie"],
    platform: "",
    links: [{ url: "https://example.com/wiki", label: "Wiki" }],
    favorite: true,
  });
  assert.equal(updated.rating, 5);
  assert.deepEqual(updated.tags.map(x => x.name), ["favorite", "indie"]);
  assert.equal(updated.platform, null, "empty platform clears the relation");
  assert.equal(updated.name, "Hollow Knight", "untouched fields kept");
  assert.equal(updated.links.length, 1);
  assert.equal(updated.links[0].label, "Wiki");
  assert.equal(updated.links[0].kind, "other");
  assert.equal(updated.favorite, true);
  assert.ok(updated.updatedAt >= created.updatedAt);

  assert.throws(() => library.updateGame(db, "missing-id", { rating: 1 }), /Game not found/);

  // delete
  assert.equal(library.deleteGame(db, created.id), true);
  assert.equal(library.getGame(db, created.id), null);
  assert.equal(library.deleteGame(db, created.id), false, "second delete is a no-op");
});

test("deleting a game cascades to relations and media", t => {
  const { db } = freshDb(t);
  const game = library.createGame(db, {
    name: "Cascade",
    genres: ["Action"],
    tags: ["t"],
    links: [{ url: "https://example.com" }],
  });
  library.setMedia(db, game.id, "cover", "cover.png");
  db.prepare("INSERT INTO play_sessions (game_id, started_at, seconds) VALUES (?, ?, ?)").run(
    game.id,
    "2026-01-01T00:00:00.000Z",
    60
  );
  db.prepare("INSERT INTO launch_configs (game_id, executable) VALUES (?, ?)").run(
    game.id,
    "/bin/true"
  );

  assert.equal(library.deleteGame(db, game.id), true);
  const leftovers = [
    db.prepare("SELECT COUNT(*) AS n FROM game_genres WHERE game_id = ?").get(game.id).n,
    db.prepare("SELECT COUNT(*) AS n FROM game_tags WHERE game_id = ?").get(game.id).n,
    db.prepare("SELECT COUNT(*) AS n FROM game_links WHERE game_id = ?").get(game.id).n,
    db.prepare("SELECT COUNT(*) AS n FROM media WHERE game_id = ?").get(game.id).n,
    db.prepare("SELECT COUNT(*) AS n FROM play_sessions WHERE game_id = ?").get(game.id).n,
    db.prepare("SELECT COUNT(*) AS n FROM launch_configs WHERE game_id = ?").get(game.id).n,
  ];
  assert.deepEqual(leftovers, [0, 0, 0, 0, 0, 0]);
});

test("lookups are shared case-insensitively and reused across games", t => {
  const { db } = freshDb(t);
  library.createGame(db, { name: "One", platform: "PC", status: "On Hold", developer: "Valve", genres: ["Action"] });
  library.createGame(db, { name: "Two", platform: "pc", status: "on hold", publisher: "valve", genres: ["action"] });

  const lookups = library.lookups(db);
  assert.equal(lookups.platforms.length, 1);
  assert.equal(lookups.platforms[0].name, "PC");
  assert.equal(lookups.companies.length, 1, "developer and publisher share the company table");
  assert.equal(lookups.genres.length, 1);
  assert.equal(lookups.completionStatuses.length, 4);
  assert.ok(lookups.runners.includes("proton"));
});

test("listGames filters and sorts fixture games", t => {
  const { db } = freshDb(t);
  const seeded = seed(db);
  const id = name => seeded.find(game => game.name === name).id;
  const lookups = library.lookups(db);
  const genreId = name => lookups.genres.find(g => g.name === name).id;
  const tagId = name => lookups.tags.find(t => t.name === name).id;
  const statusId = name => lookups.completionStatuses.find(s => s.name === name).id;
  const platformId = name => lookups.platforms.find(p => p.name === name).id;

  assert.equal(seeded.length, 8);

  // default list hides the hidden game
  assert.deepEqual(names(library.listGames(db)), [
    "Celeste",
    "DOOM Eternal",
    "Factorio",
    "Hades",
    "Hollow Knight",
    "Stardew Valley",
    "Tunic",
  ]);
  assert.equal(library.listGames(db, { includeHidden: true }).length, 8);
  assert.deepEqual(names(library.listGames(db, { includeHidden: true })).slice(0, 1), [
    "A Short Hike",
  ]);

  // search
  assert.deepEqual(names(library.listGames(db, { q: "cel" })), ["Celeste"]);
  assert.deepEqual(names(library.listGames(db, { q: "HOLLOW" })), ["Hollow Knight"]);
  assert.deepEqual(names(library.listGames(db, { q: "zzz" })), []);
  assert.deepEqual(names(library.listGames(db, { q: "100%" })), [], "LIKE wildcards are escaped");

  // filters
  assert.deepEqual(names(library.listGames(db, { statusId: statusId("Plan to Play") })), [
    "Hollow Knight",
    "Stardew Valley",
  ]);
  assert.deepEqual(names(library.listGames(db, { genreId: genreId("Action") })), [
    "DOOM Eternal",
    "Hades",
    "Hollow Knight",
  ]);
  assert.deepEqual(names(library.listGames(db, { tagId: tagId("cozy") })), ["Stardew Valley"]);
  assert.deepEqual(
    names(library.listGames(db, { tagId: tagId("cozy"), includeHidden: true })),
    ["A Short Hike", "Stardew Valley"]
  );
  assert.deepEqual(names(library.listGames(db, { platformId: platformId("Steam Deck") })), [
    "DOOM Eternal",
  ]);
  // combined filters
  assert.deepEqual(
    names(library.listGames(db, { genreId: genreId("Action"), statusId: statusId("Plan to Play") })),
    ["Hollow Knight"]
  );

  // sorting
  assert.deepEqual(names(library.listGames(db, { sort: "name", dir: "desc" })).slice(0, 2), [
    "Tunic",
    "Stardew Valley",
  ]);
  assert.deepEqual(names(library.listGames(db, { sort: "rating", dir: "desc" })).slice(0, 5), [
    "Celeste",
    "Stardew Valley",
    "Hollow Knight",
    "Hades",
    "Factorio",
  ]);
  assert.deepEqual(names(library.listGames(db, { sort: "rating", dir: "desc" })).slice(5), [
    "DOOM Eternal",
    "Tunic",
  ]);
  assert.equal(
    names(library.listGames(db, { sort: "release_date", dir: "asc" }))[0],
    "Stardew Valley"
  );
  assert.deepEqual(names(library.listGames(db, { sort: "playtime", dir: "desc" })).slice(0, 4), [
    "Stardew Valley",
    "Factorio",
    "Hades",
    "Hollow Knight",
  ]);
  assert.equal(
    names(library.listGames(db, { sort: "created", dir: "asc" }))[0],
    "Celeste"
  );

  // summaries carry the fields the grid/list views need
  const celeste = library.listGames(db, { q: "celeste" })[0];
  assert.equal(celeste.id, id("Celeste"));
  assert.equal(celeste.platform.name, "PC");
  assert.equal(celeste.status.name, "Completed");
  assert.equal(celeste.rating, 5);
  assert.equal(celeste.cover, false);
  assert.equal(celeste.hidden, false);
});

test("media upserts and clears per kind", t => {
  const { db } = freshDb(t);
  const game = library.createGame(db, { name: "Art" });
  assert.deepEqual(library.setMedia(db, game.id, "cover", "cover.png"), {
    cover: "cover.png",
    background: null,
    icon: null,
    logo: null,
  });
  assert.equal(library.setMedia(db, game.id, "cover", "cover.jpg").cover, "cover.jpg");
  assert.equal(library.setMedia(db, game.id, "background", "background.webp").background, "background.webp");
  const detail = library.getGame(db, game.id);
  assert.equal(detail.media.cover, "cover.jpg");
  assert.equal(detail.media.background, "background.webp");
  assert.equal(library.clearMedia(db, game.id, "cover").cover, null);
  assert.equal(library.getGame(db, game.id).media.background, "background.webp");
  assert.throws(() => library.setMedia(db, game.id, "banner", "x.png"), /Unknown artwork kind/);
  assert.throws(() => library.setMedia(db, "nope", "cover", "x.png"), /Game not found/);
});

test("install folder, size, tracking mode and scripts round-trip", t => {
  const { db } = freshDb(t);
  const created = library.createGame(db, { name: "Run Settings" });
  assert.equal(created.installDir, "");
  assert.equal(created.installSizeBytes, null);
  assert.equal(created.trackingMode, "folder");
  assert.deepEqual(created.scripts, { preLaunch: "", postLaunch: "", postExit: "" });

  const updated = library.updateGame(db, created.id, {
    installDir: "/mnt/games/drmfree/Some Game",
    installSizeBytes: 123456789,
    trackingMode: "process",
    scripts: { preLaunch: "echo pre", postLaunch: "echo started", postExit: "echo done" },
  });
  assert.equal(updated.installDir, "/mnt/games/drmfree/Some Game");
  assert.equal(updated.installSizeBytes, 123456789);
  assert.equal(updated.trackingMode, "process");
  assert.equal(updated.scripts.preLaunch, "echo pre");
  assert.equal(updated.scripts.postExit, "echo done");
  assert.equal(library.updateGame(db, created.id, { trackingMode: "none" }).trackingMode, "none");
  assert.throws(() => library.updateGame(db, created.id, { trackingMode: "magic" }), /Tracking mode/);
  assert.throws(() => library.updateGame(db, created.id, { installSizeBytes: -5 }), /Install size/);
  assert.equal(library.updateGame(db, created.id, { installSizeBytes: null }).installSizeBytes, null);
});

test("folderSize sums nested files and rejects non-folders", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-size-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "a.bin"), Buffer.alloc(1000));
  fs.writeFileSync(path.join(root, "bin", "b.bin"), Buffer.alloc(2500));
  const out = library.folderSize(root);
  assert.equal(out.bytes, 3500);
  assert.equal(out.files, 2);
  assert.throws(() => library.folderSize(path.join(root, "a.bin")), /Not a folder/);
  assert.throws(() => library.folderSize(path.join(root, "nope")), /Folder not found/);
  assert.equal(out.truncated, false);
});

test("scripts partial update keeps the other script columns", t => {
  const { db } = freshDb(t);
  const game = library.createGame(db, {
    name: "Scripts Merge",
    scripts: { preLaunch: "pre", postLaunch: "post", postExit: "exit" },
  });
  const patched = library.updateGame(db, game.id, { scripts: { postExit: "exit2" } });
  assert.deepEqual(patched.scripts, { preLaunch: "pre", postLaunch: "post", postExit: "exit2" });
});

test("completion state: Completed keeps a year+quarter, other statuses clear it, legacy names fold", t => {
  const { db } = freshDb(t);
  const statuses = db.prepare("SELECT name FROM completion_statuses ORDER BY sort_order").all().map(r => r.name);
  assert.deepEqual(statuses, ["Plan to Play", "On Hold", "Completed", "Abandoned"]);

  const game = library.createGame(db, { name: "State Game" });
  const now = new Date();
  const nowYear = now.getFullYear();
  const nowQuarter = Math.floor(now.getMonth() / 3) + 1;
  const catNames = id => library.getGame(db, id).categories.map(c => c.name);

  // Completing with no period stamps the current quarter and writes the category
  let saved = library.updateGame(db, game.id, { status: "Completed" });
  assert.equal(saved.status.name, "Completed");
  assert.equal(saved.completedYear, nowYear);
  assert.equal(saved.completedQuarter, nowQuarter);
  assert.ok(catNames(game.id).includes(`Completed: 🏆(${nowYear} | Q${nowQuarter})🏆`));

  // Choosing another quarter replaces the old category
  saved = library.updateGame(db, game.id, { completedYear: 2024, completedQuarter: 2 });
  assert.equal(saved.completedYear, 2024);
  assert.equal(saved.completedQuarter, 2);
  assert.deepEqual(catNames(game.id).filter(n => /^Completed:/.test(n)), ["Completed: 🏆(2024 | Q2)🏆"]);

  // Moving off Completed clears the period + category
  saved = library.updateGame(db, game.id, { status: "On Hold" });
  assert.equal(saved.completedYear, null);
  assert.equal(saved.completedQuarter, null);
  assert.deepEqual(catNames(game.id).filter(n => /^(Completed|Abandoned):/.test(n)), []);

  // Legacy status names fold into Completed (and default to this quarter like Completed itself)
  saved = library.updateGame(db, game.id, { status: "Played" });
  assert.equal(saved.status.name, "Completed");
  assert.equal(saved.completedYear, nowYear);
  saved = library.updateGame(db, game.id, { status: "Beaten" });
  assert.equal(saved.status.name, "Completed");
  assert.ok(saved.categories.some(c => /^Completed: 🏆\(\d{4} \| Q[1-4]\)🏆$/.test(c.name)));

  // The removed statuses fold to no status on write too (any spacing/case)
  saved = library.updateGame(db, game.id, { status: "Not  Played" });
  assert.equal(saved.status, null, "Not Played folds to no status");
  saved = library.updateGame(db, game.id, { status: "Playing" });
  assert.equal(saved.status, null, "Playing folds to no status");

  // An explicit null period (imports that never knew the quarter) stays empty, no category invented
  const imported = library.createGame(db, { name: "Imported Completed", status: "Completed", completedYear: null, completedQuarter: null });
  assert.equal(imported.status.name, "Completed");
  assert.equal(imported.completedYear, null);
  assert.equal(imported.completedQuarter, null);
  assert.deepEqual(imported.categories.filter(c => /^(Completed|Abandoned):/.test(c.name)), []);

  // bulk update carries the period too
  const second = library.createGame(db, { name: "Bulk State Game" });
  library.updateMany(db, [game.id, second.id], { status: "Completed", completedYear: 2023, completedQuarter: 4 });
  const both = [game.id, second.id].map(id => library.getGame(db, id));
  for (const g of both) {
    assert.equal(g.status.name, "Completed");
    assert.equal(g.completedYear, 2023);
    assert.equal(g.completedQuarter, 4);
    assert.ok(g.categories.some(c => c.name === "Completed: 🏆(2023 | Q4)🏆"));
  }

  // explorer carries status + period for hub rows / smart rules
  const explored = library.explorer(db).categories.flatMap(c => c.games).filter(g => g.id === game.id)[0];
  assert.equal(explored.status, "Completed");
  assert.equal(explored.completedYear, 2023);
  assert.equal(explored.completedQuarter, 4);
});

test("migration v23 backfills completed state from legacy categories and trims Beaten/Played", t => {
  const { db } = freshDb(t);
  const completed = db.prepare("SELECT id FROM completion_statuses WHERE name = 'Completed'").get().id;
  // Recreate the pre-trim world: Beaten + Played rows back, a v22 database
  db.prepare("INSERT INTO completion_statuses (name, sort_order) VALUES ('Beaten', 4), ('Played', 0)").run();
  const beatenId = db.prepare("SELECT id FROM completion_statuses WHERE name = 'Beaten'").get().id;
  const playedId = db.prepare("SELECT id FROM completion_statuses WHERE name = 'Played'").get().id;
  const oldGame = library.createGame(db, { name: "Old Completed", status: "Completed" });
  db.prepare("UPDATE games SET completion_status_id = ? WHERE id = ?").run(beatenId, oldGame.id);
  const playedGame = library.createGame(db, { name: "Old Played" });
  db.prepare("UPDATE games SET completion_status_id = ?, completed_year = NULL, completed_quarter = NULL WHERE id = ?").run(playedId, playedGame.id);
  // legacy category carrying the quarter + a game whose columns are empty
  const legacy = library.createGame(db, { name: "Legacy Category Game" });
  db.prepare("UPDATE games SET completion_status_id = NULL, completed_year = NULL, completed_quarter = NULL WHERE id = ?").run(legacy.id);
  const catId = db.prepare("INSERT INTO categories (guid, name) VALUES ('g-legacy', 'Completed: 🏆(2021 | Q3)🏆')").run().lastInsertRowid;
  db.prepare("INSERT INTO game_categories (game_id, category_id) VALUES (?, ?)").run(legacy.id, Number(catId));

  db.exec("PRAGMA user_version = 22");
  runMigrations(db);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  const names = db.prepare("SELECT name FROM completion_statuses ORDER BY sort_order").all().map(r => r.name);
  assert.deepEqual(names, ["Plan to Play", "On Hold", "Completed", "Abandoned"]);

  const folded = library.getGame(db, oldGame.id);
  assert.equal(folded.status.name, "Completed");
  assert.equal(library.getGame(db, playedGame.id).status.name, "Completed");
  const backfilled = library.getGame(db, legacy.id);
  assert.equal(backfilled.status.name, "Completed");
  assert.equal(backfilled.completedYear, 2021);
  assert.equal(backfilled.completedQuarter, 3);
  assert.ok(db.prepare("SELECT 1 FROM completion_statuses WHERE id = ?").get(completed));
});


test("migration v24 drops Not Played/Playing and clears games carrying them", t => {
  const { db } = freshDb(t);
  // real pre-v24 sort orders, so the migration's re-sort is actually exercised
  db.prepare(
    `UPDATE completion_statuses SET sort_order = CASE lower(name)
       WHEN 'plan to play' THEN 1 WHEN 'on hold' THEN 3 WHEN 'completed' THEN 4 WHEN 'abandoned' THEN 5 END`
  ).run();
  db.prepare("INSERT INTO completion_statuses (name, sort_order) VALUES ('Not Played', 0), ('Playing', 2)").run();
  const notPlayed = db.prepare("SELECT id FROM completion_statuses WHERE name = 'Not Played'").get().id;
  const playing = db.prepare("SELECT id FROM completion_statuses WHERE name = 'Playing'").get().id;
  const a = library.createGame(db, { name: "Was Not Played" });
  const b = library.createGame(db, { name: "Was Playing" });
  db.prepare("UPDATE games SET completion_status_id = ? WHERE id = ?").run(notPlayed, a.id);
  db.prepare("UPDATE games SET completion_status_id = ? WHERE id = ?").run(playing, b.id);

  db.exec("PRAGMA user_version = 23");
  runMigrations(db);
  const rows = db.prepare("SELECT name, sort_order FROM completion_statuses ORDER BY sort_order").all();
  assert.deepEqual(rows.map(r => r.name), ["Plan to Play", "On Hold", "Completed", "Abandoned"]);
  assert.deepEqual(rows.map(r => r.sort_order), [0, 1, 2, 3]);
  assert.equal(library.getGame(db, a.id).status, null, "Not Played clears to no status");
  assert.equal(library.getGame(db, b.id).status, null, "Playing clears to no status");
});
