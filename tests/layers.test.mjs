import { test } from "node:test";
import assert from "node:assert/strict";
import { TRANSLATION_LAYERS, filterLayers } from "../src/shell/layers.mjs";

test("translation layers catalog filters by name and blurb", () => {
  assert.ok(TRANSLATION_LAYERS.some(layer => layer.id === "vodka"));
  assert.ok(TRANSLATION_LAYERS.some(layer => layer.id === "anyps5"));
  assert.equal(filterLayers("").length, TRANSLATION_LAYERS.length);
  assert.deepEqual(filterLayers("vod").map(l => l.id), ["vodka"]);
  assert.deepEqual(filterLayers("PLAYSTATION").map(l => l.id), ["anyps5"]);
  assert.deepEqual(filterLayers("no such layer"), []);
});
