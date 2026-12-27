// Shared shortcut host helpers: accelerator validation + platform labels (main-process mirror
// of src/shell/hotkeys.mjs), shared by the overlay and playtime shortcuts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isSafeAccelerator, formatAccelerator } = require("../electron/modules/core/shortcut-host.js");
const mainDefaults = require("../electron/modules/core/hotkey-defaults.js");

test("isSafeAccelerator accepts modifier or function-key chords and refuses bare keys", () => {
  assert.equal(isSafeAccelerator("CommandOrControl+Alt+P"), true);
  assert.equal(isSafeAccelerator("Control+Shift+F8"), true);
  assert.equal(isSafeAccelerator("F9"), true);
  assert.equal(isSafeAccelerator("P"), false, "a bare typing key would be swallowed system-wide");
  assert.equal(isSafeAccelerator("Ctrl+Alt"), false);
  assert.equal(isSafeAccelerator("Ctrl+Alt+P+K"), false);
  assert.equal(isSafeAccelerator(""), false);
});

test("formatAccelerator prints platform labels and mirrors the renderer helper", async () => {
  const mac = process.platform === "darwin";
  assert.equal(formatAccelerator("CommandOrControl+Alt+P", "CommandOrControl+Alt+P"), mac ? "⌘ Option P" : "Ctrl+Alt+P");
  assert.equal(formatAccelerator("Control+Shift+F8", "F9"), mac ? "⌃ Shift F8" : "Ctrl+Shift+F8");
  assert.equal(formatAccelerator("", "CommandOrControl+Alt+P"), mac ? "⌘ Option P" : "Ctrl+Alt+P");
  const renderer = await import("../src/shell/hotkeys.mjs");
  for (const accel of ["CommandOrControl+Alt+O", "CommandOrControl+Alt+P", "Control+Shift+F8", "Alt+ArrowUp", "F9"]) {
    assert.equal(formatAccelerator(accel, "F9"), renderer.formatAccelerator(accel, mac), `label parity for ${accel}`);
  }
});

test("main-process and renderer default accelerators stay in sync", async () => {
  const renderer = await import("../src/shell/hotkeys.mjs");
  assert.equal(renderer.DEFAULT_OVERLAY_HOTKEY, mainDefaults.OVERLAY_HOTKEY);
  assert.equal(renderer.DEFAULT_PLAYTIME_HOTKEY, mainDefaults.PLAYTIME_HOTKEY);
});
