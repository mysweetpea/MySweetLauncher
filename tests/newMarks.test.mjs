import test from "node:test";
import assert from "node:assert/strict";

// minimal localStorage + window stub (the module is plain JS with no DOM dependencies)
const store = new Map();
globalThis.localStorage = {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
};
const events = [];
globalThis.window = { dispatchEvent: event => events.push(event.type) };

const mod = await import("../src/shell/newMarks.mjs");

test("new marks: mark games, count per collection, clear one collection without touching others", () => {
  store.clear();
  events.length = 0;
  mod.markNewGames(["g1", "g2"]);
  assert.equal(mod.newCountFor("genre:singleplayer:Adventure", ["g1", "g3"]), 1);
  assert.equal(mod.newCountFor("store:Steam", ["g1", "g2"]), 2);
  assert.equal(mod.newCountFor("genre:singleplayer:Shooter", ["g3"]), 0);
  assert.ok(events.includes("msp:new-marks"));

  // opening the store collection clears only that badge
  assert.equal(mod.markCollectionSeen("store:Steam", ["g1", "g2"]), 2);
  assert.equal(mod.newCountFor("store:Steam", ["g1", "g2"]), 0);
  assert.equal(mod.newCountFor("genre:singleplayer:Adventure", ["g1", "g3"]), 1);
  // clearing again is a no-op (no event churn)
  const before = events.length;
  assert.equal(mod.markCollectionSeen("store:Steam", ["g1", "g2"]), 0);
  assert.equal(events.length, before);

  // a later import marks a new game and the cleared collection badges again
  mod.markNewGames(["g3"]);
  assert.equal(mod.newCountFor("store:Steam", ["g1", "g2", "g3"]), 1);
  // garbage ids are ignored
  mod.markNewGames([null, "", 5]);
  assert.equal(mod.newCountFor("store:Steam", ["g1", "g2", "g3"]), 1);
});

test("new marks: a 200-game cap prunes the oldest marked games", () => {
  store.clear();
  const ids = Array.from({ length: 205 }, (_, i) => `bulk-${i}`);
  mod.markNewGames(ids);
  const state = mod.readNewMarks();
  assert.equal(Object.keys(state.games).length, 200);
  assert.equal(Boolean(state.games["bulk-0"]), false);
  assert.equal(Boolean(state.games["bulk-204"]), true);
});
