/**
 * Playtime pause shortcut smoke: the shortcut freezes/resumes a running session's playtime clock
 * (the game keeps running), toasts in-app and through the desktop overlay, and the Settings card
 * records a new chord, resets it, and turns the shortcut off. The finished session excludes the
 * paused time.
 * Run: node tests/e2e/playtime-shortcut-smoke.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const work = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-playtime-"));
const configDir = path.join(work, "config");
const dataDir = path.join(work, "data");
const stubs = path.join(work, "stubs");
fs.mkdirSync(stubs, { recursive: true });
const sleepStub = path.join(stubs, "sleep.sh");
fs.writeFileSync(sleepStub, "#!/bin/sh\nsleep 60\n");
fs.chmodSync(sleepStub, 0o755);

const env = {
  ...process.env,
  MSP_DISABLE_ONBOARDING: "1",
  MSP_DISABLE_AUTO_ACH: "1",
  MSP_DISABLE_ENRICH: "1",
  XDG_CONFIG_HOME: configDir,
  XDG_DATA_HOME: dataDir,
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.HYPRLAND_INSTANCE_SIGNATURE; // keep this smoke on the Electron global-shortcut backend
const errors = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const launchState = page => page.evaluate(() => window.electron.msp.launch.state());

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

const lastToastText = async page => {
  const texts = await page.locator('[data-testid="inapp-toast"]').allInnerTexts();
  return (texts[texts.length - 1] || "").replace(/\s+/g, " ");
};

const overlayState = app =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter(win => win.mspOverlay && !win.isDestroyed())
      .map(win => ({ visible: win.isVisible(), bounds: win.getBounds() }))
  );

async function overlayText(app) {
  for (let i = 0; i < 30; i += 1) {
    const text = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed() && item.isVisible());
      if (!win) return "";
      try {
        return await win.webContents.executeJavaScript("document.body.innerText");
      } catch {
        return "";
      }
    });
    if (text.trim()) return text.replace(/\s+/g, " ");
    await sleep(100);
  }
  return "";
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
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.mspMainWindow)?.focus());
    await page.bringToFront();
    // Focus-loss auto-pause has its own smoke (focus-pause-smoke); keep this stub's clock free-running.
    await page.evaluate(() => window.electron.updateSetting("mspPlaytimePauseUnfocused", false));

    // A tracked command-runner game: a 60 s sleep session.
    const game = await page.evaluate(
      stub =>
        window.electron.msp.library.create({
          name: "Pause Quest",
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
    assert.equal(started.find(item => item.gameId === game.id).paused, false, "a fresh session is not paused");

    // 1. Toggle pauses playtime: seconds freeze, toast explains, game keeps running.
    await sleep(1300);
    const beforePause = await waitFor(() => launchState(page), list => (list[0]?.seconds || 0) >= 1, 5000, "one second recorded");
    const secondsAtPause = beforePause[0].seconds;
    const pauseResult = await page.evaluate(() => window.electron.msp.playtime.toggle());
    assert.equal(pauseResult.paused, true, "first toggle pauses");
    assert.equal(pauseResult.gameName, "Pause Quest");
    const pausedState = await waitFor(() => launchState(page), list => list[0]?.paused === true, 4000, "state reports paused");
    assert.equal(pausedState[0].seconds, secondsAtPause, "pause freezes the reported clock");
    const toastPaused = await waitFor(() => lastToastText(page), text => /Playtime paused/.test(text), 5000, "paused toast");
    assert.match(toastPaused, /Pause Quest/);
    assert.match(toastPaused, /\d+.* played this session/);
    assert.doesNotMatch(toastPaused, /Achievement unlocked/i, "status toast is not an achievement toast");

    await sleep(1600);
    const stillPaused = await launchState(page);
    assert.equal(stillPaused.length, 1, "the game is still running while playtime is paused");
    assert.equal(stillPaused[0].seconds, secondsAtPause, "no time accrues while paused");
    assert.equal(latestSession().seconds, secondsAtPause, "the persisted session row stays frozen");
    assert.equal(latestSession().ended_at, null, "pausing does not close the session");

    // 2. Toggle resumes: the clock moves again and the toast says how long it was paused.
    await sleep(350);
    const resumeResult = await page.evaluate(() => window.electron.msp.playtime.toggle());
    assert.equal(resumeResult.paused, false, "second toggle resumes");
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 4000, "state reports resumed");
    const toastResumed = await waitFor(() => lastToastText(page), text => /Playtime resumed/.test(text), 5000, "resumed toast");
    assert.match(toastResumed, /Pause Quest/);
    assert.match(toastResumed, /Paused for \d/);
    await waitFor(
      () => launchState(page),
      list => (list[0]?.seconds || 0) >= secondsAtPause + 1,
      5000,
      "playtime advances again after resume"
    );

    // 3. The in-launcher chord toggles too (and matches the App shortcut handler).
    await page.keyboard.press("Control+Alt+P");
    await waitFor(() => launchState(page), list => list[0]?.paused === true, 4000, "Ctrl+Alt+P pauses from the launcher");
    await sleep(400);
    await page.keyboard.press("Control+Alt+P");
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 4000, "Ctrl+Alt+P resumes from the launcher");

    // 4. Settings → General → Playtime card: recorder, reset, enable switch.
    await page.locator('.nav-item[data-nav-path="/settings"]').first().click();
    await page.waitForSelector('[data-testid="playtime-card"]', { timeout: 15000 });
    const playCard = page.locator('[data-testid="playtime-card"]');
    await playCard.scrollIntoViewIfNeeded();
    assert.match((await playCard.locator('[data-testid="set-playtime-hotkey"]').innerText()).replace(/\s+/g, " "), /Ctrl \+? Alt \+? P/);
    assert.match(await playCard.locator('[data-testid="set-playtime-hotkey-status"]').innerText(), /Shortcut active/);
    assert.equal(await page.locator('[data-testid="set-playtime-hotkey-reset"]').count(), 0, "reset only shows for a custom chord");

    await page.locator('[data-testid="set-playtime-hotkey"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="set-playtime-hotkey"]')?.textContent.includes("Press keys"));
    await page.keyboard.press("Control+Alt+K");
    const changed = await waitFor(
      () => page.evaluate(() => window.electron.msp.playtime.hotkeyState()),
      state => state.accelerator === "CommandOrControl+Alt+K" && state.ok === true,
      5000,
      "new chord registers"
    );
    assert.equal(changed.enabled, true);
    const resetVisible = await waitFor(
      () => page.locator('[data-testid="set-playtime-hotkey-reset"]').count(),
      count => count === 1,
      3000,
      "reset shows for the custom chord"
    );
    assert.equal(resetVisible, 1);
    assert.match((await page.locator('[data-testid="set-playtime-hotkey"]').innerText()).replace(/\s+/g, " "), /Ctrl \+? Alt \+? K/);

    // New chord works from the launcher, the old one does not.
    await sleep(400);
    await page.keyboard.press("Control+Alt+K");
    await waitFor(() => launchState(page), list => list[0]?.paused === true, 4000, "new chord pauses");
    await sleep(400);
    await page.keyboard.press("Control+Alt+K");
    await waitFor(() => launchState(page), list => list[0]?.paused === false, 4000, "new chord resumes");
    await sleep(400);
    await page.keyboard.press("Control+Alt+P");
    await sleep(500);
    assert.equal((await launchState(page))[0].paused, false, "old chord no longer toggles playtime");

    await page.locator('[data-testid="set-playtime-hotkey-reset"]').click();
    await waitFor(
      () => page.evaluate(() => window.electron.msp.playtime.hotkeyState()),
      state => state.accelerator === "CommandOrControl+Alt+P" && state.ok === true,
      5000,
      "reset restores the default"
    );

    await page.locator('[data-testid="set-playtime-hotkey-enabled"]').click();
    const off = await waitFor(
      () => page.evaluate(() => window.electron.msp.playtime.hotkeyState()),
      state => state.enabled === false,
      4000,
      "switch off is reported"
    );
    assert.equal(off.enabled, false);
    await waitFor(
      () => page.locator('[data-testid="set-playtime-hotkey-status"]').innerText(),
      text => /Shortcut is off/.test(text),
      3000,
      "off status line"
    );
    await sleep(400);
    await page.keyboard.press("Control+Alt+P");
    await sleep(500);
    assert.equal((await launchState(page))[0].paused, false, "disabled shortcut does not toggle");
    await page.locator('[data-testid="set-playtime-hotkey-enabled"]').click();
    await waitFor(
      () => page.evaluate(() => window.electron.msp.playtime.hotkeyState()),
      state => state.enabled === true && state.ok === true,
      4000,
      "switch on re-registers"
    );

    // 5. Blurred launcher (a game in front) → the desktop overlay toast shows the state.
    await sleep(400);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.mspMainWindow)?.blur());
    await sleep(350);
    const overlayPause = await page.evaluate(() => window.electron.msp.playtime.toggle());
    assert.equal(overlayPause.paused, true, "paused while blurred");
    await waitFor(() => overlayState(app), list => list.some(win => win.visible), 5000, "overlay toast window appears");
    const overlayBody = await overlayText(app);
    assert.match(overlayBody, /Playtime paused/);
    assert.match(overlayBody, /Pause Quest/);
    assert.match(overlayBody, /\d+.* played this session/);

    // 6. While paused, the game's detail page shows the honest state; stopping settles the
    // session with the paused time excluded.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspMainWindow);
      win?.show();
      win?.focus();
    });
    await sleep(300);
    await page.locator('.nav-item[data-nav-path="/library"]').first().click();
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 15000 });
    await page.fill('[data-testid="pnl-search"]', "Pause Quest");
    await page.waitForSelector(`[data-testid="pnl-tile-${game.id}"]`, { timeout: 10000 });
    await page.locator(`[data-testid="pnl-tile-${game.id}"]`).click();
    await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 10000 });
    const pausedChip = page.locator('[data-testid="pnd-playtime-paused"]');
    assert.equal(await pausedChip.count(), 1, "detail hero shows the playtime-paused chip");
    assert.match((await pausedChip.innerText()).replace(/\s+/g, " "), /Playtime paused/);
    await page.evaluate(id => window.electron.msp.launch.stop(id), game.id);
    await waitFor(() => launchState(page), list => list.length === 0, 8000, "game stopped");
    const settled = latestSession();
    const wallElapsed = Math.floor((Date.now() - Date.parse(started[0].startedAt)) / 1000);
    assert.ok(settled.ended_at, "the session is closed");
    assert.ok(Number(settled.seconds) >= 1, `the session kept its active time (${settled.seconds}s)`);
    assert.ok(
      Number(settled.seconds) <= wallElapsed - 2,
      `the session excludes paused time (${settled.seconds}s of ${wallElapsed}s wall)`
    );

    // 7. No game running → the shortcut gives honest feedback instead of silently doing nothing.
    await sleep(400);
    const idleResult = await page.evaluate(() => window.electron.msp.playtime.toggle());
    assert.equal(idleResult.reason, "no-session");
    const idleToast = await waitFor(() => lastToastText(page), text => /No game running/.test(text), 5000, "idle toast");
    assert.match(idleToast, /Playtime is tracked while a game is running/);

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log("playtime shortcut smoke: PASS — pause freezes, resume advances, toasts in-app/overlay, settings recorder + reset + off, settled session excludes paused time");
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("playtime shortcut smoke: FAIL");
  console.error(error);
  process.exit(1);
});
