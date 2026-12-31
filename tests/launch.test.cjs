const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const launch = require("../electron/modules/core/launch.js");

test("launch: resolveLaunchDirs resolves work dir and exe, strict mode skips commands and bare names", () => {
  const home = "/home/player";
  const plain = launch.resolveLaunchDirs({ executable: "~/Games/Game.exe", workingDir: "~/Games" }, { homedir: home });
  assert.deepEqual(plain, { workDir: "/home/player/Games", exePath: "/home/player/Games/Game.exe", exeDir: "/home/player/Games" });
  // installDir fills in when workingDir is empty; a relative exe resolves against it
  const viaInstall = launch.resolveLaunchDirs({ executable: "bin/run.sh", installDir: "/opt/game" }, { homedir: home, requireExePath: true });
  assert.equal(viaInstall.exePath, "/opt/game/bin/run.sh");
  assert.equal(viaInstall.exeDir, "/opt/game/bin");
  // strict mode: a bare file name needs a working dir and never falls back to the home folder
  assert.equal(launch.resolveLaunchDirs({ executable: "Game.exe" }, { homedir: home, requireExePath: true }).exePath, "");
  assert.equal(launch.resolveLaunchDirs({ executable: "Game.exe" }, { homedir: home }).exePath, "/home/player/Game.exe");
  assert.equal(
    launch.resolveLaunchDirs({ executable: "Game.exe", workingDir: "/games/x" }, { homedir: home, requireExePath: true }).exePath,
    "/games/x/Game.exe"
  );
  // strict mode: a command-runner shell line is never a path
  assert.equal(
    launch.resolveLaunchDirs({ executable: "xdg-open", workingDir: "/games/x", runner: "command" }, { homedir: home, requireExePath: true }).exePath,
    ""
  );
  assert.equal(launch.resolveLaunchDirs({}, { homedir: home }).exePath, "");
});

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function freshDb(t) {
  const dir = tmpDir(t, "msp-launch-test-");
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  return { db, dir };
}

function stubExecutable(dir, name = "game.sh", body = "#!/bin/sh\nexit 0\n") {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  fs.chmodSync(file, 0o755);
  return file;
}

function fakeProton(root, name, executable = true) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, "proton");
  fs.writeFileSync(script, "#!/bin/sh\nexit 0\n");
  if (executable) fs.chmodSync(script, 0o755);
  return dir;
}

test("splitArgs understands quotes and escapes", () => {
  assert.deepEqual(launch.splitArgs('--a "b c" \'d e\' f\\ g ""'), ["--a", "b c", "d e", "f g", ""]);
  assert.deepEqual(launch.splitArgs(""), []);
  assert.deepEqual(launch.splitArgs("  one   two  "), ["one", "two"]);
  assert.deepEqual(launch.splitArgs('--msg="hello \\"world\\""'), ['--msg=hello "world"']);
  assert.throws(() => launch.splitArgs('oops "unclosed'), /unclosed quote/);
});

test("buildLaunchPlan native builds command, args, cwd and env", t => {
  const dir = tmpDir(t, "msp-plan-");
  const stub = stubExecutable(dir, "game.sh");
  const game = {
    id: "g1",
    launchConfig: {
      runner: "native",
      executable: stub,
      args: '--fullscreen "window title"',
      workingDir: "",
      env: { MANGOHUD: "1", MSP_TEST_ENV: "hello world" },
      prefix: "",
    },
  };
  const plan = launch.buildLaunchPlan(game, { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } });
  assert.equal(plan.runner, "native");
  assert.equal(plan.command, stub);
  assert.deepEqual(plan.args, ["--fullscreen", "window title"]);
  assert.equal(plan.cwd, dir);
  assert.deepEqual(plan.env, { MANGOHUD: "1", MSP_TEST_ENV: "hello world" });
  assert.equal(plan.prefix, null);

  // working dir is honoured when it exists; relative executables resolve against it
  const sub = path.join(dir, "sub");
  fs.mkdirSync(sub);
  const rel = launch.buildLaunchPlan(
    { id: "g2", launchConfig: { runner: "native", executable: "../game.sh", workingDir: sub } },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } }
  );
  assert.equal(rel.command, stub);
  assert.equal(rel.cwd, sub);
});

test("buildLaunchPlan native errors honestly", t => {
  const dir = tmpDir(t, "msp-plan-err-");
  const options = { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } };
  assert.throws(
    () => launch.buildLaunchPlan({ id: "g", launchConfig: { runner: "native", executable: "" } }, options),
    /No executable set/
  );
  assert.throws(
    () => launch.buildLaunchPlan({ id: "g", launchConfig: { runner: "native", executable: path.join(dir, "nope") } }, options),
    /Executable not found/
  );
  const notExecutable = path.join(dir, "plain.txt");
  fs.writeFileSync(notExecutable, "hi");
  assert.throws(
    () => launch.buildLaunchPlan({ id: "g", launchConfig: { runner: "native", executable: notExecutable } }, options),
    /not runnable/
  );
  assert.throws(
    () => launch.buildLaunchPlan({ id: "g", launchConfig: { runner: "steam" } }, options),
    /No Steam game URL set/
  );
  assert.throws(
    () => launch.buildLaunchPlan({ id: "g", launchConfig: { runner: "emulator" } }, options),
    /No ROM file is recorded/
  );
});

test("buildLaunchPlan command runs through /bin/sh -c", t => {
  const dir = tmpDir(t, "msp-plan-cmd-");
  const plan = launch.buildLaunchPlan(
    {
      id: "g",
      launchConfig: { runner: "command", executable: "echo hello && sleep 0", args: "--flag 'two words'" },
    },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } }
  );
  assert.equal(plan.command, "/bin/sh");
  assert.equal(plan.args[0], "-c");
  assert.equal(plan.args[1], `echo hello && sleep 0 "--flag" "two words"`);
  assert.equal(plan.cwd, dir);
  assert.throws(
    () => launch.buildLaunchPlan({ id: "g", launchConfig: { runner: "command", executable: "" } }, { dataDir: dir, homedir: dir }),
    /No command set/
  );
  assert.throws(
    () =>
      launch.buildLaunchPlan(
        {
          id: "g",
          launchConfig: { runner: "command", executable: "xdg-open", args: "com.epicgames.launcher://apps/x" },
        },
        { dataDir: dir, homedir: dir, env: { PATH: "/nonexistent" }, cwd: dir }
      ),
    /xdg-open was not found/
  );
});

test("buildLaunchPlan proton uses the active game data set's prefix folder", t => {
  const dir = tmpDir(t, "msp-plan-proton-set-");
  const exe = path.join(dir, "game.exe");
  fs.writeFileSync(exe, "MZ");
  const protonDir = fakeProton(dir, "GE-Proton11-18-x86_64");
  const umu = stubExecutable(dir, "umu-run");
  const setDir = path.join(dir, "prefixes", "game-1--d2");
  const plan = launch.buildLaunchPlan(
    {
      id: "game-1",
      launchConfig: {
        runner: "proton",
        executable: exe,
        workingDir: "",
        env: {},
        prefix: "",
        prefixSets: {
          active: "d2",
          sets: [
            { id: "default", name: "Game data 1", dir: path.join(dir, "prefixes", "game-1") },
            { id: "d2", name: "Game data 2", dir: setDir },
          ],
        },
      },
    },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, protonDir, umuRun: umu }
  );
  assert.equal(plan.env.WINEPREFIX, setDir);
  assert.equal(plan.prefix, setDir);
});

test("buildLaunchPlan proton wires umu-run, PROTONPATH and the prefix", t => {
  const dir = tmpDir(t, "msp-plan-proton-");
  const exe = path.join(dir, "game.exe");
  fs.writeFileSync(exe, "MZ");
  const protonDir = fakeProton(dir, "GE-Proton11-18-x86_64");
  const umu = stubExecutable(dir, "umu-run");

  const plan = launch.buildLaunchPlan(
    {
      id: "game-1",
      launchConfig: { runner: "proton", executable: exe, args: "-dx11", workingDir: "", env: {}, prefix: "" },
    },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, protonDir, umuRun: umu }
  );
  assert.equal(plan.command, umu);
  assert.deepEqual(plan.args, ["Z:" + exe.replace(/\//g, "\\"), "-dx11"]);
  assert.equal(plan.env.PROTONPATH, protonDir);
  assert.equal(plan.env.GAMEID, "umu-default");
  assert.equal(plan.env.WINEPREFIX, path.join(dir, "prefixes", "game-1"));
  assert.equal(plan.prefix, path.join(dir, "prefixes", "game-1"));
  assert.equal(plan.cwd, dir);

  // PROTONPATH / GAMEID / prefix overrides via config
  const customPrefix = path.join(dir, "my-prefix");
  const customProton = fakeProton(dir, "MyProton");
  const custom = launch.buildLaunchPlan(
    {
      id: "game-1",
      launchConfig: {
        runner: "proton",
        executable: exe,
        prefix: customPrefix,
        env: { GAMEID: "mysweetlauncher", PROTONPATH: customProton },
      },
    },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, umuRun: umu }
  );
  assert.equal(custom.env.GAMEID, "mysweetlauncher");
  assert.equal(custom.env.PROTONPATH, customProton);
  assert.equal(custom.env.WINEPREFIX, customPrefix);
  // invalid PROTONPATH override is caught (no proton script there)
  assert.throws(
    () =>
      launch.buildLaunchPlan(
        {
          id: "g",
          launchConfig: { runner: "proton", executable: exe, env: { PROTONPATH: "/custom/proton" } },
        },
        { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, umuRun: umu }
      ),
    /no executable proton script/
  );
});

test("buildLaunchPlan proton reports missing pieces", t => {
  const dir = tmpDir(t, "msp-plan-proton-err-");
  const exe = path.join(dir, "game.exe");
  fs.writeFileSync(exe, "MZ");
  const protonDir = fakeProton(dir, "GE-Proton11-18-x86_64");
  const umu = stubExecutable(dir, "umu-run");
  const base = { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } };

  assert.throws(
    () =>
      launch.buildLaunchPlan(
        { id: "g", launchConfig: { runner: "proton", executable: exe } },
        { ...base, homedir: path.join(dir, "no-tools"), includeSystem: false, umuRun: umu }
      ),
    /No Proton build found/
  );
  assert.throws(
    () =>
      launch.buildLaunchPlan(
        { id: "g", launchConfig: { runner: "proton", executable: exe } },
        { dataDir: dir, homedir: dir, env: { PATH: "/nonexistent" }, protonDir }
      ),
    /umu-run was not found/
  );
  assert.throws(
    () =>
      launch.buildLaunchPlan(
        { id: "g", launchConfig: { runner: "proton", executable: path.join(dir, "missing.exe") } },
        { ...base, protonDir, umuRun: umu }
      ),
    /Executable not found/
  );
});

test("buildLaunchPlan steam opens steam://rungameid through steam or xdg-open", t => {
  const dir = tmpDir(t, "msp-plan-steam-");
  const fakeSteam = stubExecutable(dir, "steam");
  const options = { dataDir: dir, homedir: dir, env: { PATH: dir } };
  const game = { id: "s", launchConfig: { runner: "steam", executable: "steam://rungameid/291550" } };
  const plan = launch.buildLaunchPlan(game, options);
  assert.equal(plan.command, fakeSteam);
  assert.deepEqual(plan.args, ["steam://rungameid/291550"]);

  // a bare app id and an upper-case link both normalise to the same launch argument
  const bare = launch.buildLaunchPlan({ id: "s", launchConfig: { runner: "steam", executable: "730" } }, options);
  assert.deepEqual(bare.args, ["steam://rungameid/730"]);
  const upper = launch.buildLaunchPlan({ id: "s", launchConfig: { runner: "steam", executable: "STEAM://rungameid/730" } }, options);
  assert.deepEqual(upper.args, ["steam://rungameid/730"]);
  const storeUrl = launch.buildLaunchPlan(
    { id: "s", launchConfig: { runner: "steam", executable: "https://store.steampowered.com/app/730/CounterStrike_2/" } },
    options
  );
  assert.deepEqual(storeUrl.args, ["steam://rungameid/730"]);

  fs.rmSync(fakeSteam);
  const fakeOpen = stubExecutable(dir, "xdg-open");
  assert.equal(launch.buildLaunchPlan(game, options).command, fakeOpen);

  assert.throws(
    () => launch.buildLaunchPlan({ id: "s", launchConfig: { runner: "steam", executable: "https://example.com" } }, options),
    /steam:\/\/rungameid/
  );
  assert.throws(
    () => launch.buildLaunchPlan(game, { dataDir: dir, homedir: dir, env: { PATH: "/nonexistent" } }),
    /Neither steam nor xdg-open/
  );
});

test("buildLaunchPlan wine uses WINEPREFIX and the exe as first arg", t => {
  const dir = tmpDir(t, "msp-plan-wine-");
  const exe = path.join(dir, "game.exe");
  fs.writeFileSync(exe, "MZ");
  const plan = launch.buildLaunchPlan(
    { id: "w1", launchConfig: { runner: "wine", executable: exe, args: "--foo" } },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, winePath: "/usr/bin/wine" }
  );
  assert.equal(plan.command, "/usr/bin/wine");
  assert.deepEqual(plan.args, [exe, "--foo"]);
  assert.equal(plan.env.WINEPREFIX, path.join(dir, "prefixes", "w1"));
  assert.throws(
    () =>
      launch.buildLaunchPlan(
        { id: "w1", launchConfig: { runner: "wine", executable: exe } },
        { dataDir: dir, homedir: dir, env: { PATH: "/nonexistent" } }
      ),
    /wine was not found/
  );
});

test("an adopted compatdata prefix: proton keeps the root (umu -> Proton uses root/pfx); wine uses pfx", t => {
  const dir = tmpDir(t, "msp-launch-adopt-");
  const exe = path.join(dir, "game.exe");
  fs.writeFileSync(exe, "");
  const compat = path.join(dir, ".ascendara", "compatdata", "Some_Game");
  fs.mkdirSync(path.join(compat, "pfx", "drive_c"), { recursive: true });
  const game = { id: "g1", launchConfig: { runner: "proton", executable: exe, prefix: compat } };

  const proton = launch.buildLaunchPlan(game, {
    dataDir: dir,
    homedir: dir,
    env: { PATH: "/usr/bin" },
    umuRun: "/usr/bin/umu-run",
    protonDir: fakeProton(path.join(dir, "protons"), "GE-Proton11-18"),
  });
  assert.equal(proton.env.WINEPREFIX, compat);
  assert.equal(proton.prefix, compat);

  const wine = launch.buildLaunchPlan(
    { id: "g1", launchConfig: { runner: "wine", executable: exe, prefix: compat } },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, winePath: "/usr/bin/wine" }
  );
  assert.equal(wine.env.WINEPREFIX, path.join(compat, "pfx"));
  assert.equal(wine.prefix, path.join(compat, "pfx"));

  // a direct WINEPREFIX (drive_c at the root) gets pfx -> . so Proton reuses its saves
  const direct = path.join(dir, "lutris-prefix");
  fs.mkdirSync(path.join(direct, "drive_c"), { recursive: true });
  const directPlan = launch.buildLaunchPlan(
    { id: "g2", launchConfig: { runner: "proton", executable: exe, prefix: direct } },
    {
      dataDir: dir,
      homedir: dir,
      env: { PATH: "/usr/bin" },
      umuRun: "/usr/bin/umu-run",
      protonDir: fakeProton(path.join(dir, "protons"), "GE-Proton11-18"),
    }
  );
  assert.equal(directPlan.env.WINEPREFIX, direct);
  assert.equal(fs.readlinkSync(path.join(direct, "pfx")), ".");
});

test("wine runner resolves the pfx inside the game's own compatdata prefix (copied game data)", t => {
  const dir = tmpDir(t, "msp-launch-copy-default-");
  const exe = path.join(dir, "game.exe");
  fs.writeFileSync(exe, "");
  const pfx = path.join(dir, "prefixes", "gc", "pfx");
  fs.mkdirSync(path.join(pfx, "drive_c"), { recursive: true });
  const plan = launch.buildLaunchPlan(
    { id: "gc", launchConfig: { runner: "wine", executable: exe, prefix: "" } },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" }, winePath: "/usr/bin/wine" }
  );
  assert.equal(plan.env.WINEPREFIX, pfx);
  assert.equal(plan.prefix, pfx);
});

test("detectProtonDir prefers the newest GE-Proton, then CachyOS, then anything", t => {
  const home = tmpDir(t, "msp-proton-home-");
  const tools = path.join(home, ".local/share/Steam/compatibilitytools.d");
  fs.mkdirSync(tools, { recursive: true });

  fakeProton(tools, "GE-Proton10-4");
  const newest = fakeProton(tools, "GE-Proton11-18-x86_64");
  fakeProton(tools, "Proton-CachyOS Latest");
  const picked = launch.detectProtonDir({ homedir: home, includeSystem: false, env: {} });
  assert.equal(picked, newest);

  fs.rmSync(tools, { recursive: true, force: true });
  fakeProton(tools, "Proton-CachyOS Latest");
  assert.equal(launch.detectProtonDir({ homedir: home, includeSystem: false, env: {} }), path.join(tools, "Proton-CachyOS Latest"));

  fs.rmSync(tools, { recursive: true, force: true });
  const umu = fakeProton(tools, "UMU-Proton-11.0-2e-x86_64");
  assert.equal(launch.detectProtonDir({ homedir: home, includeSystem: false, env: {} }), umu);

  fs.rmSync(tools, { recursive: true, force: true });
  assert.equal(launch.detectProtonDir({ homedir: home, includeSystem: false, env: {} }), null);

  // non-executable proton script is ignored
  fs.mkdirSync(tools, { recursive: true });
  fakeProton(tools, "GE-Proton11-18-x86_64", false);
  assert.equal(launch.detectProtonDir({ homedir: home, includeSystem: false, env: {} }), null);
});

test("collectDescendants walks the /proc parent graph", () => {
  const lines = [
    "100 (umu-run) S 1 100 100 0 -1",
    "101 (srt-bwrap) S 100 101 101 0 -1",
    "102 (proton) S 101 101 101 0 -1",
    "103 (BadNorth.exe) S 102 101 101 0 -1",
    "104 (wineserver) S 101 104 104 0 -1",
    "99 (unrelated) S 1 99 99 0 -1",
  ];
  const table = lines.map(line => launch.parseProcStat(line)).filter(Boolean);
  assert.deepEqual(
    table.map(proc => [proc.pid, proc.ppid]),
    [
      [100, 1],
      [101, 100],
      [102, 101],
      [103, 102],
      [104, 101],
      [99, 1],
    ]
  );
  assert.deepEqual([...launch.collectDescendants(table, 100)].sort((a, b) => a - b), [100, 101, 102, 103, 104]);
  assert.deepEqual([...launch.collectDescendants(table, 101)].sort((a, b) => a - b), [101, 102, 103, 104]);
  assert.equal(launch.collectDescendants(table, 100).has(99), false);
  const weird = launch.parseProcStat("200 (my (odd) proc) S 100 200 200 0 -1");
  assert.equal(weird.pid, 200);
  assert.equal(weird.ppid, 100);
  assert.equal(launch.parseProcStat("garbage"), null);
});

test("session helpers track playtime, play count and crashed sessions", t => {
  const { db } = freshDb(t);
  const game = library.createGame(db, { name: "Session Game" });

  // normal session: open → heartbeat → finish
  const startedMs = Date.now() - 5000;
  const sessionId = launch.openSession(db, game.id, new Date(startedMs).toISOString());
  assert.equal(db.prepare("SELECT ended_at FROM play_sessions WHERE id = ?").get(sessionId).ended_at, null);
  launch.heartbeatSession(db, sessionId, startedMs);
  const heartbeatSeconds = db.prepare("SELECT seconds FROM play_sessions WHERE id = ?").get(sessionId).seconds;
  assert.ok(heartbeatSeconds >= 4, `heartbeat seconds ${heartbeatSeconds}`);
  assert.equal(db.prepare("SELECT ended_at FROM play_sessions WHERE id = ?").get(sessionId).ended_at, null);

  const finished = launch.finishSession(db, { sessionId, gameId: game.id, startedMs, endedMs: startedMs + 7000 });
  assert.equal(finished.seconds, 7);
  let detail = library.getGame(db, game.id);
  assert.equal(detail.playtimeSeconds, 7);
  assert.equal(detail.playCount, 1);
  assert.equal(detail.lastPlayedAt, finished.endedAt);
  assert.equal(detail.sessions[0].seconds, 7);
  assert.equal(detail.sessions[0].endedAt, finished.endedAt);

  // a discarded session (spawn failed) leaves no trace
  const doomed = launch.openSession(db, game.id, new Date().toISOString());
  launch.discardSession(db, doomed);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM play_sessions WHERE id = ?").get(doomed).n, 0);

  // crashed session: ended_at stays NULL; recovery settles it with the heartbeat seconds
  const crashStart = Date.now() - 60000;
  const crashed = launch.openSession(db, game.id, new Date(crashStart).toISOString());
  launch.heartbeatSession(db, crashed, crashStart); // ≈ 60 s
  const recovered = launch.recoverOpenSessions(db);
  assert.equal(recovered, 1);
  detail = library.getGame(db, game.id);
  assert.equal(detail.playtimeSeconds, 7 + 60, "crashed session added its heartbeat seconds");
  assert.equal(detail.playCount, 2);
  const row = db.prepare("SELECT ended_at, seconds FROM play_sessions WHERE id = ?").get(crashed);
  assert.equal(row.seconds, 60);
  assert.ok(row.ended_at, "crashed session now has an end time");
  assert.equal(launch.recoverOpenSessions(db), 0, "nothing left to recover");

  // a session that crashes before its first heartbeat closes with 0s
  launch.openSession(db, game.id, new Date().toISOString());
  assert.equal(launch.recoverOpenSessions(db), 1);
  detail = library.getGame(db, game.id);
  assert.equal(detail.playCount, 3);
  assert.equal(detail.playtimeSeconds, 67);
});

test("paused playtime is excluded from heartbeats and the finished session", t => {
  const { db } = freshDb(t);
  const game = library.createGame(db, { name: "Paused Session" });
  const startedMs = Date.now() - 10000;
  const sessionId = launch.openSession(db, game.id, new Date(startedMs).toISOString());

  // 10 s wall time, 4 s of it paused → the heartbeat reports 6 s
  launch.heartbeatSession(db, sessionId, startedMs, 4000);
  const heartbeat = db.prepare("SELECT seconds FROM play_sessions WHERE id = ?").get(sessionId).seconds;
  assert.ok(heartbeat >= 5 && heartbeat <= 7, `heartbeat excludes the pause (${heartbeat})`);

  const finished = launch.finishSession(db, {
    sessionId,
    gameId: game.id,
    startedMs,
    endedMs: startedMs + 10000,
    pausedMs: 4000,
  });
  assert.equal(finished.seconds, 6, "finished session excludes paused time");
  assert.equal(library.getGame(db, game.id).playtimeSeconds, 6);
  assert.equal(db.prepare("SELECT seconds FROM play_sessions WHERE id = ?").get(sessionId).seconds, 6);
});

test("install folder doubles as the default working directory", t => {
  const dir = tmpDir(t, "msp-installdir-");
  const gameDir = path.join(dir, "Game");
  fs.mkdirSync(gameDir);
  const stub = stubExecutable(gameDir, "run.sh");
  const plan = launch.buildLaunchPlan(
    { id: "g", installDir: gameDir, launchConfig: { runner: "native", executable: "run.sh", workingDir: "" } },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } }
  );
  assert.equal(plan.command, stub);
  assert.equal(plan.cwd, gameDir);
  const other = path.join(dir, "Other");
  fs.mkdirSync(other);
  const explicit = launch.buildLaunchPlan(
    { id: "g", installDir: gameDir, launchConfig: { runner: "native", executable: stub, workingDir: other } },
    { dataDir: dir, homedir: dir, env: { PATH: "/usr/bin" } }
  );
  assert.equal(explicit.cwd, other);
});

test("winePathToUnix maps proton/wine Z: paths and the wine unix prefix to unix paths", () => {
  assert.equal(
    launch.winePathToUnix("Z:\\mnt\\games\\SteamLibrary\\steamapps\\common\\Brawlhalla\\Brawlhalla.exe"),
    "/mnt/games/SteamLibrary/steamapps/common/Brawlhalla/Brawlhalla.exe"
  );
  assert.equal(launch.winePathToUnix('"Z:\\mnt\\games\\Brawlhalla\\Brawlhalla.exe"'), "/mnt/games/Brawlhalla/Brawlhalla.exe");
  assert.equal(launch.winePathToUnix("Z:/mnt/games/Brawlhalla/Brawlhalla.exe"), "/mnt/games/Brawlhalla/Brawlhalla.exe");
  assert.equal(launch.winePathToUnix("\\\\?\\unix\\mnt\\games\\Brawlhalla\\Brawlhalla.exe"), "/mnt/games/Brawlhalla/Brawlhalla.exe");
  assert.equal(launch.winePathToUnix("C:\\windows\\system32\\ping.exe"), null);
  assert.equal(launch.winePathToUnix("/mnt/games/Brawlhalla/Brawlhalla.exe"), null);
  assert.equal(launch.winePathToUnix(""), null);
});

test("folderProcessRunning matches executables and command lines inside the folder", t => {
  const dir = tmpDir(t, "msp-folder-proc-");
  // the test runner itself lives in the realpath of process.execPath's folder
  const nodeDir = path.dirname(fs.realpathSync(process.execPath));
  assert.equal(launch.folderProcessRunning(nodeDir), true);
  assert.equal(launch.folderProcessRunning(path.join(dir, "nowhere")), false);
  // a symlink to the same folder resolves before comparing
  const link = path.join(dir, "node-link");
  fs.symlinkSync(nodeDir, link);
  assert.equal(launch.folderProcessRunning(link), true);
  // single-pid variant used to match a focused window: this process runs from nodeDir, not dir
  assert.equal(launch.pidInFolder(process.pid, nodeDir), true);
  assert.equal(launch.pidInFolder(process.pid, path.join(dir, "nowhere")), false);
  assert.equal(launch.pidInFolder(0, nodeDir), false);
});

test("buildLaunchPlan runs native .exe games through Proton automatically", t => {
  const home = tmpDir(t, "msp-launch-exe-");
  const protonDir = path.join(home, ".local", "share", "Steam", "compatibilitytools.d", "GE-Proton11-18");
  fs.mkdirSync(protonDir, { recursive: true });
  const protonScript = path.join(protonDir, "proton");
  fs.writeFileSync(protonScript, "#!/bin/sh\n");
  fs.chmodSync(protonScript, 0o755);
  const gameDir = path.join(home, "Games", "Ragnarok");
  fs.mkdirSync(gameDir, { recursive: true });
  const exe = path.join(gameDir, "GoWR.exe");
  fs.writeFileSync(exe, "MZ");
  const umu = path.join(home, "umu-run");
  fs.writeFileSync(umu, "#!/bin/sh\n");
  fs.chmodSync(umu, 0o755);
  const game = {
    id: "g1",
    installDir: gameDir,
    launchConfig: { runner: "native", executable: exe, args: "--demo" },
  };
  const plan = launch.buildLaunchPlan(game, {
    homedir: home,
    dataDir: path.join(home, "data"),
    umuRun: umu,
    includeSystem: false,
    env: {},
  });
  assert.equal(plan.runner, "proton");
  assert.equal(plan.command, umu);
  assert.equal(plan.env.PROTONPATH, protonDir);
  assert.deepEqual(plan.args, ["Z:" + exe.replace(/\//g, "\\"), "--demo"]);
});

test("collectProtonBuilds lists every build, newest GE-Proton first", t => {
  const home = tmpDir(t, "msp-protons-");
  const tools = path.join(home, ".local/share/Steam/compatibilitytools.d");
  for (const name of ["GE-Proton11-17", "GE-Proton11-18", "GE-Proton9-1", "Proton-CachyOS-10"]) {
    const dir = path.join(tools, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "proton"), "#!/bin/sh\n");
    fs.chmodSync(path.join(dir, "proton"), 0o755);
  }
  const builds = launch.collectProtonBuilds({ homedir: home, includeSystem: false, env: {} });
  assert.deepEqual(builds.map(item => item.name), ["GE-Proton11-18", "GE-Proton11-17", "GE-Proton9-1", "Proton-CachyOS-10"]);
  assert.equal(builds[0].family, "ge");
  assert.equal(builds[3].family, "cachy");
  assert.equal(launch.detectProtonDir({ homedir: home, includeSystem: false, env: {} }), path.join(tools, "GE-Proton11-18"));
});

test("probeTarget resolves relative paths against cwd (install dir), falls back to homedir, rejects non-strings", t => {
  const home = tmpDir(t, "msp-probe-");
  const cwd = path.join(home, "Games", "Thing");
  fs.mkdirSync(path.join(cwd, "folder"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "game.sh"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(home, "home.sh"), "#!/bin/sh\n", { mode: 0o755 });
  const inCwd = launch.probeTarget("game.sh", { homedir: home, cwd });
  assert.equal(inCwd.exists, true);
  assert.equal(inCwd.isFile, true);
  assert.equal(inCwd.executable, true);
  assert.equal(inCwd.path, path.join(cwd, "game.sh"));
  assert.equal(launch.probeTarget("home.sh", { homedir: home }).exists, true);
  // a relative cwd (or ~/) resolves against the home folder, not the Electron process cwd
  assert.equal(launch.probeTarget("game.sh", { homedir: home, cwd: "Games/Thing" }).path, path.join(cwd, "game.sh"));
  assert.equal(launch.probeTarget("game.sh", { homedir: home, cwd: "~/Games/Thing" }).exists, true);
  const folder = launch.probeTarget(path.join(cwd, "folder"), { homedir: home });
  assert.equal(folder.exists, true);
  assert.equal(folder.isFile, false);
  assert.equal(launch.probeTarget({ evil: true }, { homedir: home }).exists, false);
  assert.equal(launch.probeTarget("   ", { homedir: home }).exists, false);
});

function onlineFixFixture(t, opts = {}) {
  const dir = tmpDir(t, opts.tmpPrefix || "msp-onlinefix-");
  const home = opts.home || path.join(dir, "home");
  fs.mkdirSync(home, { recursive: true });
  let steamRoot = opts.steamRoot;
  if (!steamRoot) {
    steamRoot = opts.steamDir || path.join(home, ".local/share/Steam");
    const steamFiles = opts.noSteam ? [] : opts.steamFiles || [
      "steamclient64.dll",
      "GameOverlayRenderer64.dll",
      "steamclient.dll",
      "Steam.dll",
      "SteamService.exe",
    ];
    const steamFileDir = opts.legacyCompatOnly ? path.join(steamRoot, "legacycompat") : steamRoot;
    fs.mkdirSync(steamFileDir, { recursive: true });
    for (const file of steamFiles) fs.writeFileSync(path.join(steamFileDir, file), file);
  }
  const gameDir = opts.gameDir || path.join(dir, "game");
  fs.mkdirSync(gameDir, { recursive: true });
  if (!opts.noIni) {
    fs.writeFileSync(
      path.join(gameDir, opts.iniName || "OnlineFix.ini"),
      opts.ini || "[Main]\r\nRealAppId=4001890\r\nFakeAppId=480\r\n"
    );
  }
  if (opts.list !== null) {
    const listDir = opts.listDir || gameDir;
    fs.mkdirSync(listDir, { recursive: true });
    fs.writeFileSync(
      path.join(listDir, opts.listName || "dlllist.txt"),
      opts.list ?? "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll\n"
    );
  }
  const exeDir = opts.exeDir || gameDir;
  fs.mkdirSync(exeDir, { recursive: true });
  if (!opts.noWinmm) fs.writeFileSync(path.join(exeDir, "winmm.dll"), "MZ");
  const exe = path.join(exeDir, opts.exeName || "Game.exe");
  fs.writeFileSync(exe, "MZ");
  const protonDir = fakeProton(dir, "GE-Proton11-18-x86_64");
  const game = {
    id: opts.id || "onlinefix-game",
    name: "Game",
    installDir: gameDir,
    launchConfig: {
      runner: "proton",
      executable: exe,
      args: "",
      workingDir: "",
      env: {},
      prefix: opts.prefix || "",
    },
  };
  const options = { dataDir: dir, homedir: home, env: { PATH: "/usr/bin" }, protonDir, umuRun: "/usr/bin/umu-run" };
  return { dir, home, steamRoot, gameDir, exe, protonDir, game, options };
}

test("buildLaunchPlan prepares Steam for OnlineFix Proton games", t => {
  const fx = onlineFixFixture(t);
  // Steam must be running before an OnlineFix game starts
  assert.throws(() => launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: false }), /Steam is not running/);

  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(plan.env.UMU_USE_STEAM, "1");
  assert.equal(plan.env.SteamAppId, "4001890");
  assert.equal(plan.env.SteamGameId, "4001890");
  assert.equal(plan.env.SteamClientLaunch, "1");
  assert.equal(plan.env.STEAM_COMPAT_CLIENT_INSTALL_PATH, fx.steamRoot);
  assert.match(plan.env.WINEDLLOVERRIDES, /(?:^|;)winmm=n,b(?:;|$)/);
  assert.match(plan.env.WINEDLLOVERRIDES, /(?:^|;)onlinefix64=n(?:;|$)/);
  assert.match(plan.env.WINEDLLOVERRIDES, /(?:^|;)stubdrm64=n(?:;|$)/);
  // winmm's list loader cannot see a trailing empty line in Wine
  const listPath = path.join(fx.gameDir, "dlllist.txt");
  assert.equal(fs.readFileSync(listPath, "utf8"), "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll");
  assert.equal(
    fs.readFileSync(`${listPath}.msp-bak`, "utf8"),
    "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll\n",
    "original list is backed up byte for byte"
  );
  const steamDir = path.join(plan.prefix, "pfx", "drive_c", "Program Files (x86)", "Steam");
  assert.ok(fs.existsSync(path.join(steamDir, "steamclient64.dll")), "Steam client DLL copied into the prefix");
  assert.ok(fs.existsSync(path.join(steamDir, "GameOverlayRenderer64.dll")), "overlay renderer copied into the prefix");
  assert.ok(fs.existsSync(path.join(steamDir, "steam.exe")), "SteamService.exe is copied as steam.exe");
});

test("buildLaunchPlan rejects OnlineFix games when Steam is not installed", t => {
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-onlinefix-nosteam-", noSteam: true });
  assert.throws(
    () => launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true }),
    /needs Steam installed/
  );
});

test("OnlineFix dlllist normalization handles BOM + CR endings and stays idempotent", t => {
  const original = "\uFEFFSteamOverlay64.dll\rOnlineFix64.dll\r\rStubDRM64.dll\r";
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-onlinefix-list-", listName: "DllList.txt", list: original });
  const listPath = path.join(fx.gameDir, "DllList.txt");
  launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(fs.readFileSync(listPath, "utf8"), "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll");
  assert.equal(fs.readFileSync(`${listPath}.msp-bak`, "utf8"), original, "backup keeps the original bytes");
  // second launch leaves the normalized list and original backup alone
  launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(fs.readFileSync(listPath, "utf8"), "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll");
  assert.equal(fs.readFileSync(`${listPath}.msp-bak`, "utf8"), original);
  // a backup that already exists is never overwritten
  fs.writeFileSync(`${listPath}.msp-bak`, "SENTINEL");
  fs.writeFileSync(listPath, "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll\n");
  launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(fs.readFileSync(listPath, "utf8"), "SteamOverlay64.dll\r\nOnlineFix64.dll\r\nStubDRM64.dll");
  assert.equal(fs.readFileSync(`${listPath}.msp-bak`, "utf8"), "SENTINEL");
});

test("OnlineFix Steam files copy into a root drive_c prefix (existing launcher prefix layout)", t => {
  const dir = tmpDir(t, "msp-onlinefix-rootprefix-");
  const prefix = path.join(dir, "prefixes", "onlinefix-rootprefix");
  fs.mkdirSync(path.join(prefix, "drive_c"), { recursive: true });
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-onlinefix-rootprefix-src-", prefix });
  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.ok(fs.lstatSync(path.join(prefix, "pfx")).isSymbolicLink(), "pfx -> . symlink is kept");
  assert.ok(
    fs.existsSync(path.join(prefix, "drive_c", "Program Files (x86)", "Steam", "steamclient64.dll")),
    "Steam files land in the root drive_c"
  );
  assert.equal(plan.prefix, prefix);
});

test("OnlineFix accepts Steam DLLs stored only under legacycompat", t => {
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-onlinefix-legacy-", legacyCompatOnly: true });
  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(plan.env.STEAM_COMPAT_CLIENT_INSTALL_PATH, fx.steamRoot);
  const steamDir = path.join(plan.prefix, "pfx", "drive_c", "Program Files (x86)", "Steam");
  assert.ok(fs.existsSync(path.join(steamDir, "steamclient64.dll")));
});

test("OnlineFix 32-bit games require Steam's 32-bit steamclient.dll", t => {
  const fx = onlineFixFixture(t, {
    tmpPrefix: "msp-onlinefix-32-",
    list: "SteamOverlay32.dll\r\nStubDRM32.dll",
    steamFiles: ["steamclient64.dll", "GameOverlayRenderer64.dll"],
  });
  assert.throws(
    () => launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true }),
    /32-bit OnlineFix game needs Steam's 32-bit steamclient\.dll/
  );
});

test("OnlineFix finds dlllist.txt in a nested exe folder (Unreal layout)", t => {
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-onlinefix-unreal-", list: null });
  const exeDir = path.join(fx.gameDir, "Binaries", "Win64");
  fs.mkdirSync(exeDir, { recursive: true });
  fs.writeFileSync(path.join(exeDir, "winmm.dll"), "MZ");
  const nestedExe = path.join(exeDir, "Game-Win64-Shipping.exe");
  fs.writeFileSync(nestedExe, "MZ");
  fs.writeFileSync(path.join(exeDir, "dlllist.txt"), "SteamOverlay64.dll\r\nOnlineFix64.dll\n");
  fx.game.launchConfig.executable = nestedExe;
  launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(
    fs.readFileSync(path.join(exeDir, "dlllist.txt"), "utf8"),
    "SteamOverlay64.dll\r\nOnlineFix64.dll",
    "the list next to the exe is normalized"
  );
  assert.equal(fs.existsSync(path.join(fx.gameDir, "dlllist.txt")), false);
  assert.equal(fs.existsSync(path.join(fx.gameDir, "dlllist.txt.msp-bak")), false);
});

test("OnlineFix 32-bit detection reads the executable's PE machine type", t => {
  const fx = onlineFixFixture(t, {
    tmpPrefix: "msp-onlinefix-pe32-",
    steamFiles: ["steamclient64.dll", "GameOverlayRenderer64.dll"],
    noWinmm: true,
  });
  const pe = Buffer.alloc(256);
  pe.write("MZ", 0, "latin1");
  pe.writeUInt32LE(0x80, 0x3c);
  pe.write("PE\0\0", 0x80, "latin1");
  pe.writeUInt16LE(0x14c, 0x84);
  fs.writeFileSync(fx.exe, pe);
  assert.throws(
    () => launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true }),
    /32-bit OnlineFix game needs Steam's 32-bit steamclient\.dll/
  );
});

test("OnlineFix without a numeric RealAppId falls back to 480 and still prepares Steam", t => {
  const fx = onlineFixFixture(t, {
    tmpPrefix: "msp-onlinefix-noid-",
    ini: "[Main]\r\nFakeAppId=480\r\n",
  });
  fs.writeFileSync(path.join(fx.gameDir, "OnlineFix64.dll"), "MZ");
  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(plan.env.SteamAppId, "480");
  assert.equal(plan.env.UMU_USE_STEAM, "1");
});

test("regular Proton games never receive OnlineFix Steam env or files", t => {
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-plain-proton-", noIni: true, list: null, noWinmm: true });
  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: false });
  assert.equal(plan.env.UMU_USE_STEAM, undefined);
  assert.equal(plan.env.SteamClientLaunch, undefined);
  assert.equal(plan.env.SteamAppId, undefined);
  assert.equal(plan.env.STEAM_COMPAT_CLIENT_INSTALL_PATH, undefined);
  assert.equal(fs.existsSync(path.join(plan.prefix, "pfx", "drive_c", "Program Files (x86)", "Steam")), false);
});

test("OnlineFix accepts a pure SteamFix install (no winmm/dlllist) and reads its appid", t => {
  const fx = onlineFixFixture(t, {
    tmpPrefix: "msp-steamfix-",
    iniName: "SteamFix.ini",
    ini: "[Main]\r\nFakeAppId=480\r\nRealAppId=1234567\r\n",
    list: null,
    noWinmm: true,
  });
  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(plan.env.SteamAppId, "1234567");
  assert.equal(plan.env.UMU_USE_STEAM, "1");
  const steamDir = path.join(plan.prefix, "pfx", "drive_c", "Program Files (x86)", "Steam");
  assert.ok(fs.existsSync(path.join(steamDir, "steamclient64.dll")));
});

test("OnlineFix keeps an explicit user WINEDLLOVERRIDES entry", t => {
  const fx = onlineFixFixture(t, { tmpPrefix: "msp-onlinefix-envover-" });
  fx.options.env = { ...fx.options.env, WINEDLLOVERRIDES: "winmm=b" };
  const plan = launch.buildLaunchPlan(fx.game, { ...fx.options, steamRunning: true });
  assert.equal(plan.env.WINEDLLOVERRIDES.startsWith("winmm=b;"), true);
  assert.equal(plan.env.WINEDLLOVERRIDES.includes("winmm=n,b"), false);
  assert.match(plan.env.WINEDLLOVERRIDES, /(?:^|;)onlinefix64=n(?:;|$)/);
});

test("steamIsRunning uses proc comm, a validated pid fallback, and rejects recycled pids", t => {
  if (process.platform !== "linux") return t.skip("steamIsRunning is Linux-only");
  const dir = tmpDir(t, "msp-steam-running-");
  const proc = path.join(dir, "proc");
  const home = path.join(dir, "home");
  fs.mkdirSync(path.join(proc, "111"), { recursive: true });
  fs.writeFileSync(path.join(proc, "111", "comm"), "python3\n");
  fs.writeFileSync(path.join(proc, "111", "cmdline"), "python3\0script.py");
  fs.mkdirSync(path.join(home, ".local/share/Steam"), { recursive: true });
  fs.writeFileSync(path.join(home, ".local/share/Steam/steam.pid"), "111");
  assert.equal(launch.steamIsRunning(home, proc), false, "stale pid recycled by an unrelated process is ignored");

  fs.mkdirSync(path.join(proc, "222"), { recursive: true });
  fs.writeFileSync(path.join(proc, "222", "comm"), "steamwebhelper\n");
  assert.equal(launch.steamIsRunning(home, proc), true);

  fs.rmSync(path.join(proc, "222"), { recursive: true, force: true });
  fs.mkdirSync(path.join(proc, "333"), { recursive: true });
  fs.writeFileSync(path.join(proc, "333", "comm"), "wine64\n");
  fs.writeFileSync(path.join(proc, "333", "cmdline"), "wine64\0steam.exe");
  fs.writeFileSync(path.join(home, ".local/share/Steam/steam.pid"), "333");
  assert.equal(launch.steamIsRunning(home, proc), true, "pid fallback validates the process identity");
});

test("emulatorScanRoots seeds the exe folder only when it is inside the working dir", t => {
  const dir = tmpDir(t, "msp-emu-roots-");
  const work = path.join(dir, "game");
  const nested = path.join(work, "Binaries", "Win64");
  const outside = path.join(dir, "other", "Bin");
  fs.mkdirSync(nested, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  assert.deepEqual(launch.emulatorScanRoots({ workDir: work, exeDir: nested }), {
    appDir: work,
    extraDirs: [nested],
  });
  assert.deepEqual(launch.emulatorScanRoots({ workDir: work, exeDir: work }), { appDir: work, extraDirs: [] });
  assert.deepEqual(launch.emulatorScanRoots({ workDir: path.join(dir, "missing"), exeDir: nested }), {
    appDir: nested,
    extraDirs: [],
  });
  assert.deepEqual(launch.emulatorScanRoots({ workDir: work, exeDir: outside }), { appDir: work, extraDirs: [] });
});
