const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ca = require("../electron/modules/core/consoleAchievements.js");
const ach = require("../electron/modules/core/achievements.js");
const { openDatabase } = require("../electron/modules/core/msp-db.js");

const CONF = `<?xml version="1.0" encoding="UTF-8"?>
<trophyconf>
  <version>1.0</version>
  <npid>NPWR12345_00</npid>
  <title-name>Celeste PS3</title-name>
  <group id="0"><name lang="en">Base Game</name></group>
  <group id="1"><name lang="en">Extra Pack</name></group>
  <trophy id="0" ttype="P" hidden="no"><name lang="fr">Platine</name><name lang="en">Platinum</name><detail lang="en">Unlock all trophies</detail></trophy>
  <trophy id="1" ttype="G" hidden="no"><name lang="en">Summit</name><detail lang="en">Reach the summit</detail></trophy>
  <trophy group-id="1" ttype="S" hidden="yes" id="2"><name lang="en">Secret Trail</name><detail lang="en">Find the hidden trail</detail></trophy>
</trophyconf>`;

function writeTropusr(file, entries) {
  const entrySize = 0x70;
  const total = 0x50 + entries.length * entrySize;
  const buf = Buffer.alloc(total);
  buf.writeUInt32BE(1, 8);
  buf.writeUInt32BE(6, 0x30);
  buf.writeUInt32BE(0x60, 0x34);
  buf.writeUInt32BE(entries.length, 0x3c);
  buf.writeBigUInt64BE(BigInt(0x50), 0x40);
  entries.forEach((entry, i) => {
    const off = 0x50 + i * entrySize;
    buf.writeUInt32BE(6, off);
    buf.writeUInt32BE(entry.id, off + 16);
    buf.writeUInt32BE(entry.unlocked ? 1 : 0, off + 20);
    const ts2 = entry.unix ? BigInt(entry.unix) * 1000000n + 62135596800000000n : 0n;
    buf.writeBigUInt64BE(ts2, off + 40);
  });
  fs.writeFileSync(file, buf);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-rpcs3-"));
  const home = path.join(root, "home");
  const folder = path.join(home, ".config", "rpcs3", "dev_hdd0", "home", "00000001", "trophy", "NPWR12345_00");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "TROPCONF.SFM"), CONF);
  writeTropusr(path.join(folder, "TROPUSR.DAT"), [
    { id: 0, unlocked: false },
    { id: 1, unlocked: true, unix: 1764000000 },
    { id: 2, unlocked: false },
  ]);
  return { root, home, folder };
}

test("RPCS3 TROPCONF.SFM: parses title, npid, groups and trophies", () => {
  const parsed = ca.parseTrophyConfSfm(CONF);
  assert.equal(parsed.npcommid, "NPWR12345_00");
  assert.equal(parsed.title, "Celeste PS3");
  assert.equal(parsed.trophies.length, 3);
  const [plat, gold, silver] = parsed.trophies;
  assert.deepEqual(
    { apiName: plat.apiName, name: plat.name, hidden: plat.hidden, trophyType: plat.trophyType, categoryType: plat.categoryType },
    { apiName: "trophy:0", name: "Platinum", hidden: false, trophyType: "platinum", categoryType: "Base" }
  );
  assert.equal(gold.trophyType, "gold");
  assert.equal(gold.description, "Reach the summit");
  assert.equal(silver.hidden, true);
  assert.equal(silver.trophyType, "silver");
  assert.equal(silver.category, "Extra Pack");
  assert.equal(silver.categoryType, "DLC");
});

test("SFM parsing handles CDATA, out-of-range entities and partial overlay translations", () => {
  const xml = `<trophyconf><npid>NPWR9_00</npid><title-name>Test</title-name>
    <trophy id="0" ttype="B"><name lang="en">Base Name</name><detail lang="en"><![CDATA[Press <start> &amp; score < 100 &#x110000; ok]]></detail></trophy>
    <trophy id="1" ttype="B"><name lang="en">Second Base</name><detail lang="en">Second detail</detail></trophy></trophyconf>`;
  const parsed = ca.parseTrophyConfSfm(xml);
  assert.equal(parsed.trophies[0].description, "Press <start> & score < 100 ok");
  assert.equal(parsed.trophies[0].name, "Base Name");

  const { root, folder } = fixture();
  try {
    // Partial English overlay: trophy 0 has a translation, trophy 1 has no <name> (synthetic fallback
    // must not replace the base name).
    fs.writeFileSync(
      path.join(folder, "TROP_01.SFM"),
      `<trophyconf><trophy id="0" ttype="B"><name lang="en">Translated Name</name></trophy><trophy id="1" ttype="B"><name lang="en"></name></trophy></trophyconf>`
    );
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(folder, "TROP_01.SFM"), future, future);
    const set = ca.readRpcs3Set(folder, { force: true });
    assert.equal(set.definitions[0].name, "Translated Name");
    assert.equal(set.definitions[1].name, "Summit");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("RPCS3 TROPUSR.DAT: parses unlocked flags and unix unlock times", () => {
  const { root, folder } = fixture();
  try {
    const states = ca.parseRpcs3Tropusr(fs.readFileSync(path.join(folder, "TROPUSR.DAT")));
    assert.equal(states.size, 3);
    assert.deepEqual(states.get(0), { unlocked: false, unlockTime: 0 });
    assert.deepEqual(states.get(1), { unlocked: true, unlockTime: 1764000000 });
    assert.deepEqual(states.get(2), { unlocked: false, unlockTime: 0 });
    // Garbage input is ignored, never throws.
    assert.equal(ca.parseRpcs3Tropusr(Buffer.from("abc")).size, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readRpcs3Set merges definitions/states, prefers English, finds sets under HOME", () => {
  const { root, home, folder } = fixture();
  try {
    const sets = ca.findRpcs3Sets(home);
    assert.deepEqual(sets.folders, [folder]);
    assert.deepEqual(sets.errors, []);
    const set = ca.readRpcs3Set(folder);
    assert.equal(set.title, "Celeste PS3");
    assert.equal(set.definitions.length, 3);
    assert.equal(set.definitions[0].name, "Platinum"); // lang=en preferred over fr
    assert.deepEqual(set.states.find(s => s.apiName === "trophy:1"), { apiName: "trophy:1", earned: true, unlockTime: 1764000000 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("trophy title matching rejects substring near-misses and accepts region suffixes", () => {
  const set = { title: "God of War" };
  assert.deepEqual(ca.matchSetsToGames([{ id: "g1", platform: "ps3", title: "God of War Collection", sourceName: "God of War Collection" }], [set]), []);
  assert.deepEqual(ca.matchSetsToGames([{ id: "g1", platform: "ps3", title: "Celeste Classic", sourceName: "Celeste Classic" }], [{ title: "Celeste" }]), []);
  const hit = ca.matchSetsToGames([{ id: "g2", platform: "ps3", title: "Celeste", sourceName: "Celeste (USA)" }], [{ title: "Celeste", folder: "/x" }]);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].gameId, "retro-g2");
  // sourceName + region suffix branch (title differs so only sourceName can match)
  const regionHit = ca.matchSetsToGames([{ id: "g4", platform: "ps3", title: "Celeste Classic", sourceName: "Celeste (USA)" }], [{ title: "Celeste", folder: "/x" }]);
  assert.equal(regionHit.length, 1);
  assert.equal(regionHit[0].gameId, "retro-g4");
  // Two trophy sets (e.g. US + EU NPWR) claiming the same game are ambiguous → no match.
  assert.deepEqual(
    ca.matchSetsToGames([{ id: "g3", platform: "ps3", title: "Celeste", sourceName: "Celeste" }], [{ title: "Celeste", folder: "/us" }, { title: "Celeste", folder: "/eu" }]),
    []
  );
});

test("retroPlan does not prune cached progress when a trophy set is unreadable", () => {
  const { root, home, folder } = fixture();
  const db = openDatabase(path.join(root, "app.db"));
  try {
    const retroDir = path.join(root, "userData", "retro");
    fs.mkdirSync(retroDir, { recursive: true });
    fs.writeFileSync(path.join(retroDir, "library.json"), JSON.stringify({ version: 1, profiles: {}, games: [{ id: "r1", platform: "ps3", title: "Celeste PS3", sourceName: "Celeste PS3 (USA)" }] }));
    assert.equal(ca.retroPlan(db, { retroDir, home }).length, 1);
    ach.upsertDefinitions(db, "retro-r1", ca.readRpcs3Set(folder).definitions, "rpcs3");
    // Half-written / corrupt TROPCONF → set unreadable → scan unhealthy → no cascade delete.
    fs.writeFileSync(path.join(folder, "TROPCONF.SFM"), "<trophyconf><broken");
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(folder, "TROPCONF.SFM"), future, future);
    const plan = ca.retroPlan(db, { retroDir, home });
    assert.equal(plan.length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games WHERE id = 'retro-r1'").get().n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM achievements WHERE game_id = 'retro-r1'").get().n, 3);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("retroPlan ignores library JSON shapes the Retro UI refuses, keeping cached rows", () => {
  const { root, home, folder } = fixture();
  const db = openDatabase(path.join(root, "app.db"));
  try {
    const retroDir = path.join(root, "userData", "retro");
    fs.mkdirSync(retroDir, { recursive: true });
    const good = { version: 1, profiles: {}, games: [{ id: "r1", platform: "ps3", title: "Celeste PS3", sourceName: "Celeste PS3 (USA)" }] };
    fs.writeFileSync(path.join(retroDir, "library.json"), JSON.stringify(good));
    assert.equal(ca.retroPlan(db, { retroDir, home }).length, 1);
    ach.upsertDefinitions(db, "retro-r1", ca.readRpcs3Set(folder).definitions, "rpcs3");
    fs.writeFileSync(path.join(retroDir, "library.json"), JSON.stringify({ version: 2, games: [{ id: "r1", platform: "ps3", title: "Celeste PS3" }] }));
    assert.equal(ca.retroPlan(db, { retroDir, home }).length, 0);
    // Missing retroDir must not throw either.
    assert.equal(ca.retroPlan(db, {}).length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games WHERE source = 'retro'").get().n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM achievements WHERE game_id = 'retro-r1'").get().n, 3);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("retroPlan prunes when RPCS3 is cleanly absent (uninstalled)", () => {
  const { root, home, folder } = fixture();
  const db = openDatabase(path.join(root, "app.db"));
  try {
    const retroDir = path.join(root, "userData", "retro");
    fs.mkdirSync(retroDir, { recursive: true });
    fs.writeFileSync(path.join(retroDir, "library.json"), JSON.stringify({ version: 1, profiles: {}, games: [{ id: "r1", platform: "ps3", title: "Celeste PS3", sourceName: "Celeste PS3 (USA)" }] }));
    assert.equal(ca.retroPlan(db, { retroDir, home }).length, 1);
    fs.rmSync(path.join(home, ".config", "rpcs3"), { recursive: true, force: true });
    assert.equal(ca.retroPlan(db, { retroDir, home }).length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games WHERE source = 'retro'").get().n, 0);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("retroPlan mirrors matched PS3 games as hidden rows and cascades stale ones", () => {
  const { root, home, folder } = fixture();
  const db = openDatabase(path.join(root, "app.db"));
  try {
    const retroDir = path.join(root, "userData", "retro");
    fs.mkdirSync(retroDir, { recursive: true });
    const library = { version: 1, profiles: {}, games: [{ id: "r1", platform: "ps3", title: "Celeste PS3", sourceName: "Celeste PS3 (USA)" }] };
    fs.writeFileSync(path.join(retroDir, "library.json"), JSON.stringify(library));
    let plan = ca.retroPlan(db, { retroDir, home });
    assert.equal(plan.length, 1);
    assert.equal(plan[0].gameId, "retro-r1");
    assert.equal(plan[0].retro, true);
    assert.equal(plan[0].trophyFolder, folder);
    assert.equal(plan[0].emulator, "rpcs3");
    const row = db.prepare("SELECT id, name, hidden, source FROM games WHERE id = 'retro-r1'").get();
    assert.deepEqual({ ...row }, { id: "retro-r1", name: "Celeste PS3", hidden: 1, source: "retro" });
    // Achievements can be attached to the hidden retro game row, including trophy metadata.
    const set = ca.readRpcs3Set(folder);
    ach.upsertDefinitions(db, "retro-r1", set.definitions, "rpcs3");
    const stored = ach.getGameAchievements(db, "retro-r1");
    assert.equal(stored.length, 3);
    assert.deepEqual({ name: stored[0].name, trophyType: stored[0].trophyType, categoryType: stored[0].categoryType }, { name: "Platinum", trophyType: "platinum", categoryType: "Base" });
    assert.equal(stored[2].trophyType, "silver");
    assert.equal(stored[2].hidden, true);
    // Idempotent rebuild: ON CONFLICT WHERE guard must not touch the row or bump updated_at.
    const beforeRebuild = db.prepare("SELECT updated_at FROM games WHERE id = 'retro-r1'").get().updated_at;
    assert.equal(ca.retroPlan(db, { retroDir, home, now: "2030-01-01T00:00:00.000Z" }).length, 1);
    const afterRebuild = db.prepare("SELECT updated_at FROM games WHERE id = 'retro-r1'").get();
    assert.equal(afterRebuild.updated_at, beforeRebuild);
    // A different retro library removes the stale mirrored game and cascades its achievements.
    library.games[0].title = "Something Else";
    library.games[0].sourceName = "Something Else (USA)";
    fs.writeFileSync(path.join(retroDir, "library.json"), JSON.stringify(library));
    plan = ca.retroPlan(db, { retroDir, home });
    assert.equal(plan.length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games WHERE source = 'retro'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM achievements").get().n, 0);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
