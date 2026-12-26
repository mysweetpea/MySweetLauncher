/**
 * VG-04: Heroic GOG achievement cache reader + merge into a GOG-linked game.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const ach = require("../electron/modules/core/achievements.js");

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gog-ach-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

test("GOG achievements: tolerant cache parser", () => {
  const parsed = ach.parseHeroicGogAchievements({
    "gog-123": {
      achievements: [
        { achievement_key: "ACH_1", name: "First", description: "Do it", hidden: false, unlocked: true, unlock_time: "2026-05-01T10:00:00Z" },
        { achievement_key: "ACH_2", title: "Second", hidden: true, is_unlocked: false },
      ],
    },
    "gog-456": [{ key: "K", name: "Arr", unlocked: true, unlock_time: 1770000000 }],
    empty: { achievements: [] },
  });
  assert.equal(parsed.size, 2);
  const first = parsed.get("gog-123");
  assert.equal(first.length, 2);
  assert.equal(first[0].apiName, "ACH_1");
  assert.equal(first[0].unlocked, true);
  assert.ok(first[0].unlockTime > 1700000000);
  assert.equal(first[1].hidden, true);
  assert.equal(first[1].unlocked, false);
  assert.equal(parsed.get("gog-456")[0].unlockTime, 1770000000);
  assert.equal(ach.parseHeroicGogAchievements("junk").size, 0);
});

test("GOG achievements: merge writes defs + unlocked state for a gog-linked game", t => {
  const { dir, db } = freshDb(t);
  const g = library.createGame(db, { name: "Witcher 3", source: "GOG" });
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, first_seen_at, last_seen_at) VALUES (?, 'gog', 'gog-123', '/games/w3', 1, ?, ?)"
  ).run(g.id, now, now);

  const heroicDir = path.join(dir, "heroic");
  fs.mkdirSync(path.join(heroicDir, "store_cache"), { recursive: true });
  fs.writeFileSync(
    path.join(heroicDir, "store_cache", "gog_achievements.json"),
    JSON.stringify({
      "gog-123": {
        achievements: [
          { achievement_key: "ACH_1", name: "First", description: "Do it", unlocked: true, unlock_time: "2026-05-01T10:00:00Z" },
          { achievement_key: "ACH_2", name: "Second" },
        ],
      },
    })
  );

  const out = ach.mergeHeroicGog(db, heroicDir);
  assert.deepEqual(out, { games: 1, defs: 2, unlocked: 1 });
  const items = ach.getGameAchievements(db, g.id);
  assert.equal(items.length, 2);
  const first = items.find(i => i.apiName === "ACH_1");
  assert.ok(first.unlockedAt);
  assert.equal(first.unlockSource, "gog");
  assert.equal(first.name, "First");
  assert.equal(ach.mergeHeroicGog(db, heroicDir).unlocked, 0, "idempotent");
});
