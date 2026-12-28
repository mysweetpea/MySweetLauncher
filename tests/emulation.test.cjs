const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const emulation = require("../electron/modules/core/emulation.js");
const importer = require("../electron/modules/core/library-import.js");
const library = require("../electron/modules/core/library.js");
const { openDatabase } = require("../electron/modules/core/msp-db.js");

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, content = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function makeRoms() {
  const root = tmp("msp-roms-");
  // PlayStation 1: cue + referenced track
  const ps1Dir = path.join(root, "ps1", "games", "Rayman Stub (USA)");
  write(path.join(ps1Dir, "Rayman Stub (USA).cue"), 'FILE "Rayman Stub (USA) (Track 01).bin" BINARY\n  TRACK 01 MODE2/2352\n');
  write(path.join(ps1Dir, "Rayman Stub (USA) (Track 01).bin"), "BIN");
  // Game Boy family folder: one game per generation
  write(path.join(root, "gb-gba", "games", "Pokemon Crystal", "pokemon crystal.gbc"), "ROM");
  write(path.join(root, "gb-gba", "games", "Pokemon Emerald", "pokemon emerald (USA).gba"), "ROM");
  write(path.join(root, "gb-gba", "games", "Tetris", "Tetris (World).gb"), "ROM");
  // Nintendo DS
  write(path.join(root, "ds", "Pokemon Diamond", "Pokemon_Diamond_USA_NDS.nds"), "ROM");
  // Wii
  write(path.join(root, "wii", "Spore Stub (USA)", "Spore Stub (USA).rvz"), "ROM");
  // 3DS
  write(path.join(root, "3ds", "games", "Stub 3DS", "Stub 3DS.3ds"), "ROM");
  // Switch
  write(
    path.join(root, "switch", "games", "Pokemon Sword", "Pokemon Sword [0100ABF008968000][v0] (9.53 GB).nsp"),
    "NSP"
  );
  // PS3 disc dump (EBOOT)
  write(path.join(root, "ps3", "games", "Stub PS3", "PS3_GAME", "USRDIR", "EBOOT.BIN"), "EB");
  write(path.join(root, "ps3", "games", "Catan", "Catan.pkg"), "PKG");
  // Xbox 360 Xenia content layout
  const bigFile = path.join(root, "xbox360", "0000000000000000", "41560817", "00000002", "AAAA000000000001");
  fs.mkdirSync(path.dirname(bigFile), { recursive: true });
  fs.writeFileSync(bigFile, "");
  fs.truncateSync(bigFile, 21 * 1024 * 1024);
  write(
    path.join(root, "xbox360", "generate-games.py"),
    'entries = [{"TitleID": "41560817", "Title": "Stub 360"}, {"TitleID": "545408B5", "Title": "Other"}]\n'
  );
  write(path.join(root, "xbox360", "0000000000000000", "41560818", "00000001", "save.dat"), "SAVE");
  // title update only (000B0000) is not a playable title
  const tu = path.join(root, "xbox360", "0000000000000000", "41560914", "000B0000", "tu0000000a_0000110a");
  fs.mkdirSync(path.dirname(tu), { recursive: true });
  fs.writeFileSync(tu, "");
  fs.truncateSync(tu, 21 * 1024 * 1024);
  // unrelated folder
  write(path.join(root, "notes", "readme.txt"), "hello");
  return root;
}

test("scanRoms finds games across consoles and maps platforms", async () => {
  const root = makeRoms();
  const scan = await emulation.scanRoms({ roots: [root] });

  assert.deepEqual(scan.perPlatform, {
    ps1: 1,
    gb: 1,
    gbc: 1,
    gba: 1,
    nds: 1,
    wii: 1,
    "3ds": 1,
    switch: 1,
    ps3: 1,
    xbox360: 1,
  });
  const byName = new Map(scan.entries.map(entry => [entry.name, entry]));

  const rayman = byName.get("Rayman Stub");
  assert.ok(rayman, "PS1 title parsed");
  assert.equal(rayman.source, "rom:ps1");
  assert.equal(rayman.platform, "Sony PlayStation");
  assert.ok(rayman.executable.endsWith("Rayman Stub (USA).cue"));

  assert.equal(byName.get("Pokemon Crystal").source, "rom:gbc");
  assert.equal(byName.get("Pokemon Emerald").source, "rom:gba");
  assert.equal(byName.get("Tetris").source, "rom:gb");
  assert.equal(byName.get("Pokemon Crystal").platform, "Nintendo Game Boy Color");
  assert.equal(byName.get("Pokemon Emerald").platform, "Nintendo Game Boy Advance");
  assert.equal(byName.get("Pokemon Diamond").source, "rom:nds");
  assert.equal(byName.get("Spore Stub").source, "rom:wii");
  assert.equal(byName.get("Stub 3DS").source, "rom:3ds");
  assert.equal(byName.get("Stub 3DS").platform, "Nintendo 3DS");
  assert.equal(byName.get("Pokemon Sword").source, "rom:switch");
  assert.ok(byName.get("Pokemon Sword").executable.endsWith(".nsp"));

  const ps3 = byName.get("Stub PS3");
  assert.equal(ps3.source, "rom:ps3");
  assert.equal(ps3.platform, "Sony PlayStation 3");
  assert.ok(ps3.executable.endsWith(path.join("PS3_GAME", "USRDIR", "EBOOT.BIN")));

  const xbox = byName.get("Stub 360");
  assert.ok(xbox, "xbox360 title map applied");
  assert.equal(xbox.source, "rom:xbox360");
  assert.equal(xbox.platform, "Microsoft Xbox 360");
  assert.ok(xbox.executable.endsWith("AAAA000000000001"));
  assert.ok(!byName.has("Xbox 360 41560818"), "save-only title id skipped");

  // the pkg-only PS3 folder is surfaced as a warning, not a game
  assert.ok(scan.warnings.some(warning => /packaged PS3 games/.test(warning)));
  assert.ok(scan.scannedSources.includes("rom:ps3"));
  assert.ok(!scan.scannedSources.includes("rom:ps4"));
});

test("suggestRomRoots finds console-bearing roots and consoleGames lists games with missing state", async t => {
  if (process.platform === "win32") return t.skip("directory symlinks need Developer Mode on Windows");
  const root = makeRoms();
  const home = tmp("msp-home-");
  // suggestRomRoots checks the root's own children, so point a candidate directly at the fixture via symlink
  fs.symlinkSync(root, path.join(home, "roms"), "dir");
  const suggested = emulation.suggestRomRoots({ homedir: home });
  assert.ok(suggested.includes(path.join(home, "roms")), "suggests the home ROM root");

  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  const scan = await emulation.scanRoms({ roots: [root] });
  await importer.importEntries({ db, entries: scan.entries, library, scannedSources: scan.scannedSources });
  const ps1 = emulation.consoleGames(db, "ps1");
  assert.equal(ps1.length, 1);
  assert.equal(ps1[0].name, "Rayman Stub");
  assert.equal(ps1[0].missing, false);
  assert.equal(ps1[0].installed, true);
  assert.equal(ps1[0].cover, false);
  db.prepare("UPDATE external_entries SET installed = 0 WHERE source = 'rom:ps1'").run();
  assert.equal(emulation.consoleGames(db, "ps1")[0].missing, true);
  assert.throws(() => emulation.consoleGames(db, "not-a-console"), /Unknown console/);
});

test("scanRoms cleanRomName strips tags, metadata and underscores", async () => {
  assert.equal(emulation.cleanRomName("Pokemon Sword [0100ABF008968000][v0] (9.53 GB).nsp"), "Pokemon Sword");
  assert.equal(emulation.cleanRomName("Spore Hero (USA) (En,Fr,Es).rvz"), "Spore Hero");
  assert.equal(emulation.cleanRomName("Pokemon_Diamond_USA_NDS-LGC.nds"), "Pokemon Diamond");
  assert.equal(emulation.cleanRomName("Pokemon White Version 2 NDS-frieNDS.nds"), "Pokemon White Version 2");
  assert.equal(emulation.cleanRomName("Game (Special Edition)"), "Game (Special Edition)");
});

test("xbox360 unknown title id falls back to the title id name", async () => {
  const dir = path.join(tmp("msp-x360-"), "xbox360");
  const file = path.join(dir, "0000000000000000", "ABCD1234", "00000002", "GAMEFILE");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
  fs.truncateSync(file, 21 * 1024 * 1024);
  const result = emulation.scanXbox360Dir(dir);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].name, "Xbox 360 ABCD1234");
});

test("scanRoms reports an unreadable root as a warning", async () => {
  const scan = await emulation.scanRoms({ roots: ["/nonexistent/roms"] });
  assert.equal(scan.entries.length, 0);
  assert.ok(scan.warnings[0].includes("/nonexistent/roms"));
});

test("detectEmulators finds executables in the search dirs", async () => {
  const bin = tmp("msp-bin-");
  const melon = write(path.join(bin, "melonDS"), "#!/bin/sh\n");
  fs.chmodSync(melon, 0o755);
  write(path.join(bin, "duckstation-qt"), "not executable");
  fs.chmodSync(path.join(bin, "duckstation-qt"), 0o644);
  const found = emulation.detectEmulators({ homedir: bin, dirs: [bin] });
  assert.equal(found.melonds, melon);
  assert.equal(found.duckstation, undefined);
});

test("autoDetectProfiles creates profiles for detected emulators and keeps user binaries", async () => {
  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  const bin = tmp("msp-bin-");
  const melon = write(path.join(bin, "melonDS"), "#!/bin/sh\n");
  fs.chmodSync(melon, 0o755);
  const mgba = write(path.join(bin, "mgba-qt"), "#!/bin/sh\n");
  fs.chmodSync(mgba, 0o755);

  const first = emulation.autoDetectProfiles(db, { homedir: bin, dirs: [bin] });
  assert.ok(first.updated.includes("nds"));
  assert.ok(first.updated.includes("gbc"));
  const profiles = emulation.getProfiles(db);
  assert.equal(profiles.nds.executable, melon);
  assert.equal(profiles.nds.name, "melonDS");
  assert.equal(profiles.nds.argsTemplate, "-f {rom}");
  assert.equal(profiles.gba.executable, mgba);

  // a user-edited binary is never overwritten by detection
  emulation.upsertProfile(db, "nds", { ...profiles.nds, executable: "/custom/melonDS" });
  const second = emulation.autoDetectProfiles(db, { homedir: bin, dirs: [bin] });
  assert.ok(!second.updated.includes("nds"));
  assert.equal(emulation.getProfiles(db).nds.executable, "/custom/melonDS");
  db.close();
});

test("upsertProfile validates the console and cleans save dirs", async () => {
  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  assert.throws(() => emulation.upsertProfile(db, "dreamcast", {}), /Unknown console/);
  const saved = emulation.upsertProfile(db, "ps3", {
    executable: "  /usr/bin/rpcs3  ",
    argsTemplate: "",
    saveDirs: ["/a", "/a", " ", "/b"],
  });
  assert.equal(saved.executable, "/usr/bin/rpcs3");
  assert.equal(saved.argsTemplate, "--no-gui {rom}");
  assert.deepEqual(saved.saveDirs, ["/a", "/b"]);
  assert.equal(saved.name, "RPCS3");
  db.close();
});

test("emulationContext resolves the ROM path, console and profile", async () => {
  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  const rom = write(path.join(tmp("msp-roms-"), "Stub PS3", "PS3_GAME", "USRDIR", "EBOOT.BIN"), "EB");
  const game = library.createGame(db, {
    name: "Stub PS3",
    platform: "Sony PlayStation 3",
    launchConfig: { runner: "emulator", executable: "", args: "", workingDir: "", env: {}, prefix: "" },
  });
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, executable, first_seen_at, last_seen_at) VALUES (?, 'rom:ps3', ?, ?, 1, ?, datetime('now'), datetime('now'))"
  ).run(game.id, rom, path.dirname(rom), rom);

  // no profile yet → context still resolves, profile null
  let ctx = emulation.emulationContext(db, game.id);
  assert.equal(ctx.platform, "ps3");
  assert.equal(ctx.platformName, "Sony PlayStation 3");
  assert.equal(ctx.emulatorName, "RPCS3");
  assert.equal(ctx.romPath, rom);
  assert.equal(ctx.profile, null);

  emulation.upsertProfile(db, "ps3", { executable: "/usr/bin/rpcs3", saveDirs: ["/tmp/saves"] });
  ctx = emulation.emulationContext(db, game.id);
  assert.equal(ctx.profile.executable, "/usr/bin/rpcs3");
  assert.deepEqual(ctx.profile.saveDirs, ["/tmp/saves"]);
  db.close();
});

test("emulator runner builds args from the profile template and honours per-game overrides", async () => {
  const launch = require("../electron/modules/core/launch.js");
  const home = tmp("msp-home-");
  const stub = write(path.join(home, "emu-stub.sh"), "#!/bin/sh\n");
  fs.chmodSync(stub, 0o755);
  const rom = write(path.join(home, "roms", "Game One (USA).cue"), "cue");
  const game = { id: "g1", launchConfig: { runner: "emulator", executable: "", args: "", env: {} } };
  const emulationCtx = {
    platform: "ps1",
    platformName: "Sony PlayStation",
    emulatorName: "DuckStation",
    romPath: rom,
    profile: { executable: stub, argsTemplate: "-batch {rom}", configDir: "/cfg/duck" },
  };

  const plan = launch.buildLaunchPlan(game, { homedir: home, env: {}, emulation: emulationCtx });
  assert.equal(plan.runner, "emulator");
  assert.equal(plan.command, stub);
  assert.deepEqual(plan.args, ["-batch", rom]);
  assert.equal(plan.cwd, path.dirname(stub));

  const placeholders = launch.buildLaunchPlan(
    { ...game, launchConfig: { ...game.launchConfig, args: "--dir={romdir} --cfg={config} {rom}" } },
    { homedir: home, env: {}, emulation: emulationCtx }
  );
  assert.deepEqual(placeholders.args, [
    `--dir=${path.dirname(rom)}`,
    "--cfg=/cfg/duck",
    rom,
  ]);

  // per-game override: another binary + args win over the profile
  const other = write(path.join(home, "other-emu.sh"), "#!/bin/sh\n");
  fs.chmodSync(other, 0o755);
  const override = launch.buildLaunchPlan(
    { ...game, launchConfig: { runner: "emulator", executable: other, args: "--alt {rom}", env: {} } },
    { homedir: home, env: {}, emulation: emulationCtx }
  );
  assert.equal(override.command, other);
  assert.deepEqual(override.args, ["--alt", rom]);
});

test("emulator runner errors are honest about what is missing", async () => {
  const launch = require("../electron/modules/core/launch.js");
  const home = tmp("msp-home-");
  const stub = write(path.join(home, "emu-stub.sh"), "#!/bin/sh\n");
  fs.chmodSync(stub, 0o755);
  const rom = write(path.join(home, "game.3ds"), "rom");
  const game = { id: "g1", launchConfig: { runner: "emulator", executable: "", args: "", env: {} } };
  const base = { platform: "3ds", platformName: "Nintendo 3DS", emulatorName: "Azahar", romPath: rom };

  assert.throws(
    () => launch.buildLaunchPlan(game, { homedir: home, env: {}, emulation: { ...base, profile: null } }),
    /No emulator is set up for Nintendo 3DS/
  );
  assert.throws(
    () =>
      launch.buildLaunchPlan(game, {
        homedir: home,
        env: {},
        emulation: { ...base, profile: { executable: "/nonexistent/azahar", argsTemplate: "{rom}", configDir: "" } },
      }),
    /Emulator not found: \/nonexistent\/azahar/
  );
  assert.throws(
    () =>
      launch.buildLaunchPlan(game, {
        homedir: home,
        env: {},
        emulation: { ...base, romPath: "/nonexistent/game.3ds", profile: { executable: stub, argsTemplate: "{rom}" } },
      }),
    /ROM file is missing/
  );
  assert.throws(
    () => launch.buildLaunchPlan(game, { homedir: home, env: {}, emulation: {} }),
    /No ROM file is recorded/
  );
});

test("saveDirToOpen prefers an existing save folder and falls back to the ROM folder", async () => {
  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  const saves = tmp("msp-saves-");
  const rom = write(path.join(tmp("msp-roms-"), "Game.3ds"), "rom");
  const game = library.createGame(db, { name: "Game.3ds" });
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, executable, first_seen_at, last_seen_at) VALUES (?, 'rom:3ds', ?, ?, 1, ?, datetime('now'), datetime('now'))"
  ).run(game.id, rom, path.dirname(rom), rom);

  assert.equal(emulation.saveDirToOpen(db, "3ds"), path.dirname(rom), "falls back to ROM folder without profile");
  emulation.upsertProfile(db, "3ds", { executable: "/x", saveDirs: ["/nonexistent/saves", saves] });
  assert.equal(emulation.saveDirToOpen(db, "3ds"), saves);
  assert.equal(emulation.saveDirToOpen(db, "switch"), null);
  db.close();
});

test("ROM entries import through library-import: new games, links, idempotent rescan", async () => {
  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  const root = makeRoms();
  const scan = await emulation.scanRoms({ roots: [root] });

  // an existing library game with the same name (as Playnite import would leave it) is linked, not duplicated
  const existing = library.createGame(db, { name: "Stub 3DS", platform: "Nintendo 3DS" });
  const preview = importer.previewImport({ db, entries: scan.entries, scannedSources: scan.scannedSources });
  assert.equal(preview.total, 10);
  assert.equal(preview.linkedCount, 1);
  assert.equal(preview.newCount, 9);
  assert.ok(preview.linkedNames.includes("Stub 3DS"));

  const summary = await importer.importEntries({ db, entries: scan.entries, library, scannedSources: scan.scannedSources });
  assert.equal(summary.imported, 9);
  assert.equal(summary.linked, 1);
  assert.equal(summary.existing, 0);

  const linked = library.getGame(db, existing.id);
  assert.equal(linked.launchConfig.runner, "emulator");
  assert.equal(linked.imported.externalId, path.join(root, "3ds", "games", "Stub 3DS", "Stub 3DS.3ds"));

  const ps3 = library.listGames(db).find(game => game.name === "Stub PS3");
  assert.equal(ps3.platform.name, "Sony PlayStation 3");
  assert.equal(library.getGame(db, ps3.id).source, "ROM scan");

  const again = importer.previewImport({ db, entries: scan.entries, scannedSources: scan.scannedSources });
  assert.equal(again.newCount, 0);
  assert.equal(again.existingCount, 10);
  db.close();
});

test("ROM fuzzy matching links release-name variants but never sequel numbers", async () => {
  const db = openDatabase(path.join(tmp("msp-db-"), "test.db"));
  library.createGame(db, { name: "Pokémon FireRed", platform: "Nintendo Game Boy Advance" });
  library.createGame(db, { name: "Pokémon White Version", platform: "Nintendo DS" });
  const make = (name, platform) => ({
    source: "rom:nds",
    externalId: `/fake/${name}.nds`,
    name,
    installPath: "/fake",
    executable: `/fake/${name}.nds`,
    installed: true,
    platform,
  });
  const preview = importer.previewImport({
    db,
    entries: [
      make("Pokemon - FireRed Version", "Nintendo Game Boy Advance"),
      make("Pokemon White Version 2", "Nintendo DS"),
    ],
    scannedSources: [],
  });
  assert.deepEqual(preview.linkedNames, ["Pokemon - FireRed Version"]);
  assert.deepEqual(preview.newNames, ["Pokemon White Version 2"]);
  db.close();
});
