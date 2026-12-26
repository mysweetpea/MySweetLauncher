/**
 * Electron glue for the emulation shelf: `msp:emulation:{state,autodetect,saveProfile,scan,openSaves}`.
 * Scanning, profiles and launch context live in emulation.js (pure, unit-tested).
 */

const { ipcMain, shell } = require("electron");
const msp = require("./msp");
const library = require("./library");
const importer = require("./library-import");
const emulation = require("./emulation");

function state() {
  const db = msp.getDb();
  const profiles = emulation.getProfiles(db);
  const counts = new Map(
    db
      .prepare("SELECT source, COUNT(*) AS n FROM external_entries WHERE source LIKE 'rom:%' GROUP BY source")
      .all()
      .map(row => [String(row.source).slice(4), row.n])
  );
  return {
    platforms: emulation.listPlatforms().map(platform => ({
      ...platform,
      profile: profiles[platform.key] || null,
      games: counts.get(platform.key) || 0,
    })),
  };
}

function registerHandlers() {
  ipcMain.handle("msp:emulation:state", () => state());

  ipcMain.handle("msp:emulation:autodetect", () => {
    const result = emulation.autoDetectProfiles(msp.getDb());
    return { ...result, ...state() };
  });

  ipcMain.handle("msp:emulation:saveProfile", (_event, platform, fields) => {
    emulation.upsertProfile(msp.getDb(), platform, fields || {});
    return state();
  });

  ipcMain.handle("msp:emulation:scan", async (_event, payload) => {
    const roots = Array.isArray(payload && payload.roots)
      ? payload.roots.filter(root => typeof root === "string" && root.trim())
      : [];
    if (!roots.length) throw new Error("Add at least one ROM folder to scan");
    const scan = await emulation.scanRoms({ roots });
    const summary = await importer.importEntries({
      db: msp.getDb(),
      entries: scan.entries,
      library,
      scannedSources: scan.scannedSources,
    });
    return {
      ...summary,
      roots,
      perPlatform: scan.perPlatform,
      warnings: [...new Set(scan.warnings)],
      ...state(),
    };
  });

  ipcMain.handle("msp:emulation:openSaves", async (_event, platform) => {
    const dir = emulation.saveDirToOpen(msp.getDb(), platform);
    if (!dir) {
      throw new Error("No saves folder found yet — it appears after the emulator saves once, or set it in the profile");
    }
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
    return { opened: dir };
  });
}

module.exports = { registerHandlers };
