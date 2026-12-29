const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");

const localKey = iso => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("playtimeOverview aggregates totals, ranking and sessions", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playtime-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const empty = library.playtimeOverview(db);
  assert.equal(empty.totalSeconds, 0);
  assert.equal(empty.trackedSeconds, 0);
  assert.equal(empty.importedSeconds, 0);
  assert.equal(empty.sessionCount, 0);
  assert.equal(empty.lastSessionAt, null);
  assert.deepEqual(empty.sessionStats, { count: 0, avgSeconds: 0, longestSeconds: 0, activeDays: 0 });
  assert.equal(empty.playedGames, 0);
  assert.equal(empty.launches, 0);
  assert.deepEqual(empty.games, []);
  assert.deepEqual(empty.sessions, []);
  assert.deepEqual(empty.stores, []);
  assert.deepEqual(empty.genres, []);
  assert.deepEqual(empty.styles, []);
  assert.deepEqual(empty.daily, []);
  assert.equal(empty.sessionsGames, 0);
  assert.equal(empty.sessionBuckets.length, 7);
  assert.ok(empty.sessionBuckets.every(bucket => bucket.count === 0));

  const a = library.createGame(db, { name: "Alpha", playtimeSeconds: 7200, playCount: 3 });
  const b = library.createGame(db, { name: "Beta", playtimeSeconds: 3600, playCount: 1 });
  library.createGame(db, { name: "Never Played" });
  db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)").run(
    a.id, "2026-12-14T20:00:00.000Z", "2026-12-14T21:00:00.000Z", 3600
  );
  db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)").run(
    b.id, "2026-12-20T10:00:00.000Z", "2026-12-20T10:30:00.000Z", 1800
  );
  const out = library.playtimeOverview(db);
  assert.equal(out.totalSeconds, 10800);
  assert.equal(out.trackedSeconds, 5400, "sessions recorded by the launcher");
  assert.equal(out.importedSeconds, 5400, "playtime with no session history (imported)");
  assert.equal(out.importedGames, 2);
  assert.equal(out.sessionCount, 2);
  assert.equal(out.lastSessionAt, "2026-12-20T10:00:00.000Z");
  assert.deepEqual(out.sessionStats, { count: 2, avgSeconds: 2700, longestSeconds: 3600, activeDays: 2 });
  assert.equal(out.playedGames, 2);
  assert.equal(out.launches, 4);
  assert.deepEqual(out.games.map(g => [g.name, g.seconds]), [["Alpha", 7200], ["Beta", 3600]]);
  assert.equal(out.sessions.length, 2);
  assert.equal(out.sessions[0].name, "Beta", "newest session first");
  assert.equal(out.sessions[1].seconds, 3600);
  // local-day rollups for the heatmap + session length buckets
  assert.equal(out.sessionsGames, 2);
  assert.equal(out.daily.length, 2);
  assert.equal(out.daily[0].date, localKey("2026-12-14T20:00:00.000Z"));
  assert.equal(out.daily[0].seconds, 3600);
  assert.equal(out.daily[0].sessions, 1);
  assert.equal(out.daily[1].seconds, 1800);
  assert.equal(out.sessionBuckets.find(bucket => bucket.key === "h1to2").count, 1);
  assert.equal(out.sessionBuckets.find(bucket => bucket.key === "m30to60").count, 1);
  const alphaDetail = library.getGame(db, a.id);
  assert.equal(alphaDetail.sessionCount, 1, "getGame reports recorded sessions separately from play_count");
  assert.equal(alphaDetail.sessionLongestSeconds, 3600);
  assert.equal(alphaDetail.activity[0].date, localKey("2026-12-14T20:00:00.000Z"));
  const betaDetail = library.getGame(db, b.id);
  assert.equal(betaDetail.sessionCount, 1);
  assert.equal(betaDetail.sessionLongestSeconds, 1800);
  // summaries now carry source too
  assert.equal(library.listGames(db, { q: "Alpha" })[0].source, "");
  // rows carry the game icon flag + cache-bust stamp so the UI can show the game's artwork
  assert.equal(out.games.find(g => g.name === "Alpha").icon, false);
  library.setMedia(db, a.id, "icon", "icon.jpg");
  const withIcon = library.playtimeOverview(db);
  const alpha = withIcon.games.find(g => g.name === "Alpha");
  assert.equal(alpha.icon, true);
  assert.ok(alpha.updatedAt, "icon rows include updatedAt for cache busting");
  assert.equal(withIcon.games.find(g => g.name === "Beta").icon, false);
  assert.equal(withIcon.sessions[0].icon, false, "Beta session has no icon");
  assert.equal(withIcon.sessions[1].icon, true, "Alpha session carries the icon flag");
  assert.equal(library.yearReview(db, 2026).top.find(row => row.name === "Alpha").icon, true);
});

test("playtimeOverview: all-sessions option, store/genre/platform breakdowns", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playtime-break-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const a = library.createGame(db, {
    name: "Alpha",
    playtimeSeconds: 7200,
    platform: "PC",
    categories: ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer ⚔️Combat⚔️"],
  });
  const b = library.createGame(db, {
    name: "Beta",
    playtimeSeconds: 3600,
    platform: "PC",
    categories: ["Store: 🔵Steam🔵", "Playable: 👥Multiplayer 🐉Casual🐉"],
  });
  const insert = db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)");
  for (let i = 0; i < 25; i += 1) {
    insert.run(a.id, `2026-12-${String((i % 20) + 1).padStart(2, "0")}T10:00:00.000Z`, null, 600);
  }
  const limited = library.playtimeOverview(db);
  assert.equal(limited.sessions.length, 20, "default limit stays 20");
  assert.equal(limited.sessionCount, 25);
  assert.equal(library.playtimeOverview(db, { all: true }).sessions.length, 25);
  assert.deepEqual(library.playtimeOverview(db, { all: true }).stores, [{ label: "Steam", seconds: 10800 }]);
  // Beta's category has only mode/sub-mode words, so it has no genre bucket (mode goes to play style)
  assert.deepEqual(library.playtimeOverview(db).genres, [
    { label: "Combat", seconds: 7200 },
    { label: "Uncategorised", seconds: 3600 },
  ]);
  assert.deepEqual(library.playtimeOverview(db).styles, [
    { label: "Singleplayer", seconds: 7200 },
    { label: "Multiplayer", seconds: 3600 },
  ]);
});

test("playtimeBreakdowns adds an uncategorised remainder so percentages add up", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playtime-rest-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  library.createGame(db, {
    name: "Categorised",
    playtimeSeconds: 3600,
    categories: ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer ⚔️Combat⚔️"],
  });
  library.createGame(db, { name: "Loose", playtimeSeconds: 1800 });
  const out = library.playtimeOverview(db);
  assert.deepEqual(out.stores, [
    { label: "Steam", seconds: 3600 },
    { label: "No store", seconds: 1800 },
  ]);
  assert.deepEqual(out.genres, [
    { label: "Combat", seconds: 3600 },
    { label: "Uncategorised", seconds: 1800 },
  ]);
  assert.deepEqual(out.styles, [
    { label: "Singleplayer", seconds: 3600 },
    { label: "Uncategorised", seconds: 1800 },
  ]);
});

test("playtimeOverview sessionBuckets: one count per length bucket", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playtime-buckets-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const game = library.createGame(db, { name: "Buckets" });
  const insert = db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)");
  // values chosen on and around every bucket boundary so an off-by-one in the SQL cuts fails here
  for (const seconds of [59, 60, 299, 300, 899, 900, 1799, 1800, 3599, 3600, 7199, 7200]) {
    insert.run(game.id, "2026-12-20T10:00:00.000Z", null, seconds);
  }
  const { SESSION_BUCKETS } = await import("../src/shell/playtimeStats.mjs");
  const out = library.playtimeOverview(db);
  assert.deepEqual(out.sessionBuckets.map(bucket => bucket.key), SESSION_BUCKETS.map(bucket => bucket.key), "histogram keys stay in sync with the UI");
  assert.deepEqual(out.sessionBuckets, [
    { key: "lt1m", count: 1 },
    { key: "m1to5", count: 2 },
    { key: "m5to15", count: 2 },
    { key: "m15to30", count: 2 },
    { key: "m30to60", count: 2 },
    { key: "h1to2", count: 2 },
    { key: "h2plus", count: 1 },
  ]);
  assert.equal(out.sessionsGames, 1);
});

test("setPlaytime and addPlaySession correct totals and add dated sessions", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playtime-edit-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const game = library.createGame(db, { name: "Edit Game", playtimeSeconds: 5000, playCount: 0 });

  const set = library.setPlaytime(db, game.id, 7000);
  assert.equal(set.playtimeSeconds, 7000);
  assert.throws(() => library.setPlaytime(db, game.id, -1), /non-negative/);
  assert.throws(() => library.setPlaytime(db, "missing", 10), /Game not found/);

  const added = library.addPlaySession(db, game.id, { date: "2026-12-01", seconds: 1800 });
  assert.equal(added.playtimeSeconds, 8800);
  assert.equal(added.playCount, 1);
  // stored at local noon so the session lands on the picked local day in any timezone
  const noon = new Date(2026, 11, 1, 12, 0, 0);
  const ended = new Date(noon.getTime() + 1800 * 1000);
  assert.equal(added.sessions[0].startedAt, noon.toISOString());
  assert.equal(added.sessions[0].endedAt, ended.toISOString());
  assert.equal(added.lastPlayedAt, ended.toISOString());
  assert.equal(added.sessions[0].seconds, 1800);

  assert.throws(() => library.addPlaySession(db, game.id, { date: "2026-02-31", seconds: 60 }), /real calendar day/);
  assert.throws(() => library.addPlaySession(db, game.id, { date: "2026-12-01", seconds: 0 }), /at least one second/);
  assert.throws(() => library.addPlaySession(db, game.id, { date: "2999-01-01", seconds: 60 }), /future/);
  assert.throws(() => library.addPlaySession(db, game.id, { date: "2026-12-01", seconds: 8 * 24 * 3600 }), /one week/);
});


test("yearReview separates imported playtime from recorded sessions", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-year-imported-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const game = library.createGame(db, { name: "Imported", playtimeSeconds: 5400, createdAt: "2025-01-01T00:00:00.000Z" });
  db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)").run(
    game.id,
    "2026-06-01T10:00:00.000Z",
    "2026-06-01T10:30:00.000Z",
    1800
  );
  const review = library.yearReview(db, 2026);
  assert.equal(review.totalSeconds, 1800);
  assert.equal(review.importedSeconds, 3600, "total minus recorded sessions");
});

test("version and dlc round-trip through create/update/get and updateMany", () => {
  const { test } = require("node:test");
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { openDatabase } = require("../electron/modules/core/msp-db.js");
  const library = require("../electron/modules/core/library.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-verdlc-"));
  const db = openDatabase(path.join(dir, "test.db"));
  try {
    const g = library.createGame(db, { name: "Ver Test", version: "v1.0.12", dlc: "Season Pass, Skin Pack" });
    assert.equal(library.getGame(db, g.id).version, "v1.0.12");
    assert.equal(library.getGame(db, g.id).dlc, "Season Pass, Skin Pack");
    library.updateGame(db, g.id, { version: "Build 204.2", dlc: "" });
    assert.equal(library.getGame(db, g.id).version, "Build 204.2");
    assert.equal(library.getGame(db, g.id).dlc, "");
    library.updateMany(db, [g.id], { version: "v2.0" });
    assert.equal(library.getGame(db, g.id).version, "v2.0");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("playtimeOverview filters by installation, store, genre, play style and name", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-playtime-filter-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const a = library.createGame(db, {
    name: "Alpha Shooter",
    playtimeSeconds: 3600,
    playCount: 2,
    categories: ["Store: Steam", "Playable: 👤Singleplayer ⚔️Combat⚔️"],
  });
  const b = library.createGame(db, {
    name: "Beta Local",
    playtimeSeconds: 1800,
    playCount: 1,
    categories: ["Store: 📦Other📦", "Playable: 🤝Local"],
  });
  const c = library.createGame(db, { name: "Gamma Untagged", playtimeSeconds: 600, playCount: 1 });
  const year = new Date().getFullYear();
  const insertSession = db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)");
  insertSession.run(a.id, `${year}-06-10T10:00:00.000Z`, `${year}-06-10T10:30:00.000Z`, 1800);
  insertSession.run(b.id, `${year}-06-11T10:00:00.000Z`, `${year}-06-11T10:15:00.000Z`, 900);
  // an external entry with installed = 0 marks Beta as not installed; the others default to installed
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, installed, first_seen_at, last_seen_at) VALUES (?, 'steam', ?, 0, datetime('now'), datetime('now'))"
  ).run(b.id, "999001");

  const all = library.playtimeOverview(db, {});
  assert.equal(all.filtered, false);
  assert.equal(all.facets.total, 3);
  assert.equal(all.facets.installed, 2);
  assert.equal(all.facets.missing, 1);
  assert.deepEqual(
    all.facets.stores.map(item => [item.label, item.count]),
    [["No store", 1], ["Other", 1], ["Steam", 1]],
    "store facet lists every played game once, unlabelled ones as No store"
  );
  assert.deepEqual(all.facets.genres.map(item => [item.label, item.count]), [["Uncategorised", 2], ["Combat", 1]]);
  assert.deepEqual(all.facets.styles.map(item => item.label).sort(), ["Local", "Singleplayer", "Uncategorised"]);
  assert.equal(all.games[0].installed, true, "games carry their install state");

  const byStore = library.playtimeOverview(db, { filters: { store: "Steam" } });
  assert.equal(byStore.filtered, true);
  assert.equal(byStore.totalSeconds, 3600);
  assert.equal(byStore.playedGames, 1);
  assert.deepEqual(byStore.games.map(game => game.name), ["Alpha Shooter"]);
  assert.equal(byStore.sessions.length, 1, "sessions follow the filter");
  assert.equal(byStore.facets.total, 3, "facets stay unfiltered so options never vanish");

  const missing = library.playtimeOverview(db, { filters: { installed: "missing" } });
  assert.equal(missing.totalSeconds, 1800);
  assert.deepEqual(missing.games.map(game => game.name), ["Beta Local"]);
  const both = library.playtimeOverview(db, { filters: { installed: "installed", store: "Steam" } });
  assert.equal(both.totalSeconds, 3600);

  const byStyle = library.playtimeOverview(db, { filters: { style: "Local" } });
  assert.equal(byStyle.totalSeconds, 1800);
  const byGenre = library.playtimeOverview(db, { filters: { genre: "Combat" } });
  assert.equal(byGenre.totalSeconds, 3600);
  const uncat = library.playtimeOverview(db, { filters: { store: "No store" } });
  assert.equal(uncat.totalSeconds, 600);
  assert.deepEqual(uncat.styles.map(row => row.label), ["Uncategorised"]);
  const byName = library.playtimeOverview(db, { filters: { q: "gam" } });
  assert.deepEqual(byName.games.map(game => game.name), ["Gamma Untagged"]);

  const none = library.playtimeOverview(db, { filters: { store: "Steam", installed: "missing" } });
  assert.equal(none.totalSeconds, 0);
  assert.deepEqual(none.games, []);
  assert.deepEqual(none.sessions, []);
  assert.deepEqual(none.daily, []);
  assert.equal(none.facets.total, 3, "facets still describe the whole played library");

  // Year in review honours the same filters: only Alpha (Steam) has sessions in June so far.
  const steamYear = library.yearReview(db, year, { filters: { store: "Steam" } });
  assert.equal(steamYear.totalSeconds, 1800);
  assert.equal(steamYear.gamesPlayed, 1);
  assert.equal(library.yearReview(db, year, { filters: { installed: "missing" } }).totalSeconds, 900);
  insertSession.run(c.id, `${year}-06-10T10:00:00.000Z`, `${year}-06-10T10:10:00.000Z`, 600);
  assert.equal(library.yearReview(db, year, { filters: { store: "Steam" } }).totalSeconds, 1800, "other stores stay out");
  assert.equal(library.yearReview(db, year, { filters: { store: "No store" } }).totalSeconds, 600);
  assert.equal(library.yearReview(db, year).totalSeconds, 3300);
});
