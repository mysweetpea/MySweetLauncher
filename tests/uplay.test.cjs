const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const uplay = require("../electron/modules/core/uplay.js");

const DEFS = [
  { apiName: "ACObsidian_Ach_1", name: "Last To Leave", description: "Take a seat on a burning ship" },
  { apiName: "ACObsidian_Ach_23", name: "Lively Havana", description: "Get a tour of Havana" },
  { apiName: "NoNumberHere", name: "Odd one", description: "" },
];

const makeGame = (root, { ini = "[Settings]\r\nUsername = STEAMRIP\r\nAchievements = 0\r\n", loader = true } = {}) => {
  const dir = path.join(root, "game");
  fs.mkdirSync(dir, { recursive: true });
  if (ini !== null) fs.writeFileSync(path.join(dir, "upc_r2.ini"), ini);
  if (loader) fs.writeFileSync(path.join(dir, "upc_r2_loader64.dll"), "Goldberg Uplay R2 ... achievements_schema.json ...");
  return dir;
};

test("uplay: schema rows come from the trailing number of Steam api names", () => {
  assert.deepEqual(uplay.schemaFromDefinitions(DEFS), {
    "1": { displayName: "Last To Leave", description: "Take a seat on a burning ship", earned: 0 },
    "23": { displayName: "Lively Havana", description: "Get a tour of Havana", earned: 0 },
  });
});

test("uplay: enable flips Achievements = 1, backs the ini up once and writes the schema", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-uplay-"));
  try {
    const dir = makeGame(root);
    const before = uplay.status({ gameDir: dir, definitions: DEFS });
    assert.equal(before.present, true);
    assert.equal(before.enabled, false);
    assert.equal(before.loaderSupports, true);
    assert.equal(before.canEnable, true);
    assert.equal(before.ready, false);
    assert.equal(before.mappedCount, 2);

    const result = uplay.enable({ gameDir: dir, definitions: DEFS });
    assert.equal(result.iniChanged, true);
    assert.equal(result.schemaWritten, true);
    assert.equal(result.schemaCount, 2);
    const ini = fs.readFileSync(path.join(dir, "upc_r2.ini"), "utf8");
    assert.match(ini, /^Achievements = 1$/m);
    assert.equal(fs.readFileSync(path.join(dir, "upc_r2.ini.msp-bak"), "utf8").includes("Achievements = 0"), true);
    const schema = JSON.parse(fs.readFileSync(path.join(dir, "achievements_schema.json"), "utf8"));
    assert.deepEqual(Object.keys(schema).sort(), ["1", "23"]);
    assert.equal(schema["23"].displayName, "Lively Havana");

    const after = uplay.status({ gameDir: dir, definitions: DEFS });
    assert.equal(after.enabled, true);
    assert.equal(after.ready, true);
    assert.equal(after.canEnable, false);

    // second run is a no-op (no re-write, backup untouched)
    const again = uplay.enable({ gameDir: dir, definitions: DEFS });
    assert.equal(again.iniChanged, false);
    assert.equal(again.schemaWritten, false);
    assert.equal(fs.readFileSync(path.join(dir, "upc_r2.ini.msp-bak"), "utf8").includes("Achievements = 0"), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("uplay: inserts the switch when the ini has no Achievements line and accepts uplay_r2.ini", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-uplay2-"));
  try {
    const dir = path.join(root, "game");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "uplay_r2.ini"), "[Settings]\nUsername = x\nSaveType=0\n");
    fs.writeFileSync(path.join(dir, "upc_r2_loader64.dll"), "achievements_schema.json");
    // no definitions → no existing schema → refuse before touching the ini
    assert.throws(() => uplay.enable({ gameDir: dir, definitions: [{ apiName: "X", name: "Nameless" }] }), /numbered achievement/i);
    assert.equal(fs.existsSync(path.join(dir, "uplay_r2.ini.msp-bak")), false);
    uplay.enable({ gameDir: dir, definitions: DEFS });
    const ini = fs.readFileSync(path.join(dir, "uplay_r2.ini"), "utf8");
    assert.match(ini, /\[Settings\]\nAchievements = 1\nUsername/, "flag lands right under [Settings]");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("uplay: an old emulator build (no achievements layer) is reported and cannot be enabled", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-uplay3-"));
  try {
    const dir = makeGame(root, { loader: false });
    fs.writeFileSync(path.join(dir, "upc_r2_loader64.dll"), "old Goldberg Uplay R2 without the feature");
    const st = uplay.status({ gameDir: dir, definitions: DEFS });
    assert.equal(st.loaderSupports, false);
    assert.equal(st.canEnable, false);
    assert.throws(() => uplay.enable({ gameDir: dir, definitions: DEFS }), /no achievements layer/i);
    // an existing schema on disk still lets status report what is there
    fs.writeFileSync(path.join(dir, "achievements_schema.json"), JSON.stringify({ "1": { displayName: "x", earned: 0 } }));
    assert.equal(uplay.status({ gameDir: dir, definitions: DEFS }).schemaCount, 1);
    // a folder with no ini at all
    const bare = path.join(root, "bare");
    fs.mkdirSync(bare, { recursive: true });
    assert.equal(uplay.status({ gameDir: bare, definitions: DEFS }).present, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("uplay: a schema older than the Steam list stays updatable, and new definitions merge in", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-uplay4-"));
  try {
    const dir = makeGame(root);
    uplay.enable({ gameDir: dir, definitions: DEFS });
    const grown = [...DEFS, { apiName: "ACObsidian_Ach_30", name: "New One", description: "Added later" }];
    const st = uplay.status({ gameDir: dir, definitions: grown });
    assert.equal(st.ready, true);
    assert.equal(st.schemaCount, 2);
    assert.equal(st.mappedCount, 3);
    assert.equal(st.staleSchema, true);
    assert.equal(st.canEnable, true, "the card can offer an update action");
    const again = uplay.enable({ gameDir: dir, definitions: grown });
    assert.equal(again.schemaWritten, true);
    const schema = JSON.parse(fs.readFileSync(path.join(dir, "achievements_schema.json"), "utf8"));
    assert.deepEqual(Object.keys(schema).sort(), ["1", "23", "30"]);
    // entries the definitions no longer map survive a rewrite
    fs.writeFileSync(path.join(dir, "achievements_schema.json"), JSON.stringify({ ...schema, 99: { displayName: "Legacy", description: "", earned: 0 } }));
    uplay.enable({ gameDir: dir, definitions: grown });
    const merged = JSON.parse(fs.readFileSync(path.join(dir, "achievements_schema.json"), "utf8"));
    assert.ok(merged["99"], "unmapped legacy entry kept");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("uplay: [Settings] as the last line without a newline still gets the flag, matching CRLF files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-uplay5-"));
  try {
    const dir = path.join(root, "game");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "upc_r2.ini"), "[Settings]\r\nUsername = x");
    fs.writeFileSync(path.join(dir, "upc_r2_loader64.dll"), "achievements_schema.json");
    fs.writeFileSync(path.join(dir, "achievements_schema.json"), JSON.stringify({ "1": { displayName: "a", description: "", earned: 0 } }));
    // flag inserted after the header, CRLF preserved, no second [Settings]
    uplay.enable({ gameDir: dir, definitions: [{ apiName: "G_Ach_1", name: "a", description: "" }] });
    const ini = fs.readFileSync(path.join(dir, "upc_r2.ini"), "utf8");
    assert.equal(ini, "[Settings]\r\nAchievements = 1\r\nUsername = x");

    // a file that ends right after "[Settings]" (no newline at all) gets the flag appended under it
    const dir2 = path.join(root, "game2");
    fs.mkdirSync(dir2, { recursive: true });
    fs.writeFileSync(path.join(dir2, "upc_r2.ini"), "[Settings]");
    fs.writeFileSync(path.join(dir2, "upc_r2_loader64.dll"), "achievements_schema.json");
    uplay.enable({ gameDir: dir2, definitions: [{ apiName: "G_Ach_1", name: "a", description: "" }] });
    const ini2 = fs.readFileSync(path.join(dir2, "upc_r2.ini"), "utf8");
    assert.equal(ini2, "[Settings]\nAchievements = 1\n");
    assert.equal((ini2.match(/\[Settings\]/g) || []).length, 1, "no duplicate section");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("uplay: candidate files resolve in priority order, not directory order", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-uplay6-"));
  try {
    const dir = path.join(root, "game");
    fs.mkdirSync(dir, { recursive: true });
    // create the non-preferred names first so readdir order would pick them
    fs.writeFileSync(path.join(dir, "uplay_r2.ini"), "[Settings]\n");
    fs.writeFileSync(path.join(dir, "uplay_r2_loader.dll"), "achievements_schema.json");
    fs.writeFileSync(path.join(dir, "upc_r2.ini"), "[Settings]\nAchievements = 1\n");
    fs.writeFileSync(path.join(dir, "upc_r2_loader64.dll"), "achievements_schema.json");
    const loc = uplay.locate(dir);
    assert.equal(path.basename(loc.iniPath), "upc_r2.ini");
    assert.equal(path.basename(loc.loaderPath), "upc_r2_loader64.dll");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
