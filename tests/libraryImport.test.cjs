const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/library-import.js");

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function freshDb(t) {
  const dir = tmpDir(t, "msp-import-db-");
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  return db;
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function appManifest(appid, fields) {
  const body = Object.entries({ appid, ...fields })
    .map(([key, value]) => `\t"${key}"\t\t"${String(value).replace(/\\/g, "\\\\")}"`)
    .join("\n");
  return `"AppState"\n{\n${body}\n}\n`;
}

function libraryFoldersVdf(paths) {
  const entries = paths
    .map((dir, index) => `\t"${index}"\n\t{\n\t\t"path"\t\t"${dir}"\n\t}`)
    .join("\n");
  return `"libraryfolders"\n{\n${entries}\n}\n`;
}

function makeSteamTree(home) {
  const steam = path.join(home, ".local", "share", "Steam");
  const steamApps = path.join(steam, "steamapps");
  const lib2 = path.join(home, "Library2");
  const lib2Apps = path.join(lib2, "steamapps");

  fs.mkdirSync(path.join(steamApps, "common", "Brawlhalla"), { recursive: true });
  fs.mkdirSync(path.join(lib2Apps, "common", "Deadlock"), { recursive: true });
  writeFile(
    path.join(steam, "config", "libraryfolders.vdf"),
    libraryFoldersVdf([steam, lib2])
  );
  writeFile(
    path.join(steamApps, "appmanifest_291550.acf"),
    appManifest("291550", {
      name: "Brawlhalla",
      StateFlags: "4",
      installdir: "Brawlhalla",
      SizeOnDisk: "1593577385",
      LastPlayed: "1700000000",
    })
  );
  writeFile(
    path.join(steamApps, "appmanifest_1391110.acf"),
    appManifest("1391110", { name: "Steam Linux Runtime 2.0 (soldier)", StateFlags: "4", installdir: "Soldier" })
  );
  writeFile(
    path.join(steamApps, "appmanifest_228980.acf"),
    appManifest("228980", { name: "Steamworks Common Redistributables", StateFlags: "4", installdir: "Redist" })
  );
  writeFile(
    path.join(lib2Apps, "appmanifest_1422450.acf"),
    appManifest("1422450", {
      name: "Deadlock",
      StateFlags: "4",
      installdir: "Deadlock",
      SizeOnDisk: "39368005050",
    })
  );
  writeFile(
    path.join(lib2Apps, "appmanifest_2073850.acf"),
    appManifest("2073850", { name: "THE FINALS", StateFlags: "6", installdir: "THE FINALS" })
  );
  writeFile(
    path.join(lib2Apps, "appmanifest_1000.acf"),
    appManifest("1000", { name: "Some DLC", StateFlags: "4", installdir: "DLC", type: "dlc" })
  );
  writeFile(
    path.join(lib2Apps, "appmanifest_1001.acf"),
    appManifest("1001", { name: "Vanished Game", StateFlags: "4", installdir: "Vanished" })
  );
  return { steam, lib2, steamApps, lib2Apps };
}

function makeHeroicTree(home) {
  const dir = path.join(home, ".config", "heroic");
  const epicDir = path.join(home, "Games", "EpicGameOne");
  const gogWin = path.join(home, "Games", "GOGWin");
  const gogLin = path.join(home, "Games", "GOGLin");
  fs.mkdirSync(epicDir, { recursive: true });
  fs.mkdirSync(gogWin, { recursive: true });
  fs.mkdirSync(gogLin, { recursive: true });
  writeFile(path.join(epicDir, "EpicGameOne.exe"), "MZ");
  writeFile(path.join(gogWin, "gogwin.exe"), "MZ");
  writeFile(path.join(gogLin, "start.sh"), "#!/bin/sh\n");

  writeFile(
    path.join(dir, "legendaryConfig", "legendary", "installed.json"),
    JSON.stringify({
      EpicGameOne: {
        app_name: "EpicGameOne",
        title: "Epic Game One",
        install_path: epicDir,
        executable: "EpicGameOne.exe",
        is_dlc: false,
      },
      EpicDlc: {
        app_name: "EpicDlc",
        title: "Epic DLC",
        install_path: epicDir,
        executable: "dlc.exe",
        is_dlc: true,
      },
    })
  );
  writeFile(
    path.join(dir, "gog_store", "installed.json"),
    JSON.stringify({
      installed: [
        {
          appName: "gog_win",
          title: "GOG Windows Game",
          install_path: gogWin,
          executable: "gogwin.exe",
          platform: "windows",
        },
        {
          appName: "gog_lin",
          title: "GOG Linux Game",
          install_path: gogLin,
          executable: "start.sh",
          platform: "linux",
        },
      ],
    })
  );
  writeFile(
    path.join(dir, "config.json"),
    JSON.stringify({ games: { gog_win: { winePrefix: path.join(home, "HeroicPrefix") } } })
  );
  return { dir, epicDir, gogWin, gogLin };
}

function makeFolderTree(root) {
  writeFile(path.join(root, "Alpha Game", "AlphaGame.exe"), "MZ");
  writeFile(path.join(root, "Beta Game", "sub", "Beta.sh"), "#!/bin/sh\n");
  writeFile(path.join(root, "Gamma Game", "GameLauncher.exe"), "MZ");
  writeFile(path.join(root, "Gamma Game", "GammaGame.exe"), "MZ");
  writeFile(path.join(root, "Empty Game", "unins000.exe"), "MZ");
  writeFile(path.join(root, ".hidden", "Hidden.exe"), "MZ");
}

test("scanSteam finds installed games across libraries and skips support content", async t => {
  const home = tmpDir(t, "msp-steam-");
  const { steamApps, lib2Apps } = makeSteamTree(home);
  const scan = importer.scanSteam({ homedir: home, env: {} });
  assert.deepEqual(scan.scannedSources, ["steam"]);
  const names = scan.entries.map(entry => entry.name).sort();
  assert.deepEqual(names, ["Brawlhalla", "Deadlock", "THE FINALS", "Vanished Game"]);

  const brawl = scan.entries.find(entry => entry.name === "Brawlhalla");
  assert.equal(brawl.externalId, "291550");
  assert.equal(brawl.installPath, path.join(steamApps, "common", "Brawlhalla"));
  assert.equal(brawl.sizeBytes, 1593577385);
  assert.equal(brawl.lastPlayed, new Date(1700000000 * 1000).toISOString());
  assert.equal(brawl.installed, true);

  const finals = scan.entries.find(entry => entry.name === "THE FINALS");
  assert.equal(finals.installed, false, "StateFlags 6 has the installed bit (4) but the folder is missing");
  assert.equal(finals.installPath, path.join(lib2Apps, "common", "THE FINALS"));

  // support content, DLC and non-installed manifests are excluded
  assert.ok(!scan.entries.some(entry => /Steam Linux Runtime|Steamworks Common/.test(entry.name)));
  assert.ok(!scan.entries.some(entry => entry.name === "Some DLC"));
});

test("locateInstalledGame finds an installed copy by app id, title, launcher record or scan folder", async t => {
  const home = tmpDir(t, "msp-locate-");
  const { steamApps } = makeSteamTree(home);
  writeFile(path.join(steamApps, "common", "Brawlhalla", "Brawlhalla.exe"), "MZ");

  const byAppid = importer.locateInstalledGame({ appid: "291550", name: "Brawlhalla", homedir: home, env: {} });
  assert.equal(byAppid.found, true);
  assert.equal(byAppid.source, "steam");
  assert.equal(byAppid.appid, "291550");
  assert.equal(byAppid.installPath, path.join(steamApps, "common", "Brawlhalla"));
  assert.equal(byAppid.executable, path.join(steamApps, "common", "Brawlhalla", "Brawlhalla.exe"));
  assert.equal(byAppid.sizeBytes, 1593577385);
  assert.equal(byAppid.matchedBy, "appid");

  const byName = importer.locateInstalledGame({ name: "deadlock", homedir: home, env: {} });
  assert.equal(byName.found, true);
  assert.equal(byName.appid, "1422450");
  assert.equal(byName.matchedBy, "name");

  makeHeroicTree(home);
  const epic = importer.locateInstalledGame({ name: "Epic Game One", homedir: home, env: {} });
  assert.equal(epic.found, true);
  assert.equal(epic.source, "epic");
  assert.equal(epic.executable, path.join(home, "Games", "EpicGameOne", "EpicGameOne.exe"));

  const root = path.join(home, "Games", "Indie");
  writeFile(path.join(root, "Tiny Rogue", "tinyd.sh"), "#!/bin/sh\n");
  const folder = importer.locateInstalledGame({ name: "Tiny Rogue", roots: [root], homedir: home, env: {} });
  assert.equal(folder.found, true);
  assert.equal(folder.source, "folder");
  assert.equal(folder.executable, path.join(root, "Tiny Rogue", "tinyd.sh"));
  assert.equal(folder.windows, false);

  assert.deepEqual(importer.locateInstalledGame({ name: "No Such Game Anywhere", homedir: home, env: {} }), { found: false });

  // a manifest whose install folder is gone ("Vanished Game") is not an installed copy
  assert.deepEqual(importer.locateInstalledGame({ name: "Vanished Game", homedir: home, env: {} }), { found: false });

  // partial match only when both keys are long enough: "Brawl" finds Brawlhalla, a 2-letter name never does
  const partial = importer.locateInstalledGame({ name: "Brawlhalla Deluxe", homedir: home, env: {} });
  assert.equal(partial.found, true);
  assert.equal(partial.matchedBy, "partial");
  assert.equal(importer.locateInstalledGame({ name: "Do", homedir: home, env: {} }).found, false);

  // an empty payload does no scanning
  assert.deepEqual(importer.locateInstalledGame({ name: "", appid: "", homedir: home, env: {} }), { found: false });
});

test("scanSteam without a Steam install returns a warning and no sources", async t => {
  const home = tmpDir(t, "msp-steam-none-");
  const scan = importer.scanSteam({ homedir: home, env: {} });
  assert.equal(scan.entries.length, 0);
  assert.deepEqual(scan.scannedSources, []);
  assert.match(scan.warnings.join("\n"), /No Steam library was found/);
});

test("scanHeroic reads Epic + GOG installed lists and per-game prefixes", async t => {
  const home = tmpDir(t, "msp-heroic-");
  const { epicDir, gogWin, gogLin } = makeHeroicTree(home);
  const scan = importer.scanHeroic({ homedir: home });
  assert.deepEqual(scan.scannedSources, ["epic", "gog"]);
  const byId = new Map(scan.entries.map(entry => [`${entry.source}:${entry.externalId}`, entry]));
  assert.equal(byId.size, 3, "the Epic DLC is skipped");

  const epic = byId.get("epic:EpicGameOne");
  assert.equal(epic.name, "Epic Game One");
  assert.equal(epic.installPath, epicDir);
  assert.equal(epic.executable, path.join(epicDir, "EpicGameOne.exe"));
  assert.equal(epic.windows, true);
  assert.equal(epic.prefix, "", "no Heroic prefix configured and no guessed prefix folder");
  assert.equal(epic.installed, true);

  const win = byId.get("gog:gog_win");
  assert.equal(win.windows, true);
  assert.equal(win.installPath, gogWin);
  assert.equal(win.prefix, path.join(home, "HeroicPrefix"));

  const lin = byId.get("gog:gog_lin");
  assert.equal(lin.windows, false);
  assert.equal(lin.executable, path.join(gogLin, "start.sh"));
});

test("scanHeroic surfaces missing libraries without failing", async t => {
  const home = tmpDir(t, "msp-heroic-missing-");
  fs.mkdirSync(path.join(home, ".config", "heroic"), { recursive: true });
  const scan = importer.scanHeroic({ homedir: home });
  assert.equal(scan.entries.length, 0);
  assert.deepEqual(scan.scannedSources, []);
  assert.match(scan.warnings.join("\n"), /Heroic Epic library/);
  assert.match(scan.warnings.join("\n"), /Heroic GOG library/);
});

test("scanFolders picks one executable per game folder with heuristics", async t => {
  const root = path.join(tmpDir(t, "msp-folders-"), "games");
  makeFolderTree(root);
  const scan = importer.scanFolders({ roots: [root] });
  const byName = new Map(scan.entries.map(entry => [entry.name, entry]));
  assert.deepEqual([...byName.keys()].sort(), ["Alpha Game", "Beta Game", "Gamma Game"]);

  assert.equal(byName.get("Alpha Game").executable, path.join(root, "Alpha Game", "AlphaGame.exe"));
  assert.equal(byName.get("Alpha Game").windows, true);
  assert.equal(byName.get("Beta Game").executable, path.join(root, "Beta Game", "sub", "Beta.sh"));
  assert.equal(byName.get("Beta Game").windows, false);
  assert.equal(
    byName.get("Gamma Game").executable,
    path.join(root, "Gamma Game", "GammaGame.exe"),
    "the launcher helper is ignored"
  );
  assert.equal(byName.get("Alpha Game").externalId, path.join(root, "Alpha Game"));
  assert.ok(scan.warnings.some(warning => /Empty Game: no game executable/.test(warning)));
  assert.ok(!byName.has(".hidden"));
});

test("folder scan accepts Linux native builds (ELF without extension, .amd64) and skips non-ELF files", async t => {
  const root = path.join(tmpDir(t, "msp-linux-exe-"), "games");
  const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.from("elf-header-rest")]);
  writeFile(path.join(root, "Moonlit", "Moonlit"), elf);
  writeFile(path.join(root, "Moonlit", "readme.txt"), "hello");
  writeFile(path.join(root, "Starfall", "Starfall.amd64"), "suffix is enough");
  writeFile(path.join(root, "NotAGame", "NotAGame"), "plain text, not ELF");

  const scan = importer.scanFolders({ roots: [root] });
  const byName = new Map(scan.entries.map(entry => [entry.name, entry]));
  assert.equal(byName.get("Moonlit")?.executable, path.join(root, "Moonlit", "Moonlit"));
  assert.equal(byName.get("Moonlit")?.windows, false);
  assert.equal(byName.get("Starfall")?.executable, path.join(root, "Starfall", "Starfall.amd64"));
  assert.ok(!byName.has("NotAGame"), "an extensionless non-ELF file is not a game executable");
});

test("buildLaunchConfig maps sources onto runnable configs", async () => {
  const steam = importer.buildLaunchConfig({ source: "steam", externalId: "291550" });
  assert.equal(steam.runner, "steam");
  assert.equal(steam.executable, "steam://rungameid/291550");

  const epic = importer.buildLaunchConfig({
    source: "epic",
    externalId: "EpicGameOne",
    executable: "/games/EpicGameOne/EpicGameOne.exe",
    installPath: "/games/EpicGameOne",
    prefix: "/prefixes/EpicGameOne",
    windows: true,
  });
  assert.equal(epic.runner, "proton");
  assert.equal(epic.executable, "/games/EpicGameOne/EpicGameOne.exe");
  assert.equal(epic.workingDir, "/games/EpicGameOne");
  assert.equal(epic.prefix, "/prefixes/EpicGameOne");

  const linux = importer.buildLaunchConfig({
    source: "gog",
    externalId: "gog_lin",
    executable: "/games/GOGLin/start.sh",
    installPath: "/games/GOGLin",
    windows: false,
  });
  assert.equal(linux.runner, "native");
  assert.equal(linux.prefix, "");
});

test("import is idempotent, merges by name/path and keeps user launch configs", async t => {
  const home = tmpDir(t, "msp-import-");
  makeSteamTree(home);
  makeHeroicTree(home);
  const foldersRoot = path.join(home, "drmfree");
  makeFolderTree(foldersRoot);
  const db = freshDb(t);

  const steam = importer.scanSteam({ homedir: home, env: {} });
  const heroic = importer.scanHeroic({ homedir: home });
  const folders = importer.scanFolders({ roots: [foldersRoot] });
  const all = [...steam.entries, ...heroic.entries, ...folders.entries];

  const preview = importer.previewImport({ db, entries: all, scannedSources: ["steam", "epic", "gog", "folder"] });
  assert.equal(preview.total, 4 + 3 + 3);
  assert.equal(preview.newCount, 10);
  assert.equal(preview.linkedCount, 0);
  assert.equal(preview.existingCount, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 0, "preview writes nothing");

  const first = await importer.importEntries({ db, entries: all, library, scannedSources: ["steam", "epic", "gog", "folder"] });
  assert.equal(first.imported, 10);
  assert.equal(first.linked, 0);
  assert.equal(first.existing, 0);
  assert.equal(first.missing, 0);
  assert.equal(first.importedIds.length, 10, "new game ids are reported so the hub can mark them new");
  assert.equal(new Set(first.importedIds).size, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM external_entries").get().n, 10);

  const brawl = library.listGames(db, { q: "Brawlhalla" })[0];
  assert.equal(brawl.installed, true, "installed entry reports installed");
  const brawlDetail = library.getGame(db, brawl.id);
  assert.equal(brawlDetail.source, "Steam");
  assert.equal(brawlDetail.launchConfig.runner, "steam");
  assert.equal(brawlDetail.launchConfig.executable, "steam://rungameid/291550");
  assert.equal(brawlDetail.lastPlayedAt, new Date(1700000000 * 1000).toISOString());
  assert.deepEqual(brawlDetail.imported, {
    source: "steam",
    externalId: "291550",
    installPath: path.join(home, ".local", "share", "Steam", "steamapps", "common", "Brawlhalla"),
    installed: true,
    sizeBytes: 1593577385,
    lastPlayed: new Date(1700000000 * 1000).toISOString(),
    lastSeenAt: brawlDetail.imported.lastSeenAt,
  });
  assert.equal(brawlDetail.missing === undefined, true);

  const epic = library.listGames(db, { q: "Epic Game One" })[0];
  assert.equal(library.getGame(db, epic.id).launchConfig.runner, "proton");
  assert.equal(library.getGame(db, epic.id).source, "Epic Games");
  const gogLin = library.listGames(db, { q: "GOG Linux Game" })[0];
  assert.equal(library.getGame(db, gogLin.id).launchConfig.runner, "native");
  const alpha = library.listGames(db, { q: "Alpha Game" })[0];
  assert.equal(library.getGame(db, alpha.id).launchConfig.runner, "proton");
  assert.equal(library.getGame(db, alpha.id).source, "Folder scan");

  // re-scan: preview shows everything existing, import changes nothing
  const preview2 = importer.previewImport({ db, entries: all, scannedSources: ["steam", "epic", "gog", "folder"] });
  assert.equal(preview2.newCount, 0);
  assert.equal(preview2.existingCount, 10);
  assert.equal(preview2.missingCount, 0);
  const second = await importer.importEntries({ db, entries: all, library, scannedSources: ["steam", "epic", "gog", "folder"] });
  assert.equal(second.imported, 0);
  assert.deepEqual(second.importedIds, [], "re-import creates nothing new to mark");
  assert.equal(second.existing, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 10, "no duplicates on rescan");
});

test("merge rules: same name or install path links instead of duplicating", async t => {
  const home = tmpDir(t, "msp-merge-");
  const { lib2Apps } = makeSteamTree(home);
  const db = freshDb(t);

  // existing game with the same name the user already has (e.g. from the Playnite import)
  const existing = library.createGame(db, { name: "Deadlock", source: "" });
  // existing game found only by install path, with a user-set launch config
  const deadlockPath = path.join(lib2Apps, "common", "Deadlock");
  const custom = library.createGame(db, {
    name: "DL (custom name)",
    launchConfig: { runner: "native", executable: "/usr/bin/custom", workingDir: "x" },
  });
  db.prepare("UPDATE launch_configs SET working_dir = ? WHERE game_id = ?").run(deadlockPath, custom.id);

  const scan = importer.scanSteam({ homedir: home, env: {} });
  const deadlock = scan.entries.find(entry => entry.name === "Deadlock");
  assert.ok(deadlock);
  const preview = importer.previewImport({ db, entries: [deadlock], scannedSources: ["steam"] });
  assert.equal(preview.linkedCount, 1, "linked by name or path, not imported as new");
  assert.equal(preview.newCount, 0);

  // import with Deadlock's manifest present: the entry links to the path-matched game first
  const result = await importer.importEntries({ db, entries: [deadlock], library, scannedSources: ["steam"] });
  assert.equal(result.linked, 1);
  assert.equal(result.imported, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 2);
  const linkedGame = db.prepare("SELECT game_id FROM external_entries WHERE external_id = '1422450'").get().game_id;
  assert.equal(linkedGame, custom.id, "path match wins over name match");
  const customAfter = library.getGame(db, custom.id);
  assert.equal(customAfter.launchConfig.executable, "/usr/bin/custom", "user launch config is not overwritten");

  // a game with no launch config but the same name gets the config filled in
  const brawlScan = scan.entries.find(entry => entry.name === "Brawlhalla");
  const named = library.createGame(db, { name: "Brawlhalla" });
  assert.equal(named.id !== existing.id, true);
  const linkedNamed = await importer.importEntries({ db, entries: [brawlScan], library, scannedSources: ["steam"] });
  assert.equal(linkedNamed.linked, 1);
  const namedAfter = library.getGame(db, named.id);
  assert.equal(namedAfter.launchConfig.runner, "steam");
  assert.equal(namedAfter.source, "Steam");
});

test("a rescan flags vanished installs as missing and restores them", async t => {
  const home = tmpDir(t, "msp-missing-");
  const { steamApps, steam, lib2 } = makeSteamTree(home);
  const db = freshDb(t);
  const sources = ["steam"];

  const scan1 = importer.scanSteam({ homedir: home, env: {} });
  const first = await importer.importEntries({ db, entries: scan1.entries, library, scannedSources: sources });
  assert.equal(first.imported, 4);
  const deadlockRow = db
    .prepare("SELECT game_id FROM external_entries WHERE source = 'steam' AND external_id = '1422450'")
    .get();
  const deadlockId = deadlockRow.game_id;
  assert.equal(library.listGames(db).find(game => game.id === deadlockId).missing, false);

  // the Deadlock manifest disappears (folder deleted / library removed)
  fs.rmSync(path.join(lib2, "steamapps", "appmanifest_1422450.acf"));
  const scan2 = importer.scanSteam({ homedir: home, env: {} });
  const preview = importer.previewImport({ db, entries: scan2.entries, scannedSources: sources });
  assert.equal(preview.missingCount, 1);
  assert.deepEqual(preview.missingNames, ["1422450"]);
  const second = await importer.importEntries({ db, entries: scan2.entries, library, scannedSources: sources });
  assert.equal(second.missing, 1);
  assert.equal(second.existing, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 4, "the game is kept, not silently removed");

  const deadlock = library.getGame(db, deadlockId);
  assert.equal(deadlock.imported.installed, false);
  assert.equal(library.listGames(db).find(game => game.id === deadlockId).missing, true);
  assert.equal(library.listGames(db).find(game => game.id === deadlockId).installed, false, "vanished install reports not installed");

  // manifest comes back → installed again, no duplicate
  writeFile(
    path.join(lib2, "steamapps", "appmanifest_1422450.acf"),
    appManifest("1422450", { name: "Deadlock", StateFlags: "4", installdir: "Deadlock" })
  );
  const scan3 = importer.scanSteam({ homedir: home, env: {} });
  const third = await importer.importEntries({ db, entries: scan3.entries, library, scannedSources: sources });
  assert.equal(third.existing, 4);
  assert.equal(third.missing, 0);
  assert.equal(library.getGame(db, deadlockId).imported.installed, true);
  assert.equal(library.listGames(db).find(game => game.id === deadlockId).missing, false);
  assert.equal(library.listGames(db).find(game => game.id === deadlockId).installed, true, "restored install reports installed");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 4);
  void steam;
  void steamApps;
});

test("folder rescan: a moved game folder links to the same game and flags the old path", async t => {
  const root = path.join(tmpDir(t, "msp-move-"), "games");
  makeFolderTree(root);
  const db = freshDb(t);
  const scan1 = importer.scanFolders({ roots: [root] });
  const first = await importer.importEntries({ db, entries: scan1.entries, library, scannedSources: ["folder"] });
  assert.equal(first.imported, 3);

  // the game moves to a second root (same folder name, new path)
  const root2 = path.join(path.dirname(root), "games2");
  fs.mkdirSync(root2, { recursive: true });
  fs.renameSync(path.join(root, "Alpha Game"), path.join(root2, "Alpha Game"));
  const scan2 = importer.scanFolders({ roots: [root, root2] });
  const second = await importer.importEntries({ db, entries: scan2.entries, library, scannedSources: ["folder"] });
  assert.equal(second.missing, 1, "the old path is flagged missing");
  assert.equal(second.linked, 1, "the moved folder links to the existing game by name");
  assert.equal(second.imported, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 3, "no duplicate created");
  const alpha = library.listGames(db, { q: "Alpha Game" })[0];
  const detail = library.getGame(db, alpha.id);
  assert.equal(detail.imported.installPath, path.join(root2, "Alpha Game"), "the live path replaces the missing one");
  assert.equal(detail.imported.installed, true);
});

test("scanFolders: publisher folders split into games, single-game roots keep their name", async t => {
  const base = tmpDir(t, "msp-layouts-");
  // publisher layout: root/Publisher/Game/...
  const pubRoot = path.join(base, "lib");
  writeFile(path.join(pubRoot, "Publisher", "Game One", "GameOne.exe"), "MZ");
  writeFile(path.join(pubRoot, "Publisher", "Game Two", "GameTwo.exe"), "MZ");
  const pub = importer.scanFolders({ roots: [pubRoot] });
  assert.deepEqual(pub.entries.map(e => e.name).sort(), ["Game One", "Game Two"]);

  // the root itself is one game (exe directly inside)
  const single = path.join(base, "Solo Game");
  writeFile(path.join(single, "SoloGame.exe"), "MZ");
  writeFile(path.join(single, "content", "readme.txt"), "x");
  const solo = importer.scanFolders({ roots: [single] });
  assert.equal(solo.entries.length, 1);
  assert.equal(solo.entries[0].name, "Solo Game");
  assert.equal(solo.entries[0].installPath, single);

  // a single generic sub-folder (Game/bin/Game.exe) names the folder itself
  const generic = path.join(base, "Bin Game");
  writeFile(path.join(generic, "bin", "BinGame.exe"), "MZ");
  const bin = importer.scanFolders({ roots: [generic] });
  assert.equal(bin.entries.length, 1);
  assert.equal(bin.entries[0].name, "Bin Game");
  assert.equal(bin.entries[0].installPath, generic);

  // a root holding child games ignores a stray launcher script at the root
  const strayRoot = path.join(base, "stray");
  writeFile(path.join(strayRoot, "run.sh"), "#!/bin/sh\n");
  writeFile(path.join(strayRoot, "Real Game", "RealGame.exe"), "MZ");
  const stray = importer.scanFolders({ roots: [strayRoot] });
  assert.deepEqual(stray.entries.map(e => e.name), ["Real Game"]);
});

test("scanFolderCandidates rates folders, offers executables and skips library duplicates", async t => {
  const home = tmpDir(t, "msp-cand-home-");
  makeSteamTree(home); // Steam records: Brawlhalla 291550, Deadlock, THE FINALS, Vanished Game
  const root = path.join(tmpDir(t, "msp-cand-"), "games");
  // sure: folder name matches an installed Steam record (not in the library yet)
  writeFile(path.join(root, "Brawlhalla", "Brawlhalla.exe"), "MZ");
  // likely: embedded Steam App ID that no Steam record knows
  writeFile(path.join(root, "Mystery Game", "MysteryGame.exe"), "MZ");
  writeFile(path.join(root, "Mystery Game", "steam_appid.txt"), "9999990\n");
  // possible: names only, two executables to choose from
  writeFile(path.join(root, "Indie Thing", "IndieThing.exe"), "MZ");
  writeFile(path.join(root, "Indie Thing", "Extra Mode.exe"), "MZ");
  const db = freshDb(t);
  // already in the library by name → excluded from the scan entirely
  library.createGame(db, { name: "Known Game" });
  writeFile(path.join(root, "Known Game", "KnownGame.exe"), "MZ");

  const scan = importer.scanFolderCandidates({ db, roots: [root], homedir: home });
  assert.deepEqual(scan.groups.sure.map(g => g.name), ["Brawlhalla"]);
  assert.ok(scan.groups.sure[0].evidence.some(line => line.includes("Matches Steam library")));
  assert.deepEqual(scan.groups.likely.map(g => g.name), ["Mystery Game"]);
  assert.ok(scan.groups.likely[0].evidence.some(line => line.includes("Steam App ID 9999990 in steam_appid.txt")));
  const possible = scan.groups.possible.find(g => g.name === "Indie Thing");
  assert.ok(possible, "name-only folder lands in possible");
  assert.ok(possible.executables.length >= 2, "every executable is offered");
  // a library duplicate stays listed but flagged, so the UI can grey it out and lock its checkbox
  const known = scan.groups.possible.find(g => g.name === "Known Game");
  assert.ok(known, "library duplicate is still listed");
  assert.equal(known.inLibrary, true);
  assert.equal(known.inLibraryName, "Known Game");
  assert.equal(known.inLibraryElsewhere, false, "no known library folder → plain in-library note");
  assert.ok(scan.counts.alreadyInLibrary >= 1);
  assert.equal(scan.counts.found, scan.groups.sure.length + scan.groups.likely.length + scan.groups.possible.length);

  // import only the picked folder, with the executable the user chose
  const chosen = possible.executables.find(exe => exe.name === "Extra Mode.exe") || possible.executables[1];
  const summary = await importer.importFolderSelections({
    db,
    library,
    selections: [{ installPath: possible.installPath, name: possible.name, executable: chosen.path }],
  });
  assert.equal(summary.imported, 1);
  const saved = library.listGames(db, { q: "Indie Thing" })[0];
  const detail = library.getGame(db, saved.id);
  assert.equal(detail.installDir, possible.installPath, "import backfills installDir");
  assert.ok(
    detail.categories.some(cat => cat.name === "Store: 📦Folder Scan📦"),
    "folder imports land in the Folder Scan store"
  );
  assert.equal(detail.launchConfig.executable, chosen.path, "the picked executable wins");

  // a folder scan's embedded Steam App ID (carried by the selection) becomes a Steam link at import
  const mysteryPath = path.join(root, "Mystery Game");
  const mysterySummary = await importer.importFolderSelections({
    db,
    library,
    selections: [{ installPath: mysteryPath, name: "Mystery Game", executable: path.join(mysteryPath, "MysteryGame.exe"), appid: "9999990" }],
  });
  assert.equal(mysterySummary.imported, 1);
  const mystery = library.getGame(db, library.listGames(db, { q: "Mystery Game" })[0].id);
  assert.ok(mystery.links.some(l => l.url === "https://store.steampowered.com/app/9999990"), "scan appid becomes a Steam link");
  assert.deepEqual(mystery.steam, { appid: "9999990", source: "link" });

  // a Steam identity that only lives in the achievements data is still reported (and is not a link)
  const achOnly = library.createGame(db, { name: "Achievements Only" });
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run(`achievement_appid:${achOnly.id}`, "440");
  assert.deepEqual(library.getGame(db, achOnly.id).steam, { appid: "440", source: "achievements" });

  // a second scan shows the freshly imported game greyed out (already in the library, this folder)
  const again = importer.scanFolderCandidates({ db, roots: [root], homedir: home });
  const imported = [...again.groups.sure, ...again.groups.likely, ...again.groups.possible].find(g => g.name === "Indie Thing");
  assert.ok(imported && imported.inLibrary === true, "imported game is listed as already in library");
  assert.equal(imported.inLibraryElsewhere, false, "…from this same folder");
  assert.equal(imported.inLibraryPath, imported.installPath);
  assert.ok(again.counts.alreadyInLibrary >= 2);

  // a same-name game installed in another folder → "from another folder"
  const copyRoot = path.join(tmpDir(t, "msp-cand-copy-"), "games");
  const copyFolder = path.join(copyRoot, "Indie Thing");
  writeFile(path.join(copyFolder, "IndieThing.exe"), "MZ");
  const copyScan = importer.scanFolderCandidates({ db, roots: [copyRoot], homedir: home });
  const copyRow = copyScan.groups.possible.find(g => g.name === "Indie Thing");
  assert.ok(copyRow && copyRow.inLibrary === true);
  assert.equal(copyRow.inLibraryElsewhere, true, "another folder copy is flagged as elsewhere");

  // a root that IS a single game folder with the exe in bin/ keeps the folder name, not "bin"
  const binRoot = path.join(tmpDir(t, "msp-cand-bin-"), "Gadget");
  writeFile(path.join(binRoot, "bin", "Gadget.exe"), "MZ");
  const binScan = importer.scanFolderCandidates({ db, roots: [binRoot], homedir: home });
  const gadget = [...binScan.groups.sure, ...binScan.groups.likely, ...binScan.groups.possible].find(g => g.name === "Gadget");
  assert.ok(gadget, "bin/ sub-folder is attributed to the root game folder");
  assert.equal(gadget.installPath, binRoot);

  // import validates the renderer-supplied executable: outside the folder or not an exe is ignored
  const hackDb = freshDb(t);
  const hack = await importer.importFolderSelections({
    db: hackDb,
    library,
    selections: [{ installPath: binRoot, name: "  ", executable: "/bin/sh" }],
  });
  assert.equal(hack.imported, 1);
  const hackGame = library.listGames(hackDb, { q: "Gadget" })[0];
  const hackDetail = library.getGame(hackDb, hackGame.id);
  assert.equal(hackDetail.name, "Gadget", "blank name falls back to the folder name");
  assert.ok(hackDetail.launchConfig.executable.startsWith(binRoot + path.sep), "executable outside the install folder is rejected");
});

test("scanFolderCandidates skips junk folders and official launcher games", async t => {
  const home = tmpDir(t, "msp-junk-home-");
  makeSteamTree(home);
  const steamCommon = path.join(home, ".local", "share", "Steam", "steamapps", "common");
  writeFile(path.join(steamCommon, "Brawlhalla", "Brawlhalla.exe"), "MZ");
  const root = path.join(tmpDir(t, "msp-junk-scan-"), "drmfree");
  writeFile(path.join(root, "AC Black Flag", "ACBF.exe"), "MZ");
  writeFile(path.join(root, "AC Black Flag", "_CommonRedist", "DirectX", "DXSETUP.exe"), "MZ");
  writeFile(path.join(root, "AC Black Flag", "Redist", "vcredist_x64.exe"), "MZ");
  writeFile(path.join(root, "_CommonRedist", "DirectX", "DXSETUP.exe"), "MZ");
  const db = freshDb(t);
  const scan = importer.scanFolderCandidates({ db, roots: [root, steamCommon], homedir: home });
  const all = [...scan.groups.sure, ...scan.groups.likely, ...scan.groups.possible];
  const names = all.map(item => item.name);
  assert.deepEqual(names, ["AC Black Flag"]);
  assert.ok(!names.some(name => /Redist|DirectX/i.test(name)), "junk folders never become games");
  assert.ok(scan.counts.officialSkipped >= 1, "games inside a Steam library folder are skipped");
  assert.ok(!names.includes("Brawlhalla"));
});

test("scanFolders skips junk folders and official launcher installs", async t => {
  const home = tmpDir(t, "msp-sf-home-");
  makeSteamTree(home);
  const steamCommon = path.join(home, ".local", "share", "Steam", "steamapps", "common");
  writeFile(path.join(steamCommon, "Brawlhalla", "Brawlhalla.exe"), "MZ");
  const root = path.join(tmpDir(t, "msp-sf-"), "lib");
  writeFile(path.join(root, "Game One", "GameOne.exe"), "MZ");
  writeFile(path.join(root, "Game One", "_CommonRedist", "DXSETUP.exe"), "MZ");
  writeFile(path.join(root, "_CommonRedist", "DXSETUP.exe"), "MZ");
  const db = freshDb(t);
  const scan = importer.scanFolders({ roots: [root, steamCommon], homedir: home, db });
  assert.deepEqual(scan.entries.map(entry => entry.name), ["Game One"]);
});

test("scanSource epic and gog filter the Heroic scanner to one store", async t => {
  const home = tmpDir(t, "msp-src-home-");
  makeHeroicTree(home);
  const epic = importer.scanSource("epic", { homedir: home });
  const gog = importer.scanSource("gog", { homedir: home });
  const heroic = importer.scanSource("heroic", { homedir: home });
  assert.ok(epic.entries.length > 0 && epic.entries.every(entry => entry.source === "epic"));
  assert.ok(gog.entries.length > 0 && gog.entries.every(entry => entry.source === "gog"));
  assert.ok(heroic.entries.some(entry => entry.source === "epic") && heroic.entries.some(entry => entry.source === "gog"));
});

test("importFolderSelections skips a folder with no executable and reports a warning", async t => {
  const db = freshDb(t);
  const empty = tmpDir(t, "msp-cand-empty-");
  const summary = await importer.importFolderSelections({ db, library, selections: [{ installPath: empty, name: "Empty" }] });
  assert.equal(summary.imported, 0);
  assert.ok(summary.warnings.length >= 1);
});

test("scanFolderCandidates collapses nested variant folders into one game (no cross-tier duplicates)", async t => {
  const home = tmpDir(t, "msp-dup-home-");
  makeSteamTree(home);
  const root = path.join(tmpDir(t, "msp-dup-"), "drmfree");
  // A game whose folder ships alternative launch dirs for the same exe name — one game, not two
  writeFile(path.join(root, "Phantom Clone", "steam", "PBZ.exe"), "MZ");
  writeFile(path.join(root, "Phantom Clone", "platform", "steam", "PBZ.exe"), "MZMZ");
  writeFile(path.join(root, "Phantom Clone", "platform", "steam", "steam_appid.txt"), "9990011\n");
  // Publisher layout: two different games with different exe names stay separate
  writeFile(path.join(root, "Publisher", "Alpha", "Alpha.exe"), "MZ");
  writeFile(path.join(root, "Publisher", "Beta", "Beta.exe"), "MZ");
  const db = freshDb(t);
  const scan = importer.scanFolderCandidates({ db, roots: [root], homedir: home });
  const all = [...scan.groups.sure, ...scan.groups.likely, ...scan.groups.possible];
  const names = all.map(item => item.name).sort();
  assert.deepEqual(names, ["Alpha", "Beta", "Phantom Clone"]);
  const phantom = all.find(item => item.name === "Phantom Clone");
  assert.equal(phantom.installPath, path.join(root, "Phantom Clone"));
  assert.equal(phantom.confidence, "likely", "embedded app id found anywhere in the folder");
  assert.equal(phantom.executables.length, 1, "same-named alternative copies collapse to one executable");
  assert.equal(
    phantom.executables[0].path,
    path.join(root, "Phantom Clone", "steam", "PBZ.exe"),
    "the highest-scoring copy (shallower when sizes tie) wins"
  );
  const phantomHits = all.filter(item => item.installPath.includes("Phantom Clone"));
  assert.equal(phantomHits.length, 1, "no duplicate entry across tiers");

  // Legacy folder scan shares the same collector
  const legacy = importer.scanFolders({ db, roots: [root], homedir: home });
  assert.deepEqual(legacy.entries.map(entry => entry.name).sort(), ["Alpha", "Beta", "Phantom Clone"]);
});

test("scanFolderCandidates keeps a game with direct exe + helper sub-folders as one entry", async t => {
  const home = tmpDir(t, "msp-helper-home-");
  makeSteamTree(home);
  const root = path.join(tmpDir(t, "msp-helper-"), "games");
  writeFile(path.join(root, "Game With Helpers", "tlou-ii.exe"), "MZMZMZ");
  writeFile(path.join(root, "Game With Helpers", "launcher.exe"), "MZMZ");
  writeFile(path.join(root, "Game With Helpers", "t2r-steam", "t2r-steam.exe"), "MZ");
  writeFile(path.join(root, "Game With Helpers", "t2r-steam", "steam_appid.txt"), "480\n");
  writeFile(path.join(root, "Game With Helpers", "t2r-maps", "matchd-replay.exe"), "MZ");
  const db = freshDb(t);
  const scan = importer.scanFolderCandidates({ db, roots: [root], homedir: home });
  const all = [...scan.groups.sure, ...scan.groups.likely, ...scan.groups.possible];
  assert.deepEqual(all.map(item => item.name), ["Game With Helpers"], "helper sub-folders are not separate games");
  const entry = all[0];
  assert.equal(entry.installPath, path.join(root, "Game With Helpers"));
  assert.ok(entry.executables.length >= 3, "every executable in the game folder is offered");
  assert.ok(!entry.evidence.some(line => line.includes("480")), "placeholder app id 480 is not evidence");
  assert.equal(entry.confidence, "possible", "app id 480 does not promote the tier");
});

test("executable scoring prefers the real game binary, penalises helpers and collapses duplicate names", async t => {
  const root = path.join(tmpDir(t, "msp-exe-score-"), "Phantom Blade Zero");
  writeFile(path.join(root, "PBZ.exe"), Buffer.alloc(200 * 1024));
  writeFile(path.join(root, "utils", "8za_v2.exe"), Buffer.alloc(120 * 1024));
  writeFile(path.join(root, "CheckEnv.exe"), Buffer.alloc(10));
  writeFile(path.join(root, "steam", "PBZ.exe"), Buffer.alloc(400 * 1024));
  writeFile(path.join(root, "ELDEN RING Adventure Guide.exe"), Buffer.alloc(500 * 1024));
  const exes = importer.collectExecutables(root, "Phantom Blade Zero");
  assert.equal(exes[0].name, "PBZ.exe", "the game binary is first");
  assert.equal(exes[0].path, path.join(root, "PBZ.exe"), "the exact-name shallower copy wins over nested copies");
  assert.equal(exes.filter(exe => exe.name.toLowerCase() === "pbz.exe").length, 1, "duplicate names collapse");
  assert.ok(exes.some(exe => exe.name === "8za_v2.exe"), "ordinary sibling exes stay available");
  const guide = exes.findIndex(exe => /guide/i.test(exe.name));
  const checkEnv = exes.findIndex(exe => exe.name === "CheckEnv.exe");
  assert.ok(guide > 0 && checkEnv > 0, "a big guide/helper exe is ranked behind the game binary");
});

test("scanFolderCandidates promotes folders with game-file evidence to likely", async t => {
  const home = tmpDir(t, "msp-mark-home-");
  const root = path.join(tmpDir(t, "msp-mark-"), "games");
  // no markers → stays possible
  writeFile(path.join(root, "No Steam Data", "Game.exe"), "MZ");
  // Unity runtime marker → likely with evidence
  writeFile(path.join(root, "Unity Game", "UnityGame.exe"), "MZ");
  writeFile(path.join(root, "Unity Game", "UnityPlayer.dll"), "MZ");
  // Unreal Engine content marker → likely with evidence
  writeFile(path.join(root, "Unreal Game", "Binaries", "Win64", "UnrealGame-Win64-Shipping.exe"), "MZ");
  writeFile(path.join(root, "Unreal Game", "Engine", "Build.version"), "MZ");
  const db = freshDb(t);
  const scan = importer.scanFolderCandidates({ db, roots: [root], homedir: home });
  const likely = new Map(scan.groups.likely.map(item => [item.name, item]));
  assert.ok(likely.has("Unity Game"));
  assert.ok(likely.get("Unity Game").evidence.some(line => /Game files: .*Unity runtime/.test(line)));
  assert.ok(likely.has("Unreal Game"));
  assert.ok(likely.get("Unreal Game").evidence.some(line => /Game files: .*Unreal Engine content/.test(line)));
  assert.deepEqual(scan.groups.possible.map(item => item.name), ["No Steam Data"]);
});

test("scanFolderCandidates dedupes symlinked roots by canonical path", async t => {
  const home = tmpDir(t, "msp-sym-home-");
  const root = path.join(tmpDir(t, "msp-sym-"), "games");
  writeFile(path.join(root, "Alpha", "Alpha.exe"), "MZ");
  const link = path.join(path.dirname(root), "games-link");
  try {
    fs.symlinkSync(root, link, "dir");
  } catch (error) {
    if (process.platform === "win32") return t.skip("directory symlinks need Windows developer mode");
    throw error;
  }
  const db = freshDb(t);
  const scan = importer.scanFolderCandidates({ db, roots: [root, link], homedir: home });
  const all = [...scan.groups.sure, ...scan.groups.likely, ...scan.groups.possible];
  assert.equal(all.length, 1, "the symlinked root is not scanned twice");
  assert.equal(scan.roots.length, 1);
});

test("scanEpicLocal reads the Epic Games Launcher journal and classic .item manifests", async t => {
  const home = tmpDir(t, "msp-epic-home-");
  const dataDir = path.join(home, ".local", "share", "com.epicgames.eglv2");
  const fortniteDir = path.join(home, "epic games", "Fortnite");
  const alphaDir = path.join(home, "epic games", "Alpha Game");
  fs.mkdirSync(fortniteDir, { recursive: true });
  fs.mkdirSync(alphaDir, { recursive: true });
  const journal = [
    JSON.stringify({ version: 1, writtenAt: "2026-12-18T01:50:52Z", entries: 3 }),
    JSON.stringify({
      installationId: "FORTNITE-ID",
      complete: false,
      dir: fortniteDir,
      platform: "Windows",
      namespace: "fn",
      itemId: "4fe75bbc5a674f4f9b356b5c90567da5",
      artifactId: "Fortnite",
      launchExecutable: "FortniteGame/Binaries/Win64/FortniteBootstrapper.exe",
    }),
    JSON.stringify({
      installationId: "FORTNITE-ID",
      complete: true,
      dir: fortniteDir,
      platform: "Windows",
      namespace: "fn",
      itemId: "4fe75bbc5a674f4f9b356b5c90567da5",
      artifactId: "Fortnite",
      launchExecutable: "FortniteGame/Binaries/Win64/FortniteBootstrapper.exe",
    }),
    JSON.stringify({
      // progress record for an in-flight update: must not erase the complete record above
      installationId: "FORTNITE-ID",
      complete: false,
      dir: fortniteDir,
      platform: "Windows",
      namespace: "fn",
      itemId: "4fe75bbc5a674f4f9b356b5c90567da5",
      artifactId: "Fortnite",
      launchExecutable: "FortniteGame/Binaries/Win64/FortniteBootstrapper.exe",
    }),
    JSON.stringify({
      installationId: "ALPHA-ID",
      complete: false,
      dir: alphaDir,
      platform: "Windows",
      namespace: "alpha",
      itemId: "aaa",
      artifactId: "AlphaGame",
      launchExecutable: "Alpha.exe",
    }),
    JSON.stringify({
      installationId: "UNSAFE-ID",
      complete: true,
      dir: alphaDir,
      platform: "Windows",
      namespace: "bad;$(id)",
      itemId: "aaa",
      artifactId: "Unsafe",
      launchExecutable: "Alpha.exe",
    }),
  ].join("\n");
  writeFile(path.join(dataDir, "installations.jsonl"), journal);

  // classic Playnite-style .item manifest (Windows Epic launcher in a Wine prefix)
  const manifests = path.join(home, "wineprefix", "drive_c", "ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests");
  const manifestDirGames = path.join(home, "Classic Games");
  const aliceDir = path.join(manifestDirGames, "Alice Madness Returns");
  fs.mkdirSync(aliceDir, { recursive: true });
  writeFile(
    path.join(manifests, "alice.item"),
    JSON.stringify({
      AppName: "alicemadnessreturns:123:AliceMadnessReturns",
      DisplayName: "Alice: Madness Returns",
      InstallLocation: aliceDir,
      LaunchExecutable: "Game/Binaries/Win64/Alice.exe",
      bIsIncompleteInstall: false,
    })
  );
  writeFile(
    path.join(manifests, "incomplete.item"),
    JSON.stringify({ AppName: "x:y:z", DisplayName: "Half Installed", InstallLocation: aliceDir, bIsIncompleteInstall: true })
  );
  const winGameDir = path.join(home, "wineprefix", "drive_c", "Program Files", "Windows Game");
  fs.mkdirSync(winGameDir, { recursive: true });
  writeFile(
    path.join(manifests, "windows.item"),
    JSON.stringify({
      AppName: "wingame:456:WindowsGame",
      DisplayName: "Windows Game",
      InstallLocation: "C:/Program Files/Windows Game",
      LaunchExecutable: "Binaries\\Win64\\WindowsGame.exe",
      bIsIncompleteInstall: false,
    })
  );

  const scan = importer.scanSource("epic", {
    homedir: home,
    env: {},
    epicManifestDirs: [manifests],
  });
  const byId = new Map(scan.entries.map(entry => [entry.externalId, entry]));
  assert.ok(byId.has("fn:4fe75bbc5a674f4f9b356b5c90567da5:Fortnite"), "latest complete EGL journal record is imported");
  assert.ok(!byId.has("alpha:aaa:AlphaGame"), "incomplete journal record is skipped");
  assert.ok(byId.has("alicemadnessreturns:123:AliceMadnessReturns"), "classic .item manifest is imported");
  assert.ok(!scan.entries.some(entry => entry.name === "Half Installed"), "bIsIncompleteInstall manifests are skipped");
  assert.ok(!scan.entries.some(entry => entry.externalId.includes("bad;")), "unsafe Epic ids are skipped");
  assert.ok(scan.warnings.some(text => /unsupported characters/.test(text)), "unsafe Epic id warns");
  const windowsGame = byId.get("wingame:456:WindowsGame");
  assert.ok(windowsGame, "Windows-path .item manifest resolves inside the Wine prefix");
  assert.equal(windowsGame.installPath, winGameDir);
  assert.equal(windowsGame.executable, path.join(winGameDir, "Binaries/Win64/WindowsGame.exe"), "Windows separators normalized");
  const fortnite = byId.get("fn:4fe75bbc5a674f4f9b356b5c90567da5:Fortnite");
  assert.equal(fortnite.name, "Fortnite");
  assert.equal(fortnite.provider, "egl");
  assert.equal(
    fortnite.launchUri,
    "com.epicgames.launcher://apps/fn:4fe75bbc5a674f4f9b356b5c90567da5:Fortnite?action=launch&silent=true"
  );
  assert.equal(fortnite.executable, path.join(fortniteDir, "FortniteGame/Binaries/Win64/FortniteBootstrapper.exe"));
  const classic = byId.get("alicemadnessreturns:123:AliceMadnessReturns");
  assert.equal(classic.name, "Alice: Madness Returns");
  assert.equal(classic.provider, "", "Wine-prefix manifests launch through Proton, not the Linux EGL deep link");
  assert.equal(classic.launchUri, "");
  const winePrefix = path.join(home, "wineprefix");
  assert.equal(classic.prefix, winePrefix, "the manifest's Wine prefix is reused");
  const classicConfig = importer.buildLaunchConfig(classic);
  assert.equal(classicConfig.runner, "proton");
  assert.equal(classicConfig.prefix, winePrefix);

  const config = importer.buildLaunchConfig(fortnite);
  assert.equal(config.runner, "command");
  assert.equal(config.executable, "xdg-open");
  assert.equal(config.args, fortnite.launchUri);
  assert.equal(config.workingDir, fortniteDir);
});

test("importEntries creates an Epic game that launches through the Epic deep link", async t => {
  const home = tmpDir(t, "msp-epic-import-");
  const dataDir = path.join(home, ".local", "share", "com.epicgames.eglv2");
  const gameDir = path.join(home, "epic games", "Control");
  fs.mkdirSync(gameDir, { recursive: true });
  writeFile(
    path.join(dataDir, "installations.jsonl"),
    [
      JSON.stringify({ version: 1 }),
      JSON.stringify({
        installationId: "CONTROL-ID",
        complete: true,
        dir: gameDir,
        platform: "Windows",
        namespace: "calluna",
        itemId: "4a5c9f0a4b0b4c1e8a4b6e0a4f6c9c1a",
        artifactId: "Control",
        launchExecutable: "Control.exe",
      }),
    ].join("\n")
  );
  const scan = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  const db = freshDb(t);
  const summary = await importer.importEntries({ db, entries: scan.entries, library, scannedSources: ["epic"] });
  assert.equal(summary.imported, 1);
  const game = library.getGame(db, summary.importedIds[0]);
  assert.equal(game.name, "Control");
  assert.equal(game.source, "Epic Games");
  assert.equal(game.installDir, gameDir);
  assert.equal(game.launchConfig.runner, "command");
  assert.equal(game.launchConfig.executable, "xdg-open");
  assert.equal(
    game.launchConfig.args,
    "com.epicgames.launcher://apps/calluna:4a5c9f0a4b0b4c1e8a4b6e0a4f6c9c1a:Control?action=launch&silent=true"
  );
  const link = db.prepare("SELECT source, external_id, installed FROM external_entries WHERE game_id = ?").get(game.id);
  assert.equal(link.source, "epic");
  assert.equal(link.external_id, "calluna:4a5c9f0a4b0b4c1e8a4b6e0a4f6c9c1a:Control");
  assert.equal(link.installed, 1);
  // a rescan after the folder disappears flags the linked entry missing (uninstalled)
  fs.rmSync(gameDir, { recursive: true, force: true });
  const empty = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  const again = await importer.importEntries({ db, entries: empty.entries, library, scannedSources: empty.scannedSources });
  assert.equal(again.missing, 1);
  assert.equal(db.prepare("SELECT installed FROM external_entries WHERE game_id = ?").get(game.id).installed, 0);
});

test("Epic scan treats an unreadable journal as unscanned but a header-only journal as a readable empty library", async t => {
  const home = tmpDir(t, "msp-epic-journal-");
  const dataDir = path.join(home, ".local", "share", "com.epicgames.eglv2");
  writeFile(path.join(dataDir, "installations.jsonl"), "not json at all\n{broken\n");
  const corrupt = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  assert.equal(corrupt.entries.length, 0);
  assert.ok(!corrupt.scannedSources.includes("epic"), "a corrupt journal must not flag every Epic game missing");

  writeFile(path.join(dataDir, "installations.jsonl"), JSON.stringify({ foo: 1 }) + "\n");
  const unrelated = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  assert.ok(!unrelated.scannedSources.includes("epic"), "unrelated JSON is not a readable Epic journal");

  writeFile(path.join(dataDir, "installations.jsonl"), JSON.stringify({ version: 1, writtenAt: "2026-12-18T01:50:52Z", entries: 0 }) + "\n");
  const empty = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  assert.equal(empty.entries.length, 0);
  assert.ok(empty.scannedSources.includes("epic"), "a readable empty journal is a valid scan");

  // corrupt EGL journal + readable Heroic Epic list: Heroic entries import, but EGL rows are not flagged missing
  makeHeroicTree(home);
  writeFile(path.join(dataDir, "installations.jsonl"), "not json\n");
  const mixed = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  assert.ok(mixed.entries.length > 0, "Heroic Epic entries still import");
  assert.ok(!mixed.scannedSources.includes("epic"), "readable Heroic does not mark an unreadable EGL journal as scanned");
});

test("linked Epic games get the EGL launch config when none exists; user edits survive later rescans", async t => {
  const home = tmpDir(t, "msp-epic-relink-");
  const gameDir = path.join(home, "Epic Games", "Relink Test");
  fs.mkdirSync(gameDir, { recursive: true });
  const entry = {
    source: "epic",
    externalId: "relink:abc:RelinkTest",
    name: "Relink Test",
    installPath: gameDir,
    executable: path.join(gameDir, "Relink.exe"),
    windows: true,
    installed: true,
    sizeBytes: null,
    lastPlayed: null,
    provider: "egl",
    launchUri: "com.epicgames.launcher://apps/relink:abc:RelinkTest?action=launch&silent=true",
  };
  const db = freshDb(t);
  const game = library.createGame(db, { name: "Relink Test", source: "Epic Games" });
  await importer.importEntries({ db, entries: [entry], library, scannedSources: ["epic"] });
  const linked = library.getGame(db, game.id);
  assert.equal(linked.installDir, gameDir);
  assert.equal(linked.launchConfig.runner, "command");
  assert.equal(linked.launchConfig.executable, "xdg-open");
  assert.equal(linked.launchConfig.args, entry.launchUri);

  library.updateGame(db, game.id, {
    launchConfig: { ...linked.launchConfig, args: `${entry.launchUri}&custom=hello%20world&x=a+b`, env: { CUSTOM_FLAG: "1" } },
  });
  await importer.importEntries({ db, entries: [entry], library, scannedSources: ["epic"] });
  const again = library.getGame(db, game.id);
  assert.equal(again.launchConfig.args, `${entry.launchUri}&custom=hello%20world&x=a+b`, "custom deep-link args survive verbatim");
  assert.equal(again.launchConfig.env.CUSTOM_FLAG, "1", "custom env survives a rescan");

  // Epic republishes a title under a new app path: the deep link follows, user args/env stay
  const newUri = "com.epicgames.launcher://apps/relink:new:RelinkTestV2?action=launch&silent=true";
  const preview = importer.previewImport({
    db,
    entries: [{ ...entry, externalId: "relink:new:RelinkTestV2", launchUri: newUri }],
    scannedSources: ["epic"],
  });
  assert.equal(preview.missingCount, 0, "preview agrees with the import about the superseded Epic link");
  await importer.importEntries({
    db,
    entries: [{ ...entry, externalId: "relink:new:RelinkTestV2", launchUri: newUri }],
    library,
    scannedSources: ["epic"],
  });
  const moved = library.getGame(db, game.id);
  assert.equal(moved.launchConfig.args, `${newUri}&custom=hello%20world&x=a+b`, "query encoding is preserved verbatim");
  assert.equal(moved.launchConfig.env.CUSTOM_FLAG, "1");
  const links = db.prepare("SELECT external_id, installed FROM external_entries WHERE game_id = ? AND source = 'epic'").all(game.id);
  assert.equal(links.length, 1, "the superseded Epic app link is dropped");
  assert.equal(links[0].installed, 1, "the game stays installed after an Epic republish");
});

test("a hand-tuned Proton launch config on a same-name Epic entry is left untouched", async t => {
  const home = tmpDir(t, "msp-epic-tuned-");
  const gameDir = path.join(home, "Epic Games", "Tuned Game");
  fs.mkdirSync(gameDir, { recursive: true });
  const exe = path.join(gameDir, "Tuned.exe");
  fs.writeFileSync(exe, "MZ");
  const db = freshDb(t);
  const game = library.createGame(db, {
    name: "Tuned Game",
    source: "Epic Games",
    installDir: gameDir,
    launchConfig: { runner: "proton", executable: exe, args: "--hand-tuned", workingDir: gameDir, env: { A: "1" }, prefix: "" },
  });
  await importer.importEntries({
    db,
    entries: [
      {
        source: "epic",
        externalId: "tuned:abc:TunedGame",
        name: "Tuned Game",
        installPath: gameDir,
        executable: exe,
        windows: true,
        installed: true,
        sizeBytes: null,
        lastPlayed: null,
        provider: "egl",
        launchUri: "com.epicgames.launcher://apps/tuned:abc:TunedGame?action=launch&silent=true",
      },
    ],
    library,
    scannedSources: ["epic"],
  });
  const after = library.getGame(db, game.id);
  assert.equal(after.launchConfig.runner, "proton");
  assert.equal(after.launchConfig.args, "--hand-tuned");
  assert.equal(after.installDir, gameDir);
});

test("EGL journal keeps the latest complete record per AppName when Epic issues a new installation id", async t => {
  const home = tmpDir(t, "msp-epic-reinstall-");
  const dataDir = path.join(home, ".local", "share", "com.epicgames.eglv2");
  const oldDir = path.join(home, "epic games", "Old Place");
  const newDir = path.join(home, "epic games", "Reinstalled Place");
  fs.mkdirSync(oldDir, { recursive: true });
  fs.mkdirSync(newDir, { recursive: true });
  writeFile(
    path.join(dataDir, "installations.jsonl"),
    [
      JSON.stringify({ version: 1 }),
      JSON.stringify({
        installationId: "OLD-ID",
        complete: true,
        dir: oldDir,
        namespace: "acme",
        itemId: "111",
        artifactId: "ReinstallGame",
        launchExecutable: "Game.exe",
      }),
      JSON.stringify({
        installationId: "NEW-ID",
        complete: true,
        dir: newDir,
        namespace: "acme",
        itemId: "111",
        artifactId: "ReinstallGame",
        launchExecutable: "Game.exe",
      }),
    ].join("\n")
  );
  const scan = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  const matching = scan.entries.filter(entry => entry.externalId === "acme:111:ReinstallGame");
  assert.equal(matching.length, 1, "one entry per AppName even with two installation ids");
  assert.equal(matching[0].installPath, newDir, "the newest complete record wins");
});

test("a corrupt Heroic installed.json does not let a valid EGL journal flag Heroic Epic games missing", async t => {
  const home = tmpDir(t, "msp-epic-heroic-corrupt-");
  const dataDir = path.join(home, ".local", "share", "com.epicgames.eglv2");
  writeFile(path.join(dataDir, "installations.jsonl"), JSON.stringify({ version: 1 }) + "\n");
  writeFile(path.join(home, ".config", "heroic", "legendaryConfig", "legendary", "installed.json"), "{broken");
  const scan = importer.scanSource("epic", { homedir: home, env: {}, epicManifestDirs: [] });
  assert.ok(scan.warnings.some(w => /Heroic Epic installed\.json:/.test(w)));
  assert.ok(!scan.scannedSources.includes("epic"), "epic rows are not flagged missing while Heroic's Epic file is unreadable");
});

test("manual edits and manual artwork are protected from automatic writers", async t => {
  const db = freshDb(t);
  const game = library.createGame(db, { name: "Manual Game" });
  library.updateGame(db, game.id, {
    description: "My own description",
    genres: ["Puzzle"],
    links: [{ kind: "other", label: "My site", url: "https://example.test/game" }],
  });
  // automatic metadata refresh may fill untouched fields but never touches manual ones
  const afterAuto = library.updateGame(
    db,
    game.id,
    {
      description: "Auto description",
      genres: ["Action"],
      links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/123" }],
      developer: "Auto Dev",
      version: "v9",
    },
    { automatic: true }
  );
  assert.equal(afterAuto.description, "My own description");
  assert.deepEqual(afterAuto.genres.map(g => g.name), ["Puzzle"]);
  assert.deepEqual(afterAuto.links.map(l => l.url), ["https://example.test/game"]);
  assert.equal(afterAuto.developer.name, "Auto Dev", "untouched fields still accept automatic metadata");
  assert.equal(afterAuto.version, "v9");
  assert.equal(afterAuto.manual.fields.description, true);
  assert.equal(afterAuto.manual.fields.developer, undefined);

  library.setMedia(db, game.id, "cover", "manual-cover.png");
  assert.equal(library.getGame(db, game.id).media.cover, "manual-cover.png");
  library.setMedia(db, game.id, "cover", "auto-cover.jpg", { automatic: true });
  assert.equal(library.getGame(db, game.id).media.cover, "manual-cover.png", "auto artwork never replaces a manual pick");
  library.clearMedia(db, game.id, "cover", { automatic: true });
  assert.equal(library.getGame(db, game.id).media.cover, "manual-cover.png", "auto cleanup never clears a manual pick");

  library.clearMedia(db, game.id, "cover");
  assert.equal(library.getGame(db, game.id).media.cover || null, null);
  assert.equal(library.getGame(db, game.id).manual.art.cover, "cleared");
  library.setMedia(db, game.id, "cover", "auto-refill.jpg", { automatic: true });
  assert.equal(library.getGame(db, game.id).media.cover || null, null, "auto artwork never refills a deliberately cleared cover");
});

test("automatic launcher import fill cannot overwrite a manually saved launch config", async t => {
  const db = freshDb(t);
  const game = library.createGame(db, { name: "Custom Launch" });
  library.updateGame(db, game.id, {
    launchConfig: { runner: "proton", executable: "/games/Custom.exe", args: "--mine", workingDir: "/games" },
  });
  assert.equal(library.getGame(db, game.id).manual.fields.launchConfig, true);
  library.updateGame(
    db,
    game.id,
    { launchConfig: { runner: "native", executable: "/other/other.exe", args: "" } },
    { automatic: true }
  );
  assert.equal(library.getGame(db, game.id).launchConfig.executable, "/games/Custom.exe");
});

test("replacing a manual field with metadata releases its manual lock", async t => {
  const db = freshDb(t);
  const game = library.createGame(db, { name: "Locked Game" });
  library.updateGame(db, game.id, { description: "Custom words", developer: "Custom Dev" });
  assert.equal(library.getGame(db, game.id).manual.fields.description, true);
  assert.equal(library.getGame(db, game.id).manual.fields.developer, true, "the other edited field stays locked");
  const next = library.updateGame(
    db,
    game.id,
    { description: "Fetched words" },
    { unlockFields: ["description"] }
  );
  assert.equal(next.description, "Fetched words");
  assert.equal(next.manual.fields.description, undefined, "replaced field is unlocked");
  assert.equal(next.manual.fields.developer, true, "field not selected in the review stays locked");
  const auto = library.updateGame(db, game.id, { description: "Auto refresh", developer: "Auto Dev" }, { automatic: true });
  assert.equal(auto.description, "Auto refresh", "auto metadata can maintain the released field again");
  assert.equal(auto.developer.name, "Custom Dev", "the still-locked field survives auto metadata");
});


test("unlockArt releases only the requested manual artwork kinds", async t => {
  const db = freshDb(t);
  const game = library.createGame(db, { name: "Art Lock" });
  library.setMedia(db, game.id, "cover", "custom-cover.png");
  library.setMedia(db, game.id, "background", "custom-bg.png");
  assert.equal(library.getGame(db, game.id).manual.art.cover, "set");
  const next = library.updateGame(db, game.id, {}, { unlockArt: ["cover"] });
  assert.equal(next.manual.art.cover, undefined);
  assert.equal(next.manual.art.background, "set", "unselected artwork kind stays locked");
  library.setMedia(db, game.id, "cover", "automatic-cover.jpg", { automatic: true });
  assert.equal(library.getGame(db, game.id).media.cover, "automatic-cover.jpg", "released artwork can be refetched");
});

test("scanFolderCandidates ignores relative launch paths deciding 'from another folder'", async t => {
  const home = tmpDir(t, "msp-cand-rel-home-");
  const root = path.join(tmpDir(t, "msp-cand-rel-"), "games");
  writeFile(path.join(root, "Rel Game", "RelGame.exe"), "MZ");
  const db = freshDb(t);
  library.createGame(db, {
    name: "Rel Game",
    launchConfig: { runner: "proton", executable: "RelGame.exe", args: "", workingDir: "bin", env: {}, prefix: "" },
  });
  const scan = importer.scanFolderCandidates({ db, roots: [root], homedir: home });
  const row = scan.groups.possible.find(g => g.name === "Rel Game");
  assert.ok(row && row.inLibrary === true, "duplicate listed");
  assert.equal(row.inLibraryElsewhere, false, "a relative working_dir is not a known folder");
  assert.equal(row.inLibraryPath, "", "no absolute folder recorded");
});

test("importFolderSelections addAnyway adds a separate Folder Scan copy and keeps the folder link", async t => {
  const db = freshDb(t);
  const root = path.join(tmpDir(t, "msp-anyway-"), "games");
  const folder = path.join(root, "Known Game");
  writeFile(path.join(folder, "KnownGame.exe"), "MZ");
  const elsewhere = path.join(root, "Elsewhere", "Known Game");
  const original = library.createGame(db, { name: "Known Game", installDir: elsewhere });
  const pick = extra => ({
    installPath: folder,
    name: "Known Game",
    executable: path.join(folder, "KnownGame.exe"),
    ...extra,
  });

  const first = await importer.importFolderSelections({ db, library, selections: [pick({ addAnyway: true })] });
  assert.equal(first.imported, 1, "addAnyway creates a new game");
  const games = library.listGames(db, { q: "Known Game" });
  assert.equal(games.length, 2, "original + duplicate row");
  const dup = games.find(item => item.id !== original.id);
  const detail = library.getGame(db, dup.id);
  assert.equal(detail.installDir, folder);
  assert.ok(
    detail.categories.some(cat => cat.name === "Store: 📦Folder Scan📦"),
    "the duplicate lives in the Folder Scan store"
  );
  assert.equal(library.getGame(db, original.id).installDir, elsewhere, "original entry untouched");
  const folderLink = () =>
    db.prepare("SELECT game_id FROM external_entries WHERE source = 'folder' AND external_id = ?").get(folder);
  assert.equal(folderLink().game_id, dup.id, "the folder link belongs to the duplicate when nothing owned it");

  // second run: the folder is now linked to the duplicate — a plain import does nothing, addAnyway
  // adds another row without re-pointing the existing folder link
  const plain = await importer.importFolderSelections({ db, library, selections: [pick()] });
  assert.equal(plain.imported, 0, "plain selection of the linked folder imports nothing");
  const second = await importer.importFolderSelections({ db, library, selections: [pick({ addAnyway: true })] });
  assert.equal(second.imported, 1, "another Add anyway row");
  assert.equal(library.listGames(db, { q: "Known Game" }).length, 3);
  assert.equal(folderLink().game_id, dup.id, "existing folder link stays on its game");
});

test("libraryImport: steamInstallStatus reads StateFlags across Steam libraries", async t => {
  const home = tmpDir(t, "msp-steam-status-");
  const steam = path.join(home, ".local", "share", "Steam");
  const steamApps = path.join(steam, "steamapps");
  const lib2 = path.join(home, "Library2");
  fs.mkdirSync(steamApps, { recursive: true });
  fs.mkdirSync(path.join(lib2, "steamapps"), { recursive: true });
  writeFile(path.join(steam, "config", "libraryfolders.vdf"), libraryFoldersVdf([steam, lib2]));
  const status = appid => importer.steamInstallStatus(appid, { homedir: home, steamRoots: [steam] });

  assert.equal(status("291550").state, "none", "no manifest → not installing");
  // manifest without flag 4 = queued / downloading / paused
  writeFile(path.join(steamApps, "appmanifest_291550.acf"), appManifest("291550", { name: "Brawlhalla", StateFlags: "1026", installdir: "Brawlhalla" }));
  assert.equal(status("291550").state, "installing");
  // the install moves to the second library: flag 4 = installed, with the install dir
  fs.rmSync(path.join(steamApps, "appmanifest_291550.acf"));
  writeFile(path.join(lib2, "steamapps", "appmanifest_291550.acf"), appManifest("291550", { name: "Brawlhalla", StateFlags: "4", installdir: "Brawlhalla" }));
  const done = status("291550");
  assert.equal(done.state, "installed");
  assert.equal(done.installDir, path.join(lib2, "steamapps", "common", "Brawlhalla"));
  assert.equal(status("not-an-appid").state, "none");
});
