const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const goldberg = require("../electron/modules/core/goldberg.js");
const ach = require("../electron/modules/core/achievements.js");

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gb2-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makePayload(dir) {
  const payload = path.join(dir, "payload");
  fs.mkdirSync(payload, { recursive: true });
  for (const file of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) {
    fs.writeFileSync(path.join(payload, file), `new-${file}`);
  }
  return payload;
}

function makeGame(dir, name = "game") {
  const gameDir = path.join(dir, name);
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");
  return gameDir;
}

test("goldberg: PE32 target exes get the x86 loader, PE32+ keeps x64", t => {
  const dir = tmp(t);
  const payload = makePayload(dir);
  fs.writeFileSync(path.join(payload, goldberg.LOADER_X86), "new-x86-loader");
  const mkPe = (file, machine) => {
    const buf = Buffer.alloc(0x100);
    buf.write("MZ", 0, "ascii");
    buf.writeUInt32LE(0x80, 0x3c);
    buf.write("PE\0\0", 0x80, "ascii");
    buf.writeUInt16LE(machine, 0x84);
    fs.writeFileSync(file, buf);
  };
  const x86Dir = path.join(dir, "x86game");
  fs.mkdirSync(x86Dir, { recursive: true });
  mkPe(path.join(x86Dir, "Game.exe"), 0x14c);
  const x64Dir = path.join(dir, "x64game");
  fs.mkdirSync(x64Dir, { recursive: true });
  mkPe(path.join(x64Dir, "Game.exe"), 0x8664);
  assert.equal(goldberg.loaderForExe(path.join(x86Dir, "Game.exe")), goldberg.LOADER_X86);
  assert.equal(goldberg.loaderForExe(path.join(x64Dir, "Game.exe")), goldberg.LOADER);
  assert.equal(goldberg.isLoaderName(goldberg.LOADER), true);
  assert.equal(goldberg.isLoaderName(goldberg.LOADER_X86), true);
  assert.equal(goldberg.isLoaderName("Game.exe"), false);
  const out = goldberg.prepare({ payload, gameDir: x86Dir, exeName: "Game.exe", appid: "238460", gameId: "g" });
  assert.equal(out.loader, path.join(x86Dir, goldberg.LOADER_X86));
  assert.equal(fs.existsSync(path.join(x86Dir, goldberg.LOADER_X86)), true);
  assert.equal(fs.existsSync(path.join(x86Dir, goldberg.LOADER)), false, "x64 loader not copied for an x86 game");

  // an x64-only payload is not ready for a PE32 target and reports the missing x86 files
  const x64Only = path.join(dir, "x64only", "goldberg");
  fs.mkdirSync(x64Only, { recursive: true });
  for (const file of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) {
    fs.writeFileSync(path.join(x64Only, file), `only-${file}`);
  }
  assert.deepEqual(goldberg.missingLoaderFiles(x64Only, goldberg.LOADER_X86), [goldberg.LOADER_X86]);
  const picked = goldberg.payloadDir(path.dirname(x64Only), goldberg.LOADER_X86);
  assert.deepEqual(goldberg.missingLoaderFiles(picked, goldberg.LOADER_X86), [], "picked payload is arch-complete");
  assert.equal(goldberg.clientDllFor(goldberg.LOADER_X86), "steamclient.dll");
  assert.equal(goldberg.clientDllFor(goldberg.LOADER), "steamclient64.dll");

  // unsupported PE machine (ARM64) and a contradicting preset both fail loudly
  const armDir = path.join(dir, "armgame");
  fs.mkdirSync(armDir, { recursive: true });
  mkPe(path.join(armDir, "Game.exe"), 0xaa64);
  assert.throws(() => goldberg.loaderForExe(path.join(armDir, "Game.exe")), /Unsupported executable architecture/);
  assert.throws(
    () => goldberg.prepare({ payload, gameDir: x86Dir, exeName: "Game.exe", appid: "1", gameId: "g", loaderName: goldberg.LOADER }),
    /does not match the executable architecture/
  );
  assert.throws(
    () => goldberg.prepare({ payload, gameDir: x86Dir, exeName: "Game.exe", appid: "1", gameId: "g", loaderName: "bogus.exe" }),
    /Unknown Goldberg loader/
  );
});

test("goldberg: preparePolicy reports blockers and the repair/finish modes", () => {
  const ready = goldberg.preparePolicy({ payloadReady: true, appid: "1234" });
  assert.equal(ready.mode, "install");
  assert.equal(ready.canPrepare, true);
  assert.deepEqual(ready.blockers, []);

  const noAppid = goldberg.preparePolicy({ payloadReady: true, appid: "" });
  assert.equal(noAppid.canPrepare, false);
  assert.deepEqual(noAppid.blockers.map(item => item.code), ["appid"]);

  const noPayload = goldberg.preparePolicy({ payloadReady: false, appid: "1234" });
  assert.equal(noPayload.canPrepare, false);
  assert.deepEqual(noPayload.blockers.map(item => item.code), ["payload"]);

  const sovereign = goldberg.preparePolicy({ payloadReady: true, appid: "1285190", emulatorId: "sovereign" });
  assert.equal(sovereign.canPrepare, false);
  assert.deepEqual(sovereign.blockers.map(item => item.code), ["sovereign"]);
  // the prepare() guard shares these blockers; other families stay switchable
  assert.deepEqual(goldberg.emulatorBlocker("sovereign"), { code: "sovereign", message: sovereign.blockers[0].message });
  assert.match(goldberg.emulatorBlocker("uplay_r2").message, /Uplay R2/);
  assert.match(goldberg.emulatorBlocker("uplay_r1").message, /Mini_Uplay/);
  const orbitPolicy = goldberg.preparePolicy({ payloadReady: true, appid: "298110", emulatorId: "uplay_orbit" });
  assert.equal(orbitPolicy.canPrepare, false);
  assert.deepEqual(orbitPolicy.blockers.map(item => item.code), ["uplay_orbit"]);
  assert.equal(goldberg.switchRefusal({ detectedEmulator: "uplay_orbit" }).code, "uplay_orbit");
  assert.equal(goldberg.emulatorBlocker("goldberg"), null);
  assert.equal(goldberg.emulatorBlocker("rune"), null);
  assert.equal(goldberg.emulatorBlocker("onlinefix").code, "onlinefix");
  const onlinefix = goldberg.preparePolicy({ payloadReady: true, appid: "1234", emulatorId: "onlinefix" });
  assert.equal(onlinefix.canPrepare, false);
  assert.deepEqual(onlinefix.blockers.map(item => item.code), ["onlinefix"]);
  // the prepare() guard: refuse a fresh switch over a tracking emulator, allow appid repair on a loader target
  assert.equal(goldberg.switchGateFamily({ detectedEmulator: "sovereign" }), "sovereign");
  assert.equal(goldberg.switchGateFamily({ overrideEmulator: "rune", detectedEmulator: "sovereign" }), "rune");
  assert.equal(goldberg.switchGateFamily({ loaderActive: true, detectedEmulator: "sovereign" }), "");
  assert.equal(goldberg.switchGateFamily({}), "");
  // callers pass `override && override.emulator` / `detected && detected.emulator` → null is valid
  assert.equal(goldberg.switchGateFamily({ overrideEmulator: null, detectedEmulator: null }), "");
  assert.throws(() => goldberg.switchGateFamily({ detectedEmulator: { id: "rune" } }), /switchGateFamily\/switchRefusal take/);
  assert.equal(goldberg.switchRefusal({ detectedEmulator: "sovereign" }).code, "sovereign");
  assert.equal(goldberg.switchRefusal({ detectedEmulator: "onlinefix" }).code, "onlinefix");
  assert.equal(goldberg.switchRefusal({ overrideEmulator: "uplay_r2" }).code, "uplay");
  assert.equal(goldberg.switchRefusal({ detectedEmulator: "sovereign", loaderActive: true }), null);
  assert.equal(goldberg.switchRefusal({ detectedEmulator: "rune" }), null);

  // shared switchBlockers: active trackable steam emu refuses unless TENOKE or already on loader
  const activeRune = goldberg.switchBlockers({ family: "rune", active: true, usingLoader: false, emulatorLabel: "RUNE" });
  assert.deepEqual(activeRune.map(b => b.code), ["active-trackable"]);
  assert.match(activeRune[0].message, /RUNE/);
  assert.deepEqual(goldberg.switchBlockers({ family: "rune", active: true, usingLoader: true }), []);
  assert.deepEqual(goldberg.switchBlockers({ family: "tenoke", active: true, usingLoader: false, tenokePending: true }), []);
  assert.deepEqual(goldberg.switchBlockers({ family: "tenoke", active: true, usingLoader: false, tenokePending: false }).map(b => b.code), ["active-trackable"]);
  const noAch = goldberg.switchBlockers({ family: "", active: false, noSteamAchievements: true });
  assert.deepEqual(noAch.map(b => b.code), ["no-steam-achievements"]);
  const noAchPolicy = goldberg.preparePolicy({
    payloadReady: true,
    appid: "17390",
    noSteamAchievements: true,
    active: false,
  });
  assert.equal(noAchPolicy.canPrepare, false);
  assert.deepEqual(noAchPolicy.switchBlockers.map(b => b.code), ["no-steam-achievements"]);
  const activeRunePolicy = goldberg.preparePolicy({
    payloadReady: true,
    appid: "1771300",
    emulatorId: "rune",
    active: true,
    emulatorLabel: "RUNE",
  });
  assert.equal(activeRunePolicy.canPrepare, false);
  assert.deepEqual(activeRunePolicy.switchBlockers.map(b => b.code), ["active-trackable"]);
  assert.throws(() => goldberg.switchRefusal({ emulatorId: "sovereign" }), /switchGateFamily\/switchRefusal take/);

  const foreign = goldberg.preparePolicy({ payloadReady: true, appid: "1234", foreignBackup: true });
  assert.equal(foreign.canPrepare, false);
  assert.deepEqual(foreign.blockers.map(item => item.code), ["foreign-backup"]);

  // repairing a loader's wrong appid only rewrites the ini → no payload required
  const repair = goldberg.preparePolicy({
    payloadReady: false,
    appid: "1234",
    emulatorId: "goldberg",
    usingLoader: true,
    appidMismatch: true,
  });
  assert.equal(repair.mode, "repair");
  assert.equal(repair.canPrepare, true);
  assert.deepEqual(repair.blockers, []);

  const already = goldberg.preparePolicy({
    payloadReady: true,
    appid: "1234",
    emulatorId: "goldberg",
    usingLoader: true,
  });
  assert.equal(already.mode, "already");
  assert.equal(already.canPrepare, false);

  const tenoke = goldberg.preparePolicy({
    payloadReady: true,
    appid: "1234",
    emulatorId: "tenoke",
    usingLoader: false,
    tenokePending: true,
  });
  assert.equal(tenoke.mode, "finish-tenoke");
  assert.equal(tenoke.canPrepare, true);

  const uplay = goldberg.preparePolicy({ payloadReady: true, appid: "1234", emulatorId: "uplay_r2" });
  assert.equal(uplay.canPrepare, false);
  assert.ok(uplay.blockers.some(item => item.code === "uplay"));
});

test("goldberg: backup manifest records the gameId and restorePolicy guards ownership and launch target", t => {
  const dir = tmp(t);
  const payload = makePayload(dir);
  const gameDir = makeGame(dir);
  const out = goldberg.prepare({
    payload,
    gameDir,
    exeName: "Game.exe",
    appid: "1593500",
    gameId: "game-a",
    previous: { executable: path.join(gameDir, "Game.exe"), args: "", workingDir: gameDir },
  });
  assert.ok(out.loader);
  const manifest = goldberg.readBackupManifest(gameDir);
  assert.equal(manifest.gameId, "game-a");
  assert.equal(goldberg.backupOwnedBy(manifest, "game-a"), true);
  assert.equal(goldberg.backupOwnedBy(manifest, "game-b"), false);
  assert.equal(goldberg.restorePolicy({ manifest, gameId: "game-b", usingLoader: true }).ok, false);
  assert.match(goldberg.restorePolicy({ manifest, gameId: "game-b", usingLoader: true }).message, /another library entry/);

  // legacy manifests without gameId stay restorable
  const legacy = { ...manifest, gameId: undefined };
  assert.equal(goldberg.backupOwnedBy(legacy, "game-b"), true);

  // loader still active but no previous launch target recorded → refuse before touching files
  const noTarget = { ...manifest, previous: null };
  const blocked = goldberg.restorePolicy({ manifest: noTarget, gameId: "game-a", usingLoader: true });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /no launch target recorded/);
  assert.equal(goldberg.restorePolicy({ manifest: noTarget, gameId: "game-a", usingLoader: false }).ok, true);
});

test("goldberg: a failed prepare leaves no backup folder or copied payload behind", t => {
  const dir = tmp(t);
  const payload = makePayload(dir);
  const gameDir = makeGame(dir);
  // Pre-existing emulator DLL gets overwritten by the payload copies, then the ini write fails
  // (ColdClientLoader.ini is read-only) — AFTER the copy loop → rollback must put originals back.
  fs.writeFileSync(path.join(gameDir, "steamclient64.dll"), "old-emulator");
  fs.writeFileSync(path.join(gameDir, "ColdClientLoader.ini"), "ORIGINAL-INI");
  fs.chmodSync(path.join(gameDir, "ColdClientLoader.ini"), 0o444);
  try {
    assert.throws(() => goldberg.prepare({ payload, gameDir, exeName: "Game.exe", appid: "1", gameId: "g" }));
    assert.equal(goldberg.hasBackup(gameDir), false);
    assert.equal(fs.existsSync(goldberg.backupRoot(gameDir)), false);
    assert.equal(fs.existsSync(path.join(gameDir, goldberg.LOADER)), false, "copied loader was rolled back");
    assert.equal(
      fs.readFileSync(path.join(gameDir, "steamclient64.dll"), "utf8"),
      "old-emulator",
      "original DLL restored after copies ran"
    );
    assert.equal(fs.readFileSync(path.join(gameDir, "ColdClientLoader.ini"), "utf8"), "ORIGINAL-INI");
  } finally {
    fs.chmodSync(path.join(gameDir, "ColdClientLoader.ini"), 0o644);
  }
});

test("goldberg: rollback snapshot undoes a completed prepare (with an older backup kept intact)", t => {
  const dir = tmp(t);
  const payload = makePayload(dir);
  const gameDir = makeGame(dir);
  fs.writeFileSync(path.join(gameDir, "steamclient64.dll"), "old-emulator");
  // pretend an older Goldberg backup belongs to this same game
  fs.mkdirSync(goldberg.backupRoot(gameDir), { recursive: true });
  fs.writeFileSync(
    path.join(goldberg.backupRoot(gameDir), "manifest.json"),
    JSON.stringify({ version: 1, gameId: "g", previous: null, files: [] })
  );
  const out = goldberg.prepare({
    payload,
    gameDir,
    exeName: "Game.exe",
    appid: "1593500",
    gameId: "g",
    rollback: true,
  });
  assert.ok(out.rollback && out.rollback.dir);
  assert.equal(fs.existsSync(out.loader), true);
  const undone = goldberg.rollbackPrepare(out.rollback);
  assert.ok(undone.removed >= 1);
  assert.equal(fs.existsSync(out.loader), false, "loader removed by rollback");
  assert.equal(fs.existsSync(path.join(gameDir, "ColdClientLoader.ini")), false, "ini removed by rollback");
  assert.equal(fs.readFileSync(path.join(gameDir, "steamclient64.dll"), "utf8"), "old-emulator");
  assert.equal(fs.existsSync(goldberg.backupRoot(gameDir)), true, "older backup manifest preserved");
  assert.equal(fs.existsSync(out.rollback.dir), false, "rollback temp dir cleaned");
});

test("goldberg: writeSteamSettings overwrites stale schema/appid with backup and is idempotent", t => {
  const dir = tmp(t);
  const gameDir = path.join(dir, "game");
  fs.mkdirSync(path.join(gameDir, "steam_settings"), { recursive: true });
  fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");
  fs.writeFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "480\n");
  fs.writeFileSync(path.join(gameDir, "steam_settings", "achievements.json"), '[{"name":"STALE"}]');

  const defs = [{ api_name: "ACH_ONE", name: "One", description: "First", hidden: 0 }];
  // real writeSteamSettings path accepts raw camelCase schema items and writes valid names to disk
  const camelDir = path.join(dir, "camel");
  goldberg.writeSteamSettings({
    gameDir: camelDir,
    appid: "238460",
    achievements: [{ apiName: "ACH_FROM_STEAM", name: "Steam Name", description: "d", hidden: false }],
  });
  const camelWritten = JSON.parse(fs.readFileSync(path.join(camelDir, "steam_settings", "achievements.json"), "utf8"));
  assert.equal(camelWritten[0].name, "ACH_FROM_STEAM");
  assert.equal(camelWritten[0].displayName, "Steam Name");

  // default (no update flag) leaves existing files alone
  assert.deepEqual(goldberg.writeSteamSettings({ gameDir, appid: "238460", achievements: defs }), []);
  const first = goldberg.writeSteamSettings({ gameDir, appid: "238460", achievements: defs, update: true });
  assert.equal(first.length, 2);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "utf8"), "238460\n");
  assert.equal(JSON.parse(fs.readFileSync(path.join(gameDir, "steam_settings", "achievements.json"), "utf8"))[0].name, "ACH_ONE");

  // second identical run writes nothing
  assert.deepEqual(goldberg.writeSteamSettings({ gameDir, appid: "238460", achievements: defs, update: true }), []);

  // restoring brings back the pre-switch stale files, proving they were backed up once
  const restored = goldberg.restoreBackup(gameDir);
  assert.ok(restored);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "utf8"), "480\n");
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "achievements.json"), "utf8"), '[{"name":"STALE"}]');

  // per-run rollback after goldberg.prepare ALSO restores pre-existing steam_settings files
  const payload = makePayload(dir);
  const res = goldberg.prepare({ payload, gameDir, exeName: "Game.exe", appid: "238460", rollback: true });
  fs.writeFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "238460\n");
  goldberg.rollbackPrepare(res.rollback);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "utf8"), "480\n");
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "achievements.json"), "utf8"), '[{"name":"STALE"}]');

  // backup:false (routine refresh sync) never writes to the backup manifest
  fs.rmSync(goldberg.backupRoot(gameDir), { recursive: true, force: true });
  goldberg.writeSteamSettings({ gameDir, appid: "999", achievements: [{ api_name: "NEW" }], update: true, backup: false });
  assert.equal(goldberg.hasBackup(gameDir), false);
});

test("goldberg: setLoaderAppId rewrites ColdClientLoader.ini and steam_appid.txt", t => {
  const dir = tmp(t);
  const gameDir = makeGame(dir);
  fs.writeFileSync(
    path.join(gameDir, "ColdClientLoader.ini"),
    "[SteamClient]\nExe=Game.exe\nAppId=111\nSteamClient64Dll=steamclient64.dll\n"
  );
  fs.mkdirSync(path.join(gameDir, "steam_settings"), { recursive: true });
  fs.writeFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "111\n");
  const out = goldberg.setLoaderAppId(gameDir, "1593500");
  assert.equal(out.appid, "1593500");
  const ini = fs.readFileSync(path.join(gameDir, "ColdClientLoader.ini"), "utf8");
  assert.match(ini, /^AppId=1593500$/m);
  assert.doesNotMatch(ini, /AppId=111\b/);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "utf8").trim(), "1593500");
  assert.throws(() => goldberg.setLoaderAppId(gameDir, "abc"), /numeric Steam appid/);
});

test("goldberg: detectGogBuild names GOG Galaxy vs GOG offline builds without blocking switches", t => {
  const dir = tmp(t);
  // Unity GOG Galaxy build (Bad North layout: goggame info in root, Galaxy.dll in <Exe>_Data/Plugins)
  const unity = path.join(dir, "unity");
  fs.mkdirSync(path.join(unity, "BadNorth_Data", "Plugins"), { recursive: true });
  fs.writeFileSync(path.join(unity, "goggame-1656388860.info"), "{}");
  fs.writeFileSync(path.join(unity, "BadNorth_Data", "Plugins", "Galaxy.dll"), "dll");
  assert.equal(goldberg.detectGogBuild(unity, unity, "BadNorth.exe"), "galaxy");

  // 64-bit Galaxy64.dll and case variants
  const ue64 = path.join(dir, "ue64");
  fs.mkdirSync(ue64, { recursive: true });
  fs.writeFileSync(path.join(ue64, "goggame-123.info"), "{}");
  fs.writeFileSync(path.join(ue64, "Galaxy64.dll"), "dll");
  assert.equal(goldberg.detectGogBuild(ue64, ue64, "Game.exe"), "galaxy");
  fs.renameSync(path.join(ue64, "Galaxy64.dll"), path.join(ue64, "galaxy.dll"));
  assert.equal(goldberg.detectGogBuild(ue64, ue64, "Game.exe"), "galaxy");

  const unity64 = path.join(dir, "unity64");
  fs.mkdirSync(path.join(unity64, "Game_Data", "Plugins", "x86_64"), { recursive: true });
  fs.writeFileSync(path.join(unity64, "goggame-123.info"), "{}");
  fs.writeFileSync(path.join(unity64, "Game_Data", "Plugins", "x86_64", "Galaxy64.dll"), "dll");
  assert.equal(goldberg.detectGogBuild(unity64, unity64, "Game.exe"), "galaxy");

  // GOG legacy offline wrapper build (SPORE layout: goggame info in root, exe in SporebinEP1, no Galaxy.dll)
  const offline = path.join(dir, "spore");
  fs.mkdirSync(path.join(offline, "SporebinEP1"), { recursive: true });
  fs.writeFileSync(path.join(offline, "goggame-1948823323.info"), "{}");
  assert.equal(
    goldberg.detectGogBuild(offline, path.join(offline, "SporebinEP1"), "SporeApp.exe"),
    "offline"
  );

  // plain Steam / non-GOG folder
  const plain = path.join(dir, "plain");
  fs.mkdirSync(plain, { recursive: true });
  assert.equal(goldberg.detectGogBuild(plain, plain, "game.exe"), "");
});


test("goldberg steam-api standalone install: Steamless games without steam_api64.dll", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gb-steamapi-"));
  const makePe = (p, machine) => {
    const b = Buffer.alloc(512);
    b.write("MZ", 0, "ascii");
    b.writeUInt32LE(0x80, 0x3c);
    b.write("PE\0\0", 0x80, "binary");
    b.writeUInt16LE(machine, 0x84);
    fs.writeFileSync(p, b);
  };
  try {
    const gameDir = path.join(dir, "goose");
    fs.mkdirSync(gameDir);
    const exePath = path.join(gameDir, "Untitled.exe");
    makePe(exePath, 0x8664);
    assert.equal(goldberg.needsStandaloneSteamApi(gameDir, exePath), true);

    const prev = { executable: exePath, args: "-windowed", workingDir: "" };
    const res = goldberg.installSteamApi({ gameDir, exeName: "Untitled.exe", appid: "837470", gameId: "g1", rollback: true, previous: prev });
    assert.equal(res.standaloneApi, true);
    assert.equal(res.loader, null);
    assert.equal(goldberg.needsStandaloneSteamApi(gameDir, exePath), false);
    const dllInstalled = fs.readFileSync(path.join(gameDir, "steam_api64.dll"));
    const dllBundled = fs.readFileSync(path.join(goldberg.steamApiPayloadDir(), "steam_api64.dll"));
    assert.ok(dllInstalled.equals(dllBundled));
    assert.equal(goldberg.standaloneApiInstalled(gameDir), true);
    const interfacesFile = path.join(gameDir, "steam_settings", "steam_interfaces.txt");
    assert.ok(fs.existsSync(interfacesFile), "steam_interfaces.txt installed");
    assert.ok(fs.readFileSync(interfacesFile, "utf8").includes("STEAMUSERSTATS_INTERFACE_VERSION"));
    // standalone policy: already mode when no mismatch, repair mode on appid mismatch, never active-trackable blocker
    assert.equal(goldberg.preparePolicy({ payloadReady: true, appid: "837470", standaloneApi: true, active: true }).mode, "already");
    const repairPol = goldberg.preparePolicy({ payloadReady: true, appid: "999999", standaloneApi: true, active: true, appidMismatch: true });
    assert.equal(repairPol.mode, "repair");
    assert.equal(repairPol.canPrepare, true);
    assert.equal(repairPol.blockers.length, 0);

    goldberg.writeSteamSettings({
      gameDir,
      appid: "837470",
      achievements: [{ apiName: "GOOSE_1", name: "Goose 1", description: "d", hidden: false }],
      update: true,
    });
    // detectEmulator sees steam_settings -> goldberg with the right appid -> card shows Active · Goldberg
    const det = ach.detectEmulator(gameDir, []);
    assert.equal(det && det.emulator, "goldberg");
    assert.equal(det.appid, "837470");
    assert.equal(ach.emulatorInfo(det.emulator).supported, true);

    // rollback of a failed run removes the newly created DLL
    goldberg.rollbackPrepare(res.rollback);
    assert.equal(fs.existsSync(path.join(gameDir, "steam_api64.dll")), false);
    goldberg.restoreBackup(gameDir);
    assert.equal(fs.existsSync(path.join(gameDir, "steam_api64.dll")), false);
    assert.equal(goldberg.hasBackup(gameDir), false);
    assert.equal(ach.detectEmulator(gameDir, []), null);

    // fresh install then Restore removes steam_api64.dll (existed:false) and leaves Untitled.exe untouched
    goldberg.installSteamApi({ gameDir, exeName: "Untitled.exe", appid: "837470", gameId: "g1", previous: prev });
    goldberg.writeSteamSettings({ gameDir, appid: "837470", achievements: [{ api_name: "A" }], update: true });
    assert.equal(fs.existsSync(path.join(gameDir, "steam_api64.dll")), true);
    const restored = goldberg.restoreBackup(gameDir);
    assert.ok(restored);
    assert.equal(fs.existsSync(path.join(gameDir, "steam_api64.dll")), false);
    assert.equal(fs.existsSync(path.join(gameDir, "steam_settings", "steam_interfaces.txt")), false);
    assert.equal(goldberg.standaloneApiInstalled(gameDir), false);
    assert.equal(fs.existsSync(exePath), true);

    // legacy manifest (no standaloneApi flag, files has steam_api64.dll, no ColdClientLoader.ini) recognized
    const legDir = path.join(dir, "legacy");
    fs.mkdirSync(legDir);
    fs.writeFileSync(path.join(legDir, "Game.exe"), "MZ");
    goldberg.installSteamApi({ gameDir: legDir, exeName: "Game.exe", appid: "555", gameId: "g9" });
    const mfPath = path.join(goldberg.backupRoot(legDir), "manifest.json");
    const mf = JSON.parse(fs.readFileSync(mfPath, "utf8"));
    delete mf.standaloneApi;
    fs.writeFileSync(mfPath, JSON.stringify(mf, null, 2));
    assert.equal(goldberg.standaloneApiInstalled(legDir), true, "legacy standalone manifest recognized");
    // reinstalling/repairing upgrades manifest flag on disk even when no new files added
    goldberg.installSteamApi({ gameDir: legDir, exeName: "Game.exe", appid: "556", gameId: "g9" });
    assert.equal(JSON.parse(fs.readFileSync(mfPath, "utf8")).standaloneApi, true);
    // a loader manifest never mistaken for standalone
    const ldDir = path.join(dir, "loader-man");
    fs.mkdirSync(ldDir);
    fs.writeFileSync(path.join(ldDir, "Game.exe"), "MZ");
    fs.writeFileSync(path.join(ldDir, "ColdClientLoader.ini"), "[SteamClient]\n");
    goldberg.installSteamApi({ gameDir: ldDir, exeName: "Game.exe", appid: "557" });
    const lm = JSON.parse(fs.readFileSync(path.join(goldberg.backupRoot(ldDir), "manifest.json"), "utf8"));
    lm.files.push({ path: "ColdClientLoader.ini", existed: true });
    lm.standaloneApi = false;
    fs.writeFileSync(path.join(goldberg.backupRoot(ldDir), "manifest.json"), JSON.stringify(lm));
    assert.equal(goldberg.standaloneApiInstalled(ldDir), false);

    // x86 target gets steam_api.dll
    const x86Dir = path.join(dir, "x86game");
    fs.mkdirSync(x86Dir);
    const x86Exe = path.join(x86Dir, "Game32.exe");
    makePe(x86Exe, 0x14c);
    assert.equal(goldberg.steamApiFileForExe(x86Exe), "steam_api.dll");
    goldberg.installSteamApi({ gameDir: x86Dir, exeName: "Game32.exe", appid: "12345", gameId: "g2" });
    assert.equal(fs.existsSync(path.join(x86Dir, "steam_api.dll")), true);
    assert.equal(fs.existsSync(path.join(x86Dir, "steam_api64.dll")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("goldberg steam-api UE bridge replacement: installDir targetDir + manifest filesDir backup/restore", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gb-uebridge-"));
  const makePe = (p, machine) => {
    const b = Buffer.alloc(512);
    b.write("MZ", 0, "ascii");
    b.writeUInt32LE(0x80, 0x3c);
    b.write("PE\0\0", 0x80, "binary");
    b.writeUInt16LE(machine, 0x84);
    fs.writeFileSync(p, b);
  };
  try {
    const outer = path.join(dir, "GameWrapper");
    const inner = path.join(outer, "ProjectRoot");
    const exeDir = path.join(inner, "Project", "Binaries", "Win64");
    const winDir = path.join(inner, "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv139", "Win64");
    fs.mkdirSync(exeDir, { recursive: true });
    fs.mkdirSync(winDir, { recursive: true });
    fs.writeFileSync(path.join(winDir, "Galaxy64.dll"), "FAKE-GALAXY-SDK");
    const bridge = Buffer.from("ORIGINAL-GALAXY-BRIDGE-DLL-BYTES");
    fs.writeFileSync(path.join(winDir, "steam_api64.dll"), bridge);
    const exePath = path.join(exeDir, "Game-Win64-Shipping.exe");
    makePe(exePath, 0x8664);

    assert.equal(goldberg.resolveStandaloneSteamApiDir(exePath), winDir);

    // Replace bridge DLL in winDir while keeping manifest at exeDir
    const res = goldberg.installSteamApi({ gameDir: exeDir, installDir: winDir, exeName: "Game-Win64-Shipping.exe", appid: "536270", gameId: "u1", rollback: true, previous: { executable: exePath } });
    assert.equal(res.installDir, winDir);
    assert.equal(fs.readFileSync(path.join(winDir, "steam_api64.dll")).equals(bridge), false);
    assert.equal(fs.existsSync(path.join(exeDir, "steam_api64.dll")), false, "no stray DLL beside exe");
    assert.equal(fs.existsSync(path.join(winDir, "steam_settings", "steam_interfaces.txt")), true);
    goldberg.writeSteamSettings({ gameDir: exeDir, targetDir: winDir, appid: "536270", achievements: [{ api_name: "Ach_01" }], update: true });
    assert.ok(fs.existsSync(path.join(winDir, "steam_settings", "achievements.json")));
    assert.equal(fs.existsSync(path.join(exeDir, "steam_settings", "achievements.json")), false, "no stray steam_settings beside exe");

    // real identity so preserveIdentity writes configs.user.ini into winDir (targetDir), then rollback removes it
    const pfxId = path.join(dir, "pfx-id");
    const fltDir = path.join(pfxId, "drive_c", "users", "steamuser", "AppData", "Roaming", "FLT");
    fs.mkdirSync(fltDir, { recursive: true });
    fs.writeFileSync(path.join(fltDir, "steam_id.txt"), "76561198000000000\n");
    const pid = goldberg.preserveIdentity({ gameDir: exeDir, targetDir: winDir, prefix: pfxId });
    assert.ok(pid && pid.steamId);
    assert.ok(fs.existsSync(path.join(winDir, "steam_settings", "configs.user.ini")), "configs.user.ini written in targetDir");
    assert.equal(fs.existsSync(path.join(exeDir, "steam_settings", "configs.user.ini")), false);
    goldberg.rollbackPrepare(res.rollback);
    assert.equal(fs.readFileSync(path.join(winDir, "steam_api64.dll")).equals(bridge), true);
    assert.equal(fs.existsSync(path.join(winDir, "steam_settings", "configs.user.ini")), false, "rollback removes preserveIdentity configs.user.ini");

    // fresh install (no rollback snapshot) then Restore also restores bridge and removes steam_settings
    goldberg.installSteamApi({ gameDir: exeDir, installDir: winDir, exeName: "Game-Win64-Shipping.exe", appid: "536270", gameId: "u1" });
    goldberg.writeSteamSettings({ gameDir: exeDir, targetDir: winDir, appid: "536270", achievements: [{ api_name: "Ach_01" }], update: true });
    const manifestEntries = goldberg.readBackupManifest(exeDir).files;
    assert.ok(manifestEntries.some(e => e.path === "steam_api64.dll" && e.dir === winDir), "manifest records per-entry dir for targetDir files");
    assert.equal(goldberg.standaloneApiInstalled(exeDir), true);
    goldberg.restoreBackup(exeDir);
    assert.equal(fs.readFileSync(path.join(winDir, "steam_api64.dll")).equals(bridge), true, "original bridge DLL restored byte-identically");
    assert.deepEqual(fs.readdirSync(winDir).sort(), ["Galaxy64.dll", "steam_api64.dll"]);
    assert.equal(fs.existsSync(path.join(exeDir, "steam_api64.dll")), false);
    assert.equal(goldberg.standaloneApiInstalled(exeDir), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("goldberg recordBackup mixed target dirs: separate entries per directory never cross-overwrite on Restore", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gb-mixdir-"));
  try {
    const gameDir = path.join(dir, "Game", "Binaries", "Win64");
    const winDir = path.join(dir, "Game", "Engine", "Binaries", "ThirdParty", "Steamworks", "Steamv139", "Win64");
    fs.mkdirSync(gameDir, { recursive: true });
    fs.mkdirSync(winDir, { recursive: true });
    // 1) earlier standalone install beside exe -> backs up gameDir/steam_api64.dll (dir omitted)
    fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");
    const oldDll = Buffer.from("OLD-BESIDE-EXE-DLL");
    fs.writeFileSync(path.join(gameDir, "steam_api64.dll"), oldDll);
    goldberg.installSteamApi({ gameDir, exeName: "Game.exe", appid: "536270", gameId: "m1" });

    // 2) later standalone install into UE Steamworks dir -> must also back up winDir's bridge DLL
    const bridge = Buffer.from("UE-BRIDGE-DLL");
    fs.writeFileSync(path.join(winDir, "steam_api64.dll"), bridge);
    goldberg.installSteamApi({ gameDir, installDir: winDir, exeName: "Game.exe", appid: "536270", gameId: "m1" });
    const mf = goldberg.readBackupManifest(gameDir);
    const apiEntries = mf.files.filter(f => f.path === "steam_api64.dll");
    assert.equal(apiEntries.length, 2, "two distinct steam_api64.dll entries for two dirs");

    // Restore puts BOTH original files back in their own folders
    goldberg.restoreBackup(gameDir);
    assert.equal(fs.readFileSync(path.join(gameDir, "steam_api64.dll")).equals(oldDll), true);
    assert.equal(fs.readFileSync(path.join(winDir, "steam_api64.dll")).equals(bridge), true);
    assert.equal(fs.existsSync(path.join(gameDir, "steam_settings")), false);
    assert.equal(fs.existsSync(path.join(winDir, "steam_settings")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("goldberg legacy top-level filesDir manifest compatibility (manifestTargetDir + restore from root/files)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gb-legacyfd-"));
  try {
    const gameDir = path.join(dir, "Game");
    const winDir = path.join(dir, "Steamv139", "Win64");
    fs.mkdirSync(gameDir, { recursive: true });
    fs.mkdirSync(winDir, { recursive: true });
    const bridge = Buffer.from("LEGACY-FILES-DIR-BRIDGE");
    fs.writeFileSync(path.join(winDir, "steam_api64.dll"), Buffer.from("MODIFIED-DLL"));
    const root = goldberg.backupRoot(gameDir);
    fs.mkdirSync(path.join(root, "files", "steam_settings"), { recursive: true });
    fs.writeFileSync(path.join(root, "files", "steam_api64.dll"), bridge);
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify({
      version: 1,
      gameId: "leg1",
      filesDir: winDir,
      files: [{ path: "steam_api64.dll", existed: true }, { path: "steam_settings/steam_appid.txt", existed: false }],
    }));
    assert.equal(goldberg.manifestTargetDir(goldberg.readBackupManifest(gameDir)), winDir);
    // also append a gameDir entry with its own pre-existing DLL before Restore: must not clobber legacy root/files copy
    const exeOrig = Buffer.from("ORIGINAL-EXE-DIR-DLL");
    fs.writeFileSync(path.join(gameDir, "steam_api64.dll"), exeOrig);
    goldberg.recordBackup(gameDir, ["steam_api64.dll"], { targetDir: gameDir });
    fs.writeFileSync(path.join(gameDir, "steam_api64.dll"), Buffer.from("MODIFIED-EXE-DIR-OVERWRITE"));
    goldberg.restoreBackup(gameDir);
    assert.equal(fs.readFileSync(path.join(winDir, "steam_api64.dll")).equals(bridge), true, "legacy filesDir restored to winDir, not gameDir");
    assert.equal(fs.readFileSync(path.join(gameDir, "steam_api64.dll")).equals(exeOrig), true, "gameDir entry restored to its own original DLL");

    // intermediate-format manifest: entry.dir without entry.saved -> restores from hashed files-dirs/<sha12>/<rel>
    const win2 = path.join(dir, "intermediate-Steamv139", "Win64");
    fs.mkdirSync(win2, { recursive: true });
    fs.writeFileSync(path.join(win2, "steam_api64.dll"), Buffer.from("MODIFIED2"));
    const bridge2 = Buffer.from("HASHED-LEGACY-ORIGINAL");
    const hashPath = (rel, dirKey) => {
      const tag = require("crypto").createHash("sha1").update(String(dirKey)).digest("hex").slice(0, 12);
      return path.join(goldberg.backupRoot(gameDir), "files-dirs", tag, rel);
    };
    const hp = hashPath("steam_api64.dll", win2);
    fs.mkdirSync(path.dirname(hp), { recursive: true });
    fs.writeFileSync(hp, bridge2);
    fs.writeFileSync(path.join(goldberg.backupRoot(gameDir), "manifest.json"), JSON.stringify({
      version: 1,
      gameId: "mid1",
      files: [{ path: "steam_api64.dll", dir: win2, existed: true }],
    }));
    goldberg.restoreBackup(gameDir);
    assert.equal(fs.readFileSync(path.join(win2, "steam_api64.dll")).equals(bridge2), true, "entry.dir without saved restores from hashed files-dirs path");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("goldberg GDK online-fix Game Pass build: detected as GDK (not Steam onlinefix) and switch refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gb-gdk-"));
  try {
    const wingdk = path.join(dir, "Game", "Binaries", "WinGDK");
    fs.mkdirSync(wingdk, { recursive: true });
    fs.writeFileSync(path.join(dir, "Game", "MicrosoftGame.config"), "<Game/>");
    fs.writeFileSync(path.join(wingdk, "Game-WinGDK-Shipping.exe"), "MZ");
    fs.writeFileSync(path.join(wingdk, "OnlineFix64.dll"), "MZ-onlinefix");
    fs.writeFileSync(path.join(wingdk, "OnlineFix.ini"), "[Main]\nProductId=9NKV34XDW014\n\n[Hashes]\n0=abcdef\n");
    fs.writeFileSync(path.join(wingdk, "dlllist.txt"), "OnlineFix64.dll\n");

    assert.equal(goldberg.isGDKOnlineFixBuild(path.join(dir, "Game"), wingdk), true);

    // Steam OnlineFix (numeric RealAppId in Binaries/Win64) is NOT a GDK crack
    const steamDir = path.join(dir, "SteamGame", "Binaries", "Win64");
    fs.mkdirSync(steamDir, { recursive: true });
    fs.writeFileSync(path.join(steamDir, "OnlineFix64.dll"), "MZ");
    fs.writeFileSync(path.join(steamDir, "OnlineFix.ini"), "[Main]\nRealAppId=1623730\nAppId=1623730\n");
    assert.equal(goldberg.isGDKOnlineFixBuild(path.join(dir, "SteamGame"), steamDir), false);

    // lowercase filenames, quoted ProductId, lowercase microsoftgame.config (non-WinGDK folder path)
    const lcBin = path.join(dir, "lower-app", "Binaries", "CustomArch");
    fs.mkdirSync(lcBin, { recursive: true });
    fs.writeFileSync(path.join(dir, "lower-app", "microsoftgame.config"), "<Game/>");
    fs.writeFileSync(path.join(lcBin, "onlinefix64.dll"), "MZ");
    fs.writeFileSync(path.join(lcBin, "onlinefix.ini"), '[Main]\nProductId="9NKV34XDW014"\n');
    assert.equal(goldberg.isGDKOnlineFixBuild(path.join(dir, "lower-app"), lcBin), true);

    // quoted numeric RealAppId must still exclude from GDK detection
    fs.writeFileSync(path.join(lcBin, "onlinefix.ini"), '[Main]\nProductId="9NKV34XDW014"\nRealAppId="1623730"\n');
    assert.equal(goldberg.isGDKOnlineFixBuild(path.join(dir, "lower-app"), lcBin), false);

    fs.writeFileSync(path.join(lcBin, "onlinefix.ini"), '[Main]\nProductId="9NKV34XDW014"\nRealAppId=1623730 ; Steam AppId\n');
    assert.equal(goldberg.isGDKOnlineFixBuild(path.join(dir, "lower-app"), lcBin), false);

    // switch policy refuses fresh GDK switch, blocks UI, and emits clear blocker
    const blocks = goldberg.switchBlockers({ gdkOnlineFix: true });
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].code, "gdk-onlinefix-build");
    assert.ok(/Xbox Game Pass/.test(blocks[0].message));
    const pol = goldberg.preparePolicy({ payloadReady: true, appid: "1623730", gdkOnlineFix: true });
    assert.equal(pol.canPrepare, false);
    assert.ok(pol.switchBlockers.some(b => b.code === "gdk-onlinefix-build"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
