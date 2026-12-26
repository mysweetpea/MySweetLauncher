#!/usr/bin/env node
/**
 * Phase 15 prototype CLI for DRM-free game updates.
 *
 *   node scripts/game-update.cjs status   <gameDir>
 *   node scripts/game-update.cjs plan     <gameDir> <targetVersion> [kind=extract-overwrite|installer|xdelta|full-only]
 *   node scripts/game-update.cjs apply    <gameDir> <patchDir> <targetVersion> [--dry-run]
 *   node scripts/game-update.cjs verify   <gameDir>
 *   node scripts/game-update.cjs rollback <gameDir> [updateId]
 *   node scripts/game-update.cjs history  <gameDir>
 *
 * Pure Node (no Electron): the same core module the app will call over IPC.
 */

const path = require("node:path");
const updates = require(path.join(__dirname, "..", "electron", "modules", "core", "game-updates.js"));

function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    console.log("usage: game-update.cjs <status|plan|apply|verify|rollback|history> <gameDir> ...");
    return 0;
  }
  const gameDir = rest[0];
  if (!gameDir) throw new Error("gameDir is required");
  if (command === "status") {
    const state = updates.readInstalledState(gameDir);
    console.log(JSON.stringify({ ...state, history: updates.updateHistory(gameDir).length }, null, 2));
    return 0;
  }
  if (command === "plan") {
    const state = updates.readInstalledState(gameDir);
    const target = { version: rest[1], kind: rest[2] || "extract-overwrite" };
    console.log(JSON.stringify(updates.planUpdate(state, target), null, 2));
    return 0;
  }
  if (command === "apply") {
    const patchDir = rest[1];
    const targetVersion = rest[2];
    const dryRun = rest.includes("--dry-run");
    const result = updates.applyPatchDir(gameDir, patchDir, { targetVersion, dryRun });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (command === "verify") {
    const state = updates.readInstalledState(gameDir);
    const filemap = updates.readFilemap(gameDir) || {};
    const expected = {};
    for (const [rel, entry] of Object.entries(filemap)) expected[rel] = Number(entry && entry.size) || 0;
    const result = updates.verifyFiles(gameDir, expected);
    console.log(JSON.stringify({ game: state.game, version: state.version, files: Object.keys(expected).length, ...result }, null, 2));
    return result.ok ? 0 : 1;
  }
  if (command === "rollback") {
    console.log(JSON.stringify(updates.rollbackUpdate(gameDir, rest[1]), null, 2));
    return 0;
  }
  if (command === "history") {
    console.log(JSON.stringify(updates.updateHistory(gameDir), null, 2));
    return 0;
  }
  throw new Error(`Unknown command: ${command}`);
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  console.error("game-update:", error.message);
  process.exit(1);
}
