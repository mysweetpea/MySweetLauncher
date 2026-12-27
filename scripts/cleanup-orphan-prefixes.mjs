#!/usr/bin/env node
/**
 * List (and optionally delete) unreferenced MySweetLauncher prefix folders left behind by
 * deleted game entries. Dry-run by default; pass --delete to remove them permanently.
 * Copies cloned from another launcher keep the original untouched, but verify the list first.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gameData = require(path.join(repoRoot, "electron/modules/core/gameData.js"));
const { readManifest } = require(path.join(repoRoot, "electron/modules/core/prefixCopy.js"));

const xdgBase = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
const dataDir = process.env.MSP_DATA_DIR || path.join(xdgBase, "MySweetLauncher");
const dbPath = path.join(dataDir, "mysweetlauncher.db");
const prefixesDir = path.join(dataDir, "prefixes");
if (!fs.existsSync(dbPath)) {
  console.error(`No library database at ${dbPath}${process.env.MSP_DATA_DIR ? "" : " (set MSP_DATA_DIR or XDG_DATA_HOME if your data lives elsewhere)"}`);
  process.exit(1);
}
const deleteMode = process.argv.includes("--delete");

async function dirBytes(dir) {
  let total = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        files++;
        try {
          total += (await fs.promises.stat(full)).size;
        } catch {}
      }
    }
  }
  return { bytes: total, files };
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const dirs = gameData.orphanDataDirs({ db, prefixesDir });
db.close();
let totalBytes = 0;
const rows = [];
for (const dir of dirs) {
  const stats = await dirBytes(dir);
  totalBytes += stats.bytes;
  const manifest = readManifest(dir);
  rows.push({ name: path.basename(dir), dir, source: manifest?.source || "", ...stats });
}
const mb = bytes => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
console.log(`Unreferenced prefix folders: ${rows.length} (${mb(totalBytes)})`);
for (const row of rows) {
  console.log(`  ${row.name}  ${mb(row.bytes)}  ${row.source ? `copied from ${row.source}` : "no manifest (older copy)"}`);
}
if (!deleteMode) {
  console.log("\nDry run. Re-run with --delete to remove these folders permanently.");
  process.exit(0);
}
for (const row of rows) await fs.promises.rm(row.dir, { recursive: true, force: true });
console.log(`Deleted ${rows.length} unreferenced prefix folders (${mb(totalBytes)}).`);
