import test, { after } from "node:test";
import assert from "node:assert/strict";

// minimal localStorage stand-in so the module can run under node --test
const memory = new Map();
let failWrites = false;
globalThis.localStorage = {
  getItem: key => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => {
    if (failWrites) throw new Error("QuotaExceededError");
    memory.set(key, String(value));
  },
  removeItem: key => memory.delete(key),
};

after(() => {
  delete globalThis.localStorage;
});

const mod = await import("../src/shell/customStores.mjs");

const PNG = "data:image/png;base64,AAA";
const byLabel = label => mod.listCustomStores().find(entry => entry.label === label);

test("custom stores: Folder Scan is not seeded — it resolves as a virtual store until saved", () => {
  memory.clear();
  failWrites = false;
  assert.deepEqual(mod.listCustomStores(), []);
  const virtual = mod.customStoreByLabel("Folder Scan");
  assert.equal(virtual.id, "folder-scan");
  assert.equal(virtual.icon, "");
  assert.equal(mod.removeCustomStore("folder-scan").length, 0);
  assert.equal(mod.storeCategoryFor("Folder Scan"), "Store: 📦Folder Scan📦");
  // saving its image creates a real entry with the locked label
  assert.equal(mod.saveCustomStore({ id: "folder-scan", label: "Folder Scan", icon: PNG }).icon, PNG);
  assert.equal(byLabel("Folder Scan").id, "folder-scan");
  assert.equal(mod.removeCustomStore("folder-scan").length, 1, "the Folder Scan store cannot be removed");
  // creating by name (any casing) lands on the canonical folder-scan entry instead of a duplicate
  const created = mod.saveCustomStore({ label: "folder scan", icon: PNG });
  assert.equal(created.id, "folder-scan");
  assert.equal(created.label, "Folder Scan");
  assert.equal(mod.listCustomStores().length, 1);
});

test("custom stores: save, list, dedupe by label, edit by id, remove", () => {
  memory.clear();
  failWrites = false;
  const first = mod.saveCustomStore({ label: "Gamivo", icon: PNG });
  assert.equal(first.id, "custom-gamivo");
  assert.equal(first.label, "Gamivo");
  assert.equal(first.icon, PNG);
  assert.equal(mod.listCustomStores().length, 1);
  // listed entries are copies, so callers cannot poison the cache
  const listed = mod.listCustomStores();
  listed[0].label = "changed";
  assert.equal(byLabel("Gamivo").label, "Gamivo");

  // same label (any case) updates the icon instead of adding a second tile; the stored label keeps
  // its original casing because category strings already carry it
  const again = mod.saveCustomStore({ label: "gamivo", icon: "data:image/png;base64,BBB" });
  assert.equal(again.id, "custom-gamivo");
  assert.equal(mod.listCustomStores().length, 1);
  assert.equal(byLabel("Gamivo").icon, "data:image/png;base64,BBB");
  assert.equal(again.label, "Gamivo");

  // editing by id allows a rename; an edit replaces the icon with what it is given
  const renamed = mod.saveCustomStore({ id: "custom-gamivo", label: "Gamivo Store", icon: "data:image/png;base64,BBB" });
  assert.equal(renamed.id, "custom-gamivo");
  assert.equal(renamed.label, "Gamivo Store");
  assert.equal(renamed.icon, "data:image/png;base64,BBB");
  assert.equal(mod.saveCustomStore({ id: "custom-gamivo", label: "Folder Scan" }), null, "renaming onto another store's label is refused");
  // an edit by id replaces the icon — including clearing it (Remove image)
  assert.equal(mod.saveCustomStore({ id: "custom-gamivo", label: "Gamivo Store", icon: "" }).icon, "");
  // Folder Scan keeps its name (folder-scan imports hard-code its category in the main process)
  assert.equal(mod.saveCustomStore({ id: "folder-scan", label: "Scans" }), null);
  assert.equal(mod.saveCustomStore({ id: "folder-scan", label: "Folder Scan", icon: PNG }).icon, PNG);

  // built-in names (label or id) cannot be claimed and only data:image icons survive a read
  assert.equal(mod.saveCustomStore({ label: "Steam" }), null);
  assert.equal(mod.saveCustomStore({ label: "epic" }), null);
  assert.equal(mod.isBuiltinStore("Epic Games"), true);
  assert.equal(mod.isBuiltinStore("Riot"), true);
  assert.equal(mod.isBuiltinStore("Gamivo Store"), false);
  memory.set(
    "msp:customStores:v1",
    JSON.stringify([
      { id: "custom-a", label: "A", icon: "https://evil.example/x.png" },
      { id: "custom-b", label: "B", icon: "javascript:alert(1)" },
    ])
  );
  assert.deepEqual(
    mod.listCustomStores().map(entry => entry.icon),
    ["", ""]
  );
  // a reserved name stored by an older build is dropped on read
  memory.set("msp:customStores:v1", JSON.stringify([{ id: "custom-epic", label: "Epic", icon: "" }]));
  assert.deepEqual(mod.listCustomStores(), []);

  // colliding slug gets a suffix
  memory.set(
    "msp:customStores:v1",
    JSON.stringify([{ id: "custom-gamivo", label: "Other Name", icon: "" }])
  );
  const collision = mod.saveCustomStore({ label: "Gamivo!!" });
  assert.equal(collision.id, "custom-gamivo-2");

  // lookup used by the hub store banner (including the seeded Folder Scan entry)
  memory.set(
    "msp:customStores:v1",
    JSON.stringify([{ id: "custom-gamivo", label: "Gamivo", icon: "data:image/png;base64,CCC" }])
  );
  assert.equal(mod.customStoreByLabel("gamivo").icon, "data:image/png;base64,CCC");
  assert.equal(mod.customStoreByLabel("Folder Scan").id, "folder-scan");
  assert.equal(mod.customStoreByLabel("Steam"), null);

  // the shared store mark: built-ins keep their logo, customs carry their icon
  assert.deepEqual(mod.storeMarkOf("Steam"), { id: "steam", image: "" });
  assert.deepEqual(mod.storeMarkOf("Gamivo"), { id: "other", image: "data:image/png;base64,CCC" });
  assert.equal(mod.storeMarkOf("Folder Scan").id, "folder-scan");

  // remove drops the entry
  assert.equal(mod.removeCustomStore("custom-gamivo").length, 0);
  assert.equal(mod.listCustomStores().length, 0);
});

test("custom stores: a failed storage write reports null and leaves the stored list intact", () => {
  memory.clear();
  failWrites = false;
  const saved = mod.saveCustomStore({ label: "Gamivo", icon: PNG });
  assert.ok(saved);
  failWrites = true;
  try {
    assert.equal(mod.saveCustomStore({ label: "Gamivo", icon: "data:image/png;base64,DDD" }), null);
    assert.equal(mod.saveCustomStore({ label: "itch.io", icon: PNG }), null);
  } finally {
    failWrites = false;
  }
  assert.equal(byLabel("Gamivo").icon, PNG);
  assert.equal(byLabel("itch.io"), undefined);
});

test("custom stores: blank labels are rejected and corrupt storage reads as empty", () => {
  memory.clear();
  failWrites = false;
  assert.equal(mod.saveCustomStore({ label: "   " }), null);
  memory.set("msp:customStores:v1", "not json");
  assert.deepEqual(mod.listCustomStores(), []);
});

test("custom stores: fitInsideSquare letterboxes wide, tall, square and extreme sources", () => {
  assert.deepEqual(mod.fitInsideSquare(400, 200, 96), { x: 0, y: 24, width: 96, height: 48 });
  assert.deepEqual(mod.fitInsideSquare(200, 400, 96), { x: 24, y: 0, width: 48, height: 96 });
  assert.deepEqual(mod.fitInsideSquare(96, 96, 96), { x: 0, y: 0, width: 96, height: 96 });
  assert.deepEqual(mod.fitInsideSquare(1000, 1, 96), { x: 0, y: 48, width: 96, height: 1 });
  assert.equal(mod.fitInsideSquare(0, 100, 96), null, "zero dimensions fail closed instead of NaN");
});

test("custom stores: saveStoreWithMigration returns the entry and reports no migration without a window bridge", async () => {
  memory.clear();
  failWrites = false;
  const first = await mod.saveStoreWithMigration({ label: "Goggy", icon: PNG });
  assert.equal(first.entry.id, "custom-goggy");
  assert.equal(first.migrationError, "");
  const renamed = await mod.saveStoreWithMigration({ id: "custom-goggy", label: "Goggy Two", icon: "", previousLabel: "Goggy" });
  assert.equal(renamed.entry.label, "Goggy Two");
  assert.equal(renamed.entry.icon, "", "an edit replaces the icon, clearing it when empty");
  assert.equal(renamed.migrationError, "");
  const blocked = await mod.saveStoreWithMigration({ id: "folder-scan", label: "Elsewhere" });
  assert.equal(blocked.entry, null);
});

test("custom stores: renaming runs the category migration and surfaces failures", async () => {
  memory.clear();
  failWrites = false;
  const saved = mod.saveCustomStore({ label: "Gamivo", icon: PNG });
  let current = "Gamivo";
  const updated = [];
  globalThis.window = {
    electron: {
      msp: {
        library: {
          explorer: async () => ({
            categories: [{ name: `Store: 📦${current}📦`, games: [{ id: "g1" }, { id: "g2" }] }],
          }),
          get: async () => ({ categories: [{ name: `Store: 📦${current}📦` }, { name: "Playable: 👤Singleplayer" }] }),
          update: async (id, patch) => {
            updated.push({ id, patch });
            return {};
          },
        },
      },
    },
  };
  try {
    const first = await mod.saveStoreWithMigration({ id: saved.id, label: "Gamivo Two", previousLabel: "Gamivo" });
    assert.equal(first.entry.label, "Gamivo Two");
    assert.equal(first.migrationError, "");
    assert.deepEqual(updated.map(call => call.id).sort(), ["g1", "g2"]);
    for (const call of updated) {
      assert.ok(call.patch.categories.includes("Store: 📦Gamivo Two📦"));
      assert.ok(!call.patch.categories.includes("Store: 📦Gamivo📦"));
    }

    // a failing update is reported in migrationError instead of thrown
    current = "Gamivo Two";
    globalThis.window.electron.msp.library.update = async () => {
      throw new Error("disk full");
    };
    const failed = await mod.saveStoreWithMigration({ id: saved.id, label: "Gamivo Three", previousLabel: "Gamivo Two" });
    assert.equal(failed.entry.label, "Gamivo Three");
    assert.equal(failed.migrationError, "disk full");
  } finally {
    delete globalThis.window;
  }
});

test("custom stores: normalizeIconDataUrl needs the renderer canvas and isStoreNameLocked guards Folder Scan", async () => {
  // outside the renderer there is no Image/canvas: the letterbox step fails closed instead of storing a raw URL
  await assert.rejects(() => mod.normalizeIconDataUrl("data:image/png;base64,AAAA"));
  assert.equal(mod.isStoreNameLocked("folder-scan", "Folder Scan", "folder scan"), true);
  assert.equal(mod.isStoreNameLocked("folder-scan", "Folder Scan", "Folder Scan"), false);
  assert.equal(mod.isStoreNameLocked("folder-scan", "Scans", "Scans"), false);
  assert.equal(mod.isStoreNameLocked("folder-scan", "Scans", "Folder Scan"), false);
  assert.equal(mod.isStoreNameLocked("custom-x", "Gamivo", "Other"), false);
});

test("custom stores: storeGameCount and deleteStoreWithGames strip or move games before removing the entry", async () => {
  memory.clear();
  failWrites = false;
  const saved = mod.saveCustomStore({ label: "Gamivo", icon: PNG });
  mod.saveCustomStore({ label: "Target", icon: PNG });
  const cats = { g1: ["Store: 📦Gamivo📦", "Playable: 👤Singleplayer"], g2: ["Store: 📦Gamivo📦"] };
  globalThis.window = {
    electron: {
      msp: {
        library: {
          explorer: async () => ({
            categories: [{ name: "Store: 📦Gamivo📦", games: [{ id: "g1" }, { id: "g2" }] }],
          }),
          get: async id => ({ categories: cats[id].map(name => ({ name })) }),
          update: async (id, patch) => {
            cats[id] = patch.categories;
            return {};
          },
        },
      },
    },
  };
  try {
    assert.equal(await mod.storeGameCount("Gamivo"), 2);
    assert.equal(await mod.storeGameCount("Nobody"), 0);
    // moving to another store replaces the category and leaves the other categories alone
    const moved = await mod.deleteStoreWithGames({ id: saved.id, targetCategory: "Store: 📦Target📦" });
    assert.deepEqual(moved, { removed: true, moved: 2 });
    assert.deepEqual(cats.g1, ["Store: 📦Target📦", "Playable: 👤Singleplayer"]);
    assert.deepEqual(cats.g2, ["Store: 📦Target📦"]);
    assert.equal(mod.listCustomStores().some(entry => entry.id === saved.id), false);

    // with no target store the games simply lose the store label
    mod.saveCustomStore({ label: "Gamivo", icon: PNG });
    const again = mod.listCustomStores().find(entry => entry.label === "Gamivo");
    cats.g1 = ["Store: 📦Gamivo📦", "Playable: 👤Singleplayer"];
    cats.g2 = ["Store: 📦Gamivo📦"];
    const stripped = await mod.deleteStoreWithGames({ id: again.id, targetCategory: "" });
    assert.deepEqual(stripped, { removed: true, moved: 2 });
    assert.deepEqual(cats.g1, ["Playable: 👤Singleplayer"]);
    assert.deepEqual(cats.g2, []);

    // Folder Scan belongs to folder-scan imports and cannot be deleted
    assert.deepEqual(await mod.deleteStoreWithGames({ id: "folder-scan" }), { removed: false, moved: 0 });
  } finally {
    delete globalThis.window;
  }
});
