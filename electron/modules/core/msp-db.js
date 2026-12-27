/**
 * MySweetLauncher SQLite layer — schema migrations + open.
 *
 * Pure Node (no Electron imports) so `node --test` can exercise it directly.
 * Migrations are append-only; user_version tracks the schema version.
 */

const { DatabaseSync } = require("node:sqlite");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MIGRATIONS = [
  {
    version: 1,
    name: "baseline-kv",
    up(db) {
      db.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    },
  },
  {
    version: 2,
    name: "library-core",
    up(db) {
      db.exec(`
        CREATE TABLE platforms (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE genres (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE tags (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE features (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE series (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE companies (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE completion_statuses (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          sort_order INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO completion_statuses (name, sort_order) VALUES
          ('Plan to Play', 0),
          ('On Hold', 1),
          ('Completed', 2),
          ('Abandoned', 3);

        CREATE TABLE games (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL CHECK (length(trim(name)) > 0),
          sort_name TEXT NOT NULL DEFAULT '',
          platform_id INTEGER REFERENCES platforms(id) ON DELETE SET NULL,
          series_id INTEGER REFERENCES series(id) ON DELETE SET NULL,
          completion_status_id INTEGER REFERENCES completion_statuses(id) ON DELETE SET NULL,
          developer_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
          publisher_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
          rating REAL CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5)),
          favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
          hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
          notes TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT '',
          release_date TEXT,
          play_count INTEGER NOT NULL DEFAULT 0,
          playtime_seconds INTEGER NOT NULL DEFAULT 0,
          last_played_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE game_genres (
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          genre_id INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
          PRIMARY KEY (game_id, genre_id)
        );
        CREATE TABLE game_tags (
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
          PRIMARY KEY (game_id, tag_id)
        );
        CREATE TABLE game_features (
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          feature_id INTEGER NOT NULL REFERENCES features(id) ON DELETE CASCADE,
          PRIMARY KEY (game_id, feature_id)
        );
        CREATE TABLE game_links (
          id INTEGER PRIMARY KEY,
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          kind TEXT NOT NULL DEFAULT 'other',
          url TEXT NOT NULL,
          label TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE media (
          id INTEGER PRIMARY KEY,
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('cover', 'background', 'icon')),
          file TEXT NOT NULL,
          UNIQUE (game_id, kind)
        );
        CREATE TABLE launch_configs (
          game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
          runner TEXT NOT NULL DEFAULT 'native'
            CHECK (runner IN ('native', 'proton', 'wine', 'steam', 'emulator', 'command')),
          executable TEXT NOT NULL DEFAULT '',
          args TEXT NOT NULL DEFAULT '',
          working_dir TEXT NOT NULL DEFAULT '',
          env TEXT NOT NULL DEFAULT '{}',
          prefix TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE play_sessions (
          id INTEGER PRIMARY KEY,
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          started_at TEXT NOT NULL,
          ended_at TEXT,
          seconds INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX idx_games_name ON games(name COLLATE NOCASE);
        CREATE INDEX idx_games_platform ON games(platform_id);
        CREATE INDEX idx_games_status ON games(completion_status_id);
        CREATE INDEX idx_game_genres_genre ON game_genres(genre_id);
        CREATE INDEX idx_game_tags_tag ON game_tags(tag_id);
      `);
    },
  },
  {
    version: 3,
    name: "external-entries",
    up(db) {
      db.exec(`
        CREATE TABLE external_entries (
          id INTEGER PRIMARY KEY,
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          source TEXT NOT NULL,
          external_id TEXT NOT NULL,
          install_path TEXT NOT NULL DEFAULT '',
          installed INTEGER NOT NULL DEFAULT 1 CHECK (installed IN (0, 1)),
          size_bytes INTEGER,
          last_played TEXT,
          executable TEXT NOT NULL DEFAULT '',
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          UNIQUE (source, external_id)
        );
        CREATE INDEX idx_external_entries_game ON external_entries(game_id);
      `);
    },
  },
  {
    version: 4,
    name: "emulator-profiles",
    up(db) {
      db.exec(`
        CREATE TABLE emulator_profiles (
          platform TEXT PRIMARY KEY,
          name TEXT NOT NULL DEFAULT '',
          executable TEXT NOT NULL DEFAULT '',
          args_template TEXT NOT NULL DEFAULT '{rom}',
          config_dir TEXT NOT NULL DEFAULT '',
          save_dirs TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
];

MIGRATIONS.push({
  version: 5,
  name: "achievements",
  up(db) {
    db.exec(`
      CREATE TABLE achievements (
        id INTEGER PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        api_name TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
        icon_locked TEXT NOT NULL DEFAULT '',
        icon_unlocked TEXT NOT NULL DEFAULT '',
        rarity REAL,
        points INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0,
        unlocked_at TEXT,
        unlock_source TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (game_id, api_name)
      );
      CREATE INDEX idx_achievements_game ON achievements (game_id);
      CREATE INDEX idx_achievements_unlocked ON achievements (unlocked_at);
    `);
  },
});

MIGRATIONS.push({
  version: 6,
  name: "categories-presets-achievement-richness",
  up(db) {
    db.exec(`
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY,
        guid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL COLLATE NOCASE
      );
      CREATE TABLE game_categories (
        game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        PRIMARY KEY (game_id, category_id)
      );
      CREATE TABLE filter_presets (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        settings TEXT NOT NULL DEFAULT '{}',
        sort_order TEXT NOT NULL DEFAULT 'name',
        sort_dir TEXT NOT NULL DEFAULT 'asc',
        grouping TEXT NOT NULL DEFAULT 'none',
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE media_new (
        id INTEGER PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('cover', 'background', 'icon', 'logo')),
        file TEXT NOT NULL,
        UNIQUE (game_id, kind)
      );
      INSERT INTO media_new (id, game_id, kind, file) SELECT id, game_id, kind, file FROM media;
      DROP TABLE media;
      ALTER TABLE media_new RENAME TO media;
      ALTER TABLE achievements ADD COLUMN category TEXT NOT NULL DEFAULT '';
      ALTER TABLE achievements ADD COLUMN category_type TEXT NOT NULL DEFAULT '';
      ALTER TABLE achievements ADD COLUMN trophy_type TEXT NOT NULL DEFAULT '';
      ALTER TABLE achievements ADD COLUMN is_capstone INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE achievements ADD COLUMN rarity_label TEXT NOT NULL DEFAULT '';
    `);
  },
});

MIGRATIONS.push({
  version: 7,
  name: "game-description",
  up(db) {
    db.exec("ALTER TABLE games ADD COLUMN description TEXT NOT NULL DEFAULT '';");
  },
});

MIGRATIONS.push({
  version: 8,
  name: "game-version-dlc",
  up(db) {
    db.exec("ALTER TABLE games ADD COLUMN version TEXT NOT NULL DEFAULT '';");
    db.exec("ALTER TABLE games ADD COLUMN dlc TEXT NOT NULL DEFAULT '';");
  },
});

MIGRATIONS.push({
  version: 9,
  name: "game-run-settings",
  up(db) {
    db.exec("ALTER TABLE games ADD COLUMN install_dir TEXT NOT NULL DEFAULT '';");
    db.exec("ALTER TABLE games ADD COLUMN install_size_bytes INTEGER;");
    db.exec("ALTER TABLE games ADD COLUMN tracking_mode TEXT NOT NULL DEFAULT 'folder';");
    db.exec("ALTER TABLE games ADD COLUMN script_pre_launch TEXT NOT NULL DEFAULT '';");
    db.exec("ALTER TABLE games ADD COLUMN script_post_launch TEXT NOT NULL DEFAULT '';");
    db.exec("ALTER TABLE games ADD COLUMN script_post_exit TEXT NOT NULL DEFAULT '';");
  },
});

MIGRATIONS.push({
  version: 10,
  name: "fix-native-windows-runners",
  up(db) {
    // Windows .exe games saved as "native" can never start on Linux — they run through Proton
    db.exec("UPDATE launch_configs SET runner = 'proton' WHERE runner = 'native' AND lower(executable) LIKE '%.exe';");
  },
});

MIGRATIONS.push({
  version: 11,
  name: "achievement-details-and-meta",
  up(db) {
    // Playnite Achievements parity: progress, notes, filters, origin, unlock screenshots + per-game meta
    db.exec("ALTER TABLE achievements ADD COLUMN progress_max INTEGER NOT NULL DEFAULT 0;");
    db.exec("ALTER TABLE achievements ADD COLUMN progress_num INTEGER NOT NULL DEFAULT 0;");
    db.exec("ALTER TABLE achievements ADD COLUMN progress_denom INTEGER NOT NULL DEFAULT 0;");
    db.exec("ALTER TABLE achievements ADD COLUMN notes TEXT NOT NULL DEFAULT '';");
    db.exec("ALTER TABLE achievements ADD COLUMN filtered INTEGER NOT NULL DEFAULT 0;");
    db.exec("ALTER TABLE achievements ADD COLUMN origin TEXT NOT NULL DEFAULT '';");
    db.exec("ALTER TABLE achievements ADD COLUMN screenshot_path TEXT NOT NULL DEFAULT '';");
    db.exec(`CREATE TABLE achievement_game_meta (
      game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT '',
      source_id TEXT NOT NULL DEFAULT '',
      excluded INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );`);
  },
});

MIGRATIONS.push({
  version: 12,
  name: "smart-collections",
  up(db) {
    // Collections hub: user-defined rule sets that fill themselves ("Played in 30 days · Smaller than 20 GB")
    db.exec(`CREATE TABLE smart_collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      rules TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`);
    // no starter rows: smart collections are created by the user only (v16 removes the old seeds)
  },
});

MIGRATIONS.push({
  version: 13,
  name: "genre-taxonomy-v4",
  up(db) {
    // The seeded "Untouched combat" smart collection pointed at the retired Combat genre bucket
    // (split into Shooter / Fighting / Souls-like / Hack & Slash / Action-Adventure). Retarget the
    // starter rule set to Shooter when it is still the untouched seed; user-edited rows stay as-is.
    const row = db.prepare("SELECT id, name, rules FROM smart_collections WHERE id = ?").get("smart-untouched-combat");
    if (row && row.name === "Untouched combat" && String(row.rules || "").includes('"Combat"')) {
      db.prepare("UPDATE smart_collections SET name = ?, rules = ?, updated_at = ? WHERE id = ?").run(
        "Untouched shooter",
        JSON.stringify([{ t: "genre", v: "Shooter" }, { t: "never" }]),
        new Date().toISOString(),
        row.id
      );
    }
  },
});

MIGRATIONS.push({
  version: 14,
  name: "multiplayer-no-genre",
  up(db) {
    // Multiplayer is a play style — Casual or Competitive — and a genre bucket plays no part in it.
    // Strip the genre part from legacy multiplayer Playable categories: rename the row in place when
    // the genre-free category does not exist yet (keeps its id + guid, which saved filter presets
    // reference), otherwise move the games onto the existing row and drop the emptied one.
    const EMOJI = "\\p{Extended_Pictographic}(?:\\uFE0F)?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F)?)*\\u200D?";
    const MODE_WORDS = new Set(["singleplayer", "multiplayer", "local"]);
    const SUB_WORDS = new Set(["casual", "competitive", "co-op", "coop"]);
    const playableParts = name => {
      const raw = String(name || "");
      const idx = raw.indexOf(":");
      if (idx < 0 || raw.slice(0, idx).trim().toLowerCase() !== "playable") return null;
      const rest = raw.slice(idx + 1).trim();
      let segments = rest.split(/\s{2,}/);
      if (segments.length === 1) segments = rest.split(/\s+(?=\p{Extended_Pictographic})/u);
      return segments
        .map(segment => {
          const seg = segment.trim();
          const lead = new RegExp(`^(${EMOJI})\\s*`, "u").exec(seg);
          let text = lead ? seg.slice(lead[0].length) : seg;
          text = text.replace(new RegExp(`(${EMOJI})\\s*$`, "u"), "").trim();
          return { raw: seg, text };
        })
        .filter(part => part.raw);
    };
    const findCategory = db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE");
    const renameCategory = db.prepare("UPDATE categories SET name = ? WHERE id = ?");
    const moveGames = db.prepare(
      "INSERT OR IGNORE INTO game_categories (game_id, category_id) SELECT game_id, ? FROM game_categories WHERE category_id = ?"
    );
    const dropLinks = db.prepare("DELETE FROM game_categories WHERE category_id = ?");
    const countLinks = db.prepare("SELECT COUNT(*) AS n FROM game_categories WHERE category_id = ?");
    const dropCategory = db.prepare("DELETE FROM categories WHERE id = ?");
    for (const row of db.prepare("SELECT id, name FROM categories ORDER BY id").all()) {
      const parts = playableParts(row.name);
      if (!parts || !parts.length) continue;
      if (!parts.some(part => part.text.toLowerCase() === "multiplayer")) continue;
      const keep = parts.filter(part => {
        const word = part.text.toLowerCase();
        return MODE_WORDS.has(word) || SUB_WORDS.has(word);
      });
      if (keep.length === parts.length) continue; // already genre-free
      if (Number(countLinks.get(row.id).n) === 0) {
        // orphaned legacy row (no games): drop it without spawning an empty category
        dropCategory.run(row.id);
        continue;
      }
      const target = `Playable: ${keep.map(part => part.raw).join(" ")}`;
      if (!findCategory.get(target)) {
        renameCategory.run(target, row.id);
        continue;
      }
      const targetId = Number(findCategory.get(target).id);
      moveGames.run(targetId, row.id);
      dropLinks.run(row.id);
      dropCategory.run(row.id);
    }
  },
});

MIGRATIONS.push({
  version: 15,
  name: "folder-scan-store",
  up(db) {
    // Folder-scan imports used to be enriched into `Store: 📦Other📦`; they belong to the Folder Scan store.
    const OLD = "Store: 📦Other📦";
    const TARGET = "Store: 📦Folder Scan📦";
    const games = db
      .prepare(
        `SELECT DISTINCT gc.game_id AS gameId FROM game_categories gc
         JOIN categories c ON c.id = gc.category_id
         JOIN external_entries e ON e.game_id = gc.game_id
         WHERE c.name = ? AND e.source = 'folder'`
      )
      .all(OLD);
    if (!games.length) return;
    let target = db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(TARGET);
    if (!target) {
      const info = db.prepare("INSERT INTO categories (guid, name) VALUES (?, ?)").run(crypto.randomUUID(), TARGET);
      target = { id: Number(info.lastInsertRowid) };
    }
    const old = db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(OLD);
    const link = db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)");
    const unlink = db.prepare("DELETE FROM game_categories WHERE game_id = ? AND category_id = ?");
    for (const { gameId } of games) {
      link.run(gameId, target.id);
      if (old) unlink.run(gameId, old.id);
    }
    if (old && Number(db.prepare("SELECT COUNT(*) AS n FROM game_categories WHERE category_id = ?").get(old.id).n) === 0) {
      db.prepare("DELETE FROM categories WHERE id = ?").run(old.id);
    }
  },
});

MIGRATIONS.push({
  version: 16,
  name: "smart-collections-user-made",
  up(db) {
    // Smart collections belong to the user: delete the old auto-seeded rule sets when they still hold
    // their seed content unchanged (any edited or user-made collection is kept).
    const SEEDS = [
      ["smart-played-lately", "Played lately", JSON.stringify([{ t: "played", n: 30 }])],
      ["smart-untouched-combat", "Untouched shooter", JSON.stringify([{ t: "genre", v: "Shooter" }, { t: "never" }])],
      ["smart-heavyweights", "Heavyweights", JSON.stringify([{ t: "larger", n: 100 }])],
    ];
    const drop = db.prepare("DELETE FROM smart_collections WHERE id = ? AND name = ? AND rules = ?");
    const hasTable = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'smart_collections'").get();
    if (!hasTable) return;
    for (const [id, name, rules] of SEEDS) drop.run(id, name, rules);
  },
});

MIGRATIONS.push({
  version: 17,
  name: "launch-config-prefix-source",
  up(db) {
    // Adopted vs copied game data: prefix stays the shared path (or "" for the game's own prefix),
    // prefix_source records the launcher data home the own prefix was copied from, prefix_copied_at
    // when it was last copied ("" = not copied).
    const cols = new Set(db.prepare("PRAGMA table_info(launch_configs)").all().map(c => c.name));
    if (!cols.has("prefix_source")) {
      db.exec("ALTER TABLE launch_configs ADD COLUMN prefix_source TEXT NOT NULL DEFAULT '';");
    }
    if (!cols.has("prefix_copied_at")) {
      db.exec("ALTER TABLE launch_configs ADD COLUMN prefix_copied_at TEXT NOT NULL DEFAULT '';");
    }
  },
});

MIGRATIONS.push({
  version: 18,
  name: "achievement-icon-host",
  up(db) {
    // Steam moved achievement icons to community_assets; the legacy /steamcommunity/public/images/apps
    // URLs 404 for newer apps (e.g. 4259190 Kingdom Rush 6). Point stored icon URLs at the working host.
    const NEW = "https://shared.akamai.steamstatic.com/community_assets/images/apps/";
    const LEGACY = /^https?:\/\/[^/]+\/steamcommunity\/public\/images\/apps\//i;
    const rows = db
      .prepare(
        "SELECT id, icon_locked, icon_unlocked FROM achievements WHERE icon_locked LIKE '%/steamcommunity/public/images/apps/%' OR icon_unlocked LIKE '%/steamcommunity/public/images/apps/%'"
      )
      .all();
    const update = db.prepare("UPDATE achievements SET icon_locked = ?, icon_unlocked = ? WHERE id = ?");
    for (const row of rows) {
      update.run(
        String(row.icon_locked || "").replace(LEGACY, NEW),
        String(row.icon_unlocked || "").replace(LEGACY, NEW),
        row.id
      );
    }
  },
});

MIGRATIONS.push({
  version: 19,
  name: "rune-achievement-metadata-cleanup",
  up(db) {
    // Older RUNE parsing mistook the [SteamAchievements] Count=1 index line for an unlocked achievement "Count".
    db.prepare(
      "DELETE FROM achievements WHERE api_name = 'Count' AND name = 'Count' AND description = '' AND unlock_source = 'rune'"
    ).run();
  },
});

MIGRATIONS.push({
  version: 20,
  name: "launch-config-prefix-sets",
  up(db) {
    // Multiple MySweetLauncher-managed game data prefixes per game: JSON {active, sets:[{id,name,dir,source,copiedAt,createdAt}]}.
    const cols = new Set(db.prepare("PRAGMA table_info(launch_configs)").all().map(c => c.name));
    if (!cols.has("prefix_sets")) {
      db.exec("ALTER TABLE launch_configs ADD COLUMN prefix_sets TEXT NOT NULL DEFAULT '{}';");
    }
  },
});

MIGRATIONS.push({
  version: 21,
  name: "achievement-rarity-tiers",
  up(db) {
    // Steam definitions carry a global unlock % but no tier label; derive one using PA's thresholds.
    db.exec(`
      UPDATE achievements
      SET rarity_label = CASE
        WHEN rarity <= 5 THEN 'UltraRare'
        WHEN rarity <= 15 THEN 'Rare'
        WHEN rarity <= 30 THEN 'Uncommon'
        ELSE 'Common' END
      WHERE rarity_label = '' AND rarity IS NOT NULL;
    `);
  },
});

MIGRATIONS.push({
  version: 22,
  name: "smart-collection-match-mode",
  up(db) {
    // Smart collections can combine rules with AND (all, default) or OR (any).
    const cols = new Set(db.prepare("PRAGMA table_info(smart_collections)").all().map(c => c.name));
    if (!cols.has("match_mode")) {
      db.exec("ALTER TABLE smart_collections ADD COLUMN match_mode TEXT NOT NULL DEFAULT 'all';");
    }
  },
});

MIGRATIONS.push({
  version: 23,
  name: "completion-state",
  up(db) {
    // Completion state becomes real columns: status (trimmed) + completed_year/quarter for Completed.
    const cols = new Set(db.prepare("PRAGMA table_info(games)").all().map(c => c.name));
    if (!cols.has("completed_year")) db.exec("ALTER TABLE games ADD COLUMN completed_year INTEGER;");
    if (!cols.has("completed_quarter")) db.exec("ALTER TABLE games ADD COLUMN completed_quarter INTEGER;");
    const completed = db.prepare("SELECT id FROM completion_statuses WHERE lower(name) = 'completed'").get();
    const abandoned = db.prepare("SELECT id FROM completion_statuses WHERE lower(name) = 'abandoned'").get();
    // Backfill from the legacy 'Completed: 🏆(YYYY | Qn)🏆' / 'Abandoned: …' categories.
    const rows = db
      .prepare(
        `SELECT c.name AS name, gc.game_id AS game_id FROM categories c
         JOIN game_categories gc ON gc.category_id = c.id
         WHERE c.name LIKE 'Completed:%' OR c.name LIKE 'Abandoned:%'`
      )
      .all();
    for (const row of rows) {
      const name = String(row.name || "");
      const match = /\((\d{4})\s*\|\s*Q([1-4])\)/i.exec(name);
      if (match) {
        db.prepare(
          `UPDATE games SET completed_year = ?, completed_quarter = ?,
             completion_status_id = COALESCE(completion_status_id, ?) WHERE id = ?`
        ).run(Number(match[1]), Number(match[2]), completed ? completed.id : null, row.game_id);
      } else if (/^\s*Abandoned\s*:/i.test(name) && abandoned) {
        db.prepare("UPDATE games SET completion_status_id = COALESCE(completion_status_id, ?) WHERE id = ?").run(
          abandoned.id,
          row.game_id
        );
      }
    }
    // Beaten and Played say the same thing as Completed — merge them away.
    if (completed) {
      db.prepare(
        `UPDATE games SET completion_status_id = ?
         WHERE completion_status_id IN (SELECT id FROM completion_statuses WHERE lower(name) IN ('beaten', 'played'))`
      ).run(completed.id);
    }
    db.exec("DELETE FROM completion_statuses WHERE lower(name) IN ('beaten', 'played')");
    db.exec(`UPDATE completion_statuses SET sort_order = CASE lower(name)
      WHEN 'not played' THEN 0 WHEN 'plan to play' THEN 1 WHEN 'playing' THEN 2
      WHEN 'on hold' THEN 3 WHEN 'completed' THEN 4 WHEN 'abandoned' THEN 5 ELSE sort_order END`);
  },
});

MIGRATIONS.push({
  version: 24,
  name: "trim-completion-statuses",
  up(db) {
    // Not Played and Playing are gone; games carrying them lose their status (no other status fits),
    // and the four leftover statuses re-sort.
    db.exec(`UPDATE games SET completion_status_id = NULL
      WHERE completion_status_id IN (SELECT id FROM completion_statuses WHERE lower(name) IN ('not played', 'playing'))`);
    db.exec("DELETE FROM completion_statuses WHERE lower(name) IN ('not played', 'playing')");
    db.exec(`UPDATE completion_statuses SET sort_order = CASE lower(name)
      WHEN 'plan to play' THEN 0 WHEN 'on hold' THEN 1 WHEN 'completed' THEN 2
      WHEN 'abandoned' THEN 3 ELSE sort_order END`);
  },
});

MIGRATIONS.push({
  version: 25,
  name: "achievement-race-cleanup",
  up(db) {
    const completed = db.prepare("SELECT id FROM completion_statuses WHERE lower(name) = 'completed'").get();
    if (completed) {
      // A fresh import let the watcher record emulator unlock rows before the official schema
      // arrived: the table briefly held only unlocked rows (e.g. 1/1, 34/34), so autoComplete
      // marked the game Completed. Clear those race-era statuses when the real schema disagrees.
      const completedGames = db.prepare("SELECT id FROM games WHERE completion_status_id = ?").all(completed.id);
      const readManual = db.prepare("SELECT value FROM kv WHERE key = ?");
      const readCounts = db.prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked,
                COALESCE(SUM(CASE WHEN is_capstone = 1 THEN 1 ELSE 0 END), 0) AS cap_total,
                COALESCE(SUM(CASE WHEN is_capstone = 1 AND unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS cap_unlocked
         FROM achievements WHERE game_id = ?`
      );
      const readTimes = db.prepare(
        `SELECT MIN(CASE WHEN unlock_source != '' THEN created_at END) AS first_unlock,
                MIN(CASE WHEN unlock_source = '' THEN created_at END) AS first_def
         FROM achievements WHERE game_id = ?`
      );
      const clearStatus = db.prepare("UPDATE games SET completion_status_id = NULL WHERE id = ?");
      for (const { id: gameId } of completedGames) {
        let locked = false;
        try {
          locked = Boolean(JSON.parse((readManual.get(`manual:${gameId}`) || {}).value || "{}").fields?.status);
        } catch {
          locked = false;
        }
        if (locked) continue;
        const counts = readCounts.get(gameId) || {};
        const total = Number(counts.total) || 0;
        const unlocked = Number(counts.unlocked) || 0;
        const capTotal = Number(counts.cap_total) || 0;
        const capUnlocked = Number(counts.cap_unlocked) || 0;
        const completedNow = (total > 0 && unlocked >= total) || (capTotal > 0 && capUnlocked >= capTotal);
        if (!total || completedNow) continue;
        const times = readTimes.get(gameId) || {};
        if (!times.first_unlock || !times.first_def || times.first_unlock >= times.first_def) continue;
        clearStatus.run(gameId);
      }
    }
    // Merge case-insensitive duplicate rows (lowercase emulator ghost + canonical Steam schema).
    const dupGames = db
      .prepare("SELECT DISTINCT game_id FROM achievements GROUP BY game_id, lower(api_name) HAVING COUNT(*) > 1")
      .all();
    const readRows = db.prepare(
      "SELECT id, api_name, unlocked_at, unlock_source, origin FROM achievements WHERE game_id = ? ORDER BY CASE WHEN origin = '' THEN 1 ELSE 0 END, id"
    );
    const carry = db.prepare(
      `UPDATE achievements SET unlocked_at = COALESCE(unlocked_at, ?),
         unlock_source = CASE WHEN unlock_source = '' THEN ? ELSE unlock_source END WHERE id = ?`
    );
    const remove = db.prepare("DELETE FROM achievements WHERE id = ?");
    for (const { game_id: gameId } of dupGames) {
      const groups = new Map();
      for (const row of readRows.all(gameId)) {
        const key = String(row.api_name || "").toLowerCase();
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const keep = group.find(row => row.origin && row.origin !== "") || group[0];
        for (const other of group) {
          if (other.id === keep.id) continue;
          if (other.unlocked_at) carry.run(other.unlocked_at, other.unlock_source || "", keep.id);
          remove.run(other.id);
        }
      }
    }
  },
});


MIGRATIONS.push({
  version: 26,
  name: "achievement-race-cleanup-v2",
  up(db) {
    const completed = db.prepare("SELECT id FROM completion_statuses WHERE lower(name) = 'completed'").get();
    if (completed) {
      // A fresh import let the watcher record emulator unlock rows before the official schema
      // arrived: the table briefly held only unlocked rows (e.g. 1/1, 34/34), so autoComplete
      // marked the game Completed. Clear those race-era statuses when the real schema disagrees.
      const completedGames = db.prepare("SELECT id FROM games WHERE completion_status_id = ?").all(completed.id);
      const readManual = db.prepare("SELECT value FROM kv WHERE key = ?");
      const readCounts = db.prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS unlocked,
                COALESCE(SUM(CASE WHEN is_capstone = 1 THEN 1 ELSE 0 END), 0) AS cap_total,
                COALESCE(SUM(CASE WHEN is_capstone = 1 AND unlocked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS cap_unlocked
         FROM achievements WHERE game_id = ? AND filtered = 0`
      );
      const readTimes = db.prepare(
        `SELECT MIN(CASE WHEN unlock_source != '' THEN created_at END) AS first_unlock,
                MIN(CASE WHEN unlock_source = '' THEN created_at END) AS first_def
         FROM achievements WHERE game_id = ?`
      );
      const clearStatus = db.prepare("UPDATE games SET completion_status_id = NULL WHERE id = ?");
      for (const { id: gameId } of completedGames) {
        let locked = false;
        try {
          locked = Boolean(JSON.parse((readManual.get(`manual:${gameId}`) || {}).value || "{}").fields?.status);
        } catch {
          locked = false;
        }
        if (locked) continue;
        const counts = readCounts.get(gameId) || {};
        const total = Number(counts.total) || 0;
        const unlocked = Number(counts.unlocked) || 0;
        const capTotal = Number(counts.cap_total) || 0;
        const capUnlocked = Number(counts.cap_unlocked) || 0;
        const completedNow = (total > 0 && unlocked >= total) || (capTotal > 0 && capUnlocked >= capTotal);
        if (!total || completedNow) continue;
        const times = readTimes.get(gameId) || {};
        if (!times.first_unlock || !times.first_def || times.first_unlock >= times.first_def) continue;
        clearStatus.run(gameId);
      }
    }
    // Merge case-insensitive duplicate rows (lowercase emulator ghost + canonical Steam schema).
    const dupGames = db
      .prepare("SELECT DISTINCT game_id FROM achievements GROUP BY game_id, lower(api_name) HAVING COUNT(*) > 1")
      .all();
    const readRows = db.prepare(
      "SELECT id, api_name, unlocked_at, unlock_source, origin FROM achievements WHERE game_id = ? ORDER BY CASE WHEN origin = '' THEN 1 ELSE 0 END, id"
    );
    const carry = db.prepare(
      `UPDATE achievements SET unlocked_at = COALESCE(unlocked_at, ?),
         unlock_source = CASE WHEN unlock_source = '' THEN ? ELSE unlock_source END WHERE id = ?`
    );
    const remove = db.prepare("DELETE FROM achievements WHERE id = ?");
    for (const { game_id: gameId } of dupGames) {
      const groups = new Map();
      for (const row of readRows.all(gameId)) {
        const key = String(row.api_name || "").toLowerCase();
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const keep =
          group.find(row => row.origin && row.origin !== "") ||
          group.find(row => row.unlock_source === "") ||
          group[0];
        for (const other of group) {
          if (other.id === keep.id) continue;
          if (other.unlocked_at) carry.run(other.unlocked_at, other.unlock_source || "", keep.id);
          remove.run(other.id);
        }
      }
    }
  },
});

const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

function runMigrations(db) {
  const current = db.prepare("PRAGMA user_version").get().user_version;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    db.exec("BEGIN");
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec("COMMIT");
      console.log(`[msp-db] migrated to v${migration.version} (${migration.name})`);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

// ------------------------------------------------------------ database snapshots
// VACUUM INTO gives a consistent on-disk copy even with WAL open. Kept beside the DB so a bad
// migration, corrupted state or mistaken restore can always fall back to a known-good snapshot.

const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SNAPSHOT_KEEP = { snapshot: 7, "pre-migration": 5, "pre-restore": 2 };

function backupsDirFor(dbPath) {
  return path.join(path.dirname(dbPath), "backups");
}

function snapshotStamp(now = Date.now()) {
  const d = new Date(now);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function snapshotKind(name) {
  if (/^pre-migration-/.test(name)) return "pre-migration";
  if (/^pre-restore-/.test(name)) return "pre-restore";
  return "snapshot";
}

function snapshotDatabase(db, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp`;
  try {
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${String(tmp).replace(/'/g, "''")}'`);
    fs.renameSync(tmp, dest);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore temp cleanup failure
    }
    throw error;
  }
  return dest;
}

/** quick_check a snapshot before it is allowed to replace the live database. */
function verifySnapshot(file) {
  if (!file || !fs.existsSync(file)) return false;
  let probe = null;
  try {
    probe = new DatabaseSync(file, { readOnly: true });
    const row = probe.prepare("PRAGMA quick_check").get();
    if (!row || Object.values(row)[0] !== "ok") return false;
    const version = Number(probe.prepare("PRAGMA user_version").get().user_version);
    return version >= 1 && version <= SCHEMA_VERSION;
  } catch {
    return false;
  } finally {
    try {
      probe?.close();
    } catch {
      // ignore
    }
  }
}

/** Snapshot files currently on disk (name, full path, mtime, size); .tmp staging files are skipped. */
function scanBackupFiles(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir).filter(name => /\.sqlite$/.test(name));
  } catch {
    return [];
  }
  const files = [];
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      files.push({ name, full, size: stat.size, mtime: stat.mtimeMs });
    } catch {
      // vanished between readdir and stat
    }
  }
  return files;
}

function listBackups(dbPath) {
  const dir = backupsDirFor(dbPath);
  const items = scanBackupFiles(dir).map(item => ({
    name: item.name,
    kind: snapshotKind(item.name),
    size: item.size,
    mtime: item.mtime,
    path: item.full,
  }));
  return { dir, items: items.sort((a, b) => b.mtime - a.mtime) };
}

function pruneBackups(backupsDir, { keepNames = [] } = {}) {
  const keepSet = new Set(keepNames);
  const byKind = new Map();
  for (const item of scanBackupFiles(backupsDir)) {
    if (keepSet.has(item.name)) continue;
    const kind = snapshotKind(item.name);
    if (!byKind.has(kind)) byKind.set(kind, []);
    byKind.get(kind).push(item);
  }
  let removed = 0;
  for (const [kind, list] of byKind) {
    const keep = SNAPSHOT_KEEP[kind] ?? 5;
    list.sort((a, b) => b.mtime - a.mtime);
    for (const item of list.slice(keep)) {
      try {
        fs.rmSync(item.full, { force: true });
        removed += 1;
      } catch {
        // ignore
      }
    }
  }
  return removed;
}

/** Daily snapshot rotation: write one when the newest daily snapshot is older than 24 h. */
function ensureDailySnapshot(db, dbPath, { now = Date.now() } = {}) {
  const dir = backupsDirFor(dbPath);
  const newest = listBackups(dbPath).items.find(item => item.kind === "snapshot");
  if (newest && now - newest.mtime < AUTO_BACKUP_INTERVAL_MS) return null;
  const dest = path.join(dir, `snapshot-${snapshotStamp(now)}.sqlite`);
  snapshotDatabase(db, dest);
  pruneBackups(dir);
  return dest;
}

/**
 * Clean up files left by a restore that crashed mid-swap: a staged `.restore.tmp` present means
 * the rename never happened, so renamed-aside WAL/SHM sidecars belong to the live DB and are put
 * back; if the staged file is gone the swap completed and the sidecar backups are obsolete.
 */
function recoverInterruptedRestore(file) {
  if (!file || file === ":memory:") return;
  const staged = `${file}.restore.tmp`;
  const stagedPending = fs.existsSync(staged);
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${file}${suffix}`;
    const aside = `${sidecar}.restore-bak`;
    if (!fs.existsSync(aside)) continue;
    try {
      if (stagedPending && !fs.existsSync(sidecar)) fs.renameSync(aside, sidecar);
      else fs.rmSync(aside, { force: true });
    } catch {
      // leave it for the next start
    }
  }
  if (stagedPending) {
    try {
      fs.rmSync(staged, { force: true });
    } catch {
      // ignore
    }
  }
}

function openDatabase(file, { autoBackup = true } = {}) {
  recoverInterruptedRestore(file);
  const db = new DatabaseSync(file);
  // Wait for concurrent writers instead of failing with SQLITE_BUSY.
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  // WAL + NORMAL (SQLite's recommended pairing): a commit no longer fsyncs every statement, so
  // the owned-library fold (980 per-entry UPDATEs, run on every Refresh/startup) takes 0.2 s
  // instead of 3.3 s. Durable across an app crash; an OS crash can lose the last commit.
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  const onDisk = Boolean(file) && file !== ":memory:";
  if (onDisk) {
    const current = db.prepare("PRAGMA user_version").get().user_version;
    if (current > 0 && current < SCHEMA_VERSION) {
      // Keep a known-good copy before the schema upgrade runs — a failed migration must never be a
      // one-way trip.
      try {
        const dir = backupsDirFor(file);
        snapshotDatabase(db, path.join(dir, `pre-migration-v${current}-${snapshotStamp()}.sqlite`));
        pruneBackups(dir);
      } catch (error) {
        console.error("[msp-db] pre-migration snapshot failed:", error.message);
      }
    }
  }
  runMigrations(db);
  if (onDisk && autoBackup) {
    try {
      ensureDailySnapshot(db, file);
    } catch (error) {
      console.error("[msp-db] daily snapshot failed:", error.message);
    }
  }
  return db;
}

module.exports = {
  MIGRATIONS,
  SCHEMA_VERSION,
  runMigrations,
  openDatabase,
  backupsDirFor,
  snapshotDatabase,
  listBackups,
  pruneBackups,
  ensureDailySnapshot,
  snapshotKind,
  snapshotStamp,
  verifySnapshot,
  recoverInterruptedRestore,
};
