const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataHomes = require("../electron/modules/library/dataHomes");
const launch = require("../electron/modules/core/launch");
const prefixPaths = require("../electron/modules/core/prefixPaths");

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test("dataHomes: finds an Ascendara prefix by game title and sizes its saves", () => {
  const home = tmp("msp-homes-asc-");
  try {
    const root = path.join(home, ".ascendara", "compatdata", "God_of_War_Ragnarok");
    const save = path.join(
      root,
      "pfx",
      "drive_c",
      "users",
      "steamuser",
      "Saved Games",
      "God of War Ragnarök",
      "6144",
      "GOWRSAVE0"
    );
    write(save, Buffer.alloc(4096, 1));
    write(path.join(root, "pfx", "drive_c", "users", "Public", "Documents", "Steam", "RUNE", "2322010", "achievements.ini"), "[SteamAchievements]\nCount=0\n");

    const [candidates] = dataHomes.detectDataHomes([{ name: "God of War Ragnarok" }], { homedir: home });
    assert.equal(candidates.length, 1);
    const hit = candidates[0];
    assert.equal(hit.source, "ascendara");
    assert.equal(hit.launcher, "Ascendara");
    assert.equal(hit.match, "name");
    assert.equal(hit.path, root);
    assert.equal(hit.winePrefix, path.join(root, "pfx"));
    assert.equal(hit.hasData, true);
    assert.ok(hit.bytes >= 4096);
    assert.ok(hit.files >= 1);
    assert.equal(hit.gameName, "God of War Ragnarok");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: exact title match only — God of War is not offered God of War Ragnarok's prefix", () => {
  const home = tmp("msp-homes-exact-");
  try {
    write(
      path.join(home, ".ascendara", "compatdata", "God_of_War_Ragnarok", "pfx", "drive_c", "users", "steamuser", "Saved Games", "x", "a.sav"),
      "1234"
    );
    const [candidates] = dataHomes.detectDataHomes([{ name: "God of War" }], { homedir: home });
    assert.deepEqual(candidates, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: matches Lutris games by install folder and reads the prefix from the game yml", () => {
  const home = tmp("msp-homes-lutris-");
  try {
    const installDir = path.join(home, "install", "Dishonored2");
    fs.mkdirSync(installDir, { recursive: true });
    const prefix = path.join(home, "Games", "dishonored-2");
    write(path.join(prefix, "drive_c", "users", "steamuser", "Saved Games", "DISHONORED2", "slot1.sav"), Buffer.alloc(1024, 2));
    const configPath = path.join(home, ".config", "lutris", "games", "dishonored-2.yml");
    write(configPath, `game:\n  exe: drive_c/game.exe\nwine:\n  prefix: ${prefix}\n`);
    write(path.join(home, ".local", "share", "lutris", "pga.db"), "");

    const rows = [
      { name: "Dishonored 2", slug: "dishonored-2", directory: installDir, configpath: configPath, wineprefix: "" },
      { name: "Something Else", slug: "other", directory: "/nowhere", configpath: "", wineprefix: "" },
    ];
    const [candidates] = dataHomes.detectDataHomes([{ name: "Dishonored 2", installDir }], {
      homedir: home,
      queryLutris: () => rows,
    });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].source, "lutris");
    assert.equal(candidates[0].match, "install-dir");
    assert.equal(candidates[0].winePrefix, prefix);
    assert.equal(candidates[0].path, prefix);
    assert.ok(candidates[0].bytes >= 1024);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: matches a Steam compatdata prefix by app id (and from a store link)", () => {
  const home = tmp("msp-homes-steam-");
  try {
    const root = path.join(home, ".local", "share", "Steam", "steamapps", "compatdata", "2322010");
    write(path.join(root, "pfx", "drive_c", "users", "steamuser", "Saved Games", "save.dat"), "x");
    const [byAppid] = dataHomes.detectDataHomes([{ name: "God of War Ragnarok", appid: "2322010" }], { homedir: home });
    assert.equal(byAppid.filter(c => c.source === "steam").length, 1);
    assert.equal(byAppid[0].match, "appid");
    assert.equal(byAppid[0].path, root);
    assert.equal(byAppid[0].winePrefix, path.join(root, "pfx"));

    const [byLink] = dataHomes.detectDataHomes(
      [{ name: "God of War Ragnarok", links: "Steam | https://store.steampowered.com/app/2322010/" }],
      { homedir: home }
    );
    assert.equal(byLink[0].appid, "2322010");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: finds Heroic prefixes from its config and installed list", () => {
  const home = tmp("msp-homes-heroic-");
  try {
    const cfgDir = path.join(home, ".config", "heroic");
    fs.mkdirSync(cfgDir, { recursive: true });
    const prefixDir = path.join(home, "Games", "Heroic", "Prefixes");
    write(path.join(prefixDir, "EpicAppName", "drive_c", "users", "steamuser", "Saved Games", "s.sav"), "abcdef");
    write(
      path.join(cfgDir, "config.json"),
      JSON.stringify({ defaultSettings: { defaultWinePrefix: prefixDir } })
    );
    write(
      path.join(cfgDir, "legendaryConfig", "legendary", "installed.json"),
      JSON.stringify({ EpicAppName: { title: "Some Epic Game", install_path: "/games/some" } })
    );
    const [candidates] = dataHomes.detectDataHomes([{ name: "Some Epic Game" }], { homedir: home });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].source, "heroic");
    assert.equal(candidates[0].winePrefix, path.join(prefixDir, "EpicAppName"));
    assert.equal(candidates[0].installDir, "/games/some");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: Lutris real layout — configpath is a slug-timestamp id under <config>/games/<id>.yml", () => {
  const home = tmp("msp-homes-lutris-real-");
  try {
    const prefix = path.join(home, "Games", "dark-souls-3");
    write(path.join(prefix, "drive_c", "users", "steamuser", "Saved Games", "DS3", "slot.sav"), Buffer.alloc(2048, 4));
    write(
      path.join(home, ".config", "lutris", "games", "dark-souls-3-1791927968.yml"),
      `game:\n  exe: drive_c/Game/DS3.exe\nwine:\n  arch: win64\n  prefix: ${prefix}\n`
    );
    write(path.join(home, ".local", "share", "lutris", "pga.db"), "");
    const rows = [
      {
        name: "Dark Souls III",
        slug: "dark-souls-3",
        directory: path.join(home, "games-install", "dark-souls-3"),
        configpath: "dark-souls-3-1791927968",
        wineprefix: "",
      },
    ];
    // the install dir is not where the prefix lives; the yml is the only source of truth
    fs.mkdirSync(rows[0].directory, { recursive: true });
    const [candidates] = dataHomes.detectDataHomes([{ name: "Dark Souls III" }], {
      homedir: home,
      queryLutris: () => rows,
    });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].source, "lutris");
    assert.equal(candidates[0].launcher, "Lutris");
    assert.equal(candidates[0].winePrefix, prefix);
    assert.equal(candidates[0].match, "name");
    assert.equal(candidates[0].hasData, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: Heroic layout — prefix named after the title (special chars stripped) under Prefixes/default", () => {
  const home = tmp("msp-homes-heroic-title-");
  try {
    const cfgDir = path.join(home, ".config", "heroic");
    fs.mkdirSync(cfgDir, { recursive: true });
    const appKey = "98614687b212444c9ff0d42095f56cb3";
    write(
      path.join(cfgDir, "legendaryConfig", "legendary", "installed.json"),
      JSON.stringify({ [appKey]: { title: "Red Dead Redemption 2™", install_path: "/games/rdr2" } })
    );
    // Heroic names the folder after the sanitised title, not the Epic app key
    const prefix = path.join(home, "Games", "Heroic", "Prefixes", "default", "Red Dead Redemption 2");
    write(path.join(prefix, "pfx", "drive_c", "users", "steamuser", "Documents", "RDR2", "SRDR2", "save"), "data");
    const [candidates] = dataHomes.detectDataHomes([{ name: "Red Dead Redemption 2", installDir: "/games/rdr2" }], {
      homedir: home,
    });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].source, "heroic");
    assert.equal(candidates[0].winePrefix, path.join(prefix, "pfx"));
    assert.equal(candidates[0].match, "install-dir");
    assert.equal(candidates[0].hasData, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: Heroic shared prefix via GamesConfig, and a GOG game matched by title", () => {
  const home = tmp("msp-homes-heroic-shared-");
  try {
    const cfgDir = path.join(home, ".config", "heroic");
    fs.writeFileSync(path.join(home, ".keep"), "");
    write(path.join(cfgDir, "gog_store", "installed.json"), JSON.stringify({ installed: [] }));
    const shared = path.join(home, "Games", "Heroic", "Prefixes", "shared");
    write(path.join(shared, "pfx", "drive_c", "users", "steamuser", "Saved Games", "Cyberpunk 2077", "sav.dat"), "cp");
    write(path.join(cfgDir, "GamesConfig", "1234567890.json"), JSON.stringify({ "1234567890": { winePrefix: shared } }));
    write(path.join(cfgDir, "gog_store", "installed.json"), JSON.stringify({ installed: [{ appName: "1234567890", title: "Cyberpunk 2077" }] }));
    const [candidates] = dataHomes.detectDataHomes([{ name: "Cyberpunk 2077" }], { homedir: home });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].source, "heroic");
    assert.equal(candidates[0].winePrefix, path.join(shared, "pfx"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: generic prefixes from Bottles / ~/Games are offered too", () => {
  const home = tmp("msp-homes-generic-");
  try {
    const bottle = path.join(
      home,
      ".var",
      "app",
      "com.usebottles.bottles",
      "data",
      "bottles",
      "bottles",
      "God of War"
    );
    write(path.join(bottle, "drive_c", "users", "steamuser", "Saved Games", "God of War", "profile", "s"), "s");
    const orphans = path.join(home, "Games", "Hollow Knight");
    write(path.join(orphans, "drive_c", "users", "steamuser", "Saved Games", "Hollow Knight", "s"), "h");
    const [gow] = dataHomes.detectDataHomes([{ name: "God of War" }], { homedir: home });
    assert.equal(gow.length, 1);
    assert.equal(gow[0].source, "prefix");
    assert.equal(gow[0].launcher, "Bottles");
    assert.equal(gow[0].winePrefix, bottle);

    const [hk] = dataHomes.detectDataHomes([{ name: "Hollow Knight" }], { homedir: home });
    assert.equal(hk.length, 1);
    assert.equal(hk[0].launcher, "Wine prefix");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: one game can come from Ascendara, Lutris, Heroic and Steam at once", () => {
  const home = tmp("msp-homes-multi-");
  try {
    write(
      path.join(home, ".ascendara", "compatdata", "God_of_War_Ragnarok", "pfx", "drive_c", "users", "steamuser", "Saved Games", "GoW", "a.sav"),
      "a"
    );
    const lutrisPrefix = path.join(home, "Games", "god-of-war-ragnarok");
    write(path.join(lutrisPrefix, "drive_c", "users", "steamuser", "Saved Games", "GoW", "b.sav"), "b");
    write(
      path.join(home, ".config", "lutris", "games", "god-of-war-ragnarok-1791927968.yml"),
      `wine:\n  prefix: ${lutrisPrefix}\n`
    );
    write(path.join(home, ".local", "share", "lutris", "pga.db"), "");
    const cfgDir = path.join(home, ".config", "heroic");
    fs.mkdirSync(cfgDir, { recursive: true });
    write(
      path.join(cfgDir, "legendaryConfig", "legendary", "installed.json"),
      JSON.stringify({ heroicApp: { title: "God of War Ragnarök", install_path: "/games/gow" } })
    );
    write(
      path.join(home, "Games", "Heroic", "Prefixes", "default", "God of War Ragnarök", "pfx", "drive_c", "users", "steamuser", "Saved Games", "GoW", "c.sav"),
      "c"
    );
    const steam = path.join(home, ".local", "share", "Steam", "steamapps", "compatdata", "2322010");
    write(path.join(steam, "pfx", "drive_c", "users", "steamuser", "Saved Games", "GoW", "d.sav"), "d");
    const rows = [
      { name: "God of War Ragnarok", slug: "god-of-war-ragnarok", directory: "", configpath: "god-of-war-ragnarok-1791927968", wineprefix: "" },
    ];
    const [candidates] = dataHomes.detectDataHomes(
      [{ name: "God of War Ragnarok", appid: "2322010" }],
      { homedir: home, queryLutris: () => rows }
    );
    const bySource = Object.fromEntries(candidates.map(candidate => [candidate.launcher, candidate]));
    assert.deepEqual(Object.keys(bySource).sort(), ["Ascendara", "Heroic", "Lutris", "Steam"]);
    assert.equal(bySource.Steam.match, "appid");
    assert.equal(bySource.Ascendara.match, "name");
    assert.equal(bySource.Lutris.winePrefix, lutrisPrefix);
    assert.equal(bySource.Heroic.winePrefix, path.join(home, "Games", "Heroic", "Prefixes", "default", "God of War Ragnarök", "pfx"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dataHomes: never offers the game's own MySweetLauncher prefix as a source to copy from", () => {
  const home = tmp("msp-homes-own-");
  try {
    const gameId = "692eef3b-b1a7-487b-a37f-5a0f96a74578";
    write(
      path.join(home, ".local", "share", "MySweetLauncher", "prefixes", gameId, "drive_c", "users", "steamuser", "Saved Games", "save.dat"),
      "zz"
    );
    const [candidates] = dataHomes.detectDataHomes([{ name: "Untitled", gameId }], { homedir: home });
    assert.deepEqual(candidates, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("launch.resolveWinePrefix resolves compatdata roots, direct prefixes and unknown paths", () => {
  const root = tmp("msp-homes-resolve-");
  try {
    const compat = path.join(root, "God_of_War_Ragnarok");
    fs.mkdirSync(path.join(compat, "pfx", "drive_c"), { recursive: true });
    assert.equal(launch.resolveWinePrefix(compat), path.join(compat, "pfx"));

    const direct = path.join(root, "direct");
    fs.mkdirSync(path.join(direct, "drive_c"), { recursive: true });
    assert.equal(launch.resolveWinePrefix(direct), direct);

    // pfx -> . symlink layout (MySweetLauncher's own prefixes): drive_c at the root wins
    const own = path.join(root, "own");
    fs.mkdirSync(path.join(own, "drive_c"), { recursive: true });
    fs.symlinkSync(".", path.join(own, "pfx"));
    assert.equal(launch.resolveWinePrefix(own), own);
    assert.equal(prefixPaths.winePrefixFor(own), own);

    // a prefix folder that exists before drive_c is created still resolves to pfx/
    const fresh = path.join(root, "fresh-compatdata");
    fs.mkdirSync(path.join(fresh, "pfx"), { recursive: true });
    assert.equal(launch.resolveWinePrefix(fresh), path.join(fresh, "pfx"));
    assert.equal(prefixPaths.winePrefixFor(fresh), path.join(fresh, "pfx"));

    // plain folders are not prefixes
    const plain = path.join(root, "plain");
    fs.mkdirSync(plain, { recursive: true });
    assert.equal(prefixPaths.winePrefixFor(plain), "");

    const missing = path.join(root, "not-created-yet");
    assert.equal(launch.resolveWinePrefix(missing), missing);
    assert.equal(launch.resolveWinePrefix(""), "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("prefixPaths.driveCsOf dedupes the pfx -> . symlink layout to one drive_c", () => {
  const root = tmp("msp-homes-drivecs-");
  try {
    const own = path.join(root, "own");
    fs.mkdirSync(path.join(own, "drive_c"), { recursive: true });
    fs.symlinkSync(".", path.join(own, "pfx"));
    assert.deepEqual(prefixPaths.driveCsOf(own), [fs.realpathSync(path.join(own, "drive_c"))]);

    const compat = path.join(root, "compat");
    fs.mkdirSync(path.join(compat, "pfx", "drive_c"), { recursive: true });
    assert.deepEqual(prefixPaths.driveCsOf(compat), [fs.realpathSync(path.join(compat, "pfx", "drive_c"))]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
