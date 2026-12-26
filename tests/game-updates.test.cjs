const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const updates = require("../electron/modules/core/game-updates.js");

function fixtureGame() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-update-game-"));
  fs.mkdirSync(path.join(dir, "Bin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "Data"), { recursive: true });
  fs.writeFileSync(path.join(dir, "Bin", "game.exe"), Buffer.alloc(1200, 1));
  fs.writeFileSync(path.join(dir, "Data", "pack.bin"), Buffer.alloc(4000, 2));
  fs.writeFileSync(path.join(dir, "Data", "old.bin"), Buffer.alloc(500, 3));
  fs.writeFileSync(path.join(dir, "Read_Me.txt"), "readme");
  fs.writeFileSync(
    path.join(dir, "Demo Game.ascendara.json"),
    JSON.stringify({ game: "Demo Game", version: "1.0.42.0", size: "5.7 KB", executable: path.join(dir, "Bin", "game.exe") }, null, 2)
  );
  fs.writeFileSync(
    path.join(dir, "filemap.ascendara.json"),
    JSON.stringify({
      "Bin/game.exe": { size: 1200 },
      "Data/pack.bin": { size: 4000 },
      "Data/old.bin": { size: 500 },
      "Read_Me.txt": { size: 6 },
    })
  );
  return dir;
}

function fixturePatch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-update-patch-"));
  fs.mkdirSync(path.join(dir, "Bin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "Data"), { recursive: true });
  fs.writeFileSync(path.join(dir, "Bin", "game.exe"), Buffer.alloc(1300, 9)); // changed
  fs.writeFileSync(path.join(dir, "Data", "new.bin"), Buffer.alloc(800, 7)); // added
  fs.writeFileSync(path.join(dir, "_deleted.txt"), "Data/old.bin\n");
  return dir;
}

test("compareVersions handles numeric, v-prefix and build numbers", () => {
  assert.equal(updates.compareVersions("1.5.6", "1.5.5"), 1);
  assert.equal(updates.compareVersions("1.5.5", "1.5.6"), -1);
  assert.equal(updates.compareVersions("v1589", "1589"), 0);
  assert.equal(updates.compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(updates.compareVersions("20951841", "19489104"), 1);
  assert.equal(updates.compareVersions("1.0.0", "1.0"), 0);
});

test("planUpdate: update / up-to-date / reinstall matrix", () => {
  const state = { version: "1.0.42.0" };
  assert.equal(updates.planUpdate(state, { version: "1.5.89", kind: "extract-overwrite" }).action, "update");
  assert.equal(updates.planUpdate(state, { version: "1.0.42.0", kind: "extract-overwrite" }).action, "up-to-date");
  assert.equal(updates.planUpdate(state, { version: "1.5.89", kind: "installer" }).action, "reinstall");
  assert.equal(updates.planUpdate(state, { version: "1.5.89", kind: "xdelta" }).action, "reinstall");
  assert.equal(updates.planUpdate(state, { version: "1.5.89", kind: "full-only" }).action, "reinstall");
  assert.equal(updates.planUpdate({ version: null }, { version: "1.5.89" }).action, "reinstall");
});

test("applyPatchDir overwrites, adds, deletes, bumps version and history", () => {
  const gameDir = fixtureGame();
  const patchDir = fixturePatch();
  const dry = updates.applyPatchDir(gameDir, patchDir, { targetVersion: "1.5.89", dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.deepEqual(dry.changed, ["Bin/game.exe"]);
  assert.deepEqual(dry.added, ["Data/new.bin"]);
  assert.deepEqual(dry.deleted, ["Data/old.bin"]);
  assert.equal(fs.readFileSync(path.join(gameDir, "Bin", "game.exe")).length, 1200, "dry run must not touch files");

  const result = updates.applyPatchDir(gameDir, patchDir, { targetVersion: "1.5.89" });
  assert.equal(result.ok, true);
  assert.equal(result.from, "1.0.42.0");
  assert.equal(result.to, "1.5.89");
  assert.equal(fs.readFileSync(path.join(gameDir, "Bin", "game.exe")).length, 1300);
  assert.equal(fs.readFileSync(path.join(gameDir, "Data", "new.bin")).length, 800);
  assert.equal(fs.existsSync(path.join(gameDir, "Data", "old.bin")), false);

  const state = updates.readInstalledState(gameDir);
  assert.equal(state.version, "1.5.89");
  const map = updates.readFilemap(gameDir);
  assert.equal(map["Bin/game.exe"].size, 1300);
  assert.equal(map["Data/new.bin"].size, 800);
  assert.equal(map["Data/old.bin"], undefined);
  assert.equal(map["Read_Me.txt"].size, 6, "untouched files stay in the map");
  const history = updates.updateHistory(gameDir);
  assert.equal(history.length, 1);
  assert.equal(history[0].to, "1.5.89");
  assert.equal(updates.verifyFiles(gameDir, { "Bin/game.exe": 1300, "Data/new.bin": 800 }).ok, true);
});

test("rollbackUpdate restores files, manifest and version", () => {
  const gameDir = fixtureGame();
  const patchDir = fixturePatch();
  updates.applyPatchDir(gameDir, patchDir, { targetVersion: "1.5.89" });
  const rolled = updates.rollbackUpdate(gameDir);
  assert.equal(rolled.restoredVersion, "1.0.42.0");
  assert.equal(fs.readFileSync(path.join(gameDir, "Bin", "game.exe")).length, 1200);
  assert.equal(fs.readFileSync(path.join(gameDir, "Data", "old.bin")).length, 500);
  assert.equal(fs.existsSync(path.join(gameDir, "Data", "new.bin")), false);
  const state = updates.readInstalledState(gameDir);
  assert.equal(state.version, "1.0.42.0");
  const map = updates.readFilemap(gameDir);
  assert.equal(map["Data/old.bin"].size, 500);
  assert.equal(map["Data/new.bin"], undefined);
  assert.equal(updates.updateHistory(gameDir)[0].rolledBackAt !== undefined, true);
});

test("applyPatchDir refuses a folder that is not an Ascendara install", () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "msp-update-plain-"));
  const patchDir = fixturePatch();
  assert.throws(() => updates.applyPatchDir(plain, patchDir, { targetVersion: "1.0.1" }), /No \.ascendara\.json metadata/);
});

test("a deletion entry that escapes the install dir is refused", () => {
  const gameDir = fixtureGame();
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-update-evil-"));
  fs.writeFileSync(path.join(patchDir, "_deleted.txt"), "../outside.txt\n");
  assert.throws(() => updates.applyPatchDir(gameDir, patchDir, { targetVersion: "1.5.89" }), /Unsafe path/);
  assert.equal(fs.existsSync(path.join(path.dirname(gameDir), "outside.txt")), false);
  assert.equal(updates.readInstalledState(gameDir).version, "1.0.42.0");
});
