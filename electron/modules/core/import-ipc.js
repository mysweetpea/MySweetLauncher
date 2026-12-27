/**
 * Electron glue for the unified library importers: `msp:import:{scan,run}`.
 * Scanners + merge logic live in library-import.js (pure, unit-tested).
 */

const fs = require("fs");
const path = require("path");
const { ipcMain } = require("electron");
const msp = require("./msp");
const library = require("./library");
const importer = require("./library-import");

function scan(payload) {
  const source = payload && payload.source;
  const options = { db: msp.getDb() };
  if (source === "folders") {
    const roots = Array.isArray(payload.roots)
      ? payload.roots.filter(root => typeof root === "string" && root.trim())
      : [];
    if (!roots.length) throw new Error("Add at least one folder to scan");
    options.roots = roots;
  }
  return importer.scanSource(source, options);
}

let folderImportToken = null;

function registerHandlers() {
  ipcMain.handle("msp:import:scan", (_event, payload) => {
    const result = scan(payload);
    const preview = importer.previewImport({
      db: msp.getDb(),
      entries: result.entries,
      scannedSources: result.scannedSources,
    });
    return {
      source: result.source,
      roots: result.roots || [],
      ...preview,
      warnings: [...result.warnings, ...preview.warnings],
    };
  });
  ipcMain.handle("msp:import:scanFolders", (_event, payload) => {
    const roots =
      payload && Array.isArray(payload.roots)
        ? payload.roots.map(item => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
        : [];
    if (!roots.length) throw new Error("Add at least one folder to scan");
    return importer.scanFolderCandidates({ db: msp.getDb(), roots });
  });
  ipcMain.handle("msp:import:importFolder", async (event, payload) => {
    const selections = payload && Array.isArray(payload.selections) ? payload.selections : [];
    if (!selections.length) throw new Error("Select at least one game to add");
    const sender = event.sender;
    const onProgress = info => {
      try {
        if (!sender.isDestroyed()) sender.send("msp:import:folderProgress", info);
      } catch {
        // window closed mid-import — the copy still finishes
      }
    };
    if (folderImportToken) throw new Error("A folder import is already running — wait for it to finish or cancel it first.");
    const token = { cancelled: false };
    folderImportToken = token;
    try {
      const summary = await importer.importFolderSelections({
        db: msp.getDb(),
        library,
        selections,
        prefixesDir: path.join(msp.xdgDataDir(), "prefixes"),
        onProgress,
        isCancelled: () => token.cancelled,
      });
      require("./achievements-ipc").scheduleAutoRefresh("folder-import");
      return summary;
    } finally {
      if (folderImportToken === token) folderImportToken = null;
    }
  });
  ipcMain.handle("msp:import:cancelFolder", () => {
    if (!folderImportToken) return { ok: false };
    folderImportToken.cancelled = true;
    return { ok: true };
  });
  ipcMain.handle("msp:import:diskFree", (_event, dir) => {
    const target = typeof dir === "string" ? dir.trim() : "";
    if (!target) throw new Error("Folder path is required");
    try {
      const stat = fs.statfsSync(target);
      const bsize = Number(stat.bsize);
      return { path: target, freeBytes: bsize * Number(stat.bavail), totalBytes: bsize * Number(stat.blocks) };
    } catch (error) {
      throw new Error(`Disk space unavailable: ${error.message}`);
    }
  });
  ipcMain.handle("msp:import:suggestRoots", () => importer.suggestScanRoots());
  ipcMain.handle("msp:import:locateGame", (_event, payload) => {
    const input = payload && typeof payload === "object" ? payload : {};
    return importer.locateInstalledGame({
      name: typeof input.name === "string" ? input.name : "",
      appid: typeof input.appid === "string" || typeof input.appid === "number" ? String(input.appid) : "",
      roots: Array.isArray(input.roots) ? input.roots : [],
    });
  });
  ipcMain.handle("msp:import:run", async (_event, payload) => {
    const result = scan(payload);
    const summary = await importer.importEntries({
      db: msp.getDb(),
      entries: result.entries,
      library,
      scannedSources: result.scannedSources,
    });
    require("./achievements-ipc").scheduleAutoRefresh("library-import");
    return { source: result.source, ...summary, warnings: [...result.warnings] };
  });
}

module.exports = { registerHandlers };
