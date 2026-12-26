import test from "node:test";
import assert from "node:assert/strict";
import { nextGridIndex, rangeIds, rectFromPoints, rectsIntersect, tilesInMarquee } from "../src/shell/gameSelection.mjs";

const tile = (id, left, top) => ({ id, left, top, right: left + 100, bottom: top + 150 });

test("gameSelection: marquee normalizes drag direction and hits intersecting tiles", () => {
  const rect = rectFromPoints(280, 200, 120, 80);
  assert.deepEqual(rect, { left: 120, top: 80, right: 280, bottom: 200, width: 160, height: 120 });
  const tiles = [tile("a", 0, 60), tile("b", 110, 70), tile("c", 230, 90), tile("d", 400, 60), tile("e", 120, 230)];
  assert.deepEqual(tilesInMarquee(tiles, rect), ["b", "c"]);
  assert.equal(rectsIntersect(tiles[0], rect), false, "edge outside is not hit");
  assert.equal(rectsIntersect({ left: 100, top: 100, right: 120, bottom: 120 }, rect), true, "edge contact counts");
});

test("gameSelection: rangeIds returns the inclusive display-order slice", () => {
  const ids = ["a", "b", "c", "d"];
  assert.deepEqual(rangeIds(ids, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(ids, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(ids, "missing", "c"), ["c"]);
  assert.deepEqual(rangeIds(ids, "a", "missing"), []);
  assert.deepEqual(rangeIds([], "a", "b"), []);
});


test("gameSelection: nextGridIndex walks the full list (windowed grid) with column math", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]; // 3 columns, last row partial
  assert.equal(nextGridIndex(ids, "a", "ArrowRight", 3), "b");
  assert.equal(nextGridIndex(ids, "c", "ArrowRight", 3), "d", "right wraps to the next row");
  assert.equal(nextGridIndex(ids, "d", "ArrowDown", 3), "g");
  assert.equal(nextGridIndex(ids, "g", "ArrowDown", 3), "j");
  assert.equal(nextGridIndex(ids, "j", "ArrowDown", 3), "j", "no row below stays put");
  assert.equal(nextGridIndex(ids, "j", "ArrowUp", 3), "g");
  assert.equal(nextGridIndex(ids, "a", "ArrowUp", 3), "a", "no row above stays put");
  assert.equal(nextGridIndex(ids, "b", "Home", 3), "a", "Home is the first game, not the first rendered tile");
  assert.equal(nextGridIndex(ids, "b", "End", 3), "j", "End is the last game");
  assert.equal(nextGridIndex([], "a", "ArrowDown", 3), "");
  assert.equal(nextGridIndex(ids, "", "ArrowDown", 3), "a");
});
