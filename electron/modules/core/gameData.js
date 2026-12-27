/**
 * MySweetLauncher-managed game data: one or more per-game Wine/Proton prefixes (data sets).
 *
 * Every game has a default data set in `<data>/MySweetLauncher/prefixes/<gameId>`; "New game
 * data" adds another prefix folder (`<gameId>--<setId>`) while preserving the existing ones, and
 * switching data sets only changes which one is active. Deleting moves a single set's folder to
 * the OS Trash; a shared prefix that belongs to another launcher is never deleted, only unlinked.
 *
 * The active set is mirrored into the legacy launch_configs columns (`prefix_source`,
 * `prefix_copied_at`; `prefix` stays "" for own sets) so launchers/watchers keep working, while
 * the authoritative list lives in launch_configs.prefix_sets.
 */

const fs = require("node:fs");
const path = require("node:path");
const { winePrefixFor, parsePrefixSets, isInsideDir } = require("./prefixPaths");
const { copyGamePrefix, findReusableCopy } = require("./prefixCopy");
const dataHomes = require("../library/dataHomes");

function defaultDir(prefixesDir, gameId) {
  return path.join(String(prefixesDir || ""), String(gameId || ""));
}

function describePrefix(winePrefix) {
  if (!winePrefix) return null;
  try {
    const stat = dataHomes.describeHome({ winePrefix }, Date.now() + 200);
    return {
      bytes: stat.bytes,
      files: stat.files,
      lastModified: stat.lastModified,
      hasData: stat.hasData,
      truncated: Boolean(stat.truncated),
    };
  } catch {
    return null;
  }
}

function defaultSet({ prefixesDir, gameId, launchConfig }) {
  const lc = launchConfig || {};
  const own = !lc.prefix; // legacy own mode carries the copy source on the launch config
  return {
    id: "default",
    name: "Game data 1",
    dir: defaultDir(prefixesDir, gameId),
    source: own ? lc.prefixSource || "" : "",
    copiedAt: own ? lc.prefixCopiedAt || "" : "",
    createdAt: "",
  };
}

/** Normalized { active, sets } — the default slot is always present. */
function normalizeSets({ prefixesDir, gameId, launchConfig }) {
  const lc = launchConfig || {};
  const parsed = parsePrefixSets(lc.prefixSets);
  let sets = parsed.sets.filter(set => set && set.id && set.dir);
  if (!sets.some(set => set.id === "default")) {
    const synthetic = defaultSet({ prefixesDir, gameId, launchConfig: lc });
    if (sets.length > 0) {
      // an existing multi-set list lost its default slot: add a clean default, don't reuse legacy metadata
      synthetic.source = "";
      synthetic.copiedAt = "";
    }
    sets = [synthetic, ...sets];
  }
  const active = sets.some(set => set.id === parsed.active) ? parsed.active : "default";
  return { active, sets };
}

/** Materialize the active set's copy metadata into the legacy launch config fields. */
function applyActive(launchConfig, prefixSets) {
  const lc = { ...(launchConfig || {}) };
  const active = prefixSets.sets.find(set => set.id === prefixSets.active) || prefixSets.sets[0];
  lc.prefixSource = active ? active.source || "" : "";
  lc.prefixCopiedAt = active ? active.copiedAt || "" : "";
  lc.prefixSets = { active: active ? active.id : "", sets: prefixSets.sets };
  return lc;
}

/** State of the active prefix plus every data set (for the Game data card). */
function gameDataInfo({ prefixesDir, gameId, launchConfig }) {
  const lc = launchConfig || {};
  const ps = normalizeSets({ prefixesDir, gameId, launchConfig: lc });
  const shared = Boolean(lc.prefix && !isInsideDir(prefixesDir, lc.prefix));
  const sets = ps.sets.map(set => {
    const exists = Boolean(set.dir && fs.existsSync(set.dir));
    return {
      id: set.id,
      name: set.name,
      dir: set.dir,
      exists,
      own: exists ? describePrefix(winePrefixFor(set.dir)) : null,
      source: set.source || "",
      copiedAt: set.copiedAt || "",
      createdAt: set.createdAt || "",
      active: !shared && set.id === ps.active,
    };
  });
  const activeSet = ps.sets.find(set => set.id === ps.active) || ps.sets[0];
  const activeDir = activeSet ? activeSet.dir : defaultDir(prefixesDir, gameId);
  const ownExists = Boolean(activeDir && fs.existsSync(activeDir));
  return {
    ownRoot: activeDir,
    ownExists,
    own: ownExists ? describePrefix(winePrefixFor(activeDir)) : null,
    activeSetId: ps.active,
    sets,
    shared,
    linkedPath: lc.prefix || "",
    linked: shared ? describePrefix(winePrefixFor(lc.prefix)) : null,
    source: lc.prefixSource || "",
    copiedAt: lc.prefixCopiedAt || "",
  };
}

function nextSetNumber(sets) {
  let max = 1;
  for (const set of sets) {
    const match = /^Game data (\d+)$/.exec(set.name || "");
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

function newSetId(sets) {
  let id = "";
  do {
    id = `d${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  } while (sets.some(set => set.id === id));
  return id;
}

/** Add a new empty prefix set (preserving the existing ones) and make it the active set. */
function newGameDataSet({ prefixesDir, gameId, launchConfig }) {
  const lc = launchConfig || {};
  const ps = normalizeSets({ prefixesDir, gameId, launchConfig: lc });
  const id = newSetId(ps.sets);
  const set = {
    id,
    name: `Game data ${nextSetNumber(ps.sets)}`,
    dir: path.join(String(prefixesDir), `${gameId}--${id}`),
    source: "",
    copiedAt: "",
    createdAt: new Date().toISOString(),
  };
  ps.sets.push(set);
  ps.active = id;
  return applyActive({ ...lc, prefix: "", prefixSource: "", prefixCopiedAt: "" }, ps);
}

/** Switch the active prefix to another data set (clears a shared external prefix if any). */
function selectGameDataSet({ prefixesDir, gameId, launchConfig, setId }) {
  const lc = launchConfig || {};
  const ps = normalizeSets({ prefixesDir, gameId, launchConfig: lc });
  const set = ps.sets.find(item => item.id === setId);
  if (!set) throw new Error("Game data set not found");
  ps.active = set.id;
  return applyActive({ ...lc, prefix: "" }, ps);
}

/** Record that the active set's data was (re)copied from another launcher. */
function rememberActiveCopy({ prefixesDir, gameId, launchConfig, source, copiedAt }) {
  const lc = launchConfig || {};
  const ps = normalizeSets({ prefixesDir, gameId, launchConfig: lc });
  const active = ps.sets.find(set => set.id === ps.active) || ps.sets[0];
  if (active) {
    active.source = source || "";
    active.copiedAt = copiedAt || "";
  }
  return applyActive({ ...lc, prefix: "" }, ps);
}

/** Every prefix dir inside `prefixesDir` that a current library game still references. */
function referencedDataDirs(db, prefixesDir) {
  const dirs = new Set();
  if (!db || !prefixesDir) return dirs;
  const root = path.resolve(String(prefixesDir));
  for (const row of db.prepare("SELECT game_id, prefix, prefix_sets FROM launch_configs").all()) {
    const gameRoot = path.join(root, String(row.game_id || ""));
    if (isInsideDir(root, gameRoot)) dirs.add(path.resolve(gameRoot));
    const ps = parsePrefixSets(row.prefix_sets);
    for (const set of ps.sets) if (set.dir && isInsideDir(root, set.dir)) dirs.add(path.resolve(set.dir));
    if (row.prefix && isInsideDir(root, row.prefix)) dirs.add(path.resolve(row.prefix));
  }
  return dirs;
}

/** Managed prefix folders under `prefixesDir` that no current game references (old copies). */
function orphanDataDirs({ db, prefixesDir }) {
  if (!db || !prefixesDir) return [];
  const root = path.resolve(String(prefixesDir));
  const referenced = referencedDataDirs(db, root);
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith("."))
    .map(entry => path.join(root, entry.name))
    .filter(dir => !referenced.has(path.resolve(dir)));
}

/**
 * Copy a data home into a game's own prefix, reusing an unreferenced managed copy previously
 * cloned from the same source (renamed into the target slot, then refreshed from the source) so
 * delete/re-import cycles don't accumulate duplicate copies.
 */
async function copyOrReusePrefix({ db, prefixesDir, gameId, targetDir, source, isCancelled = null }) {
  if (!prefixesDir || !source) throw new Error("A source prefix and a prefixes directory are required");
  const root = path.resolve(String(prefixesDir));
  const gameRoot = targetDir ? path.resolve(String(targetDir)) : path.join(root, String(gameId || ""));
  let reusedFrom = "";
  if (!fs.existsSync(path.join(gameRoot, "pfx", "drive_c"))) {
    const reusable = await findReusableCopy({ prefixesDir: root, source, referencedDirs: referencedDataDirs(db, root) });
    if (reusable && path.resolve(reusable) !== gameRoot) {
      await fs.promises.mkdir(path.dirname(gameRoot), { recursive: true });
      try {
        await fs.promises.rm(gameRoot, { recursive: true, force: true });
        await fs.promises.rename(reusable, gameRoot);
        reusedFrom = reusable;
      } catch {
        // reuse is an optimisation; fall back to a normal copy
      }
    }
  }
  try {
    return await copyGamePrefix({ source, prefixesDir: root, gameId, targetDir: gameRoot, isCancelled });
  } catch (error) {
    if (reusedFrom && fs.existsSync(gameRoot)) {
      try {
        await fs.promises.rename(gameRoot, reusedFrom);
      } catch {
        // best effort — never lose the adopted prefix path silently
      }
    }
    throw error;
  }
}

/**
 * Delete one data set: moves its own prefix folder to Trash and removes it from the list (the
 * default slot stays as a fresh empty prefix). A shared external prefix is never deleted — the
 * call only unlinks it and selects the active own set.
 */
async function deleteGameDataSet({ prefixesDir, gameId, launchConfig, setId, trashItem }) {
  const lc = launchConfig || {};
  const ps = normalizeSets({ prefixesDir, gameId, launchConfig: lc });
  if (lc.prefix && !isInsideDir(prefixesDir, lc.prefix)) {
    return { trashed: false, unlinked: true, launchConfig: applyActive({ ...lc, prefix: "" }, ps) };
  }
  const target = ps.sets.find(set => set.id === (setId || ps.active)) || ps.sets.find(set => set.id === "default");
  if (!target) throw new Error("Game data set not found");
  let trashed = false;
  if (target.dir && isInsideDir(prefixesDir, target.dir) && fs.existsSync(target.dir)) {
    if (typeof trashItem !== "function") throw new Error("Moving to Trash is not available");
    await trashItem(target.dir);
    trashed = true;
  }
  if (target.id === "default") {
    target.source = "";
    target.copiedAt = "";
    target.createdAt = "";
  } else {
    ps.sets = ps.sets.filter(set => set.id !== target.id);
    if (ps.active === target.id) ps.active = "default";
  }
  if (!ps.sets.some(set => set.id === ps.active)) ps.active = ps.sets[0] ? ps.sets[0].id : "default";
  return { trashed, unlinked: false, launchConfig: applyActive({ ...lc, prefix: "" }, ps) };
}

module.exports = {
  normalizeSets,
  gameDataInfo,
  newGameDataSet,
  selectGameDataSet,
  rememberActiveCopy,
  deleteGameDataSet,
  referencedDataDirs,
  orphanDataDirs,
  copyOrReusePrefix,
};
