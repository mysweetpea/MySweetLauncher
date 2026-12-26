/**
 * Game updates (Phase 15 prototype, pure — no Electron imports).
 *
 * DRM-free installs from pre-installed repacks keep their version in the
 * per-game `<Name>.ascendara.json` written by Ascendara, plus a size manifest
 * in `filemap.ascendara.json`. An update in the wild (scene "update only"
 * packs, P2P patches) is almost always an extract-and-overwrite folder of
 * changed files, sometimes with an installer (`setup.exe` / `PATCH.exe`) or an
 * xdelta binary-delta pack. This module:
 *
 *   - reads what is installed (version + file manifest),
 *   - decides whether a target release is an update, a reinstall, or nothing,
 *   - applies an "extract-overwrite" patch folder over the install dir,
 *     backing up every file it touches first, then bumping the version and
 *     recording the update in `updates.ascendara.json`,
 *   - verifies the touched files by size and can roll the update back.
 *
 * Installer-style packs are NOT run (a Windows setup.exe needs a Wine prefix;
 * that is a manual/out-of-scope path and the memo says so). When no patch is
 * available the plan is "reinstall" (full redownload).
 */

const fs = require("node:fs");
const path = require("node:path");

const METADATA_SUFFIX = ".ascendara.json";
const FILEMAP_NAME = "filemap.ascendara.json";
const HISTORY_NAME = "updates.ascendara.json";
const BACKUP_DIR = ".msp-update-backups";
const DELETED_LIST = "_deleted.txt";

/** Update pack kinds seen in the wild, and what this prototype does with them. */
const PATCH_KINDS = {
  "extract-overwrite": { supported: true, note: "Extract the folder over the install dir (scene/P2P style)." },
  installer: { supported: false, note: "setup.exe / PATCH.exe pack — needs a Windows installer under a Wine prefix; not auto-applied." },
  xdelta: { supported: false, note: "Binary delta (xdelta3) pack — needs the exact base build + the xdelta binary; not auto-applied." },
  "full-only": { supported: false, note: "Source only ships full builds — reinstall the new release." },
};

function isMetadataFile(name) {
  return name.endsWith(METADATA_SUFFIX) && name !== FILEMAP_NAME && name !== HISTORY_NAME && !name.startsWith("onboarding");
}

function metadataFile(gameDir) {
  const names = fs.readdirSync(gameDir).filter(isMetadataFile);
  return names.length ? path.join(gameDir, names[0]) : null;
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function readFilemap(gameDir) {
  return readJson(path.join(gameDir, FILEMAP_NAME), null);
}

function readInstalledState(gameDir) {
  const metaPath = metadataFile(gameDir);
  const meta = metaPath ? readJson(metaPath, {}) : {};
  const filemap = readFilemap(gameDir) || {};
  return {
    gameDir,
    game: meta.game || path.basename(gameDir),
    version: meta.version ? String(meta.version) : null,
    size: meta.size || null,
    executable: meta.executable || null,
    metadataPath: metaPath,
    fileCount: Object.keys(filemap).length,
  };
}

function updateHistory(gameDir) {
  const history = readJson(path.join(gameDir, HISTORY_NAME), { updates: [] });
  return Array.isArray(history.updates) ? history.updates : [];
}

/** Numeric-aware version compare ("1.5.6" > "1.5.5", "v1589" == "1589", build ids compare numerically). */
function compareVersions(a, b) {
  const split = v =>
    String(v == null ? "" : v)
      .trim()
      .replace(/^v/i, "")
      .split(/[^0-9a-z]+/i)
      .filter(Boolean);
  const trim = parts => {
    while (parts.length > 1 && parts[parts.length - 1] === "0") parts.pop();
    return parts;
  };
  const left = trim(split(a));
  const right = trim(split(b));
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const x = left[i];
    const y = right[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (x !== y) {
      return x.toLowerCase() < y.toLowerCase() ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Decide what to do with a target release.
 * target = { version, kind?: "extract-overwrite"|"installer"|"xdelta"|"full-only", sizeBytes? }
 */
function planUpdate(state, target) {
  if (!target || !target.version) throw new Error("target.version is required");
  if (!state.version) return { action: "reinstall", reason: "Installed version is unknown — reinstall the release.", kind: target.kind || "full-only" };
  const cmp = compareVersions(target.version, state.version);
  if (cmp <= 0) return { action: "up-to-date", reason: `Installed ${state.version} is already at or above ${target.version}.`, kind: target.kind || null };
  const kind = target.kind || "extract-overwrite";
  const rule = PATCH_KINDS[kind];
  if (!rule || !rule.supported) {
    return { action: "reinstall", reason: rule ? rule.note : `Unknown patch kind "${kind}".`, kind, from: state.version, to: target.version };
  }
  return { action: "update", kind, from: state.version, to: target.version, reason: rule.note };
}

function walkFiles(root, base = root, out = []) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name === BACKUP_DIR) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) walkFiles(full, base, out);
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

/** Reject absolute paths, drive letters, backslash tricks, dot segments and NUL. */
function isSafeRelative(rel) {
  if (typeof rel !== "string" || !rel || rel.includes("\0")) return false;
  const normalized = rel.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return false;
  return normalized.split("/").every(part => part && part !== "." && part !== "..");
}

/** Resolve a manifest/spec path inside `root`, or null when it would escape. */
function safeJoin(root, rel) {
  if (!isSafeRelative(rel)) return null;
  const full = path.resolve(root, rel);
  const relative = path.relative(root, full);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return full;
}

function readPatchManifest(patchRoot) {
  const files = walkFiles(patchRoot);
  const deletedFile = files.find(file => file === DELETED_LIST);
  const deleted = deletedFile
    ? fs
        .readFileSync(path.join(patchRoot, DELETED_LIST), "utf8")
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
    : [];
  for (const rel of deleted) {
    if (!isSafeRelative(rel)) throw new Error(`Unsafe path in ${DELETED_LIST}: ${rel}`);
  }
  return { files: files.filter(file => file !== DELETED_LIST), deleted, bytes: files.reduce((sum, file) => sum + fs.statSync(path.join(patchRoot, file)).size, 0) };
}

function verifyFiles(gameDir, expectedSizes) {
  const missing = [];
  const sizeMismatch = [];
  for (const [rel, size] of Object.entries(expectedSizes)) {
    const full = path.join(gameDir, rel);
    if (!fs.existsSync(full)) missing.push(rel);
    else if (fs.statSync(full).size !== size) sizeMismatch.push({ rel, expected: size, actual: fs.statSync(full).size });
  }
  return { ok: missing.length === 0 && sizeMismatch.length === 0, missing, sizeMismatch };
}

function backupRoot(gameDir) {
  return path.join(gameDir, BACKUP_DIR);
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/**
 * Apply an extract-overwrite patch folder over a real install dir.
 * Every file that is overwritten or deleted is first copied into
 * `<gameDir>/.msp-update-backups/<id>/`, so rollback is a plain copy back.
 */
function applyPatchDir(gameDir, patchDir, options = {}) {
  const targetVersion = options.targetVersion;
  const dryRun = Boolean(options.dryRun);
  if (!targetVersion) throw new Error("targetVersion is required");
  const state = readInstalledState(gameDir);
  if (!state.metadataPath) throw new Error(`No ${METADATA_SUFFIX} metadata in ${gameDir} — not an Ascendara-managed install`);
  if (!fs.existsSync(patchDir)) throw new Error(`Patch folder not found: ${patchDir}`);

  const patch = readPatchManifest(patchDir);
  const oldMap = readFilemap(gameDir) || {};
  const backupId = `${Date.now()}-${String(targetVersion).replace(/[^0-9a-z._-]/gi, "_")}`;
  const backupDir = path.join(backupRoot(gameDir), backupId);

  const changed = [];
  const added = [];
  const deleted = [];
  const plan = [];

  for (const rel of patch.files) {
    const dest = safeJoin(gameDir, rel);
    const src = safeJoin(patchDir, rel);
    if (!dest || !src) throw new Error(`Unsafe path in update pack: ${rel}`);
    const size = fs.statSync(src).size;
    if (fs.existsSync(dest)) changed.push(rel);
    else added.push(rel);
    plan.push({ rel, size, before: fs.existsSync(dest) ? fs.statSync(dest).size : null });
  }
  for (const rel of patch.deleted) {
    const dest = safeJoin(gameDir, rel);
    if (!dest) throw new Error(`Unsafe path in ${DELETED_LIST}: ${rel}`);
    if (fs.existsSync(dest)) deleted.push(rel);
  }

  const summary = {
    ok: true,
    dryRun,
    id: backupId,
    from: state.version,
    to: targetVersion,
    game: state.game,
    changed,
    added,
    deleted,
    patchedBytes: patch.bytes,
    installedBytes: Object.values(oldMap).reduce((sum, entry) => sum + (Number(entry && entry.size) || 0), 0),
    backupDir: path.join(BACKUP_DIR, backupId),
  };
  if (dryRun) return { ...summary, plan };

  // 1. back up everything we are about to modify or remove
  for (const rel of [...changed, ...deleted]) {
    const src = safeJoin(gameDir, rel);
    const dest = safeJoin(backupDir, rel);
    if (!src || !dest) throw new Error(`Unsafe path in update pack: ${rel}`);
    copyFile(src, dest);
  }
  writeJson(path.join(backupDir, "manifest.json"), {
    id: backupId,
    at: new Date().toISOString(),
    game: state.game,
    from: state.version,
    to: targetVersion,
    changed,
    added,
    deleted,
  });

  // 2. copy the patch over, then handle deletions; on any error, restore the backup
  try {
    for (const rel of patch.files) copyFile(safeJoin(patchDir, rel), safeJoin(gameDir, rel));
    for (const rel of deleted) fs.rmSync(safeJoin(gameDir, rel), { force: true });

    // 3. update the manifest and the version stamp
    const newMap = { ...oldMap };
    for (const rel of patch.files) newMap[rel] = { ...(newMap[rel] || {}), size: fs.statSync(path.join(gameDir, rel)).size };
    for (const rel of deleted) delete newMap[rel];
    writeJson(path.join(gameDir, FILEMAP_NAME), newMap);

    const meta = readJson(state.metadataPath, {});
    meta.version = String(targetVersion);
    writeJson(state.metadataPath, meta);

    const history = readJson(path.join(gameDir, HISTORY_NAME), { updates: [] });
    const record = {
      id: backupId,
      at: new Date().toISOString(),
      from: state.version,
      to: String(targetVersion),
      kind: "extract-overwrite",
      changed: changed.length,
      added: added.length,
      deleted: deleted.length,
      patchedBytes: patch.bytes,
      backupDir: path.join(BACKUP_DIR, backupId),
    };
    history.updates = [...(Array.isArray(history.updates) ? history.updates : []), record];
    writeJson(path.join(gameDir, HISTORY_NAME), history);

    const touched = {};
    for (const rel of patch.files) touched[rel] = fs.statSync(path.join(gameDir, rel)).size;
    const verify = verifyFiles(gameDir, touched);
    if (!verify.ok) throw new Error(`Verification failed after apply: ${JSON.stringify(verify).slice(0, 300)}`);
    return { ...summary, ok: true, verified: verify.ok, historyId: backupId };
  } catch (error) {
    // best-effort revert so a half-applied patch never stays live
    try {
      for (const rel of [...changed, ...deleted]) {
        const src = safeJoin(backupDir, rel);
        const dest = safeJoin(gameDir, rel);
        if (src && dest) copyFile(src, dest);
      }
      for (const rel of added) {
        const target = safeJoin(gameDir, rel);
        if (target) fs.rmSync(target, { force: true });
      }
    } catch {
      // surface the original error; the backup folder is still on disk
    }
    throw error;
  }
}

/** Undo the most recent (or named) update from its backup. */
function rollbackUpdate(gameDir, id) {
  const history = readJson(path.join(gameDir, HISTORY_NAME), { updates: [] });
  const updates = Array.isArray(history.updates) ? history.updates : [];
  const record = id ? updates.find(entry => entry.id === id) : updates[updates.length - 1];
  if (!record) throw new Error("No update to roll back");
  const dir = path.join(gameDir, record.backupDir);
  const manifest = readJson(path.join(dir, "manifest.json"), null);
  if (!manifest) throw new Error(`Backup manifest missing for ${record.id}`);

  for (const rel of [...(manifest.changed || []), ...(manifest.deleted || [])]) {
    const src = safeJoin(dir, rel);
    const dest = safeJoin(gameDir, rel);
    if (!src || !dest) throw new Error(`Unsafe path in backup manifest: ${rel}`);
    copyFile(src, dest);
  }
  for (const rel of manifest.added || []) {
    const target = safeJoin(gameDir, rel);
    if (!target) throw new Error(`Unsafe path in backup manifest: ${rel}`);
    fs.rmSync(target, { force: true });
  }

  // restore the version stamp and the manifest entries the update changed
  const state = readInstalledState(gameDir);
  const meta = readJson(state.metadataPath, {});
  meta.version = manifest.from;
  writeJson(state.metadataPath, meta);

  const filemap = readFilemap(gameDir) || {};
  for (const rel of manifest.changed || []) filemap[rel] = { ...(filemap[rel] || {}), size: fs.statSync(path.join(gameDir, rel)).size };
  for (const rel of manifest.deleted || []) filemap[rel] = { ...(filemap[rel] || {}), size: fs.statSync(path.join(gameDir, rel)).size };
  for (const rel of manifest.added || []) delete filemap[rel];
  writeJson(path.join(gameDir, FILEMAP_NAME), filemap);

  record.rolledBackAt = new Date().toISOString();
  writeJson(path.join(gameDir, HISTORY_NAME), history);
  return { ok: true, id: record.id, restoredVersion: manifest.from };
}

module.exports = {
  PATCH_KINDS,
  isSafeRelative,
  safeJoin,
  METADATA_SUFFIX,
  FILEMAP_NAME,
  HISTORY_NAME,
  BACKUP_DIR,
  readInstalledState,
  readFilemap,
  updateHistory,
  compareVersions,
  planUpdate,
  readPatchManifest,
  verifyFiles,
  applyPatchDir,
  rollbackUpdate,
};
