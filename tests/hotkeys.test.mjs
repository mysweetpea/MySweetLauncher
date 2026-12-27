import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_OVERLAY_HOTKEY,
  DEFAULT_PLAYTIME_HOTKEY,
  acceleratorFromEvent,
  formatAccelerator,
  matchAccelerator,
  parseAccelerator,
  sameAccelerator,
} from "../src/shell/hotkeys.mjs";

const key = (overrides = {}) => ({
  key: "o",
  code: "KeyO",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  getModifierState: () => false,
  ...overrides,
});

test("parseAccelerator reads modifiers and the key, refuses modifier-only or empty input", () => {
  assert.deepEqual(parseAccelerator(DEFAULT_OVERLAY_HOTKEY), {
    primary: true,
    ctrl: false,
    meta: false,
    alt: true,
    shift: false,
    key: "O",
  });
  assert.deepEqual(parseAccelerator("Control+Shift+F8"), {
    primary: false,
    ctrl: true,
    meta: false,
    alt: false,
    shift: true,
    key: "F8",
  });
  assert.equal(parseAccelerator("Ctrl+Alt"), null);
  assert.equal(parseAccelerator(""), null);
  assert.equal(parseAccelerator("O"), null, "a bare letter is not a usable shortcut");
});

test("matchAccelerator requires the exact modifier set and the key", () => {
  const hotkey = DEFAULT_OVERLAY_HOTKEY;
  assert.equal(matchAccelerator(hotkey, key({ ctrlKey: true, altKey: true }), false), true);
  assert.equal(matchAccelerator(hotkey, key({ metaKey: true, altKey: true }), true), true, "CommandOrControl is Cmd on macOS");
  assert.equal(matchAccelerator(hotkey, key({ metaKey: true, altKey: true }), false), false, "Meta is not Ctrl on Windows/Linux");
  assert.equal(matchAccelerator(hotkey, key({ ctrlKey: true, altKey: true, shiftKey: true }), false), false, "extra modifier rejected");
  assert.equal(matchAccelerator(hotkey, key({ ctrlKey: true }), false), false);
  assert.equal(matchAccelerator(hotkey, key({ ctrlKey: true, altKey: true, key: "p", code: "KeyP" }), false), false);
  assert.equal(matchAccelerator(hotkey, key({ ctrlKey: true, altKey: true, repeat: true }), false), false);
  assert.equal(
    matchAccelerator(hotkey, key({ ctrlKey: true, altKey: true, getModifierState: name => name === "AltGraph" }), false),
    false
  );
  assert.equal(matchAccelerator("F8", key({ key: "F8", code: "F8" }), false), true, "function keys work without modifiers");
  // a non-Latin layout: the physical O key (event.key = Cyrillic "щ") still matches
  assert.equal(matchAccelerator(hotkey, key({ ctrlKey: true, altKey: true, key: "щ", code: "KeyO" }), false), true);
  // QWERTZ: the key labelled Z reports code KeyY — the typed character wins
  assert.equal(matchAccelerator("CommandOrControl+Alt+Z", key({ ctrlKey: true, altKey: true, key: "z", code: "KeyY" }), false), true);
  assert.equal(acceleratorFromEvent(key({ ctrlKey: true, altKey: true, key: "z", code: "KeyY" }), false), "CommandOrControl+Alt+Z");
});

test("acceleratorFromEvent builds a canonical accelerator and rejects bare typing keys", () => {
  assert.equal(acceleratorFromEvent(key({ ctrlKey: true, altKey: true }), false), "CommandOrControl+Alt+O");
  assert.equal(acceleratorFromEvent(key({ metaKey: true, shiftKey: true, key: "k", code: "KeyK" }), true), "CommandOrControl+Shift+K");
  assert.equal(acceleratorFromEvent(key({ ctrlKey: true, metaKey: true, key: "F5", code: "F5" }), false), "CommandOrControl+Super+F5");
  assert.equal(acceleratorFromEvent(key({ key: "F9", code: "F9" }), false), "F9");
  assert.equal(acceleratorFromEvent(key(), false), "", "a bare letter would swallow typing");
  assert.equal(acceleratorFromEvent(key({ ctrlKey: true, key: "Control" }), false), "", "modifier alone is not a shortcut");
});

test("the playtime pause default is its own valid accelerator", () => {
  assert.notEqual(DEFAULT_PLAYTIME_HOTKEY, DEFAULT_OVERLAY_HOTKEY);
  assert.equal(formatAccelerator(DEFAULT_PLAYTIME_HOTKEY, false), "Ctrl+Alt+P");
  assert.equal(matchAccelerator(DEFAULT_PLAYTIME_HOTKEY, key({ ctrlKey: true, altKey: true, key: "p", code: "KeyP" }), false), true);
  assert.equal(matchAccelerator(DEFAULT_PLAYTIME_HOTKEY, key({ ctrlKey: true, altKey: true }), false), false, "the overlay chord does not pause playtime");
});

test("sameAccelerator compares the chord the platform actually binds", () => {
  assert.equal(sameAccelerator("Ctrl+Alt+P", "CommandOrControl+Alt+P", false), true, "Ctrl is the primary modifier on Linux/Windows");
  assert.equal(sameAccelerator("Ctrl+Alt+P", "CommandOrControl+Alt+P", true), false, "Ctrl is not Cmd on macOS");
  assert.equal(sameAccelerator("Cmd+Alt+P", "CommandOrControl+Alt+P", true), true);
  assert.equal(sameAccelerator("Command+Alt+P", "CommandOrControl+Alt+P", true), true);
  assert.equal(sameAccelerator("CommandOrControl+Alt+P", "CommandOrControl+Alt+O", false), false);
  assert.equal(sameAccelerator("CommandOrControl+Alt+P", "CommandOrControl+Shift+P", false), false);
  assert.equal(sameAccelerator("Banana", "Banana", false), false, "unusable strings never match");
});

test("formatAccelerator prints platform labels", () => {
  assert.equal(formatAccelerator(DEFAULT_OVERLAY_HOTKEY, false), "Ctrl+Alt+O");
  assert.equal(formatAccelerator(DEFAULT_OVERLAY_HOTKEY, true), "⌘ Option O");
  assert.equal(formatAccelerator("Control+Shift+F8", false), "Ctrl+Shift+F8");
  assert.equal(formatAccelerator("Control+Shift+F8", true), "⌃ Shift F8");
});

test("what the recorder builds is what the matcher accepts (round trip, both platforms)", () => {
  const cases = [
    [key({ ctrlKey: true, altKey: true, key: "k", code: "KeyK" }), false],
    [key({ metaKey: true, shiftKey: true, key: "k", code: "KeyK" }), true],
    [key({ ctrlKey: true, metaKey: true, key: "F5", code: "F5" }), false],
    [key({ ctrlKey: true, key: " ", code: "Space" }), false],
    [key({ ctrlKey: true, altKey: true, key: "Enter", code: "Enter" }), true],
    [key({ key: "F9", code: "F9" }), false],
    [key({ altKey: true, key: "ArrowUp", code: "ArrowUp" }), false],
  ];
  for (const [event, isMac] of cases) {
    const accelerator = acceleratorFromEvent(event, isMac);
    assert.ok(accelerator, `accelerator built for ${event.key}`);
    assert.equal(matchAccelerator(accelerator, { ...event, repeat: false }, isMac), true, `${accelerator} matches its own event (mac=${isMac})`);
  }
  assert.equal(acceleratorFromEvent(key({ ctrlKey: true, altKey: true, key: "ó", code: "KeyO", getModifierState: name => name === "AltGraph" }), false), "", "AltGr keystrokes are not recorded");
});
