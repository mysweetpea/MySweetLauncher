/**
 * Electron glue for the Playnite backup import: `msp:playnite:*` IPC handlers.
 * The heavy lifting lives in playnite-backup.js (pure, unit-testable).
 */

const path = require("path");
const { ipcMain, dialog } = require("electron");
const { getDialogOwner } = require("./window-identity");
const msp = require("./msp");
const library = require("./library");
const playnite = require("./playnite-backup");
const playniteExtensions = require("./playnite-extensions");

async function pickBackup() {
  const owner = getDialogOwner();
  const options = { title: "Choose the Playnite backup folder", properties: ["openDirectory"] };
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
}

function registerHandlers() {
  ipcMain.handle("msp:playnite:pickBackup", () => pickBackup());
  ipcMain.handle("msp:playnite:scan", (_event, backupPath) =>
    playnite.scanBackup({ db: msp.getDb(), backupPath })
  );
  ipcMain.handle("msp:playnite:scanExtensions", (_event, backupPath) =>
    playniteExtensions.scanExtensions(msp.getDb(), backupPath)
  );
  ipcMain.handle("msp:playnite:importExtensions", async (_event, backupPath) => {
    const report = playniteExtensions.importExtensions(msp.getDb(), backupPath, { dataDir: msp.xdgDataDir() });
    require("./achievements-ipc").scheduleAutoRefresh("playnite-extensions");
    return report;
  });
  const readKv = key => {
    const row = msp.getDb().prepare("SELECT value FROM kv WHERE key = ?").get(key);
    if (!row) return null;
    try {
      return JSON.parse(row.value);
    } catch {
      return null;
    }
  };
  ipcMain.handle("msp:playnite:hltbUserStats", () => readKv("hltbUserStats"));
  ipcMain.handle("msp:playnite:systemProfile", () => readKv("systemProfile"));
  ipcMain.handle("msp:playnite:gameRequirements", (_event, gameId) => readKv(`systemRequirements:${gameId}`));
  ipcMain.handle("msp:playnite:import", async (event, backupPath) => {
    const sender = event && event.sender;
    const report = await playnite.importBackup({
      db: msp.getDb(),
      backupPath,
      artworkRoot: path.join(msp.xdgDataDir(), "artwork"),
      library,
      onProgress: payload => {
        if (sender && !sender.isDestroyed()) sender.send("msp:playnite:progress", payload);
      },
    });
    require("./achievements-ipc").scheduleAutoRefresh("playnite-import");
    return report;
  });
}

module.exports = { registerHandlers };
