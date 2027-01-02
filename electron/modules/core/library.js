/**
 * Library repository — pure domain layer for the games table + relations.
 *
 * Takes a node:sqlite DatabaseSync as the first argument (no Electron imports, so
 * `node --test` exercises it directly). camelCase at the API edge, snake_case in SQL.
 * Validation errors throw Error with `code = "MSP_VALIDATION"`.
 */

const crypto = require("crypto");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parsePrefixSets } = require("./prefixPaths");

const RATING_MAX = 5;
const NAME_MAX = 200;
const TERM_MAX = 60;
const LOOKUP_NAME_MAX = 200;
const LIST_MAX = 40;
const NOTES_MAX = 5000;
const DESCRIPTION_MAX = 60000; // Steam "About this game" HTML (images, lists) fits whole
const VERSION_MAX = 80;
const DLC_MAX = 2000;
const INSTALL_DIR_MAX = 1000;
const SCRIPT_MAX = 4000;
const TRACKING_MODES = ["folder", "process", "none"];
const LINKS_MAX = 30;
const URL_MAX = 2000;

const LINK_KINDS = ["store", "wiki", "community", "database", "official", "other"];
const RUNNERS = ["native", "proton", "wine", "steam", "emulator", "command"];
const MEDIA_KINDS = ["cover", "background", "icon", "logo"];

const SORTS = {
  name: "lower(COALESCE(NULLIF(g.sort_name, ''), g.name)) COLLATE NOCASE",
  rating: "g.rating",
  release_date: "g.release_date",
  playtime: "g.playtime_seconds",
  created: "g.created_at",
  updated: "g.updated_at",
  last_played: "g.last_played_at",
};
const NULLABLE_SORTS = new Set(["rating", "release_date", "last_played"]);

const LOOKUP_TABLES = new Set([
  "platforms",
  "genres",
  "tags",
  "features",
  "series",
  "companies",
  "completion_statuses",
  "categories",
]);

function nowIso() {
  return new Date().toISOString();
}

function fail(message) {
  const error = new Error(message);
  error.code = "MSP_VALIDATION";
  throw error;
}

function text(value, field, max, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) fail(`${field} is required`);
    return "";
  }
  if (typeof value !== "string") fail(`${field} must be text`);
  const out = value.trim();
  if (required && !out) fail(`${field} is required`);
  if (out.length > max) fail(`${field} is too long (max ${max} characters)`);
  return out;
}

function parseRating(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > RATING_MAX) {
    fail(`Rating must be a number from 0 to ${RATING_MAX}`);
  }
  return n;
}

function parseDate(value) {
  if (value === undefined || value === null || value === "") return null;
  const s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) fail("Release date must be YYYY-MM-DD");
  const date = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== s) {
    fail("Release date is not a real date");
  }
  return s;
}

function parseIsoDate(value, field) {
  if (value === undefined || value === null || value === "") return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) fail(`${field} is not a valid date`);
  return date.toISOString();
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseId(value) {
  if (typeof value !== "string" || !ID_PATTERN.test(value.trim())) {
    fail("Game id must be a UUID");
  }
  return value.trim().toLowerCase();
}

/** Normalize a launch config object (or clear it with null). */
function parseLaunchConfig(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) fail("Launch configuration must be an object");
  const runner = typeof value.runner === "string" && RUNNERS.includes(value.runner) ? value.runner : "native";
  let env = {};
  if (value.env !== undefined && value.env !== null && value.env !== "") {
    if (typeof value.env !== "object" || Array.isArray(value.env)) {
      fail("Launch environment must be an object of KEY → value pairs");
    }
    env = value.env;
  }
  try {
    JSON.stringify(env);
  } catch {
    fail("Launch environment must be a JSON object");
  }
  const out = {
    runner,
    executable: text(value.executable, "Executable", 1000),
    args: text(value.args, "Arguments", 2000),
    workingDir: text(value.workingDir, "Working dir", 1000),
    env: JSON.stringify(env),
    prefix: text(value.prefix, "Prefix", 1000),
    prefixSource: text(value.prefixSource, "Prefix source", 1000),
    prefixCopiedAt: text(value.prefixCopiedAt, "Prefix copied at", 64),
  };
  if (value.prefixSets !== undefined) {
    out.prefixSets = parsePrefixSets(value.prefixSets);
  }
  return out;
}

function writeLaunchConfig(db, gameId, cfg) {
  if (cfg === null) {
    db.prepare("DELETE FROM launch_configs WHERE game_id = ?").run(gameId);
    return;
  }
  // callers that don't know about multi-set data (plain Save payloads, imports) must not wipe the
  // stored sets — omit prefixSets in the payload to preserve what's already in the DB.
  let setsJson = "{}";
  if (cfg.prefixSets === undefined) {
    const existing = db.prepare("SELECT prefix_sets FROM launch_configs WHERE game_id = ?").get(gameId);
    setsJson = (existing && existing.prefix_sets) || "{}";
  } else {
    setsJson = JSON.stringify(parsePrefixSets(cfg.prefixSets));
  }
  db.prepare(
    `INSERT INTO launch_configs (game_id, runner, executable, args, working_dir, env, prefix, prefix_source, prefix_copied_at, prefix_sets)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(game_id) DO UPDATE SET
       runner = excluded.runner, executable = excluded.executable, args = excluded.args,
       working_dir = excluded.working_dir, env = excluded.env, prefix = excluded.prefix,
       prefix_source = excluded.prefix_source, prefix_copied_at = excluded.prefix_copied_at,
       prefix_sets = excluded.prefix_sets`
  ).run(
    gameId,
    cfg.runner,
    cfg.executable,
    cfg.args,
    cfg.workingDir,
    cfg.env,
    cfg.prefix,
    cfg.prefixSource || "",
    cfg.prefixCopiedAt || "",
    setsJson
  );
}

function parseUrl(value, field) {
  const s = text(value, field, URL_MAX, { required: true });
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    fail(`${field} is not a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    fail(`${field} must start with http:// or https://`);
  }
  return s;
}

function parseList(value, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`${field} must be a list`);
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== "string") fail(`${field} entries must be text`);
    const term = item.trim().replace(/\s+/g, " ");
    if (!term) continue;
    if (term.length > TERM_MAX) fail(`${field} entries are too long (max ${TERM_MAX} characters)`);
    const key = term.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(term);
    }
  }
  if (out.length > LIST_MAX) fail(`Too many ${field.toLowerCase()} (max ${LIST_MAX})`);
  return out;
}

/** Categories keep their original padding (the owner's Playnite names use it to separate parts). */
function parseCategories(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail("Categories must be a list");
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== "string") fail("Categories entries must be text");
    const term = item.trim();
    if (!term) continue;
    if (term.length > LOOKUP_NAME_MAX) fail(`Categories entries are too long (max ${LOOKUP_NAME_MAX} characters)`);
    const key = term.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(term);
    }
  }
  if (out.length > LIST_MAX) fail(`Too many categories (max ${LIST_MAX})`);
  return out;
}

function parseLinks(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail("Links must be a list");
  if (value.length > LINKS_MAX) fail(`Too many links (max ${LINKS_MAX})`);
  return value.map((item, index) => {
    const raw = item && typeof item === "object" ? item : { url: item };
    const url = parseUrl(raw.url, `Link ${index + 1} URL`);
    const kindRaw = typeof raw.kind === "string" ? raw.kind.trim().toLowerCase() : "";
    const kind = LINK_KINDS.includes(kindRaw) ? kindRaw : "other";
    const label = text(raw.label, `Link ${index + 1} label`, TERM_MAX);
    return { kind, url, label };
  });
}

function flag(value) {
  return value === true || value === 1 || value === "1" ? 1 : 0;
}

/** Find-or-create a lookup row by name (case-insensitive); blank → null. */
function lookupId(db, table, value, field) {
  if (!LOOKUP_TABLES.has(table)) throw new Error(`Unknown lookup table: ${table}`);
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail(`${field} must be text`);
  const name = table === "categories" ? value.trim() : value.trim().replace(/\s+/g, " ");
  if (!name) return null;
  if (name.length > LOOKUP_NAME_MAX) fail(`${field} is too long (max ${LOOKUP_NAME_MAX} characters)`);
  const found = db.prepare(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`).get(name);
  if (found) return found.id;
  const info =
    table === "categories"
      ? db
          .prepare("INSERT INTO categories (guid, name) VALUES (?, ?)")
          .run(crypto.randomUUID(), name)
      : db.prepare(`INSERT INTO ${table} (name) VALUES (?)`).run(name);
  return Number(info.lastInsertRowid);
}

/**
 * Status names that are no longer kept: Beaten/Played fold into Completed; the removed lone
 * statuses (Not Played, Playing) fold to "" — the deliberate "no status" sentinel — so neither
 * old backups nor stale callers can bring those rows back.
 */
const STATUS_ALIASES = new Map([
  ["beaten", "Completed"],
  ["played", "Completed"],
  ["not played", ""],
  ["playing", ""],
]);

/** Same whitespace folding lookupId applies, so "Not  Played" hits the alias too. */
const statusKey = value => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Fold a legacy/removed completion status name ("" = no status); other names pass through. */
function foldCompletionStatusName(value) {
  if (typeof value !== "string") return value;
  const folded = STATUS_ALIASES.get(statusKey(value));
  return folded !== undefined ? folded : value;
}

/** Find-or-create a completion status by name (aliases folded; "" → null). */
function statusId(db, value) {
  return lookupId(db, "completion_statuses", foldCompletionStatusName(value), "Status");
}

function currentQuarter(now = new Date()) {
  return { year: now.getFullYear(), quarter: Math.floor(now.getMonth() / 3) + 1 };
}

const STATE_CATEGORY_RE = /^\s*(Completed|Abandoned)\s*:/i;
const STORE_CATEGORY_RE = /^\s*Store\s*:/i;

function completedCategoryName(year, quarter) {
  return `Completed: 🏆(${year} | Q${quarter})🏆`;
}

/**
 * Completion state after a patch: Completed carries a year + quarter (defaults to this quarter),
 * every other status clears them. Returns null when the patch touches neither status nor period.
 */
function nextCompletionState(patch, current = {}) {
  const touched =
    patch.status !== undefined || patch.completedYear !== undefined || patch.completedQuarter !== undefined;
  if (!touched) return null;
  const rawStatus =
    patch.status !== undefined ? String(patch.status || "").trim() : String(current.status_name || "");
  // Fold legacy/removed names here too so the period + category rules see the canonical name.
  const statusName = foldCompletionStatusName(rawStatus);
  const isCompleted = statusName.toLowerCase() === "completed";
  let year = patch.completedYear !== undefined ? patch.completedYear : current.completed_year;
  let quarter = patch.completedQuarter !== undefined ? patch.completedQuarter : current.completed_quarter;
  if (!isCompleted) return { statusName, year: null, quarter: null };
  // Both halves explicit (even explicit nulls from imports that never knew the quarter) = keep the
  // period as given; any missing half (single-field patch or plain "set Completed") fills from the
  // stored value or the current quarter so a Completed game never ends up half-dated.
  const periodGiven = patch.completedYear !== undefined && patch.completedQuarter !== undefined;
  if (periodGiven) return { statusName, year: year || null, quarter: quarter || null };
  if (!year || !quarter) {
    const now = currentQuarter();
    year = year || now.year;
    quarter = quarter || now.quarter;
  }
  return { statusName, year: Number(year), quarter: Number(quarter) };
}

function completionStateRow(db, gameId) {
  return (
    db
      .prepare(
        `SELECT cs.name AS status_name, g.completed_year, g.completed_quarter
         FROM games g LEFT JOIN completion_statuses cs ON cs.id = g.completion_status_id WHERE g.id = ?`
      )
      .get(gameId) || {}
  );
}

/** Keep the 'Completed: 🏆(YYYY | Qn)🏆' category in step with the completion state. */
function syncStateCategories(db, gameId, state) {
  const desired =
    state.statusName.toLowerCase() === "completed" && state.year && state.quarter
      ? completedCategoryName(state.year, state.quarter)
      : "";
  const rows = db
    .prepare(
      `SELECT c.id AS id, c.name AS name FROM categories c
       JOIN game_categories gc ON gc.category_id = c.id WHERE gc.game_id = ?`
    )
    .all(gameId);
  for (const row of rows) {
    if (!STATE_CATEGORY_RE.test(String(row.name || ""))) continue;
    if (desired && String(row.name || "").toLowerCase() === desired.toLowerCase()) continue;
    db.prepare("DELETE FROM game_categories WHERE game_id = ? AND category_id = ?").run(gameId, row.id);
  }
  if (desired) {
    const cid = lookupId(db, "categories", desired, "Categories");
    db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)").run(gameId, cid);
  }
}

/** Replace all Store: categories with one canonical store category ("" clears store; other categories untouched). */
function syncStoreCategories(db, gameId, storeCategoryName) {
  const desired = String(storeCategoryName || "").trim();
  const rows = db
    .prepare(
      `SELECT c.id AS id, c.name AS name FROM categories c
       JOIN game_categories gc ON gc.category_id = c.id WHERE gc.game_id = ?`
    )
    .all(gameId);
  let cid = null;
  if (desired) {
    const exactLinked = rows.find(row => String(row.name || "") === desired);
    const exactRow = exactLinked || db.prepare("SELECT id FROM categories WHERE name = ? COLLATE BINARY").get(desired);
    cid = exactRow ? Number(exactRow.id) : lookupId(db, "categories", desired, "Categories");
  }
  let changed = false;
  for (const row of rows) {
    if (!STORE_CATEGORY_RE.test(String(row.name || ""))) continue;
    if (cid !== null && Number(row.id) === Number(cid)) continue;
    db.prepare("DELETE FROM game_categories WHERE game_id = ? AND category_id = ?").run(gameId, row.id);
    changed = true;
  }
  if (cid !== null) {
    const info = db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)").run(gameId, cid);
    if (Number(info.changes) > 0) changed = true;
  }
  return changed;
}

/** Normalize the writable game fields. `partial` keeps only the keys provided. */
function parseTagVotes(value) {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("Tag votes must be an object");
  const out = {};
  for (const [rawName, rawCount] of Object.entries(value).slice(0, 200)) {
    const name = String(rawName || "").trim().slice(0, 80);
    const count = Number(rawCount);
    if (!name || !Number.isFinite(count) || count <= 0) continue;
    out[name] = Math.round(count);
  }
  return Object.keys(out).length ? out : null;
}

function tagVotesKey(id) {
  return `tagvotes:${id}`;
}

function bucketManualKey(id) {
  return `bucketmanual:${id}`;
}

function writeBucketManual(db, id, value) {
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    bucketManualKey(id),
    value ? "1" : "0"
  );
}

/** Keep tags from duplicating a genre label (Genres win; both UI lists enforce this too). */
function dropGenreDuplicateTags(db, gameId) {
  db.prepare(
    `DELETE FROM game_tags WHERE game_id = ?
       AND tag_id IN (
         SELECT gt.tag_id FROM game_tags gt
         JOIN tags t ON t.id = gt.tag_id
         JOIN game_genres gg ON gg.game_id = gt.game_id
         JOIN genres gr ON gr.id = gg.genre_id
         WHERE gt.game_id = ? AND t.name = gr.name COLLATE NOCASE
       )`
  ).run(gameId, gameId);
}

function readInput(input, partial) {
  const out = {};
  const has = key => Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined;

  if (!partial || has("name")) {
    out.name = text(input.name, "Name", NAME_MAX, { required: true });
    out.sortName = has("sortName") ? text(input.sortName, "Sort name", NAME_MAX) : out.name.toLowerCase();
  } else if (has("sortName")) {
    out.sortName = text(input.sortName, "Sort name", NAME_MAX);
  }

  if (has("platform")) out.platform = text(input.platform, "Platform", LOOKUP_NAME_MAX);
  if (has("status")) out.status = text(input.status, "Status", LOOKUP_NAME_MAX);
  if (has("completedYear")) {
    const raw = input.completedYear;
    if (raw === null || raw === "") out.completedYear = null;
    else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1970 || n > 2100) fail("Completed year is invalid");
      out.completedYear = n;
    }
  }
  if (has("completedQuarter")) {
    const raw = input.completedQuarter;
    if (raw === null || raw === "") out.completedQuarter = null;
    else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 4) fail("Completed quarter is invalid");
      out.completedQuarter = n;
    }
  }
  if (has("series")) out.series = text(input.series, "Series", LOOKUP_NAME_MAX);
  if (has("developer")) out.developer = text(input.developer, "Developer", LOOKUP_NAME_MAX);
  if (has("publisher")) out.publisher = text(input.publisher, "Publisher", LOOKUP_NAME_MAX);

  if (has("rating")) out.rating = parseRating(input.rating);
  if (has("favorite")) out.favorite = flag(input.favorite);
  if (has("hidden")) out.hidden = flag(input.hidden);
  if (has("notes")) out.notes = text(input.notes, "Notes", NOTES_MAX);
  if (has("description")) out.description = text(input.description, "Description", DESCRIPTION_MAX);
  if (has("tagVotes")) out.tagVotes = parseTagVotes(input.tagVotes);
  if (has("bucketManual")) out.bucketManual = flag(input.bucketManual) ? 1 : 0;
  if (has("version")) out.version = text(input.version, "Version", VERSION_MAX);
  if (has("dlc")) out.dlc = text(input.dlc, "DLC", DLC_MAX);
  if (has("source")) out.source = text(input.source, "Source", 200);
  if (has("releaseDate")) out.releaseDate = parseDate(input.releaseDate);
  if (has("lastPlayedAt")) out.lastPlayedAt = parseIsoDate(input.lastPlayedAt, "Last played");
  if (has("createdAt")) out.createdAt = parseIsoDate(input.createdAt, "Created at");
  if (has("updatedAt")) out.updatedAt = parseIsoDate(input.updatedAt, "Updated at");
  if (has("launchConfig")) out.launchConfig = parseLaunchConfig(input.launchConfig);
  if (has("installDir")) out.installDir = text(input.installDir, "Install folder", INSTALL_DIR_MAX);
  if (has("installSizeBytes")) {
    if (input.installSizeBytes === null || input.installSizeBytes === "") {
      out.installSizeBytes = null;
    } else {
      const bytes = Number(input.installSizeBytes);
      if (!Number.isFinite(bytes) || bytes < 0) fail("Install size must be a positive number of bytes");
      out.installSizeBytes = Math.round(bytes);
    }
  }
  if (has("trackingMode")) {
    const mode = typeof input.trackingMode === "string" ? input.trackingMode.trim().toLowerCase() : "";
    if (!TRACKING_MODES.includes(mode)) fail("Tracking mode must be folder, process or none");
    out.trackingMode = mode;
  }
  if (has("scripts")) {
    const src = input.scripts && typeof input.scripts === "object" && !Array.isArray(input.scripts) ? input.scripts : {};
    out.scripts = {};
    if (Object.prototype.hasOwnProperty.call(src, "preLaunch"))
      out.scripts.preLaunch = text(src.preLaunch ?? "", "Before start script", SCRIPT_MAX);
    if (Object.prototype.hasOwnProperty.call(src, "postLaunch"))
      out.scripts.postLaunch = text(src.postLaunch ?? "", "After start script", SCRIPT_MAX);
    if (Object.prototype.hasOwnProperty.call(src, "postExit"))
      out.scripts.postExit = text(src.postExit ?? "", "After exit script", SCRIPT_MAX);
  }

  if (has("genres")) out.genres = parseList(input.genres, "Genres");
  if (has("tags")) out.tags = parseList(input.tags, "Tags");
  if (has("features")) out.features = parseList(input.features, "Features");
  if (has("categories")) out.categories = parseCategories(input.categories);
  if (has("links")) out.links = parseLinks(input.links);

  if (has("playCount")) {
    const n = Number(input.playCount);
    if (!Number.isInteger(n) || n < 0) fail("Play count must be a whole number");
    out.playCount = n;
  }
  if (has("playtimeSeconds")) {
    const n = Number(input.playtimeSeconds);
    if (!Number.isInteger(n) || n < 0) fail("Playtime must be a whole number of seconds");
    out.playtimeSeconds = n;
  }
  return out;
}

function replaceJoin(db, gameId, linkTable, column, lookupTable, field, names) {
  db.prepare(`DELETE FROM ${linkTable} WHERE game_id = ?`).run(gameId);
  const insert = db.prepare(`INSERT OR IGNORE INTO ${linkTable} (game_id, ${column}) VALUES (?, ?)`);
  for (const name of names) {
    const id = lookupId(db, lookupTable, name, field);
    if (id !== null) insert.run(gameId, id);
  }
}

function writeRelations(db, gameId, out) {
  if (out.genres) replaceJoin(db, gameId, "game_genres", "genre_id", "genres", "Genres", out.genres);
  if (out.tags) replaceJoin(db, gameId, "game_tags", "tag_id", "tags", "Tags", out.tags);
  if (out.features)
    replaceJoin(db, gameId, "game_features", "feature_id", "features", "Features", out.features);
  if (out.categories)
    replaceJoin(db, gameId, "game_categories", "category_id", "categories", "Categories", out.categories);
  if (out.links) {
    db.prepare("DELETE FROM game_links WHERE game_id = ?").run(gameId);
    const insert = db.prepare("INSERT INTO game_links (game_id, kind, url, label) VALUES (?, ?, ?, ?)");
    for (const link of out.links) insert.run(gameId, link.kind, link.url, link.label);
  }
}

function summaryFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    sortName: row.sort_name,
    platform: row.platform_id ? { id: Number(row.platform_id), name: row.platform_name } : null,
    status: row.completion_status_id
      ? { id: Number(row.completion_status_id), name: row.status_name }
      : null,
    rating: row.rating === null ? null : Number(row.rating),
    favorite: !!row.favorite,
    hidden: !!row.hidden,
    source: row.source || "",
    releaseDate: row.release_date,
    playtimeSeconds: Number(row.playtime_seconds),
    playCount: Number(row.play_count),
    lastPlayedAt: row.last_played_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    cover: !!row.cover_file,
    background: !!row.background_file,
    logo: !!row.logo_file,
    // same rule as explorer(): no external entries means a local/manual install; any installed entry wins
    installed: row.import_installed === null || row.import_installed === undefined || Number(row.import_installed) === 1,
    // owned-but-never-installed rows (installed = 0 with no install path) are not "missing" —
    // only an entry that had a path and vanished is
    missing: row.import_installed === 0 && Number(row.missing_installs || 0) > 0,
  };
}

function listGames(db, filters = {}) {
  const where = [];
  const params = [];

  const q = typeof filters.q === "string" ? filters.q.trim() : "";
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
    where.push("(g.name LIKE ? ESCAPE '\\' OR g.sort_name LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }

  const idFilter = (column, value, label) => {
    if (value === undefined || value === null || value === "") return;
    const n = Number(value);
    if (!Number.isInteger(n)) fail(`${label} filter is invalid`);
    where.push(`${column} = ?`);
    params.push(n);
  };
  idFilter("g.completion_status_id", filters.statusId, "Status");
  idFilter("g.platform_id", filters.platformId, "Platform");

  if (filters.genreId !== undefined && filters.genreId !== null && filters.genreId !== "") {
    const n = Number(filters.genreId);
    if (!Number.isInteger(n)) fail("Genre filter is invalid");
    where.push("EXISTS (SELECT 1 FROM game_genres gg WHERE gg.game_id = g.id AND gg.genre_id = ?)");
    params.push(n);
  }
  if (filters.tagId !== undefined && filters.tagId !== null && filters.tagId !== "") {
    const n = Number(filters.tagId);
    if (!Number.isInteger(n)) fail("Tag filter is invalid");
    where.push("EXISTS (SELECT 1 FROM game_tags gt WHERE gt.game_id = g.id AND gt.tag_id = ?)");
    params.push(n);
  }
  if (filters.categoryId !== undefined && filters.categoryId !== null && filters.categoryId !== "") {
    const n = Number(filters.categoryId);
    if (!Number.isInteger(n)) fail("Category filter is invalid");
    where.push("EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id = g.id AND gc.category_id = ?)");
    params.push(n);
  }
  let preset = null;
  if (filters.presetId !== undefined && filters.presetId !== null && filters.presetId !== "") {
    const n = Number(filters.presetId);
    if (!Number.isInteger(n)) fail("Preset filter is invalid");
    preset = db.prepare("SELECT settings, sort_order, sort_dir FROM filter_presets WHERE id = ?").get(n) || null;
    if (preset) {
      let s = {};
      try {
        s = JSON.parse(preset.settings || "{}");
      } catch {
        s = {};
      }
      if (s.Favorite) where.push("g.favorite = 1");
      if (s.IsInstalled)
        where.push(
          "COALESCE((SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id), 1) = 1"
        );
      if (s.IsUnInstalled)
        where.push(
          "COALESCE((SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id), 1) = 0"
        );
      const guids = s.Category && Array.isArray(s.Category.Ids) ? s.Category.Ids.filter(g => typeof g === "string") : [];
      if (guids.length) {
        where.push(
          `EXISTS (SELECT 1 FROM game_categories gc JOIN categories c ON c.id = gc.category_id WHERE gc.game_id = g.id AND c.guid IN (${guids.map(() => "?").join(", ")}))`
        );
        params.push(...guids);
      }
    }
  }
  if (!filters.includeHidden) where.push("g.hidden = 0");

  const requestedSort = SORTS[filters.sort] ? filters.sort : preset && SORTS[preset.sort_order] ? preset.sort_order : "name";
  const sortKey = requestedSort;
  const expr = SORTS[sortKey];
  const dirValue = String(filters.dir || (preset ? preset.sort_dir : "") || "asc").toLowerCase();
  const dir = dirValue === "desc" ? "DESC" : "ASC";
  const order = NULLABLE_SORTS.has(sortKey)
    ? `(${expr} IS NULL) ASC, ${expr} ${dir}, lower(g.name) COLLATE NOCASE ASC, g.id`
    : `${expr} ${dir}, lower(g.name) COLLATE NOCASE ASC, g.id`;

  const rows = db
    .prepare(
      `SELECT g.*, p.name AS platform_name, cs.name AS status_name,
        (SELECT file FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover_file,
        (SELECT file FROM media m WHERE m.game_id = g.id AND m.kind = 'background') AS background_file,
        (SELECT file FROM media m WHERE m.game_id = g.id AND m.kind = 'logo') AS logo_file,
        (SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id) AS import_installed,
       (SELECT COUNT(*) FROM external_entries e WHERE e.game_id = g.id AND e.installed = 0 AND e.install_path != '') AS missing_installs
       FROM games g
       LEFT JOIN platforms p ON p.id = g.platform_id
       LEFT JOIN completion_statuses cs ON cs.id = g.completion_status_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ${order}`
    )
    .all(...params);
  return rows.map(summaryFromRow);
}

const STEAM_LINK_RE = /(?:steamcommunity\.com|store\.steampowered\.com)\/apps?\/(\d+)/i;

/**
 * Where a game's Steam appid comes from: a link row, a Steam library import, or the
 * achievements link (manual appid override / stored meta). Empty when nothing resolves one.
 */
function steamIdentity(db, gameId, links, imported) {
  for (const link of links || []) {
    const match = STEAM_LINK_RE.exec(String(link.url || ""));
    if (match) return { appid: match[1], source: "link" };
  }
  if (imported && imported.source === "steam" && /^\d+$/.test(String(imported.externalId || ""))) {
    return { appid: String(imported.externalId), source: "import" };
  }
  const override = db.prepare("SELECT value FROM kv WHERE key = ?").get(`achievement_appid:${gameId}`);
  if (override && /^\d+$/.test(String(override.value || ""))) {
    return { appid: String(override.value), source: "achievements" };
  }
  const meta = db.prepare("SELECT provider, source_id FROM achievement_game_meta WHERE game_id = ?").get(gameId);
  if (meta && meta.provider === "steam" && /^\d+$/.test(String(meta.source_id || ""))) {
    return { appid: String(meta.source_id), source: "achievements" };
  }
  return { appid: "", source: "" };
}

function getMedia(db, gameId) {
  const media = { cover: null, background: null, icon: null, logo: null };
  for (const row of db.prepare("SELECT kind, file FROM media WHERE game_id = ?").all(gameId)) {
    if (row.kind in media) media[row.kind] = row.file;
  }
  return media;
}

function getGame(db, id) {
  if (typeof id !== "string" || !id) return null;
  const row = db
    .prepare(
      `SELECT g.*, p.name AS platform_name, s.name AS series_name, cs.name AS status_name,
              d.name AS developer_name, pub.name AS publisher_name
       FROM games g
       LEFT JOIN platforms p ON p.id = g.platform_id
       LEFT JOIN series s ON s.id = g.series_id
       LEFT JOIN completion_statuses cs ON cs.id = g.completion_status_id
       LEFT JOIN companies d ON d.id = g.developer_id
       LEFT JOIN companies pub ON pub.id = g.publisher_id
       WHERE g.id = ?`
    )
    .get(id);
  if (!row) return null;

  const ref = (idValue, nameValue) => (idValue ? { id: Number(idValue), name: nameValue } : null);
  const terms = (linkTable, lookupTable, column) =>
    db
      .prepare(
        `SELECT l.id AS id, l.name AS name FROM ${lookupTable} l
         JOIN ${linkTable} j ON j.${column} = l.id
         WHERE j.game_id = ? ORDER BY l.name COLLATE NOCASE`
      )
      .all(id)
      .map(r => ({ id: Number(r.id), name: r.name }));

  const launch = db
    .prepare(
      "SELECT runner, executable, args, working_dir, env, prefix, prefix_source, prefix_copied_at, prefix_sets FROM launch_configs WHERE game_id = ?"
    )
    .get(id);
  let launchConfig = null;
  if (launch) {
    let env = {};
    try {
      env = JSON.parse(launch.env || "{}");
    } catch {
      env = {};
    }
    launchConfig = {
      runner: launch.runner,
      executable: launch.executable,
      args: launch.args,
      workingDir: launch.working_dir,
      env,
      prefix: launch.prefix,
      prefixSource: launch.prefix_source || "",
      prefixCopiedAt: launch.prefix_copied_at || "",
      prefixSets: parsePrefixSets(launch.prefix_sets),
    };
  }

  const links = db
    .prepare("SELECT id, kind, url, label FROM game_links WHERE game_id = ? ORDER BY id")
    .all(id)
    .map(r => ({ id: Number(r.id), kind: r.kind, url: r.url, label: r.label }));
  const importedEntry = db
    .prepare(
      "SELECT source, external_id, install_path, installed, size_bytes, last_played, last_seen_at FROM external_entries WHERE game_id = ? ORDER BY installed DESC, id LIMIT 1"
    )
    .get(id);
  const imported = importedEntry
    ? {
        source: importedEntry.source,
        externalId: importedEntry.external_id,
        installPath: importedEntry.install_path,
        installed: !!importedEntry.installed,
        sizeBytes: importedEntry.size_bytes === null ? null : Number(importedEntry.size_bytes),
        lastPlayed: importedEntry.last_played,
        lastSeenAt: importedEntry.last_seen_at,
      }
    : null;

  const bucketManualRow = db.prepare("SELECT value FROM kv WHERE key = ?").get(bucketManualKey(id));
  const sessionSummary = db
    .prepare("SELECT COUNT(*) AS n, COALESCE(MAX(seconds), 0) AS longest FROM play_sessions WHERE game_id = ?")
    .get(id);
  const bucketManual = bucketManualRow ? bucketManualRow.value === "1" : null;
  let tagVotes = null;
  const tagVotesRow = db.prepare("SELECT value FROM kv WHERE key = ?").get(tagVotesKey(id));
  if (tagVotesRow) {
    try {
      const parsedVotes = JSON.parse(tagVotesRow.value);
      if (parsedVotes && typeof parsedVotes === "object" && !Array.isArray(parsedVotes)) tagVotes = parsedVotes;
    } catch {
      tagVotes = null;
    }
  }

  return {
    id: row.id,
    name: row.name,
    tagVotes,
    bucketManual,
    sortName: row.sort_name,
    rating: row.rating === null ? null : Number(row.rating),
    favorite: !!row.favorite,
    hidden: !!row.hidden,
    notes: row.notes,
    description: row.description || "",
    version: row.version || "",
    dlc: row.dlc || "",
    installDir: row.install_dir || "",
    installSizeBytes: row.install_size_bytes === null || row.install_size_bytes === undefined ? null : Number(row.install_size_bytes),
    trackingMode: row.tracking_mode || "folder",
    scripts: {
      preLaunch: row.script_pre_launch || "",
      postLaunch: row.script_post_launch || "",
      postExit: row.script_post_exit || "",
    },
    source: row.source,
    releaseDate: row.release_date,
    playCount: Number(row.play_count),
    playtimeSeconds: Number(row.playtime_seconds),
    lastPlayedAt: row.last_played_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    platform: ref(row.platform_id, row.platform_name),
    series: ref(row.series_id, row.series_name),
    status: ref(row.completion_status_id, row.status_name),
    completedYear: row.completed_year === null || row.completed_year === undefined ? null : Number(row.completed_year),
    completedQuarter: row.completed_quarter === null || row.completed_quarter === undefined ? null : Number(row.completed_quarter),
    developer: ref(row.developer_id, row.developer_name),
    publisher: ref(row.publisher_id, row.publisher_name),
    genres: terms("game_genres", "genres", "genre_id"),
    tags: terms("game_tags", "tags", "tag_id"),
    features: terms("game_features", "features", "feature_id"),
    categories: terms("game_categories", "categories", "category_id"),
    links,
    media: getMedia(db, id),
    manual: readManualEdits(db, id),
    launchConfig,
    imported,
    steam: steamIdentity(db, id, links, imported),
    sessionCount: Number(sessionSummary.n) || 0,
    sessionLongestSeconds: Number(sessionSummary.longest) || 0,
    sessions: db
      .prepare(
        "SELECT id, started_at, ended_at, seconds FROM play_sessions WHERE game_id = ? ORDER BY started_at DESC LIMIT 10"
      )
      .all(id)
      .map(r => ({
        id: Number(r.id),
        startedAt: r.started_at,
        endedAt: r.ended_at,
        seconds: Number(r.seconds),
      })),
    // LOCAL calendar days — the same day buckets the session list shows, so an evening session
    // never lands on tomorrow's bar in UTC. `sessions` feeds the chart's hover tooltip.
    activity: gameActivityDays(db, id),
  };
}

/** Recorded play per LOCAL calendar day for one game (the day buckets behind every activity chart). */
function gameActivityDays(db, gameId) {
  return db
    .prepare(
      "SELECT date(started_at, 'localtime') AS date, SUM(seconds) AS seconds, COUNT(*) AS sessions FROM play_sessions WHERE game_id = ? GROUP BY date(started_at, 'localtime') ORDER BY date"
    )
    .all(gameId)
    .map(r => ({ date: r.date, seconds: Number(r.seconds) || 0, sessions: Number(r.sessions) || 0 }));
}

function createGame(db, input = {}) {
  if (!input || typeof input !== "object") fail("Game details must be an object");
  const out = readInput(input, false);
  const state = nextCompletionState(out, {});
  const id = input.id !== undefined && input.id !== null ? parseId(input.id) : crypto.randomUUID();
  const now = nowIso();
  if (db.prepare("SELECT id FROM games WHERE id = ?").get(id)) {
    const error = new Error("Game already exists");
    error.code = "MSP_CONFLICT";
    throw error;
  }

  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO games (
        id, name, sort_name, platform_id, series_id, completion_status_id, completed_year,
        completed_quarter, developer_id, publisher_id, rating, favorite, hidden, notes, source,
        release_date, play_count, playtime_seconds, last_played_at, created_at, updated_at,
        description, version, dlc, install_dir, install_size_bytes, tracking_mode,
        script_pre_launch, script_post_launch, script_post_exit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      out.name,
      out.sortName,
      lookupId(db, "platforms", out.platform ?? "", "Platform"),
      lookupId(db, "series", out.series ?? "", "Series"),
      statusId(db, out.status ?? ""),
      state ? state.year : null,
      state ? state.quarter : null,
      lookupId(db, "companies", out.developer ?? "", "Developer"),
      lookupId(db, "companies", out.publisher ?? "", "Publisher"),
      out.rating ?? null,
      out.favorite ?? 0,
      out.hidden ?? 0,
      out.notes ?? "",
      out.source ?? "",
      out.releaseDate ?? null,
      out.playCount ?? 0,
      out.playtimeSeconds ?? 0,
      out.lastPlayedAt ?? null,
      out.createdAt ?? now,
      out.updatedAt ?? now,
      out.description ?? "",
      out.version ?? "",
      out.dlc ?? "",
      out.installDir ?? "",
      out.installSizeBytes ?? null,
      out.trackingMode ?? "folder",
      out.scripts?.preLaunch ?? "",
      out.scripts?.postLaunch ?? "",
      out.scripts?.postExit ?? ""
    );
    writeRelations(db, id, {
      genres: out.genres ?? [],
      tags: out.tags ?? [],
      features: out.features ?? [],
      categories: out.categories ?? [],
      links: out.links ?? [],
    });
    if (out.launchConfig) writeLaunchConfig(db, id, out.launchConfig);
    if (out.tagVotes) {
      db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
        tagVotesKey(id),
        JSON.stringify(out.tagVotes)
      );
    }
    if (out.bucketManual !== undefined) writeBucketManual(db, id, out.bucketManual);
    dropGenreDuplicateTags(db, id);
    if (state) syncStateCategories(db, id, state);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getGame(db, id);
}

/** Fields a manual edit protects from automatic writers (enrichment, launcher imports). */
const MANUAL_EDIT_KEYS = [
  "name",
  "sortName",
  "platform",
  "status",
  "series",
  "developer",
  "publisher",
  "rating",
  "favorite",
  "hidden",
  "notes",
  "description",
  "version",
  "dlc",
  "source",
  "releaseDate",
  "genres",
  "tags",
  "features",
  "categories",
  "links",
  "installDir",
  "trackingMode",
  "scripts",
  "launchConfig",
];

function manualEditKey(gameId) {
  return `manual:${gameId}`;
}

function emptyManualEdits() {
  return { fields: {}, art: {} };
}

/** Per-game manual edit markers: fields/art the user changed by hand; automation must not overwrite them. */
function readManualEdits(db, gameId) {
  try {
    const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(manualEditKey(gameId));
    if (!row) return emptyManualEdits();
    const parsed = JSON.parse(row.value || "{}");
    const fields = {};
    const art = {};
    if (parsed && typeof parsed === "object") {
      if (parsed.fields && typeof parsed.fields === "object") {
        for (const key of MANUAL_EDIT_KEYS) if (parsed.fields[key]) fields[key] = true;
      }
      if (parsed.art && typeof parsed.art === "object") {
        for (const kind of MEDIA_KINDS) {
          if (parsed.art[kind] === "set" || parsed.art[kind] === "cleared") art[kind] = parsed.art[kind];
        }
      }
    }
    return { fields, art };
  } catch {
    return emptyManualEdits();
  }
}

function writeManualEdits(db, gameId, edits) {
  const fields = {};
  const art = {};
  for (const key of MANUAL_EDIT_KEYS) if (edits.fields && edits.fields[key]) fields[key] = true;
  for (const kind of MEDIA_KINDS) {
    if (edits.art && (edits.art[kind] === "set" || edits.art[kind] === "cleared")) art[kind] = edits.art[kind];
  }
  if (!Object.keys(fields).length && !Object.keys(art).length) {
    db.prepare("DELETE FROM kv WHERE key = ?").run(manualEditKey(gameId));
    return;
  }
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    manualEditKey(gameId),
    JSON.stringify({ fields, art })
  );
}

function getManualEdits(db, gameId) {
  return readManualEdits(db, gameId);
}

function manualComparable(game, key) {
  if (!game) return "";
  if (key === "status") {
    // the completion period is part of the status edit: a quarter-only change is still manual
    const name = (game.status && game.status.name) || "";
    return `${name}|${game.completedYear || ""}|${game.completedQuarter || ""}`;
  }
  if (key === "platform" || key === "series" || key === "developer" || key === "publisher") {
    return (game[key] && game[key].name) || "";
  }
  if (key === "genres" || key === "tags" || key === "features" || key === "categories") {
    return (game[key] || []).map(item => item.name).join("\u0001");
  }
  if (key === "links") {
    return JSON.stringify((game.links || []).map(link => ({ kind: link.kind, url: link.url, label: link.label })));
  }
  if (key === "launchConfig" || key === "scripts") return JSON.stringify(game[key] || null);
  return String(game[key] ?? "");
}

function updateGame(db, id, patch = {}, options = {}) {
  if (typeof id !== "string" || !id) fail("Game id is required");
  if (!patch || typeof patch !== "object") fail("Game details must be an object");
  const existing = db.prepare("SELECT id FROM games WHERE id = ?").get(id);
  if (!existing) {
    const error = new Error("Game not found");
    error.code = "MSP_NOT_FOUND";
    throw error;
  }
  const automatic = Boolean(options && options.automatic === true);
  const manual = readManualEdits(db, id);
  const out = readInput(patch, true);
  if (automatic) {
    const allow = new Set(Array.isArray(options.overrideFields) ? options.overrideFields : []);
    for (const key of Object.keys(out)) {
      if (manual.fields[key] && !allow.has(key)) delete out[key];
    }
  }
  const before = automatic ? null : getGame(db, id);

  const sets = [];
  const params = [];
  const set = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (out.name !== undefined) set("name", out.name);
  if (out.sortName !== undefined) set("sort_name", out.sortName);
  if (out.platform !== undefined) set("platform_id", lookupId(db, "platforms", out.platform, "Platform"));
  if (out.series !== undefined) set("series_id", lookupId(db, "series", out.series, "Series"));
  if (out.status !== undefined) set("completion_status_id", statusId(db, out.status));
  const state = nextCompletionState(out, completionStateRow(db, id));
  if (state) {
    set("completed_year", state.year);
    set("completed_quarter", state.quarter);
  }
  if (out.developer !== undefined)
    set("developer_id", lookupId(db, "companies", out.developer, "Developer"));
  if (out.publisher !== undefined)
    set("publisher_id", lookupId(db, "companies", out.publisher, "Publisher"));
  if (out.rating !== undefined) set("rating", out.rating);
  if (out.favorite !== undefined) set("favorite", out.favorite);
  if (out.hidden !== undefined) set("hidden", out.hidden);
  if (out.notes !== undefined) set("notes", out.notes);
  if (out.description !== undefined) set("description", out.description);
  if (out.version !== undefined) set("version", out.version);
  if (out.dlc !== undefined) set("dlc", out.dlc);
  if (out.installDir !== undefined) set("install_dir", out.installDir);
  if (out.installSizeBytes !== undefined) set("install_size_bytes", out.installSizeBytes);
  if (out.trackingMode !== undefined) set("tracking_mode", out.trackingMode);
  if (out.scripts !== undefined) {
    if (out.scripts.preLaunch !== undefined) set("script_pre_launch", out.scripts.preLaunch);
    if (out.scripts.postLaunch !== undefined) set("script_post_launch", out.scripts.postLaunch);
    if (out.scripts.postExit !== undefined) set("script_post_exit", out.scripts.postExit);
  }
  if (out.source !== undefined) set("source", out.source);
  if (out.releaseDate !== undefined) set("release_date", out.releaseDate);
  if (out.lastPlayedAt !== undefined) set("last_played_at", out.lastPlayedAt);
  if (out.createdAt !== undefined) set("created_at", out.createdAt);
  if (out.playCount !== undefined) set("play_count", out.playCount);
  if (out.playtimeSeconds !== undefined) set("playtime_seconds", out.playtimeSeconds);

  db.exec("BEGIN");
  try {
    set("updated_at", out.updatedAt ?? nowIso());
    db.prepare(`UPDATE games SET ${sets.join(", ")} WHERE id = ?`).run(...params, id);
    writeRelations(db, id, out);
    if (state) syncStateCategories(db, id, state);
    if (out.launchConfig !== undefined) writeLaunchConfig(db, id, out.launchConfig);
    if (out.tagVotes !== undefined) {
      if (out.tagVotes) {
        db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
          tagVotesKey(id),
          JSON.stringify(out.tagVotes)
        );
      } else {
        db.prepare("DELETE FROM kv WHERE key = ?").run(tagVotesKey(id));
      }
    }
    if (out.bucketManual !== undefined) writeBucketManual(db, id, out.bucketManual);
    dropGenreDuplicateTags(db, id);
    // a regular edit to the total is not a manual override: let imports sync it again
    if (out.playtimeSeconds !== undefined) db.prepare("DELETE FROM kv WHERE key = ?").run(playtimeLockKey(id));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const after = getGame(db, id);
  if (!automatic) {
    // Record every field whose value actually changed in a manual save; untouched fields stay automatic.
    const edits = readManualEdits(db, id);
    let changed = false;
    for (const key of MANUAL_EDIT_KEYS) {
      if (manualComparable(before, key) !== manualComparable(after, key)) {
        edits.fields[key] = true;
        changed = true;
      }
    }
    // Replacing a field with fetched metadata releases its manual lock so auto-refresh can maintain it again.
    const unlock = Array.isArray(options && options.unlockFields)
      ? options.unlockFields.filter(key => MANUAL_EDIT_KEYS.includes(key))
      : [];
    for (const key of unlock) {
      if (edits.fields[key]) {
        delete edits.fields[key];
        changed = true;
      }
    }
    // Resetting artwork releases the manual artwork locks for the listed kinds.
    const unlockArt = Array.isArray(options && options.unlockArt)
      ? options.unlockArt.filter(kind => MEDIA_KINDS.includes(kind))
      : [];
    for (const kind of unlockArt) {
      if (edits.art[kind]) {
        delete edits.art[kind];
        changed = true;
      }
    }
    if (changed) writeManualEdits(db, id, edits);
    if (changed) return { ...after, manual: readManualEdits(db, id) };
  }
  return after;
}

function deleteGame(db, id) {
  if (typeof id !== "string" || !id) return false;
  const info = db.prepare("DELETE FROM games WHERE id = ?").run(id);
  if (info.changes > 0) {
    db.prepare("DELETE FROM kv WHERE key = ?").run(playtimeLockKey(id));
    db.prepare("DELETE FROM kv WHERE key = ?").run(manualEditKey(id));
    db.prepare("DELETE FROM kv WHERE key = ?").run(tagVotesKey(id));
    db.prepare("DELETE FROM kv WHERE key = ?").run(bucketManualKey(id));
    pruneLookups(db);
  }
  return info.changes > 0;
}

function setMedia(db, gameId, kind, file, options = {}) {
  if (!MEDIA_KINDS.includes(kind)) fail("Unknown artwork kind");
  if (!db.prepare("SELECT id FROM games WHERE id = ?").get(gameId)) fail("Game not found");
  const automatic = Boolean(options && options.automatic === true);
  if (automatic && readManualEdits(db, gameId).art[kind]) return getMedia(db, gameId);
  const name = text(file, "Artwork file", 200, { required: true });
  db.prepare(
    `INSERT INTO media (game_id, kind, file) VALUES (?, ?, ?)
     ON CONFLICT(game_id, kind) DO UPDATE SET file = excluded.file`
  ).run(gameId, kind, name);
  db.prepare("UPDATE games SET updated_at = ? WHERE id = ?").run(nowIso(), gameId);
  if (!automatic) {
    const edits = readManualEdits(db, gameId);
    edits.art[kind] = "set";
    writeManualEdits(db, gameId, edits);
  }
  return getMedia(db, gameId);
}

function clearMedia(db, gameId, kind, options = {}) {
  if (!MEDIA_KINDS.includes(kind)) fail("Unknown artwork kind");
  if (!db.prepare("SELECT id FROM games WHERE id = ?").get(gameId)) fail("Game not found");
  const automatic = Boolean(options && options.automatic === true);
  if (automatic && readManualEdits(db, gameId).art[kind]) return getMedia(db, gameId);
  db.prepare("DELETE FROM media WHERE game_id = ? AND kind = ?").run(gameId, kind);
  db.prepare("UPDATE games SET updated_at = ? WHERE id = ?").run(nowIso(), gameId);
  if (!automatic) {
    const edits = readManualEdits(db, gameId);
    edits.art[kind] = "cleared";
    writeManualEdits(db, gameId, edits);
  }
  return getMedia(db, gameId);
}

function lookups(db) {
  const simple = table =>
    db
      .prepare(`SELECT id, name FROM ${table} ORDER BY name COLLATE NOCASE`)
      .all()
      .map(r => ({ id: Number(r.id), name: r.name }));
  return {
    platforms: simple("platforms"),
    genres: simple("genres"),
    tags: simple("tags"),
    features: simple("features"),
    series: db
      .prepare(
        `SELECT s.id, s.name, COALESCE(c.n, 0) AS games
         FROM series s
         LEFT JOIN (SELECT series_id, COUNT(*) AS n FROM games WHERE series_id IS NOT NULL AND hidden = 0 GROUP BY series_id) c
           ON c.series_id = s.id
         ORDER BY s.name COLLATE NOCASE`
      )
      .all()
      .map(r => ({ id: Number(r.id), name: r.name, games: Number(r.games || 0) })),
    companies: simple("companies"),
    completionStatuses: db
      .prepare("SELECT id, name FROM completion_statuses ORDER BY sort_order, name COLLATE NOCASE")
      .all()
      .map(r => ({ id: Number(r.id), name: r.name })),
    categories: db
      .prepare("SELECT id, name, guid FROM categories ORDER BY name COLLATE NOCASE")
      .all()
      .map(r => ({ id: Number(r.id), name: r.name, guid: r.guid })),
    runners: RUNNERS,
    linkKinds: LINK_KINDS,
  };
}

/** Home page rows: hero slides, continue playing, recently added, favourites, completion collections. */
function homeRows(db) {
  const SELECT = `SELECT g.*, p.name AS platform_name, cs.name AS status_name,
      (SELECT file FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover_file,
      (SELECT file FROM media m WHERE m.game_id = g.id AND m.kind = 'background') AS background_file,
      (SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id) AS import_installed,
      (SELECT COUNT(*) FROM external_entries e WHERE e.game_id = g.id AND e.installed = 0 AND e.install_path != '') AS missing_installs
    FROM games g
    LEFT JOIN platforms p ON p.id = g.platform_id
    LEFT JOIN completion_statuses cs ON cs.id = g.completion_status_id`;
  const query = (where, order, limit) =>
    db.prepare(`${SELECT} WHERE g.hidden = 0${where ? ` AND ${where}` : ""} ORDER BY ${order} LIMIT ?`).all(limit).map(summaryFromRow);

  let hero = query(
    "(SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'background') IS NOT NULL",
    "(g.favorite = 0) ASC, (g.last_played_at IS NULL) ASC, g.last_played_at DESC, g.playtime_seconds DESC, g.rating DESC",
    5
  );
  if (hero.length === 0) {
    hero = query("", "(g.rating IS NULL) ASC, g.rating DESC, g.playtime_seconds DESC, lower(g.name) COLLATE NOCASE ASC", 5);
  }
  const continuePlaying = query("g.play_count > 0", "(g.last_played_at IS NULL) ASC, g.last_played_at DESC, g.playtime_seconds DESC", 12);
  const recent = query("", "g.created_at DESC, lower(g.name) COLLATE NOCASE ASC", 12);
  const favourites = query("g.favorite = 1", "g.playtime_seconds DESC, lower(g.name) COLLATE NOCASE ASC", 12);
  const statuses = db
    .prepare(
      "SELECT cs.id, cs.name, COUNT(*) AS n FROM games g JOIN completion_statuses cs ON cs.id = g.completion_status_id WHERE g.hidden = 0 GROUP BY cs.id ORDER BY cs.name COLLATE NOCASE"
    )
    .all();
  const collections = statuses.map(status => ({
    id: Number(status.id),
    name: status.name,
    count: Number(status.n),
    games: query(`g.completion_status_id = ${Number(status.id)}`, "g.playtime_seconds DESC, (g.rating IS NULL) ASC, g.rating DESC", 8),
  }));
  const counts = {
    games: Number(db.prepare("SELECT COUNT(*) AS n FROM games WHERE hidden = 0").get().n) || 0,
    favourites: favourites.length,
  };
  return { hero, continuePlaying, recent, favourites, collections, counts };
}

/** Installation Status Updater: re-check launch executables + imported install paths on disk. */
async function verifyInstallations(db) {
  const rows = db
    .prepare(
      "SELECT g.id, g.name, lc.runner, lc.executable FROM games g JOIN launch_configs lc ON lc.game_id = g.id WHERE lc.executable != '' AND lc.runner NOT IN ('steam', 'emulator')"
    )
    .all();
  const pathExists = async file => {
    try {
      await fs.promises.access(file);
      return true;
    } catch {
      return false;
    }
  };
  const missing = [];
  // Async existence checks in batches: a large library on slow/mounted disks must never block
  // the Electron main thread (Refresh keeps the window responsive while verifying).
  for (let i = 0; i < rows.length; i += 64) {
    const chunk = rows.slice(i, i + 64);
    const checked = await Promise.all(
      chunk.map(async row => {
        const executable = resolveHome(row.executable);
        if (row.runner === "command") {
          // Shell command lines (e.g. `echo …` or a bare xdg-open) are not filesystem paths; only
          // verify commands the user entered as an absolute or ~/ path.
          if (!/^(?:\/|~\/)/.test(executable)) return null;
        }
        return (await pathExists(executable)) ? null : { id: row.id, name: row.name, executable, runner: row.runner };
      })
    );
    for (const item of checked) if (item) missing.push(item);
  }
  const entries = db.prepare("SELECT id, install_path, installed FROM external_entries WHERE install_path IS NOT NULL AND install_path != ''").all();
  const update = db.prepare("UPDATE external_entries SET installed = ? WHERE id = ?");
  let flagged = 0;
  for (let i = 0; i < entries.length; i += 64) {
    const chunk = entries.slice(i, i + 64);
    const states = await Promise.all(chunk.map(entry => pathExists(entry.install_path)));
    for (let j = 0; j < chunk.length; j += 1) {
      const exists = states[j] ? 1 : 0;
      if (exists !== Number(chunk[j].installed)) {
        update.run(exists, chunk[j].id);
        flagged += 1;
      }
    }
  }
  return { checked: rows.length, missing, entriesChecked: entries.length, entriesFlagged: flagged, at: new Date().toISOString() };
}

/** Year in Review: play sessions, top games, monthly histogram, unlocks and library additions for a year. */
function yearReview(db, yearParam, options = {}) {
  const year = Number(yearParam) || new Date().getFullYear();
  const yearText = String(year);
  const filters = normalizePlaytimeFilters(options && options.filters);
  const scope = filters.active
    ? playtimeScope(filters, playtimeFilterIds(playtimePlayedRows(db), filters, playtimeCategoriesByGame(db)) || [])
    : { sql: "", params: [] };
  // The scope fragment is written for the `g` games alias; other tables only need the column.
  const scoped = column => (scope.sql ? scope.sql.replace(/g\.id/g, column) : "");
  const sessions = db
    .prepare(
      `SELECT game_id, seconds, date(started_at, 'localtime') AS day FROM play_sessions
       WHERE substr(date(started_at, 'localtime'), 1, 4) = ?${scoped("game_id")}`
    )
    .all(yearText, ...scope.params);
  const names = new Map(db.prepare("SELECT id, name FROM games").all().map(row => [row.id, row.name]));
  const iconMeta = new Map(
    db
      .prepare(
        `SELECT g.id, g.updated_at AS updatedAt FROM games g
         WHERE EXISTS (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'icon')`
      )
      .all()
      .map(row => [row.id, row.updatedAt || ""])
  );
  let totalSeconds = 0;
  const perGame = new Map();
  const monthly = Array(12).fill(0);
  const days = new Set();
  for (const row of sessions) {
    const seconds = Number(row.seconds) || 0;
    totalSeconds += seconds;
    perGame.set(row.game_id, (perGame.get(row.game_id) || 0) + seconds);
    const day = String(row.day || "");
    const month = Number(day.slice(5, 7)) - 1;
    if (month >= 0 && month < 12) monthly[month] += seconds;
    if (day) days.add(day);
  }
  const top = [...perGame.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, seconds]) => ({
      id,
      name: names.get(id) || id,
      seconds,
      icon: iconMeta.has(id),
      updatedAt: iconMeta.get(id) || "",
    }));
  const achievementsUnlocked =
    Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM achievements WHERE substr(date(unlocked_at, 'localtime'), 1, 4) = ?${scoped("game_id")}`
        )
        .get(yearText, ...scope.params).n
    ) || 0;
  const gamesAdded =
    Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM games WHERE substr(date(created_at, 'localtime'), 1, 4) = ?${scoped("id")}`
        )
        .get(yearText, ...scope.params).n
    ) || 0;
  // Totals imported from Playnite/Game Scrobbler carry no session dates, so they never enter the
  // monthly histogram — report them separately instead of pretending the year was idle.
  // all-time totals minus all recorded sessions (not year-scoped: imported totals carry no dates)
  const allTotals = db.prepare(`SELECT COALESCE(SUM(g.playtime_seconds), 0) AS seconds FROM games g WHERE 1=1${scope.sql}`).get(...scope.params);
  const trackedTotals = db
    .prepare(`SELECT COALESCE(SUM(s.seconds), 0) AS seconds FROM play_sessions s JOIN games g ON g.id = s.game_id WHERE 1=1${scope.sql}`)
    .get(...scope.params);
  return {
    year,
    sessions: sessions.length,
    totalSeconds,
    gamesPlayed: perGame.size,
    daysPlayed: days.size,
    monthly,
    top,
    achievementsUnlocked,
    gamesAdded,
    importedSeconds: Math.max(0, Number(allTotals.seconds) - Number(trackedTotals.seconds)),
    hasData: sessions.length > 0 || achievementsUnlocked > 0 || gamesAdded > 0,
  };
}

/** Games related to `id`: same series first, then same developer, then same publisher (in-library, offline). */
function relatedGames(db, id, limit = 8) {
  const game = db.prepare("SELECT id, series_id, developer_id, publisher_id FROM games WHERE id = ?").get(id);
  if (!game) return [];
  const toRelated = (row, reason) => ({
    id: row.id,
    name: row.name,
    seriesName: row.series_name || null,
    updatedAt: row.updatedAt || "",
    hasCover: Boolean(row.cover_file),
    reason,
  });
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.series_id, s.name AS series_name, g.developer_id, g.publisher_id,
              g.updated_at AS updatedAt,
              (SELECT file FROM media WHERE game_id = g.id AND kind = 'cover') AS cover_file
       FROM games g LEFT JOIN series s ON s.id = g.series_id
       WHERE g.id != ?
         AND ((? IS NOT NULL AND g.series_id = ?) OR (? IS NOT NULL AND g.developer_id = ?) OR (? IS NOT NULL AND g.publisher_id = ?))
       ORDER BY (CASE WHEN ? IS NOT NULL AND g.series_id = ? THEN 0 WHEN ? IS NOT NULL AND g.developer_id = ? THEN 1 ELSE 2 END),
                g.name COLLATE NOCASE ASC
       LIMIT ?`
    )
    .all(id, game.series_id, game.series_id, game.developer_id, game.developer_id, game.publisher_id, game.publisher_id,
         game.series_id, game.series_id, game.developer_id, game.developer_id, limit);

  // Fill remaining slots with games sharing genres so titles without series/dev/pub still get Related games.
  const mapped = rows.map(row => {
    let reason = "publisher";
    if (row.series_id && row.series_id === game.series_id) reason = "series";
    else if (row.developer_id && row.developer_id === game.developer_id) reason = "developer";
    return toRelated(row, reason);
  });
  if (mapped.length < limit) {
    const have = new Set(mapped.map(item => item.id));
    const needed = limit - mapped.length;
    const params = [id, id];
    let excludeSql = "";
    if (have.size > 0) {
      excludeSql = ` AND g.id NOT IN (${Array.from(have).map(() => "?").join(",")})`;
      for (const gid of have) params.push(gid);
    }
    params.push(needed);
    const genreRows = db
      .prepare(
        `SELECT g.id, g.name, s.name AS series_name,
                g.updated_at AS updatedAt,
                (SELECT file FROM media WHERE game_id = g.id AND kind = 'cover') AS cover_file
         FROM games g
         JOIN game_genres gg ON gg.game_id = g.id
         JOIN game_genres mine ON mine.genre_id = gg.genre_id AND mine.game_id = ?
         LEFT JOIN series s ON s.id = g.series_id
         WHERE g.id != ?${excludeSql}
         GROUP BY g.id
         ORDER BY COUNT(DISTINCT gg.genre_id) DESC, g.name COLLATE NOCASE ASC
         LIMIT ?`
      )
      .all(...params);
    for (const row of genreRows) {
      if (mapped.length >= limit) break;
      mapped.push(toRelated(row, "genre"));
    }
  }
  return mapped;
}

/**
 * Split a Playnite category name (how the owner organises the library) into a
 * display label: "Playable:   👤Singleplayer   ⚔️Combat⚔️" →
 * { prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "⚔️", text: "Combat" }] }.
 */
function parseCategoryLabel(name) {
  const raw = String(name || "");
  const idx = raw.indexOf(":");
  const prefix = idx >= 0 ? raw.slice(0, idx).trim() : "";
  const rest0 = idx >= 0 ? raw.slice(idx + 1) : raw;
  let segments = rest0.split(/\s{2,}/);
  if (segments.length === 1) {
    // names saved through the editor have single spaces; split before each icon instead
    segments = rest0.split(/\s+(?=\p{Extended_Pictographic})/u);
  }
  const parts = segments
    .map(segment => segment.trim())
    .filter(Boolean)
    .map(segment => {
      const EMOJI = "\\p{Extended_Pictographic}(?:\\uFE0F)?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F)?)*\\u200D?";
      const lead = new RegExp(`^(${EMOJI})\\s*`, "u").exec(segment);
      const icon = lead ? lead[1] : "";
      let text = lead ? segment.slice(lead[0].length) : segment;
      text = text.replace(new RegExp(`(${EMOJI})\\s*$`, "u"), "").trim();
      return { icon, text: text || segment };
    });
  return { prefix, parts };
}

const EXPLORER_GROUP_ORDER = ["abandoned", "completed", "playable", "store"];

/** One pass over links/imports/overrides → gameId → Steam appid (same priority as steamIdentity). */
function explorerSteamMaps(db) {
  const links = new Map();
  for (const row of db.prepare("SELECT game_id, url FROM game_links ORDER BY id").all()) {
    const match = STEAM_LINK_RE.exec(String(row.url || ""));
    if (match && !links.has(row.game_id)) links.set(row.game_id, match[1]);
  }
  const imports = new Map();
  for (const row of db
    .prepare("SELECT game_id, external_id FROM external_entries WHERE source = 'steam' ORDER BY installed DESC, id")
    .all()) {
    if (!imports.has(row.game_id) && /^\d+$/.test(String(row.external_id || ""))) {
      imports.set(row.game_id, String(row.external_id));
    }
  }
  const overrides = new Map();
  for (const row of db.prepare("SELECT key, value FROM kv WHERE key LIKE 'achievement_appid:%'").all()) {
    const gameId = String(row.key || "").slice("achievement_appid:".length);
    if (/^\d+$/.test(String(row.value || ""))) overrides.set(gameId, String(row.value));
  }
  for (const row of db.prepare("SELECT game_id, source_id FROM achievement_game_meta WHERE provider = 'steam'").all()) {
    if (!overrides.has(row.game_id) && /^\d+$/.test(String(row.source_id || ""))) {
      overrides.set(row.game_id, String(row.source_id));
    }
  }
  return { links, imports, overrides };
}

function explorerStoredMaps(db) {
  const storedGenres = new Map();
  const tags = new Map();
  const tagVotes = new Map();
  for (const row of db
    .prepare("SELECT gg.game_id AS id, gr.name AS name FROM game_genres gg JOIN genres gr ON gr.id = gg.genre_id")
    .all()) {
    if (!storedGenres.has(row.id)) storedGenres.set(row.id, []);
    storedGenres.get(row.id).push(row.name);
  }
  for (const row of db
    .prepare("SELECT gt.game_id AS id, t.name AS name FROM game_tags gt JOIN tags t ON t.id = gt.tag_id")
    .all()) {
    if (!tags.has(row.id)) tags.set(row.id, []);
    tags.get(row.id).push(row.name);
  }
  for (const row of db.prepare("SELECT key, value FROM kv WHERE key LIKE 'tagvotes:%'").all()) {
    if (!row.value) continue;
    try {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) tagVotes.set(row.key.slice("tagvotes:".length), parsed);
    } catch {
      // ignore malformed vote cache entries
    }
  }
  return { storedGenres, tags, tagVotes };
}

const explorerGame = (row, steamMaps, storedMaps) => ({
  id: row.id,
  name: row.name,
  source: row.source || "",
  cover: Boolean(row.cover),
  background: Boolean(row.background),
  updatedAt: row.updatedAt || "",
  playtimeSeconds: Number(row.playtimeSeconds || 0),
  lastPlayedAt: row.lastPlayedAt || null,
  createdAt: row.createdAt || "",
  favorite: !!row.favorite,
  sizeBytes: row.sizeBytes === null || row.sizeBytes === undefined ? null : Number(row.sizeBytes),
  installed: !!row.installed,
  version: row.version || "",
  status: row.status_name || "",
  completedYear: row.completed_year === null || row.completed_year === undefined ? null : Number(row.completed_year),
  completedQuarter: row.completed_quarter === null || row.completed_quarter === undefined ? null : Number(row.completed_quarter),
  steamAppId: steamMaps
    ? steamMaps.links.get(row.id) || steamMaps.imports.get(row.id) || steamMaps.overrides.get(row.id) || ""
    : "",
  developerName: row.developer_name || "",
  publisherName: row.publisher_name || "",
  storedGenres: (storedMaps && storedMaps.storedGenres.get(row.id)) || [],
  tags: (storedMaps && storedMaps.tags.get(row.id)) || [],
  tagVotes: (storedMaps && storedMaps.tagVotes.get(row.id)) || null,
});

/**
 * Playnite-style library explorer: every category (tree row) + its games, sorted by group.
 * Categories that parse to the same semantic label (e.g. the owner's padded Playnite names and
 * the compact names built by the add-game wizard) merge into ONE row.
 */
function explorer(db) {
  const cats = db.prepare("SELECT id, guid, name FROM categories ORDER BY id").all();
  const steamMaps = explorerSteamMaps(db);
  const storedMaps = explorerStoredMaps(db);
  const rows = db
    .prepare(
      `SELECT gc.category_id AS cid, g.id AS id, g.name AS name, g.source AS source,
        g.updated_at AS updatedAt, g.playtime_seconds AS playtimeSeconds,
        g.last_played_at AS lastPlayedAt, g.created_at AS createdAt, g.favorite AS favorite,
        g.install_size_bytes AS sizeBytes, g.version AS version,
        g.completed_year AS completed_year, g.completed_quarter AS completed_quarter,
        cs.name AS status_name,
        COALESCE((SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id), 1) = 1 AS installed,
        (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover,
        (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'background') AS background,
        d.name AS developer_name, pub.name AS publisher_name
       FROM game_categories gc JOIN games g ON g.id = gc.game_id
       LEFT JOIN completion_statuses cs ON cs.id = g.completion_status_id
       LEFT JOIN companies d ON d.id = g.developer_id
       LEFT JOIN companies pub ON pub.id = g.publisher_id
       ORDER BY lower(g.name) COLLATE NOCASE`
    )
    .all();
  const byCat = new Map();
  for (const row of rows) {
    const key = Number(row.cid);
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key).push(explorerGame(row, steamMaps, storedMaps));
  }
  const rank = prefix => {
    const i = EXPLORER_GROUP_ORDER.indexOf(String(prefix || "").toLowerCase());
    return i === -1 ? EXPLORER_GROUP_ORDER.length : i;
  };
  const merged = new Map();
  for (const c of cats) {
    const label = parseCategoryLabel(c.name);
    const semanticKey = `${label.prefix.toLowerCase()}|${label.parts.map(part => part.text.toLowerCase()).join("|")}`;
    const games = byCat.get(Number(c.id)) || [];
    if (!games.length) continue; // orphaned category (no games left) — keep the tree clean
    const existing = merged.get(semanticKey);
    if (existing) {
      const seen = new Set(existing.games.map(game => game.id));
      for (const game of games) {
        if (seen.has(game.id)) continue;
        existing.games.push(game);
        seen.add(game.id);
      }
      continue;
    }
    merged.set(semanticKey, {
      id: Number(c.id),
      guid: c.guid,
      name: c.name,
      prefix: label.prefix,
      parts: label.parts,
      count: 0,
      games: [...games],
    });
  }
  const categories = [...merged.values()];
  for (const category of categories) {
    category.games.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    category.count = category.games.length;
  }
  categories.sort((a, b) => rank(a.prefix) - rank(b.prefix) || a.id - b.id);
  // games added by hand (or imported without Playnite categories) still need a home
  const loose = db
    .prepare(
      `SELECT g.id AS id, g.name AS name, g.source AS source,
        g.updated_at AS updatedAt, g.playtime_seconds AS playtimeSeconds,
        g.last_played_at AS lastPlayedAt, g.created_at AS createdAt, g.favorite AS favorite,
        g.install_size_bytes AS sizeBytes, g.version AS version,
        g.completed_year AS completed_year, g.completed_quarter AS completed_quarter,
        cs.name AS status_name,
        COALESCE((SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id), 1) = 1 AS installed,
        (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover,
        (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'background') AS background,
        d.name AS developer_name, pub.name AS publisher_name
       FROM games g
       LEFT JOIN completion_statuses cs ON cs.id = g.completion_status_id
       LEFT JOIN companies d ON d.id = g.developer_id
       LEFT JOIN companies pub ON pub.id = g.publisher_id
       WHERE NOT EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id = g.id)
       ORDER BY lower(g.name) COLLATE NOCASE`
    )
    .all()
    .map(row => explorerGame(row, steamMaps, storedMaps));
  if (loose.length) {
    categories.push({
      id: "uncategorised",
      guid: "",
      name: "Uncategorised",
      prefix: "",
      parts: [{ icon: "", text: "Uncategorised" }],
      count: loose.length,
      games: loose,
    });
  }
  const total = Number(db.prepare("SELECT COUNT(*) AS n FROM games").get().n) || 0;
  return { total, categories };
}

function listPresets(db) {
  return db
    .prepare(
      "SELECT id, name, settings, sort_order, sort_dir, grouping, position FROM filter_presets ORDER BY position, name COLLATE NOCASE"
    )
    .all()
    .map(r => ({
      id: Number(r.id),
      name: r.name,
      settings: (() => {
        try {
          return JSON.parse(r.settings || "{}");
        } catch {
          return {};
        }
      })(),
      sort: r.sort_order,
      dir: r.sort_dir,
      grouping: r.grouping,
      position: Number(r.position),
    }));
}

function updateMany(db, ids, patch = {}) {
  const list = Array.isArray(ids) ? ids.filter(id => typeof id === "string" && id) : [];
  if (!list.length) fail("Choose at least one game");
  if (list.length > 2000) fail("Too many games selected (max 2000)");
  const out = { updated: 0, addedTags: 0, removedTags: 0 };
  const now = nowIso();
  const clean = readInput(patch, true);
  let storePatch = null;
  if (patch.store !== undefined) {
    if (typeof patch.store !== "string") fail("Store must be text");
    const wanted = patch.store.trim();
    if (wanted.length > LOOKUP_NAME_MAX) fail(`Store category is too long (max ${LOOKUP_NAME_MAX} characters)`);
    if (wanted && !STORE_CATEGORY_RE.test(wanted)) fail("Store must be a Store: category");
    storePatch = wanted;
  }
  db.exec("BEGIN");
  try {
    for (const id of list) {
      if (!db.prepare("SELECT id FROM games WHERE id = ?").get(id)) continue;
      const sets = [];
      const params = [];
      const manualKeys = [];
      const map = {
        favorite: "favorite",
        hidden: "hidden",
        notes: "notes",
        description: "description",
        version: "version",
        dlc: "dlc",
        rating: "rating",
        releaseDate: "release_date",
      };
      for (const [key, col] of Object.entries(map)) {
        if (clean[key] === undefined) continue;
        sets.push(`${col} = ?`);
        params.push(clean[key]);
        manualKeys.push(key);
      }
      if (clean.sortName !== undefined) {
        sets.push("sort_name = ?");
        params.push(clean.sortName);
        manualKeys.push("sortName");
      }
      const state = nextCompletionState(clean, completionStateRow(db, id));
      if (clean.status !== undefined) {
        sets.push("completion_status_id = ?");
        params.push(statusId(db, clean.status));
        manualKeys.push("status");
      }
      if (state) {
        sets.push("completed_year = ?", "completed_quarter = ?");
        params.push(state.year, state.quarter);
        if (clean.status === undefined) manualKeys.push("status");
      }
      if (clean.platform !== undefined) {
        const pid = lookupId(db, "platforms", clean.platform, "Platform");
        sets.push("platform_id = ?");
        params.push(pid);
        manualKeys.push("platform");
      }
      if (sets.length) {
        sets.push("updated_at = ?");
        params.push(now, id);
        db.prepare(`UPDATE games SET ${sets.join(", ")} WHERE id = ?`).run(...params);
      }
      let tagChanged = false;
      for (const tag of clean.tags || []) {
        const tid = lookupId(db, "tags", tag, "Tags");
        const info = db
          .prepare("INSERT OR IGNORE INTO game_tags (game_id, tag_id) VALUES (?, ?)")
          .run(id, tid);
        out.addedTags += Number(info.changes);
        if (Number(info.changes) > 0) tagChanged = true;
      }
      if (Array.isArray(patch.removeTags)) {
        for (const tag of parseList(patch.removeTags, "Tags")) {
          const tid = lookupId(db, "tags", tag, "Tags");
          const info = db.prepare("DELETE FROM game_tags WHERE game_id = ? AND tag_id = ?").run(id, tid);
          out.removedTags += Number(info.changes);
          if (Number(info.changes) > 0) tagChanged = true;
        }
      }
      if (tagChanged) manualKeys.push("tags");
      if (state) syncStateCategories(db, id, state);
      if (patch.category) {
        const cid = lookupId(db, "categories", String(patch.category), "Categories");
        const info = db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)").run(id, cid);
        if (Number(info.changes) > 0) manualKeys.push("categories");
      }
      if (storePatch !== null && syncStoreCategories(db, id, storePatch)) {
        manualKeys.push("categories");
      }
      if (manualKeys.length) {
        const edits = readManualEdits(db, id);
        for (const key of manualKeys) edits.fields[key] = true;
        writeManualEdits(db, id, edits);
      }
      out.updated += 1;
    }
    if (storePatch !== null) pruneLookups(db);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return out;
}

/** Drop lookup rows that no game references any more (categories/empty tree rows after a wipe). */
function pruneLookups(db) {
  db.exec("DELETE FROM categories WHERE id NOT IN (SELECT category_id FROM game_categories)");
  db.exec("DELETE FROM genres WHERE id NOT IN (SELECT genre_id FROM game_genres)");
  db.exec("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM game_tags)");
  db.exec("DELETE FROM features WHERE id NOT IN (SELECT feature_id FROM game_features)");
}

function deleteMany(db, ids) {
  const list = Array.isArray(ids) ? ids.filter(id => typeof id === "string" && id) : [];
  if (!list.length) fail("Choose at least one game");
  const del = db.prepare("DELETE FROM games WHERE id = ?");
  let removed = 0;
  db.exec("BEGIN");
  try {
    for (const id of list) {
      removed += Number(del.run(id).changes);
      db.prepare("DELETE FROM kv WHERE key = ?").run(playtimeLockKey(id));
      db.prepare("DELETE FROM kv WHERE key = ?").run(manualEditKey(id));
      db.prepare("DELETE FROM kv WHERE key = ?").run(tagVotesKey(id));
      db.prepare("DELETE FROM kv WHERE key = ?").run(bucketManualKey(id));
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (removed > 0) pruneLookups(db);
  return { removed };
}

/** kv key marking a game's total as user-corrected (imports leave it alone). */
function playtimeLockKey(gameId) {
  return `playtime:manual:${gameId}`;
}

const PLAYABLE_MODES = new Map([
  ["singleplayer", "Singleplayer"],
  ["multiplayer", "Multiplayer"],
  ["local", "Local"],
]);
const PLAYABLE_MODE_LABELS = new Set([...PLAYABLE_MODES.keys(), "casual", "competitive", "co-op", "coop"]);
const PLAYTIME_MAX_SECONDS = 100 * 365 * 24 * 3600;
const SESSION_MAX_SECONDS = 7 * 24 * 3600;
const SESSION_FUTURE_TOLERANCE_MS = 36 * 3600 * 1000;
const SESSION_PAGE = 20;
const SESSION_ALL_CAP = 1000;
const GAME_ACTIVITY_SESSION_CAP = 500;

/** The genre token of a Playable category ("Playable: 👤Singleplayer ⚔️Combat⚔️" → Combat). Mode/sub-mode words are not genres. */
function playableBucket(parsed) {
  const parts = parsed && Array.isArray(parsed.parts) ? parsed.parts : [];
  const genre = [...parts].reverse().find(part => part.text && !PLAYABLE_MODE_LABELS.has(part.text.toLowerCase()));
  return genre && genre.text ? genre.text : "";
}

/** Store / playable-bucket / play-style labels of every game, parsed once (Playtime + Timeline). */
function playtimeCategoriesByGame(db) {
  const byGame = new Map();
  const rows = db
    .prepare(
      `SELECT gc.game_id AS gameId, c.name AS name
       FROM game_categories gc JOIN categories c ON c.id = gc.category_id
       ORDER BY gc.game_id, c.id`
    )
    .all();
  for (const row of rows) {
    const parsed = parseCategoryLabel(row.name);
    const prefix = String(parsed.prefix || "").toLowerCase();
    if (prefix !== "store" && prefix !== "playable") continue;
    let bucket = byGame.get(row.gameId);
    if (!bucket) {
      bucket = { stores: new Set(), genres: new Set(), style: "" };
      byGame.set(row.gameId, bucket);
    }
    if (prefix === "store") {
      const label = parsed.parts.map(part => part.text).filter(Boolean).join(" ") || "Store";
      bucket.stores.add(label);
    } else {
      const genre = playableBucket(parsed);
      if (genre) bucket.genres.add(genre);
      if (!bucket.style) {
        const mode = parsed.parts.find(part => PLAYABLE_MODES.has(String(part.text || "").toLowerCase()));
        bucket.style = mode ? PLAYABLE_MODES.get(String(mode.text).toLowerCase()) : "";
      }
    }
  }
  return byGame;
}

const NO_STORE_LABEL = "No store";
const UNCATEGORISED_LABEL = "Uncategorised";

/** The filter-facet labels a game is filed under ("No store"/"Uncategorised" when unlabelled). */
function playtimeFacetLabels(bucket) {
  if (!bucket) return { stores: [NO_STORE_LABEL], genres: [UNCATEGORISED_LABEL], style: UNCATEGORISED_LABEL };
  return {
    stores: bucket.stores.size ? [...bucket.stores] : [NO_STORE_LABEL],
    genres: bucket.genres.size ? [...bucket.genres] : [UNCATEGORISED_LABEL],
    style: bucket.style || UNCATEGORISED_LABEL,
  };
}

/** Filter values from the renderer, normalised; `active` is true when any filter narrows the set. */
function normalizePlaytimeFilters(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const installed = src.installed === "installed" || src.installed === "missing" ? src.installed : "all";
  const store = String(src.store || "").trim();
  const genre = String(src.genre || "").trim();
  const style = String(src.style || "").trim();
  const q = String(src.q || "").trim().slice(0, 80);
  return { installed, store, genre, style, q, active: installed !== "all" || Boolean(store || genre || style || q) };
}

/** Games with playtime and their install state — the pool every playtime view filters and facets count. */
function playtimePlayedRows(db) {
  return db
    .prepare(
      `SELECT g.id, g.name, COALESCE((SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id), 1) AS installed
       FROM games g WHERE g.playtime_seconds > 0`
    )
    .all();
}

/**
 * Ids of the played games matching `filters`; null when no filter is active. Matching runs in JS
 * because store/bucket labels are parsed out of emoji-labelled category names.
 */
function playtimeFilterIds(rows, filters, categories) {
  if (!filters.active) return null;
  const needle = filters.q.toLowerCase();
  const ids = [];
  for (const row of rows) {
    const installed = Number(row.installed) === 1;
    if (filters.installed === "installed" && !installed) continue;
    if (filters.installed === "missing" && installed) continue;
    const labels = playtimeFacetLabels(categories.get(row.id));
    if (filters.store && !labels.stores.includes(filters.store)) continue;
    if (filters.genre && !labels.genres.includes(filters.genre)) continue;
    if (filters.style && labels.style !== filters.style) continue;
    if (needle && !String(row.name || "").toLowerCase().includes(needle)) continue;
    ids.push(row.id);
  }
  return ids;
}

/** SQL constraint + params for a filtered id list (alias `g` = games); empty when no filter is active. */
function playtimeScope(filters, ids) {
  if (!filters.active) return { sql: "", params: [] };
  if (!ids.length) return { sql: " AND 0", params: [] };
  return { sql: ` AND g.id IN (${ids.map(() => "?").join(",")})`, params: ids };
}

/** Playtime by store / playable bucket / play style, from the library totals (imports included). */
function playtimeBreakdowns(db, categories, scope = { sql: "", params: [] }) {
  const secondsByGame = new Map(
    db
      .prepare(`SELECT g.id AS id, g.playtime_seconds AS seconds FROM games g WHERE g.playtime_seconds > 0${scope.sql}`)
      .all(...scope.params)
      .map(row => [row.id, Number(row.seconds) || 0])
  );
  const stores = new Map();
  const genres = new Map();
  const styles = new Map();
  const add = (map, label, seconds) => map.set(label, (map.get(label) || 0) + seconds);
  let playedTotal = 0;
  // A game can carry several store (or Playable) categories: split its time evenly so no game
  // is counted more than once across a breakdown.
  for (const [id, seconds] of secondsByGame.entries()) {
    if (!seconds) continue;
    playedTotal += seconds;
    const bucket = categories.get(id);
    if (!bucket) continue;
    for (const label of bucket.stores) add(stores, label, seconds / bucket.stores.size);
    for (const label of bucket.genres) add(genres, label, seconds / bucket.genres.size);
    if (bucket.style) add(styles, bucket.style, seconds);
  }
  const ranked = (map, remainderLabel) => {
    const listed = [...map.values()].reduce((sum, seconds) => sum + seconds, 0);
    const rest = Math.max(0, playedTotal - listed);
    const list = [...map.entries()];
    if (rest > 0.5) list.push([remainderLabel, rest]);
    return list.sort((a, b) => b[1] - a[1]).map(([label, seconds]) => ({ label, seconds: Math.round(seconds) }));
  };
  return {
    stores: ranked(stores, NO_STORE_LABEL),
    genres: ranked(genres, UNCATEGORISED_LABEL),
    styles: ranked(styles, UNCATEGORISED_LABEL),
  };
}

/**
 * Everything that happened, one row per event, newest first: recorded sessions, unlocked
 * achievements, added games and each game's first recorded session. The Timeline page filters
 * and groups in the renderer (the whole feed is a couple of thousand rows at most).
 */
/**
 * Every Timeline event, newest first: recorded sessions, first recorded sessions, unlocked
 * achievements and added games. The renderer filters and groups it; `playtimeCategoriesByGame`
 * runs unfiltered so games with no playtime still carry their Store: labels.
 * ponytail: whole feed in one IPC message (~2k events today, ~0.5 MB); page it server-side if a
 * library ever reaches tens of thousands of unlocks.
 */
function timelineEvents(db) {
  const games = new Map(
    db
      .prepare(
        `SELECT g.id, g.name, COALESCE(g.updated_at, '') AS updatedAt,
                (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'icon') AS hasIcon,
                (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS hasCover
         FROM games g`
      )
      .all()
      .map(row => [
        row.id,
        { id: row.id, name: row.name, updatedAt: row.updatedAt, hasIcon: !!row.hasIcon, hasCover: !!row.hasCover },
      ])
  );
  const categories = playtimeCategoriesByGame(db);
  const events = [];
  const push = (type, row, extra) => {
    const game = games.get(row.gameId);
    const time = Date.parse(row.ts);
    if (!game || !Number.isFinite(time)) return; // an unparseable timestamp would sort as NaN
    const bucket = categories.get(row.gameId);
    events.push({
      time,
      event: { type, ts: row.ts, game, stores: bucket && bucket.stores.size ? [...bucket.stores] : [], ...extra },
    });
  };
  for (const row of db.prepare("SELECT game_id AS gameId, started_at AS ts, seconds FROM play_sessions").all()) {
    push("session", row, { seconds: Number(row.seconds) || 0 });
  }
  for (const row of db
    .prepare("SELECT game_id AS gameId, MIN(started_at) AS ts FROM play_sessions GROUP BY game_id")
    .all()) {
    push("first_played", row, {});
  }
  for (const row of db
    .prepare(
      "SELECT game_id AS gameId, name, api_name AS apiName, unlocked_at AS ts, COALESCE(icon_unlocked, '') AS icon FROM achievements WHERE unlocked_at IS NOT NULL AND unlocked_at <> ''"
    )
    .all()) {
    push("achievement", row, { name: row.name || "", apiName: row.apiName || "", icon: row.icon });
  }
  for (const row of db.prepare("SELECT id AS gameId, created_at AS ts FROM games").all()) {
    push("game_added", row, {});
  }
  events.sort((a, b) => b.time - a.time);
  return { events: events.map(item => item.event) };
}

/**
 * One game's recorded play for the Playtime drill-in: identity, every active calendar day (the
 * same local-day buckets the charts use) and its sessions, newest first.
 * ponytail: sessions capped at the 500 newest — a single game past 500 recorded sessions would
 * truncate its oldest month's log (the day/month totals come from the day buckets, so they stay
 * exact); raise the limit or page by month if that ever bites.
 */
function gameActivity(db, id) {
  if (typeof id !== "string" || !id) return null;
  const row = db
    .prepare(
      `SELECT g.id, g.name, g.playtime_seconds AS playtimeSeconds, g.play_count AS playCount,
              g.last_played_at AS lastPlayedAt, COALESCE(g.updated_at, '') AS updatedAt,
              (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'icon') AS hasIcon
       FROM games g WHERE g.id = ?`
    )
    .get(id);
  if (!row) return null;
  const activity = gameActivityDays(db, id);
  const sessions = db
    .prepare("SELECT id, started_at AS startedAt, ended_at AS endedAt, seconds FROM play_sessions WHERE game_id = ? ORDER BY started_at DESC LIMIT ?")
    .all(id, GAME_ACTIVITY_SESSION_CAP)
    .map(r => ({ id: Number(r.id), startedAt: r.startedAt, endedAt: r.endedAt || "", seconds: Number(r.seconds) || 0 }));
  return {
    game: {
      id: row.id,
      name: row.name,
      playtimeSeconds: Number(row.playtimeSeconds) || 0,
      playCount: Number(row.playCount) || 0,
      lastPlayedAt: row.lastPlayedAt || "",
      updatedAt: row.updatedAt,
      hasIcon: !!row.hasIcon,
    },
    activity,
    sessions,
  };
}

/** Playtime dashboard aggregates: totals, per-game ranking, sessions, breakdowns and filter facets. */
function playtimeOverview(db, options = {}) {
  const allSessions = Boolean(options && options.all);
  const filters = normalizePlaytimeFilters(options && options.filters);
  const categories = playtimeCategoriesByGame(db);
  const playedRows = playtimePlayedRows(db);
  const ids = filters.active ? playtimeFilterIds(playedRows, filters, categories) : [];
  const scope = playtimeScope(filters, ids);
  const games = db
    .prepare(
      `SELECT g.id, g.name, g.source, g.play_count AS playCount, g.playtime_seconds AS seconds,
              g.last_played_at AS lastPlayedAt, g.updated_at AS updatedAt,
              COALESCE((SELECT MAX(e.installed) FROM external_entries e WHERE e.game_id = g.id), 1) AS installed,
              (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover,
              (SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'icon') AS icon
       FROM games g
       WHERE g.playtime_seconds > 0${scope.sql}
       ORDER BY g.playtime_seconds DESC, lower(g.name) COLLATE NOCASE`
    )
    .all(...scope.params)
    .map(r => ({
      id: r.id,
      name: r.name,
      source: r.source || "",
      seconds: Number(r.seconds),
      playCount: Number(r.playCount),
      lastPlayedAt: r.lastPlayedAt,
      installed: Number(r.installed) === 1,
      cover: !!r.cover,
      icon: !!r.icon,
      updatedAt: r.updatedAt || "",
    }));
  const totals = db
    .prepare(
      `SELECT COALESCE(SUM(g.playtime_seconds), 0) AS seconds,
              COALESCE(SUM(CASE WHEN g.playtime_seconds > 0 THEN 1 ELSE 0 END), 0) AS played,
              COALESCE(SUM(g.play_count), 0) AS launches
       FROM games g WHERE 1=1${scope.sql}`
    )
    .get(...scope.params);
  const tracked = db
    .prepare(
      `SELECT COALESCE(SUM(s.seconds), 0) AS seconds, COUNT(*) AS count, MAX(s.started_at) AS last,
              COALESCE(MAX(s.seconds), 0) AS longest, COUNT(DISTINCT date(s.started_at, 'localtime')) AS days
       FROM play_sessions s JOIN games g ON g.id = s.game_id WHERE 1=1${scope.sql}`
    )
    .get(...scope.params);
  const importedGames = db
    .prepare(
      `SELECT COUNT(*) AS n FROM games g WHERE g.playtime_seconds > COALESCE((SELECT SUM(s.seconds) FROM play_sessions s WHERE s.game_id = g.id), 0)${scope.sql}`
    )
    .get(...scope.params);
  const sessions = db
    .prepare(
      `SELECT s.id, s.game_id AS gameId, g.name, g.updated_at AS updatedAt, s.started_at AS startedAt,
              s.ended_at AS endedAt, s.seconds,
              (SELECT 1 FROM media m WHERE m.game_id = s.game_id AND m.kind = 'icon') AS icon
       FROM play_sessions s JOIN games g ON g.id = s.game_id
       WHERE 1=1${scope.sql}
       ORDER BY s.started_at DESC LIMIT ?`
    )
    .all(...scope.params, allSessions ? SESSION_ALL_CAP : SESSION_PAGE)
    .map(r => ({
      id: Number(r.id),
      gameId: r.gameId,
      name: r.name,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      seconds: Number(r.seconds),
      icon: !!r.icon,
      updatedAt: r.updatedAt || "",
    }));
  const totalSeconds = Number(totals.seconds);
  const trackedSeconds = Number(tracked.seconds);
  // Local calendar days: the heatmap, streaks and the session list all agree on which day a
  // 9 pm session belongs to.
  const daily = db
    .prepare(
      `SELECT date(s.started_at, 'localtime') AS date, SUM(s.seconds) AS seconds, COUNT(*) AS sessions
       FROM play_sessions s JOIN games g ON g.id = s.game_id
       WHERE 1=1${scope.sql}
       GROUP BY date(s.started_at, 'localtime') ORDER BY date`
    )
    .all(...scope.params)
    .map(r => ({ date: r.date, seconds: Number(r.seconds) || 0, sessions: Number(r.sessions) || 0 }));
  const bucketRow =
    db
      .prepare(
        `SELECT
         COUNT(DISTINCT s.game_id) AS games,
         SUM(CASE WHEN s.seconds < 60 THEN 1 ELSE 0 END) AS lt1m,
         SUM(CASE WHEN s.seconds >= 60 AND s.seconds < 300 THEN 1 ELSE 0 END) AS m1to5,
         SUM(CASE WHEN s.seconds >= 300 AND s.seconds < 900 THEN 1 ELSE 0 END) AS m5to15,
         SUM(CASE WHEN s.seconds >= 900 AND s.seconds < 1800 THEN 1 ELSE 0 END) AS m15to30,
         SUM(CASE WHEN s.seconds >= 1800 AND s.seconds < 3600 THEN 1 ELSE 0 END) AS m30to60,
         SUM(CASE WHEN s.seconds >= 3600 AND s.seconds < 7200 THEN 1 ELSE 0 END) AS h1to2,
         SUM(CASE WHEN s.seconds >= 7200 THEN 1 ELSE 0 END) AS h2plus
       FROM play_sessions s JOIN games g ON g.id = s.game_id
       WHERE 1=1${scope.sql}`
      )
      .get(...scope.params) || {};
  const sessionBuckets = ["lt1m", "m1to5", "m5to15", "m15to30", "m30to60", "h1to2", "h2plus"].map(key => ({
    key,
    count: Number(bucketRow[key]) || 0,
  }));
  // Facets always cover the whole played library so options stay put while a filter narrows it.
  const facetStore = new Map();
  const facetGenre = new Map();
  const facetStyle = new Map();
  let installedCount = 0;
  for (const row of playedRows) {
    if (Number(row.installed) === 1) installedCount += 1;
    const labels = playtimeFacetLabels(categories.get(row.id));
    for (const label of labels.stores) facetStore.set(label, (facetStore.get(label) || 0) + 1);
    for (const label of labels.genres) facetGenre.set(label, (facetGenre.get(label) || 0) + 1);
    facetStyle.set(labels.style, (facetStyle.get(labels.style) || 0) + 1);
  }
  const facetList = map =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
      .map(([label, count]) => ({ label, count }));
  return {
    totalSeconds,
    trackedSeconds,
    importedSeconds: Math.max(0, totalSeconds - trackedSeconds),
    importedGames: Number(importedGames.n) || 0,
    sessionCount: Number(tracked.count) || 0,
    sessionLimit: SESSION_PAGE,
    sessionAllCap: SESSION_ALL_CAP,
    lastSessionAt: tracked.last || null,
    sessionStats: {
      count: Number(tracked.count) || 0,
      avgSeconds: Number(tracked.count) ? Math.round(trackedSeconds / Number(tracked.count)) : 0,
      longestSeconds: Number(tracked.longest) || 0,
      activeDays: Number(tracked.days) || 0,
    },
    playedGames: Number(totals.played),
    launches: Number(totals.launches),
    daily,
    sessionBuckets,
    sessionsGames: Number(bucketRow.games) || 0,
    filtered: filters.active,
    facets: {
      total: playedRows.length,
      installed: installedCount,
      missing: playedRows.length - installedCount,
      stores: facetList(facetStore),
      genres: facetList(facetGenre),
      styles: facetList(facetStyle),
    },
    ...playtimeBreakdowns(db, categories, scope),
    games,
    sessions,
  };
}

/** Strict numeric parse for playtime IPC input: null/""/false must not coerce to 0. */
function playtimeNumber(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return NaN;
}

/** Set a game's total playtime (import correction, manual fix). Keeps recorded sessions intact. */
function setPlaytime(db, gameId, seconds) {
  const game = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!game) fail("Game not found");
  const n = playtimeNumber(seconds);
  if (!Number.isFinite(n) || n < 0) fail("Playtime must be a non-negative number of seconds");
  const rounded = Math.min(Math.round(n), PLAYTIME_MAX_SECONDS);
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE games SET playtime_seconds = ?, updated_at = ? WHERE id = ?").run(rounded, nowIso(), gameId);
    // a manual correction is authoritative: background imports (Lutris/Playnite) must not raise it back
    db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
      playtimeLockKey(gameId),
      String(rounded)
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getGame(db, gameId);
}

/** Add a manual play session (a date + length): inserts the session and rolls it into the totals. */
function addPlaySession(db, gameId, input = {}) {
  const game = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!game) fail("Game not found");
  const date = String(input.date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail("Date must be YYYY-MM-DD");
  const [year, month, day] = date.split("-").map(Number);
  // Local noon: the session lands on the local calendar day the user picked in every timezone
  // (12:00 UTC would roll to the next local day at UTC+12/+13 and across New Year in yearReview).
  const start = new Date(2000, month - 1, day, 12, 0, 0);
  start.setFullYear(year); // setFullYear keeps years 0-99 literal (the Date constructor maps them to 1900+)
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) {
    fail("Date is not a real calendar day");
  }
  if (start.getTime() > Date.now() + SESSION_FUTURE_TOLERANCE_MS) fail("Date cannot be in the future");
  const n = playtimeNumber(input.seconds);
  if (!Number.isFinite(n) || n <= 0) fail("Session length must be at least one second");
  const seconds = Math.round(n);
  if (seconds < 1) fail("Session length must be at least one second");
  if (seconds > SESSION_MAX_SECONDS) fail("Session length must be one week or less");
  const ended = new Date(start.getTime() + seconds * 1000);
  const startedAt = start.toISOString();
  const endedAt = ended.toISOString();
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, ?, ?)").run(
      gameId,
      startedAt,
      endedAt,
      seconds
    );
    db.prepare(
      `UPDATE games SET playtime_seconds = playtime_seconds + ?, play_count = play_count + 1,
         last_played_at = CASE WHEN last_played_at IS NULL OR last_played_at < ? THEN ? ELSE last_played_at END,
         updated_at = ? WHERE id = ?`
    ).run(seconds, endedAt, endedAt, nowIso(), gameId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getGame(db, gameId);
}

function findDuplicates(db) {
  const rows = db
    .prepare(
      `SELECT g.id, g.name, p.name AS platform_name,
        (SELECT file FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover_file
       FROM games g LEFT JOIN platforms p ON p.id = g.platform_id
       ORDER BY lower(trim(g.name)), g.id`
    )
    .all();
  const groups = new Map();
  for (const row of rows) {
    const key = String(row.name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      id: row.id,
      name: row.name,
      platform: row.platform_name || "",
      cover: !!row.cover_file,
    });
  }
  return [...groups.values()].filter(group => group.length > 1);
}

/**
 * Recursively total the byte size of a folder (symlinks not followed, unreadable entries skipped).
 * ponytail: synchronous walk, called on demand from the edit dialog — fine for a single game folder;
 * move to a worker if someone points it at a whole drive.
 */
function folderSize(dir) {
  if (typeof dir !== "string" || !dir.trim()) fail("Folder path is required");
  let root = dir.trim();
  if (root === "~" || root.startsWith("~/")) root = path.join(os.homedir(), root.slice(1));
  root = path.resolve(root);
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    fail(`Folder not found: ${root}`);
  }
  if (!stat.isDirectory()) fail(`Not a folder: ${root}`);
  let bytes = 0;
  let files = 0;
  let truncated = false;
  const stack = [root];
  const MAX_ENTRIES = 400000;
  let seen = 0;
  while (stack.length && seen < MAX_ENTRIES) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) {
        truncated = true;
        break;
      }
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch {}
      }
    }
  }
  return { path: root, bytes, files, truncated };
}

/* ---- Smart collections (Collections hub) ---- */

const SMART_RULE_IDS = [
  "installed",
  "notinstalled",
  "played",
  "never",
  "favorite",
  "playedover",
  "added",
  "smaller",
  "larger",
  "genre",
  "store",
  "mode",
  "name",
  "company",
  "status",
  "completed",
  "storedgenre",
  "tag",
  "signature",
];
const SMART_RULES_MAX = 20;
const SMART_NAME_MAX = 80;

const normalizeSmartMatchMode = value => (value === "any" ? "any" : "all");

function parseSmartMatchMode(value, fallback = "all") {
  if (value === undefined || value === null || value === "") return fallback;
  if (value === "any" || value === "all") return value;
  fail("Match mode must be all or any");
}

function smartCollectionFromRow(row) {
  let rules = [];
  try {
    rules = JSON.parse(row.rules || "[]");
  } catch {
    rules = [];
  }
  return {
    id: row.id,
    name: row.name,
    rules: Array.isArray(rules) ? rules : [],
    match: normalizeSmartMatchMode(row.match_mode),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Mirrors SMART_RULES kinds in src/shell/smartCollections.mjs — keep in sync when adding a rule type.
const SMART_RULE_NUMERIC = ["played", "playedover", "added", "smaller", "larger"];
const SMART_RULE_VALUED = ["genre", "store", "mode", "name", "company", "status", "completed", "storedgenre", "tag", "signature"];

function cleanSmartRule(rule) {
  if (!rule || typeof rule !== "object") return null;
  const t = String(rule.t || "");
  if (!SMART_RULE_IDS.includes(t)) return null;
  const out = { t };
  if (SMART_RULE_NUMERIC.includes(t)) {
    const n = Number(rule.n);
    const missing = rule.n === undefined || rule.n === null || rule.n === "";
    if (missing || !Number.isFinite(n) || n < 0) fail("Rule value is invalid");
    out.n = n;
  }
  if (SMART_RULE_VALUED.includes(t)) {
    const value = String(rule.v === undefined || rule.v === null ? "" : rule.v).trim().slice(0, 120);
    if (!value) fail("Rule value is required");
    out.v = value;
  }
  if (rule.join !== undefined && rule.join !== null) {
    const join = String(rule.join).trim().toLowerCase();
    if (join) out.join = join;
  }
  return out;
}

function listSmartCollections(db) {
  return db
    .prepare("SELECT id, name, rules, match_mode, created_at, updated_at FROM smart_collections ORDER BY created_at, rowid")
    .all()
    .map(smartCollectionFromRow);
}

function saveSmartCollection(db, input = {}) {
  const name = String(input.name || "").trim();
  if (!name) fail("Name is required");
  if (name.length > SMART_NAME_MAX) fail("Name is too long");
  const rawRules = Array.isArray(input.rules) ? input.rules : [];
  if (rawRules.length > SMART_RULES_MAX) fail(`Too many rules (max ${SMART_RULES_MAX})`);
  const rules = rawRules.map(cleanSmartRule).filter(Boolean);
  if (!rules.length) fail("Add at least one rule");
  // The connector before the first surviving rule is meaningless: drop it even if invalid.
  delete rules[0].join;
  for (const rule of rules.slice(1)) {
    if (rule.join !== undefined && rule.join !== "and" && rule.join !== "or") {
      fail('Rule join must be "and" or "or"');
    }
  }
  // Materialize missing connectors from the fallback mode (same shape as normalizeSmartRules in
  // the renderer), then derive match_mode from the explicit joins.
  const resolveMatch = fallback => {
    const mode = normalizeSmartMatchMode(fallback);
    for (let index = 1; index < rules.length; index += 1) {
      if (!rules[index].join) rules[index].join = mode === "any" ? "or" : "and";
    }
    let resolved = mode;
    if (rules.length > 1) resolved = rules.slice(1).every(rule => rule.join === "or") ? "any" : "all";
    return resolved;
  };
  const now = new Date().toISOString();
  if (input.id) {
    const existing = db
      .prepare("SELECT id, match_mode FROM smart_collections WHERE id = ?")
      .get(String(input.id));
    if (!existing) fail("Smart collection not found");
    // Omitting match on update uses the stored mode as the fallback for rules without joins.
    const match = resolveMatch(
      parseSmartMatchMode(input.match, normalizeSmartMatchMode(existing.match_mode))
    );
    db.prepare("UPDATE smart_collections SET name = ?, rules = ?, match_mode = ?, updated_at = ? WHERE id = ?").run(
      name,
      JSON.stringify(rules),
      match,
      now,
      String(input.id)
    );
    return smartCollectionFromRow(db.prepare("SELECT * FROM smart_collections WHERE id = ?").get(String(input.id)));
  }
  const match = resolveMatch(parseSmartMatchMode(input.match));
  const id = `smart-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    "INSERT INTO smart_collections (id, name, rules, match_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, name, JSON.stringify(rules), match, now, now);
  return smartCollectionFromRow(db.prepare("SELECT * FROM smart_collections WHERE id = ?").get(id));
}

function deleteSmartCollection(db, id) {
  const out = db.prepare("DELETE FROM smart_collections WHERE id = ?").run(String(id || ""));
  return { ok: out.changes > 0 };
}

function resolveHome(dir) {
  const text = String(dir || "").trim();
  if (text === "~" || text.startsWith("~/")) return path.join(os.homedir(), text.slice(1));
  return text;
}

/**
 * Measure install_dir sizes (GNU/POSIX `du -sk`, batched, one 2-minute overall budget).
 * Default mode fills only unset sizes; `{ force: true }` (Refresh library) re-measures every
 * installed game so updates change the number and uninstalled folders drop to 0.
 */
async function measureInstallSizes(db, options = {}) {
  if (process.platform === "win32") return 0; // no du; sizes stay unset until a Windows walker exists
  const force = Boolean(options && options.force);
  const rows = db
    .prepare(
      force
        ? "SELECT id, install_dir, install_size_bytes FROM games WHERE install_dir IS NOT NULL AND install_dir != ''"
        : "SELECT id, install_dir, install_size_bytes FROM games WHERE install_dir IS NOT NULL AND install_dir != '' AND (install_size_bytes IS NULL OR install_size_bytes <= 0)"
    )
    .all();
  if (!rows.length) return 0;
  // A missing path inside an unmounted /mnt or /media volume is not an uninstalled game: the
  // mountpoint's folder is gone too, so check /proc/self/mountinfo before treating ENOENT as missing.
  let mounts = null;
  if (process.platform === "linux") {
    try {
      const raw = await fs.promises.readFile("/proc/self/mountinfo", "utf8");
      mounts = new Set(
        raw
          .split("\n")
          .map(line => {
            const field = line.split(" ")[4];
            return field ? field.replace(/\\040/g, " ") : "";
          })
          .filter(Boolean)
      );
    } catch {
      mounts = null;
    }
  }
  const onUnmountedVolume = dir => {
    const parts = String(dir).split("/").filter(Boolean);
    // macOS external volumes live under /Volumes; an existing volume folder means the disk is
    // mounted, so a missing subfolder really is uninstalled.
    if (process.platform === "darwin") {
      if (parts[0] !== "Volumes") return false;
      return parts.length < 2 || !fs.existsSync(`/Volumes/${parts[1]}`);
    }
    if (!mounts) return false;
    if (!dir.startsWith("/mnt/") && !dir.startsWith("/media/") && !dir.startsWith("/run/media/") && !dir.startsWith("/srv/")) {
      return false;
    }
    // Probe the volume root itself (e.g. /mnt/games, /run/media/<user>/<disk>) instead of any
    // ancestor: system mounts like the /run tmpfs are always mounted and would mask a removable disk.
    const depth = dir.startsWith("/run/media/") ? 3 : 2;
    const volumeRoot = `/${parts.slice(0, depth).join("/")}`;
    if (!fs.existsSync(volumeRoot)) return true; // unmounted removable volume (folder removed)
    const roots = new Set([volumeRoot]);
    try {
      roots.add(fs.realpathSync(volumeRoot));
    } catch {
      // keep the literal path
    }
    if ([...roots].some(root => mounts.has(root))) return false; // a live mountpoint: missing child = uninstalled
    // Not in mountinfo: either an unmounted /mnt mountpoint folder (empty) or a plain directory
    // under the root filesystem that still holds other games.
    try {
      const volumeStat = fs.statfsSync(volumeRoot);
      const parentStat = fs.statfsSync(path.dirname(volumeRoot));
      if (volumeStat.fsid !== parentStat.fsid) return false; // separate filesystem => mounted volume
      return fs.readdirSync(volumeRoot).length === 0;
    } catch {
      return true;
    }
  };
  const resolved = new Map(rows.map(row => [row.install_dir, resolveHome(row.install_dir)]));
  const states = new Map();
  await Promise.all(
    [...new Set(resolved.values())].map(async dir => {
      try {
        const stat = await fs.promises.stat(dir);
        states.set(dir, stat.isDirectory() ? "present" : "missing");
      } catch (error) {
        // Only a genuinely absent folder counts as uninstalled; EACCES/EIO/unmounted keeps old sizes.
        const absent = error && ["ENOENT", "ENOTDIR"].includes(error.code) && !onUnmountedVolume(dir);
        states.set(dir, absent ? "missing" : "unreadable");
      }
    })
  );
  const dirs = [...states].filter(([, state]) => state === "present").map(([dir]) => dir);
  const missing = new Set([...states].filter(([, state]) => state === "missing").map(([dir]) => dir));
  const sizes = new Map();
  const deadline = Date.now() + 120000;
  const isCancelled = () => Boolean(options && typeof options.isCancelled === "function" && options.isCancelled());
  for (let i = 0; i < dirs.length; i += 16) {
    if (isCancelled()) break;
    const remaining = deadline - Date.now();
    if (remaining < 5000) break; // overall 2-minute budget spent; the next refresh retries
    const chunk = dirs.slice(i, i + 16);
    await new Promise(done => {
      let killTimer = null;
      const child = execFile("du", ["-sk", "--", ...chunk], { maxBuffer: 16 * 1024 * 1024, timeout: remaining }, (error, stdout) => {
        if (killTimer) clearInterval(killTimer);
        if (error && !isCancelled()) console.warn("measureInstallSizes: du failed:", error.message);
        for (const line of String(stdout || "").split("\n")) {
          const tab = line.indexOf("\t");
          if (tab < 1) continue;
          const kb = Number(line.slice(0, tab));
          const dir = line.slice(tab + 1);
          if (dir && Number.isFinite(kb) && kb >= 0) sizes.set(dir, kb * 1024);
        }
        done();
      });
      if (options && typeof options.isCancelled === "function") {
        // Cancel mid-du: terminate the running du within ~250 ms instead of waiting for a slow disk.
        killTimer = setInterval(() => {
          if (isCancelled()) {
            clearInterval(killTimer);
            killTimer = null;
            try {
              child.kill("SIGTERM");
            } catch {
              // already gone
            }
          }
        }, 250);
      }
    });
    if (isCancelled()) break;
  }
  let updated = 0;
  const upd = force
    ? db.prepare("UPDATE games SET install_size_bytes = ? WHERE id = ?")
    : db.prepare(
        "UPDATE games SET install_size_bytes = ? WHERE id = ? AND (install_size_bytes IS NULL OR install_size_bytes <= 0)"
      );
  for (const row of rows) {
    const dir = resolved.get(row.install_dir);
    const size = sizes.get(dir);
    if (force) {
      // A folder that is gone (uninstalled) reports 0; a folder du could not finish keeps the old value.
      let next;
      if (size !== undefined) next = size;
      else if (missing.has(dir)) next = 0;
      else continue;
      if (row.install_size_bytes === next) continue;
      upd.run(next, row.id);
      updated += 1;
      continue;
    }
    if (!size) continue;
    upd.run(size, row.id);
    updated += 1;
  }
  return updated;
}

module.exports = {
  foldCompletionStatusName,
  parseCategoryLabel,
  explorer,
  listSmartCollections,
  saveSmartCollection,
  deleteSmartCollection,
  measureInstallSizes,
  SMART_RULE_IDS,
  listPresets,
  updateMany,
  deleteMany,
  findDuplicates,
  relatedGames,
  homeRows,
  verifyInstallations,
  yearReview,
  listGames,
  getGame,
  createGame,
  updateGame,
  getManualEdits,
  playtimeOverview,
  timelineEvents,
  gameActivity,
  setPlaytime,
  addPlaySession,
  playtimeLockKey,
  folderSize,
  deleteGame,
  setMedia,
  clearMedia,
  getMedia,
  lookups,
  RATING_MAX,
  LINK_KINDS,
  RUNNERS,
  MEDIA_KINDS,
};
