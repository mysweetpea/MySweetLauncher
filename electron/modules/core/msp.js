/**
 * MySweetLauncher core module.
 *
 * Local SQLite database bootstrap (Node's built-in `node:sqlite`, Electron 40 / Node 24),
 * schema migrations keyed off PRAGMA user_version (see msp-db.js), and the `msp:*` IPC surface.
 * No native module needed.
 *
 * Conventions live in docs/ipc.md.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { app, ipcMain } = require("electron");
const mspDb = require("./msp-db");

const DB_FILENAME = "mysweetlauncher.db";

const EXIT_GRACE_MS = 600; // let an IPC rejection reach the renderer before failing out
const RELAUNCH_GRACE_MS = 400;

let db = null;
let dbPath = null;

/** XDG data dir: $XDG_DATA_HOME/MySweetLauncher or ~/.local/share/MySweetLauncher */
function xdgDataDir() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(base, "MySweetLauncher");
}

function openDatabase() {
  const dir = xdgDataDir();
  fs.mkdirSync(dir, { recursive: true });
  dbPath = path.join(dir, DB_FILENAME);
  db = mspDb.openDatabase(dbPath, { autoBackup: false });
  // Daily snapshot copies the whole database (VACUUM INTO) — run it after startup so the window
  // is not kept waiting on disk I/O. ponytail: VACUUM INTO is synchronous on the main thread, so a
  // very large library still sees a brief stall right after launch; move to a worker if it shows.
  const opened = db;
  setImmediate(() => {
    if (db !== opened) return;
    try {
      const dest = mspDb.ensureDailySnapshot(opened, dbPath);
      if (dest) console.log(`[msp] daily database snapshot: ${dest}`);
    } catch (error) {
      console.error("[msp] daily snapshot failed:", error.message);
    }
  });
  return { db, dbPath };
}

/** Idempotent — call once at startup before IPC handlers or the window. */
function init() {
  if (db) return { db, dbPath };
  return openDatabase();
}

function getDb() {
  return db;
}

function schemaVersion() {
  return db ? db.prepare("PRAGMA user_version").get().user_version : null;
}

function registerHandlers() {
  ipcMain.handle("msp:info", () => {
    let showOnboarding = false;
    try {
      const settings = require("./settings").getSettingsManager().getSettings();
      showOnboarding = !settings.mspOnboardingDone && process.env.MSP_DISABLE_ONBOARDING !== "1";
    } catch {
      showOnboarding = false;
    }
    return {
      name: "MySweetLauncher",
      version: require("./config").appVersion,
      schemaVersion: schemaVersion(),
      dbPath,
      dataDir: xdgDataDir(),
      userDataDir: app.getPath("userData"),
      showOnboarding,
    };
  });
  const reopenDatabaseOrExit = (logLabel, tail) => {
    try {
      db = mspDb.openDatabase(dbPath, { autoBackup: false });
      return true;
    } catch (reopenError) {
      console.error(`[msp] ${logLabel}:`, reopenError.message);
      try {
        const { dialog } = require("electron");
        dialog.showErrorBox("Restore failed", `The database could not be reopened. ${tail}`);
      } catch {
        // dialog unavailable — exit below regardless
      }
      // Exit shortly after returning so the IPC rejection reaches the renderer first.
      const exitTimer = setTimeout(() => app.exit(1), EXIT_GRACE_MS);
      exitTimer.unref?.();
      return false;
    }
  };
  ipcMain.handle("msp:backups:list", () => {
    if (!dbPath) return { dir: "", items: [] };
    return mspDb.listBackups(dbPath);
  });
  ipcMain.handle("msp:backups:restore", (_event, name) => {
    if (!db || !dbPath) throw new Error("Database is not open");
    const safe = String(name || "");
    if (!safe || safe !== path.basename(safe) || !/\.sqlite$/.test(safe)) {
      throw new Error("Invalid backup name");
    }
    const backupsDir = mspDb.backupsDirFor(dbPath);
    const source = path.join(backupsDir, safe);
    if (!fs.existsSync(source)) throw new Error("Backup not found");
    if (!mspDb.verifySnapshot(source)) {
      throw new Error("That backup file is damaged or from a newer launcher version and cannot be restored.");
    }
    // Stage the replacement first; then require a safety snapshot of the live DB BEFORE pruning
    // (the selected snapshot is excluded from pruning so an older chosen file survives).
    const staged = `${dbPath}.restore.tmp`;
    fs.copyFileSync(source, staged);
    try {
      mspDb.snapshotDatabase(db, path.join(backupsDir, `pre-restore-${mspDb.snapshotStamp()}.sqlite`));
      mspDb.pruneBackups(backupsDir, { keepNames: [safe] });
    } catch (error) {
      try {
        fs.rmSync(staged, { force: true });
      } catch {
        // ignore staged cleanup failure
      }
      throw new Error(`Could not save a safety snapshot of the current database: ${error.message}`);
    }
    // Move WAL/SHM sidecars aside; if anything fails, put the sidecars back and reopen the
    // existing database so the running process is never left db-less.
    const movedSidecars = [];
    try {
      try {
        db.close();
      } catch {
        // continue regardless — closing is best effort
      }
      db = null;
      for (const suffix of ["-wal", "-shm"]) {
        const sidecar = `${dbPath}${suffix}`;
        if (!fs.existsSync(sidecar)) continue;
        const aside = `${sidecar}.restore-bak`;
        fs.rmSync(aside, { force: true });
        fs.renameSync(sidecar, aside);
        movedSidecars.push([sidecar, aside]);
      }
      fs.renameSync(staged, dbPath);
    } catch (error) {
      for (const [sidecar, aside] of movedSidecars) {
        try {
          fs.renameSync(aside, sidecar);
        } catch {
          // best effort — the DB may still open without its old WAL
        }
      }
      try {
        fs.rmSync(staged, { force: true });
      } catch {
        // ignore staged cleanup failure
      }
      if (
        !reopenDatabaseOrExit(
          "database reopen after failed restore failed",
          "Restart MySweetLauncher — your data files are intact."
        )
      ) {
        throw new Error(`Could not restore the backup and the database could not be reopened: ${error.message}`);
      }
      throw new Error(`Could not restore the backup: ${error.message}`);
    }
    for (const [, aside] of movedSidecars) {
      try {
        fs.rmSync(aside, { force: true });
      } catch {
        // ignore sidecar backup cleanup failure
      }
    }
    // Reopen the restored file immediately so IPC stays valid during the short pre-restart window.
    if (!reopenDatabaseOrExit("database reopen after restore failed", "Restart MySweetLauncher — the restored backup is in place.")) {
      throw new Error("The backup was restored but the database could not be reopened.");
    }
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, RELAUNCH_GRACE_MS);
    return { ok: true, restarting: true };
  });
}

module.exports = { init, getDb, registerHandlers, xdgDataDir, schemaVersion, DB_FILENAME };
