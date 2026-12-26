import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { findSteamBin, openStoreTarget, openSteamUri, openViaXdg } from "../electron/modules/core/store-open.js";

// Minimal child stand-in: emits "spawn" then "exit" with the coded result.
function fakeSpawn({ code = 0, error = null } = {}) {
  const calls = [];
  const spawnImpl = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => {
      if (error) child.emit("error", error);
      else {
        child.emit("spawn");
        if (code !== null) child.emit("exit", code);
      }
    });
    return child;
  };
  return { spawnImpl, calls };
}
const shell = { opened: [], async openExternal(url) { this.opened.push(url); } };

test("store-open: steam URLs go to Steam's launcher, not xdg-open", async () => {
  const { spawnImpl, calls } = fakeSpawn();
  await openStoreTarget(
    { store: "steam", url: "steam://install/291550" },
    { shell, platform: "linux", spawnImpl, access: c => c === "/usr/bin/steam", pathVar: "" }
  );
  assert.deepEqual(calls.map(c => c.cmd), ["/usr/bin/steam"]);
  assert.deepEqual(calls[0].args, ["steam://install/291550"]);
  assert.equal(calls[0].options.detached, true);
  assert.deepEqual(shell.opened, []);

  // no system steam → flatpak Steam
  const flat = fakeSpawn();
  await openSteamUri("steam://install/291550", { spawnImpl: flat.spawnImpl, access: () => false });
  assert.deepEqual(flat.calls[0].args, ["run", "com.valvesoftware.Steam", "steam://install/291550"]);
});

test("store-open: a missing Steam binary with no flatpak falls back to the desktop handler", async () => {
  const { spawnImpl } = fakeSpawn({ error: Object.assign(new Error("spawn flatpak ENOENT"), { code: "ENOENT" }) });
  await openStoreTarget({ store: "steam", url: "steam://install/291550" }, { shell, platform: "linux", spawnImpl, access: () => false, pathVar: "" });
  assert.deepEqual(shell.opened, ["steam://install/291550"]);
});

test("store-open: non-steam schemes check xdg-open's exit code and use the fallback URL", async () => {
  const ok = fakeSpawn({ code: 0 });
  const okShell = { opened: [], async openExternal(url) { this.opened.push(url); } };
  await openStoreTarget(
    { store: "epic", url: "com.epicgames.launcher://apps/ns:cat:App?action=install", fallbackUrl: "https://store.epicgames.com/en-US/browse?q=X" },
    { shell: okShell, platform: "linux", spawnImpl: ok.spawnImpl }
  );
  assert.deepEqual(ok.calls.map(c => c.cmd), ["xdg-open"]);
  assert.deepEqual(okShell.opened, [], "no fallback when the handler worked");

  const broken = fakeSpawn({ code: 3 });
  const fallbackShell = { opened: [], async openExternal(url) { this.opened.push(url); } };
  await openStoreTarget(
    { store: "epic", url: "com.epicgames.launcher://apps/ns:cat:App?action=install", fallbackUrl: "https://store.epicgames.com/en-US/browse?q=X" },
    { shell: fallbackShell, platform: "linux", spawnImpl: broken.spawnImpl }
  );
  assert.deepEqual(fallbackShell.opened, ["https://store.epicgames.com/en-US/browse?q=X"], "dead handler → store page");

  await assert.rejects(openViaXdg("gog:123", { spawnImpl: fakeSpawn({ code: 4 }).spawnImpl }), /xdg-open exited 4/);
  await assert.rejects(
    openStoreTarget({ store: "epic", url: "com.epicgames.launcher://apps/ns:cat:App" }, { shell, platform: "linux", spawnImpl: fakeSpawn({ code: 4 }).spawnImpl }),
    /xdg-open exited 4/
  );
});

test("store-open: PATH steam wins over fixed paths; non-Linux and http(s) stay on shell.openExternal", async () => {
  assert.equal(findSteamBin(c => c === "/snap/bin/steam" || c === "/usr/bin/steam", "/snap/bin:/usr/bin"), "/snap/bin/steam");
  assert.equal(findSteamBin(c => c === "/usr/bin/steam", "/snap/bin:/usr/bin"), "/usr/bin/steam");
  assert.equal(findSteamBin(() => false, ""), undefined);

  const winShell = { opened: [], async openExternal(url) { this.opened.push(url); } };
  const winSpawn = fakeSpawn();
  await openStoreTarget({ store: "steam", url: "steam://install/291550" }, { shell: winShell, platform: "win32", spawnImpl: winSpawn.spawnImpl });
  await openStoreTarget({ store: "gog", url: "https://www.gog.com/account/gameDetails/1" }, { shell: winShell, platform: "linux", spawnImpl: winSpawn.spawnImpl });
  assert.deepEqual(winShell.opened, ["steam://install/291550", "https://www.gog.com/account/gameDetails/1"]);
  assert.equal(winSpawn.calls.length, 0, "no xdg-open for win32 or https targets");
});

test("store-open: a hung xdg-open settles after the wait instead of blocking", async () => {
  const hangSpawn = () => {
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit("spawn")); // never exits
    return child;
  };
  const started = Date.now();
  await openViaXdg("com.epicgames.launcher://apps/ns:cat:App", { spawnImpl: hangSpawn, settleMs: 40 });
  assert.ok(Date.now() - started < 1000, "resolves after the settle window");
});
