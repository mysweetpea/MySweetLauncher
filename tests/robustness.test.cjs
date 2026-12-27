const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const mspDb = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/library-import.js");
const { copyGamePrefix, sweepStaleStaging } = require("../electron/modules/core/prefixCopy.js");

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
  db.exec(`PRAGMA user_version = ${mspDb.SCHEMA_VERSION - 1}`);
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

test("prefix copy: clone cancellation discards the staging dir (MSP_CANCELLED)", async t => {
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
        // entry check passes, the post-clone check cancels → staging discarded, target untouched
        isCancelled: () => {
          checks += 1;
          return checks >= 2;
        },
      }),
    error => error.code === "MSP_CANCELLED"
  );
  assert.equal(fs.existsSync(path.join(prefixesDir, "game-1")), false, "no half-written target prefix");
  const leftovers = fs.existsSync(prefixesDir) ? fs.readdirSync(prefixesDir).filter(n => n.includes("msp-copying")) : [];
  assert.deepEqual(leftovers, [], "staging dir cleaned up");
});

test("prefix copy: refresh mergeCopy cancellation aborts mid-tree without copying the file", async t => {
  const dir = tmp(t);
  const source = path.join(dir, "source");
  fs.mkdirSync(path.join(source, "drive_c", "users"), { recursive: true });
  fs.writeFileSync(path.join(source, "drive_c", "users", "extra.dat"), "new");
  const prefixesDir = path.join(dir, "prefixes");
  const target = path.join(prefixesDir, "game-2");
  fs.mkdirSync(path.join(target, "pfx", "drive_c", "users"), { recursive: true });
  let checks = 0;
  await assert.rejects(
    () =>
      copyGamePrefix({
        source,
        prefixesDir,
        gameId: "game-2",
        // entry check, USER_DIRS loop check, then mergeCopy's own check cancels before copying
        isCancelled: () => {
          checks += 1;
          return checks >= 3;
        },
      }),
    error => error.code === "MSP_CANCELLED"
  );
  assert.equal(fs.existsSync(path.join(target, "pfx", "drive_c", "users", "extra.dat")), false);
});

test("db: interrupted restore artifacts are recovered on next open", t => {
  const dir = tmp(t);
  const file = path.join(dir, "app.db");
  let db = mspDb.openDatabase(file);
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run("k", "v");
  db.close();
  // crash after WAL/SHM were moved aside but before the staged DB replaced the live one
  fs.writeFileSync(`${file}.restore.tmp`, "staged");
  fs.writeFileSync(`${file}-wal.restore-bak`, "old-wal");
  if (fs.existsSync(`${file}-wal`)) fs.rmSync(`${file}-wal`, { force: true });
  mspDb.recoverInterruptedRestore(file);
  assert.equal(fs.existsSync(`${file}.restore.tmp`), false);
  assert.equal(fs.existsSync(`${file}-wal.restore-bak`), false);
  assert.equal(fs.existsSync(`${file}-wal`), true, "sidecar restored when the swap never completed");
  db = mspDb.openDatabase(file);
  assert.equal(db.prepare("SELECT value FROM kv WHERE key = ?").get("k").value, "v");
  db.close();
  // a snapshot from a newer schema version is refused
  const future = path.join(dir, "future.sqlite");
  const probe = new (require("node:sqlite").DatabaseSync)(future);
  probe.exec(`PRAGMA user_version = ${mspDb.SCHEMA_VERSION + 5}`);
  probe.close();
  assert.equal(mspDb.verifySnapshot(future), false);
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

test("scanFolderCandidates reports progress and canonical-dedupes symlinked/nested roots", t => {
  const dir = tmp(t);
  const root = path.join(dir, "Games");
  const game = path.join(root, "Game One");
  fs.mkdirSync(game, { recursive: true });
  fs.writeFileSync(path.join(game, "GameOne.exe"), "MZ".repeat(600));
  const link = path.join(dir, "GamesLink");
  fs.symlinkSync(root, link);
  const nested = path.join(root, "Game One");
  const db = mspDb.openDatabase(path.join(dir, "app.db"));
  t.after(() => db.close());
  let progress = 0;
  const result = importer.scanFolderCandidates({
    db,
    roots: [root, link, nested],
    homedir: dir,
    env: {},
    onProgress: () => {
      progress += 1;
    },
  });
  assert.equal(result.roots.length, 1, "only the canonical root is scanned");
  assert.equal(result.dedupedRoots.length, 2);
  assert.ok(result.dedupedRoots.some(item => item.path === link && item.coveredBy === root));
  assert.ok(result.dedupedRoots.some(item => item.path === nested && item.coveredBy === root));
  assert.ok(progress > 0, "progress callback fires during the walk");
  const all = [...result.groups.sure, ...result.groups.likely, ...result.groups.possible];
  assert.equal(all.length, 1);
  assert.equal(all[0].name, "Game One");
});

test("folder scan worker returns a result and at least one progress message off the main thread", async t => {
  const dir = tmp(t);
  const root = path.join(dir, "Games");
  const game = path.join(root, "Worker Game");
  fs.mkdirSync(game, { recursive: true });
  fs.writeFileSync(path.join(game, "WorkerGame.exe"), "MZ".repeat(600));
  const dbFile = path.join(dir, "app.db");
  const db = mspDb.openDatabase(dbFile);
  db.close();
  const { Worker } = require("node:worker_threads");
  const messages = await new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "../electron/modules/core/folder-scan-worker.js"), {
      workerData: { dbPath: dbFile, roots: [root], homedir: dir, env: {} },
    });
    const seen = [];
    worker.on("message", msg => {
      seen.push(msg);
      if (msg.type === "done") {
        worker.terminate().catch(() => {});
        resolve(seen);
      } else if (msg.type === "error") {
        worker.terminate().catch(() => {});
        reject(new Error(msg.message));
      }
    });
    worker.on("error", reject);
  });
  const progress = messages.filter(msg => msg.type === "progress");
  assert.ok(progress.length >= 1, "worker posts progress before finishing");
  const done = messages.find(msg => msg.type === "done");
  const all = [...done.result.groups.sure, ...done.result.groups.likely, ...done.result.groups.possible];
  assert.ok(all.some(row => row.name === "Worker Game"));
});


test("sweepStaleStaging removes dead-process prefix staging dirs at startup and keeps live ones", async t => {
  const dir = tmp(t);
  // pid well above the kernel PID_MAX_LIMIT so it can never be alive
  const deadPid = 2 ** 23;
  const dead = path.join(dir, `.game-one.msp-copying-${deadPid}-1700000000000`);
  const live = path.join(dir, `.game-two.msp-copying-${process.pid}-1700000000000`);
  const normal = path.join(dir, "game-three");
  fs.mkdirSync(dead, { recursive: true });
  fs.mkdirSync(live, { recursive: true });
  fs.mkdirSync(normal, { recursive: true });
  await sweepStaleStaging(dir);
  assert.equal(fs.existsSync(dead), false, "leftover from a killed process is removed");
  assert.equal(fs.existsSync(live), true, "own-pid staging dir is left alone");
  assert.equal(fs.existsSync(normal), true, "normal prefix data is untouched");
});
