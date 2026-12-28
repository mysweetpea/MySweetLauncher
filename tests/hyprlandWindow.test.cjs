// Hyprland overlay window helpers (electron/modules/core/hyprland-window.js): client pick,
// native-Wayland gate, and the move/focus Lua they send to hyprctl.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const win = require("../electron/modules/core/hyprland-window.js");

test("picks the overlay client by its expected title", () => {
  const list = [
    { title: "MySweetLauncher", address: "0x1", xwayland: false },
    { title: "MySweetLauncher Overlay", address: "0x2", xwayland: false },
    { title: "MySweetLauncher Overlay Menu", address: "0x4", xwayland: false },
    { title: "MySweetLauncher Overlay Extra", address: "0x3", xwayland: false },
  ];
  const client = win.parseOverlayClient(JSON.stringify(list), "MySweetLauncher Overlay");
  assert.equal(client.address, "0x2");
  assert.equal(win.parseOverlayClient(JSON.stringify(list), "MySweetLauncher Overlay Menu").address, "0x4");
  assert.equal(win.parseOverlayClient("not json", "MySweetLauncher Overlay"), null);
  assert.equal(win.parseOverlayClient(JSON.stringify({}), "MySweetLauncher Overlay"), null, "an object is not a client list");
  assert.equal(win.parseOverlayClient(JSON.stringify([{ title: "Other" }]), "MySweetLauncher Overlay"), null);
  assert.equal(win.parseOverlayClient(JSON.stringify(list), ""), null, "no title, no match");
});

test("only native Wayland windows are moved by the compositor", () => {
  assert.equal(win.isNativeWayland({ xwayland: false }), true);
  assert.equal(win.isNativeWayland({ xwayland: true }), false, "XWayland honours Electron setBounds");
  assert.equal(win.isNativeWayland(null), false);
});

test("move and focus wait for a mapped native client and dedupe repeated moves", async () => {
  const hyprland = require("../electron/modules/core/hyprland-hotkey.js");
  const saved = {
    available: hyprland.available,
    runHyprctlAsync: hyprland.runHyprctlAsync,
    evalLuaAsync: hyprland.evalLuaAsync,
  };
  const evals = [];
  let polls = 0;
  hyprland.available = () => true;
  hyprland.runHyprctlAsync = async args => {
    if (args[0] === "-j") {
      polls += 1;
      if (polls === 1) {
        return JSON.stringify([{ title: "Toast", address: "0xold", xwayland: false, mapped: false }]);
      }
      return JSON.stringify([
        { title: "Toast", address: "0xold", xwayland: false, mapped: false },
        { title: "Toast", address: "0xnew", xwayland: false, mapped: true },
      ]);
    }
    return "ok";
  };
  hyprland.evalLuaAsync = async script => {
    evals.push(script);
    return { ok: true, error: "" };
  };
  try {
    win.reset();
    assert.equal(await win.moveOverlay(100, 200, "Toast"), true);
    assert.equal(evals.length, 1);
    assert.match(evals[0], /address:0xnew/);
    assert.match(evals[0], /\{x=100,y=200,/);
    assert.equal(await win.moveOverlay(100, 200, "Toast"), true);
    assert.equal(evals.length, 1, "an identical move to the same client is deduped");
    assert.equal(await win.focusOverlay("Toast"), true);
    assert.equal(evals.length, 2);
    assert.match(evals[1], /^hl\.dispatch\(hl\.dsp\.focus/);
    win.reset();
    assert.equal(await win.moveOverlay(100, 200, "Toast"), true);
    assert.equal(evals.length, 3, "reset clears the move dedupe");
    hyprland.runHyprctlAsync = async () =>
      JSON.stringify([{ title: "Toast", address: "0xx", xwayland: true, mapped: true }]);
    win.reset();
    assert.equal(await win.moveOverlay(1, 2, "Toast"), false);
    assert.equal(await win.focusOverlay("Toast"), false);
    assert.equal(evals.length, 3, "XWayland windows are left to Electron");
  } finally {
    win.reset();
    hyprland.available = saved.available;
    hyprland.runHyprctlAsync = saved.runHyprctlAsync;
    hyprland.evalLuaAsync = saved.evalLuaAsync;
  }
});

test("moveOverlay retries a transient hyprctl eval failure", async () => {
  const hyprland = require("../electron/modules/core/hyprland-hotkey.js");
  const saved = {
    available: hyprland.available,
    runHyprctlAsync: hyprland.runHyprctlAsync,
    evalLuaAsync: hyprland.evalLuaAsync,
  };
  let evals = 0;
  hyprland.available = () => true;
  hyprland.runHyprctlAsync = async () =>
    JSON.stringify([{ title: "Toast", address: "0xretry", xwayland: false, mapped: true }]);
  hyprland.evalLuaAsync = async () => {
    evals += 1;
    return evals === 1 ? { ok: false, error: "busy" } : { ok: true, error: "" };
  };
  try {
    win.reset();
    assert.equal(await win.moveOverlay(10, 20, "Toast"), true);
    assert.equal(evals, 2, "a failed move is retried until hyprctl accepts it");
  } finally {
    win.reset();
    hyprland.available = saved.available;
    hyprland.runHyprctlAsync = saved.runHyprctlAsync;
    hyprland.evalLuaAsync = saved.evalLuaAsync;
  }
});

test("move and focus scripts address the client and round coordinates", () => {
  const client = { address: "0xabc123", xwayland: false };
  assert.equal(
    win.moveScript(client, 2450.4, 1525.6),
    'hl.dispatch(hl.dsp.window.move({x=2450,y=1526,window="address:0xabc123"}))'
  );
  assert.equal(
    win.focusScript(client),
    'hl.dispatch(hl.dsp.focus({window="address:0xabc123"}))'
  );
});
