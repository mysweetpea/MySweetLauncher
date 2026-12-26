const DESCRIPTION_MAX = 60000; // keep in step with library.js DESCRIPTION_MAX (and enrich.mjs ABOUT_MAX_CHARS)
/**
 * Playnite backup importer (Phase 3).
 *
 * Reads a Playnite data folder — `library/games.db` + the lookup `.db` files —
 * through the fork's LiteDB v4 reader (../library/litedb-reader.js) and maps every game into
 * MySweetLauncher's tables. The backup is opened read-only; artwork is COPIED
 * into our artwork cache. The Playnite game GUID becomes our game id, so a
 * re-import skips everything already in the library (idempotent).
 *
 * Field mapping is documented in docs/playnite-import-mapping.md.
 */

const fs = require("fs");
const path = require("path");
const { parseLiteDB } = require("../library/litedb-reader");
const { foldCompletionStatusName } = require("./library");

const LOOKUP_SOURCES = {
  platforms: ["platforms.db", "Platform"],
  genres: ["genres.db", "Genre"],
  tags: ["tags.db", "Tag"],
  features: ["features.db", "GameFeature"],
  series: ["series.db", "Series"],
  companies: ["companies.db", "Company"],
  sources: ["sources.db", "GameSource"],
  categories: ["categories.db", "Category"],
};

const UNMAPPED_FIELDS = [
  ["Description", "synopsis"],
  ["CriticScore", "critic score"],
  ["InstallSize", "install size"],
  ["AgeRatingIds", "age ratings"],
  ["RegionIds", "regions"],
  ["Roms", "ROM entries"],
  ["GameId", "plugin game id"],
  ["PluginId", "library plugin"],
  ["PreScript", "pre-launch script"],
  ["PostScript", "post-exit script"],
  ["GameStartedScript", "game-started script"],
];

const COUNTER_TEXT = {
  retiredStatus: n => `${n} games had a retired completion status (Not Played / Playing) and import without a status`,
  badReleaseDate: n => `${n} release dates could not be parsed and were left empty`,
  missingGenreRefs: n => `${n} genre references point to missing genre records (skipped)`,
  missingTagRefs: n => `${n} tag references point to missing tag records (skipped)`,
  missingFeatureRefs: n => `${n} feature references point to missing feature records (skipped)`,
  missingCategoryRefs: n => `${n} category references point to missing category records (skipped)`,
  missingSeriesRefs: n => `${n} series references point to missing series records (skipped)`,
  missingCompanyRefs: n => `${n} company references point to missing company records (skipped)`,
  missingPlatformRefs: n => `${n} platform references point to missing platform records (skipped)`,
  missingSourceRefs: n => `${n} games have a source id missing from sources.db (skipped)`,
  extraPlatforms: n => `${n} games list more than one platform — PC (Windows) is preferred, otherwise the first`,
  extraDevelopers: n => `${n} games list multiple developers — only the first is kept`,
  extraPublishers: n => `${n} games list multiple publishers — only the first is kept`,
  extraSeries: n => `${n} games list multiple series — only the first is kept`,
  templateInstallDir: n => `${n} install directories use Playnite placeholders (like {EmulatorDir}) and were not imported as working dir`,
  skippedLinks: n => `${n} links were not http(s) and were skipped`,
  missingArtwork: n => `${n} artwork files are missing in library/files (skipped)`,
  unreadableGames: n => `${n} games could not be mapped`,
  failedGames: n => `${n} games failed to import`,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bump(counters, key, n = 1) {
  counters[key] = (counters[key] || 0) + n;
}

function describeCounters(counters) {
  return Object.entries(counters)
    .filter(([, n]) => n > 0)
    .map(([key, n]) => (COUNTER_TEXT[key] ? COUNTER_TEXT[key](n) : `${key}: ${n}`));
}

function readCollection(libraryDir, file) {
  const filePath = path.join(libraryDir, file);
  if (!fs.existsSync(filePath)) return [];
  try {
    const { documents } = parseLiteDB(fs.readFileSync(filePath));
    return documents.filter(doc => doc && typeof doc === "object");
  } catch (error) {
    throw new Error(`Could not read ${file}: ${error.message}`);
  }
}

function loadBackup(backupPath) {
  if (typeof backupPath !== "string" || !backupPath.trim()) {
    throw new Error("Choose the Playnite backup folder first");
  }
  const root = path.resolve(backupPath.trim());
  const libraryDir = path.join(root, "library");
  if (!fs.existsSync(path.join(libraryDir, "games.db"))) {
    throw new Error("Not a Playnite backup: library/games.db was not found in that folder");
  }
  const games = readCollection(libraryDir, "games.db").filter(doc => typeof doc.Name === "string");
  const maps = {};
  for (const [key, [file]] of Object.entries(LOOKUP_SOURCES)) {
    const docs = readCollection(libraryDir, file);
    maps[key] = new Map(
      docs.map(doc => [String(doc._id || "").toLowerCase(), String(doc.Name || "").trim()])
    );
  }
  return { root, libraryDir, games, maps };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function toInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** "2012-9-17" → "2012-09-17"; invalid calendar dates → null. */
function normalizeReleaseDate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value.trim());
  if (!match) return null;
  const iso = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function imageExtension(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(16);
    const bytes = fs.readSync(fd, head, 0, 16, 0);
    const b = head.subarray(0, bytes);
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return ".png";
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ".jpg";
    if (b.length >= 6 && b.subarray(0, 4).toString("ascii") === "GIF8") return ".gif";
    if (
      b.length >= 12 &&
      b.subarray(0, 4).toString("ascii") === "RIFF" &&
      b.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return ".webp";
    }
    if (b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return ".ico";
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function linkKind(name, url) {
  const u = String(url || "").toLowerCase();
  const n = String(name || "").toLowerCase();
  if (
    /(store\.steampowered|store\.epicgames|gog\.com|nintendo\.com|playstation\.com|microsoft\.com\/store|xbox\.com)/.test(
      u
    ) ||
    /\b(store|shop|buy)\b/.test(n)
  ) {
    return "store";
  }
  if (/(wikipedia\.org|pcgamingwiki|fandom\.com)/.test(u)) return "wiki";
  if (/(steamcommunity|discord|reddit|facebook|twitter|x\.com|instagram|youtube)/.test(u)) {
    return "community";
  }
  if (/(igdb|mobygames|metacritic|opencritic|howlongtobeat|backloggd)/.test(u)) return "database";
  if (/official/.test(n)) return "official";
  return "other";
}

/** Path of a Playnite library/files/<gameId>\<guid>.ext entry, or null. */
function artworkSourcePath(backup, rel) {
  if (!rel || typeof rel !== "string") return null;
  const filesRoot = path.join(backup.libraryDir, "files");
  const clean = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  const abs = path.join(filesRoot, clean);
  if (!abs.startsWith(filesRoot + path.sep)) return null;
  return abs;
}

/**
 * Map one Playnite Game document to a library.createGame input + artwork refs.
 * `counters` accumulates warnings (see COUNTER_TEXT).
 */
function mapGame(doc, backup, counters) {
  const { maps } = backup;
  const id = String(doc._id || "").trim().toLowerCase();
  if (!UUID_RE.test(id)) throw new Error("missing or invalid game id");
  const name = String(doc.Name || "").trim();
  if (!name) throw new Error("missing game name");

  // Fold retired Playnite status names here ("Playing"/"Not Played" → "" and counted as retired,
  // Beaten/Played → Completed) so the stored field and the dry-run report tell the same story.
  const rawStatus =
    doc.CompletionStatus && doc.CompletionStatus.Name
      ? String(doc.CompletionStatus.Name).trim()
      : "";
  const status = rawStatus ? foldCompletionStatusName(rawStatus) : "";
  if (rawStatus && status === "") bump(counters, "retiredStatus");

  let rating = null;
  if (typeof doc.UserScore === "number" && doc.UserScore > 0) {
    rating = round2(doc.UserScore / 20);
  } else if (typeof doc.CommunityScore === "number" && doc.CommunityScore > 0) {
    rating = round2(doc.CommunityScore / 20);
  }
  if (rating !== null) rating = Math.min(5, Math.max(0, rating));

  let releaseDate = null;
  if (doc.ReleaseDate) {
    releaseDate = normalizeReleaseDate(doc.ReleaseDate);
    if (!releaseDate) bump(counters, "badReleaseDate");
  }

  const platformIds = Array.isArray(doc.PlatformIds) ? doc.PlatformIds : [];
  let platform = null;
  for (const raw of platformIds) {
    const platformName = maps.platforms.get(String(raw).toLowerCase());
    if (!platformName) {
      bump(counters, "missingPlatformRefs");
      continue;
    }
    if (!platform) platform = platformName;
    if (platformName === "PC (Windows)") platform = platformName;
  }
  if (platformIds.length > 1) bump(counters, "extraPlatforms");

  const resolve = (key, ids, missingKey) => {
    const names = [];
    for (const raw of Array.isArray(ids) ? ids : []) {
      const value = maps[key].get(String(raw).toLowerCase());
      if (!value) {
        if (missingKey) bump(counters, missingKey);
        continue;
      }
      if (!names.includes(value)) names.push(value);
    }
    return names;
  };

  const genres = resolve("genres", doc.GenreIds, "missingGenreRefs");
  const tags = resolve("tags", doc.TagIds, "missingTagRefs");
  const features = resolve("features", doc.FeatureIds, "missingFeatureRefs");
  const categories = resolve("categories", doc.CategoryIds, "missingCategoryRefs");
  const seriesNames = resolve("series", doc.SeriesIds, "missingSeriesRefs");
  const developerNames = resolve("companies", doc.DeveloperIds, "missingCompanyRefs");
  const publisherNames = resolve("companies", doc.PublisherIds, "missingCompanyRefs");
  if (seriesNames.length > 1) bump(counters, "extraSeries");
  if (developerNames.length > 1) bump(counters, "extraDevelopers");
  if (publisherNames.length > 1) bump(counters, "extraPublishers");

  let source = "";
  if (doc.SourceId) {
    source = maps.sources.get(String(doc.SourceId).toLowerCase()) || "";
    if (!source) bump(counters, "missingSourceRefs");
  }

  const links = [];
  for (const link of Array.isArray(doc.Links) ? doc.Links : []) {
    const url = String((link && link.Url) || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      bump(counters, "skippedLinks");
      continue;
    }
    links.push({
      kind: linkKind(link.Name, url),
      label: String(link.Name || "").trim().slice(0, 60),
      url,
    });
  }

  let launchConfig = null;
  const playAction = (Array.isArray(doc.GameActions) ? doc.GameActions : []).find(
    action => action && action.IsPlayAction
  );
  const installDirRaw = typeof doc.InstallDirectory === "string" ? doc.InstallDirectory.trim() : "";
  let workingDir = "";
  if (installDirRaw) {
    if (installDirRaw.includes("{")) bump(counters, "templateInstallDir");
    else workingDir = installDirRaw;
  }
  if (playAction && playAction.Type === "Emulator") {
    launchConfig = { runner: "emulator", executable: "", args: "", workingDir, env: {}, prefix: "" };
  } else if (playAction) {
    launchConfig = {
      runner: "native",
      executable: String(playAction.Path || "").slice(0, 1000),
      args: String(playAction.Arguments || "").slice(0, 2000),
      workingDir,
      env: {},
      prefix: "",
    };
  } else if (workingDir) {
    launchConfig = { runner: "native", executable: "", args: "", workingDir, env: {}, prefix: "" };
  }

  const input = {
    id,
    name: name.slice(0, 200),
    sortName: (doc.SortingName ? String(doc.SortingName) : name).slice(0, 200),
    platform: platform || "",
    status,
    completedYear: null,
    completedQuarter: null,
    rating,
    favorite: !!doc.Favorite,
    hidden: !!doc.Hidden,
    notes: String(doc.Notes || "").slice(0, 5000),
    description: String(doc.Description || "").slice(0, DESCRIPTION_MAX),
    source,
    releaseDate,
    playtimeSeconds: toInt(doc.Playtime),
    playCount: toInt(doc.PlayCount),
    lastPlayedAt: doc.LastActivity instanceof Date ? doc.LastActivity.toISOString() : undefined,
    createdAt: doc.Added instanceof Date ? doc.Added.toISOString() : undefined,
    updatedAt: doc.Modified instanceof Date ? doc.Modified.toISOString() : undefined,
    developer: developerNames[0] || "",
    publisher: publisherNames[0] || "",
    series: seriesNames[0] || "",
    genres,
    tags,
    features,
    categories,
    links,
    launchConfig,
  };

  return {
    input,
    artwork: {
      cover: typeof doc.CoverImage === "string" ? doc.CoverImage : null,
      background: typeof doc.BackgroundImage === "string" ? doc.BackgroundImage : null,
      icon: typeof doc.Icon === "string" ? doc.Icon : null,
    },
  };
}

const ARTWORK_KINDS = ["cover", "background", "icon"];

/** Dry-run report: what the import would do, without writing anything. */
function scanBackup({ db, backupPath }) {
  const backup = loadBackup(backupPath);
  const counters = {};
  const existing = new Set(db.prepare("SELECT id FROM games").all().map(row => row.id));
  const rows = new Map();
  const row = (key, label, present, mapped) => {
    const entry = rows.get(key) || { key, label, present: 0, mapped: 0 };
    if (present) entry.present++;
    if (mapped) entry.mapped++;
    rows.set(key, entry);
  };

  let alreadyInLibrary = 0;
  let unreadable = 0;
  for (const doc of backup.games) {
    const id = String(doc._id || "").toLowerCase();
    if (existing.has(id)) alreadyInLibrary++;
    let mapped;
    try {
      mapped = mapGame(doc, backup, counters);
    } catch {
      unreadable++;
      bump(counters, "unreadableGames");
      continue;
    }
    const { input, artwork } = mapped;
    const hasArtwork = rel => {
      const src = artworkSourcePath(backup, rel);
      return !!src && fs.existsSync(src);
    };
    const playAction = (Array.isArray(doc.GameActions) ? doc.GameActions : []).find(
      action => action && action.IsPlayAction
    );

    row("name", "Name", Boolean(doc.Name), Boolean(input.name));
    row("sortName", "Sort name", Boolean(doc.SortingName), Boolean(input.sortName));
    row("platform", "Platform", (doc.PlatformIds || []).length > 0, Boolean(input.platform));
    row(
      "status",
      "Completion status",
      Boolean(doc.CompletionStatus && doc.CompletionStatus.Name),
      Boolean(input.status)
    );
    row(
      "rating",
      "Rating (user/community score)",
      typeof doc.UserScore === "number" || typeof doc.CommunityScore === "number",
      input.rating !== null
    );
    row("favorite", "Favorite", doc.Favorite !== undefined, input.favorite !== undefined);
    row("hidden", "Hidden", doc.Hidden !== undefined, input.hidden !== undefined);
    row("playtime", "Playtime", doc.Playtime !== undefined, input.playtimeSeconds !== undefined);
    row("playCount", "Play count", doc.PlayCount !== undefined, input.playCount !== undefined);
    row("releaseDate", "Release date", Boolean(doc.ReleaseDate), Boolean(input.releaseDate));
    row("genres", "Genres", (doc.GenreIds || []).length > 0, input.genres.length > 0);
    row("tags", "Tags", (doc.TagIds || []).length > 0, input.tags.length > 0);
    row("features", "Features", (doc.FeatureIds || []).length > 0, input.features.length > 0);
    row("categories", "Categories", (doc.CategoryIds || []).length > 0, input.categories.length > 0);
    row("developer", "Developer", (doc.DeveloperIds || []).length > 0, Boolean(input.developer));
    row("publisher", "Publisher", (doc.PublisherIds || []).length > 0, Boolean(input.publisher));
    row("series", "Series", (doc.SeriesIds || []).length > 0, Boolean(input.series));
    row("links", "Links", (doc.Links || []).length > 0, input.links.length > 0);
    row("source", "Source", Boolean(doc.SourceId), Boolean(input.source));
    row("notes", "Notes", Boolean(doc.Notes), Boolean(input.notes));
    row("cover", "Cover", Boolean(doc.CoverImage), hasArtwork(artwork.cover));
    row("background", "Background", Boolean(doc.BackgroundImage), hasArtwork(artwork.background));
    row("icon", "Icon", Boolean(doc.Icon), hasArtwork(artwork.icon));
    row(
      "installDir",
      "Install directory",
      Boolean(doc.InstallDirectory),
      Boolean(input.launchConfig && input.launchConfig.workingDir)
    );
    row(
      "executable",
      "Play executable",
      Boolean(playAction),
      Boolean(input.launchConfig && input.launchConfig.executable)
    );
  }

  const fields = [...rows.values()];
  const totalPresent = fields.reduce((sum, f) => sum + f.present, 0);
  // derived values (e.g. a sort name from Name) never count above what the source had
  const totalMapped = fields.reduce((sum, f) => sum + Math.min(f.mapped, f.present), 0);

  const unmappedCounts = new Map(UNMAPPED_FIELDS.map(([field]) => [field, 0]));
  for (const doc of backup.games) {
    for (const [field] of UNMAPPED_FIELDS) {
      if (doc[field] !== undefined && doc[field] !== null) unmappedCounts.set(field, unmappedCounts.get(field) + 1);
    }
  }
  const unmapped = [...unmappedCounts.entries()]
    .filter(([, count]) => count > 0)
    .map(([field, count]) => ({ field, count }));

  // ExtraMetadata logos (no logo media slot yet — surfaced as a note only)
  let logos = 0;
  const metaGames = path.join(backup.root, "ExtraMetadata", "games");
  if (fs.existsSync(metaGames)) {
    for (const entry of fs.readdirSync(metaGames)) {
      if (fs.existsSync(path.join(metaGames, entry, "Logo.png"))) logos++;
    }
  }

  return {
    backupPath: backup.root,
    total: backup.games.length,
    alreadyInLibrary,
    newGames: backup.games.length - alreadyInLibrary - unreadable,
    unreadable,
    fields,
    mappedPercent: totalPresent ? round2((totalMapped / totalPresent) * 100) : 0,
    unmapped,
    logos,
    warnings: describeCounters(counters),
  };
}

/** Ensure category rows carry their Playnite GUID so filter presets can reference them. */
/** Fill a missing description on an existing game (libraries imported before descriptions were mapped). */
function backfillDescription(db, gameId, textValue) {
  const description = String(textValue || "").slice(0, DESCRIPTION_MAX);
  if (!description) return false;
  const row = db.prepare("SELECT description FROM games WHERE id = ?").get(gameId);
  if (!row || (row.description && row.description.length >= description.length)) return false;
  db.prepare("UPDATE games SET description = ? WHERE id = ?").run(description, gameId);
  return true;
}

/** Set a game's categories from Playnite category GUIDs; returns true when the links changed. */
function backfillCategories(db, gameId, guids) {
  const ids = [];
  for (const guid of guids || []) {
    const row = db.prepare("SELECT id FROM categories WHERE guid = ?").get(String(guid).toLowerCase());
    if (row) ids.push(Number(row.id));
  }
  const wanted = [...new Set(ids)].sort((a, b) => a - b);
  if (!wanted.length) return false;
  const current = db
    .prepare("SELECT category_id AS id FROM game_categories WHERE game_id = ?")
    .all(gameId)
    .map(r => Number(r.id))
    .sort((a, b) => a - b);
  if (current.length === wanted.length && current.every((value, i) => value === wanted[i])) return false;
  db.prepare("DELETE FROM game_categories WHERE game_id = ?").run(gameId);
  const insert = db.prepare("INSERT OR IGNORE INTO game_categories (game_id, category_id) VALUES (?, ?)");
  for (const cid of wanted) insert.run(gameId, cid);
  return true;
}

function seedCategories(db, backup) {
  const stmt = db.prepare(
    "INSERT INTO categories (guid, name) VALUES (?, ?) ON CONFLICT(guid) DO UPDATE SET name = excluded.name"
  );
  let count = 0;
  for (const doc of readCollection(backup.libraryDir, "categories.db")) {
    const guid = String(doc._id || "").toLowerCase();
    const name = String(doc.Name || "").trim();
    if (!guid || !name) continue;
    stmt.run(guid, name);
    count += 1;
  }
  return count;
}

const PRESET_SORT = {
  Name: "name",
  LastActivity: "last_played",
  Playtime: "playtime",
  Rating: "rating",
  CommunityScore: "rating",
  UserScore: "rating",
  ReleaseDate: "release_date",
  Added: "created",
};

/** Import Playnite filter presets (All / Recently Played / Favorites / Most Played / …). */
function importPresets(db, backup) {
  const docs = readCollection(backup.libraryDir, "filterpresets.db").filter(
    doc => doc && typeof doc.Name === "string" && doc.Settings && typeof doc.Settings === "object"
  );
  const exists = db.prepare("SELECT id FROM filter_presets WHERE name = ? COLLATE NOCASE");
  const insert = db.prepare(
    "INSERT INTO filter_presets (name, settings, sort_order, sort_dir, grouping, position) VALUES (?, ?, ?, ?, ?, ?)"
  );
  let count = 0;
  docs.forEach((doc, index) => {
    if (exists.get(doc.Name)) return;
    const sort = PRESET_SORT[doc.SortingOrder] || "name";
    const dir = doc.SortingOrderDirection === "Descending" ? "desc" : "asc";
    const grouping = String(doc.GroupingOrder || "None").toLowerCase();
    insert.run(
      doc.Name.slice(0, 100),
      JSON.stringify(doc.Settings),
      sort,
      dir,
      grouping,
      index
    );
    count += 1;
  });
  return count;
}

/** Copy one artwork file into the artwork cache; returns the stored file name. */
async function copyArtwork(backup, artworkRoot, gameId, kind, rel, counters) {
  const src = artworkSourcePath(backup, rel);
  if (!src || !fs.existsSync(src)) {
    bump(counters, "missingArtwork");
    return null;
  }
  const sniffed = imageExtension(src);
  const ext = sniffed || ".bin";
  const dir = path.join(artworkRoot, gameId);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${kind}${ext}`;
  await fs.promises.copyFile(src, path.join(dir, file));
  return file;
}

/**
 * Run the import. Returns a summary; existing ids are skipped (idempotent).
 * `onProgress({ processed, total, imported })` is called as the loop advances.
 */
async function importBackup({ db, backupPath, artworkRoot, library, onProgress, copyArtwork: copyArt = true }) {
  const backup = loadBackup(backupPath);
  const counters = {};
  seedCategories(db, backup);
  const presetCount = importPresets(db, backup);
  const existing = new Set(db.prepare("SELECT id FROM games").all().map(row => row.id));
  const failures = [];
  let imported = 0;
  let skipped = 0;
  let failed = 0;
  let processed = 0;
  let categorized = 0;
  let described = 0;
  let lastReport = Date.now();
  const report = force => {
    if (typeof onProgress !== "function") return;
    const now = Date.now();
    if (!force && now - lastReport < 150) return;
    lastReport = now;
    onProgress({ processed, total: backup.games.length, imported });
  };

  for (const doc of backup.games) {
    processed++;
    const id = String(doc._id || "").toLowerCase();
    if (existing.has(id)) {
      skipped++;
      // libraries imported before categories existed: backfill the category links (idempotent)
      if (backfillCategories(db, id, doc.CategoryIds)) categorized++;
      if (backfillDescription(db, id, doc.Description)) described++;
      report();
      continue;
    }
    try {
      const { input, artwork } = mapGame(doc, backup, counters);
      library.createGame(db, input);
      if (copyArt) {
        for (const kind of ARTWORK_KINDS) {
          const rel = artwork[kind];
          if (!rel) continue;
          const file = await copyArtwork(backup, artworkRoot, id, kind, rel, counters);
          if (file) library.setMedia(db, id, kind, file);
        }
      }
      if (copyArt) {
        const metaLogo = path.join(backup.root, "ExtraMetadata", "games", id, "Logo.png");
        if (fs.existsSync(metaLogo)) {
          const dir = path.join(artworkRoot, id);
          fs.mkdirSync(dir, { recursive: true });
          await fs.promises.copyFile(metaLogo, path.join(dir, "logo.png"));
          library.setMedia(db, id, "logo", "logo.png");
        }
      }
      // setMedia bumps updated_at; restore the Playnite "Modified" timestamp
      if (input.updatedAt) library.updateGame(db, id, { updatedAt: input.updatedAt }, { automatic: true });
      imported++;
      report();
    } catch (error) {
      failed++;
      bump(counters, "failedGames");
      if (failures.length < 10) failures.push(`${doc.Name || id}: ${error.message}`);
      // a failed game may have written rows inside its own transaction only — createGame rolls back
      existing.delete(id);
    }
  }

  report(true);
  return {
    total: backup.games.length,
    imported,
    skipped,
    failed,
    failures,
    presets: presetCount,
    categorized,
    described,
    warnings: describeCounters(counters),
  };
}

module.exports = {
  loadBackup,
  mapGame,
  scanBackup,
  importBackup,
  importPresets,
  normalizeReleaseDate,
  linkKind,
  ARTWORK_KINDS,
};
