/**
 * Libretro thumbnails for emulation (ROM) entries.
 *
 * The libretro-thumbnails GitHub repo hosts box art / shots / title screens named after
 * No-Intro titles — free, keyless, and the established retro-artwork source:
 *   https://raw.githubusercontent.com/libretro/libretro-thumbnails/master/<System>/Named_Boxarts/<Name>.png
 *
 * Each system folder also ships a clrmamepro DAT listing every No-Intro name. ROMs that are not
 * named exactly No-Intro style ("pokemon emerald") are matched against that list, which is how
 * "pokemon emerald" reaches "Pokemon - Emerald Version (USA, Europe).png".
 */

const RAW_BASE = "https://raw.githubusercontent.com/libretro/libretro-thumbnails/master/";

/** Hosts that serve libretro thumbnails (artwork policy needs to know these are allowed). */
export const LIBRETRO_ART_HOST_RE = /(?:^|\.)raw\.githubusercontent\.com$/i;

/** Console key (the "rom:<key>" import source) → the repo's system folder name. */
export const LIBRETRO_SYSTEMS = {
  ps1: "Sony - PlayStation",
  ps2: "Sony - PlayStation 2",
  ps3: "Sony - PlayStation 3",
  psp: "Sony - PlayStation Portable",
  gamecube: "Nintendo - GameCube",
  wii: "Nintendo - Wii",
  gb: "Nintendo - Game Boy",
  gbc: "Nintendo - Game Boy Color",
  gba: "Nintendo - Game Boy Advance",
  nds: "Nintendo - Nintendo DS",
  "3ds": "Nintendo - Nintendo 3DS",
  xbox360: "Microsoft - Xbox 360",
};

const GENERIC_FILES = new Set(["eboot", "default", "game", "disc", "disc1", "disc2", "main", "boot", "data", "start", "program"]);
const GENERIC_DIRS = new Set(["ps3_game", "usrdir", "contents", "data", "games", "roms", "game", "disc"]);

const fold = value =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** The libretro system folder(s) for a library game, best first (ROM source, else console platform). */
export function libretroSystems(game) {
  if (!game) return [];
  let system = "";
  const source = String((game.imported && game.imported.source) || game.source || "");
  const rom = /^rom:([a-z0-9]+)$/i.exec(source);
  if (rom) {
    system = LIBRETRO_SYSTEMS[rom[1].toLowerCase()] || "";
    if (rom[1].toLowerCase() === "gbc") return [system, LIBRETRO_SYSTEMS.gb];
    if (rom[1].toLowerCase() === "gb") return [system, LIBRETRO_SYSTEMS.gbc];
    return system ? [system] : [];
  }
  const platform = fold(game.platform && game.platform.name).replace(/[^a-z0-9]/g, "");
  if (!platform) return [];
  system = Object.values(LIBRETRO_SYSTEMS).find(name => fold(name).replace(/[^a-z0-9]/g, "") === platform) || "";
  return system ? [system] : [];
}

/** The primary libretro system folder for a library game ("" when it is not an emulated console title). */
export function libretroSystem(game) {
  return libretroSystems(game)[0] || "";
}

/** Candidate No-Intro names for a library game: the ROM file/folder name, then the display name. */
export function libretroStems(game) {
  const raw = String(
    (game && ((game.launchConfig && game.launchConfig.executable) || (game.imported && game.imported.externalId))) || ""
  );
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  const out = [];
  if (parts.length) {
    let stem = (parts[parts.length - 1] || "").replace(/\.[a-z0-9]{2,5}$/i, "");
    if (!stem || GENERIC_FILES.has(stem.toLowerCase())) {
      stem = "";
      for (let index = parts.length - 2; index >= 0; index -= 1) {
        const segment = parts[index];
        if (!segment || GENERIC_DIRS.has(segment.toLowerCase())) continue;
        stem = segment;
        break;
      }
    }
    if (stem.trim()) out.push(stem.trim());
  }
  const name = String((game && game.name) || "").trim();
  if (name && !out.includes(name)) out.push(name);
  return out;
}

/** Names from a libretro-thumbnails clrmamepro DAT (`game ( name "..."` entries). */
export function parseLibretroDat(text) {
  const names = [];
  const re = /\bgame\s*\(\s*name\s+"([^"]+)"/g;
  let match;
  while ((match = re.exec(String(text || "")))) names.push(match[1]);
  return names;
}

const tokens = value =>
  fold(value)
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

/** 0 USA · 1 World · 2 Europe · 3 Japan · 4 unlabelled · 5 anything else. */
function regionRank(name) {
  const groups = (String(name || "").match(/\(([^)]*)\)/g) || []).join(" ");
  if (/\b(usa|us)\b/i.test(groups)) return 0;
  if (/\bworld\b/i.test(groups)) return 1;
  if (/\b(europe|eur)\b/i.test(groups)) return 2;
  if (/\b(japan|jp)\b/i.test(groups)) return 3;
  return groups ? 5 : 4;
}

export function buildLibretroIndex(names) {
  return (names || []).map(name => {
    const list = tokens(name);
    return { name, tokens: list, joined: list.join(""), set: new Set(list), region: regionRank(name) };
  });
}

// Release-tagged ROM files ("Pokemon_Emerald_USA_GBA-TRM") carry region/console/group noise after
// the title: when the full token list matches nothing, match the title part before the first one.
const NOISE_TOKENS = new Set([
  "usa", "eur", "europe", "eu", "jp", "jpn", "japan", "asia", "korea", "australia", "germany", "france",
  "spain", "italy", "brazil", "canada", "uk", "pal", "ntsc", "multi", "rev", "beta", "proto", "demo",
  "kiosk", "sample", "trial", "promo", "unl", "gba", "gbc", "gb", "nds", "ds", "3ds", "n64", "snes", "nes",
  "ps1", "ps2", "ps3", "psp", "iso", "chd", "en", "fr", "de", "es", "it", "nl", "sv", "da", "fi", "pl",
  "pt", "ru", "ja", "ko", "zh",
]);

function matchTokens(index, query) {
  const joined = query.join("");
  if (!joined) return "";
  let best = "";
  let bestKey = null;
  for (const entry of index || []) {
    const hit = query.every(token => entry.set.has(token)) || entry.joined.includes(joined);
    if (!hit) continue;
    const key = [entry.tokens.length - query.length, entry.region, entry.joined.length, entry.name.length, entry.name];
    if (!bestKey || compareKey(key, bestKey) < 0) {
      best = entry.name;
      bestKey = key;
    }
  }
  return best;
}

/** Best No-Intro name for a ROM stem: token-superset or joined-substring match, region-aware. */
export function matchLibretroName(index, stem) {
  const full = tokens(stem);
  const cut = full.findIndex((token, position) => position > 0 && NOISE_TOKENS.has(token));
  const queries = cut > 0 ? [full, full.slice(0, cut)] : [full];
  for (const query of queries) {
    const found = matchTokens(index, query);
    if (found) return found;
  }
  return "";
}

const compareKey = (a, b) => {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === right) continue;
    if (typeof left === "number" && typeof right === "number") return left - right;
    return String(left) < String(right) ? -1 : 1;
  }
  return 0;
};

export function libretroThumbUrl(system, set, name) {
  return RAW_BASE + [system, set, `${name}.png`].map(part => encodeURIComponent(part)).join("/");
}

const catalogCache = new Map(); // system → Promise<index>

// Systems whose thumbnails folder ships its own DAT (it names the repo's files exactly).
const DAT_SYSTEMS = new Set(["Nintendo - Game Boy", "Nintendo - Game Boy Color", "Nintendo - Game Boy Advance"]);

// Name sources, best first: the thumbnails repo's own DAT, then GitHub's contents listing of
// Named_Boxarts (the real file names; GitHub's unauthenticated API allows 60 requests an hour).
// ponytail: the contents API caps a listing at 1000 entries, so systems with more boxarts than
// that (SNES, NES, Wii) only index their first 1000 alphabetically — upgrade path is the git-trees
// API if those systems ever matter. When neither answers, the ROM's own file names are tried.
async function loadCatalog(system, fetchImpl) {
  const timeout = () => AbortSignal.timeout(20000);
  if (DAT_SYSTEMS.has(system)) {
    const datUrl = RAW_BASE + encodeURIComponent(system) + "/" + encodeURIComponent(`${system}.dat`);
    const dat = await fetchImpl(datUrl, { signal: timeout() }).catch(() => null);
    if (dat && dat.ok) {
      const names = parseLibretroDat(await dat.text());
      if (names.length) return buildLibretroIndex(names);
    }
  }
  const listingUrl =
    "https://api.github.com/repos/libretro/libretro-thumbnails/contents/" + encodeURIComponent(system) + "/Named_Boxarts";
  const listing = await fetchImpl(listingUrl, { headers: { Accept: "application/vnd.github+json" }, signal: timeout() }).catch(
    () => null
  );
  if (listing && listing.ok) {
    const data = await listing.json().catch(() => null);
    if (Array.isArray(data)) {
      const names = data
        .filter(entry => entry && entry.type === "file" && /\.png$/i.test(String(entry.name || "")))
        .map(entry => String(entry.name).replace(/\.png$/i, ""));
      if (names.length) return buildLibretroIndex(names);
    }
  }
  throw new Error("libretro catalog unavailable");
}

/** The system's name index (one listing per session, retried after a failure). */
export function libretroCatalog(system, fetchImpl = globalThis.fetch) {
  let pending = catalogCache.get(system);
  if (!pending) {
    pending = loadCatalog(system, fetchImpl).catch(error => {
      catalogCache.delete(system);
      throw error;
    });
    catalogCache.set(system, pending);
  }
  return pending;
}

export function clearLibretroCatalog() {
  catalogCache.clear();
}

/**
 * Candidate artwork URLs for an emulation entry, best first: `cover` → Named_Boxarts, anything
 * else → Named_Snaps. Game Boy / Game Boy Color entries also try the sibling system (ROM files
 * are often mislabelled between the two); when the name list yields no match — no list, a typo'd
 * stem, or a listing truncated at 1000 entries — the ROM's own stems are tried verbatim.
 */
export async function libretroArtUrls(game, kind = "cover", { fetchImpl = globalThis.fetch } = {}) {
  const systems = libretroSystems(game);
  if (!systems.length) return [];
  const set = kind === "cover" ? "Named_Boxarts" : "Named_Snaps";
  const stems = libretroStems(game);
  if (!stems.length) return [];
  const urls = [];
  for (const system of systems) {
    let index = null;
    try {
      index = await libretroCatalog(system, fetchImpl);
    } catch {
      index = null;
    }
    const names = [];
    for (const stem of stems) {
      const name = index ? matchLibretroName(index, stem) : "";
      if (name && !names.includes(name)) names.push(name);
    }
    if (!names.length) names.push(...stems);
    for (const name of names) {
      const url = libretroThumbUrl(system, set, name);
      if (!urls.includes(url)) urls.push(url);
    }
  }
  return urls;
}

/** First candidate artwork URL for an emulation entry ("" when the game is not a console title). */
export async function libretroArtUrl(game, kind = "cover", options = {}) {
  return (await libretroArtUrls(game, kind, options))[0] || "";
}
