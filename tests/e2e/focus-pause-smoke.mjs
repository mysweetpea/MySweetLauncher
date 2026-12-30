/**
 * Focus-loss playtime pause smoke (Hyprland active-window stub): while a tracked game runs, the
 * playtime clock pauses when the active window is not the game and resumes when the game is
 * focused again; the Settings → General → Playtime switch turns the behaviour off (and turning it
 * off mid-session resumes the clock); the settled session excludes the unfocused time.
 * Run: node tests/e2e/focus-pause-smoke.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const work = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-focus-"));
const configDir = path.join(work, "config");
const dataDir = path.join(work, "data");
const binDir = path.join(work, "bin");
const runtimeDir = path.join(work, "runtime");
const activeFile = path.join(work, "active-window.json");
const stubLog = path.join(work, "hyprctl.log");
fs.mkdirSync(configDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(binDir, { recursive: true });
fs.mkdirSync(runtimeDir, { recursive: true });
fs.writeFileSync(activeFile, "{}");

// resolve the live Wayland socket to an absolute path before XDG_RUNTIME_DIR is swapped
const rawWayland = process.env.WAYLAND_DISPLAY || "";
const candidateWayland =
  rawWayland && !rawWayland.startsWith("/") && process.env.XDG_RUNTIME_DIR
    ? path.join(process.env.XDG_RUNTIME_DIR, rawWayland)
    : rawWayland;
const waylandSocket = candidateWayland && fs.existsSync(candidateWayland) ? candidateWayland : "";

const sleepStub = path.join(work, "sleep.sh");
fs.writeFileSync(sleepStub, "#!/bin/sh\nsleep 60\n");
fs.chmodSync(sleepStub, 0o755);

// stub hyprctl: `-j activewindow` answers the active-window fixture, other JSON queries empty
// binds, eval answers ok (the overlay/playtime shortcut hosts bind through the same stub).
fs.writeFileSync(
  path.join(binDir, "hyprctl"),
  `#!/bin/sh
printf '%s\\n' "$*" >> "${stubLog}"
if [ "$1" = "-j" ] && [ "$2" = "activewindow" ]; then cat "${activeFile}"; exit 0; fi
if [ "$1" = "-j" ]; then printf '[]\\n'; exit 0; fi
printf 'ok\\n'
`
);
fs.chmodSync(path.join(binDir, "hyprctl"), 0o755);

const env = {
  ...process.env,
  PATH: `${binDir}:${process.env.PATH}`,
  HYPRLAND_INSTANCE_SIGNATURE: "msp-smoke",
  // deterministic Hyprland session: an empty runtime dir hides any real compositor socket, while
  // an absolute WAYLAND_DISPLAY keeps Electron on the test display
  XDG_RUNTIME_DIR: runtimeDir,
  ...(waylandSocket ? { WAYLAND_DISPLAY: waylandSocket } : { WAYLAND_DISPLAY: "" }),
  MSP_DISABLE_ONBOARDING: "1",
  MSP_DISABLE_AUTO_ACH: "1",
  MSP_DISABLE_ENRICH: "1",
  XDG_CONFIG_HOME: configDir,
  XDG_DATA_HOME: dataDir,
};
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const setActivePid = pid => fs.writeFileSync(activeFile, JSON.stringify(pid ? { pid } : {}));
const launchState = page => page.evaluate(() => window.electron.msp.launch.state());
const readSetting = page =>
  page.evaluate(() => window.electron.getSettings().then(settings => settings.mspPlaytimePauseUnfocused));

async function waitFor(read, predicate, timeout = 8000, label = "condition") {
  const started = Date.now();
  let value;
  for (;;) {
    value = await read();
    if (predicate(value)) return value;
    if (Date.now() - started > timeout) throw new Error(`waitFor timed out: ${label} (last: ${JSON.stringify(value)})`);
    await sleep(100);
  }
}

function latestSession() {
  const db = new DatabaseSync(path.join(dataDir, "MySweetLauncher", "mysweetlauncher.db"), { readOnly: true });
  const row = db.prepare("SELECT ended_at, seconds FROM play_sessions ORDER BY id DESC LIMIT 1").get();
  db.close();
  return row;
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
    page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
    page.on("console", message => {
      if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
    });
    await page.waitForFunction(() => Boolean(window.electron?.msp?.library?.create), null, { timeout: 30000 });
    await page.waitForSelector(".topbar nav", { timeout: 30000 });

    // 1. The setting defaults on and is exposed as a working switch in Settings → General → Playtime.
    assert.equal(await readSetting(page), true, "focus-loss auto-pause defaults on");
    await page.locator('.nav-item[data-nav-path="/settings"]').first().click();
    await page.waitForSelector('[data-testid="playtime-card"]', { timeout: 10000 });
    const switchBox = page.locator('[data-testid="set-pause-unfocused"]');
    await switchBox.waitFor({ timeout: 8000 });
    // wait for the capability probe to settle (the hint flips to the supported copy)
    await page.waitForFunction(
      () => document.querySelector('[data-testid="set-pause-unfocused"]')?.closest("label")?.textContent.includes("The clock stops"),
      null,
      { timeout: 8000 }
    );
    assert.equal(await switchBox.isChecked(), true, "settings switch starts checked");
    assert.equal(await switchBox.isDisabled(), false, "Hyprland focus source is reported as available");
    await switchBox.click();
    await waitFor(() => readSetting(page), value => value === false, 4000, "settings switch stores off");
    await switchBox.click();
    await waitFor(() => readSetting(page), value => value === true, 4000, "settings switch stores on");
    await page.locator('.nav-item[data-nav-path="/library"]').first().click();
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 15000 });

    // 2. Launch the tracked sleep stub.
    const game = await page.evaluate(
      stub =>
        window.electron.msp.library.create({
          name: "Focus Quest",
          platform: "PC",
          launchConfig: { runner: "native", executable: stub, args: "", workingDir: "", env: {}, prefix: "" },
          trackingMode: "folder",
        }),
      sleepStub
    );
    assert.ok(game && game.id, "fixture game created");
    await page.evaluate(id => window.electron.msp.launch.play(id), game.id);
    const started = await waitFor(
      () => launchState(page),
      list => list.some(item => item.gameId === game.id && !item.pending),
      8000,
      "game session starts"
    );
    const gamePid = started.find(item => item.gameId === game.id).pid;

    // 3. Focused game → clock runs.
    setActivePid(gamePid);
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 8000, "focused game counts");
    const focusedA = (await launchState(page))[0].seconds;
    await sleep(2400);
    const focusedB = (await launchState(page))[0].seconds;
    assert.ok(focusedB > focusedA, `focused playtime advances (${focusedA}s → ${focusedB}s)`);

    // 4. Another window focused → clock freezes (state + persisted row).
    setActivePid(process.pid);
    const pausedState = await waitFor(() => launchState(page), list => list[0]?.paused === true, 8000, "unfocused game pauses");
    const frozenAt = pausedState[0].seconds;
    await sleep(2600);
    assert.equal((await launchState(page))[0].seconds, frozenAt, "no time accrues while unfocused");
    assert.ok(
      Math.abs(Number(latestSession().seconds) - frozenAt) <= 1,
      `the persisted session row stays frozen (${latestSession().seconds}s vs ${frozenAt}s)`
    );
    assert.equal(latestSession().ended_at, null, "auto-pause does not close the session");

    // 5. Game focused again → clock resumes where it stopped.
    setActivePid(gamePid);
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 8000, "refocused game resumes");
    await sleep(2400);
    assert.ok((await launchState(page))[0].seconds > frozenAt, "playtime advances after refocus");

    // 6. Turning the setting off while unfocused resumes the clock and stops auto-pausing.
    setActivePid(process.pid);
    await waitFor(() => launchState(page), list => list[0]?.paused === true, 8000, "unfocused game pauses again");
    await page.evaluate(() => window.electron.updateSetting("mspPlaytimePauseUnfocused", false));
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 8000, "disabling resumes the clock");
    const offA = (await launchState(page))[0].seconds;
    await sleep(2500);
    assert.ok((await launchState(page))[0].seconds > offA, "clock runs with the setting off while unfocused");

    // 7. Turning it back on while unfocused pauses again; refocus resumes.
    await page.evaluate(() => window.electron.updateSetting("mspPlaytimePauseUnfocused", true));
    await waitFor(() => launchState(page), list => list[0]?.paused === true, 8000, "re-enabled setting pauses while unfocused");
    setActivePid(gamePid);
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 8000, "final refocus resumes");

    // 8. Stop the game: the finished session excludes the unfocused time.
    const lastSeconds = (await launchState(page))[0].seconds;
    const wallElapsed = Math.floor((Date.now() - Date.parse(started[0].startedAt)) / 1000);
    await page.evaluate(id => window.electron.msp.launch.stop(id), game.id);
    await waitFor(() => launchState(page), list => list.length === 0, 8000, "game stopped");
    const settled = latestSession();
    assert.ok(settled.ended_at, "the session is closed");
    assert.ok(Number(settled.seconds) >= 1, `the session kept its active time (${settled.seconds}s)`);
    assert.ok(
      Number(settled.seconds) <= lastSeconds + 2,
      `settled time matches the tracked clock (${settled.seconds}s vs ${lastSeconds}s)`
    );
    assert.ok(
      Number(settled.seconds) <= wallElapsed - 2,
      `the session excludes unfocused time (${settled.seconds}s of ${wallElapsed}s wall)`
    );

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log(
      "focus pause smoke: PASS — unfocused game pauses, focus resumes, setting switch works live, settled session excludes unfocused time"
    );
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("focus pause smoke: FAIL");
  console.error(error);
  process.exit(1);
});
