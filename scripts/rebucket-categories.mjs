#!/usr/bin/env node
/**
 * Re-bucket Playable: categories with the current Signature/bucket algorithm from
 * src/shell/categories.mjs. Reads each game's stored genres + tags (+ persisted tagVotes) and
 * rewrites its Playable category — mode/sub parts and every other category stay untouched.
 * Multiplayer keeps only real Signatures (Extraction Shooter, ...) as a genre part; broad
 * fallback is Singleplayer/Local only.
 *
 *   node scripts/rebucket-categories.mjs [db]              retired/genre-less categories + new multiplayer Signatures
 *   node scripts/rebucket-categories.mjs [db] --all        also re-derive every current bucket/Signature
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
  copyFileSync(dbPath, backup);
  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(`${dbPath}${suffix}`)) copyFileSync(`${dbPath}${suffix}`, `${backup}${suffix}`);
  }
  console.log(`backup: ${backup}`);
}

const db = new DatabaseSync(dbPath, { readOnly: dryRun });
if (!dryRun) db.exec("PRAGMA foreign_keys = ON");

const knownLabels = new Set([...cat.GENRES, ...cat.SIGNATURES].map(entry => entry.label.toLowerCase()));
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
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(`tagvotes:${gameId}`);
  let tagVotes = null;
  if (row && row.value) {
    try {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) tagVotes = parsed;
    } catch {
      tagVotes = null;
    }
  }
  return { genres, tags, tagVotes };
}

const gamesOf = categoryId =>
  db
    .prepare(
      "SELECT g.id AS id, g.name AS name FROM game_categories gc JOIN games g ON g.id = gc.game_id WHERE gc.category_id = ?"
    )
    .all(categoryId);

let moved = 0;
let removed = 0;
const skipped = [];
const touched = new Set();

function moveGame(game, fromRow, targetName) {
  if (dryRun) {
    moved += 1;
    console.log(`${game.name}: ${fromRow.name}  ->  ${targetName}`);
    return;
  }
  const targetId = ensureCategory(targetName);
  if (targetId === Number(fromRow.id)) return;
  db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)").run(game.id, targetId);
  db.prepare("DELETE FROM game_categories WHERE game_id = ? AND category_id = ?").run(game.id, fromRow.id);
  touched.add(Number(fromRow.id));
  moved += 1;
  console.log(`${game.name}: ${fromRow.name}  ->  ${targetName}`);
}

const genrePart = categoryName => {
  const label = library.parseCategoryLabel(categoryName);
  const idx = label.parts.findIndex(part => !modeTokens.has(String(part.text || "").trim().toLowerCase()));
  return idx >= 0 ? String(label.parts[idx].text || "").trim() : "";
};

for (const row of db.prepare("SELECT id, name FROM categories ORDER BY id").all()) {
  const label = library.parseCategoryLabel(row.name);
  if (label.prefix.toLowerCase() !== "playable") continue;
  const { mode, sub } = modeFromParts(label.parts);
  if (!mode) {
    skipped.push(`${row.name}: no play mode in the category`);
    continue;
  }
  const multiplayer = mode === "multiplayer";
  const genreText = genrePart(row.name);
  const genreIsKnown = Boolean(genreText) && knownLabels.has(genreText.toLowerCase());
  const retiredSignature = Boolean(genreText) && cat.isSignatureLabel(genreText) && !cat.isBuiltinGenre(genreText);
  const games = gamesOf(row.id);

  if (!multiplayer && genreText && !genreIsKnown) {
    skipped.push(`${row.name}: custom genre label (kept)`);
    continue;
  }

  if (multiplayer) {
    const planned = [];
    for (const game of games) {
      const { genres, tags, tagVotes } = gameMeta(game.id);
      const target = cat.smartPlayableCategory({ mode, sub, genres, tags, tagVotes });
      if (!target || target.toLowerCase() === row.name.toLowerCase()) continue;
      // Multiplayer is Casual/Competitive only: always strip any genre/Signature part.
      planned.push({ game, target });
    }
    if (!planned.length) continue;
    const targets = new Set(planned.map(item => item.target));
    const existing =
      !dryRun && targets.size === 1
        ? db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get([...targets][0])
        : null;
    if (targets.size === 1 && !existing && planned.length === games.length) {
      // rename in place so the category row keeps its id + guid (saved filter presets reference it)
      const target = [...targets][0];
      if (!dryRun) db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(target, row.id);
      for (const item of planned) {
        moved += 1;
        console.log(`${item.game.name}: ${row.name}  ->  ${target}`);
      }
      continue;
    }
    for (const item of planned) moveGame(item.game, row, item.target);
    continue;
  }

  for (const game of games) {
    const manualPin = db.prepare("SELECT value FROM kv WHERE key = ?").get(`bucketmanual:${game.id}`);
    if (manualPin && String(manualPin.value || "") === "1") continue;
    const { genres, tags, tagVotes } = gameMeta(game.id);
    const bucket = cat.smartGenreBucket({ genres, tags, tagVotes });
    if (!bucket) {
      if (genreText) skipped.push(`${game.name}: no broad bucket scores (kept ${genreText})`);
      continue;
    }
    const target = cat.smartPlayableCategory({ mode, sub, bucketId: bucket.id });
    if (!target || target.toLowerCase() === row.name.toLowerCase()) continue;
    // without --all only retire automatic Signature-only cards (audited broad/GENRES cards stay)
    if (genreIsKnown && !all && !retiredSignature) continue;
    moveGame(game, row, target);
  }
}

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
