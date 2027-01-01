import { test } from "node:test";
import assert from "node:assert/strict";
import {
  progressTone,
  scoreTone,
  playtimeTone,
  hltbPlayTone,
  sessionDurationTone,
} from "../src/shell/statColors.mjs";

test("progressTone maps 0 → muted, low → info, mid → mid, high/complete → good", () => {
  assert.equal(progressTone(null), "muted");
  assert.equal(progressTone(NaN), "muted");
  assert.equal(progressTone(0), "muted");
  assert.equal(progressTone(8.3), "info");
  assert.equal(progressTone(50), "mid");
  assert.equal(progressTone(74.9), "mid");
  assert.equal(progressTone(75), "good");
  assert.equal(progressTone(100), "good");
});

test("scoreTone maps review-style positive percentages to good/mid/bad", () => {
  assert.equal(scoreTone(95), "good");
  assert.equal(scoreTone(75), "good");
  assert.equal(scoreTone(68), "mid");
  assert.equal(scoreTone(40), "mid");
  assert.equal(scoreTone(25), "bad");
  assert.equal(scoreTone(null), "muted");
});

test("playtimeTone, hltbPlayTone and sessionDurationTone colour by real value", () => {
  assert.equal(playtimeTone(0), "muted");
  assert.equal(playtimeTone(3600), "info");
  assert.equal(hltbPlayTone(0, 20), "muted");
  assert.equal(hltbPlayTone(3600, 20), "info"); // 1h of 20h
  assert.equal(hltbPlayTone(12 * 3600, 20), "mid"); // 60%
  assert.equal(hltbPlayTone(22 * 3600, 20), "good"); // past main story
  assert.equal(sessionDurationTone(120), "muted");
  assert.equal(sessionDurationTone(1200), "info"); // 20m
  assert.equal(sessionDurationTone(5000), "good"); // 1h+
});
