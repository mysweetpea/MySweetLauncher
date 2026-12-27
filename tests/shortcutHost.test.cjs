// Shared shortcut host helpers: accelerator validation + platform labels (main-process mirror
// of src/shell/hotkeys.mjs), shared by the overlay and playtime shortcuts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isSafeAccelerator, formatAccelerator } = require("../electron/modules/core/shortcut-host.js");

test("isSafeAccelerator accepts modifier or function-key chords and refuses bare keys", () => {
  assert.equal(isSafeAccelerator("CommandOrControl+Alt+P"), true);
  assert.equal(isSafeAccelerator("Control+Shift+F8"), true);
  assert.equal(isSafeAccelerator("F9"), true);
  assert.equal(isSafeAccelerator("P"), false, "a bare typing key would be swallowed system-wide");
  assert.equal(isSafeAccelerator("Ctrl+Alt"), false);
  assert.equal(isSafeAccelerator("Ctrl+Alt+P+K"), false);
  assert.equal(isSafeAccelerator(""), false);
});

test("formatAccelerator prints the same labels as the renderer helper", () => {
  assert.equal(formatAccelerator("CommandOrControl+Alt+P", "CommandOrControl+Alt+P"), "Ctrl+Alt+P");
  assert.equal(formatAccelerator("Control+Shift+F8", "F9"), process.platform === "darwin" ? "⌃ Shift F8" : "Ctrl+Shift+F8");
  assert.equal(formatAccelerator("", "CommandOrControl+Alt+P"), process.platform === "darwin" ? "⌘ Option P" : "Ctrl+Alt+P");
});
