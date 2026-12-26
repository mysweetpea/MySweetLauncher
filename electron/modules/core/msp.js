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
}

module.exports = { init, getDb, registerHandlers, xdgDataDir, schemaVersion, DB_FILENAME };
