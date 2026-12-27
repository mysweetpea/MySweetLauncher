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
  db = mspDb.openDatabase(dbPath);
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
    if (!mspDb.verifySnapshot(source)) throw new Error("That backup file is damaged and cannot be restored.");
    try {
      mspDb.snapshotDatabase(db, path.join(backupsDir, `pre-restore-${mspDb.snapshotStamp()}.sqlite`));
      mspDb.pruneBackups(backupsDir);
    } catch (error) {
      console.error("[msp] pre-restore snapshot failed:", error.message);
    }
    // Stage the replacement, close the live DB, drop its WAL/SHM sidecars, then swap files.
    const staged = `${dbPath}.restore.tmp`;
    fs.copyFileSync(source, staged);
    try {
      db.close();
    } catch {
      // continue regardless — the process is about to restart
    }
    db = null;
    for (const suffix of ["-wal", "-shm"]) {
      try {
        fs.rmSync(`${dbPath}${suffix}`, { force: true });
      } catch {
        // ignore missing sidecar
      }
    }
    fs.renameSync(staged, dbPath);
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 400);
    return { ok: true, restarting: true };
  });
}

module.exports = { init, getDb, registerHandlers, xdgDataDir, schemaVersion, DB_FILENAME };
