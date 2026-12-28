/**
 * Emulation shelf (Phase 6) — pure module (no Electron imports).
 *
 * - PLATFORMS: console catalogue (Playnite-style platform names so ROM games
 *   share platforms with imported library games) + default emulator + args template.
 * - EMULATORS: detection table (binary names) + default save folders.
 * - scanRoms({roots}): read-only walk of ROM roots; each root child folder is a
 *   console folder (ps1, ps3, switch, 3ds, wii, gb-gba, ds, xbox360, …).
 *   Per-console ROM discovery reuses the fork's retro scanner
 *   (electron/modules/retro/scanner.js — EBOOT.BIN/PARAM.SFO, CUE groups, disc
 *   header checks); xbox360 has its own content-folder scan (Xenia layout).
 * - emulator_profiles: one row per platform (binary, args template, config dir,
 *   save dirs); `emulationContext(db, gameId)` feeds launch.js's `emulator` runner.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { scan: retroScan } = require("../retro/scanner");

const PLATFORMS = {
  ps1: {
    name: "Sony PlayStation",
    emulator: "duckstation",
    argsTemplate: "-batch {rom}",
    folders: ["ps1", "psx", "playstation"],
  },
  ps2: { name: "Sony PlayStation 2", emulator: "pcsx2", argsTemplate: "-batch {rom}", folders: ["ps2"] },
  ps3: { name: "Sony PlayStation 3", emulator: "rpcs3", argsTemplate: "--no-gui {rom}", folders: ["ps3"] },
  psp: { name: "Sony PSP", emulator: "ppsspp", argsTemplate: "{rom}", folders: ["psp"] },
  gamecube: {
    name: "Nintendo GameCube",
    emulator: "dolphin",
    argsTemplate: "-b -e {rom}",
    folders: ["gc", "gamecube", "ngc"],
  },
  wii: { name: "Nintendo Wii", emulator: "dolphin", argsTemplate: "-b -e {rom}", folders: ["wii"] },
  gb: { name: "Nintendo Game Boy", emulator: "mgba", argsTemplate: "-f {rom}", folders: ["gb"] },
  gbc: { name: "Nintendo Game Boy Color", emulator: "mgba", argsTemplate: "-f {rom}", folders: ["gbc"] },
  gba: { name: "Nintendo Game Boy Advance", emulator: "mgba", argsTemplate: "-f {rom}", folders: ["gba"] },
  nds: { name: "Nintendo DS", emulator: "melonds", argsTemplate: "-f {rom}", folders: ["ds", "nds"] },
  "3ds": { name: "Nintendo 3DS", emulator: "azahar", argsTemplate: "{rom}", folders: ["3ds", "n3ds"] },
  switch: { name: "Nintendo Switch", emulator: "ryujinx", argsTemplate: "{rom}", folders: ["switch", "ns", "nsw"] },
  xbox360: { name: "Microsoft Xbox 360", emulator: "xenia", argsTemplate: "{rom}", folders: ["xbox360", "x360"] },
};

/** Console folders that hold several Game Boy generations (platform decided per file). */
const FAMILY_FOLDERS = {
  "gb-gba": ["gb", "gbc", "gba"],
  "gb-gbc-gba": ["gb", "gbc", "gba"],
  gameboy: ["gb", "gbc", "gba"],
};

const EMULATORS = {
  duckstation: {
    name: "DuckStation",
    bins: ["duckstation-qt", "duckstation", "DuckStation-x86_64.AppImage", "duckstation-qt.AppImage"],
    saveDirs: ["~/.config/duckstation/memcards"],
  },
  pcsx2: { name: "PCSX2", bins: ["pcsx2-qt", "pcsx2", "pcsx2.AppImage"], saveDirs: ["~/.config/PCSX2/memcards"] },
  rpcs3: {
    name: "RPCS3",
    bins: ["rpcs3", "rpcs3.AppImage", "rpcs3.appimage_0.appimage", "rpcs3.appimage"],
    saveDirs: ["~/.config/rpcs3/dev_hdd0/home/00000001/savedata"],
  },
  ppsspp: { name: "PPSSPP", bins: ["PPSSPPSDL", "ppsspp", "ppsspp-qt"], saveDirs: ["~/.config/ppsspp/PSP/SAVEDATA"] },
  dolphin: {
    name: "Dolphin",
    bins: ["dolphin-emu", "dolphin-emu-qt2", "dolphin"],
    saveDirs: ["~/.local/share/dolphin-emu/Wii", "~/.local/share/dolphin-emu/GC"],
  },
  mgba: { name: "mGBA", bins: ["mgba-qt", "mgba"], saveDirs: [] },
  melonds: { name: "melonDS", bins: ["melonDS", "melonds"], saveDirs: [] },
  azahar: { name: "Azahar", bins: ["azahar", "azahar-qt"], saveDirs: ["~/.local/share/azahar-emu/nand"] },
  ryujinx: { name: "Ryujinx", bins: ["ryujinx", "ryujinx.sh", "Ryujinx"], saveDirs: ["~/.config/Ryujinx/bis/user/save"] },
  xenia: {
    name: "Xenia Canary",
    bins: ["xenia_canary", "xenia-canary", "xenia_canary.appimage", "xenia-canary.appimage"],
    saveDirs: ["~/.local/share/Xenia/content"],
  },
};

const SEARCH_DIRS = [
  "~/.local/bin",
  "/usr/local/bin",
  "/usr/sbin",
  "/usr/bin",
  "/bin",
  "~/Applications",
  "~/AppImages",
  "~/Downloads",
  "/mnt/software/appimages",
];

function expandHome(value, homedir) {
  const trimmed = String(value || "").trim();
  if (trimmed === "~") return homedir;
  if (trimmed.startsWith("~/")) return path.join(homedir, trimmed.slice(2));
  return trimmed;
}

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function isExecutableFile(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Look for each known emulator in the usual places. Returns { emulatorId: absolutePath }. */
function detectEmulators({ homedir = os.homedir(), dirs = SEARCH_DIRS } = {}) {
  const found = {};
  const searchDirs = dirs.map(dir => expandHome(dir, homedir));
  for (const [id, emulator] of Object.entries(EMULATORS)) {
    for (const dir of searchDirs) {
      let entries;
      try {
        entries = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const bin of emulator.bins) {
        const match = entries.find(entry => entry === bin || entry.toLowerCase() === bin.toLowerCase());
        if (!match) continue;
        const full = path.join(dir, match);
        if (isExecutableFile(full)) {
          found[id] = full;
          break;
        }
      }
      if (found[id]) break;
    }
  }
  return found;
}

function listPlatforms() {
  return Object.entries(PLATFORMS).map(([key, platform]) => ({
    key,
    name: platform.name,
    emulator: platform.emulator,
    emulatorName: EMULATORS[platform.emulator] ? EMULATORS[platform.emulator].name : platform.emulator,
    argsTemplate: platform.argsTemplate,
    folders: platform.folders,
  }));
}

function defaultSaveDirs(emulatorId, homedir) {
  const emulator = EMULATORS[emulatorId];
  if (!emulator) return [];
  return emulator.saveDirs.map(dir => expandHome(dir, homedir));
}

// ------------------------------------------------------------------ scanning

function readXboxTitleMap(dir) {
  const map = {};
  try {
    const text = fs.readFileSync(path.join(dir, "generate-games.py"), "utf8");
    const pattern = /"TitleID"\s*:\s*"([0-9A-Fa-f]{8})"\s*,\s*"Title"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    for (const match of text.matchAll(pattern)) {
      map[match[1].toUpperCase()] = match[2].replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, "\\");
    }
  } catch {}
  return map;
}

/**
 * Xbox 360 content types that hold a playable title. 000B0000 (title updates),
 * 00000001 (saves / marketplace) and the other small types are not games.
 */
const XBOX_GAME_CONTENT_TYPES = new Set(["00000002", "000C0000", "000D0000", "00004000", "00007000"]);

/** Xenia content layout: 0000000000000000/<TitleID>/<content type>/<file>. */
function scanXbox360Dir(dir) {
  const warnings = [];
  const entries = [];
  const contentRoot = path.join(dir, "0000000000000000");
  if (!isDir(contentRoot)) {
    warnings.push("xbox360: no 0000000000000000 content folder — skipped");
    return { entries, warnings };
  }
  const titleMap = readXboxTitleMap(dir);
  for (const titleId of fs.readdirSync(contentRoot)) {
    if (!/^[0-9A-Fa-f]{8}$/.test(titleId)) continue;
    const titleDir = path.join(contentRoot, titleId);
    if (!isDir(titleDir)) continue;
    let best = null; // { file, size } — a default.xex wins outright
    const walk = (current, depth) => {
      let listing;
      try {
        listing = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of listing) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (depth === 0 && !XBOX_GAME_CONTENT_TYPES.has(entry.name)) continue;
          if (depth < 2) walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        if (/^default\.xex$/i.test(entry.name)) {
          best = { file: full, size: Infinity };
          return;
        }
        try {
          const size = fs.statSync(full).size;
          if (size >= 20 * 1024 * 1024 && (!best || size > best.size)) best = { file: full, size };
        } catch {}
      }
    };
    walk(titleDir, 0);
    if (!best) continue; // saves / small content only
    const title = titleMap[titleId.toUpperCase()];
    entries.push({
      source: "rom:xbox360",
      externalId: best.file,
      name: title || `Xbox 360 ${titleId.toUpperCase()}`,
      installPath: dir,
      executable: best.file,
      installed: true,
      platform: PLATFORMS.xbox360.name,
    });
  }
  return { entries, warnings };
}

function countPs3Packages(gamesDir) {
  let count = 0;
  let children = [];
  try {
    children = fs.readdirSync(gamesDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const child of children) {
    if (!child.isDirectory() || child.name === "shortcuts") continue;
    const dir = path.join(gamesDir, child.name);
    let hasPkg = false;
    let hasEb = false;
    const walk = (current, depth) => {
      let listing = [];
      try {
        listing = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of listing) {
        if (entry.isDirectory()) {
          if (depth < 3) walk(path.join(current, entry.name), depth + 1);
        } else if (/\.pkg$/i.test(entry.name)) hasPkg = true;
        else if (entry.name.toUpperCase() === "EBOOT.BIN") hasEb = true;
      }
    };
    walk(dir, 0);
    if (hasPkg && !hasEb) count++;
  }
  return count;
}

/** Filename → display title: drop extension, [tags], metadata (…) groups; underscores → spaces. */
function cleanRomName(raw) {
  let name = String(raw || "");
  name = name.replace(/\.[a-z0-9]{2,5}$/i, "");
  name = name.replace(/[™®©]/g, "");
  name = name.replace(/\[[^\]]*\]/g, " ");
  name = name.replace(/\(([^)]*)\)/g, (match, inner) =>
    /,|^\d|\b(USA|Europe|Japan|World|Asia|Korea|China|Australia|Germany|France|Spain|Italy|Brazil|Canada|EU|US|UK|JP|EUR|En|Fr|De|Es|It|Nl|Sv|No|Da|Fi|Pl|Pt|Ru|Ja|Ko|Zh|Multi\d*|Rev|Version|Beta|Proto|Demo|Kiosk|Channel|Promo|Sample|Trial|Unl|NDS|GB|MB|KB|v\d)\b/i.test(
      inner
    )
      ? " "
      : match
  );
  name = name.replace(/_/g, " ").replace(/(?<=[A-Za-z])\.(?=[A-Za-z])/g, " ");
  name = name.replace(/\s+/g, " ").trim();
  // trailing release tags: "… USA NDS-LGC", "… EUR NDS-SweeTnDs", "… USA GBA-TRM", "… 2 NDS-frieNDS"
  name = name.replace(/\s+(USA|EUR|EU|US|UK|JP|JPN|Europe|Japan|World)\s+[A-Za-z0-9]{1,12}(?:-[A-Za-z0-9]+)?$/i, "");
  name = name.replace(/\s+(?:NDS|GBA|GBC|GB|3DS|SNES|NES|N64|PS1|ISO)[-_][A-Za-z0-9+]+$/i, "");
  name = name.replace(/^[\s-]+|[\s-]+$/g, "");
  if (name && name === name.toLowerCase()) {
    name = name.replace(/\b\p{L}/gu, letter => letter.toUpperCase());
  }
  return name;
}

/**
 * Read-only scan of ROM roots.
 * Returns { entries, warnings, perPlatform, scannedSources } — entries are
 * ready for library-import's importEntries().
 */
async function scanRoms({ roots = [], homedir = os.homedir(), onProgress } = {}) {
  const warnings = [];
  const entries = [];
  const perPlatform = {};
  const scannedSources = [];

  const markScanned = key => {
    const source = `rom:${key}`;
    if (!scannedSources.includes(source)) scannedSources.push(source);
  };

  const pushPlatform = (key, list, installPath) => {
    for (const game of list) {
      const romPath = game.files[0];
      entries.push({
        source: `rom:${key}`,
        externalId: romPath,
        name: cleanRomName(game.title),
        installPath,
        executable: romPath,
        installed: true,
        platform: PLATFORMS[key].name,
      });
    }
    if (list.length) perPlatform[key] = (perPlatform[key] || 0) + list.length;
  };

  for (const rootRaw of roots) {
    if (typeof rootRaw !== "string" || !rootRaw.trim()) continue;
    const root = expandHome(rootRaw, homedir);
    let children = [];
    try {
      children = fs.readdirSync(root, { withFileTypes: true });
    } catch (error) {
      warnings.push(`${root}: ${error.message}`);
      continue;
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const dir = path.join(root, child.name);
      const keys = consoleKeysForFolder(child.name);
      if (!keys.length) continue;

      // console folder: use its games/ subfolder when present, otherwise the folder itself
      const gamesDir = isDir(path.join(dir, "games")) ? path.join(dir, "games") : dir;

      if (keys.length === 1 && keys[0] === "xbox360") {
        const xbox = scanXbox360Dir(dir);
        warnings.push(...xbox.warnings);
        if (isDir(path.join(dir, "0000000000000000"))) markScanned("xbox360");
        pushPlatform("xbox360", xbox.entries.map(entry => ({ title: entry.name, files: [entry.executable] })), dir);
        continue;
      }

      for (const key of keys) {
        try {
          if (onProgress) onProgress({ platform: key, dir: gamesDir });
          const result = await retroScan(key, [gamesDir], () => {}, []);
          warnings.push(...result.warnings.slice(0, 5));
          markScanned(key);
          // Switch game folders carry DLC/update NSPs in subfolders; keep the base game only
          const picked =
            key === "switch"
              ? result.games.filter(game => {
                  const parts = String(game.files[0]).slice(gamesDir.length + 1).split(path.sep);
                  return !parts.slice(0, -1).some(segment => /^(dlc|update|updates|patch)$/i.test(segment));
                })
              : result.games;
          pushPlatform(key, picked, gamesDir);
          if (key === "ps3") {
            const packaged = countPs3Packages(gamesDir);
            if (packaged) {
              warnings.push(
                `${packaged} packaged PS3 games (.pkg, not installed in RPCS3) were skipped — install them in RPCS3 first`
              );
            }
          }
        } catch (error) {
          warnings.push(`${PLATFORMS[key].name}: ${error.message}`);
        }
      }
    }
  }

  return { entries, warnings, perPlatform, scannedSources };
}

// ------------------------------------------------------------------ profiles

function getProfiles(db) {
  const out = {};
  for (const row of db.prepare("SELECT * FROM emulator_profiles").all()) {
    out[row.platform] = rowToProfile(row);
  }
  return out;
}

function rowToProfile(row) {
  let saveDirs = [];
  try {
    const parsed = JSON.parse(row.save_dirs);
    if (Array.isArray(parsed)) saveDirs = parsed.filter(item => typeof item === "string");
  } catch {}
  return {
    platform: row.platform,
    name: row.name,
    executable: row.executable,
    argsTemplate: row.args_template,
    configDir: row.config_dir,
    saveDirs,
    updatedAt: row.updated_at,
  };
}

function upsertProfile(db, platform, fields = {}) {
  if (!PLATFORMS[platform]) throw new Error(`Unknown console: ${platform}`);
  const clean = value => (typeof value === "string" ? value.trim().slice(0, 1000) : "");
  const name = clean(fields.name) || EMULATORS[PLATFORMS[platform].emulator].name;
  const executable = clean(fields.executable);
  const argsTemplate = clean(fields.argsTemplate) || PLATFORMS[platform].argsTemplate;
  const configDir = clean(fields.configDir);
  const saveDirs = Array.isArray(fields.saveDirs)
    ? [...new Set(fields.saveDirs.map(item => clean(item)).filter(Boolean))].slice(0, 32)
    : [];
  db.prepare(
    `INSERT INTO emulator_profiles (platform, name, executable, args_template, config_dir, save_dirs, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(platform) DO UPDATE SET
       name = excluded.name, executable = excluded.executable, args_template = excluded.args_template,
       config_dir = excluded.config_dir, save_dirs = excluded.save_dirs, updated_at = excluded.updated_at`
  ).run(platform, name, executable, argsTemplate, configDir, JSON.stringify(saveDirs), new Date().toISOString());
  return getProfiles(db)[platform];
}

/** Create/refresh profiles for platforms whose emulator was detected (never clears an existing binary). */
function autoDetectProfiles(db, options = {}) {
  const homedir = options.homedir || os.homedir();
  const detected = detectEmulators({ homedir, dirs: options.dirs });
  const existing = getProfiles(db);
  const platforms = [];
  for (const [key, platform] of Object.entries(PLATFORMS)) {
    const binary = detected[platform.emulator];
    if (!binary) continue;
    const current = existing[key];
    if (current && current.executable) continue; // keep user's binary
    upsertProfile(db, key, {
      name: EMULATORS[platform.emulator].name,
      executable: binary,
      argsTemplate: (current && current.argsTemplate) || platform.argsTemplate,
      configDir: (current && current.configDir) || "",
      saveDirs: current && current.saveDirs.length ? current.saveDirs : defaultSaveDirs(platform.emulator, homedir),
    });
    platforms.push(key);
  }
  return { detected, updated: platforms };
}

/** What launch.js's emulator runner needs for a game: ROM path + platform + profile. */
function emulationContext(db, gameId) {
  const rom = db
    .prepare(
      "SELECT source, external_id, executable, installed FROM external_entries WHERE game_id = ? AND source LIKE 'rom:%' ORDER BY installed DESC, id LIMIT 1"
    )
    .get(gameId);
  if (!rom) return null;
  const platform = String(rom.source).slice(4);
  const profile = db.prepare("SELECT * FROM emulator_profiles WHERE platform = ?").get(platform);
  const meta = PLATFORMS[platform];
  return {
    platform,
    platformName: meta ? meta.name : platform,
    emulatorName: meta && EMULATORS[meta.emulator] ? EMULATORS[meta.emulator].name : meta ? meta.emulator : "emulator",
    romPath: rom.executable || rom.external_id,
    profile: profile ? rowToProfile(profile) : null,
  };
}

/** Console keys for a ROM folder name (shared by scanning and root suggestions). */
function consoleKeysForFolder(name) {
  const lower = String(name || "").toLowerCase();
  if (FAMILY_FOLDERS[lower]) return FAMILY_FOLDERS[lower];
  const match = Object.keys(PLATFORMS).find(key => PLATFORMS[key].folders.includes(lower));
  return match ? [match] : [];
}

function looksLikeRomRoot(dir) {
  let children = [];
  try {
    children = fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory());
  } catch {
    return false;
  }
  return children.some(entry => consoleKeysForFolder(entry.name).length > 0);
}

let suggestionCache = { key: "", at: 0, value: [] };

/** Existing dirs on this machine that look like a ROM root (one folder per console). */
function suggestRomRoots({ homedir = os.homedir() } = {}) {
  // Mount probing is synchronous; cache briefly so page state round-trips don't re-walk /mnt.
  // ponytail: 30s cache, invalidate sooner only if fresh mounts need to appear instantly.
  const now = Date.now();
  if (suggestionCache.key === homedir && now - suggestionCache.at < 30000) return suggestionCache.value;
  const candidates = [
    "~/roms",
    "~/Roms",
    "~/Rom",
    "~/Emulation",
    "~/Emulation/roms",
    "~/Emulators/roms",
    "/mnt/roms",
    "/mnt/games/roms",
  ].map(dir => expandHome(dir, homedir));
  // Discover mount-style roots like /mnt/cloudstorage/roms without hardcoding one machine's layout.
  const user = path.basename(homedir);
  for (const base of ["/mnt", `/media/${user}`, `/run/media/${user}`]) {
    let mounts = [];
    try {
      mounts = fs.readdirSync(base, { withFileTypes: true }).filter(entry => entry.isDirectory());
    } catch {
      continue;
    }
    for (const mount of mounts) {
      const dir = path.join(base, mount.name);
      candidates.push(dir);
      candidates.push(path.join(dir, "roms"));
    }
  }
  const seen = new Set();
  const out = [];
  for (const dir of candidates) {
    let real;
    try {
      real = fs.realpathSync(dir);
      if (!isDir(real)) continue;
    } catch {
      continue;
    }
    const key = process.platform === "darwin" || process.platform === "win32" ? real.toLowerCase() : real;
    if (seen.has(key)) continue;
    if (!looksLikeRomRoot(real)) continue;
    seen.add(key);
    out.push(dir);
  }
  suggestionCache = { key: homedir, at: now, value: out };
  return out;
}

/** ROM games for one console, ordered by name, with cover availability for the shelf panel. */
function consoleGames(db, platform) {
  if (!Object.hasOwn(PLATFORMS, platform)) throw new Error(`Unknown console: ${platform}`);
  return db
    .prepare(
      `SELECT g.id, g.name, MAX(g.playtime_seconds) AS playtimeSeconds, MAX(g.play_count) AS playCount,
              MAX(g.updated_at) AS updatedAt,
              MAX(CASE WHEN COALESCE(e.installed, 1) = 1 THEN 1 ELSE 0 END) AS installed,
              EXISTS(SELECT 1 FROM media m WHERE m.game_id = g.id AND m.kind = 'cover') AS cover
       FROM external_entries e
       JOIN games g ON g.id = e.game_id
       WHERE e.source = ?
       GROUP BY g.id
       ORDER BY g.name COLLATE NOCASE`
    )
    .all(`rom:${platform}`)
    .map(row => {
      const installed = Number(row.installed ?? 1) === 1;
      return {
        id: row.id,
        name: row.name,
        playtimeSeconds: Number(row.playtimeSeconds || 0),
        playCount: Number(row.playCount || 0),
        updatedAt: row.updatedAt,
        cover: Number(row.cover) === 1,
        installed,
        missing: !installed,
      };
    });
}

/** Folder for "Open saves": first existing profile save dir, else the ROM install folder. */
function saveDirToOpen(db, platform, homedir = os.homedir()) {
  const profile = db.prepare("SELECT * FROM emulator_profiles WHERE platform = ?").get(platform);
  const dirs = profile ? rowToProfile(profile).saveDirs.map(dir => expandHome(dir, homedir)) : [];
  for (const dir of dirs) {
    if (isDir(dir)) return dir;
  }
  const rom = db
    .prepare("SELECT install_path FROM external_entries WHERE source = ? LIMIT 1")
    .get(`rom:${platform}`);
  if (rom && isDir(rom.install_path)) return rom.install_path;
  return null;
}

module.exports = {
  PLATFORMS,
  EMULATORS,
  listPlatforms,
  detectEmulators,
  scanRoms,
  cleanRomName,
  scanXbox360Dir,
  readXboxTitleMap,
  getProfiles,
  upsertProfile,
  autoDetectProfiles,
  emulationContext,
  consoleGames,
  consoleKeysForFolder,
  suggestRomRoots,
  saveDirToOpen,
  defaultSaveDirs,
};
