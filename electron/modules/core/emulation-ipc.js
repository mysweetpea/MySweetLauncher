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
      .prepare("SELECT source, COUNT(DISTINCT game_id) AS n FROM external_entries WHERE source LIKE 'rom:%' GROUP BY source")
      .all()
      .map(row => [String(row.source).slice(4), row.n])
  );
  const missing = new Map(
    db
      .prepare(
        `SELECT source, COUNT(*) AS n FROM (
           SELECT e.source AS source, e.game_id AS game_id
           FROM external_entries e
           WHERE e.source LIKE 'rom:%'
           GROUP BY e.source, e.game_id
           HAVING MAX(CASE WHEN COALESCE(e.installed, 1) = 1 THEN 1 ELSE 0 END) = 0
         ) GROUP BY source`
      )
      .all()
      .map(row => [String(row.source).slice(4), row.n])
  );
  const covers = new Map();
  for (const row of db
    .prepare(
      `WITH covered AS (
         SELECT DISTINCT e.source AS source, g.id AS id, g.name AS name, g.updated_at AS updatedAt
         FROM external_entries e
         JOIN games g ON g.id = e.game_id
         WHERE e.source LIKE 'rom:%'
           AND EXISTS(SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'cover')
       )
       SELECT source, id, updatedAt FROM (
         SELECT source, id, updatedAt,
                ROW_NUMBER() OVER (PARTITION BY source ORDER BY name COLLATE NOCASE) AS rn
         FROM covered
       )
       WHERE rn <= 3`
    )
    .all()) {
    const key = String(row.source).slice(4);
    const list = covers.get(key) || [];
    list.push({ id: row.id, updatedAt: row.updatedAt });
    covers.set(key, list);
  }
  return {
    suggestedRoots: emulation.suggestRomRoots(),
    platforms: emulation.listPlatforms().map(platform => ({
      ...platform,
      profile: profiles[platform.key] || null,
      games: counts.get(platform.key) || 0,
      missing: missing.get(platform.key) || 0,
      covers: covers.get(platform.key) || [],
    })),
  };
}

function registerHandlers() {
  ipcMain.handle("msp:emulation:state", () => state());
  ipcMain.handle("msp:emulation:consoleGames", (_event, platform) =>
    emulation.consoleGames(msp.getDb(), String(platform || ""))
  );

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
