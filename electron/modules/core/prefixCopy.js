/**
 * Copy another launcher's Wine/Proton prefix into a MySweetLauncher-managed game prefix.
 *
 * "Copy" = clone the prefix folder into `<prefixesDir>/<gameId>/pfx` (the default MySweetLauncher
 * prefix layout: umu-run gets the root, Proton uses the pfx/ inside). The source is left untouched,
 * so the other launcher can be uninstalled afterwards. A second copy (refresh) merges only the
 * user data + registry into the existing prefix so Proton's own files and newer game data stay put.
 *
 * Everything is async (fs.promises): copying a multi-GB prefix must never block the Electron main
 * thread — a folder-scan import can copy dozens of prefixes in one go. The first clone lands in a
 * sibling staging folder and is renamed into place, so a killed process never leaves a half-written
 * prefix that a later refresh would mistake for a real one. A cancelled CLONE discards its staging
 * dir; a cancelled REFRESH (merge into an existing prefix) stops between files and can leave that
 * prefix partially merged — callers surface it as a warning (error.partial = true).
 */

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const { winePrefixFor } = require("./prefixPaths");

const USER_DIRS = ["users", "ProgramData"];
const USER_FILES = ["user.reg", "userdef.reg"];
const MANIFEST_NAME = ".msp-game-data.json";

function readManifest(gameRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(gameRoot, MANIFEST_NAME), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeManifest(gameRoot, { source, copiedAt }) {
  const existing = readManifest(gameRoot) || {};
  const payload = {
    version: 1,
    source: source ? path.resolve(String(source)) : existing.source || "",
    copiedAt: copiedAt || new Date().toISOString(),
    createdAt: existing.createdAt || new Date().toISOString(),
  };
  try {
    const file = path.join(gameRoot, MANIFEST_NAME);
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch {
    // manifest is a convenience for reuse/cleanup; the prefix itself is the source of truth
  }
}

/**
 * Find an unreferenced managed prefix previously cloned from `source` so a re-import can adopt
 * it instead of cloning another hundreds-of-MB copy. `referencedDirs` holds every dir a current
 * game uses (default roots + data sets + shared paths inside prefixesDir).
 */
async function findReusableCopy({ prefixesDir, source, referencedDirs = [] }) {
  if (!prefixesDir || !source) return "";
  const wanted = path.resolve(String(source));
  const referenced = new Set([...(referencedDirs || [])].filter(Boolean).map(dir => path.resolve(String(dir))));
  let names = [];
  try {
    names = await fsp.readdir(prefixesDir, { withFileTypes: true });
  } catch {
    return "";
  }
  for (const entry of names) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = path.join(prefixesDir, entry.name);
    if (referenced.has(path.resolve(dir))) continue;
    const manifest = readManifest(dir);
    if (!manifest || !manifest.source) continue;
    if (path.resolve(String(manifest.source)) !== wanted) continue;
    if (!fs.existsSync(path.join(dir, "pfx", "drive_c"))) continue;
    return dir;
  }
  return "";
}

async function lstatSafe(file) {
  try {
    return await fsp.lstat(file);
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
function cancelledError() {
  const error = new Error("Copy cancelled");
  error.code = "MSP_CANCELLED";
  return error;
}

function checkCancelled(isCancelled) {
  if (isCancelled && isCancelled()) throw cancelledError();
}

async function mergeCopy(from, to, isCancelled = null) {
  checkCancelled(isCancelled);
  const stat = await fsp.lstat(from);
  const existing = await lstatSafe(to);
  if (stat.isDirectory()) {
    if (existing && !existing.isDirectory()) await fsp.rm(to, { recursive: true, force: true });
    await fsp.mkdir(to, { recursive: true });
    for (const name of await fsp.readdir(from)) await mergeCopy(path.join(from, name), path.join(to, name), isCancelled);
    return;
  }
  if (stat.isSymbolicLink()) {
    if (existing) await fsp.rm(to, { recursive: true, force: true });
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.symlink(await fsp.readlink(from), to);
    return;
  }
  if (existing) await fsp.rm(to, { recursive: true, force: true });
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await fsp.copyFile(from, to);
  try {
    await fsp.chmod(to, stat.mode);
  } catch {}
}

/**
 * Remove leftover `.<gameId>.msp-copying-<pid>-<ts>` staging folders from a killed process.
 * Live siblings (own pid / signalable pids) are left alone. Called by every clone and once at
 * startup for the managed prefixes directory.
 */
async function sweepStaleStaging(dir) {
  const pidAlive = pid => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM"; // alive, just not signalable by this user
    }
  };
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const match = /^\..+\.msp-copying-(\d+)-\d+$/.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!pid || pid === process.pid || pidAlive(pid)) continue;
    await fsp.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Clone (first time) or refresh (existing prefix) another launcher's prefix into this game's
 * own prefix. `source` is the data home root (compatdata root or direct WINEPREFIX).
 * Returns { mode: "clone" | "refresh", path } or throws when the source is not a prefix.
 */
async function copyGamePrefix({ source, prefixesDir, gameId, targetDir, isCancelled = null }) {
  if (!source || !prefixesDir || !gameId) throw new Error("A source prefix and a target game are required");
  checkCancelled(isCancelled);
  const src = winePrefixFor(source);
  if (!src) {
    const error = new Error("The game data folder is no longer available");
    error.code = "MSP_NOT_FOUND";
    throw error;
  }
  const gameRoot = targetDir ? path.resolve(String(targetDir)) : path.join(prefixesDir, gameId);
  const dst = path.join(gameRoot, "pfx");
  const existing = fs.existsSync(path.join(dst, "drive_c"));
  await fsp.mkdir(prefixesDir, { recursive: true });
  if (!existing) {
    const stagePrefix = `.${path.basename(gameRoot)}.msp-copying-`;
    const stageDir = path.dirname(gameRoot);
    // sweep leftovers of an interrupted copy (a killed process never got to clean its staging dir)
    await sweepStaleStaging(stageDir);
    const stage = path.join(stageDir, `${stagePrefix}${process.pid}-${Date.now()}`);
    try {
      await fsp.mkdir(path.join(stage, "pfx"), { recursive: true });
      // verbatimSymlinks keeps relative links such as dosdevices/c: -> ../drive_c valid
      // ponytail: fsp.cp cannot abort mid-tree — a cancel lands once the current clone finishes
      // (the staging dir is then discarded without touching the target).
      await fsp.cp(src, path.join(stage, "pfx"), { recursive: true, force: true, verbatimSymlinks: true });
      checkCancelled(isCancelled);
      // swap the finished copy in: remove whatever partial folder sits at the target first
      await fsp.rm(gameRoot, { recursive: true, force: true });
      await fsp.rename(stage, gameRoot);
    } catch (error) {
      // never leave a half-written prefix behind: a retry would mistake it for an existing one
      await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    writeManifest(gameRoot, { source, copiedAt: new Date().toISOString() });
    return { mode: "clone", path: gameRoot };
  }
  // refresh: overwrite the user data + registry from the source, leave Proton's files alone
  let copied = false;
  for (const dir of USER_DIRS) {
    checkCancelled(isCancelled);
    const from = path.join(src, "drive_c", dir);
    if (!fs.existsSync(from)) continue;
    try {
      await mergeCopy(from, path.join(dst, "drive_c", dir), isCancelled);
    } catch (error) {
      if (error && error.code === "MSP_CANCELLED") error.partial = true;
      throw error;
    }
    copied = true;
  }
  for (const file of USER_FILES) {
    checkCancelled(isCancelled);
    const from = path.join(src, file);
    if (!fs.existsSync(from)) continue;
    await fsp.copyFile(from, path.join(dst, file));
    copied = true;
  }
  if (!copied) {
    const error = new Error("The source game data folder has no user data left to copy");
    error.code = "MSP_NOT_FOUND";
    throw error;
  }
  writeManifest(gameRoot, { source, copiedAt: new Date().toISOString() });
  return { mode: "refresh", path: gameRoot };
}

module.exports = { copyGamePrefix, mergeCopy, sweepStaleStaging, findReusableCopy, readManifest, writeManifest, MANIFEST_NAME };
