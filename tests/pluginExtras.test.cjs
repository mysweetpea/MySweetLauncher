const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-plugin-extras-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, dir };
}

test("relatedGames: series first, then developer, then publisher, excluding self", t => {
  const { db } = freshDb(t);
  const a = library.createGame(db, { name: "Hades", series: "Hades Saga", developer: "Supergiant Games", publisher: "Supergiant" });
  const b = library.createGame(db, { name: "Hades II", series: "Hades Saga", developer: "Supergiant Games", publisher: "Supergiant" });
  const c = library.createGame(db, { name: "Bastion", developer: "Supergiant Games", publisher: "Supergiant" });
  const d = library.createGame(db, { name: "Transistor", publisher: "Supergiant" });
  const e = library.createGame(db, { name: "Unrelated", developer: "Other", publisher: "Other" });

  const related = library.relatedGames(db, a.id);
  assert.deepEqual(related.map(item => item.name), ["Hades II", "Bastion", "Transistor"]);
  assert.equal(related[0].reason, "series");
  assert.equal(related[1].reason, "developer");
  assert.equal(related[2].reason, "publisher");
  assert.ok(!related.some(item => item.id === a.id || item.id === e.id));
  assert.deepEqual(library.relatedGames(db, e.id), []);
});

test("verifyInstallations: flags missing executables and updates imported install flags", async t => {
  const { db, dir } = freshDb(t);
  const goodExe = path.join(dir, "good.exe");
  fs.writeFileSync(goodExe, "MZ");
  const good = library.createGame(db, { name: "Good Game", launchConfig: { runner: "proton", executable: goodExe, workingDir: dir } });
  const bad = library.createGame(db, { name: "Gone Game", launchConfig: { runner: "proton", executable: path.join(dir, "gone.exe"), workingDir: dir } });
  const steam = library.createGame(db, { name: "Steam Game", launchConfig: { runner: "steam", executable: "steam://rungameid/1" } });

  const existingPath = path.join(dir, "installed-dir");
  fs.mkdirSync(existingPath);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, executable, first_seen_at, last_seen_at) VALUES (?, 'folder', 'x1', ?, 1, '', ?, ?)"
  ).run(steam.id, existingPath, now, now);
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, executable, first_seen_at, last_seen_at) VALUES (?, 'folder', 'x2', ?, 1, '', ?, ?)"
  ).run(good.id, path.join(dir, "vanished-dir"), now, now);

  const result = await library.verifyInstallations(db);
  assert.equal(result.checked, 2, "steam runner is skipped for executable checks");
  assert.deepEqual(result.missing.map(item => item.name), ["Gone Game"]);
  assert.equal(result.missing[0].id, bad.id);
  assert.equal(result.entriesChecked, 2);
  assert.equal(result.entriesFlagged, 1);
  const list = library.listGames(db, {});
  assert.equal(list.find(g => g.name === "Gone Game").missing, false, "launch-config-only games report through the missing list, not the imported missing flag");
  const goodRow = list.find(g => g.name === "Good Game");
  assert.equal(goodRow.missing, true, "vanished import path sets installed=0 → missing");
  assert.equal(list.find(g => g.name === "Steam Game").missing, false);
  // second run: nothing new to flag (idempotent)
  assert.equal((await library.verifyInstallations(db)).entriesFlagged, 0);
});

test("yearReview: aggregates sessions, top games, monthly buckets, unlocks and additions", t => {
  const { db } = freshDb(t);
  const a = library.createGame(db, { name: "Hades", playtimeSeconds: 7200, playCount: 2, createdAt: "2025-03-01T10:00:00.000Z" });
  const b = library.createGame(db, { name: "Celeste", playtimeSeconds: 1800, playCount: 1, createdAt: "2026-02-10T10:00:00.000Z" });

  const insertSession = db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)");
  insertSession.run(a.id, "2026-01-15T10:00:00.000Z", "2026-01-15T11:00:00.000Z", 3600);
  insertSession.run(a.id, "2026-01-20T10:00:00.000Z", "2026-01-20T11:00:00.000Z", 1200);
  insertSession.run(b.id, "2026-06-03T10:00:00.000Z", "2026-06-03T10:30:00.000Z", 1800);
  insertSession.run(a.id, "2025-12-30T10:00:00.000Z", "2025-12-30T12:00:00.000Z", 7200); // last year — excluded
  db.prepare("INSERT INTO achievements (game_id, api_name, name, created_at, updated_at, unlocked_at) VALUES (?, 'ACH', 'A', ?, ?, ?)")
    .run(b.id, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", "2026-06-03T10:30:00.000Z");
  db.prepare("INSERT INTO achievements (game_id, api_name, name, created_at, updated_at, unlocked_at) VALUES (?, 'OLD', 'O', ?, ?, ?)")
    .run(b.id, "2025-01-01T00:00:00.000Z", "2025-01-01T00:00:00.000Z", "2025-06-03T10:30:00.000Z");

  const review = library.yearReview(db, 2026);
  assert.equal(review.year, 2026);
  assert.equal(review.sessions, 3);
  assert.equal(review.totalSeconds, 6600);
  assert.equal(review.gamesPlayed, 2);
  assert.equal(review.daysPlayed, 3);
  assert.equal(review.monthly[0], 4800);
  assert.equal(review.monthly[5], 1800);
  assert.equal(review.monthly[11], 0);
  assert.deepEqual(review.top.map(item => item.name), ["Hades", "Celeste"]);
  assert.equal(review.top[0].seconds, 4800);
  assert.equal(review.achievementsUnlocked, 1);
  assert.equal(review.gamesAdded, 1);
  assert.equal(review.hasData, true);

  const quiet = library.yearReview(db, 2020);
  assert.equal(quiet.hasData, false);
  assert.equal(quiet.sessions, 0);
});

test("homeRows: hero, continue playing, recent, favourites and completion collections", t => {
  const { db } = freshDb(t);
  const a = library.createGame(db, { name: "Celeste", status: "Completed", favorite: true, rating: 5, playCount: 2, playtimeSeconds: 7200, lastPlayedAt: "2026-12-01T10:00:00.000Z" });
  library.createGame(db, { name: "Hades", status: "Completed", rating: 4 });
  library.createGame(db, { name: "Hollow Knight", status: "Plan to Play", rating: 3.5 });
  library.createGame(db, { name: "Unstatused" });

  const home = library.homeRows(db);
  assert.ok(home.hero.length >= 1, "hero falls back to top-rated games when no backgrounds exist");
  assert.equal(home.hero[0].name, "Celeste");
  assert.deepEqual(home.continuePlaying.map(g => g.name), ["Celeste"]);
  assert.equal(home.recent.length, 4);
  assert.deepEqual(home.favourites.map(g => g.name), ["Celeste"]);
  const completed = home.collections.find(c => c.name === "Completed");
  assert.equal(completed.count, 2);
  assert.deepEqual(completed.games.map(g => g.name), ["Celeste", "Hades"]);
  assert.equal(home.collections.find(c => c.name === "Plan to Play").count, 1);
  assert.equal(home.counts.games, 4);
  assert.equal(library.homeRows(db).hero[0].favorite, true);
});


test("measureInstallSizes accepts isCancelled and stops without measuring", async t => {
  const { db, dir } = freshDb(t);
  const installDir = path.join(dir, "sized-game");
  fs.mkdirSync(installDir);
  fs.writeFileSync(path.join(installDir, "data.bin"), "x".repeat(2048));
  const game = library.createGame(db, { name: "Cancel Size Game" });
  db.prepare("UPDATE games SET install_dir = ? WHERE id = ?").run(installDir, game.id);
  const measured = await library.measureInstallSizes(db, { force: true, isCancelled: () => true });
  assert.equal(measured, 0, "cancelled measurement skips du and writes nothing");
  const row = db.prepare("SELECT install_size_bytes FROM games WHERE id = ?").get(game.id);
  assert.equal(row.install_size_bytes, null);
});
