/**
 * Playnite-style metadata enrichment (library-wide, dynamic).
 *
 * Games arrive from Steam/Epic/GOG launchers or folder scans with only a name, a path and a
 * launch target. This engine fills the gaps from the discovery service — IGN detail
 * (description, developer, publisher, release date, link, genres), the Epic Games Store
 * catalog for Epic-imported titles (long description, credits, tags, store link, official
 * key art), Steam data via /api/how-to-play (genres, user tags, play style, build version)
 * and artwork (official Steam assets, Epic key art / ranked art search with real dimension
 * validation) — and keeps refreshing stale metadata on every launch.
 *
 * Safety: fields the user edited are never overwritten — every value we write is remembered
 * in the per-game mark; a later refresh only replaces a field while it still equals the value
 * we applied. Manual artwork picks clear that kind from the mark. Emulator/ROM entries are skipped.
 */

import { isKnownGenreLabel, parsePlayableCategory, suggestFromMetadata, smartPlayableCategory, storeCategory, MODES } from "./categories.mjs";
import { getEpicGame, getHowToPlay, getGame, getIgnGame, searchGames, searchIgn, searchWebArtwork } from "./discoverApi.mjs";
import { integrationStart, integrationUpdate, integrationEnd } from "./integration.mjs";
import { PLACEHOLDER_STEAM_APPID, normalizeSteamAppid } from "./steamMatch.mjs";
import { LIBRETRO_ART_HOST_RE, libretroArtUrls, libretroSystem } from "./libretro.mjs";

export const ENRICH_MARKS_KEY = "msp:enrichMarks:v1";
// Backoff shared inside one pass (a failed art refresh is not hammered again for 30 min).
export const ENRICH_RETRY_MS = 30 * 60 * 1000;
// Missing Steam tags retry backoff: 15 min, 30 min, 1 h, ... capped at 7 days. New titles keep
// gaining Steam tags in the first days after release, and a transient service timeout must not
// leave a game permanently stuck on genre-only evidence.
export const META_RETRY_BASE_MS = 15 * 60 * 1000;
export const META_RETRY_MAX_MS = 7 * 24 * 60 * 60 * 1000;
// At most this many client-side image searches per enrichment run (each is a hidden window
// search, ~1-2 s; a big import fills its missing covers over a few passes instead of one long run).
export const WEB_ART_SEARCH_CAP = 12;
export const ART_REFRESH_MAX_FAILS = 3;
export const ENRICH_BATCH_LIMIT = 80;
export const ARTWORK_POLICY_VERSION = 6;
/** Bumped when the stored Steam "About this game" description is refreshed. */
export const ABOUT_POLICY_VERSION = 1;
/** Same ceiling as the library's description column (library.js DESCRIPTION_MAX). */
export const ABOUT_MAX_CHARS = 60000;
export const LINK_SWEEP_VERSION = 1;
export const EPIC_POLICY_VERSION = 1;

/** How long a failed artwork kind waits before a later enrichment pass retries it. */
const ART_PENDING_RETRY_MS = 6 * 60 * 60 * 1000;

/** Shapes the main process enforces on downloaded artwork (wrong aspect / too small = rejected). */
export const ART_CONSTRAINTS = {
  cover: { minWidth: 600, minHeight: 800, minRatio: 0.6, maxRatio: 0.72 },
  // Cover search prefilter for the manual picker's results (slightly looser than the download
  // gate). The automatic web pick uses the download gate itself so search and download agree.
  coverSearch: { minWidth: 500, minHeight: 700, minRatio: 0.6, maxRatio: 0.72 },
  // Epic's OfferImageTall is 1200×1600 (3:4, 0.75) — wider than Steam's 2:3 capsules.
  epicCover: { minWidth: 600, minHeight: 800, minRatio: 0.6, maxRatio: 0.78 },
  // Libretro box art is small and its shape follows the real box (SNES wide, PS1 square, PS2 tall).
  emuCover: { minWidth: 128, minHeight: 96, minRatio: 0.45, maxRatio: 1.9 },
  // A client-side image search hit for an emulation cover: any real box shape, but not a thumbnail.
  webCover: { minWidth: 450, minHeight: 380, minRatio: 0.5, maxRatio: 1.6 },
  background: { minWidth: 1280, minHeight: 640, minRatio: 1.45, maxRatio: 2.05 },
  backgroundUltra: { minWidth: 1280, minHeight: 480, minRatio: 2.05, maxRatio: 3.35 },
  icon: { minWidth: 96, minHeight: 96, minRatio: 0.72, maxRatio: 1.38 },
};

export const MODE_WORDS = new Set(
  MODES.flatMap(mode => [mode.label, ...(mode.subs || []).map(sub => sub.label)]).map(s => s.toLowerCase())
);
const EDITION_WORDS =
  /\b(digital deluxe|deluxe|ultimate|gold|complete|definitive|standard|premium|enhanced|collector'?s|game of the year|goty|remastered|remake|shareware|edition|v\d[\d.]*)\b/gi;
const FILLER_TOKENS = new Set(["the", "a", "an", "of", "and", "game", "on", "in", "for", "to"]);
// Extra tokens a messy library/folder title may carry beyond the clean store title.
const TITLE_NOISE_TOKENS = new Set([
  "free", "download", "downoad", "downlaod", "repack", "fitgirl", "dodi", "elamigos", "pc", "gog",
  "steam", "portable", "updated", "update", "all", "dlc", "bonus", "rip", "multi",
]);
const ROMAN = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9" };

const ARTIST_HOST_RE =
  /deviantart|wixmp|artstation|squarespace|behance|fandom|wikipedia|pinimg|pinterest|amazon\.|comichub|displate|redbubble|etsy|ebay|imdb|filmaffinity/i;
const RETAIL_HOST_RE =
  /pacn\.ws|play-asia|wog\.ch|allegro|videogamesplus|platekompaniet|gamestop|bestbuy|walmart|target\.com|bol\.com|cdkeys|g2a\.|eneba|kinguin|mmoga|instant-gaming|gamivo|igm\.gg|worldofgames|shopto|base\.com/i;
const CONSOLE_TEXT_RE = /\b(ps5|ps4|ps3|playstation|play station|xbox|series x|nintendo|switch|steelbook)\b/i;
const COMIC_TEXT_RE = /\b(comic|comics|issue|tpb|manga|fan ?art|deviantart|artstation|concept art|artwork by|poster|posters|variant)\b|#\d+/i;
const CONCEPT_TEXT_RE = /\b(concept art|fan ?art|artwork by|deviantart|artstation)\b/i;
const WALLPAPER_HOST_RE =
  /hdqwalls|wallpapersden|4kwallpapers|alphacoders|xtrafondos|wallpaperaccess|wallpapercave|wallpaperflare|wallpaperscraft|wallpapercg|motionbgs|wallpapershome|uhdpaper|ytimg/i;

const compact = value =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/** Search-friendly title: strips ™/® and edition noise ("Far Cry 4 Gold Edition" → "Far Cry 4"). */
export function searchTitle(name) {
  return String(name || "")
    .replace(/[™®©]/g, " ")
    .replace(EDITION_WORDS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleTokens(name) {
  const raw = searchTitle(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ");
  const seen = new Set();
  const out = [];
  for (const token of raw.split(/[^a-z0-9]+/)) {
    if (!token || FILLER_TOKENS.has(token)) continue;
    const value = ROMAN[token] || token;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

const nameOf = value => (typeof value === "string" ? value : String(value?.name || ""));
export const namesOf = list => (Array.isArray(list) ? list : []).map(nameOf).filter(Boolean);

export function uniqueByCase(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const value = String(raw || "").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

// ------------------------------------------------------------------ Epic catalog mapping

/** True for entries imported from the official Epic Games Launcher. */
export function isEpicImported(game) {
  return Boolean(game && game.imported && game.imported.source === "epic");
}

/** EGL AppName is `namespace:itemId:artifactId`; the namespace narrows Epic catalog search. */
export function epicNamespaceFor(game) {
  if (!isEpicImported(game)) return "";
  const raw = String(game.imported.externalId || "");
  const cut = raw.indexOf(":");
  return cut > 0 ? raw.slice(0, cut).trim() : "";
}

const EPIC_GENRE_TAGS = new Map([
  ["action", "Action"],
  ["action-adventure", "Adventure"],
  ["adventure", "Adventure"],
  ["shooter", "Shooter"],
  ["third-person shooter", "Shooter"],
  ["first-person shooter", "Shooter"],
  ["rpg", "RPG"],
  ["role-playing", "RPG"],
  ["strategy", "Strategy"],
  ["simulation", "Simulation"],
  ["sports", "Sports"],
  ["racing", "Racing"],
  ["puzzle", "Puzzle"],
  ["horror", "Horror"],
  ["platformer", "Platformer"],
  ["fighting", "Fighting"],
  ["battle royale", "Battle Royale"],
  ["survival", "Survival"],
  ["mmo", "MMO"],
  ["indie", "Indie"],
  ["rhythm", "Rhythm"],
  ["party", "Party"],
  ["sandbox", "Sandbox"],
  ["stealth", "Stealth"],
  ["roguelike", "Roguelike"],
  ["metroidvania", "Metroidvania"],
  ["free to play", "Free-to-Play"],
]);

const EPIC_TAG_NOISE = new Set([
  "windows",
  "mac os",
  "macos",
  "linux",
  "ios",
  "android",
  "controller support",
  "cloud saves",
  "achievements",
  "cross platform",
  "cross-platform",
  "in-app purchases",
  "recommend this game",
  "amazing characters",
  "amazing storytelling",
  "extremely fun",
  "quickly understand the controls",
  "beautiful visuals",
  "great for quick sessions",
  "diverse characters",
  "playful visuals",
  "creative community",
  "competitive community",
]);

/** Epic's tags mix genres, marketing phrases and platform labels; keep useful genre labels only. */
export function epicGenreNames(epic) {
  const out = [];
  if (!epic || !Array.isArray(epic.tags)) return out;
  for (const tag of epic.tags) {
    const genre = EPIC_GENRE_TAGS.get(String(tag || "").trim().toLowerCase());
    if (genre && !out.includes(genre)) out.push(genre);
  }
  return out;
}

/** Epic tags filtered for meaningful metadata (platform labels, mode words and promo fluff removed). */
export function epicTagNames(epic) {
  const out = [];
  const seen = new Set();
  if (!epic || !Array.isArray(epic.tags)) return out;
  for (const tag of epic.tags) {
    const value = String(tag || "").trim();
    const key = value.toLowerCase();
    if (!key || seen.has(key) || EPIC_TAG_NOISE.has(key) || MODE_WORDS.has(key)) continue;
    if (EPIC_GENRE_TAGS.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/** Shared IGN + Epic field policy: the richer description wins; Epic credits/dates win when present. */
export function mergedMetadataFields(ign = null, epic = null) {
  if (epic && epic.matched === false) epic = null;
  const ignDescription = String((ign && (ign.description || ign.summary)) || "").trim();
  const epicDescription = String((epic && epic.description) || "").trim();
  return {
    description: epicDescription.length > ignDescription.length ? epicDescription : ignDescription,
    developer: String((epic && epic.developer) || (ign && namesOf(ign.producers)[0]) || "").trim(),
    publisher: String((epic && epic.publisher) || (ign && namesOf(ign.publishers)[0]) || "").trim(),
    releaseDate: String((epic && epic.releaseDate) || (ign && ign.releaseDate) || "").trim(),
  };
}

export function isEpicStoreUrl(url) {
  const raw = String(url || "");
  // Reject whitespace/control characters before URL parsing normalizes them: linksToText writes
  // one `label | url` per line, so a newline would inject extra lines into the links field.
  if (!raw || /[\u0000-\u001f\u007f\s]/.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return /(^|\.)store\.epicgames\.com$/i.test(parsed.hostname) && /^\/(?:[a-z]{2}-[a-z]{2}\/)?p\/[^/\s]+/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** How well a candidate title matches a library title (0 = not the same game). */
export function titleMatchScore(libraryTitle, candidateName) {
  const target = titleTokens(libraryTitle);
  const cand = titleTokens(candidateName);
  if (!target.length || !cand.length) return 0;
  const targetSet = new Set(target);
  const candSet = new Set(cand);
  const equal = target.every(t => candSet.has(t)) && cand.every(t => targetSet.has(t));
  if (equal) return 100;
  // The library/folder title may carry junk ("Free Download", "FitGirl", ...) on top of the clean title.
  const missing = target.filter(t => !candSet.has(t));
  const extra = cand.filter(t => !targetSet.has(t));
  if (!extra.length && missing.length && missing.length <= 4 && missing.every(t => TITLE_NOISE_TOKENS.has(t))) {
    return 85;
  }
  return 0;
}

/**
 * True only when a resolved Steam store name clearly belongs to a different game: no shared
 * title word and neither compact name contains the other. Stylised suffixes (®, ": Season 5",
 * "Legacy", "... Playtest") stay valid, so a correct link is never rejected (unlike the strict
 * titleMatchScore used for metadata picks).
 */
export function steamNamesConflict(libraryTitle, storeName) {
  const normalize = value =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/['’`]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const stop = new Set(["the", "of", "a", "an", "and", "to", "in", "on", "for", "with", "edition", "game"]);
  const tokens = value => normalize(value).split(/\s+/).filter(token => token && !stop.has(token));
  const target = tokens(libraryTitle);
  const candidate = tokens(storeName);
  if (!target.length || !candidate.length) return false;
  const candidateSet = new Set(candidate);
  if (target.some(token => candidateSet.has(token))) return false;
  const a = normalize(libraryTitle).replace(/\s+/g, "");
  const b = normalize(storeName).replace(/\s+/g, "");
  return !(a && b && (a.includes(b) || b.includes(a)));
}

/** Best IGN search row for a library title; rejects partial matches like "Invincible" for "Invincible VS". */
export function pickBestIgnResult(results, title) {
  let best = null;
  let bestScore = 0;
  for (const item of results || []) {
    if (!item || !item.slug) continue;
    const names = [item.name, ...(Array.isArray(item.altNames) ? item.altNames : [])];
    let score = 0;
    for (const name of names) score = Math.max(score, titleMatchScore(title, name));
    if (!score) continue;
    const platforms = (item.platforms || []).map(p => String(p).toLowerCase());
    if (platforms.some(p => p === "pc" || p.includes("windows"))) score += 4;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best && bestScore >= 85 ? best : null;
}

function hostOf(url) {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

function coreTokens(title) {
  return titleTokens(title).filter(t => t && !TITLE_NOISE_TOKENS.has(t));
}

const STEAM_HOST_RE = /(^|\.)steamstatic\.com$/i;
const STEAM_HERO_BG_RE = /\/library_hero(?:_2x)?\.(?:jpe?g|png)$/i;
const STEAM_GENERATED_BG_RE = /page_bg_(?:generated|v\d+)/i;

function pathOf(url) {
  try {
    return new URL(String(url || "")).pathname.toLowerCase();
  } catch {
    return "";
  }
}

/** True only for Steam-hosted library hero art (never a third-party path that ends the same way). */
function isSteamHeroBackground(url) {
  return STEAM_HOST_RE.test(hostOf(url)) && STEAM_HERO_BG_RE.test(pathOf(url));
}

/** True only for Steam-hosted generated page fills (never a third-party path with the same name). */
function isSteamGeneratedBackground(url) {
  return STEAM_HOST_RE.test(hostOf(url)) && STEAM_GENERATED_BG_RE.test(pathOf(url));
}

/** A generated Steam page fill may be kept only when the current art policy chose it. */
function isKeptGeneratedBackground(kind, url, artV) {
  return kind === "background" && artV === ARTWORK_POLICY_VERSION && isSteamGeneratedBackground(url);
}

/** An existing non-manual background with no known applied-art provenance needs Steam art. */
function backgroundNeedsSteamRefresh(game, mark, manualArt) {
  return (
    Boolean(game.media?.background) &&
    !manualArt.background &&
    !(mark && mark.applied && mark.applied.art && mark.applied.art.background)
  );
}

/** True when the stored background cannot be refreshed until a Steam appid is known. */
function backgroundUnrefreshableWithoutSteam(game, mark, manualArt) {
  const applied = mark && mark.applied && mark.applied.art && mark.applied.art.background;
  return (
    Boolean(game.media?.background) &&
    !manualArt.background &&
    (!applied || isSteamGeneratedBackground(applied))
  );
}

/** True when an existing artwork URL passes the source quality gate for that kind. */
export function artUrlAllowed(kind, url, { allowGenerated = false, allowConsole = false } = {}) {
  const host = hostOf(url);
  if (!host) return false;
  if (ARTIST_HOST_RE.test(host) || RETAIL_HOST_RE.test(host)) return false;
  const path = pathOf(url);
  if (!path) return false;
  if (kind === "cover" && !allowConsole && /(^|[\/_-])(ps5|ps4|playstation|xbox|switch|steelbook)([\/_.-]|$)/.test(path)) return false;
  if (kind === "background" && /concept|fan[_-]?art|artstation|squarespace|deviantart/.test(path)) return false;
  if (kind === "background" && WALLPAPER_HOST_RE.test(host)) return false;
  // Steam's page_bg_generated_* is a blue-graded UI fill generated from the store page, not key art.
  if (kind === "background" && STEAM_GENERATED_BG_RE.test(path) && !allowGenerated) return false;
  return true;
}

/** Whether an existing media file passes the artwork policy (shape + source). */
const EPIC_ART_HOST_RE = /(^|\.)(?:epicgames\.com|unrealengine\.com)$/i;

function artworkLimits(kind, { epicCover = false, heroBackground = false, libretroCover = false } = {}) {
  if (epicCover) return ART_CONSTRAINTS.epicCover;
  if (libretroCover) return ART_CONSTRAINTS.emuCover;
  if (kind === "cover") return ART_CONSTRAINTS.cover;
  if (kind === "background") return heroBackground ? ART_CONSTRAINTS.backgroundUltra : ART_CONSTRAINTS.background;
  return ART_CONSTRAINTS.icon;
}

export function existingArtOk(kind, url, info, options = {}) {
  if (!info || !info.width || !info.height) return false;
  // Libretro box art and emulation web-search covers follow the real box shape (SNES wide,
  // PS1/DS square) and live on console-named paths, so they skip the PC-cover rules.
  const emuCover = Boolean(options.emuCover) || (kind === "cover" && LIBRETRO_ART_HOST_RE.test(hostOf(url) || ""));
  if (url && !artUrlAllowed(kind, url, { ...options, allowConsole: emuCover })) return false;
  // Epic's official 3:4 key art is accepted on download with ART_CONSTRAINTS.epicCover; the
  // saved-file check must use the same allowance or every pass re-downloads it forever.
  const limits = artworkLimits(kind, {
    epicCover: kind === "cover" && EPIC_ART_HOST_RE.test(hostOf(url) || ""),
    heroBackground: kind === "background" && isSteamHeroBackground(url),
    libretroCover: emuCover,
  });
  const ratio = info.width / info.height;
  if (limits.minWidth && info.width < limits.minWidth) return false;
  if (limits.minHeight && info.height < limits.minHeight) return false;
  if (limits.minRatio && ratio < limits.minRatio) return false;
  if (limits.maxRatio && ratio > limits.maxRatio) return false;
  return true;
}

/** Results must actually mention the game (rejects art for other games returned by image search). */
function resultMentionsTitle(item, title) {
  const tokens = coreTokens(title);
  if (!tokens.length) return true;
  // Only the result title counts (URL hashes contain random digits that must not make "High on Life"
  // pass as "High On Life 2"), and tokens are compared with the same roman-numeral normalisation.
  const hay = new Set(titleTokens(item.title || ""));
  return tokens.every(token => hay.has(token));
}

/** Hard filter for an art-search result before scoring. */
export function isArtResultAllowed(item, kind, title, options = {}) {
  const w = Number(item?.w || 0);
  const h = Number(item?.h || 0);
  if (!w || !h || !item?.url) return false;
  const ratio = w / h;
  const host = hostOf(item.url);
  const text = `${item.title || ""} ${item.url || ""}`;
  const path = pathOf(item.url);
  if (ARTIST_HOST_RE.test(host) || RETAIL_HOST_RE.test(host)) return false;
  const officialSteamAsset = item.source === "steam" && /steamstatic\.com/i.test(host);
  if (!officialSteamAsset && !resultMentionsTitle(item, title)) return false;
  if (kind === "cover") {
    const geometry = options.limits || ART_CONSTRAINTS.coverSearch;
    if (w < geometry.minWidth || h < geometry.minHeight || ratio < geometry.minRatio || ratio > geometry.maxRatio) return false;
    if (!options.allowConsole && CONSOLE_TEXT_RE.test(text)) return false;
    if (COMIC_TEXT_RE.test(text)) return false;
    return true;
  }
  if (kind === "background") {
    if (WALLPAPER_HOST_RE.test(host)) return false;
    if (STEAM_GENERATED_BG_RE.test(path)) return false;
    if (ratio < 1.45 || ratio > 2.05 || w < 1280 || h < 640) return false;
    if (CONCEPT_TEXT_RE.test(text)) return false;
    return true;
  }
  if (kind === "icon") {
    if (ratio < 0.72 || ratio > 1.38 || w < 96 || h < 96) return false;
    return true;
  }
  return false;
}

/** Higher is better; filters out wrong shapes, console covers, comic/concept art and retail shots. */
export function scoreArtResult(item, kind, title, options = {}) {
  if (!isArtResultAllowed(item, kind, title, options)) return -Infinity;
  const w = Number(item.w);
  const h = Number(item.h);
  const ratio = w / h;
  const host = hostOf(item.url);
  const resultTitle = String(item.title || "");
  const compactTitle = compact(searchTitle(title));
  let score = 40;
  if (compactTitle.length >= 4) {
    if (compact(`${resultTitle} ${item.url}`).includes(compactTitle)) score += 22;
    else {
      const tokens = coreTokens(title);
      let hits = 0;
      const haystack = compact(`${resultTitle} ${item.url}`);
      for (const token of tokens) if (haystack.includes(token)) hits += 1;
      score += Math.min(18, hits * 6);
    }
  }
  if (kind === "cover") {
    if (ratio >= 0.63 && ratio <= 0.7) score += 15;
    if (w >= 1000) score += 6;
    else if (w >= 700) score += 3;
    if (item.source === "steam") score += 25;
    if (/gamerant|gamingbible|dexerto|thegamer|screenrant|gamesradar|ign\.com/i.test(host)) score += 4;
    if (/cover art|box art|boxart/i.test(resultTitle)) score += 8;
    // MobyGames "cover or packaging material" galleries mix front, back and spine scans.
    if (/packaging material|back cover|spine/i.test(resultTitle)) score -= 6;
    if (/^images\.igdb\.com$/i.test(host)) score += 10; // curated official covers
    if (/deluxe|ultimate|premium|collector|digital edition/i.test(resultTitle)) score -= 12;
  } else if (kind === "background") {
    if (ratio >= 1.7 && ratio <= 1.87) score += 25;
    else if (ratio >= 1.5 && ratio <= 2.0) score += 12;
    if (w >= 1920) score += 10;
    if (w >= 2560) score += 4;
    if (/image\.api\.playstation\.com|shared\.(fastly|akamai)\.steamstatic\.com|store_item_assets|steamstatic\.com/i.test(item.url)) score += 16;
    // the store page's generated fill (page_bg_generated) is a crop, not key art
    if (/key-?art|keyart|background|hero|page_bg(?!_generated)/i.test(item.url)) score += 12;
    if (compact(`${host} ${item.url}`).includes(compactTitle) && compactTitle.length >= 6) score += 12;
    if (/paramaountgames|paramountgames|capcom-games|ioi\.dk|s-game|playstation\.com/i.test(`${host}${item.url}`)) score += 8;
    // official Steam art (screenshots + key art of the exact app) beats web scrapes: a scraped
    // wallpaper can be for a different game that shares the name (a VALORANT agent called Deadlock)
    if (item.source === "steam") score += 25;
    if (item.source === "ign") score += 2;
  } else if (kind === "icon") {
    if (ratio >= 0.9 && ratio <= 1.1) score += 12;
    if (w >= 256) score += 6;
    if (item.source === "ign") score += 4;
  }
  return score;
}

/** Filter + rank raw art-search results for a kind. */
export function rankArtResults(results, kind, title, options = {}) {
  return (results || [])
    .map(item => ({ item, score: scoreArtResult(item, kind, title, options) }))
    .filter(entry => entry.score > -Infinity)
    .sort((a, b) => b.score - a.score || Number(b.item.w || 0) - Number(a.item.w || 0))
    .map(entry => ({ ...entry.item, score: entry.score }));
}

/** Which store category an imported entry belongs to (from the importer source). */
export function storeForGame(game) {
  const imported = String(game?.imported?.source || "").toLowerCase();
  const source = String(game?.source || "").toLowerCase();
  if (imported === "steam" || /steam/.test(source)) return { id: "steam", name: "" };
  if (imported === "epic" || /epic/.test(source)) return { id: "epic", name: "" };
  if (imported === "gog" || /\bgog\b/.test(source)) return { id: "gog", name: "" };
  if (imported === "lutris" || /lutris/.test(source)) return { id: "other", name: "Lutris" };
  if (imported === "folder" || /^folder scan$/.test(source)) return { id: "other", name: "Folder Scan" };
  return { id: "other", name: "" };
}

/** Steam app id from the importer record or any Steam store link. */
export function appidForGame(game) {
  const imported = game?.imported;
  if (imported && imported.source === "steam" && /^\d+$/.test(String(imported.externalId || ""))) {
    return normalizeSteamAppid(imported.externalId);
  }
  for (const link of game?.links || []) {
    const match = /(?:steamcommunity\.com|store\.steampowered\.com)\/apps?\/(\d+)/i.exec(String(link?.url || ""));
    const id = match ? normalizeSteamAppid(match[1]) : "";
    if (id) return id;
  }
  return "";
}

/** Steam store link row for an appid (the shape the Edit dialog / enrichment write). */
export function steamStoreLink(appid) {
  return { kind: "store", label: "Steam", url: `https://store.steampowered.com/app/${String(appid || "").trim()}` };
}

/**
 * Pick the Steam store search candidate for a library title. Only a single exact title
 * match (score 100, ignoring edition words / trademark marks) is accepted automatically;
 * anything less becomes a "possible match" the owner can confirm or dismiss.
 */
export function pickSteamCandidate(results, title) {
  const list = (Array.isArray(results) ? results : []).filter(
    item => item && /^\d+$/.test(String(item.appid || "")) && String(item.appid) !== PLACEHOLDER_STEAM_APPID && item.name
  );
  if (!list.length) return { exact: null, review: null };
  const scored = list
    .map(item => ({ item, score: titleMatchScore(title, item.name) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return { exact: null, review: null };
  const exact = scored.filter(entry => entry.score === 100);
  if (exact.length === 1) return { exact: { appid: String(exact[0].item.appid), name: exact[0].item.name }, review: null };
  const top = exact.length > 1 ? exact[0] : scored[0];
  return { exact: null, review: { appid: String(top.item.appid), name: top.item.name } };
}

const STEAM_LINK_ROW_RE = /(?:steamcommunity\.com|store\.steampowered\.com)\/apps?\/(\d+)/i;

/**
 * Does this game still need the automatic Steam-match sweep? Games whose appid is already
 * known from a Steam import or the achievements link get one pass to backfill the link row;
 * unmatched games are searched once, then backed off ("not on Steam"; old "review" marks wait
 * out the same weekly backoff since the UI no longer surfaces possible matches).
 */
export function steamSweepNeeded(game, mark) {
  if (!game || isEmulatedEntry(game)) return false;
  if ((game.links || []).some(link => STEAM_LINK_ROW_RE.test(String(link?.url || "")))) return false;
  // Only explicit bindings (Steam import, Steam/IGN links) may seed metadata. An appid the
  // achievements watcher read out of an executable folder is not proof this entry is that game.
  const known = steamAppidHint(game);
  if (known) return Number(mark?.linkV || 0) < LINK_SWEEP_VERSION;
  // One sweep per entry: a settled mark is never re-searched on a timer (Find on Steam stays manual).
  if (mark && (mark.review || mark.steamNone)) return false;
  return !mark || Number(mark.linkV || 0) < LINK_SWEEP_VERSION;
}

/** Steam store search → accepted exact match, possible match, or nothing (null on network error). */
export async function findSteamMatch({ game, title, services = DEFAULT_SERVICES }) {
  let results;
  try {
    results = await services.searchGames(searchTitle(title || game.name) || game.name);
  } catch (error) {
    return null;
  }
  const picked = pickSteamCandidate(results, game.name);
  if (picked.exact) {
    if (typeof services.getGame === "function") {
      try {
        const detail = await services.getGame(picked.exact.appid);
        const storeName = detail && detail.data ? detail.data.name : "";
        if (storeName && titleMatchScore(game.name, storeName) !== 100) {
          return { exact: null, review: picked.review || { appid: picked.exact.appid, name: storeName } };
        }
      } catch (error) {
        // verification unavailable: the exact store search hit still stands
      }
    }
    return { exact: picked.exact, review: null };
  }
  return { exact: null, review: picked.review };
}

/** ROM entries and emulator-launched games never take Steam metadata. */
function isEmulatedEntry(game) {
  return (
    Boolean(game?.imported?.source?.startsWith?.("rom:")) ||
    /rom scan/i.test(String(game?.source || "")) ||
    Boolean(game?.launchConfig && game.launchConfig.runner === "emulator")
  );
}

/** Steam appid an entry is explicitly bound to (own import id or a Steam link). */
function steamAppidHint(game) {
  return (
    appidForGame(game) || (game && game.steam && game.steam.appid && game.steam.source === "import" ? String(game.steam.appid) : "")
  );
}

/** Shared about-text gate: needs a known appid, no manual description and one attempt per entry. */
function aboutWantedByMark(game, mark, appid) {
  if (!appid) return false;
  if (manualFieldsOf(game, mark).description) return false;
  if (Number(mark?.aboutV || 0) >= ABOUT_POLICY_VERSION) return false;
  // a tried store-detail fetch is remembered: the about text is a one-time backfill, not a timer
  if (mark && mark.aboutTriedAt) return false;
  return true;
}

/**
 * Steam-appid games: the store's "About this game" HTML (pictures and loops included) is what the
 * detail page shows, so it is stored as the description once — the editor then edits that text.
 */
export function aboutNeeded(game, mark) {
  if (!game || isEmulatedEntry(game)) return false;
  return aboutWantedByMark(game, mark, steamAppidHint(game));
}

/**
 * Does this game need a metadata pass? Background integration is for NEW entries only: an
 * unmarked entry (fresh import/scan), a rename, or a metadata-policy bump. A marked entry is
 * never re-checked on a timer — the whole library used to re-integrate every launch otherwise.
 * Manual "Refresh metadata" in Edit game still re-runs a pass on demand.
 */
export function needsEnrichment(game, mark, now = Date.now()) {
  if (!game || isEmulatedEntry(game)) return false;
  if (mark && mark.name && mark.name !== game.name) return true;
  if (!mark) return true;
  if (isEpicImported(game) && Number(mark.epicV || 0) < EPIC_POLICY_VERSION) return true;
  // A Steam-linked entry with no user tags yet gets retried on the metaTags backoff schedule
  // (legacy marks without metaRetryAt are due immediately). Manual tags/genres/categories pin
  // the entry — don't keep poking it.
  const tagsEmpty = !Array.isArray(game.tags) || game.tags.length === 0;
  if (steamAppidHint(game) && tagsEmpty) {
    const manualMeta = manualFieldsOf(game, mark);
    if (!manualMeta.tags && !manualMeta.genres && !manualMeta.categories) {
      const retryAt = Number(mark.metaRetryAt || 0);
      if (!retryAt || now >= retryAt) return true;
    }
  }
  return false;
}

export function readEnrichMarks() {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return {};
    const parsed = JSON.parse(localStorage.getItem(ENRICH_MARKS_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeEnrichMarks(marks) {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return;
    localStorage.setItem(ENRICH_MARKS_KEY, JSON.stringify(marks || {}));
  } catch {
    // storage full/blocked — enrichment still works, just rechecks next launch
  }
}

const ARTWORK_KINDS = ["icon", "cover", "background", "logo"];

/** Mark a manually chosen (or deliberately removed) artwork as the owner's — auto never replaces it. */
export function markArtworkManual(gameId, kind, state = "set") {
  const marks = readEnrichMarks();
  const mark = marks[gameId] || { name: "", at: 0, artV: ARTWORK_POLICY_VERSION };
  mark.manual = mark.manual && typeof mark.manual === "object" ? mark.manual : {};
  mark.manual.fields = mark.manual.fields && typeof mark.manual.fields === "object" ? mark.manual.fields : {};
  mark.manual.art = mark.manual.art && typeof mark.manual.art === "object" ? mark.manual.art : {};
  const kinds = kind ? [kind] : ARTWORK_KINDS;
  for (const entry of kinds) {
    mark.manual.art[entry] = state === "cleared" ? "cleared" : "set";
    if (mark.applied && mark.applied.art) delete mark.applied.art[entry];
  }
  marks[gameId] = mark;
  writeEnrichMarks(marks);
}

/** Release the localStorage manual artwork marker for the given kinds (after the DB lock is cleared). */
export function clearArtworkManual(gameId, kinds = null) {
  const marks = readEnrichMarks();
  const mark = marks[gameId];
  const manual = mark && mark.manual && mark.manual.art;
  if (!manual) return;
  const list = typeof kinds === "string" ? [kinds] : kinds;
  const targets = list === null || list === undefined ? ARTWORK_KINDS : list;
  if (!targets.length) return;
  let changed = false;
  for (const kind of targets) {
    if (Object.prototype.hasOwnProperty.call(manual, kind)) {
      delete manual[kind];
      changed = true;
    }
  }
  if (!changed) return;
  if (!Object.keys(manual).length) delete mark.manual.art;
  if (mark.manual && !Object.keys(mark.manual.art || {}).length && !Object.keys(mark.manual.fields || {}).length) {
    delete mark.manual;
  }
  writeEnrichMarks(marks);
}

/** Manual markers can live in the envelope (DB manual markers) and/or the legacy localStorage mark. */
function manualFieldsOf(game, mark) {
  return { ...((mark && mark.manual && mark.manual.fields) || {}), ...((game && game.manual && game.manual.fields) || {}) };
}

function manualArtOf(game, mark) {
  return { ...((mark && mark.manual && mark.manual.art) || {}), ...((game && game.manual && game.manual.art) || {}) };
}

const steamCdn = (appid, file) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/${file}`;

/** A truncated about text keeps at least this share of the limit before snapping back to a tag end. */
const HTML_CLIP_MIN_KEEP = 0.6;

/**
 * Cut HTML at the last complete tag before the limit so the stored markup stays whole. If the
 * slice has no tag end near its end (one long paragraph, an oversized <img>), take the raw cut —
 * a tiny prefix would lose far more than an unclosed tag costs (the renderer tolerates those).
 */
function clipHtml(html, max) {
  const text = String(html || "").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const tagEnd = cut.lastIndexOf(">");
  return tagEnd >= max * HTML_CLIP_MIN_KEEP ? cut.slice(0, tagEnd + 1) : cut;
}

/**
 * Build the update patch from fetched metadata. `mark` is the previous enrich mark (or null).
 * Only empty fields — or fields still holding the exact value we wrote earlier — are replaced.
 */
export function buildEnrichment(game, { ign = null, howto = null, epic = null, detail = null } = {}, mark = null) {
  if (epic && epic.matched === false) epic = null;
  const applied = (mark && mark.applied) || {};
  const manual = manualFieldsOf(game, mark);
  const canSet = (current, key, next) =>
    !manual[key] &&
    String(current ?? "") !== String(next ?? "") &&
    (!String(current ?? "").trim() || (mark && String(current) === applied[key]));
  const patch = {};
  const appliedNext = { ...applied };

  const steam = howto && howto.matched ? howto : null;
  const epicGenres = epicGenreNames(epic);
  const ignGenres = uniqueByCase([...(ign?.genres || []), ...epicGenres]);
  const genres = uniqueByCase([...(steam?.genres || []), ...ignGenres]);
  const genreKeys = new Set(genres.map(g => g.toLowerCase()));
  // Chips/storage hide tags that duplicate a genre or mode word, but scoring must see the raw
  // Steam crowd tags: filtering "Horror"/"Survival" out of the tags array made RE4 → Story Rich,
  // R.E.P.O → Stealth and Palworld → Open World even though those tags are the strongest signal.
  const rawTags = uniqueByCase([...(steam?.tags || []), ...epicTagNames(epic)]);
  const tags = rawTags.filter(
    tag => !genreKeys.has(tag.toLowerCase()) && !MODE_WORDS.has(tag.toLowerCase())
  );
  const hint = suggestFromMetadata({ genres, tags: rawTags, features: ign?.features, categories: ign?.genres });
  // IGN-only entries (e.g. a folder-scan console/PC title) carry genres but no play-style
  // categories; default to singleplayer instead of dropping the Playable row entirely. Steam/Epic
  // backed entries without a mode signal stay unset rather than guessing singleplayer, and a game
  // already linked to a Steam appid is never treated as IGN-only just because a Steam lookup failed.
  const hasSteamRef =
    Boolean(steamAppidHint(game)) ||
    (game.links || []).some(link => STEAM_LINK_ROW_RE.test(String(link?.url || "")));
  const ignOnlyEvidence =
    Boolean(ign) && !steam && !epic && !hasSteamRef && (genres.length > 0 || rawTags.length > 0);
  const mode = steam?.mode || hint.mode || (ignOnlyEvidence ? "singleplayer" : "");
  const sub = steam?.sub || hint.sub || "";
  const tagVotes = steam && steam.tagVotes && typeof steam.tagVotes === "object" ? steam.tagVotes : null;
  const adultOnly = Boolean(steam && steam.adultOnly);

  const aboutHtml = clipHtml((detail && detail.aboutHtml) || "", ABOUT_MAX_CHARS);
  const currentDescription = String(game.description || "");
  if (ign || epic || aboutHtml) {
    const merged = mergedMetadataFields(ign, epic);
    // Steam's about text replaces the import blurb (or whatever automation last wrote) once, so
    // the stored description is the text the detail page actually renders. A blank description is
    // always replaceable; when the store has no about text the fetched blurb fills it below.
    const aboutReplaceable =
      !currentDescription.trim() ||
      (Number((mark && mark.aboutV) || 0) < ABOUT_POLICY_VERSION &&
        (applied.description === undefined || currentDescription === String(applied.description)));
    if (aboutHtml && !manual.description && currentDescription !== aboutHtml && aboutReplaceable) {
      patch.description = aboutHtml;
      appliedNext.description = aboutHtml;
    } else if (!aboutHtml && merged.description && canSet(game.description, "description", merged.description)) {
      patch.description = merged.description;
      appliedNext.description = merged.description;
    }
    if (merged.developer && canSet(nameOf(game.developer), "developer", merged.developer)) {
      patch.developer = merged.developer;
      appliedNext.developer = merged.developer;
    }
    if (merged.publisher && canSet(nameOf(game.publisher), "publisher", merged.publisher)) {
      patch.publisher = merged.publisher;
      appliedNext.publisher = merged.publisher;
    }
    if (merged.releaseDate && canSet(game.releaseDate || "", "releaseDate", merged.releaseDate)) {
      patch.releaseDate = merged.releaseDate;
      appliedNext.releaseDate = merged.releaseDate;
    }
  }

  if (genres.length) {
    const current = namesOf(game.genres);
    if (canSet(current.join("|"), "genres", genres.join("|"))) {
      patch.genres = genres;
      appliedNext.genres = genres.join("|");
    }
  }
  if (tags.length) {
    const current = namesOf(game.tags);
    if (canSet(current.join("|"), "tags", tags.join("|"))) {
      patch.tags = tags;
      appliedNext.tags = tags.join("|");
    }
  }
  if (steam?.version && canSet(game.version || "", "version", steam.version)) {
    patch.version = steam.version;
    appliedNext.version = steam.version;
  }
  if (tagVotes && JSON.stringify(tagVotes) !== JSON.stringify(game.tagVotes || null)) {
    patch.tagVotes = tagVotes;
  }

  const links = (game.links || []).map(l => ({ kind: l.kind, url: l.url, label: l.label }));
  const hasIgn = links.some(l => /ign\.com/i.test(l.url || ""));
  // Only a link the game already carries or a Steam match whose name was verified (howto.name
  // check) may add a Steam link — IGN's embedded steamAppId comes from HLTB mappings and has
  // pointed at other games (Tiny Glade → Age of Mythology, Fraymakers → Revita).
  const knownAppid =
    appidForGame(game) ||
    (steam && /^\d+$/.test(String(steam.appid || "")) ? String(steam.appid) : "");
  const hasSteam = links.some(l => /(?:steamcommunity\.com|store\.steampowered\.com)\/apps?\/(\d+)/i.test(l.url || ""));
  const epicUrl = epic && isEpicStoreUrl(epic.url) ? String(epic.url).trim() : "";
  const hasEpic = links.some(l => isEpicStoreUrl(l.url));
  let nextLinks = links;
  if (!manual.links) {
    if (ign?.url && !hasIgn) {
      nextLinks = [...nextLinks, { kind: "other", label: "IGN", url: ign.url }];
      appliedNext.links = ign.url;
    }
    if (knownAppid && knownAppid !== PLACEHOLDER_STEAM_APPID && !hasSteam) {
      nextLinks = [...nextLinks, steamStoreLink(knownAppid)];
    }
    if (epicUrl && !hasEpic) {
      nextLinks = [...nextLinks, { kind: "store", label: "Epic Games", url: epicUrl }];
    }
  }
  if (nextLinks !== links) patch.links = nextLinks;

  // Categories: only add missing Store / Playable rows; never remove the owner's own categories.
  const categoryNames = namesOf(game.categories);
  const nextCats = [...categoryNames];
  let catsChanged = false;
  const store = storeForGame(game);
  if (!manual.categories) {
    if (!nextCats.some(name => /^store:/i.test(name))) {
      const cat = storeCategory(store.id, store.name);
      if (cat) {
        nextCats.push(cat);
        catsChanged = true;
      }
    }
    const playableIndex = nextCats.findIndex(name => /^playable:/i.test(name));
    const existingPlayable = playableIndex >= 0 ? nextCats[playableIndex] : "";
    const parsedPlayable = existingPlayable ? parsePlayableCategory(existingPlayable) : null;
    // Re-derive an automatic built-in bucket from fresh evidence (so a stale collection follows
    // changed tags/genres automatically); keep typed custom buckets and manual edits untouched.
    const derivedMode = parsedPlayable ? parsedPlayable.mode : mode;
    const derivedSub = parsedPlayable ? parsedPlayable.sub : sub;
    const playable = derivedMode
      ? smartPlayableCategory({ mode: derivedMode, sub: derivedSub, genres, tags: rawTags, tagVotes, bias: null, adultOnly })
      : "";
    if (playable) {
      if (playableIndex < 0) {
        nextCats.push(playable);
        catsChanged = true;
      } else if (
        steam &&
        parsedPlayable &&
        (isKnownGenreLabel(parsedPlayable.bucketLabel) || !parsedPlayable.bucketLabel) &&
        playable !== existingPlayable
      ) {
        nextCats[playableIndex] = playable;
        catsChanged = true;
      }
    }
  }
  if (catsChanged) {
    patch.categories = uniqueByCase(nextCats);
    appliedNext.categories = patch.categories.join("|");
  }

  return { patch, applied: appliedNext, matched: Boolean(ign || steam || epic), mode, sub };
}

const DEFAULT_SERVICES = { searchIgn, getIgnGame, getHowToPlay, searchGames, getGame, getEpicGame, searchWebArtwork };

/**
 * Self-heal Steam links that point at another game. Verifies every stored Steam app link
 * against Steam's own store item names (one batched IStoreBrowse lookup per 50 appids) using
 * `steamNamesConflict`; for a conflicting link it looks up the correct appid by exact title,
 * rewrites the link, drops the auto artwork that came from the wrong game, and resets the
 * enrichment mark so the next metadata pass refills tags, category and artwork. Runs at most
 * every STEAM_LINK_AUDIT_MS (localStorage timestamp); conservative — a conflict with no
 * verified replacement is left untouched (renamed/nickname entries keep their link).
 */
export const STEAM_LINK_AUDIT_MS = 7 * 24 * 60 * 60 * 1000;
export const STEAM_LINK_AUDIT_KEY = "msp:steamLinkAuditAt";

export async function auditSteamLinks({ api, services = DEFAULT_SERVICES, now = Date.now(), force = false } = {}) {
  const lib = api || (typeof window !== "undefined" ? window.electron?.msp?.library : null);
  if (!lib || typeof lib.list !== "function" || typeof lib.steamAppNames !== "function") {
    return { checked: 0, flagged: 0, repaired: [] };
  }
  if (!force) {
    try {
      if (typeof localStorage !== "undefined" && localStorage) {
        const at = Number(localStorage.getItem(STEAM_LINK_AUDIT_KEY) || 0);
        if (at && now - at < STEAM_LINK_AUDIT_MS) return { checked: 0, flagged: 0, repaired: [] };
      }
    } catch {
      // storage blocked: still audit
    }
  }
  const rows = await lib.list({});
  const summaries = Array.isArray(rows) ? rows : rows?.games || [];
  const details = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(8, summaries.length) }, async () => {
      while (cursor < summaries.length) {
        const row = summaries[cursor++];
        try {
          const game = await lib.get(row.id);
          if (game) details.push(game);
        } catch {
          // skip unreadable row
        }
      }
    })
  );
  const steamAppidOf = url => {
    const m = String(url || "").match(STEAM_LINK_ROW_RE);
    return m ? normalizeSteamAppid(m[1]) : "";
  };
  const appids = [];
  for (const game of details) {
    for (const link of game.links || []) {
      const appid = steamAppidOf(link.url);
      if (appid) appids.push(appid);
    }
  }
  const names = appids.length && typeof lib.steamAppNames === "function" ? await lib.steamAppNames(appids) : {};
  const flaggedGames = [];
  for (const game of details) {
    const steamLinks = (game.links || [])
      .map(link => ({ link, appid: steamAppidOf(link.url) }))
      .filter(entry => entry.appid);
    const bad = steamLinks.filter(entry => {
      const storeName = names && names[entry.appid];
      return storeName && steamNamesConflict(game.name, storeName);
    });
    if (bad.length) flaggedGames.push({ game, bad });
  }
  const repaired = [];
  for (const { game, bad } of flaggedGames) {
    if (game.manual && game.manual.fields && game.manual.fields.links) continue;
    if (typeof services.getHowToPlay !== "function") continue;
    let replacement = "";
    try {
      const verified = await verifiedHowToPlay(services, game.name, searchTitle(game.name) || game.name, "");
      replacement = verified.howto ? normalizeSteamAppid(verified.howto.appid) : "";
    } catch {
      replacement = "";
    }
    if (!replacement || bad.some(entry => entry.appid === replacement)) continue;
    const badIds = new Set(bad.map(entry => entry.appid));
    const cleaned = (game.links || []).filter(link => !badIds.has(steamAppidOf(link.url)));
    if (!cleaned.some(link => STEAM_LINK_ROW_RE.test(String(link.url || "")))) {
      cleaned.push(steamStoreLink(replacement));
    }
    try {
      await lib.update(game.id, { links: cleaned }, { automatic: true });
      if (typeof lib.removeArtwork === "function") {
        const manualArt = (game.manual && game.manual.art) || {};
        for (const kind of ["cover", "background", "icon"]) {
          if (game.media && game.media[kind] && !manualArt[kind]) {
            await lib.removeArtwork(game.id, kind, { automatic: true });
          }
        }
      }
      // Re-read before writing: enrichment runs beside this audit and also writes the marks key,
      // so a snapshot taken before the awaits could overwrite its updates for other games.
      const marks = readEnrichMarks();
      delete marks[game.id];
      writeEnrichMarks(marks);
      repaired.push(game.name);
    } catch {
      // leave this game for the next audit
    }
  }
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(STEAM_LINK_AUDIT_KEY, String(now));
    }
  } catch {
    // ignore storage errors
  }
  return { checked: details.length, flagged: flaggedGames.length, repaired };
}

/**
 * IGN detail + Steam how-to-play for one title (same lookup the enrichment pipeline runs).
 * Falls back to an appid-only how-to-play lookup when the name search misses.
 */
/**
 * getHowToPlay with a title check: an appid that resolves to a different Steam game (IGN's
 * embedded HLTB steam id is not always the same game — it pointed Tiny Glade at Age of Mythology)
 * is rejected and the lookup retried by exact name. `rejected` tells the caller the supplied
 * appid is unsafe to link.
 */
export async function verifiedHowToPlay(services, libraryTitle, queryName, appid = "") {
  let howto = null;
  let rejected = false;
  const matches = item =>
    Boolean(item && item.matched && (!item.name || !steamNamesConflict(libraryTitle, item.name)));
  try {
    howto = await services.getHowToPlay(queryName || libraryTitle, appid);
  } catch (error) {
    howto = null;
  }
  if (howto && howto.matched && howto.name && steamNamesConflict(libraryTitle, howto.name)) {
    rejected = true;
    howto = null;
    try {
      howto = await services.getHowToPlay(searchTitle(libraryTitle) || libraryTitle);
    } catch (error) {
      howto = null;
    }
    if (!matches(howto)) howto = null;
  }
  return { howto, rejected };
}

export async function resolveGameMetadata({ title, appid = "", services = DEFAULT_SERVICES }) {
  let ign = null;
  try {
    const results = await services.searchIgn(title);
    const best = pickBestIgnResult(results, title);
    if (best) {
      const detail = await services.getIgnGame(best.slug, best.region || "");
      ign = { ...best, ...((detail && detail.data) || {}) };
    }
  } catch (error) {
    ign = null;
  }
  const lookupName = (ign && ign.name) || title;
  let { howto, rejected } = await verifiedHowToPlay(services, title, lookupName, appid);
  if ((!howto || !howto.matched) && appid && !rejected) {
    try {
      howto = await services.getHowToPlay("", appid);
    } catch (error) {
      // keep the unmatched result
    }
    if (howto && howto.matched && howto.name && steamNamesConflict(title, howto.name)) howto = null;
  }
  return { ign, howto };
}
let activeRun = null;

/** The in-flight enrichment promise (null when idle), so Refresh can await it instead of polling. */
export function waitForMetadataIdle() {
  return activeRun;
}

async function computeArtWorklist(details, marks, api, now = Date.now()) {
  const out = {};
  let dirty = false;
  const hasProbe = typeof api.artworkInfo === "function";
  for (const game of details) {
    const mark = marks[game.id];
    const manualArt = manualArtOf(game, mark);
    const steamAppid = appidForGame(game);
    const kinds = [];
    // Shared retry backoff for artwork: a failed background refresh stamps artRetryAt and
    // gates both background retries and missing-kind retries until ENRICH_RETRY_MS elapses.
    const retryBlocked = Boolean(
      mark && mark.artRetryAt && now - Number(mark.artRetryAt) < ENRICH_RETRY_MS
    );
    const refreshExhausted = Boolean(mark && Number(mark.artRefreshFails || 0) >= ART_REFRESH_MAX_FAILS);
    let blockedPolicyRefresh = false;
    const pinArtPolicy = () => {
      if (blockedPolicyRefresh || !mark || mark.artV === ARTWORK_POLICY_VERSION) return;
      // A game with an auto background but no known Steam appid may gain one later; leave the
      // policy old so the next pass can still refresh that background.
      if (!refreshExhausted && backgroundUnrefreshableWithoutSteam(game, mark, manualArt) && !steamAppid) return;
      mark.artV = ARTWORK_POLICY_VERSION;
      dirty = true;
    };
    // Missing artwork retries when the mark is new-policy or old enough (e.g. a service
    // outage, or a Steam game that had no appid/art last time). Manual set/cleared kinds never auto-fill.
    const missingKinds = ["cover", "background", "icon"].filter(kind => !game.media?.[kind] && !manualArt[kind]);
    if (missingKinds.length) {
      // new entries + artwork-policy bumps only: a settled entry is not re-queued on a timer.
      // A web-search failure backs off (webArtRetryAt) instead of retrying on every pass.
      const webCooling = Boolean(mark && mark.webArtRetryAt && now - Number(mark.webArtRetryAt) < ART_PENDING_RETRY_MS);
      // cooling must not settle the entry: leave artV old so the retry after the cooldown still queues it
      if (webCooling) blockedPolicyRefresh = true;
      const shouldRetry = !mark || (mark.artV !== ARTWORK_POLICY_VERSION && !retryBlocked && !webCooling);
      if (shouldRetry) kinds.push(...missingKinds);
    }
    // Artwork that failed to download on the first pass (too small, 404, transient outage) is
    // remembered in the mark and retried on a later pass (6h cooldown) until it lands or the
    // web search itself was tried (webArtAt) — otherwise those games stayed art-less forever.
    if (mark && Array.isArray(mark.artPending) && missingKinds.length) {
      const cooled = !mark.artPendingAt || now - Number(mark.artPendingAt) >= ART_PENDING_RETRY_MS;
      const pending = mark.artPending.filter(kind => missingKinds.includes(kind) && !(kind === "cover" && mark.webArtAt));
      if (pending.length && cooled && !retryBlocked) {
        for (const kind of pending) if (!kinds.includes(kind)) kinds.push(kind);
      }
    }
    // Artwork policy bumps refresh existing Steam backgrounds only when an older auto-download
    // left no applied-art URL in the mark (wizard defaults, legacy fetches): that is how blue
    // page_bg_generated fills get replaced by raw/key art on the next enrichment pass. Known
    // applied URLs are validated below by existingArtOk, so good backgrounds are left alone.
    // Wizard picks are manual-locked server-side (artworkFromUrl saves with automatic:false), so
    // manualArt.background skips this refresh.
    // Artwork policy bumps refresh existing Steam backgrounds only when a prior-policy mark has
    // no applied-art URL in it (wizard defaults, legacy fetches). A MISSING mark (fresh profile /
    // cleared localStorage on an existing library) must not re-download backgrounds that are
    // already recorded on disk — only `missingKinds` above fetches for those.
    if (
      mark &&
      mark.artV !== ARTWORK_POLICY_VERSION &&
      !refreshExhausted &&
      backgroundNeedsSteamRefresh(game, mark, manualArt) &&
      steamAppid &&
      !kinds.includes("background")
    ) {
      if (retryBlocked) blockedPolicyRefresh = true;
      else kinds.push("background");
    }
    if (!mark || !mark.applied || !mark.applied.art) {
      if (kinds.length) out[game.id] = kinds;
      else pinArtPolicy();
      continue;
    }
    const emuGame = Boolean(libretroSystem(game));
    for (const [kind, url] of Object.entries(mark.applied.art)) {
      if (manualArt[kind]) continue;
      if (!game.media?.[kind]) {
        if (!kinds.includes(kind)) kinds.push(kind);
        continue;
      }
      // An existing background for a non-Epic game with no Steam source cannot be auto-refreshed;
      // leave it untouched rather than re-queuing a fetch that can never succeed. After the
      // retry cap, stop attempting background refreshes altogether.
      if (kind === "background" && refreshExhausted) continue;
      if (kind === "background" && !steamAppid && !isEpicImported(game)) continue;
      const keptGenerated = isKeptGeneratedBackground(kind, url, mark.artV);
      if (hasProbe) {
        // Always validate the real saved file — marks from an earlier policy may claim a current
        // version while still holding an ultra-wide banner / console-shaped cover.
        let info = null;
        try {
          info = await api.artworkInfo(game.id, kind);
        } catch {
          info = null;
        }
        // A generated Steam fill can legitimately be the only fallback (raw + hero unavailable).
        // It is accepted only after the current policy chose it and still needs shape checks.
        if (
          info &&
          existingArtOk(kind, url, info, {
            allowGenerated: keptGenerated,
            emuCover: kind === "cover" && emuGame,
          })
        )
          continue;
        if (kind === "background" && retryBlocked) {
          blockedPolicyRefresh = true;
          continue;
        }
        if (!kinds.includes(kind)) kinds.push(kind);
        continue;
      }
      if (
        mark.artV === ARTWORK_POLICY_VERSION &&
        artUrlAllowed(kind, url, { allowGenerated: keptGenerated, allowConsole: kind === "cover" && emuGame })
      )
        continue;
      if (kind === "background" && retryBlocked) {
        blockedPolicyRefresh = true;
        continue;
      }
      if (!kinds.includes(kind)) kinds.push(kind);
    }
    if (kinds.length) out[game.id] = kinds;
    else pinArtPolicy();
  }
  if (dirty) writeEnrichMarks(marks);
  return out;
}

/**
 * Official Steam artwork URLs for an app id via the main process (IStoreBrowseService).
 * Newer titles have no legacy cdn.cloudflare.steamstatic.com/steam/apps/<id>/ files (404),
 * so callers fall back to these hashed store_item_assets URLs for cover + background.
 */
export async function steamAssetUrls(api, appid) {
  const id = normalizeSteamAppid(appid);
  if (!id || !api || typeof api.steamAssets !== "function") return null;
  try {
    const assets = await api.steamAssets(id);
    return assets && typeof assets === "object" ? assets : null;
  } catch {
    return null;
  }
}

/**
 * Ordered Steam background candidates: the store's raw page background first (real 16:9 key art),
 * then the official library hero (2x, 1x; wide but genuine art), and the generated blue page fill
 * only as a last resort. Shared by automatic enrichment and the Add-game wizard preview.
 */
export function steamBackgroundCandidates(assets, rawAppid) {
  const id = normalizeSteamAppid(rawAppid);
  const generic = String((assets && assets.background) || "");
  const looksGenerated = STEAM_GENERATED_BG_RE.test(pathOf(generic));
  const raw = (assets && assets.backgroundRaw) || (looksGenerated ? "" : generic);
  const generated =
    (assets && assets.backgroundGenerated) || (looksGenerated ? generic : "");
  const urls = [
    raw,
    assets && assets.backgroundUltra,
    id ? steamCdn(id, "library_hero_2x.jpg") : "",
    id ? steamCdn(id, "library_hero.jpg") : "",
    generated,
    id ? steamCdn(id, "page_bg_generated_v6b.jpg") : "",
  ];
  return [...new Set(urls.filter(Boolean))];
}

// Words a box-art result title may carry without being "about" something else (and console names,
// which the PC-cover filter rejects).
const EMU_WEB_GENERIC_TOKENS = new Set([
  "cover", "covers", "coverart", "box", "boxart", "art", "artwork", "packaging", "material", "scan",
  "scanbox", "front", "retail", "case", "jewel", "3ds", "nds", "ds", "dsi", "nintendo", "console",
  "video", "game", "games", "edition", "version", "hq", "hd", "png", "jpg", "jpeg", "webp", "image",
  "usa", "eu", "europe", "ntsc", "pal", "jp", "jpn", "japan", "uk",
]);
// Articles, listings and merch — never the cover, however well the title matches.
const EMU_WEB_JUNK_RE =
  /\b(pre ?owned|used|sealed|cib|steelbook|limited|demo|promo|beta|proto|hack|rom|roms|iso|emulator|download|wattpad|fan ?made|fan ?game|poster|wallpaper|sticker|mug|shirt|plush|amiibo|card|cards|guide|walkthrough|ost|soundtrack|wiki|wikihow|reddit|forum|exclusive|exclusives|trailer|news|review|screenshots?|gameplay|ingame|in ?game|captures?|back ?cover|spine|packaging material|when does|release date|pokedex|team|teams|tier|ranked|list)\b/i;

/**
 * A web result may be auto-taken for an emulation cover only when its title reads like the box
 * itself: it mentions the game, carries no junk words and adds at most two other words ("DualShockers",
 * "MobyGames") — an article title ("Omega Ruby and Alpha Sapphire's Exclusive Pokemon …") does not.
 */
export function emuWebCoverFits(item, title) {
  if (!resultMentionsTitle(item, title)) return false;
  const wanted = new Set(titleTokens(title));
  const titleLeftovers = titleTokens(item.title || "").filter(token => !wanted.has(token));
  const extras = titleLeftovers.filter(token => !EMU_WEB_GENERIC_TOKENS.has(token));
  if (extras.length > 2) return false;
  // Junk is judged on the words the game title does not already own, so "Pokemon Trading Card
  // Game" (card) or "Team Buddies" (team) are not rejected by their own names.
  const url = String(item.url || "");
  // Delimiter-aware (not \b): underscores are valid word boundaries in image URLs.
  const titleWords = wanted.size ? new RegExp(`(?<![a-z0-9])(?:${[...wanted].join("|")})(?![a-z0-9])`, "gi") : null;
  const leftoverUrl = titleWords ? url.replace(titleWords, " ") : url;
  // Flatten punctuation/underscores to spaces so the junk words match as whole words in URLs too.
  const hay = `${titleLeftovers.join(" ")} ${leftoverUrl}`.replace(/[^a-z0-9]+/gi, " ").toLowerCase();
  return !EMU_WEB_JUNK_RE.test(hay);
}

/**
 * Emulation covers from the client-side image search (DuckDuckGo in the Electron main process —
 * every user searches from their own connection; our server never sees the query). Ranked with the
 * manual picker's filters, but with emulation geometry: any real box shape, console names allowed
 * in the result title.
 */
export async function emuWebCovers(services, title, { emu = true } = {}) {
  if (!title || typeof services?.searchWebArtwork !== "function") {
    return { urls: [], searched: false, limits: null };
  }
  let data = null;
  try {
    data = await services.searchWebArtwork(searchTitle(title) || title, "cover");
  } catch {
    return { urls: [], searched: false, limits: null }; // image search unavailable/offline: not a miss
  }
  // Emulation boxes follow the real box shape and may name their console; PC covers stay 2:3 and
  // reject console-named titles. The auto pick uses the same geometry the download will enforce.
  const limits = emu ? ART_CONSTRAINTS.webCover : ART_CONSTRAINTS.cover;
  const ranked = rankArtResults((data && data.results) || [], "cover", title, { limits, allowConsole: emu }).filter(item =>
    emuWebCoverFits(item, title)
  );
  return { urls: ranked.slice(0, 3).map(item => item.url), searched: true, limits };
}

/**
 * Automatic artwork uses Steam's official assets first (cover, raw 16:9 page background, official
 * library hero fallback, generated page fill last; IGN square art for icons when metadata has it),
 * then Epic's catalog key art/logo for Epic-imported titles. Emulation (ROM) entries use libretro
 * box art instead, with the client-side web search as a ranked fallback. Everything else is
 * handled by the manual picker — no third-party art provider, no API keys, no server-side scraping.
 */
export async function fetchArtworkForKind({
  api,
  services = DEFAULT_SERVICES,
  game,
  kind,
  ign,
  appid,
  epic = null,
  title = "",
  allowWeb,
  stats = null,
}) {
  if (game && game.manual && game.manual.art && game.manual.art[kind]) return ""; // manual set/cleared artwork is never auto-replaced
  if (allowWeb === undefined) allowWeb = await autoWebArtEnabled();
  const constraints =
    kind === "cover" ? ART_CONSTRAINTS.cover : kind === "background" ? ART_CONSTRAINTS.background : ART_CONSTRAINTS.icon;
  // A skipped save (manual lock written between listing and save) stops all remaining candidates
  // for this kind and is reported via stats so callers skip failed-download bookkeeping.
  let declined = false;
  const tryDownload = async (url, limits = constraints) => {
    if (!url || declined) return false;
    try {
      const saved = await api.artworkFromUrl(game.id, kind, url, limits, { automatic: true });
      if (saved && saved.skipped) {
        declined = true;
        if (stats) stats.artSkippedManual = true;
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };
  const uniqueUrls = (...urls) => [...new Set(urls.flat().filter(Boolean))];
  // Emulation (ROM) entries: libretro-thumbnails box art is the retro-artwork source (free,
  // keyless, No-Intro names resolved through the system's DAT list).
  if (kind === "cover" && libretroSystem(game)) {
    for (const emuUrl of await libretroArtUrls(game, "cover")) {
      if (declined) return "";
      if (await tryDownload(emuUrl, ART_CONSTRAINTS.emuCover)) return emuUrl;
    }
    if (allowWeb && !declined) {
      const web = await emuWebCovers(services, title || game.name);
      if (stats) stats.webSearched = web.searched;
      for (const webUrl of web.urls) {
        if (declined) return "";
        if (await tryDownload(webUrl, web.limits)) return webUrl;
      }
    }
  }
  // Only the caller's verified appid — never IGN's HLTB-mapped steamAppId (wrong-game art).
  const id = normalizeSteamAppid(appid);
  let assetsPromise = null;
  const getAssets = () => {
    if (!id) return Promise.resolve(null);
    if (!assetsPromise) assetsPromise = steamAssetUrls(api, id);
    return assetsPromise;
  };
  const epicArt = (epic && epic.matched !== false && epic.artwork) || {};
  if (kind === "cover" && id) {
    const assets = await getAssets();
    for (const url of uniqueUrls(assets?.cover, assets?.coverFallback)) {
      if (declined) return "";
      if (await tryDownload(url)) return url;
    }
    for (const file of ["library_600x900_2x.jpg", "library_600x900.jpg"]) {
      if (declined) return "";
      if (await tryDownload(steamCdn(id, file))) return steamCdn(id, file);
    }
  }
  if (kind === "cover" && epicArt.cover && !declined) {
    if (await tryDownload(epicArt.cover, ART_CONSTRAINTS.epicCover)) return epicArt.cover;
  }
  if (kind === "background" && id && !declined) {
    const assets = await getAssets();
    for (const url of steamBackgroundCandidates(assets, id)) {
      if (declined) return "";
      const isHero = isSteamHeroBackground(url);
      if (await tryDownload(url, isHero ? ART_CONSTRAINTS.backgroundUltra : ART_CONSTRAINTS.background)) {
        return url;
      }
    }
  }
  if (kind === "background" && epicArt.background && !declined) {
    const epicGallery = Array.isArray(epicArt.gallery) ? epicArt.gallery : [];
    const epicBackgrounds = uniqueUrls(epicArt.background, ...epicGallery.slice(0, 2));
    for (const url of epicBackgrounds) {
      if (declined) return "";
      if (await tryDownload(url)) return url;
    }
  }
  if (kind === "icon") {
    if (ign?.image && (await tryDownload(ign.image))) return ign.image;
    if (!declined) {
      const assets = await getAssets();
      if (assets?.icon && (await tryDownload(assets.icon))) return assets.icon;
    }
    if (!declined && epicArt.icon && (await tryDownload(epicArt.icon))) return epicArt.icon;
  }
  // Any entry with no official source at all (no Steam appid, no Epic art) and still no cover:
  // take the best client-side image-search hit, with PC cover geometry. Steam/Epic games whose
  // official art merely failed to load keep retrying their own source instead.
  if (kind === "cover" && !libretroSystem(game) && !id && !epicArt.cover && allowWeb && !declined) {
    const web = await emuWebCovers(services, title || game.name, { emu: false });
    if (stats) stats.webSearched = web.searched;
    for (const webUrl of web.urls) {
      if (declined) return "";
      if (await tryDownload(webUrl, web.limits)) return webUrl;
    }
  }
  return "";
}

/** The "Fetch missing covers from web image search" setting (on unless explicitly turned off). */
async function autoWebArtEnabled() {
  try {
    const settings = await globalThis.window?.electron?.getSettings?.();
    return !(settings && settings.mspAutoWebArt === false);
  } catch {
    return true;
  }
}

/**
 * Check the library and enrich every game that is new, missing something, or stale.
 * Reports progress to the integration bar (src/shell/integration.mjs).
 */
export async function runMetadataEnrichment({
  api = typeof window !== "undefined" ? window.electron?.msp?.library : null,
  services = DEFAULT_SERVICES,
  now = Date.now(),
  limit = ENRICH_BATCH_LIMIT,
  concurrency = 4,
  onChange,
} = {}) {
  if (!api || typeof api.list !== "function") return { checked: 0, pending: 0, updated: 0, failed: 0, stopped: true };
  if (activeRun) return { checked: 0, pending: 0, updated: 0, failed: 0, busy: true };
  const run = (async () => {
    const webArtEnabled = await autoWebArtEnabled();
    const webBudget = { left: WEB_ART_SEARCH_CAP };
    const rows = await api.list({});
    // Walk the WHOLE library: the batch limit caps how many games one pass PROCESSES, not which
    // games ever get looked at. (Slicing the list meant only the first `limit` games were ever
    // enriched — anything imported after that batch never got metadata or artwork.)
    const list = Array.isArray(rows) ? rows : rows?.games || [];
    const marks = readEnrichMarks();
    // small parallel batches: a big library would otherwise sit in serial api.get calls
    const loaded = new Array(list.length);
    let next = 0;
    const loader = async () => {
      while (next < list.length) {
        const index = next++;
        try {
          loaded[index] = await api.get(list[index].id);
        } catch {
          // skip unreadable row
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, list.length) }, loader));
    const details = loaded.filter(Boolean);
    const artWork = await computeArtWorklist(details, marks, api, now);
    const pending = details
      .filter(
        game =>
          needsEnrichment(game, marks[game.id], now) ||
          aboutNeeded(game, marks[game.id], now) ||
          (artWork[game.id] && artWork[game.id].length > 0) ||
          steamSweepNeeded(game, marks[game.id], now)
      )
      .slice(0, limit);
    const total = pending.length;
    let updated = 0;
    let failed = 0;
    let done = 0;
    let streak = 0;
    let webLimited = 0;
    let cursor = 0;
    let stopped = false;
    let notifyTimer = null;
    const notify = () => {
      if (!onChange) return;
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => onChange(), 700);
    };
    if (total > 0) {
      integrationStart("metadata-enrich", {
        label: "Integrating games",
        detail: "Checking library metadata…",
        done: 0,
        total,
      });
    }

    const worker = async () => {
      while (!stopped && cursor < pending.length) {
        const game = pending[cursor++];
        integrationUpdate("metadata-enrich", { detail: game.name });
        let webArtSlot = false;
        const artStats = {};
        try {
          const mark = marks[game.id] || null;
          let metaNeeded = needsEnrichment(game, mark, now);
          const sweep = steamSweepNeeded(game, mark, now);
          const refreshKinds = artWork[game.id] || [];
          const manualArtKinds = manualArtOf(game, mark);
          let kindsToFetch = [
            ...new Set([
              ...["cover", "background", "icon"].filter(kind => !game.media?.[kind] && !manualArtKinds[kind]),
              ...refreshKinds,
            ]),
          ].filter(kind => !manualArtKinds[kind]);

          let ign = null;
          let howto = null;
          let appid = appidForGame(game);
          const appidAtPlan = appid;
          // A Steam import knows the appid too: one sweep pass writes its link row. Never borrow
          // an achievements-detected appid here — a custom entry pointing at another game's
          // executable would inherit that game's Steam metadata and artwork.
          if (!appid && game.steam && game.steam.appid && game.steam.source === "import") appid = String(game.steam.appid);
          const title = searchTitle(game.name) || game.name;
          // Reserve a search slot up front (synchronously, so two workers cannot both take the
          // last one); it is returned if no search actually runs.
          webArtSlot =
            webArtEnabled && kindsToFetch.includes("cover") && !mark?.webArtAt && webBudget.left > 0;
          if (webArtSlot) webBudget.left -= 1;
          let built = null;
          let aboutDetail = null;
          let epic = null;
          let epicAttempted = false;
          let epicSucceeded = false;
          if (
            isEpicImported(game) &&
            typeof services.getEpicGame === "function" &&
            (metaNeeded || kindsToFetch.length > 0)
          ) {
            epicAttempted = true;
            try {
              const result = await services.getEpicGame(title, epicNamespaceFor(game));
              epicSucceeded = true;
              if (result && result.matched) epic = result;
            } catch {
              epic = null;
            }
          }
          let steamNone = Number((mark && mark.steamNone) || 0);
          let sweepFailed = false;
          let freshSteam = false;
          let badLinkAppid = "";

          if (sweep && !appid) {
            const match = await findSteamMatch({ game, title, services });
            if (match === null) {
              sweepFailed = true;
            } else if (match.exact) {
              appid = match.exact.appid;
              freshSteam = true;
              metaNeeded = true; // an auto-accepted match gets the same pass the manual pick runs
              steamNone = 0;
            } else {
              // A non-exact candidate is not auto-linked (no UI surfaces it); back off and retry
              // on the weekly cadence instead of parking the game forever.
              steamNone = now;
            }
          }
          if (freshSteam && mark?.applied?.art) {
            const lockedArt = manualArtOf(game, mark);
            const autoArt = ["icon", "cover", "background"].filter(
              kind => !lockedArt[kind] && game.media?.[kind] && mark.applied.art[kind]
            );
            if (autoArt.length) kindsToFetch = [...new Set([...kindsToFetch, ...autoArt])];
          }
          const aboutDue = aboutNeeded(game, mark, now);
          if (!metaNeeded && !kindsToFetch.length && !sweep && !aboutDue) {
            done += 1;
            integrationUpdate("metadata-enrich", { done });
            continue;
          }

          if (metaNeeded) {
            try {
              const results = await services.searchIgn(title);
              const best = pickBestIgnResult(results, game.name);
              if (best) {
                const detail = await services.getIgnGame(best.slug, best.region || "");
                ign = { ...best, ...(detail?.data || {}) };
              }
            } catch (error) {
              if (/unreachable|did not answer/i.test(String(error?.message || ""))) throw error;
            }
            const linkAppid = appid;
            const suppliedAppid = appid || normalizeSteamAppid(ign?.steamAppId);
            const lookupName = ign?.name || title || game.name;
            // Compare against the matched game's own name when we have it: a renamed library
            // title (a nickname) must not make a valid Steam appid look like another game.
            const verifyTitle = ign?.name || game.name;
            const verified = await verifiedHowToPlay(services, verifyTitle, lookupName, suppliedAppid);
            howto = verified.howto;
            // An IGN HLTB appid only counts once the how-to-play name check confirms it.
            if (!linkAppid) appid = verified.howto ? normalizeSteamAppid(verified.howto.appid) || "" : "";
            if (verified.rejected && linkAppid) {
              const replacement = verified.howto ? normalizeSteamAppid(verified.howto.appid) || "" : "";
              if (replacement && replacement !== linkAppid) {
                // Existing Steam link points at another game (bad legacy appid): drop its link
                // row and use the name-verified replacement instead.
                badLinkAppid = linkAppid;
                appid = replacement;
                freshSteam = true;
              } else {
                // No verified replacement (renamed/nickname entry): keep the existing link,
                // but do not use a mismatched howto payload for this pass.
                appid = linkAppid;
                howto = null;
              }
            }
            if ((!howto || !howto.matched) && appid && title && !verified.rejected) {
              try {
                howto = await services.getHowToPlay("", appid);
              } catch {
                // keep null
              }
              if (howto && howto.matched && howto.name && steamNamesConflict(verifyTitle, howto.name)) {
                howto = null;
              }
            }
            // the how-to-play service matches names exactly; its appid is a safe auto-link too
            if (howto && howto.matched && /^\d+$/.test(String(howto.appid || ""))) {
              const howtoAppid = normalizeSteamAppid(howto.appid);
              if (howtoAppid && !appid) appid = howtoAppid;
            }
          }
          if (badLinkAppid) {
            const lockedArt = manualArtOf(game, mark);
            const autoArt = ["icon", "cover", "background"].filter(
              kind => !lockedArt[kind] && game.media?.[kind]
            );
            if (autoArt.length) kindsToFetch = [...new Set([...kindsToFetch, ...autoArt])];
          }
          // Steam "About this game" HTML: the text the detail page shows, stored as the description.
          let aboutOk = false;
          const wantsAbout =
            !isEmulatedEntry(game) && aboutWantedByMark(game, mark, appid, now);
          if (wantsAbout) {
            if (typeof services.getGame === "function") {
              try {
                const result = await services.getGame(appid);
                aboutDetail = (result && result.data) || null;
                aboutOk = true;
              } catch {
                aboutOk = false; // network failure: back off, retry later
              }
            } else {
              aboutOk = true; // partial/custom services without getGame must not stay pending forever
            }
          }
          if (metaNeeded || aboutDetail) built = buildEnrichment(game, { ign, howto, epic, detail: aboutDetail }, mark);
          // an auto-accepted (or backfilled) appid must land in the link rows even without a metadata pass
          let patch = built ? built.patch : null;
          if (appid && !manualFieldsOf(game, mark).links) {
            const baseLinks = (patch && patch.links) || (game.links || []).map(l => ({ kind: l.kind, url: l.url, label: l.label }));
            if (!baseLinks.some(l => STEAM_LINK_ROW_RE.test(String(l.url || "")))) {
              patch = { ...(patch || {}), links: [...baseLinks, steamStoreLink(appid)] };
            }
          }

          if (badLinkAppid && !manualFieldsOf(game, mark).links) {
            const baseLinks = (patch && patch.links) || (game.links || []).map(l => ({ kind: l.kind, url: l.url, label: l.label }));
            const cleaned = baseLinks.filter(link => {
              const match = String(link.url || "").match(STEAM_LINK_ROW_RE);
              return !(match && match[1] === badLinkAppid);
            });
            if (appid && !cleaned.some(link => STEAM_LINK_ROW_RE.test(String(link.url || "")))) {
              cleaned.push(steamStoreLink(appid));
            }
            patch = { ...(patch || {}), links: cleaned };
          }

          let changed = false;
          if (patch && Object.keys(patch).length) {
            await api.update(game.id, patch, { automatic: true });
            changed = true;
          }

          const appliedArt = { ...((mark && mark.applied && mark.applied.art) || {}) };
          const fetchedKinds = new Set();
          const skippedKinds = new Set();
          for (const kind of kindsToFetch) {
            artStats.artSkippedManual = false;
            const url = await fetchArtworkForKind({
              api,
              services,
              game,
              kind,
              ign,
              appid,
              title,
              epic,
              allowWeb: webArtSlot,
              stats: artStats,
            });
            if (artStats.artSkippedManual) skippedKinds.add(kind);
            if (url) {
              appliedArt[kind] = url;
              fetchedKinds.add(kind);
              changed = true;
            }
          }

          if (appid) {
            steamNone = 0;
          }
          const artPolicyStale = !mark || mark.artV !== ARTWORK_POLICY_VERSION;
          // Only a failed refresh of an existing background pins the old artV for a next-pass
          // retry; missing cover/icon downloads keep the normal retry backoff. Policy-skipped
          // kinds (manual lock) are never failures and never touch retry counters or artV.
          const refreshFailed =
            Boolean(appid) &&
            kindsToFetch.includes("background") &&
            !skippedKinds.has("background") &&
            Boolean(game.media?.background) &&
            !fetchedKinds.has("background");
          const retryBlockedNow = Boolean(
            game.media?.background &&
              !skippedKinds.has("background") &&
              !manualArtKinds.background &&
              appid &&
              mark &&
              mark.artRetryAt &&
              now - Number(mark.artRetryAt) < ENRICH_RETRY_MS &&
              !fetchedKinds.has("background")
          );
          const unplannedSteamBackground =
            Boolean(mark) &&
            !skippedKinds.has("background") &&
            !appidAtPlan &&
            !fetchedKinds.has("background") &&
            backgroundUnrefreshableWithoutSteam(game, mark, manualArtKinds);
          const blockedPolicyRefresh = artPolicyStale && (retryBlockedNow || unplannedSteamBackground);
          let nextArtV = artPolicyStale && blockedPolicyRefresh ? (mark && mark.artV) || 0 : ARTWORK_POLICY_VERSION;
          if (skippedKinds.has("background") && mark && mark.artV != null) nextArtV = mark.artV;
          const nextMark = {
            ...(mark || {}),
            ...(mark && mark.manual ? { manual: mark.manual } : {}),
            name: game.name,
            at: metaNeeded || !mark ? now : mark.at,
            artV: nextArtV,
          };
          if (webArtSlot && artStats.webSearched === undefined) {
            // Never reached a search (cover came from an official source) — slot returned.
            // A search that ran and failed still spends its slot, so an offline/blocked image
            // backend cannot cost one full timeout per pending game.
            webBudget.left += 1;
            webArtSlot = false;
          }
          if (webArtSlot && artStats.webSearched && !fetchedKinds.has("cover") && !skippedKinds.has("cover")) nextMark.webArtAt = now;
          // Still needs a client-side cover search but this pass already spent its search budget:
          // keep the mark "unsettled" (old artV, no webArtAt) so the next pass picks it up again.
          const needsWebCover =
            webArtEnabled &&
            kindsToFetch.includes("cover") &&
            !skippedKinds.has("cover") &&
            !fetchedKinds.has("cover") &&
            !game.media?.cover &&
            !appid &&
            !(epic && epic.matched !== false && epic.artwork && epic.artwork.cover);
          if (nextMark.webArtAt) delete nextMark.webArtRetryAt;
          if (needsWebCover && !nextMark.webArtAt) {
            if (typeof services?.searchWebArtwork !== "function") {
              // no search capability at all: settle so the entry never sits pending forever
              nextMark.webArtAt = now;
            } else if (artStats.webSearched === false) {
              // the search ran but could not answer (offline/blocked): back off instead of looping
              nextMark.artV = (mark && mark.artV) || 0;
              nextMark.webArtRetryAt = now;
            } else {
              // the search budget for this pass is spent: keep the mark "unsettled" (old artV) and
              // ask the Layout chain for an immediate next pass.
              if (!webArtSlot && webBudget.left <= 0) webLimited += 1;
              nextMark.artV = (mark && mark.artV) || 0;
            }
          }
          // Any other kind that failed to download is remembered and retried after a cooldown;
          // a web-cover miss is governed by webArtAt / artV above.
          const stillMissing = kindsToFetch.filter(
            kind => !skippedKinds.has(kind) && !fetchedKinds.has(kind) && !game.media?.[kind] && !(kind === "cover" && needsWebCover)
          );
          if (stillMissing.length) {
            nextMark.artPending = stillMissing;
            nextMark.artPendingAt = now;
          } else {
            delete nextMark.artPending;
            delete nextMark.artPendingAt;
          }
          if (refreshFailed) {
            // Cap background refresh attempts so a delisted/unusable appid cannot retry forever.
            const failures = Number((mark && mark.artRefreshFails) || 0) + 1;
            nextMark.artRefreshFails = failures;
            if (failures < ART_REFRESH_MAX_FAILS) {
              if (artPolicyStale) nextMark.artV = (mark && mark.artV) || 0;
              nextMark.artRetryAt = now;
            } else {
              delete nextMark.artRetryAt;
            }
          } else if (retryBlockedNow || skippedKinds.has("background")) {
            if (mark && mark.artRetryAt != null) nextMark.artRetryAt = mark.artRetryAt;
            if (mark && mark.artRefreshFails != null) nextMark.artRefreshFails = mark.artRefreshFails;
          } else if (fetchedKinds.has("background")) {
            delete nextMark.artRetryAt;
            delete nextMark.artRefreshFails;
          } else if (mark && mark.artRefreshFails != null) {
            // Skipped passes (exhausted cap / no appid) keep the failure count so the cap holds.
            nextMark.artRefreshFails = mark.artRefreshFails;
            delete nextMark.artRetryAt;
          } else {
            delete nextMark.artRetryAt;
            delete nextMark.artRefreshFails;
          }
          if (!sweepFailed) nextMark.linkV = LINK_SWEEP_VERSION;
          // A failed lookup stays unmarked so the next pass retries; a missing capability is marked
          // so partial/custom services do not keep Epic imports pending forever.
          if (isEpicImported(game) && (!services.getEpicGame || (epicAttempted && epicSucceeded))) {
            nextMark.epicV = EPIC_POLICY_VERSION;
          }
          if (metaNeeded || !mark) {
            if (built && !built.matched) nextMark.none = true;
            else if (built && built.matched) delete nextMark.none;
          }
          if (metaNeeded && appid) {
            const nextTags = Array.isArray(built?.patch?.tags) ? built.patch.tags : game.tags;
            const steamTagsReady = Array.isArray(nextTags) && nextTags.length > 0;
            if (!steamTagsReady) {
              const tries = Number((mark && mark.metaTries) || 0) + 1;
              nextMark.metaTries = tries;
              nextMark.metaRetryAt =
                now + Math.min(META_RETRY_MAX_MS, META_RETRY_BASE_MS * 2 ** Math.min(tries - 1, 10));
              nextMark.metaTagsMissing = true;
            } else {
              delete nextMark.metaTries;
              delete nextMark.metaRetryAt;
              delete nextMark.metaTagsMissing;
            }
          }
          if (aboutOk) {
            nextMark.aboutV = ABOUT_POLICY_VERSION;
            delete nextMark.aboutTriedAt;
          } else if (wantsAbout) {
            nextMark.aboutTriedAt = now;
          }
          if (appid) {
            delete nextMark.review;
            delete nextMark.steamNone;
          } else if (steamNone) {
            nextMark.steamNone = steamNone;
            delete nextMark.review;
          }
          const applied = { ...((built && built.applied) || (mark && mark.applied) || {}) };
          if (Object.keys(appliedArt).length) applied.art = appliedArt;
          nextMark.applied = applied;
          marks[game.id] = nextMark;
          writeEnrichMarks(marks);
          if (changed) {
            updated += 1;
            notify();
          }
          streak = 0;
          done += 1;
          integrationUpdate("metadata-enrich", { done });
        } catch (error) {
          if (webArtSlot && artStats.webSearched === undefined) webBudget.left += 1;
          failed += 1;
          streak += 1;
          done += 1;
          integrationUpdate("metadata-enrich", { done });
          if (streak >= 3) stopped = true;
        }
      }
    };

    try {
      const workers = Array.from({ length: Math.max(1, Math.min(concurrency, 4)) }, () => worker());
      await Promise.all(workers);
      if (notifyTimer) {
        clearTimeout(notifyTimer);
        onChange?.();
      }
      return { checked: details.length, pending: total, updated, failed, stopped, webLimited };
    } finally {
      if (total > 0) integrationEnd("metadata-enrich");
    }
  })();
  activeRun = run;
  try {
    return await run;
  } finally {
    activeRun = null;
  }
}
