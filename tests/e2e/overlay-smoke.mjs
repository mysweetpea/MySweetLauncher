/**
 * Launcher overlay host smoke: toast sizing + teardown, crash recovery, menu toggle/focus/Escape,
 * open-launcher action, hotkey registration.
 * Run: node tests/e2e/overlay-smoke.mjs
 */
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-overlay-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-overlay-data-"));
const stubsDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-overlay-stubs-"));
const sleepStub = path.join(stubsDir, "sleep.sh");
writeFileSync(sleepStub, "#!/bin/sh\nsleep 60\n");
chmodSync(sleepStub, 0o755);
const env = {
  ...process.env,
  MSP_DISABLE_ONBOARDING: "1",
  MSP_DISABLE_AUTO_ACH: "1",
  MSP_DISABLE_ENRICH: "1",
  XDG_CONFIG_HOME: configDir,
  XDG_DATA_HOME: dataDir,
};
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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

const overlayState = app =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter(win => win.mspOverlay)
      .map(win => ({
        id: win.id,
        visible: win.isVisible(),
        focused: win.isFocused(),
        bounds: win.getBounds(),
        url: win.webContents.getURL(),
      }))
  );

async function overlayText(app) {
  return app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed());
    if (!win) return "";
    try {
      return await win.webContents.executeJavaScript("document.body.innerText");
    } catch {
      return "";
    }
  });
}

async function waitOverlayCount(app, expected, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const state = await overlayState(app);
    if (state.length === expected) return state;
    await sleep(100);
  }
  return overlayState(app);
}

async function main() {
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  const attached = new WeakSet();
  const attachPageErrors = target => {
    if (!target || attached.has(target)) return;
    attached.add(target);
    target.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
    target.on("console", message => {
      if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
    });
  };
  app.on("window", attachPageErrors);
  try {
    const page = await app.firstWindow({ timeout: 90000 });
    attachPageErrors(page);
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
    // The in-app toast path depends on the launcher actually holding focus (the WM may take a
    // beat to activate a freshly mapped window).
    for (let i = 0; i < 50; i += 1) {
      const mainFocused = await app.evaluate(({ BrowserWindow }) =>
        Boolean(BrowserWindow.getAllWindows().find(win => win.mspMainWindow)?.isFocused())
      );
      if (mainFocused) break;
      await sleep(100);
    }
    assert.equal(
      await app.evaluate(({ BrowserWindow }) => Boolean(BrowserWindow.getAllWindows().find(win => win.mspMainWindow)?.isFocused())),
      true,
      "launcher window takes focus before the in-app toast check"
    );
    assert.deepEqual(await overlayState(app), [], "no overlay window exists at idle");
    assert.equal(
      await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("CommandOrControl+Alt+O")),
      true,
      "overlay hotkey is registered"
    );

    // Focused launcher → the toast renders inside the launcher DOM; no overlay window is created.
    await page.evaluate(() => window.electron.msp.achievements.testToast());
    await page.waitForSelector('[data-testid="inapp-toast"]', { timeout: 8000 });
    const inAppText = (await page.locator('[data-testid="inapp-toast"]').first().innerText()).replace(/\s+/g, " ");
    assert.match(inAppText, /Achievement unlocked/i);
    assert.match(inAppText, /Test achievement unlocked/i);
    assert.match(inAppText, /Rare · 2%/);
    assert.deepEqual(await overlayState(app), [], "focused launcher toast opens no overlay window");
    const inAppSound = await page.evaluate(() => window.__mspInAppSound || null);
    assert.equal(inAppSound && inAppSound.tone, "rare", "in-launcher toast plays its own chime");

    // Blur the launcher (a game is in front) → the desktop overlay toast takes over. The overlay
    // window hugs the card: height equals the stack's measured content height, not a fixed capacity.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(item => item.mspMainWindow)?.blur();
    });
    await sleep(300);
    await page.evaluate(() => window.electron.msp.achievements.testToast());
    let state = [];
    for (let i = 0; i < 60; i += 1) {
      state = await overlayState(app);
      if (state.some(win => win.visible)) break;
      await sleep(100);
    }
    const visibleToast = state.find(win => win.visible);
    assert.ok(visibleToast, "overlay toast becomes visible when the launcher is not focused");
    const singleStack = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed());
      return win ? win.webContents.executeJavaScript("Math.ceil(document.getElementById('stack').getBoundingClientRect().height)") : 0;
    });
    assert.ok(Math.abs(visibleToast.bounds.width - 430) <= 2, `toast width close to 430 (got ${visibleToast.bounds.width})`);
    assert.ok(singleStack > 40 && singleStack < 200, `single toast card is compact (got ${singleStack})`);
    assert.ok(
      Math.abs(visibleToast.bounds.height - singleStack) <= 2,
      `overlay window height hugs the card (window ${visibleToast.bounds.height}, content ${singleStack})`
    );
    const toastText = await overlayText(app);
    assert.match(toastText, /Test achievement unlocked/i);
    assert.match(toastText, /ACHIEVEMENT UNLOCKED/i);
    assert.match(toastText, /Rare · 2%/, "rated toasts show the rarity chip");
    const sound = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed());
      return win ? win.webContents.executeJavaScript("window.__mspOverlaySound || null") : null;
    });
    assert.equal(sound && sound.tone, "rare", "overlay page plays the unlock chime itself");
    assert.equal(await waitOverlayCount(app, 0, 18000).then(list => list.length), 0, "toast window is destroyed after dismissal + linger");

    // Two toasts stack inside the same window, which grows to exactly the two-card height.
    await page.evaluate(() => Promise.all([
      window.electron.msp.achievements.testToast(),
      window.electron.msp.achievements.testToast(),
    ]));
    let twoStack = 0;
    let stackedH = 0;
    for (let i = 0; i < 60; i += 1) {
      const snap = await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed());
        if (!win || win.isDestroyed() || !win.isVisible()) return { visible: false, h: 0, winH: 0 };
        const h = await win.webContents.executeJavaScript("Math.ceil(document.getElementById('stack').getBoundingClientRect().height)");
        return { visible: true, h, winH: win.getBounds().height };
      });
      twoStack = snap.h || 0;
      stackedH = snap.winH || 0;
      if (snap.visible && twoStack > singleStack + 40 && Math.abs(stackedH - twoStack) <= 2) break;
      await sleep(100);
    }
    state = await overlayState(app);
    const stackedWin = state.find(win => win.visible);
    assert.ok(stackedWin && twoStack > singleStack + 40, `stacked toasts grow the surface (${singleStack} → ${twoStack})`);
    assert.ok(
      Math.abs(stackedWin.bounds.height - twoStack) <= 2,
      `stacked window hugs both cards (window ${stackedWin.bounds.height}, content ${twoStack})`
    );
    assert.equal(await waitOverlayCount(app, 0, 19000).then(list => list.length), 0, "stacked toast window is destroyed after the last card");

    // Bring the launcher back to focus for the menu checks below.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspMainWindow);
      win?.show();
      win?.focus();
    });
    await sleep(400);

    // Seed one recent unlock so the menu list is real data, not only empty states.
    await page.evaluate(async () => {
      const game = await window.electron.msp.library.create({ name: "Overlay Quest", platform: "PC" });
      await window.electron.msp.achievements.save({
        gameId: game.id,
        achievement: { apiName: "ACH_OVERLAY", name: "First Light", description: "Overlay fixture" },
      });
      await window.electron.msp.achievements.unlock({
        gameId: game.id,
        apiName: "ACH_OVERLAY",
        unlocked: true,
        time: Math.floor(Date.now() / 1000),
      });
    });

    // Menu panel via the exposed toggle: panel content, focus, Escape closes it.
    await page.evaluate(() => window.electron.msp.overlay.toggle());
    let menuWin = null;
    for (let i = 0; i < 60; i += 1) {
      menuWin = (await overlayState(app)).find(win => win.visible);
      if (menuWin) break;
      await sleep(100);
    }
    assert.ok(menuWin, "menu overlay becomes visible");
    assert.ok(Math.abs(menuWin.bounds.width - 760) <= 2, `menu width close to 760 (got ${menuWin.bounds.width})`);
    assert.ok(Math.abs(menuWin.bounds.height - 480) <= 2, `menu height close to 480 (got ${menuWin.bounds.height})`);
    const menuText = await overlayText(app);
    assert.match(menuText, /Now playing/);
    assert.match(menuText, /No game running/);
    assert.match(menuText, /Recent achievements/);
    assert.match(menuText, /First Light/);
    assert.match(menuText, /Overlay Quest/);
    assert.match(menuText, /Open launcher/);
    let focused = false;
    for (let i = 0; i < 20; i += 1) {
      focused = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay);
        return Boolean(win && win.isFocused());
      });
      if (focused) break;
      await sleep(100);
    }
    assert.equal(focused, true, "menu overlay takes keyboard focus");
    const overlayPage = app.windows().filter(item => !item.isClosed() && item.url().includes("overlay-page.html")).pop();
    assert.ok(overlayPage, "overlay page is reachable for keyboard input");
    attachPageErrors(overlayPage);
    try {
      await overlayPage.keyboard.press("Escape");
    } catch (error) {
      if (!overlayPage.isClosed()) throw error;
    }
    assert.equal(await waitOverlayCount(app, 0, 4000).then(list => list.length), 0, "Escape closes the menu");

    // Hide the main window, open the menu, and use Open launcher to bring it back.
    for (let i = 0; i < 20; i += 1) {
      const mainFocused = await app.evaluate(({ BrowserWindow }) => Boolean(BrowserWindow.getAllWindows().find(win => win.mspMainWindow)?.isFocused()));
      if (mainFocused) break;
      await sleep(100);
    }
    await page.evaluate(() => window.electron.closeWindow());
    let mainHidden = false;
    for (let i = 0; i < 20; i += 1) {
      mainHidden = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.mspMainWindow)?.isVisible() === false);
      if (mainHidden) break;
      await sleep(100);
    }
    assert.equal(mainHidden, true, "closeWindow hides the main launcher window");
    await page.evaluate(() => window.electron.msp.overlay.toggle());
    for (let i = 0; i < 60; i += 1) {
      menuWin = (await overlayState(app)).find(win => win.visible);
      if (menuWin) break;
      await sleep(100);
    }
    assert.ok(menuWin, "menu opens while the launcher is hidden in the tray");
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay);
      if (win) await win.webContents.executeJavaScript('document.querySelector("[data-testid=overlay-open-launcher]").click()');
    });
    assert.equal(await waitOverlayCount(app, 0, 4000).then(list => list.length), 0, "Open launcher closes the overlay");
    let mainVisible = false;
    for (let i = 0; i < 25; i += 1) {
      mainVisible = await app.evaluate(({ BrowserWindow }) => Boolean(BrowserWindow.getAllWindows().find(item => item.mspMainWindow)?.isVisible()));
      if (mainVisible) break;
      await sleep(100);
    }
    assert.equal(mainVisible, true, "Open launcher shows the main window");

    // With a game running the menu centers on that game: its session, its achievement ledger
    // (not the library-wide recent list), and a Stop button that actually ends the session.
    const running = await page.evaluate(
      stub =>
        window.electron.msp.library.create({
          name: "Overlay Sprint",
          platform: "PC",
          launchConfig: { runner: "native", executable: stub, args: "", workingDir: "", env: {}, prefix: "" },
          trackingMode: "folder",
        }),
      sleepStub
    );
    assert.ok(running && running.id, "running fixture game created");
    await page.evaluate(async gameId => {
      await window.electron.msp.achievements.save({
        gameId,
        achievement: { apiName: "ACH_FIRST", name: "First Light", description: "Fixture unlock" },
      });
      await window.electron.msp.achievements.save({
        gameId,
        achievement: { apiName: "ACH_SECOND", name: "Second Wind", description: "Still locked" },
      });
      await window.electron.msp.achievements.unlock({
        gameId,
        apiName: "ACH_FIRST",
        unlocked: true,
        time: Math.floor(Date.now() / 1000),
      });
    }, running.id);
    await page.evaluate(id => window.electron.msp.launch.play(id), running.id);
    await waitFor(
      () => page.evaluate(() => window.electron.msp.launch.state()),
      stateList => stateList.some(item => item.gameId === running.id && !item.pending),
      8000,
      "fixture game running"
    );
    await page.evaluate(() => window.electron.msp.overlay.toggle());
    menuWin = await waitFor(
      () => overlayState(app).then(list => list.find(win => win.visible)),
      Boolean,
      6000,
      "menu overlay opens while a game is running"
    );
    const runningText = await waitFor(
      () => overlayText(app),
      text => /Achievements/.test(text) && /Overlay Sprint/.test(text),
      4000,
      "running-game menu text"
    );
    assert.match(runningText, /Now playing/);
    assert.match(runningText, /Overlay Sprint/);
    assert.match(runningText, /Stop game/);
    assert.match(runningText, /Achievements/);
    assert.match(runningText, /First Light/);
    assert.match(runningText, /Second Wind/);
    assert.match(runningText, /1 \/ 2/, "menu reports the current game's progress");
    const progressState = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed());
      if (!win) return null;
      return JSON.parse(
        await win.webContents.executeJavaScript(
          'JSON.stringify({ hidden: document.getElementById("ach-progress").hidden, transform: document.getElementById("ach-progress-fill").style.transform, now: document.getElementById("ach-progress").getAttribute("aria-valuenow") })'
        )
      );
    });
    assert.equal(progressState && progressState.hidden, false, "progress bar is shown for the running game");
    assert.match(progressState.transform, /scaleX\(0\.5\)/, "progress fill is half way (1 of 2)");
    assert.equal(progressState.now, "50");
    assert.doesNotMatch(runningText, /Recent achievements/, "running game replaces the library-wide recent list");
    assert.doesNotMatch(runningText, /Overlay Quest/, "another game's unlock is not shown for the running game");
    const stopped = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspOverlay && !item.isDestroyed());
      if (!win) return false;
      return win.webContents.executeJavaScript(
        '(() => { const button = document.querySelector("[data-testid=overlay-stop-0]"); if (!button) return false; button.click(); return true; })()'
      );
    });
    assert.equal(stopped, true, "Stop button is reachable in the overlay menu");
    await waitFor(
      () => page.evaluate(() => window.electron.msp.launch.state()),
      stateList => !stateList.some(item => item.gameId === running.id),
      8000,
      "Stop ends the running session"
    );
    const stoppedText = await waitFor(
      () => overlayText(app),
      text => /No game running/.test(text),
      4000,
      "menu returns to the idle state after stopping"
    );
    assert.match(stoppedText, /No game running/, "menu returns to the idle state after stopping");
    assert.match(stoppedText, /Recent achievements/, "idle menu falls back to recent achievements");
    await page.evaluate(() => window.electron.msp.overlay.toggle());
    assert.equal(await waitOverlayCount(app, 0, 4000).then(list => list.length), 0, "menu closes after the running-game check");

    // The same chord typed into the focused launcher opens the menu (main-process global
    // shortcut covers games; this covers the launcher window on desktops where X grabs are absent).
    const waitMenuOpen = async () => {
      for (let i = 0; i < 25; i += 1) {
        const list = await overlayState(app);
        if (list.some(win => win.visible && Math.abs(win.bounds.width - 760) <= 2)) return true;
        await sleep(100);
      }
      return false;
    };
    await page.bringToFront();
    await page.keyboard.press("Control+Alt+O");
    assert.equal(await waitMenuOpen(), true, "Ctrl+Alt+O opens the overlay menu from the launcher");
    await sleep(500); // the toggle ignores a close within 400 ms of an open
    await page.evaluate(() => window.electron.msp.overlay.toggle());
    await waitOverlayCount(app, 0, 4000);

    // Overlay shortcut setting: a new accelerator replaces the old chord, and turning the switch
    // off stops both the global shortcut and the in-launcher chord.
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkey", "CommandOrControl+Alt+K"));
    await sleep(500);
    const newHotkeyState = await page.evaluate(() => window.electron.msp.overlay.hotkeyState());
    assert.equal(newHotkeyState.accelerator, "CommandOrControl+Alt+K");
    assert.equal(newHotkeyState.ok, true, `the new shortcut registers (${newHotkeyState.error})`);
    await page.bringToFront();
    await page.keyboard.press("Control+Alt+K");
    assert.equal(await waitMenuOpen(), true, "the new shortcut opens the overlay menu");
    await sleep(500);
    await page.evaluate(() => window.electron.msp.overlay.toggle());
    await waitOverlayCount(app, 0, 4000);
    await page.keyboard.press("Control+Alt+O");
    assert.equal(await waitMenuOpen(), false, "the old shortcut no longer opens the menu");

    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkeyEnabled", false));
    await sleep(500);
    assert.equal((await page.evaluate(() => window.electron.msp.overlay.hotkeyState())).enabled, false, "switch off is reported");
    await page.keyboard.press("Control+Alt+K");
    assert.equal(await waitMenuOpen(), false, "no shortcut opens the menu while disabled");
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkeyEnabled", true));
    await page.evaluate(() => window.electron.updateSetting("mspOverlayHotkey", "CommandOrControl+Alt+O"));
    await sleep(500);

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log("overlay smoke: PASS — focused in-app toast (no overlay window) + chime, exact-fit overlay surface on blur, menu focus/Escape, Open launcher, hotkey + shortcut setting");
  } finally {
    await app.close().catch(() => {});
    rmSync(configDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(stubsDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("overlay smoke: FAIL");
  console.error(error);
  process.exit(1);
});
