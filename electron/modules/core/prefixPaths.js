/**
 * Wine/Proton prefix path helpers shared by the launcher, the achievement scanner and the
 * game-data detector. A prefix path on disk can be either a WINEPREFIX (drive_c directly
 * inside) or a compatdata root that keeps the prefix in pfx/ (Steam, Ascendara, Heroic).
 */

const fs = require("fs");
const path = require("path");

function isDir(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

/**
 * WINEPREFIX for a configured prefix path: a compatdata root (…/compatdata/<id> or
 * …/prefixes/<gameId>) resolves to its pfx/ folder when that exists; a prefix that
 * already holds drive_c is used as-is; any other path is created there.
 */
function resolveWinePrefix(raw) {
  if (!raw) return "";
  return winePrefixFor(raw) || raw;
}

/** The prefix for a data home root, or "" when neither layout exists on disk. */
function winePrefixFor(root) {
  if (!root) return "";
  if (isDir(path.join(root, "drive_c"))) return root;
  const pfx = path.join(root, "pfx");
  if (isDir(pfx)) return pfx;
  return "";
}

/** Existing drive_c folders for a prefix path (realpath-deduped: pfx -> . symlinks collapse). */
function driveCsOf(prefix) {
  const out = [];
  if (!prefix || typeof prefix !== "string") return out;
  for (const candidate of [path.join(prefix, "pfx", "drive_c"), path.join(prefix, "drive_c")]) {
    let real;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    if (!out.includes(real)) out.push(real);
  }
  return out;
}

/** Parse the launch_configs.prefix_sets JSON (object or raw DB string) into { active, sets }. */
function parsePrefixSets(value) {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      raw = {};
    }
  }
  const active = raw && typeof raw === "object" && typeof raw.active === "string" ? raw.active : "";
  const sets = raw && typeof raw === "object" && Array.isArray(raw.sets)
    ? raw.sets
        .filter(set => set && typeof set === "object" && typeof set.id === "string" && set.id)
        .map(set => ({
          id: set.id,
          name: typeof set.name === "string" && set.name ? set.name : "Game data",
          dir: typeof set.dir === "string" ? set.dir : "",
          source: typeof set.source === "string" ? set.source : "",
          copiedAt: typeof set.copiedAt === "string" ? set.copiedAt : "",
          createdAt: typeof set.createdAt === "string" ? set.createdAt : "",
        }))
    : [];
  return { active, sets };
}

/**
 * Root folder of the game's active MySweetLauncher-managed prefix (the "game data" set in use).
 * Legacy/single-set games fall back to `<prefixesDir>/<gameId>`. External shared prefixes are
 * resolved by callers via launchConfig.prefix before this helper.
 */
function activeOwnPrefixRoot({ prefixesDir, gameId, launchConfig, prefixSets }) {
  const parsed = parsePrefixSets(prefixSets !== undefined ? prefixSets : launchConfig && launchConfig.prefixSets);
  const active =
    parsed.sets.find(set => set.id === parsed.active) ||
    parsed.sets.find(set => set.id === "default") ||
    parsed.sets[0];
  return active && active.dir ? active.dir : path.join(String(prefixesDir || ""), String(gameId || ""));
}

/**
 * True when `target` is `parent` itself or lives inside it (realpath-free, segment-based string
 * check). Pass `{ allowSame: false }` to require a strictly deeper target.
 */
function isInsideDir(parent, target, { allowSame = true } = {}) {
  if (!parent || !target) return false;
  const rel = path.relative(path.resolve(parent), path.resolve(target));
  if (rel === "") return allowSame;
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

module.exports = {
  resolveWinePrefix,
  winePrefixFor,
  driveCsOf,
  parsePrefixSets,
  activeOwnPrefixRoot,
  isInsideDir,
};
