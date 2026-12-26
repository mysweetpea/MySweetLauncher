/**
 * VG-01 RecompLauncher manifest + VG-14 Goldberg loader — pure module tests.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const recomp = require("../electron/modules/core/recomp.js");
const goldberg = require("../electron/modules/core/goldberg.js");

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-recomp-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const MANIFEST = {
  format: 1,
  name: "The Last of Us Remastered",
  repo: "ravencaio/tlou-remastered-pc",
  inputs: [
    { id: "game", formats: [{ type: "folder" }], check: { file: "eboot.bin", ids: ["CUSA00552"] } },
    { id: "update", role: "update", optional: true, formats: [{ type: "folder" }] },
  ],
  start: {
    program: ["TLOU Game.exe", "TLOU-Game"],
    args: ["--game={input:game}"],
    env: { TLOU_UPDATE: "{input:update}", TLOU_DATA: "{data}/tlou-user" },
  },
  saves: ["{data}/tlou-user/savedata"],
  folders: { saves: ["tlou-user/savedata"] },
  actions: [{ id: "clear-shaders", clear: "cache/CUSA00552" }],
  settings: [{ id: "output_res", choices: ["720", "1080"] }],
};

test("recomp manifest: normalize, chooseProgram, templates, validate", t => {
  const dir = tmp(t);
  const m = recomp.normalizeManifest(MANIFEST);
  assert.equal(m.name, "The Last of Us Remastered");
  assert.equal(m.inputs.length, 2);
  assert.equal(m.inputs[1].optional, true);
  assert.equal(m.start.program[1], "TLOU-Game");

  fs.writeFileSync(path.join(dir, "TLOU-Game"), "#!/bin/sh\n");
  assert.equal(recomp.chooseProgram(m, dir), "TLOU-Game");
  assert.equal(recomp.chooseProgram(m, path.join(dir, "elsewhere")), "TLOU-Game");

  const gameDir = path.join(dir, "CUSA00552");
  fs.mkdirSync(gameDir);
  fs.writeFileSync(path.join(gameDir, "eboot.bin"), "x");
  const ok = recomp.validateInput(gameDir, m.inputs[0]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.warnings, []);
  fs.mkdirSync(path.join(dir, "empty"));
  const bad = recomp.validateInput(path.join(dir, "empty"), m.inputs[0]);
  assert.equal(bad.ok, false);
  assert.match(bad.message, /eboot\.bin/);
  const missing = recomp.validateInput(path.join(dir, "nope"), m.inputs[0]);
  assert.match(missing.message, /Folder not found/);

  const cfg = recomp.buildLaunchConfig({
    manifest: m,
    folder: dir,
    inputs: { game: gameDir, update: "/x/patch" },
  });
  assert.equal(cfg.runner, "native");
  assert.equal(cfg.executable, path.join(dir, "TLOU-Game"));
  assert.equal(cfg.args, `--game=${gameDir}`);
  assert.equal(cfg.env.TLOU_UPDATE, "/x/patch");
  assert.equal(cfg.env.TLOU_DATA, `${dir}/tlou-user`);
  assert.equal(cfg.workingDir, dir);
});

test("recomp manifest: rejects bad format and unsafe program paths", t => {
  const dir = tmp(t);
  assert.throws(() => recomp.normalizeManifest({ format: 2 }), /Unsupported manifest format/);
  const m = recomp.normalizeManifest({ format: 1, name: "X", start: { program: ["../evil"] } });
  assert.throws(() => recomp.buildLaunchConfig({ manifest: m, folder: dir, inputs: {} }), /unsafe/);
  assert.equal(recomp.safeRelative("bin/game"), true);
  assert.equal(recomp.safeRelative("../game"), false);
  assert.equal(recomp.safeRelative("/abs"), false);
});

test("recomp github helpers: repo parsing, linux asset, digest", () => {
  assert.equal(recomp.parseRepo("https://github.com/Zelda64Recomp/Zelda64Recomp"), "Zelda64Recomp/Zelda64Recomp");
  assert.equal(recomp.parseRepo("a/b.git"), "a/b");
  assert.throws(() => recomp.parseRepo("not a repo"), /owner\/name/);
  const asset = recomp.pickLinuxAsset({
    assets: [
      { name: "Game-Windows.zip", size: 1, browser_download_url: "https://x/w.zip", digest: "sha256:" + "a".repeat(64) },
      { name: "Game-Linux-X64.zip", size: 2, browser_download_url: "https://x/l.zip", digest: "sha256:" + "b".repeat(64) },
    ],
  });
  assert.equal(asset.name, "Game-Linux-X64.zip");
  assert.equal(recomp.digestHex(asset.digest), "b".repeat(64));
  assert.equal(recomp.digestHex("md5:abc"), null);
  assert.equal(recomp.pickLinuxAsset({ assets: [{ name: "Game-Windows.zip" }] }), null);
});

test("goldberg: ini + prepare installs loader next to the exe", t => {
  const dir = tmp(t);
  const payload = path.join(dir, "payload");
  fs.mkdirSync(payload);
  for (const f of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) fs.writeFileSync(path.join(payload, f), "x");

  const gameDir = path.join(dir, "game");
  fs.mkdirSync(gameDir);
  fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");

  assert.equal(goldberg.payloadStatus(payload).ready, true);
  assert.equal(goldberg.payloadStatus(path.join(dir, "nope")).ready, false);

  const out = goldberg.prepare({ payload, gameDir, exeName: "Game.exe", args: "--fast", appid: "1234" });
  assert.equal(out.loader, path.join(gameDir, goldberg.LOADER));
  assert.ok(fs.existsSync(out.loader));
  const ini = fs.readFileSync(out.ini, "utf8");
  assert.match(ini, /Exe=Game\.exe/);
  assert.match(ini, /ExeCommandLine=--fast/);
  assert.match(ini, /AppId=1234/);
  assert.match(ini, /SteamClient64Dll=steamclient64\.dll/);
  assert.equal(goldberg.loaderInstalled(gameDir), true);
  assert.throws(() => goldberg.prepare({ payload, gameDir, exeName: "../Game.exe" }), /bare file name/);
  assert.throws(() => goldberg.prepare({ payload, gameDir, exeName: "missing.exe" }), /Executable not found/);

  // Goldberg steam_settings schema from the library's achievement definitions (and appid file)
  const written = goldberg.writeSteamSettings({
    gameDir,
    appid: "1593500",
    achievements: [
      { api_name: "ACH_ONE", name: "First", description: "Do a thing", hidden: 0 },
      { api_name: "ACH_TWO", name: "", description: "", hidden: 1 },
    ],
  });
  assert.equal(written.length, 2);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_settings", "steam_appid.txt"), "utf8").trim(), "1593500");
  const schema = JSON.parse(fs.readFileSync(path.join(gameDir, "steam_settings", "achievements.json"), "utf8"));
  assert.deepEqual(schema[0], {
    name: "ACH_ONE",
    displayName: "First",
    description: "Do a thing",
    hidden: 0,
    icon: "",
    icongray: "",
  });
  assert.equal(schema[1].displayName, "ACH_TWO");
  assert.equal(schema[1].hidden, 1);
  // existing files shipped by a game are never overwritten
  fs.writeFileSync(path.join(gameDir, "steam_settings", "achievements.json"), "[]");
  assert.deepEqual(goldberg.writeSteamSettings({ gameDir, appid: "1", achievements: [{ api_name: "X" }] }), []);
});

test("goldberg: bundled payload is found when <data>/goldberg is missing, data dir copy wins when present", t => {
  const dir = tmp(t);
  const bundled = goldberg.payloadDir(dir);
  assert.equal(bundled, path.resolve(__dirname, "../binaries/goldberg"));
  assert.equal(goldberg.payloadStatus(bundled).ready, true);
  for (const file of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) {
    assert.ok(fs.existsSync(path.join(bundled, file)), file);
  }
  const custom = path.join(dir, "goldberg");
  fs.mkdirSync(custom);
  for (const file of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) fs.writeFileSync(path.join(custom, file), "x");
  assert.equal(goldberg.payloadDir(dir), custom);
});

test("goldberg: prepare backs up overwritten emulator files and restore puts everything back", t => {
  const dir = tmp(t);
  const payload = path.join(dir, "payload");
  fs.mkdirSync(payload);
  for (const f of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) fs.writeFileSync(path.join(payload, f), `new-${f}`);

  const gameDir = path.join(dir, "game");
  fs.mkdirSync(gameDir);
  fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");
  // the release's previous emulator files that Goldberg will replace
  fs.writeFileSync(path.join(gameDir, "steamclient64.dll"), "old-flt-steamclient");
  fs.writeFileSync(path.join(gameDir, "steamclient.dll"), "old-steamclient");
  // an unrelated exe must never be touched or listed
  fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");

  const out = goldberg.prepare({
    payload,
    gameDir,
    exeName: "Game.exe",
    args: "-dx11",
    appid: "1593500",
    previous: { executable: path.join(gameDir, "Game.exe"), args: "-dx11", workingDir: gameDir },
  });
  assert.equal(out.backupDir, path.join(gameDir, "_msp-goldberg-backup"));
  assert.equal(goldberg.hasBackup(gameDir), true);
  assert.equal(fs.readFileSync(path.join(gameDir, "steamclient64.dll"), "utf8"), "new-steamclient64.dll");
  const manifest = goldberg.readBackupManifest(gameDir);
  const byPath = Object.fromEntries(manifest.files.map(f => [f.path, f.existed]));
  assert.equal(byPath["steamclient64.dll"], true);
  assert.equal(byPath["steamclient.dll"], true);
  assert.equal(byPath[goldberg.LOADER], false, "loader was new → restore deletes it");
  assert.equal(byPath["ColdClientLoader.ini"], false);
  assert.equal(byPath["Game.exe"], undefined);
  assert.equal(manifest.previous.executable, path.join(gameDir, "Game.exe"));
  assert.equal(
    fs.readFileSync(path.join(out.backupDir, "files", "steamclient64.dll"), "utf8"),
    "old-flt-steamclient"
  );

  // steam_settings files written afterwards are recorded too
  goldberg.writeSteamSettings({ gameDir, appid: "1593500", achievements: [{ api_name: "A", name: "A", description: "" }] });
  assert.ok(goldberg.readBackupManifest(gameDir).files.some(f => f.path === "steam_settings/achievements.json" && f.existed === false));
  assert.ok(fs.existsSync(path.join(gameDir, "ColdClientLoader.ini")));

  const restored = goldberg.restoreBackup(gameDir);
  assert.equal(restored.previous.executable, path.join(gameDir, "Game.exe"));
  assert.equal(fs.readFileSync(path.join(gameDir, "steamclient64.dll"), "utf8"), "old-flt-steamclient");
  assert.equal(fs.readFileSync(path.join(gameDir, "steamclient.dll"), "utf8"), "old-steamclient");
  assert.equal(fs.existsSync(path.join(gameDir, goldberg.LOADER)), false);
  assert.equal(fs.existsSync(path.join(gameDir, "ColdClientLoader.ini")), false);
  assert.equal(fs.existsSync(path.join(gameDir, "steam_settings")), false, "empty steam_settings removed");
  assert.equal(fs.existsSync(out.backupDir), false);
  assert.equal(goldberg.hasBackup(gameDir), false);
  assert.equal(goldberg.restoreBackup(gameDir), null, "second restore is a no-op");
  assert.equal(fs.readFileSync(path.join(gameDir, "Game.exe"), "utf8"), "MZ");

  // without previous emulator files, everything prepare creates is deleted on restore
  const clean = path.join(dir, "clean");
  fs.mkdirSync(clean);
  fs.writeFileSync(path.join(clean, "Game.exe"), "MZ");
  goldberg.prepare({ payload, gameDir: clean, exeName: "Game.exe", appid: "1" });
  const back = goldberg.restoreBackup(clean);
  assert.equal(back.restored, 0);
  assert.deepEqual(fs.readdirSync(clean), ["Game.exe"]);
});

test("goldberg: real Steam account fallback only when the prefix holds saves stamped with that account", t => {
  const dir = tmp(t);
  const home = path.join(dir, "home");
  const cfg = path.join(home, ".local/share/Steam/config");
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(
    path.join(cfg, "loginusers.vdf"),
    `"users"\n{\n\t"76561199128941518"\n\t{\n\t\t"AccountName"\t\t"alt"\n\t\t"AutoLogin"\t\t"0"\n\t\t"timestamp"\t\t"1796000000"\n\t}\n\t"76561198869613627"\n\t{\n\t\t"AccountName"\t\t"mainuser"\n\t\t"AutoLogin"\t\t"1"\n\t\t"timestamp"\t\t"1795000000"\n\t}\n}\n`
  );
  assert.deepEqual(goldberg.readSteamLoginIdentity(home), {
    steamId: "76561198869613627",
    accountName: "mainuser",
  });
  assert.equal(goldberg.readSteamLoginIdentity(path.join(dir, "nohome")), null);
  assert.equal(goldberg.steamAccountId("76561198869613627"), "909347899");

  const gameDir = path.join(dir, "game");
  fs.mkdirSync(gameDir);
  const prefix = path.join(dir, "prefix");
  const users = path.join(prefix, "drive_c/users/steamuser/Saved Games/Game");

  // bare prefix: no emulator identity and no Steam-account saves → nothing written
  assert.equal(goldberg.preserveIdentity({ gameDir, prefix, home }), null);
  assert.equal(fs.existsSync(path.join(prefix, "drive_c")), false);

  // saves under a different account id (e.g. an FLT/emulator id) → still not the real Steam account
  fs.mkdirSync(path.join(users, "1346358681"), { recursive: true });
  assert.equal(goldberg.prefixMatchesSteamAccount(prefix, "76561198869613627"), false);
  assert.equal(goldberg.preserveIdentity({ gameDir, prefix, home }), null);

  // saves stamped with the user's own Steam account id (32-bit folder) → fallback used
  fs.mkdirSync(path.join(users, "909347899"), { recursive: true });
  assert.equal(goldberg.prefixMatchesSteamAccount(prefix, "76561198869613627"), true);
  const preserved = goldberg.preserveIdentity({ gameDir, prefix, home });
  assert.equal(preserved.from, "steam");
  assert.equal(preserved.steamId, "76561198869613627");
  const gseFile = path.join(
    prefix,
    "drive_c/users/steamuser/AppData/Roaming/GSE Saves/settings/configs.user.ini"
  );
  const gse = fs.readFileSync(gseFile, "utf8");
  assert.match(gse, /account_steamid=76561198869613627/);
  assert.match(gse, /account_name=mainuser/);
  assert.equal(fs.existsSync(path.join(prefix, "pfx")), false, "no pfx dir invented — launch creates the pfx -> . link");

  // a real previous emulator identity still wins over the Steam account
  const fltDir = path.join(prefix, "drive_c/users/steamuser/AppData/Roaming/FLT");
  fs.mkdirSync(fltDir, { recursive: true });
  fs.writeFileSync(path.join(fltDir, "steam_id.txt"), "76561199306624409");
  const prev = goldberg.preserveIdentity({ gameDir, prefix, home });
  assert.equal(prev.from, "emulator");
  assert.equal(prev.steamId, "76561199306624409");

  // a SteamID64-named save folder (17 digits) also counts as a match
  const p64 = path.join(dir, "prefix64");
  fs.mkdirSync(path.join(p64, "drive_c/users/steamuser/Documents/My Game/76561198869613627"), { recursive: true });
  assert.equal(goldberg.prefixMatchesSteamAccount(p64, "76561198869613627"), true);
});

test("goldberg: TENOKE identity + original DLL swap + achievement carry-over", t => {
  const dir = tmp(t);
  const payload = path.join(dir, "payload");
  fs.mkdirSync(payload);
  for (const f of [goldberg.LOADER, ...goldberg.PAYLOAD_FILES]) fs.writeFileSync(path.join(payload, f), `new-${f}`);

  const gameDir = path.join(dir, "game");
  fs.mkdirSync(gameDir);
  fs.writeFileSync(path.join(gameDir, "Game.exe"), "MZ");
  fs.writeFileSync(
    path.join(gameDir, "tenoke.ini"),
    "[TENOKE]\r\nid = 4259190 # Kingdom Rush 6\r\nuser = \"AnkerGames\"\r\naccount = 0x1234\r\naccount_type = 1\r\n\r\n[ACHIEVEMENTS.DOC_IM_FROM_THE_FUTURE]\r\nname = DOC\r\n"
  );
  fs.writeFileSync(path.join(gameDir, "steam_api.dll"), "tenoke-emulator-dll");
  fs.writeFileSync(path.join(gameDir, "steam_api_o.dll"), "valve-original-dll");
  const prefix = path.join(dir, "prefix");
  fs.mkdirSync(prefix);

  // identity: TENOKE account 0x1234 (= 4660) → SteamID64 = 76561197960265728 + 4660
  assert.deepEqual(goldberg.readExistingIdentity({ gameDir, prefix }), {
    steamId: "76561197960270388",
    accountName: "AnkerGames",
  });
  // swap pending until prepare runs
  assert.equal(goldberg.tenokeSwapped(gameDir), false);
  assert.deepEqual(goldberg.tenokeDllSwaps(gameDir), [["steam_api.dll", "steam_api_o.dll"]]);

  // pre-Goldberg schema + TENOKE unlocks
  fs.mkdirSync(path.join(gameDir, "steam_settings"), { recursive: true });
  fs.writeFileSync(
    path.join(gameDir, "steam_settings", "achievements.json"),
    JSON.stringify([{ name: "DOC_IM_FROM_THE_FUTURE", displayName: "DOC, I'M FROM THE FUTURE", description: "", hidden: 0, icon: "", icongray: "" }])
  );
  fs.mkdirSync(path.join(gameDir, "SteamData"), { recursive: true });
  fs.writeFileSync(
    path.join(gameDir, "SteamData", "user_stats.ini"),
    '[STATS]\r\n\r\n[ACHIEVEMENTS]\r\n"doc_im_from_the_future" = {unlocked = true, time = 1792450884}\r\n'
  );

  const out = goldberg.prepare({
    payload,
    gameDir,
    exeName: "Game.exe",
    args: "",
    appid: "4259190",
    previous: { executable: path.join(gameDir, "Game.exe"), args: "", workingDir: "" },
  });
  assert.deepEqual(out.swapped, ["steam_api.dll"]);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_api.dll"), "utf8"), "valve-original-dll");
  assert.equal(goldberg.tenokeSwapped(gameDir), true);
  const manifest = goldberg.readBackupManifest(gameDir);
  assert.equal(manifest.files.find(f => f.path === "steam_api.dll").existed, true);
  assert.equal(
    fs.readFileSync(path.join(out.backupDir, "files", "steam_api.dll"), "utf8"),
    "tenoke-emulator-dll"
  );

  // seed TENOKE unlocks into Goldberg state (canonical schema name, original timestamp)
  const seeded = goldberg.seedFromTenoke({ gameDir, prefix, appid: "4259190" });
  assert.equal(seeded.seeded, 1);
  const stateFile = path.join(
    prefix,
    "drive_c/users/steamuser/AppData/Roaming/GSE Saves/4259190/achievements.json"
  );
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.deepEqual(state.DOC_IM_FROM_THE_FUTURE, { earned: true, earned_time: 1792450884 });
  assert.equal(goldberg.seedFromTenoke({ gameDir, prefix, appid: "4259190" }).seeded, 0, "idempotent");

  // restore puts TENOKE's own DLL back
  const restored = goldberg.restoreBackup(gameDir);
  assert.ok(restored);
  assert.equal(fs.readFileSync(path.join(gameDir, "steam_api.dll"), "utf8"), "tenoke-emulator-dll");
  assert.equal(goldberg.tenokeSwapped(gameDir), false);
});

test("goldberg: preserveIdentity carries the previous emulator's SteamID so saves keep loading", t => {
  const dir = tmp(t);
  const gameDir = path.join(dir, "game");
  fs.mkdirSync(gameDir);
  const prefix = path.join(dir, "prefix");
  const steamuser = path.join(prefix, "pfx", "drive_c", "users", "steamuser", "AppData", "Roaming");

  // FLT release identity: steam_id.txt + flt.ini UserName
  fs.mkdirSync(path.join(steamuser, "FLT"), { recursive: true });
  fs.writeFileSync(path.join(steamuser, "FLT", "steam_id.txt"), "76561199306624409");
  fs.writeFileSync(path.join(gameDir, "flt.ini"), "[GameSettings]\r\nAppId=1593500\r\nUserName=STEAMRIP\r\n");

  const preserved = goldberg.preserveIdentity({ gameDir, prefix });
  assert.equal(preserved.steamId, "76561199306624409");
  assert.equal(preserved.accountName, "STEAMRIP");
  const gse = fs.readFileSync(
    path.join(steamuser, "GSE Saves", "settings", "configs.user.ini"),
    "utf8"
  );
  assert.match(gse, /^\[user::general\]/m);
  assert.match(gse, /^account_steamid=76561199306624409$/m);
  assert.match(gse, /^account_name=STEAMRIP$/m);
  assert.match(fs.readFileSync(path.join(gameDir, "steam_settings", "configs.user.ini"), "utf8"), /account_steamid=76561199306624409/);

  // existing GSE/Goldberg config with a different random SteamID gets updated in place
  fs.writeFileSync(
    path.join(steamuser, "GSE Saves", "settings", "configs.user.ini"),
    "[user::general]\r\naccount_name=gse orca\r\naccount_steamid=76561199454662853\r\nlanguage=english\r\n"
  );
  goldberg.preserveIdentity({ gameDir, prefix });
  const updated = fs.readFileSync(path.join(steamuser, "GSE Saves", "settings", "configs.user.ini"), "utf8");
  assert.match(updated, /^account_steamid=76561199306624409$/m);
  assert.match(updated, /^account_name=STEAMRIP$/m);
  assert.match(updated, /^language=english$/m, "unrelated config keys untouched");

  // RUNE/CODEX steam_emu.ini AccountId (32-bit) converts to SteamID64; an existing Goldberg id is kept
  const runeDir = tmp(t);
  fs.writeFileSync(path.join(runeDir, "steam_emu.ini"), "[Settings]\nAppId=2424420\nAccountId=1346358681\nUserName=RUNE\n");
  const runePrefix = path.join(runeDir, "prefix");
  assert.deepEqual(goldberg.readExistingIdentity({ gameDir: runeDir, prefix: runePrefix }), {
    steamId: "76561199306624409",
    accountName: "RUNE",
  });
  const gseOnly = tmp(t);
  const gseDir = path.join(gseOnly, "game");
  fs.mkdirSync(gseDir);
  const gsePrefix = path.join(gseOnly, "prefix");
  fs.mkdirSync(path.join(gsePrefix, "pfx", "drive_c", "users", "steamuser", "AppData", "Roaming", "GSE Saves", "settings"), { recursive: true });
  fs.writeFileSync(
    path.join(gsePrefix, "pfx", "drive_c", "users", "steamuser", "AppData", "Roaming", "GSE Saves", "settings", "configs.user.ini"),
    "[user::general]\naccount_steamid=76561199454662853\naccount_name=keep\n"
  );
  assert.deepEqual(goldberg.readExistingIdentity({ gameDir: gseDir, prefix: gsePrefix }), {
    steamId: "76561199454662853",
    accountName: "keep",
  });
  assert.equal(goldberg.normalizeSteamId("0"), "");
  assert.equal(goldberg.normalizeSteamId("1346358681"), "76561199306624409");
});
