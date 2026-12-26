import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COLLECTION_ORDER_EVENT,
  COLLECTION_ORDER_KEY,
  HUB_CARD_ORDER_KEY,
  HUB_ORDER_KEY,
  HUB_ROWS,
  moveRow,
  normalizeRowOrder,
  orderCards,
  orderGames,
  readCollectionOrder,
  readCardOrder,
  readRowOrder,
  writeCardOrder,
  writeCollectionOrder,
  writeRowOrder,
} from "../src/shell/hubOrder.mjs";

test("normalizeRowOrder: smart leads, unseen rows open right under it, saved order follows", () => {
  assert.deepEqual(normalizeRowOrder(null), HUB_ROWS);
  assert.deepEqual(normalizeRowOrder("nope"), HUB_ROWS);
  assert.deepEqual(normalizeRowOrder(["store", "bogus", "smart", "store"]), [
    "smart",
    "multiplayer",
    "singleplayer",
    "local",
    "completed",
    "abandoned",
    "store",
  ]);
  // an older saved order that never saw the Completed / Abandoned rows gets them at the top
  assert.deepEqual(normalizeRowOrder(["smart", "multiplayer", "singleplayer", "local", "store"]), [
    "smart",
    "completed",
    "abandoned",
    "multiplayer",
    "singleplayer",
    "local",
    "store",
  ]);
});

test("moveRow places a row before or after another, smart stays first, no-op on unknown or same ids", () => {
  assert.deepEqual(moveRow(HUB_ROWS, "store", "smart"), [
    "smart",
    "store",
    "multiplayer",
    "singleplayer",
    "local",
    "completed",
    "abandoned",
  ]);
  assert.equal(moveRow(HUB_ROWS, "smart", "singleplayer", true), HUB_ROWS, "smart cannot move");
  assert.deepEqual(moveRow(HUB_ROWS, "local", "multiplayer"), [
    "smart",
    "local",
    "multiplayer",
    "singleplayer",
    "completed",
    "abandoned",
    "store",
  ]);
  assert.equal(moveRow(HUB_ROWS, "smart", "smart"), HUB_ROWS);
  assert.equal(moveRow(HUB_ROWS, "nope", "smart"), HUB_ROWS);
  // a move that ends up in the same spot returns the same ref (no persist), even with a duplicate
  assert.equal(moveRow(HUB_ROWS, "multiplayer", "singleplayer"), HUB_ROWS);
  const duped = ["smart", "store", "store", "local"];
  assert.deepEqual(moveRow(duped, "local", "store"), ["smart", "local", "store", "store"]);
});

test("row order round-trips through localStorage and survives bad JSON or missing storage", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  assert.deepEqual(readRowOrder(), HUB_ROWS, "default order without a saved one");
  const order = ["store", "singleplayer", "smart", "multiplayer", "local", "completed", "abandoned"];
  writeRowOrder(order);
  assert.deepEqual(readRowOrder(), ["smart", "store", "singleplayer", "multiplayer", "local", "completed", "abandoned"]);
  store.set(HUB_ORDER_KEY, "{bad");
  assert.deepEqual(readRowOrder(), HUB_ROWS);
  delete globalThis.localStorage;
  assert.deepEqual(readRowOrder(), HUB_ROWS);
});

test("orderCards follows the saved key order, keeps unknown keys last, ignores cards that vanished", () => {
  const cards = [{ key: "a" }, { key: "b" }, { key: "c" }];
  assert.equal(orderCards(cards, undefined), cards);
  assert.deepEqual(orderCards(cards, ["c", "a"]).map(card => card.key), ["c", "a", "b"]);
  assert.deepEqual(orderCards(cards, ["gone", "b", "b"]).map(card => card.key), ["b", "a", "c"]);
});

test("card order round-trips through localStorage and drops bad shapes", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  assert.deepEqual(readCardOrder(), {});
  writeCardOrder({ store: ["store:Steam", "store:Epic"], nope: ["x"], smart: "bad" });
  assert.deepEqual(readCardOrder(), { store: ["store:Steam", "store:Epic"] });
  store.set(HUB_CARD_ORDER_KEY, JSON.stringify({ store: ["a", "a", 7], multiplayer: ["m"] }));
  assert.deepEqual(readCardOrder(), { store: ["a"], multiplayer: ["m"] });
  store.set(HUB_CARD_ORDER_KEY, "[1,2]");
  assert.deepEqual(readCardOrder(), {});
  store.set(HUB_CARD_ORDER_KEY, "{bad");
  assert.deepEqual(readCardOrder(), {});
  delete globalThis.localStorage;
  assert.deepEqual(readCardOrder(), {});
});

test("orderGames puts saved ids first and keeps unknown games in their incoming (playtime) order", () => {
  const games = [{ id: "g1" }, { id: "g2" }, { id: "g3" }];
  assert.equal(orderGames(games, undefined), games);
  assert.deepEqual(orderGames(games, ["g3", "g1"]).map(game => game.id), ["g3", "g1", "g2"]);
  assert.deepEqual(orderGames(games, ["gone", "g2"]).map(game => game.id), ["g2", "g1", "g3"]);
});

test("collection order round-trips through localStorage and survives bad JSON", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  writeCollectionOrder({ all: ["b", "a", "b"], "genre:singleplayer:Shooter": ["x"] });
  assert.deepEqual(readCollectionOrder(), { all: ["b", "a"], "genre:singleplayer:Shooter": ["x"] });
  store.set(COLLECTION_ORDER_KEY, JSON.stringify({ all: "bad", ok: ["a", 7, "a"] }));
  assert.deepEqual(readCollectionOrder(), { ok: ["a"] });
  store.set(COLLECTION_ORDER_KEY, '{"__proto__":["x"],"constructor":["y"],"a":["b"]}');
  assert.deepEqual(readCollectionOrder(), { a: ["b"] });
  store.set(COLLECTION_ORDER_KEY, "{oops");
  assert.deepEqual(readCollectionOrder(), {});
  delete globalThis.localStorage;
  assert.deepEqual(readCollectionOrder(), {});
});

test("writeCollectionOrder announces the write on window and tolerates no window", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const events = [];
  globalThis.window = { dispatchEvent: event => events.push(event) };
  writeCollectionOrder({ all: ["b", "a", "b"], bad: "nope" });
  assert.deepEqual(events.map(event => event.type), [COLLECTION_ORDER_EVENT]);
  assert.deepEqual(events[0].detail, { all: ["b", "a"] }, "the event carries the normalised map");
  // no CustomEvent constructor: the payload still rides along on a plain Event
  const RealCustomEvent = globalThis.CustomEvent;
  try {
    globalThis.CustomEvent = undefined;
    writeCollectionOrder({ all: ["a", "b"] });
    assert.equal(events.length, 2);
    assert.deepEqual(events[1].detail, { all: ["a", "b"] });
    assert.deepEqual(JSON.parse(store.get(COLLECTION_ORDER_KEY)), { all: ["a", "b"] }, "storage holds the same normalised map");
  } finally {
    globalThis.CustomEvent = RealCustomEvent;
  }
  delete globalThis.window;
  writeCollectionOrder({ all: ["c"] });
  assert.equal(events.length, 2, "no window: nothing dispatched");
  delete globalThis.localStorage;
});
