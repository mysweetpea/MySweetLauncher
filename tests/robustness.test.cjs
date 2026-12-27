const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const mspDb = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/library-import.js");
const { copyGamePrefix } = require("../electron/modules/core/prefixCopy.js");

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-robust-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("db: busy_timeout, pre-migration snapshot and daily snapshot rotation", t => {
  const dir = tmp(t);
  const file = path.join(dir, "app.db");
  let db = mspDb.openDatabase(file);
  assert.equal(db.prepare("PRAGMA busy_timeout").get().timeout, 5000);
  const first = mspDb.listBackups(file).items;
  assert.equal(first.filter(item => item.kind === "snapshot").length, 1, "daily snapshot on first open");
  db.close();

  // same-day reopen does not add another daily snapshot
  db = mspDb.openDatabase(file);
  assert.equal(mspDb.listBackups(file).items.filter(item => item.kind === "snapshot").length, 1);
  // simulate an older schema: the next open snapshots it before migrating
  db.exec("PRAGMA user_version = 23");
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run("keep", "me");
  db.close();
  db = mspDb.openDatabase(file);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, mspDb.SCHEMA_VERSION);
  assert.equal(db.prepare("SELECT value FROM kv WHERE key = ?").get("keep").value, "me");
  const pre = mspDb.listBackups(file).items.filter(item => item.kind === "pre-migration");
  assert.equal(pre.length, 1);
  assert.ok(mspDb.verifySnapshot(pre[0].path), "pre-migration snapshot is a valid database");
  db.close();

  // retention: keep at most 7 daily snapshots
  const backupsDir = mspDb.backupsDirFor(file);
  for (let i = 0; i < 10; i += 1) {
    const name = `snapshot-2026010${i}-000000.sqlite`;
    fs.writeFileSync(path.join(backupsDir, name), "x");
    const stamp = new Date(2026, 0, 10 + i).getTime() / 1000;
    fs.utimesSync(path.join(backupsDir, name), stamp, stamp);
  }
  mspDb.pruneBackups(backupsDir);
  const kept = mspDb.listBackups(file).items.filter(item => item.kind === "snapshot");
  assert.equal(kept.length, 7);
  assert.equal(mspDb.verifySnapshot(path.join(dir, "not-a-db.sqlite")), false);
});

test("prefix copy: cancellation throws MSP_CANCELLED and leaves no staging/target behind", async t => {
  const dir = tmp(t);
  const source = path.join(dir, "source");
  fs.mkdirSync(path.join(source, "drive_c", "users"), { recursive: true });
  fs.writeFileSync(path.join(source, "drive_c", "users", "save.dat"), "data");
  const prefixesDir = path.join(dir, "prefixes");
  let checks = 0;
  await assert.rejects(
    () =>
      copyGamePrefix({
        source,
        prefixesDir,
        gameId: "game-1",
        isCancelled: () => {
          checks += 1;
          return checks >= 2; // first check passes, recursive merge copy cancels mid-tree
        },
      }),
    error => error.code === "MSP_CANCELLED"
  );
  assert.equal(fs.existsSync(path.join(prefixesDir, "game-1")), false, "no half-written target prefix");
  const leftovers = fs.existsSync(prefixesDir) ? fs.readdirSync(prefixesDir).filter(n => n.includes("msp-copying")) : [];
  assert.deepEqual(leftovers, [], "staging dir cleaned up");
});

test("importEntries isolates one failing entry and keeps importing the rest", async t => {
  const dir = tmp(t);
  const db = mspDb.openDatabase(path.join(dir, "app.db"));
  t.after(() => db.close());
  const failingLibrary = {
    ...library,
    createGame: (database, input) => {
      if (input.name === "Boom Game") throw new Error("simulated failure");
      return library.createGame(database, input);
    },
  };
  const entries = [
    { source: "steam", externalId: "1001", name: "Good One", installed: true },
    { source: "steam", externalId: "1002", name: "Boom Game", installed: true },
    { source: "steam", externalId: "1003", name: "Good Two", installed: true },
  ];
  const summary = await importer.importEntries({
    db,
    entries,
    library: failingLibrary,
    scannedSources: ["steam"],
  });
  assert.equal(summary.imported, 2);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.failed[0].name, "Boom Game");
  assert.match(summary.failed[0].error, /simulated failure/);
  const names = db.prepare("SELECT name FROM games ORDER BY name").all().map(row => row.name);
  assert.deepEqual(names, ["Good One", "Good Two"]);
});

test("importEntries stops cleanly when cancelled between entries", async t => {
  const dir = tmp(t);
  const db = mspDb.openDatabase(path.join(dir, "app.db"));
  t.after(() => db.close());
  let checks = 0;
  const summary = await importer.importEntries({
    db,
    entries: [
      { source: "steam", externalId: "2001", name: "First", installed: true },
      { source: "steam", externalId: "2002", name: "Second", installed: true },
    ],
    library,
    scannedSources: ["steam"],
    isCancelled: () => {
      checks += 1;
      return checks > 1;
    },
  });
  assert.equal(summary.cancelled, true);
  assert.equal(summary.imported, 1);
  assert.equal(summary.failedCount, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 1);
});
