#!/usr/bin/env node
/**
 * Re-bucket Playable: categories with the current taxonomy from src/shell/categories.mjs. Reads each
 * game's stored genres + tags, picks the best bucket (smartGenreBucket) and rewrites the category —
 * the mode / sub-mode parts and every other category stay untouched. A multiplayer category never
 * keeps a genre. The database is copied to <db>.bak-rebucket-<stamp> first.
 *
 *   node scripts/rebucket-categories.mjs [db]              retired genres + genre-less categories
 *   node scripts/rebucket-categories.mjs [db] --all        also re-derive every current bucket
 *   node scripts/rebucket-categories.mjs [db] --dry-run    print what would move, write nothing
 */
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");
const library = require("../electron/modules/core/library.js");
const cat = await import(new URL("../src/shell/categories.mjs", import.meta.url).href);

const args = process.argv.slice(2);
const all = args.includes("--all");
const dryRun = args.includes("--dry-run");
const dbPath = path.resolve(
  args.find(arg => !arg.startsWith("--")) || path.join(os.homedir(), ".local/share/MySweetLauncher/mysweetlauncher.db")
);
if (!existsSync(dbPath)) {
  console.error(`Database not found: ${dbPath}`);
  process.exit(1);
}
if (dryRun) {
  console.log("dry run — no database changes");
} else {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
  const backup = `${dbPath}.bak-rebucket-${stamp}`;
  // WAL databases keep recent commits in <db>-wal: copy those side files too so the backup is complete
  copyFileSync(dbPath, backup);
  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(`${dbPath}${suffix}`)) copyFileSync(`${dbPath}${suffix}`, `${backup}${suffix}`);
  }
  console.log(`backup: ${backup}`);
}

const db = new DatabaseSync(dbPath, { readOnly: dryRun });
if (!dryRun) db.exec("PRAGMA foreign_keys = ON");

const bucketLabels = new Set(cat.GENRES.map(bucket => bucket.label.toLowerCase()));
const modeTokens = new Set();
for (const mode of cat.MODES) {
  modeTokens.add(mode.label.toLowerCase());
  for (const sub of mode.subs || []) modeTokens.add(sub.label.toLowerCase());
}

function ensureCategory(name) {
  if (dryRun) return null;
  const found = db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(name);
  if (found) return Number(found.id);
  return Number(db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run(randomUUID(), name).lastInsertRowid);
}

/** mode/sub ids from the parsed Playable parts (mode part = first non-sub mode label). */
function modeFromParts(parts) {
  let mode = null;
  let sub = null;
  for (const part of parts) {
    const token = String(part.text || "").trim().toLowerCase();
    const modeDef = cat.MODES.find(item => item.label.toLowerCase() === token);
    if (modeDef && !mode) {
      mode = modeDef.id;
      continue;
    }
    for (const item of cat.MODES) {
      const subDef = (item.subs || []).find(entry => entry.label.toLowerCase() === token);
      if (subDef) {
        if (!mode) mode = item.id;
        sub = subDef.id;
      }
    }
  }
  return { mode, sub };
}

function gameMeta(gameId) {
  const genres = db
    .prepare("SELECT gr.name AS name FROM game_genres gg JOIN genres gr ON gr.id = gg.genre_id WHERE gg.game_id = ?")
    .all(gameId)
    .map(item => item.name);
  const tags = db
    .prepare("SELECT t.name AS name FROM game_tags gt JOIN tags t ON t.id = gt.tag_id WHERE gt.game_id = ?")
    .all(gameId)
    .map(item => item.name);
  return { genres, tags };
}

const gamesOf = categoryId =>
  db
    .prepare(
      "SELECT g.id AS id, g.name AS name FROM game_categories gc JOIN games g ON g.id = gc.game_id WHERE gc.category_id = ?"
    )
    .all(categoryId);

function moveGame(game, fromRow, targetName) {
  const targetId = ensureCategory(targetName);
  if (targetId === Number(fromRow.id)) return;
  db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)").run(game.id, targetId);
  db.prepare("DELETE FROM game_categories WHERE game_id = ? AND category_id = ?").run(game.id, fromRow.id);
  touched.add(Number(fromRow.id));
  moved += 1;
  console.log(`${game.name}: ${fromRow.name}  ->  ${targetName}`);
}

let moved = 0;
let removed = 0;
const skipped = [];
const touched = new Set();

for (const row of db.prepare("SELECT id, name FROM categories ORDER BY id").all()) {
  const label = library.parseCategoryLabel(row.name);
  if (label.prefix.toLowerCase() !== "playable") continue;
  const { mode, sub } = modeFromParts(label.parts);
  if (!mode) {
    skipped.push(`${row.name}: no play mode in the category`);
    continue;
  }
  const multiplayer = mode === "multiplayer";
  const genreIdx = label.parts.findIndex(part => !modeTokens.has(String(part.text || "").trim().toLowerCase()));
  const genreText = genreIdx >= 0 ? String(label.parts[genreIdx].text || "").trim() : "";
  const isCurrent = Boolean(genreText) && bucketLabels.has(genreText.toLowerCase());
  const games = gamesOf(row.id);

  if (multiplayer) {
    if (!genreText) continue; // already genre-free
    // a multiplayer category never keeps a genre — rebuild it even when the genre is a current bucket
    if (!games.length) {
      if (!dryRun) db.prepare("DELETE FROM categories WHERE id = ?").run(row.id);
      removed += 1;
      continue;
    }
    // the genre-free target: rename the row in place when it does not exist yet (keeps id + guid,
    // which saved filter presets reference), otherwise merge the games into the existing row
    const target = cat.playableCategories({ mode, sub })[0];
    if (!target) {
      skipped.push(`${row.name}: cannot rebuild`);
      continue;
    }
    const existing = dryRun ? null : db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(target);
    if (!existing) {
      if (dryRun) {
        for (const game of games) {
          moved += 1;
          console.log(`${game.name}: ${row.name}  ->  ${target}`);
        }
      } else {
        db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(target, row.id);
        for (const game of games) {
          moved += 1;
          console.log(`${game.name}: ${row.name}  ->  ${target}`);
        }
      }
      continue;
    }
    for (const game of games) moveGame(game, row, target);
    continue;
  }

  // already on a current bucket → only --all re-derives it
  if (isCurrent && !all) continue;

  for (const game of games) {
    const { genres, tags } = gameMeta(game.id);
    const bucket = cat.smartGenreBucket({ genres, tags });
    if (!bucket) {
      if (genreText) skipped.push(`${game.name}: no bucket scores (kept ${genreText})`);
      continue;
    }
    if (bucket.label.toLowerCase() === genreText.toLowerCase()) continue;
    const newName = cat.playableCategories({ mode, sub, genres: [bucket.id] })[0];
    if (!newName) {
      skipped.push(`${game.name}: cannot rebuild "${row.name}"`);
      continue;
    }
    if (dryRun) {
      moved += 1;
      console.log(`${game.name}: ${row.name}  ->  ${newName}`);
      continue;
    }
    moveGame(game, row, newName);
  }
}

// drop legacy categories that no longer hold any game
if (!dryRun) {
  for (const id of touched) {
    const count = db.prepare("SELECT COUNT(*) AS n FROM game_categories WHERE category_id = ?").get(id).n;
    if (Number(count) === 0) {
      db.prepare("DELETE FROM categories WHERE id = ?").run(id);
      removed += 1;
    }
  }
}

console.log(`\n${moved} game(s) re-bucketed, ${removed} retired categor${removed === 1 ? "y" : "ies"} removed${dryRun ? " (dry run)" : ""}`);
if (skipped.length) console.log(`skipped:\n  ${skipped.join("\n  ")}`);
db.close();
