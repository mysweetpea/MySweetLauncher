// Steam's on-disk playtime + unlock state (electron/modules/core/steam-local.js) wired
// into scanSteam and the achievements table — the keyless Ascendara 12.5.0 path.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");
const importer = require("../electron/modules/core/library-import.js");
const { steamLocalStats, steamAccountId, readAchievements } = require("../electron/modules/core/steam-local.js");

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Binary KeyValues as Steam writes appcache/stats: maps, strings, int32
function kv(map) {
  const parts = [];
  const key = name => Buffer.from(`${name}\0`, "utf8");
  for (const [name, value] of Object.entries(map)) {
    if (typeof value === "number") {
      const int = Buffer.alloc(4);
      int.writeInt32LE(value);
      parts.push(Buffer.from([2]), key(name), int);
    } else if (typeof value === "string") {
      parts.push(Buffer.from([1]), key(name), Buffer.from(`${value}\0`, "utf8"));
    } else {
      parts.push(Buffer.from([0]), key(name), kv(value));
    }
  }
  parts.push(Buffer.from([8]));
  return Buffer.concat(parts);
}

const STEAM_ID = "76561198000000001";
const ACCOUNT = "39734273"; // STEAM_ID minus the SteamID64 base
const APP = "620";

function steamFixture(t) {
  const home = tmpDir(t, "msp-steam-local-");
  const root = path.join(home, ".steam", "steam");
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), data);
  };
  write(
    "config/loginusers.vdf",
    `"users"\n{\n\t"${STEAM_ID}"\n\t{\n\t\t"AccountName"\t"someone"\n\t\t"MostRecent"\t"1"\n\t}\n}\n`
  );
  write(
    `userdata/${ACCOUNT}/config/localconfig.vdf`,
    `"UserLocalConfigStore"\n{\n\t"Software"\n\t{\n\t\t"Valve"\n\t\t{\n\t\t\t"Steam"\n\t\t\t{\n\t\t\t\t"apps"\n\t\t\t\t{\n\t\t\t\t\t"${APP}"\n\t\t\t\t\t{\n\t\t\t\t\t\t"LastPlayed"\t"1700000000"\n\t\t\t\t\t\t"Playtime"\t"125"\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n`
  );
  write(
    `appcache/stats/UserGameStatsSchema_${APP}.bin`,
    kv({
      [APP]: {
        gamename: "Portal 2",
        stats: {
          1: {
            type: "4",
            bits: {
              0: {
                name: "ACH_ONE",
                bit: 0,
                display: {
                  name: { english: "First" },
                  desc: { english: "Do the first thing" },
                  icon: "aaa.jpg",
                },
              },
              1: {
                name: "ACH_TWO",
                bit: 1,
                display: { name: { english: "Second" }, icon: "bbb.jpg" },
              },
            },
          },
        },
      },
    })
  );
  write(
    `appcache/stats/UserGameStats_${ACCOUNT}_${APP}.bin`,
    kv({ cache: { 1: { data: 1, AchievementTimes: { 0: 1690000000 } }, crc: 0 } })
  );
  write(
    `steamapps/appmanifest_${APP}.acf`,
    `"AppState"\n{\n\t"appid"\t"${APP}"\n\t"name"\t"Portal 2"\n\t"installdir"\t"Portal 2"\n\t"StateFlags"\t"4"\n}\n`
  );
  fs.mkdirSync(path.join(root, "steamapps", "common", "Portal 2"), { recursive: true });
  return { home, root };
}

test("steam-local reads account, playtime and unlocks from disk", async t => {
  const { home, root } = steamFixture(t);
  assert.equal(steamAccountId(root), ACCOUNT);
  const stats = steamLocalStats([root]);
  assert.ok(stats);
  assert.deepEqual(stats.playtime(APP), {
    seconds: 125 * 60,
    lastPlayed: new Date(1700000000 * 1000).toISOString(),
  });
  const local = readAchievements(root, ACCOUNT, APP);
  assert.deepEqual(
    local.achievements.map(item => [item.achID, item.message, item.achieved, item.unlockTime]),
    [
      ["ACH_ONE", "First", true, "1690000000"],
      ["ACH_TWO", "Second", false, null],
    ]
  );
  assert.equal(stats.achievements("999999"), null, "no schema for an unplayed app");
  assert.equal(steamLocalStats([path.join(home, "nowhere")]), null);
});

test("scanSteam attaches Steam playtime, last played and unlocks", async t => {
  const { home } = steamFixture(t);
  const scan = importer.scanSteam({ homedir: home, env: {}, xdgDataHome: path.join(home, ".local", "share") });
  assert.equal(scan.entries.length, 1);
  const [entry] = scan.entries;
  assert.equal(entry.playtimeSeconds, 125 * 60);
  assert.equal(entry.lastPlayed, new Date(1700000000 * 1000).toISOString());
  assert.equal(entry.steamAchievements.appid, APP);
  assert.equal(entry.steamAchievements.achievements.length, 2);
});

test("importEntries merges local Steam unlocks into the achievements table", async t => {
  const { home } = steamFixture(t);
  const db = openDatabase(path.join(tmpDir(t, "msp-steam-local-db-"), "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  const scan = importer.scanSteam({ homedir: home, env: {}, xdgDataHome: path.join(home, ".local", "share") });
  const summary = await importer.importEntries({ db, entries: scan.entries, library, scannedSources: ["steam"] });
  assert.equal(summary.imported, 1);
  const game = library.listGames(db).find(item => item.name === "Portal 2");
  assert.ok(game, "game created");
  assert.equal(game.playtimeSeconds, 125 * 60);
  const rows = db
    .prepare("SELECT api_name, name, unlocked_at, unlock_source, origin FROM achievements WHERE game_id = ? ORDER BY sort_order")
    .all(game.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].api_name, "ACH_ONE");
  assert.equal(rows[0].name, "First");
  assert.equal(rows[0].origin, "steam");
  assert.equal(rows[0].unlock_source, "steam-local");
  assert.equal(rows[0].unlocked_at, new Date(1690000000 * 1000).toISOString());
  assert.equal(rows[1].unlocked_at, null);
  // a second import keeps the unlocks (idempotent)
  await importer.importEntries({ db, entries: scan.entries, library, scannedSources: ["steam"] });
  const unlocked = db
    .prepare("SELECT COUNT(*) AS n FROM achievements WHERE game_id = ? AND unlocked_at IS NOT NULL")
    .get(game.id);
  assert.equal(Number(unlocked.n), 1);
});

// Minimal Steam root writer for the real-client format checks below
function steamRoot(t, prefix) {
  const home = tmpDir(t, prefix);
  const root = path.join(home, ".steam", "steam");
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), data);
  };
  return { root, write };
}

test("real Steam schemas carry the string type ACHIEVEMENTS and parse unlocks", async t => {
  const { root, write } = steamRoot(t, "msp-steam-schema-");
  write(
    `appcache/stats/UserGameStatsSchema_${APP}.bin`,
    kv({
      [APP]: {
        gamename: "Portal 2",
        stats: {
          358: {
            type: "ACHIEVEMENTS",
            bits: {
              0: {
                name: "PLAY_ONCE",
                bit: 0,
                display: { name: { english: "A New Beginning" }, desc: { english: "Play once" }, icon: "x.jpg" },
              },
              1: { name: "SECOND", bit: 1, display: { name: { english: "Second" } } },
            },
          },
          1: { type: "INT", name: "kills" },
        },
      },
    })
  );
  write(
    `appcache/stats/UserGameStats_${ACCOUNT}_${APP}.bin`,
    kv({ cache: { 358: { data: 1, AchievementTimes: { 0: 1690000000 } } } })
  );
  const local = readAchievements(root, ACCOUNT, APP);
  assert.ok(local, "string-typed achievement stat is recognised");
  assert.deepEqual(
    local.achievements.map(item => [item.achID, item.message, item.achieved, item.unlockTime]),
    [
      ["PLAY_ONCE", "A New Beginning", true, "1690000000"],
      ["SECOND", "Second", false, null],
    ]
  );
});

test("two saved accounts without mostrecent: newest login that has local data wins", async t => {
  const { root, write } = steamRoot(t, "msp-steam-two-");
  const OTHER_ID = "76561199128941518";
  const OTHER_ACCOUNT = "1168675790";
  const localConfig = `"UserLocalConfigStore"\n{\n\t"Software"\n\t{\n\t\t"Valve"\n\t\t{\n\t\t\t"Steam"\n\t\t\t{\n\t\t\t\t"apps"\n\t\t\t\t{\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n`;
  write(
    "config/loginusers.vdf",
    `"users"\n{\n\t"${OTHER_ID}"\n\t{\n\t\t"AccountName"\t"other"\n\t\t"timestamp"\t"1796000000"\n\t}\n\t"${STEAM_ID}"\n\t{\n\t\t"AccountName"\t"someone"\n\t\t"timestamp"\t"1790000000"\n\t}\n}\n`
  );
  // newest-timestamp account has no userdata folder on this PC -> fall back to the one that does
  write(`userdata/${ACCOUNT}/config/localconfig.vdf`, localConfig);
  assert.equal(steamAccountId(root), ACCOUNT);
  // both have local data -> the newer login wins (Steam writes no mostrecent here)
  write(`userdata/${OTHER_ACCOUNT}/config/localconfig.vdf`, localConfig);
  assert.equal(steamAccountId(root), OTHER_ACCOUNT);
});
