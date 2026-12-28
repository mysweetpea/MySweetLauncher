/**
 * Hyprland overlay-shortcut smoke: with HYPRLAND_INSTANCE_SIGNATURE set and a stub `hyprctl` on
 * PATH, the app binds the overlay chord with `hl.bind(..., hl.dsp.exec_cmd(...), { dont_inhibit = true })`,
 * turns a trigger-file append into the overlay menu (the bind's exec command), re-binds after the
 * bind disappears, unbinds when the chord changes or the switch is turned off, and refuses a
 * chord Hyprland already owns.
 * Run: node tests/e2e/hyprland-shortcut-smoke.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const work = mkdtempSync(path.join(tmpdir(), "msp-e2e-hypr-"));
const configDir = path.join(work, "config");
const dataDir = path.join(work, "data");
const binDir = path.join(work, "bin");
const bindLog = path.join(work, "hyprctl.log");
const bindsFile = path.join(work, "binds.json");
const failOnceFile = path.join(work, "fail-once");
mkdirSync(configDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
mkdirSync(binDir, { recursive: true });
writeFileSync(bindsFile, "[]");
writeFileSync(failOnceFile, "1"); // make the first startup read fail: the bridge must retry, not silently fall back

// stub hyprctl: -j binds fails once, then prints the binds file; eval logs the Lua and answers "ok"
writeFileSync(
  path.join(binDir, "hyprctl"),
  `#!/bin/sh
printf '%s\\n' "$*" >> "${bindLog}"
case "$1" in
  -j)
    if [ -f "${failOnceFile}" ]; then rm -f "${failOnceFile}"; printf 'error: busy\\n'; exit 1; fi
    cat "${bindsFile}" ;;
  *) printf 'ok\\n' ;;
esac
`
);
chmodSync(path.join(binDir, "hyprctl"), 0o755);

const env = {
  ...process.env,
  PATH: `${binDir}:${process.env.PATH}`,
  HYPRLAND_INSTANCE_SIGNATURE: "msp-smoke",
  XDG_RUNTIME_DIR: work,
  MSP_DISABLE_ONBOARDING: "1",
  MSP_DISABLE_AUTO_ACH: "1",
  MSP_DISABLE_ENRICH: "1",
  XDG_CONFIG_HOME: configDir,
  XDG_DATA_HOME: dataDir,
};
delete env.ELECTRON_RUN_AS_NODE;
const userData = path.join(configDir, "MySweetLauncher");
const triggerFile = path.join(userData, "overlay-hotkey.trigger");
const recordFile = path.join(userData, "overlay-hotkey.json");
const playtimeTrigger = path.join(userData, "playtime-hotkey.trigger");
const playtimeRecord = path.join(userData, "playtime-hotkey.json");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const luaCalls = () => (existsSync(bindLog) ? readFileSync(bindLog, "utf8").split("\n").filter(line => line.startsWith("eval ")) : []);
const lastBind = chord => luaCalls().filter(line => line.includes(`hl.bind("${chord}"`)).pop() || "";
const overlayWindows = app => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.mspOverlay && !w.isDestroyed()).map(w => w.webContents.getURL()));

async function waitOpen(app, wanted, timeout = 4000) {
  const started = Date.now();
  let seen = [];
  while (Date.now() - started < timeout) {
    seen = await overlayWindows(app);
    if (seen.length === wanted) return seen;
    await sleep(100);
  }
  return seen;
}

async function waitFor(read, predicate, timeout = 6000) {
  const started = Date.now();
  let value;
  while (Date.now() - started < timeout) {
    value = await read();
    if (predicate(value)) return value;
    await sleep(120);
  }
  return value;
}

async function main() {
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  try {
    const page = await app.firstWindow({ timeout: 90000 });
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
    await sleep(500);

    // 1. startup: the first hyprctl read fails, the bridge retries, then binds the chord, records it
    // and creates the trigger file (never settling on the inert Wayland globalShortcut portal)
    const state = await waitFor(
      () => page.evaluate(() => window.electron.msp.overlay.hotkeyState()),
      value => value && value.backend === "hyprland" && value.ok === true,
      12000
    );
    assert.equal(state.backend, "hyprland", "the Hyprland bridge owns the shortcut after a retry");
    assert.equal(state.ok, true, `bound without error after the startup retry (${state.error})`);
    const bind = lastBind("CTRL + ALT + O");
    assert.ok(
      bind.includes('hl.bind("CTRL + ALT + O"') && bind.includes("dont_inhibit = true"),
      `binds CTRL + ALT + O with dont_inhibit: ${bind}`
    );
    assert.ok(bind.includes(triggerFile.replace(/'/g, `'\\''`)), "the bind appends to the userData trigger file");
    assert.equal(readFileSync(recordFile, "utf8"), JSON.stringify({ chord: "CTRL + ALT + O" }));
    assert.equal(existsSync(triggerFile), true);

    // the playtime pause shortcut rides the same bridge with its own chord + trigger file
    const playtimeState = await waitFor(
      () => page.evaluate(() => window.electron.msp.playtime.hotkeyState()),
      value => value && value.backend === "hyprland" && value.ok === true,
      12000
    );
    assert.equal(playtimeState.backend, "hyprland", "the Hyprland bridge owns the playtime shortcut");
    assert.equal(playtimeState.ok, true, `playtime chord bound (${playtimeState.error})`);
    assert.equal(playtimeState.accelerator, "CommandOrControl+Alt+P");
    const playtimeBind = lastBind("CTRL + ALT + P");
    assert.ok(
      playtimeBind.includes('hl.bind("CTRL + ALT + P"') && playtimeBind.includes("dont_inhibit = true"),
      `binds CTRL + ALT + P with dont_inhibit: ${playtimeBind}`
    );
    assert.ok(playtimeBind.includes(playtimeTrigger.replace(/'/g, `'\\''`)), "the playtime bind appends to its own trigger file");
    assert.equal(readFileSync(playtimeRecord, "utf8"), JSON.stringify({ chord: "CTRL + ALT + P" }));
    assert.equal(existsSync(playtimeTrigger), true);

    // its trigger append runs the pause toggle (with no game running the shortcut answers honestly)
    execFileSync("sh", ["-c", `printf x >> '${playtimeTrigger}'`]);
    let idleToast = "";
    for (let i = 0; i < 40; i += 1) {
      idleToast = await page.evaluate(() => [...document.querySelectorAll('[data-testid="inapp-toast"]')].map(el => el.textContent).join(" "));
      if (/No game running/.test(idleToast)) break;
      await sleep(100);
    }
    assert.match(idleToast, /No game running/, "the playtime trigger runs the pause toggle");

    // 2. the bind's command (a shell append) toggles the overlay menu — this is what the hotkey runs
    execFileSync("sh", ["-c", `printf x >> '${triggerFile}'`]);
    assert.equal((await waitOpen(app, 1)).length, 1, "trigger append opens the overlay");
    await sleep(500); // toggleMenu ignores a close within 400 ms of an open
    execFileSync("sh", ["-c", `printf x >> '${triggerFile}'`]);
    assert.equal((await waitOpen(app, 0)).length, 0, "second append closes it");
    await sleep(300);

    // 3. Hyprland reload wiped the bind: the re-assert timer reinstalls it (no settings write)
    writeFileSync(bindsFile, "[]");
    const reasserted = await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + O"')).length, n => n >= 2, 14000);
    assert.ok(reasserted >= 2, "the disappeared bind is reinstalled by the re-assert timer");

    // 4. new chord: the old bind is released and the new one installed
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkey", "CommandOrControl+Alt+K"));
    await waitFor(() => luaCalls().some(line => line.includes('hl.unbind("CTRL + ALT + O")')), Boolean);
    await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + K"')).length, n => n >= 1);
    const changed = await page.evaluate(() => window.electron.msp.overlay.hotkeyState());
    assert.equal(changed.accelerator, "CommandOrControl+Alt+K");
    assert.equal(changed.ok, true);
    assert.equal(readFileSync(recordFile, "utf8"), JSON.stringify({ chord: "CTRL + ALT + K" }));

    // playtime chord: a new setting releases its old bind and installs the new one
    await page.evaluate(() => window.electron.updateSetting("mspPlaytimeHotkey", "CommandOrControl+Alt+L"));
    await waitFor(() => luaCalls().some(line => line.includes('hl.unbind("CTRL + ALT + P")')), Boolean);
    await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + L"')).length, n => n >= 1);
    const playChanged = await page.evaluate(() => window.electron.msp.playtime.hotkeyState());
    assert.equal(playChanged.accelerator, "CommandOrControl+Alt+L");
    assert.equal(playChanged.ok, true);
    assert.equal(readFileSync(playtimeRecord, "utf8"), JSON.stringify({ chord: "CTRL + ALT + L" }));
    const pUnbinds = luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + L")')).length;
    const pBinds = luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + P"')).length;
    await page.evaluate(() => window.electron.updateSetting("mspPlaytimeHotkey", "CommandOrControl+Alt+P"));
    await waitFor(() => luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + L")')).length, n => n > pUnbinds);
    await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + P"')).length, n => n > pBinds);
    assert.equal((await page.evaluate(() => window.electron.msp.playtime.hotkeyState())).ok, true);

    // 5. a chord Hyprland already owns is refused and the previous chord comes back
    writeFileSync(bindsFile, JSON.stringify([{ modmask: 12, key: "J", dispatcher: "HL.Dispatcher(exec_cmd)" }]));
    const kUnbinds = luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + K")')).length;
    const kBinds = luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + K"')).length;
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkey", "CommandOrControl+Alt+J"));
    await waitFor(() => luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + K")')).length, n => n > kUnbinds);
    await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + K"')).length, n => n > kBinds);
    const conflict = await page.evaluate(() => window.electron.msp.overlay.hotkeyState());
    assert.equal(conflict.ok, false, "the taken chord is reported as not bound");
    assert.equal(conflict.error, "That shortcut is already used in Hyprland");
    assert.equal(luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + J"')).length, 0, "the taken chord is never bound");
    assert.equal(readFileSync(recordFile, "utf8"), JSON.stringify({ chord: "CTRL + ALT + K" }), "the old chord is restored");
    writeFileSync(bindsFile, "[]");

    // 6. the switch off removes the bind; on brings it back
    const kUnbindsOff = luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + K")')).length;
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkeyEnabled", false));
    await waitFor(() => luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + K")')).length, n => n > kUnbindsOff);
    const off = await page.evaluate(() => window.electron.msp.overlay.hotkeyState());
    assert.equal(off.enabled, false);
    assert.equal(existsSync(recordFile), false, "turning the shortcut off drops the chord record");
    const kBindsOff = luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + K"')).length;
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkeyEnabled", true));
    await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + K"')).length, n => n > kBindsOff);
    assert.equal((await page.evaluate(() => window.electron.msp.overlay.hotkeyState())).ok, true);

    // 7. the settings card shows the Hyprland status line
    const oBinds = luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + O"')).length;
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkey", "CommandOrControl+Alt+O"));
    await waitFor(() => luaCalls().filter(line => line.includes('hl.bind("CTRL + ALT + O"')).length, n => n > oBinds);
    await page.locator('.nav-item[data-nav-path="/settings"]').first().click();
    await page.waitForSelector('[data-testid="overlay-card"]', { timeout: 15000 });
    const status = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="set-overlay-hotkey-status"]');
      return line ? line.innerText : "";
    });
    assert.match(status, /Active in Hyprland, works in fullscreen games/);
    const playtimeCardStatus = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="set-playtime-hotkey-status"]');
      return line ? line.innerText : "";
    });
    assert.match(playtimeCardStatus, /Active in Hyprland, works in fullscreen games/);

    // 8. quitting releases both binds
    const quitOUnbinds = luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + O")')).length;
    const quitPUnbinds = luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + P")')).length;
    await app.close();
    await waitFor(() => luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + O")')).length, n => n > quitOUnbinds);
    await waitFor(() => luaCalls().filter(line => line.includes('hl.unbind("CTRL + ALT + P")')).length, n => n > quitPUnbinds);
    console.log("hyprland shortcut smoke: PASS — bind + dont_inhibit, trigger toggles the overlay, re-assert, rebind, conflict, off/on, status line");
  } finally {
    await app.close().catch(() => {});
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("hyprland shortcut smoke: FAIL —", error && error.stack ? error.stack : error);
  process.exit(1);
});
