/**
 * Copy another launcher's Wine/Proton prefix into a MySweetLauncher-managed game prefix.
 *
 * "Copy" = clone the prefix folder into `<prefixesDir>/<gameId>/pfx` (the default MySweetLauncher
 * prefix layout: umu-run gets the root, Proton uses the pfx/ inside). The source is left untouched,
 * so the other launcher can be uninstalled afterwards. A second copy (refresh) merges only the
 * user data + registry into the existing prefix so Proton's own files and newer game data stay put.
 */

const fs = require("node:fs");
const path = require("node:path");
const { winePrefixFor } = require("./prefixPaths");

const USER_DIRS = ["users", "ProgramData"];
const USER_FILES = ["user.reg", "userdef.reg"];

function lstatSafe(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

/**
 * Merge-copy `from` into `to` entry by entry. Plain fs.cpSync(…, { verbatimSymlinks: true })
 * throws EEXIST when a symlink already exists at the destination (Wine prefixes are full of
 * them: users/<name> -> steamuser, Application Data -> ./AppData/Roaming, …), so links are
 * removed and recreated here instead of copied over.
 */
function mergeCopy(from, to) {
  const stat = fs.lstatSync(from);
  const existing = lstatSafe(to);
  if (stat.isDirectory()) {
    if (existing && !existing.isDirectory()) fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) mergeCopy(path.join(from, name), path.join(to, name));
    return;
  }
  if (stat.isSymbolicLink()) {
    if (existing) fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.symlinkSync(fs.readlinkSync(from), to);
    return;
  }
  if (existing) fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  try {
    fs.chmodSync(to, stat.mode);
  } catch {}
}

/**
 * Clone (first time) or refresh (existing prefix) another launcher's prefix into this game's
 * own prefix. `source` is the data home root (compatdata root or direct WINEPREFIX).
 * Returns { mode: "clone" | "refresh", path } or throws when the source is not a prefix.
 */
function copyGamePrefix({ source, prefixesDir, gameId, targetDir }) {
  if (!source || !prefixesDir || !gameId) throw new Error("A source prefix and a target game are required");
  const src = winePrefixFor(source);
  if (!src) {
    const error = new Error("The game data folder is no longer available");
    error.code = "MSP_NOT_FOUND";
    throw error;
  }
  const gameRoot = targetDir ? path.resolve(String(targetDir)) : path.join(prefixesDir, gameId);
  const dst = path.join(gameRoot, "pfx");
  const existing = fs.existsSync(path.join(dst, "drive_c"));
  fs.mkdirSync(gameRoot, { recursive: true });
  if (!existing) {
    fs.mkdirSync(dst, { recursive: true });
    try {
      // verbatimSymlinks keeps relative links such as dosdevices/c: -> ../drive_c valid
      fs.cpSync(src, dst, { recursive: true, force: true, verbatimSymlinks: true });
    } catch (error) {
      // never leave a half-written prefix behind: a retry would mistake it for an existing one
      fs.rmSync(gameRoot, { recursive: true, force: true });
      throw error;
    }
    return { mode: "clone", path: gameRoot };
  }
  // refresh: overwrite the user data + registry from the source, leave Proton's files alone
  let copied = false;
  for (const dir of USER_DIRS) {
    const from = path.join(src, "drive_c", dir);
    if (!fs.existsSync(from)) continue;
    mergeCopy(from, path.join(dst, "drive_c", dir));
    copied = true;
  }
  for (const file of USER_FILES) {
    const from = path.join(src, file);
    if (!fs.existsSync(from)) continue;
    fs.copyFileSync(from, path.join(dst, file));
    copied = true;
  }
  if (!copied) {
    const error = new Error("The source game data folder has no user data left to copy");
    error.code = "MSP_NOT_FOUND";
    throw error;
  }
  return { mode: "refresh", path: gameRoot };
}

module.exports = { copyGamePrefix, mergeCopy };
