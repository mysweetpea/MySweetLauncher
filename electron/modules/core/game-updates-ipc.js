/**
 * Electron glue for game updates (VG-02): exposes the Phase 15 module
 * (game-updates.js) over `msp:updates:*` so the game detail page can show the
 * installed version, plan an extract-overwrite update pack, apply it and roll back.
 */

const fs = require("fs");
const path = require("path");
const { ipcMain, dialog } = require("electron");
const { getDialogOwner } = require("./window-identity");
const msp = require("./msp");
const library = require("./library");
const updates = require("./game-updates");

function gameDirFor(game) {
  if (!game) throw new Error("Game not found");
  const cfg = game.launchConfig || {};
  if (cfg.workingDir) return cfg.workingDir;
  if (cfg.executable) return path.dirname(cfg.executable);
  if (game.imported && game.imported.installPath) return game.imported.installPath;
  throw new Error("This game has no install folder set (launch options → working dir)");
}

function status(_event, gameId) {
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  // An entry with no install folder (never launched, no exe set) has no update state to show —
  // answer "not installed" instead of throwing, so the detail page renders nothing for it.
  let gameDir = "";
  try {
    gameDir = gameDirFor(game);
  } catch {
    return { gameDir: "", installed: false, managed: false, reason: "No install folder", state: null, history: [] };
  }
  if (!fs.existsSync(gameDir)) {
    return { gameDir, installed: false, managed: false, reason: "Install folder not found", state: null, history: [] };
  }
  const state = updates.readInstalledState(gameDir);
  const history = updates.updateHistory(gameDir);
  let managed = Boolean(state.metadataPath);
  return { gameDir, managed, installed: true, state, history };
}

async function pickPack(_event, gameId) {
  const db = msp.getDb();
  gameDirFor(library.getGame(db, gameId));
  const owner = getDialogOwner();
  const options = { title: "Choose the extracted update pack folder", properties: ["openDirectory"] };
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return null;
  const packDir = result.filePaths[0];
  const manifest = updates.readPatchManifest(packDir);
  const totalBytes = manifest.files.reduce((sum, rel) => {
    try {
      return sum + fs.statSync(path.join(packDir, rel)).size;
    } catch {
      return sum;
    }
  }, 0);
  return {
    packDir,
    files: manifest.files.length,
    deleted: manifest.deleted.length,
    bytes: totalBytes,
    sample: manifest.files.slice(0, 8),
  };
}

function plan(_event, payload) {
  const { gameId, packDir, targetVersion } = payload || {};
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  if (!packDir || !fs.existsSync(packDir)) throw new Error("Update pack folder not found");
  const gameDir = gameDirFor(game);
  const state = updates.readInstalledState(gameDir);
  const verdict = updates.planUpdate(state, { version: targetVersion || state.version, kind: "extract-overwrite" });
  return { state, verdict };
}

function apply(_event, payload) {
  const { gameId, packDir, targetVersion } = payload || {};
  if (!targetVersion || !String(targetVersion).trim()) throw new Error("Enter the target version");
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  if (!packDir || !fs.existsSync(packDir)) throw new Error("Update pack folder not found");
  const gameDir = gameDirFor(game);
  const result = updates.applyPatchDir(gameDir, packDir, { targetVersion: String(targetVersion).trim() });
  return { ...result, state: updates.readInstalledState(gameDir), history: updates.updateHistory(gameDir) };
}

function rollback(_event, payload) {
  const { gameId, id } = payload || {};
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  const gameDir = gameDirFor(game);
  const result = updates.rollbackUpdate(gameDir, id);
  return { ...result, state: updates.readInstalledState(gameDir), history: updates.updateHistory(gameDir) };
}

function registerHandlers() {
  ipcMain.handle("msp:updates:status", status);
  ipcMain.handle("msp:updates:pickPack", pickPack);
  ipcMain.handle("msp:updates:plan", plan);
  ipcMain.handle("msp:updates:apply", apply);
  ipcMain.handle("msp:updates:rollback", rollback);
}

module.exports = { registerHandlers, gameDirFor };
