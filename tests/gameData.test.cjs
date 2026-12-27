const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { copyGamePrefix, readManifest } = require("../electron/modules/core/prefixCopy");
const { activeOwnPrefixRoot } = require("../electron/modules/core/prefixPaths");
const {
  gameDataInfo,
  newGameDataSet,
  selectGameDataSet,
  rememberActiveCopy,
  deleteGameDataSet,
  copyOrReusePrefix,
  orphanDataDirs,
} = require("../electron/modules/core/gameData");
const { openDatabase } = require("../electron/modules/core/msp-db");
const library = require("../electron/modules/core/library");

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function makeSource(root, name) {
  const source = path.join(root, name);
  write(path.join(source, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "save-1");
  write(path.join(source, "pfx", "user.reg"), "reg-1");
  return source;
}

function fakeTrash(root) {
  const trashDir = path.join(root, "trash");
  fs.mkdirSync(trashDir, { recursive: true });
  const calls = [];
  return {
    calls,
    trashItem: async target => {
      calls.push(target);
      fs.renameSync(target, path.join(trashDir, path.basename(target) + "-" + calls.length));
    },
  };
}

test("gameDataInfo reports the default data set, its location and save size", async t => {
  const root = tmp(t, "msp-gamedata-info-");
  const source = makeSource(root, "ascendara");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "g1" });
  const info = gameDataInfo({
    prefixesDir,
    gameId: "g1",
    launchConfig: { prefix: "", prefixSource: source, prefixCopiedAt: "2026-12-24T00:00:00.000Z" },
  });
  assert.equal(info.ownRoot, path.join(prefixesDir, "g1"));
  assert.equal(info.ownExists, true);
  assert.equal(info.own.files, 1);
  assert.ok(info.own.bytes > 0);
  assert.equal(info.activeSetId, "default");
  assert.equal(info.sets.length, 1);
  assert.equal(info.sets[0].name, "Game data 1");
  assert.equal(info.sets[0].active, true);
  assert.equal(info.sets[0].exists, true);
  assert.equal(info.sets[0].source, source);
  assert.equal(info.shared, false);
});

test("newGameDataSet adds a second data set without touching the existing prefix", async t => {
  const root = tmp(t, "msp-gamedata-new-");
  const source = makeSource(root, "ascendara");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "g2" });
  const lc = { prefix: "", prefixSource: source, prefixCopiedAt: "2026-12-24T00:00:00.000Z", runner: "proton" };
  const next = newGameDataSet({ prefixesDir, gameId: "g2", launchConfig: lc });
  assert.equal(next.prefix, "");
  assert.equal(next.prefixSource, "");
  assert.equal(next.prefixCopiedAt, "");
  assert.equal(next.prefixSets.sets.length, 2);
  assert.notEqual(next.prefixSets.active, "default");
  const created = next.prefixSets.sets.find(set => set.id === next.prefixSets.active);
  assert.equal(created.name, "Game data 2");
  assert.match(created.dir, /g2--d/);
  assert.equal(fs.existsSync(created.dir), false, "new set folder is created on first launch");
  // existing data untouched
  assert.equal(
    fs.existsSync(path.join(prefixesDir, "g2", "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav")),
    true
  );
  const info = gameDataInfo({ prefixesDir, gameId: "g2", launchConfig: next });
  assert.equal(info.activeSetId, created.id);
  assert.equal(info.ownExists, false);
  assert.equal(info.sets.length, 2);
  assert.equal(info.sets[0].active, false);
  assert.equal(info.sets[0].exists, true);
  assert.equal(info.sets[1].active, true);
});

test("selectGameDataSet switches between sets and restores each set's copy metadata", async t => {
  const root = tmp(t, "msp-gamedata-select-");
  const source = makeSource(root, "steam");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "g3" });
  const copiedAt = "2026-12-24T00:00:00.000Z";
  const lc = { prefix: "", prefixSource: source, prefixCopiedAt: copiedAt };
  const withSecond = newGameDataSet({ prefixesDir, gameId: "g3", launchConfig: lc });
  const secondId = withSecond.prefixSets.active;
  // switching back to the default restores its copied-from metadata
  const back = selectGameDataSet({ prefixesDir, gameId: "g3", launchConfig: withSecond, setId: "default" });
  assert.equal(back.prefixSets.active, "default");
  assert.equal(back.prefixSource, source);
  assert.equal(back.prefixCopiedAt, copiedAt);
  // copying into the default set updates that set's metadata; the second stays empty
  const copiedNow = rememberActiveCopy({
    prefixesDir,
    gameId: "g3",
    launchConfig: back,
    source: "other-source",
    copiedAt: "2026-12-25T00:00:00.000Z",
  });
  assert.equal(copiedNow.prefixSource, "other-source");
  assert.equal(copiedNow.prefixSets.sets[0].source, "other-source");
  assert.equal(copiedNow.prefixSets.sets[1].source, "");
  // and selecting the empty set clears the legacy fields
  const toSecond = selectGameDataSet({ prefixesDir, gameId: "g3", launchConfig: copiedNow, setId: secondId });
  assert.equal(toSecond.prefixSource, "");
  assert.equal(toSecond.prefixCopiedAt, "");
});

test("activeOwnPrefixRoot resolves the active set's folder for launch/watcher code", async t => {
  const root = tmp(t, "msp-gamedata-root-");
  const prefixesDir = path.join(root, "prefixes");
  const lc = newGameDataSet({
    prefixesDir,
    gameId: "g4",
    launchConfig: { prefix: "" },
  });
  const rootPath = activeOwnPrefixRoot({ prefixesDir, gameId: "g4", launchConfig: lc });
  assert.match(rootPath, /g4--d/);
  assert.equal(rootPath, lc.prefixSets.sets.find(set => set.id === lc.prefixSets.active).dir);
  assert.equal(activeOwnPrefixRoot({ prefixesDir, gameId: "g4", launchConfig: {} }), path.join(prefixesDir, "g4"));
});

test("deleteGameDataSet removes only the chosen set to Trash and keeps the other sets and their data", async t => {
  const root = tmp(t, "msp-gamedata-delete-");
  const source = makeSource(root, "ascendara");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "g5" });
  const copiedAt = "2026-12-24T00:00:00.000Z";
  const lc = { prefix: "", prefixSource: source, prefixCopiedAt: copiedAt, runner: "proton" };
  const withSecond = newGameDataSet({ prefixesDir, gameId: "g5", launchConfig: lc });
  const secondId = withSecond.prefixSets.active;
  const secondDir = withSecond.prefixSets.sets.find(set => set.id === secondId).dir;
  write(path.join(secondDir, "pfx", "drive_c", "users", "steamuser", "Documents", "new.sav"), "new");
  const trash = fakeTrash(root);
  const out = await deleteGameDataSet({
    prefixesDir,
    gameId: "g5",
    launchConfig: withSecond,
    setId: secondId,
    trashItem: trash.trashItem,
  });
  assert.equal(out.trashed, true);
  assert.deepEqual(trash.calls, [secondDir]);
  assert.equal(fs.existsSync(secondDir), false);
  assert.equal(out.launchConfig.prefixSets.sets.length, 1);
  assert.equal(out.launchConfig.prefixSets.active, "default");
  assert.equal(out.launchConfig.prefixSource, source);
  assert.equal(out.launchConfig.prefixCopiedAt, copiedAt);
  assert.equal(
    fs.existsSync(path.join(prefixesDir, "g5", "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav")),
    true,
    "default data set stays untouched"
  );
  // deleting the default set trashes its folder but keeps the slot as a fresh empty "Game data 1"
  const trash2 = fakeTrash(path.join(root, "second"));
  const out2 = await deleteGameDataSet({
    prefixesDir,
    gameId: "g5",
    launchConfig: out.launchConfig,
    setId: "default",
    trashItem: trash2.trashItem,
  });
  assert.equal(out2.trashed, true);
  assert.equal(fs.existsSync(path.join(prefixesDir, "g5")), false);
  assert.equal(out2.launchConfig.prefixSets.sets.length, 1);
  assert.equal(out2.launchConfig.prefixSets.sets[0].id, "default");
  assert.equal(out2.launchConfig.prefixSets.sets[0].source, "");
  assert.equal(out2.launchConfig.prefixSource, "");
});

test("deleteGameDataSet on a shared external prefix only unlinks it", async t => {
  const root = tmp(t, "msp-gamedata-shared-");
  const external = makeSource(root, "lutris-prefix");
  const prefixesDir = path.join(root, "prefixes");
  const trash = fakeTrash(root);
  const out = await deleteGameDataSet({
    prefixesDir,
    gameId: "g6",
    launchConfig: { prefix: external, prefixSource: "", prefixCopiedAt: "" },
    trashItem: trash.trashItem,
  });
  assert.equal(out.trashed, false);
  assert.equal(out.unlinked, true);
  assert.deepEqual(trash.calls, []);
  assert.equal(out.launchConfig.prefix, "");
  assert.equal(
    fs.existsSync(path.join(external, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav")),
    true
  );
});

test("gameDataInfo describes a linked shared prefix and its own sets stay listed", async t => {
  const root = tmp(t, "msp-gamedata-linked-");
  const external = makeSource(root, "heroic");
  const info = gameDataInfo({
    prefixesDir: path.join(root, "prefixes"),
    gameId: "g7",
    launchConfig: { prefix: path.join(external, "pfx") },
  });
  assert.equal(info.shared, true);
  assert.equal(info.ownExists, false);
  assert.equal(info.own, null);
  assert.equal(info.linkedPath, path.join(external, "pfx"));
  assert.equal(info.linked.files, 1);
  assert.equal(info.sets.length, 1);
  assert.equal(info.sets[0].active, false);
});

test("launch_configs.prefix_sets round-trips through the DB and survives plain launchConfig saves", async t => {
  const root = tmp(t, "msp-gamedata-db-");
  const db = openDatabase(path.join(root, "test.db"));
  t.after(() => db.close());
  const game = library.createGame(db, { name: "Sets Probe" });
  const lc = newGameDataSet({
    prefixesDir: path.join(root, "prefixes"),
    gameId: game.id,
    launchConfig: { prefix: "", runner: "proton" },
  });
  library.updateGame(db, game.id, { launchConfig: { ...lc, prefixSets: lc.prefixSets } });
  const loaded = library.getGame(db, game.id);
  assert.equal(loaded.launchConfig.prefixSets.sets.length, 2);
  assert.equal(loaded.launchConfig.prefixSets.active, lc.prefixSets.active);
  // a Save payload without prefixSets must not wipe the stored sets
  library.updateGame(db, game.id, {
    launchConfig: { runner: "proton", prefix: "", prefixSource: "", prefixCopiedAt: "" },
  });
  const after = library.getGame(db, game.id);
  assert.equal(after.launchConfig.prefixSets.sets.length, 2);
  assert.equal(after.launchConfig.prefixSets.active, lc.prefixSets.active);
});

test("copyOrReusePrefix reuses an unreferenced copy from the same source instead of cloning again", async t => {
  const root = tmp(t, "msp-gamedata-reuse-");
  const source = makeSource(root, "ascendara");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "old-game" });
  assert.equal(readManifest(path.join(prefixesDir, "old-game")).source, source);
  const db = { prepare: () => ({ all: () => [] }) };
  await copyOrReusePrefix({ db, prefixesDir, gameId: "new-game", source });
  assert.equal(fs.existsSync(path.join(prefixesDir, "old-game")), false, "the old slot is moved, not duplicated");
  assert.equal(
    fs.readFileSync(path.join(prefixesDir, "new-game", "pfx", "drive_c", "users", "steamuser", "Saved Games", "Game", "slot.sav"), "utf8"),
    "save-1"
  );
  assert.equal(readManifest(path.join(prefixesDir, "new-game")).source, source);
  // a referenced dir is never stolen
  const referencedDb = {
    prepare: () => ({ all: () => [{ game_id: "new-game", prefix: "", prefix_sets: "{}" }] }),
  };
  fs.rmSync(path.join(prefixesDir, "new-game", ".msp-game-data.json"), { force: true });
  await copyOrReusePrefix({ db: referencedDb, prefixesDir, gameId: "third-game", source });
  assert.equal(fs.existsSync(path.join(prefixesDir, "new-game")), true, "referenced prefix stays put");
  assert.equal(fs.existsSync(path.join(prefixesDir, "third-game", "pfx", "drive_c")), true);
});

test("orphanDataDirs lists only managed folders no current game references", async t => {
  const root = tmp(t, "msp-gamedata-orphan-");
  const source = makeSource(root, "ascendara");
  const prefixesDir = path.join(root, "prefixes");
  await copyGamePrefix({ source, prefixesDir, gameId: "live" });
  await copyGamePrefix({ source, prefixesDir, gameId: "old" });
  const liveDb = { prepare: () => ({ all: () => [{ game_id: "live", prefix: "", prefix_sets: "{}" }] }) };
  const orphans = orphanDataDirs({ db: liveDb, prefixesDir }).map(dir => path.basename(dir));
  assert.deepEqual(orphans, ["old"]);
  const emptyDb = { prepare: () => ({ all: () => [] }) };
  assert.deepEqual(orphanDataDirs({ db: emptyDb, prefixesDir }).map(dir => path.basename(dir)).sort(), ["live", "old"]);
  assert.deepEqual(orphanDataDirs({ db: emptyDb, prefixesDir: "" }), []);
  await assert.rejects(() => copyOrReusePrefix({ db: emptyDb, prefixesDir, gameId: "x", source: "" }), /required/);
});
