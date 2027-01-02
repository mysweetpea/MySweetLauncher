import test from "node:test";
import assert from "node:assert/strict";
import { COVER_ZOOM, HUB_ZOOM, RECOMP_ZOOM, clampZoom, coverVariantWidth, COVER_VARIANT_WIDTHS } from "../src/shell/libraryZoom.mjs";

test("library zoom ranges stay independent and raised", () => {
  assert.deepEqual(COVER_ZOOM, { min: 72, max: 360, step: 4, fallback: 112 });
  assert.deepEqual(HUB_ZOOM, { min: 200, max: 640, step: 4, fallback: 280 });
  assert.deepEqual(RECOMP_ZOOM, { min: 72, max: 200, step: 4, fallback: 112 });
  assert.equal(clampZoom(360, RECOMP_ZOOM), 200);
});

test("clampZoom falls back for missing or malformed values and clamps to range", () => {
  assert.equal(clampZoom(null, COVER_ZOOM), COVER_ZOOM.fallback);
  assert.equal(clampZoom(undefined, HUB_ZOOM), HUB_ZOOM.fallback);
  assert.equal(clampZoom("", HUB_ZOOM), HUB_ZOOM.fallback);
  assert.equal(clampZoom("   ", COVER_ZOOM), COVER_ZOOM.fallback);
  assert.equal(clampZoom("nope", HUB_ZOOM), HUB_ZOOM.fallback);
  assert.equal(clampZoom(true, HUB_ZOOM), HUB_ZOOM.fallback);
  assert.equal(clampZoom([], HUB_ZOOM), HUB_ZOOM.fallback);
  assert.equal(clampZoom("300", HUB_ZOOM), 300);
  assert.equal(clampZoom(112, COVER_ZOOM), 112);
  assert.equal(clampZoom(280, HUB_ZOOM), 280);
  assert.equal(clampZoom(113, COVER_ZOOM), 112);
  assert.equal(clampZoom(283, HUB_ZOOM), 284);
  assert.equal(clampZoom(9999, COVER_ZOOM), COVER_ZOOM.max);
  assert.equal(clampZoom(1, HUB_ZOOM), HUB_ZOOM.min);
  assert.equal(clampZoom(199, HUB_ZOOM), 200);
});

test("coverVariantWidth picks a preset slightly above tile device pixels so browser downscales mildly", () => {
  assert.ok(COVER_VARIANT_WIDTHS.every((w, i, arr) => i === 0 || w > arr[i - 1]), "presets strictly ascending");
  assert.equal(coverVariantWidth(172, 2), 640); // owner zoom: 215 CSS px track * DPR 2 * 1.4 -> 602 -> 640
  assert.equal(coverVariantWidth(172, 1), 360);
  assert.equal(coverVariantWidth(110, 1), 240); // small tile at DPR 1 gets a 240px variant, not a 1062px raw master
  assert.equal(coverVariantWidth(360, 2), 1280); // max cover zoom on DPR 2 needs ~1260px variant
  assert.ok(coverVariantWidth(COVER_ZOOM.max, 4) === COVER_VARIANT_WIDTHS[COVER_VARIANT_WIDTHS.length - 1]);
  assert.ok(COVER_VARIANT_WIDTHS.includes(coverVariantWidth(undefined, undefined)));
});
