import { test } from "node:test";
import assert from "node:assert/strict";
import { artOrder } from "../src/shell/artCycle.mjs";

const game = (id, createdAt) => ({ id, name: id.toUpperCase(), createdAt });

test("artOrder puts the newest added game first and keeps the rest in their existing order", () => {
  const games = [
    game("old", "2026-12-23T03:10:42.210Z"),
    game("new", "2026-12-25T14:33:33.000Z"),
    game("mid", "2026-12-24T22:00:00.000Z"),
  ];
  assert.deepEqual(artOrder(games).map(entry => entry.id), ["new", "mid", "old"]);
});

test("artOrder is stable for identical timestamps and leaves undated games last in place", () => {
  const tied = [game("a", "2026-12-23T03:10:42.210Z"), game("b", "2026-12-23T03:10:42.210Z"), game("c", "2026-12-23T03:10:42.210Z")];
  assert.deepEqual(artOrder(tied).map(entry => entry.id), ["a", "b", "c"]);
  const mixed = [
    { id: "x", name: "X" },
    { id: "y", name: "Y", createdAt: "2026-12-24T00:00:00Z" },
    { id: "z", name: "Z" },
  ];
  assert.deepEqual(artOrder(mixed).map(entry => entry.id), ["y", "x", "z"]);
  assert.deepEqual(artOrder([]), []);
  assert.deepEqual(artOrder(null), []);
});
