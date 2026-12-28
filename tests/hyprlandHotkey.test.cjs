// Hyprland shortcut bridge (electron/modules/core/hyprland-hotkey.js): accelerator → hl.bind
// chord, conflict detection against `hyprctl -j binds`, and the bind/unbind Lua it sends.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const hypr = require("../electron/modules/core/hyprland-hotkey.js");

test("accelerators convert to Hyprland chords", () => {
  assert.equal(hypr.toHyprChord("CommandOrControl+Alt+O"), "CTRL + ALT + O");
  assert.equal(hypr.toHyprChord("Control+Shift+Space"), "CTRL + SHIFT + space");
  assert.equal(hypr.toHyprChord("Super+Alt+F9"), "ALT + SUPER + F9");
  assert.equal(hypr.toHyprChord("CommandOrControl+Alt+Plus"), "CTRL + ALT + plus");
  assert.equal(hypr.toHyprChord("Alt+ArrowUp"), "ALT + Up");
  // a bare typing key has no chord we are willing to swallow, an unknown key name has none either
  assert.equal(hypr.toHyprChord("O"), null);
  assert.equal(hypr.toHyprChord("F9"), "F9");
  assert.equal(hypr.toHyprChord("CommandOrControl+Banana"), null);
  // an unknown token beside a real key fails instead of binding the key alone
  assert.equal(hypr.toHyprChord("CommandOrControl+Banana+O"), null);
  assert.equal(hypr.toHyprChord("CommandOrControl+Alt+O+K"), null);
});

test("chord parsing mirrors hl.bind and detects taken chords", () => {
  assert.deepEqual(hypr.parseChord("CTRL + ALT + O"), { modmask: 12, key: "o" });
  assert.equal(hypr.parseChord("CTRL + WAT + O"), null);
  const binds = [
    { modmask: 64, key: "O", dispatcher: "HL.Dispatcher(exec_cmd)" },
    { modmask: 12, key: "K", dispatcher: "HL.Dispatcher(exec_cmd)" },
  ];
  assert.equal(hypr.chordTaken("CTRL + ALT + O", binds), false, "SUPER+O is a different chord");
  assert.equal(hypr.chordTaken("CTRL + ALT + K", binds), true);
  assert.equal(hypr.chordTaken("CTRL + ALT + K", null), false);
});

test("bind script is a Lua hl.bind with dont_inhibit and a shell-append trigger", () => {
  const command = hypr.triggerCommand("/home/me/.config/MySweetLauncher/overlay-hotkey.trigger");
  assert.equal(command, "printf x >> '/home/me/.config/MySweetLauncher/overlay-hotkey.trigger'");
  assert.equal(
    hypr.bindScript("CTRL + ALT + O", command),
    `hl.bind("CTRL + ALT + O", hl.dsp.exec_cmd("printf x >> '/home/me/.config/MySweetLauncher/overlay-hotkey.trigger'"), { dont_inhibit = true })`
  );
  assert.equal(hypr.unbindScript("CTRL + ALT + O"), 'hl.unbind("CTRL + ALT + O")');
  // a quote in the path must not break out of the shell string or the Lua string
  const quoted = hypr.triggerCommand(`/tmp/we'ird "path"/t`);
  assert.equal(quoted, `printf x >> '/tmp/we'\\''ird "path"/t'`);
  assert.ok(hypr.bindScript("CTRL + ALT + O", quoted).includes('\\"path\\"'));
});

test("install and remove drive hyprctl eval and report its verdict", () => {
  const calls = [];
  const okExec = (bin, args) => {
    calls.push([bin, args]);
    return "ok\n";
  };
  assert.deepEqual(hypr.install("CTRL + ALT + O", "printf x >> '/t'", okExec), { ok: true, error: "" });
  assert.equal(calls[0][0], "hyprctl");
  assert.equal(calls[0][1][0], "eval");
  assert.match(calls[0][1][1], /^hl\.bind\("CTRL \+ ALT \+ O", hl\.dsp\.exec_cmd\("printf x >> '\/t'"\), \{ dont_inhibit = true \}\)$/);
  assert.deepEqual(hypr.remove("CTRL + ALT + O", okExec), { ok: true, error: "" });
  assert.equal(calls[1][1][1], 'hl.unbind("CTRL + ALT + O")');
  // a rejected bind surfaces the compositor's own message, a dead hyprctl a readable error
  assert.deepEqual(
    hypr.install("CTRL + ALT + O", "cmd", () => "error: already exists\n"),
    { ok: false, error: "error: already exists" }
  );
  const dead = () => {
    throw new Error("ENOENT");
  };
  assert.deepEqual(hypr.install("CTRL + ALT + O", "cmd", dead), { ok: false, error: "Hyprland is not responding" });
  assert.equal(hypr.readBinds(dead), null);
});

test("available finds a live Hyprland socket when the env signature is missing", async () => {
  const { mkdtempSync, mkdirSync, rmSync } = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const net = require("node:net");
  const tmp = mkdtempSync(path.join(os.tmpdir(), "msp-hypr-"));
  const dir = path.join(tmp, "hypr", "test-signature");
  mkdirSync(dir, { recursive: true });
  const socketPath = path.join(dir, ".socket.sock");
  const server = net.createServer();
  await new Promise(resolve => server.listen(socketPath, resolve));
  try {
    assert.equal(hypr.available({ XDG_RUNTIME_DIR: tmp }), true, "session discovered from the socket dir");
    assert.equal(hypr.available({ HYPRLAND_INSTANCE_SIGNATURE: "x", XDG_RUNTIME_DIR: tmp }), true);
    assert.equal(hypr.available({}), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("hyprctl falls back to sbin paths when PATH lookup fails", () => {
  const calls = [];
  const exec = (bin, args) => {
    calls.push(bin);
    if (bin === "hyprctl") {
      const error = new Error("ENOENT");
      error.code = "ENOENT";
      throw error;
    }
    return "ok\n";
  };
  assert.deepEqual(hypr.install("CTRL + ALT + O", "cmd", exec), { ok: true, error: "" });
  assert.equal(calls[0], "hyprctl");
  assert.equal(calls[1], "/usr/sbin/hyprctl", "fallback finds hyprctl outside a desktop PATH");
});

test("readBinds falls back to sbin hyprctl too", () => {
  const exec = bin => {
    if (bin === "hyprctl") {
      const error = new Error("ENOENT");
      error.code = "ENOENT";
      throw error;
    }
    return '[{"modmask":12,"key":"O","dispatcher":"HL.Dispatcher(exec_cmd)"}]';
  };
  assert.equal(hypr.chordTaken("CTRL + ALT + O", hypr.readBinds(exec)), true);
});

test("async helpers share the sync verdicts and survive a dead hyprctl", async () => {
  const okExec = (_bin, args, _opts, cb) =>
    cb(null, args[0] === "-j" ? '[{"modmask":12,"key":"K","dispatcher":"HL.Dispatcher(exec_cmd)"}]' : "ok\n");
  const binds = await hypr.readBindsAsync(okExec);
  assert.equal(hypr.chordTaken("CTRL + ALT + K", binds), true);
  assert.deepEqual(await hypr.installAsync("CTRL + ALT + O", "printf x >> '/t'", okExec), { ok: true, error: "" });
  assert.deepEqual(await hypr.removeAsync("CTRL + ALT + O", okExec), { ok: true, error: "" });
  const errExec = (_bin, _args, _opts, cb) => cb(new Error("ENOENT"));
  assert.equal(await hypr.readBindsAsync(errExec), null);
  assert.deepEqual(await hypr.installAsync("CTRL + ALT + O", "cmd", errExec), { ok: false, error: "Hyprland is not responding" });
  const throwExec = () => {
    throw new Error("sync throw");
  };
  assert.equal(await hypr.readBindsAsync(throwExec), null);
  const badJson = (_bin, _args, _opts, cb) => cb(null, "not json");
  assert.equal(await hypr.readBindsAsync(badJson), null);
  const refused = (_bin, _args, _opts, cb) => cb(null, "error: denied\n");
  assert.deepEqual(await hypr.installAsync("CTRL + ALT + O", "cmd", refused), { ok: false, error: "error: denied" });
  assert.deepEqual(await hypr.removeAsync("", refused), { ok: true, error: "" });
});
