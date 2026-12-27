const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { copyGamePrefix } = require("../electron/modules/core/prefixCopy");
const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/library-import.js");

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function makePrefix(pfxDir) {
  write(path.join(pfxDir, "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "save-1");
  write(path.join(pfxDir, "drive_c", "users", "Public", "Documents", "RUNE", "1", "achievements.ini"), "Count=4");
  write(path.join(pfxDir, "drive_c", "windows", "system32", "kernel32.dll"), "dll");
  write(path.join(pfxDir, "user.reg"), "reg-1");
  write(path.join(pfxDir, "userdef.reg"), "userdef-1");
  fs.mkdirSync(path.join(pfxDir, "dosdevices"), { recursive: true });
  fs.symlinkSync("../drive_c", path.join(pfxDir, "dosdevices", "c:"));
}

test("copyGamePrefix clones a compatdata prefix (with relative symlinks) into the game's own prefix", async t => {
  const root = tmp(t, "msp-prefixcopy-");
  const source = path.join(root, "ascendara", "compatdata", "Some_Game");
  makePrefix(path.join(source, "pfx"));
  const prefixesDir = path.join(root, "msp", "prefixes");

  const out = await copyGamePrefix({ source, prefixesDir, gameId: "game-1" });
  assert.equal(out.mode, "clone");
  const dst = path.join(prefixesDir, "game-1", "pfx");
  assert.equal(fs.readFileSync(path.join(dst, "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "utf8"), "save-1");
  assert.equal(fs.readFileSync(path.join(dst, "user.reg"), "utf8"), "reg-1");
  // dosdevices link stays relative so it still resolves inside the clone
  assert.equal(fs.readlinkSync(path.join(dst, "dosdevices", "c:")), "../drive_c");
  assert.equal(fs.realpathSync(path.join(dst, "dosdevices", "c:")), fs.realpathSync(path.join(dst, "drive_c")));
  // the source is untouched
  assert.equal(fs.readFileSync(path.join(source, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "utf8"), "save-1");
});

test("copyGamePrefix clones a direct WINEPREFIX (drive_c at the root)", async t => {
  const root = tmp(t, "msp-prefixcopy-direct-");
  const source = path.join(root, "lutris-prefix");
  write(path.join(source, "drive_c", "users", "steamuser", "Documents", "save.dat"), "s");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "g2" });
  assert.equal(
    fs.readFileSync(path.join(prefixesDir, "g2", "pfx", "drive_c", "users", "steamuser", "Documents", "save.dat"), "utf8"),
    "s"
  );
});

test("a second copy refreshes user data + registry and leaves the rest of the existing prefix alone", async t => {
  const root = tmp(t, "msp-prefixcopy-refresh-");
  const source = path.join(root, "ascendara", "compatdata", "Some_Game");
  const pfx = path.join(source, "pfx");
  makePrefix(pfx);
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "g3" });
  const dst = path.join(prefixesDir, "g3", "pfx");

  // Proton wrote its own files + the player progressed in MySweetLauncher, then Ascendara has newer saves
  write(path.join(dst, "drive_c", "windows", "system32", "msp-only.dll"), "keep");
  write(path.join(dst, "drive_c", "users", "steamuser", "Saved Games", "Game", "msp.sav"), "msp");
  write(path.join(pfx, "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "save-2");
  write(path.join(pfx, "user.reg"), "reg-2");

  const out = await copyGamePrefix({ source, prefixesDir, gameId: "g3" });
  assert.equal(out.mode, "refresh");
  assert.equal(fs.readFileSync(path.join(dst, "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "utf8"), "save-2");
  assert.equal(fs.readFileSync(path.join(dst, "user.reg"), "utf8"), "reg-2");
  assert.equal(fs.readFileSync(path.join(dst, "drive_c", "windows", "system32", "msp-only.dll"), "utf8"), "keep");
});

test("copyGamePrefix rejects a folder that is not a prefix and a source without user data", async t => {
  const root = tmp(t, "msp-prefixcopy-bad-");
  const prefixesDir = path.join(root, "prefixes");
  await assert.rejects(copyGamePrefix({ source: path.join(root, "nope"), prefixesDir, gameId: "x" }), /no longer available/);
  const plain = path.join(root, "plain");
  fs.mkdirSync(plain, { recursive: true });
  await assert.rejects(copyGamePrefix({ source: plain, prefixesDir, gameId: "x" }), /no longer available/);
});


test("launch configs persist prefixSource + prefixCopiedAt (and default them to empty)", async t => {
  const root = tmp(t, "msp-prefixcopy-db-");
  const db = openDatabase(path.join(root, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  const plain = library.createGame(db, {
    name: "Plain",
    launchConfig: { runner: "proton", executable: "/g.exe", args: "", workingDir: "", env: {}, prefix: "/src" },
  });
  assert.equal(plain.launchConfig.prefixSource, "");
  assert.equal(plain.launchConfig.prefixCopiedAt, "");

  const copied = library.updateGame(db, plain.id, {
    launchConfig: {
      ...plain.launchConfig,
      prefix: "",
      prefixSource: "/old/ascendara/compatdata/Game",
      prefixCopiedAt: "2026-12-23T20:00:00.000Z",
    },
  });
  assert.equal(copied.launchConfig.prefix, "");
  assert.equal(copied.launchConfig.prefixSource, "/old/ascendara/compatdata/Game");
  assert.equal(copied.launchConfig.prefixCopiedAt, "2026-12-23T20:00:00.000Z");
});

test("importFolderSelections copies the chosen prefix into the game's own prefix", async t => {
  const root = tmp(t, "msp-prefixcopy-import-");
  const db = openDatabase(path.join(root, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  const source = path.join(root, "ascendara", "compatdata", "Scanned_Game");
  makePrefix(path.join(source, "pfx"));
  const gameDir = path.join(root, "Scanned Game");
  write(path.join(gameDir, "Scanned Game.exe"), "MZ");
  const prefixesDir = path.join(root, "msp", "prefixes");

  const summary = await importer.importFolderSelections({
    db,
    library,
    prefixesDir,
    selections: [
      { installPath: gameDir, name: "Scanned Game", executable: path.join(gameDir, "Scanned Game.exe"), prefix: source, copyPrefix: true },
    ],
  });
  assert.equal(summary.imported, 1);
  const saved = library.getGame(db, summary.importedIds[0]);
  assert.equal(saved.launchConfig.runner, "proton");
  assert.equal(saved.launchConfig.prefix, "", "own prefix — not the Ascendara path");
  assert.equal(saved.launchConfig.prefixSource, source);
  assert.ok(saved.launchConfig.prefixCopiedAt, "copy timestamp recorded");
  assert.equal(saved.launchConfig.prefixSets.sets.length, 1, "copied folder import records its data set");
  assert.equal(saved.launchConfig.prefixSets.sets[0].source, source);
  assert.equal(saved.launchConfig.prefixSets.active, "default");
  assert.ok(
    fs.existsSync(path.join(prefixesDir, saved.id, ".msp-game-data.json")),
    "a manifest lets a later re-import reuse this copy"
  );
  assert.equal(
    fs.readFileSync(
      path.join(prefixesDir, saved.id, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"),
      "utf8"
    ),
    "save-1",
    "saves were cloned into the game's own prefix"
  );

  // share mode (no copyPrefix) keeps the source as the stored prefix
  const otherDir = path.join(root, "Shared Game");
  write(path.join(otherDir, "Shared Game.exe"), "MZ");
  const sharedSummary = await importer.importFolderSelections({
    db,
    library,
    prefixesDir,
    selections: [
      { installPath: otherDir, name: "Shared Game", executable: path.join(otherDir, "Shared Game.exe"), prefix: source },
    ],
  });
  const shared = library.getGame(db, sharedSummary.importedIds[0]);
  assert.equal(shared.launchConfig.prefix, source);
  assert.equal(shared.launchConfig.prefixSource, "");
});


test("importFolderSelections expands a ~ prefix, validates it, and applies it to an existing game", async t => {
  const root = tmp(t, "msp-prefixcopy-expand-");
  const db = openDatabase(path.join(root, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  const prefixesDir = path.join(root, "msp", "prefixes");
  const source = path.join(root, "ascendara", "compatdata", "Tilde_Game");
  makePrefix(path.join(source, "pfx"));
  const gameDir = path.join(root, "Tilde Game");
  write(path.join(gameDir, "Tilde Game.exe"), "MZ");

  // "~/…" is expanded against the supplied home, validated as a real prefix, then copied
  const summary = await importer.importFolderSelections({
    db,
    library,
    prefixesDir,
    homedir: root,
    selections: [
      {
        installPath: gameDir,
        name: "Tilde Game",
        executable: path.join(gameDir, "Tilde Game.exe"),
        prefix: "~/ascendara/compatdata/Tilde_Game",
        copyPrefix: true,
      },
    ],
  });
  assert.equal(summary.imported, 1);
  const saved = library.getGame(db, summary.importedIds[0]);
  assert.equal(saved.launchConfig.prefix, "");
  assert.equal(saved.launchConfig.prefixSource, source);
  assert.ok(saved.launchConfig.prefixCopiedAt);
  assert.equal(
    fs.readFileSync(
      path.join(prefixesDir, saved.id, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"),
      "utf8"
    ),
    "save-1"
  );

  // an existing game with a Proton launch config but no prefix gets the copied data too
  const existingDir = path.join(root, "Existing Game");
  const existingExe = path.join(existingDir, "Existing Game.exe");
  write(existingExe, "MZ");
  const existing = library.createGame(db, {
    name: "Existing Game",
    launchConfig: {
      runner: "proton",
      executable: existingExe,
      args: "",
      workingDir: existingDir,
      env: {},
      prefix: "",
    },
  });
  const merged = await importer.importFolderSelections({
    db,
    library,
    prefixesDir,
    homedir: root,
    selections: [
      {
        installPath: existingDir,
        name: "Existing Game",
        executable: existingExe,
        prefix: source,
        copyPrefix: true,
      },
    ],
  });
  assert.equal(merged.imported, 0, "linked to the existing game instead of adding a duplicate");
  const afterCopy = library.getGame(db, existing.id);
  assert.equal(afterCopy.launchConfig.prefix, "");
  assert.equal(afterCopy.launchConfig.prefixSource, source);
  assert.ok(afterCopy.launchConfig.prefixCopiedAt);
  assert.equal(afterCopy.launchConfig.executable, existingExe, "existing launch target kept");
  assert.equal(
    fs.readFileSync(
      path.join(prefixesDir, existing.id, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"),
      "utf8"
    ),
    "save-1"
  );

  // shared mode (no copyPrefix) on another existing game stores the validated source path as its prefix
  const sharedDir = path.join(root, "Shared Existing");
  const sharedExe = path.join(sharedDir, "Shared Existing.exe");
  write(sharedExe, "MZ");
  const shared = library.createGame(db, {
    name: "Shared Existing",
    launchConfig: { runner: "proton", executable: sharedExe, args: "", workingDir: sharedDir, env: {}, prefix: "" },
  });
  await importer.importFolderSelections({
    db,
    library,
    prefixesDir,
    homedir: root,
    selections: [
      { installPath: sharedDir, name: "Shared Existing", executable: sharedExe, prefix: "~/ascendara/compatdata/Tilde_Game" },
    ],
  });
  const afterShare = library.getGame(db, shared.id);
  assert.equal(afterShare.launchConfig.prefix, source, "expanded absolute path stored");
  assert.equal(afterShare.launchConfig.prefixSource, "");
});

test("importFolderSelections rejects a prefix that is not a Wine prefix and reports it", async t => {
  const root = tmp(t, "msp-prefixcopy-invalid-");
  const db = openDatabase(path.join(root, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  const notPrefix = path.join(root, "just-a-folder");
  write(path.join(notPrefix, "readme.txt"), "hi");
  const gameDir = path.join(root, "Plain Game");
  write(path.join(gameDir, "Plain Game.exe"), "MZ");
  const summary = await importer.importFolderSelections({
    db,
    library,
    prefixesDir: path.join(root, "prefixes"),
    homedir: root,
    selections: [
      {
        installPath: gameDir,
        name: "Plain Game",
        executable: path.join(gameDir, "Plain Game.exe"),
        prefix: notPrefix,
        copyPrefix: true,
      },
    ],
  });
  assert.equal(summary.imported, 1);
  assert.ok(summary.warnings.some(line => /not a Wine prefix/.test(line)), "warns about the rejected folder");
  const saved = library.getGame(db, summary.importedIds[0]);
  assert.equal(saved.launchConfig.prefix, "");
  assert.equal(saved.launchConfig.prefixSource, "");
  assert.equal(saved.launchConfig.prefixCopiedAt, "");
  assert.equal(fs.existsSync(path.join(root, "prefixes", saved.id)), false, "nothing was copied");
});


test("copyGamePrefix refresh merges prefixes whose users/ contains the same symlinks (no EEXIST)", async t => {
  const root = tmp(t, "msp-prefixcopy-links-");
  const source = path.join(root, "asc", "compatdata", "Game");
  const srcPfx = path.join(source, "pfx");
  write(path.join(srcPfx, "drive_c", "users", "steamuser", "Saved Games", "Game", "new.sav"), "newer");
  fs.symlinkSync("steamuser", path.join(srcPfx, "drive_c", "users", "mysweetpea"));
  fs.mkdirSync(path.join(srcPfx, "drive_c", "users", "steamuser", "AppData", "Roaming"), { recursive: true });
  fs.symlinkSync("./AppData/Roaming", path.join(srcPfx, "drive_c", "users", "steamuser", "Application Data"));
  fs.writeFileSync(path.join(srcPfx, "user.reg"), "[reg]");

  const prefixesDir = path.join(root, "msp", "prefixes");
  const gameId = "game-refresh";
  const dstPfx = path.join(prefixesDir, gameId, "pfx");
  write(path.join(dstPfx, "drive_c", "users", "steamuser", "Saved Games", "Game", "old.sav"), "old");
  // the destination already carries Wine's own user alias symlinks (same layout as the source)
  fs.symlinkSync("steamuser", path.join(dstPfx, "drive_c", "users", "mysweetpea"));
  fs.symlinkSync("./AppData/Roaming", path.join(dstPfx, "drive_c", "users", "steamuser", "Application Data"));

  const out = await copyGamePrefix({ source, prefixesDir, gameId });
  assert.equal(out.mode, "refresh");
  assert.equal(
    fs.readFileSync(path.join(dstPfx, "drive_c", "users", "steamuser", "Saved Games", "Game", "new.sav"), "utf8"),
    "newer"
  );
  assert.equal(fs.readlinkSync(path.join(dstPfx, "drive_c", "users", "mysweetpea")), "steamuser");
  assert.equal(fs.readlinkSync(path.join(dstPfx, "drive_c", "users", "steamuser", "Application Data")), "./AppData/Roaming");
  assert.equal(fs.readFileSync(path.join(dstPfx, "user.reg"), "utf8"), "[reg]");
});
