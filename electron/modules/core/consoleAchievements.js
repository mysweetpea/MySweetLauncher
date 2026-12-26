/**
 * Local console emulator trophy providers.
 *
 * RPCS3 (PS3) is the console platform the retro shelf currently ships, so the PS3 trophy reader
 * (TROPCONF.SFM / TROP_01.SFM + TROPUSR.DAT) is wired end to end. The trophy-conf parser is the
 * same SFM format used by Vita3K; PS4 (ShadPS4 TROP.XML) and Xbox 360 (Xenia GPD) readers can be
 * added here once those platforms exist in the retro library.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RARITY_TYPES = { P: "platinum", G: "gold", S: "silver", B: "bronze" };
// Hyphen (not colon): msp-artwork:// SAFE_ID only accepts [A-Za-z0-9-].
const RETRO_ID_PREFIX = "retro-";

function decodeCodePoint(value) {
  return Number.isFinite(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "";
}

function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => decodeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => decodeCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

/** Strip tags while protecting CDATA payloads (even ones containing "<tag>" text). */
function stripXmlTags(value) {
  const cdata = [];
  const masked = String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body) => {
    cdata.push(body);
    return `\u0000${cdata.length - 1}\u0000`;
  });
  // NUL-delimited placeholders keep CDATA bodies intact while tags are stripped
  // eslint-disable-next-line no-control-regex
  return masked.replace(/<[^>]+>/g, " ").replace(/\u0000(\d+)\u0000/g, (_, index) => cdata[Number(index)] || "");
}

function tagText(xml, tag) {
  const match = String(xml).match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decodeXml(stripXmlTags(match[1])).replace(/\s+/g, " ").trim() : "";
}

function attr(tag, name) {
  // Anchor to start/whitespace so "id" does not also match inside "group-id" / "entry-id".
  const match = String(tag).match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  return match ? decodeXml(match[2] ?? match[3] ?? "").trim() : "";
}

/** Reads a localized <name>/<detail> child, preferring lang="en". */
function localizedText(block, tag) {
  const all = [...String(block).matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "gi"))];
  if (!all.length) return "";
  const english = all.find(m => /^en(?:[-_]|$)/i.test(attr(`x ${m[1]}`, "lang")) || /^english/i.test(attr(`x ${m[1]}`, "lang")));
  const chosen = english || all[0];
  return decodeXml(stripXmlTags(chosen[2])).replace(/\s+/g, " ").trim();
}

/**
 * Parses a PS3/Vita TROPCONF.SFM (or TROP_01.SFM overlay) document.
 * Returns { npcommid, title, trophies:[{id, apiName, name, description, hidden, trophyType, category, categoryType}] }.
 */
function parseTrophyConfSfm(xml) {
  const text = String(xml || "").replace(/^\uFEFF/, "");
  const npcommid = tagText(text, "npid") || "";
  const title = tagText(text, "title-name");
  const groupNames = new Map();
  for (const match of text.matchAll(/<group\b([^>]*)>([\s\S]*?)<\/group>/gi)) {
    const id = attr(`x ${match[1]}`, "id");
    if (!id) continue;
    const name = localizedText(match[2], "name");
    if (name) groupNames.set(id, name);
  }
  const trophies = [];
  const seen = new Set();
  for (const match of text.matchAll(/<trophy\b([^>]*)>([\s\S]*?)<\/trophy>/gi)) {
    const attrs = `x ${match[1]}`;
    const rawId = attr(attrs, "id");
    if (rawId === "" || seen.has(rawId)) continue;
    seen.add(rawId);
    const id = Number(rawId);
    if (!Number.isInteger(id) || id < 0) continue;
    const ttype = (attr(attrs, "ttype") || "B").toUpperCase();
    const hiddenAttr = attr(attrs, "hidden").toLowerCase();
    const groupId = attr(attrs, "group-id") || attr(attrs, "groupid") || "";
    const body = match[2];
    const name = localizedText(body, "name") || `Trophy ${rawId}`;
    const description = localizedText(body, "detail") || localizedText(body, "description") || "";
    trophies.push({
      id,
      apiName: `trophy:${rawId}`,
      name,
      description,
      hidden: hiddenAttr === "yes" || hiddenAttr === "true" || hiddenAttr === "1",
      trophyType: RARITY_TYPES[ttype] || "bronze",
      category: groupId && groupId !== "0" ? groupNames.get(groupId) || "" : "",
      categoryType: groupId && groupId !== "0" ? "DLC" : "Base",
    });
  }
  trophies.sort((a, b) => a.id - b.id);
  return { npcommid, title, trophies };
}

/**
 * Parses an RPCS3 TROPUSR.DAT trophy-user table (big-endian TrophyFileHeader / table type 6).
 * Returns Map<number, { unlocked: boolean, unlockTime: number }> with unix seconds.
 */
function parseRpcs3Tropusr(buffer) {
  const out = new Map();
  if (!buffer || buffer.length < 0x50) return out;
  try {
    const tableCount = buffer.readUInt32BE(8);
    // The parser assumes a single type-6 user-trophy table at 0x30; reject other layouts loudly
    // (null) so the caller marks the set unreadable instead of reporting "no progress".
    if (tableCount !== 1) return null;
    const tableOff = 0x30;
    if (buffer.readUInt32BE(tableOff) !== 6) return null;
    const contentsSize = buffer.readUInt32BE(tableOff + 4);
    const entryCount = buffer.readUInt32BE(tableOff + 12);
    const entriesOff = Number(buffer.readBigUInt64BE(tableOff + 16));
    const entrySize = contentsSize + 0x10;
    if (entrySize < 0x30 || entriesOff < 0x30) return null;
    for (let i = 0; i < entryCount; i += 1) {
      const off = entriesOff + i * entrySize;
      if (off + 0x30 > buffer.length) break;
      if (buffer.readUInt32BE(off) !== 6) continue;
      const id = buffer.readUInt32BE(off + 16);
      const state = buffer.readUInt32BE(off + 20);
      const timestamp2 = buffer.readBigUInt64BE(off + 40);
      let unlockTime = 0;
      if (timestamp2 > 0n) {
        // Timestamp2 can be arbitrary in corrupt files: keep only representable unix seconds.
        const ticks = timestamp2 * 10n;
        const unixMs = (ticks - 621355968000000000n) / 10000n;
        const unixSec = unixMs / 1000n;
        if (unixSec > 0n && unixSec <= 253402300799n) unlockTime = Number(unixSec);
      }
      out.set(id, { unlocked: state === 1, unlockTime });
    }
  } catch {
    // truncated or unexpected file — treat as no data rather than failing the whole tick
  }
  return out;
}

function readFileMtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

const setCache = new Map();

/** Reads definitions + earned state from a single RPCS3 trophy set folder (cached by file mtimes). */
function readRpcs3Set(folder, { force = false } = {}) {
  const confFile = path.join(folder, "TROPCONF.SFM");
  const locFile = fs.existsSync(path.join(folder, "TROP_01.SFM")) ? path.join(folder, "TROP_01.SFM") : path.join(folder, "TROP.SFM");
  const usrFile = path.join(folder, "TROPUSR.DAT");
  const signature = `${readFileMtime(confFile)}:${readFileMtime(locFile)}:${readFileMtime(usrFile)}`;
  if (!force && setCache.has(folder) && setCache.get(folder).signature === signature) return setCache.get(folder);
  let base;
  try {
    base = parseTrophyConfSfm(fs.readFileSync(confFile, "utf8"));
  } catch {
    return null;
  }
  if (!base.trophies.length) return null; // truncated / malformed TROPCONF — treat as unreadable
  // English localized names live in TROP_01.SFM alongside the base definitions.
  if (fs.existsSync(locFile)) {
    try {
      const loc = parseTrophyConfSfm(fs.readFileSync(locFile, "utf8"));
      const locById = new Map(loc.trophies.map(t => [t.id, t]));
      for (const trophy of base.trophies) {
        const overlay = locById.get(trophy.id);
        if (!overlay) continue;
        // Ignore the parser's synthetic fallback so a partial translation never replaces a real base name.
        if (overlay.name && overlay.name !== `Trophy ${overlay.id}`) trophy.name = overlay.name;
        if (overlay.description) trophy.description = overlay.description;
      }
      if (!base.title && loc.title) base.title = loc.title;
    } catch {
      // keep base text
    }
  }
  let unlocked = new Map();
  if (fs.existsSync(usrFile)) {
    let parsed;
    try {
      parsed = parseRpcs3Tropusr(fs.readFileSync(usrFile));
    } catch {
      return null; // locked / vanished TROPUSR — mark this set failed, keep cached rows
    }
    if (!parsed) return null; // unexpected TROPUSR layout — treat the set as unreadable
    unlocked = parsed;
  }
  const definitions = base.trophies.map((trophy, index) => ({
    apiName: trophy.apiName,
    name: trophy.name,
    description: trophy.description,
    hidden: trophy.hidden,
    trophyType: trophy.trophyType,
    category: trophy.category,
    categoryType: trophy.categoryType,
    rarity: null,
    rarityLabel: "",
    sortOrder: index,
  }));
  const states = base.trophies.map(trophy => {
    const state = unlocked.get(trophy.id);
    return { apiName: trophy.apiName, earned: Boolean(state && state.unlocked), unlockTime: state ? state.unlockTime : 0 };
  });
  const set = {
    folder,
    npcommid: base.npcommid || path.basename(folder),
    title: base.title || "",
    definitions,
    states,
    signature,
  };
  setCache.set(folder, set);
  return set;
}

/** Finds every RPCS3 trophy set folder under the default home directories. */
function findRpcs3Sets(home) {
  const roots = [
    path.join(home, ".config", "rpcs3", "dev_hdd0", "home"),
    path.join(home, ".local", "share", "rpcs3", "dev_hdd0", "home"),
    path.join(home, ".var", "app", "net.rpcs3.RPCS3", "config", "rpcs3", "dev_hdd0", "home"),
    path.join(home, "Library", "Application Support", "rpcs3", "dev_hdd0", "home"),
  ];
  if (process.platform === "win32" || process.env.APPDATA) {
    roots.push(path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "rpcs3", "dev_hdd0", "home"));
  }
  const folders = [];
  const errors = [];
  const seen = new Set();
  for (const root of roots) {
    if (!fs.existsSync(root)) continue; // RPCS3 not present in this home
    let users = [];
    try {
      users = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory());
    } catch {
      errors.push(root);
      continue;
    }
    for (const user of users) {
      const trophyRoot = path.join(root, user.name, "trophy");
      if (!fs.existsSync(trophyRoot)) continue;
      let sets = [];
      try {
        sets = fs.readdirSync(trophyRoot, { withFileTypes: true }).filter(d => d.isDirectory());
      } catch {
        errors.push(trophyRoot);
        continue;
      }
      for (const entry of sets) {
        const folder = path.join(trophyRoot, entry.name);
        if (!fs.existsSync(path.join(folder, "TROPCONF.SFM"))) {
          // Only NPWR set folders missing their TROPCONF count as unhealthy; unrelated leftover
          // directories under trophy/ are ignored.
          if (/^NPWR\d+_\d+$/i.test(entry.name)) errors.push(folder);
          continue;
        }
        let real = folder;
        try {
          real = fs.realpathSync(folder);
        } catch {
          // fall back to the un-resolved path
        }
        if (seen.has(real)) continue;
        seen.add(real);
        folders.push(folder);
      }
    }
  }
  return { folders, errors };
}

function normalizeTitle(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[®™©]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/^the\s+/, "")
    .trim();
}

function loadRetroLibrary(retroDir) {
  const file = path.join(retroDir, "library.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    // Match electron/modules/retro/index.js's loader: refuse shapes the Retro UI itself rejects.
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.games) || !parsed.profiles || typeof parsed.profiles !== "object") {
      return { ok: false, games: [] };
    }
    return { ok: true, games: parsed.games };
  } catch {
    return { ok: false, games: [] };
  }
}

// Region / disc / version suffixes that make a sourceName a safe containment match after
// normalizeTitle() (normalizeTitle strips punctuation: "Celeste (USA)" → "celeste usa").
const REGION_SUFFIX = /^(?:(?:usa|eur|europe|jpn|japan|world|region|free|disc|rev|v?\d+)\s*)+$/i;

function matchesGame(gameKeys, setKey) {
  if (gameKeys.title === setKey) return true;
  if (gameKeys.source === setKey) return true;
  if (!setKey || !gameKeys.source.startsWith(setKey)) return false;
  const rest = gameKeys.source.slice(setKey.length).trim();
  return Boolean(rest) && REGION_SUFFIX.test(rest);
}

/**
 * Matches PS3 retro games to RPCS3 trophy sets by normalized title. Title keys must match exactly;
 * sourceName keys may add a region/disc suffix only (so "God of War" never grabs "God of War
 * Collection"). Returns {matched, ambiguous} so callers can keep rows for ambiguous games.
 */
function matchSetsDetailed(games, sets) {
  const ps3Games = games.filter(game => game && game.id && String(game.platform || "") === "ps3");
  const candidates = ps3Games.map(game => ({
    game,
    keys: { title: normalizeTitle(game.title), source: normalizeTitle(game.sourceName) },
  }));
  const matched = [];
  const ambiguous = [];
  const byGame = new Map();
  for (const set of sets) {
    const setKey = normalizeTitle(set.title);
    if (!setKey) continue;
    const hits = candidates.filter(({ keys }) => matchesGame(keys, setKey));
    if (hits.length !== 1) continue;
    const game = hits[0].game;
    const gameId = `${RETRO_ID_PREFIX}${game.id}`;
    if (!byGame.has(gameId)) byGame.set(gameId, { game, gameId, sets: [] });
    byGame.get(gameId).sets.push(set);
  }
  for (const entry of byGame.values()) {
    // Ambiguous when two trophy sets (e.g. US + EU NPWR sets) claim one game.
    if (entry.sets.length !== 1) {
      ambiguous.push(entry.gameId);
      continue;
    }
    matched.push({ game: entry.game, gameId: entry.gameId, set: entry.sets[0] });
  }
  return { matched, ambiguous };
}

function matchSetsToGames(games, sets) {
  return matchSetsDetailed(games, sets).matched;
}

/**
 * Syncs matched PS3 retro games into hidden `games` rows (so FK-bound achievement tables work),
 * removes stale retro rows, and returns watcher plan entries. Runs on every plan rebuild.
 */
function retroPlan(db, { retroDir, home = os.homedir(), now = new Date().toISOString() } = {}) {
  if (!retroDir) return [];
  const library = loadRetroLibrary(retroDir);
  if (!library.ok) return [];
  const { folders, errors } = findRpcs3Sets(home);
  const sets = [];
  let failed = errors.length;
  for (const folder of folders) {
    const set = readRpcs3Set(folder);
    if (set) sets.push(set);
    else failed += 1;
  }
  if (failed > 0) console.warn(`[achievements] RPCS3 trophy scan: ${failed} unreadable item(s); keeping cached retro rows`);
  const { matched, ambiguous } = matchSetsDetailed(library.games, sets);
  const upsert = db.prepare(
    `INSERT INTO games (id, name, sort_name, hidden, source, created_at, updated_at)
     VALUES (?, ?, ?, 1, 'retro', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       sort_name = excluded.sort_name,
       hidden = 1,
       source = 'retro',
       updated_at = excluded.updated_at
     WHERE games.name != excluded.name OR games.hidden != 1 OR games.source != 'retro'`
  );
  for (const { game, gameId, set } of matched) {
    const name = String(game.title || game.sourceName || set.title || "PS3 game").trim();
    upsert.run(gameId, name, name.toLowerCase(), now, now);
  }
  const keep = new Set([...matched.map(m => m.gameId), ...ambiguous]);
  // Only prune when the scan was healthy: an unreadable directory or half-written/unparsable
  // TROPCONF (failed > 0) must never cascade-delete cached retro achievements. A clean scan with
  // no sets (RPCS3 uninstalled / sets removed) is healthy and does prune.
  if (failed === 0) {
    const stale = db.prepare("SELECT id FROM games WHERE source = 'retro'").all();
    const remove = db.prepare("DELETE FROM games WHERE id = ?");
    for (const row of stale) if (!keep.has(row.id)) remove.run(row.id);
  }
  return matched.map(({ game, gameId, set }) => ({
    gameId,
    name: String(game.title || game.sourceName || set.title || "PS3 game").trim(),
    appid: "",
    emulator: "rpcs3",
    retro: true,
    trophyFolder: set.folder,
    prefix: "",
    appDir: "",
  }));
}

module.exports = {
  RETRO_ID_PREFIX,
  parseTrophyConfSfm,
  parseRpcs3Tropusr,
  readRpcs3Set,
  findRpcs3Sets,
  matchSetsToGames,
  retroPlan,
  normalizeTitle,
};
