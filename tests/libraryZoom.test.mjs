import test from "node:test";
import assert from "node:assert/strict";
import { COVER_ZOOM, HUB_ZOOM, RECOMP_ZOOM, clampZoom } from "../src/shell/libraryZoom.mjs";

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
