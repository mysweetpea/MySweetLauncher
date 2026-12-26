import test from "node:test";
import assert from "node:assert/strict";
import { formatPlaytime, parseDurationInput, playtimeLabel, splitPlaytime } from "../src/shell/playtimeFormat.mjs";

test("splitPlaytime carries a rounded 60 minutes into the hour", () => {
  assert.deepEqual(splitPlaytime(3599), { hours: 1, minutes: 0 });
  assert.deepEqual(splitPlaytime(3570), { hours: 1, minutes: 0 });
  assert.deepEqual(splitPlaytime(1552 * 3600 + 38 * 60), { hours: 1552, minutes: 38 });
  assert.deepEqual(splitPlaytime(0), { hours: 0, minutes: 0 });
});

test("formatPlaytime never prints 60m", () => {
  assert.equal(formatPlaytime(3599), "1h");
  assert.equal(formatPlaytime(0), "—");
  assert.equal(formatPlaytime(45), "45s");
  assert.equal(formatPlaytime(90), "2m");
  assert.equal(formatPlaytime(3660), "1h 1m");
});

test("parseDurationInput rejects non-whole, out-of-range and too-short values", () => {
  assert.equal(parseDurationInput("1", "30"), 5400);
  assert.equal(parseDurationInput("", ""), 0);
  assert.equal(parseDurationInput("1600", ""), 1600 * 3600);
  assert.equal(parseDurationInput("1", "90"), null);
  assert.equal(parseDurationInput("1.5", "0"), null);
  assert.equal(parseDurationInput("-1", "0"), null);
  assert.equal(parseDurationInput("0", "30", { allowZero: false }), 1800);
  assert.equal(parseDurationInput("0", "1", { allowZero: false }), 60);
  assert.equal(parseDurationInput("0", "0", { allowZero: false }), null);
  assert.equal(parseDurationInput("1", "0", { allowZero: false }), 3600);
});

test("playtimeLabel: seconds, launch-only, never played", () => {
  assert.equal(playtimeLabel({ playtimeSeconds: 7800 }), "2h 10m");
  assert.equal(playtimeLabel({ playtimeSeconds: 0, lastPlayedAt: "2026-12-01T00:00:00.000Z" }), "<1 min");
  assert.equal(playtimeLabel({ playtimeSeconds: 0, lastPlayedAt: null }), "");
  assert.equal(playtimeLabel(null), "");
});
