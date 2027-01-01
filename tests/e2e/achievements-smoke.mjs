/**
 * MySweetLauncher achievements smoke test (Phase 9 exit evidence, CI-safe).
 *
 * Fixture HOME + two fake game folders:
 *  - RealQuest: Goldberg layout (steam_settings/steam_appid.txt = 1175460)
 *  - PlainGame: no emulator config (must never be matched or show achievements)
 * Writes Goldberg-format unlock files into the game's Proton prefix while the
 * app's watcher runs → toast → hub progress → detail list → restart persistence.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-achievements-"));
const home = path.join(workDir, "home");
const dataDir = path.join(home, ".local/share/MySweetLauncher");

function goldbergSavePath(gameId, appid) {
  return path.join(
    dataDir,
    "prefixes",
    gameId,
    "pfx",
    "drive_c",
    "users",
    "steamuser",
    "AppData",
    "Roaming",
    "Goldberg SteamEmu Saves",
    appid,
    "achievements.json"
  );
}

function writeGoldberg(gameId, appid, map) {
  const target = goldbergSavePath(gameId, appid);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(map));
  // bump mtime so the watcher sees a change even within the same filesystem tick
  const later = new Date(Date.now() + Math.random() * 1000);
  fs.utimesSync(target, later, later);
}

const errors = [];
let appRef = null;

async function launch() {
  const env = {
    ...process.env,
    MSP_DISABLE_ONBOARDING: "1",
    MSP_DISABLE_AUTO_ACH: "1",
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local/share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"],
    cwd: appRoot,
    env,
    timeout: 90000,
  });
  appRef = app;
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") {
      const locUrl = message.location()?.url || "";
      errors.push(`console.error: ${message.text()}${locUrl ? " " + locUrl : ""}`);
    }
  });
  await page.waitForFunction(() => Boolean(window.electron?.msp?.achievements), null, {
    timeout: 20000,
  });
  // make sure React + the toast listener are mounted before any unlock is emitted
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  await page.waitForTimeout(300);
  return { app, page };
}

async function inAppToastText(page, timeout = 15000, match = null) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const text = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="inapp-toast"]')]
        .map(node => node.innerText)
        .join("\n")
    );
    if (text && (!match || match.test(text))) return text;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return "";
}

const visibleOverlayWindows = app =>
  app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter(
        item => !item.isDestroyed() && item.mspOverlay && item.isVisible()
      ).length
  );

async function overlayToastText(app, timeout = 25000, match = null) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const text = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(
        item => !item.isDestroyed() && item.isAlwaysOnTop() && item.isVisible()
      );
      if (!win) return "";
      try {
        return await win.webContents.executeJavaScript("document.body.innerText");
      } catch {
        return "";
      }
    });
    if (text && (!match || match.test(text))) return text;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return "";
}

async function focusMain(app) {
  await app.evaluate(async ({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(win => win.mspMainWindow);
    if (!main || main.isDestroyed())
      throw new Error("Main window not found in focusMain");
    main.show();
    main.focus();
    const start = Date.now();
    while (!main.isFocused() && Date.now() - start < 3000)
      await new Promise(resolve => setTimeout(resolve, 50));
    if (!main.isFocused())
      throw new Error("Main window did not become focused within 3s");
  });
}

async function quit(app) {
  try {
    await app.evaluate(({ app: electronApp }) =>
      setTimeout(() => electronApp.quit(), 50)
    );
  } catch {
    // already gone
  }
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 5000);
    try {
      app.process().once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
  appRef = null;
}

async function main() {
  // ---------- fixture games on disk
  const realDir = path.join(home, "games/RealQuest");
  fs.mkdirSync(path.join(realDir, "steam_settings"), { recursive: true });
  fs.writeFileSync(path.join(realDir, "steam_settings", "steam_appid.txt"), "1175460\n");
  fs.writeFileSync(path.join(realDir, "RealQuest.exe"), Buffer.alloc(2048, 1));
  const plainDir = path.join(home, "games/PlainGame");
  fs.mkdirSync(plainDir, { recursive: true });
  fs.writeFileSync(path.join(plainDir, "PlainGame.exe"), Buffer.alloc(1024, 2));

  const first = await launch();
  const page = first.page;

  // create both library entries through the real IPC
  const created = await page.evaluate(
    ([realDirArg, plainDirArg]) =>
      Promise.all([
        window.electron.msp.library.create({
          name: "RealQuest",
          launchConfig: {
            runner: "proton",
            executable: `${realDirArg}/RealQuest.exe`,
            workingDir: realDirArg,
          },
        }),
        window.electron.msp.library.create({
          name: "PlainGame",
          launchConfig: {
            runner: "proton",
            executable: `${plainDirArg}/PlainGame.exe`,
            workingDir: plainDirArg,
          },
        }),
      ]),
    [realDir, plainDir]
  );
  const realId = created[0].id;

  // rescan builds the watch plan: only RealQuest has an appid
  const plan = await page.evaluate(() => window.electron.msp.achievements.rescan());
  assert.ok(plan.scanned >= 1, `watcher scanned ${plan.scanned} games`);

  // ---------- first Goldberg unlock while the launcher is focused → in-launcher toast (no overlay window)
  await focusMain(first.app);
  writeGoldberg(realId, "1175460", {
    ACH_1: { earned: true, earned_time: Math.floor(Date.now() / 1000) },
  });
  const inAppText = (await inAppToastText(page, 25000, /ACH_1/)).replace(/\s+/g, " ");
  assert.match(inAppText, /ACHIEVEMENT UNLOCKED/i);
  assert.match(inAppText, /ACH_1/);
  assert.match(inAppText, /RealQuest/);
  assert.equal(
    await visibleOverlayWindows(first.app),
    0,
    "focused launcher shows the toast in-app, not as an overlay window"
  );

  // hub
  await page.locator(".topbar .nav-item", { hasText: "Achievements" }).first().click();
  await page.waitForSelector('[data-testid="achievements-page"]', { timeout: 10000 });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-game-row"]').length === 1,
    null,
    { timeout: 15000 }
  );
  assert.match(
    (await page.textContent('[data-testid="ach-game-row"]')).replace(/\s+/g, " "),
    /RealQuest.*1175460.*goldberg/i
  );
  assert.equal(
    (await page.textContent('[data-testid="ach-game-count"]')).trim(),
    "1 / 1"
  );
  assert.equal(
    (await page.textContent('[data-testid="ach-summary-unlocked"]')).trim(),
    "1"
  );
  const autoFetch = page.locator('[data-testid="ach-autorefresh-toggle"]');
  assert.equal(
    await autoFetch.getAttribute("aria-checked"),
    "false",
    "auto-fetch reads off when MSP_DISABLE_AUTO_ACH=1"
  );
  assert.equal(
    await autoFetch.isDisabled(),
    true,
    "auto-fetch toggle is disabled when the env gate is set"
  );

  // hub organization: jump strip, status chips with live counts, search, sort, empty state + clear
  assert.equal(
    await page.locator('[data-testid="ach-secnav"] .pt-secnav-btn').count(),
    4,
    "four section anchors: Summary, Recent, Breakdown, Games"
  );
  assert.match(
    await page.locator('[data-testid="ach-hub-filter"] .ach-chip.on').innerText(),
    /All\s+1\b/,
    "the All chip leads with the tracked total"
  );
  assert.match(
    await page.locator('[data-testid="ach-hub-filter-completed"]').innerText(),
    /Completed\s+1\b/
  );
  assert.equal(
    (await page.locator('[data-testid="ach-hub-count"]').innerText()).trim(),
    "1 of 1 game"
  );
  await page.locator('[data-testid="ach-hub-search"]').fill("zzzz");
  await page.waitForSelector('[data-testid="ach-hub-empty"]', { timeout: 4000 });
  assert.equal(
    (await page.locator('[data-testid="ach-hub-count"]').innerText()).trim(),
    "0 of 1 game"
  );
  assert.match(
    await page.locator('[data-testid="ach-hub-filter-completed"]').innerText(),
    /Completed\s+0\b/,
    "chip counts follow the search box"
  );
  await page.locator('[data-testid="ach-hub-empty-clear"]').click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-game-row"]').length === 1,
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.locator('[data-testid="ach-hub-search"]').inputValue(),
    "",
    "clear empties the search box"
  );
  await page.locator('[data-testid="ach-hub-sort"]').click();
  await page
    .locator(".msp-select-menu .msp-select-opt", { hasText: "Name" })
    .first()
    .click();
  await page.waitForTimeout(200);
  assert.equal(
    await page.locator('[data-testid="ach-game-row"]').count(),
    1,
    "sorting keeps the list intact"
  );

  // Hub polish: hero layout, left-switch rows, notification and gallery modals fit + Escape close
  const heroLayout = await page.evaluate(() => {
    const lead = document.querySelector(".ach-hero-lead").getBoundingClientRect();
    const track = document.querySelector(".ach-track").getBoundingClientRect();
    const flag = document.querySelector(".ach-track .ach-flag");
    return {
      trackBelowLead: track.top >= lead.bottom - 1,
      flagRow: getComputedStyle(flag).flexDirection === "row",
      pctVisible: Boolean(document.querySelector(".ach-hero-pct-big")),
    };
  });
  assert.deepEqual(
    heroLayout,
    { trackBelowLead: true, flagRow: true, pctVisible: true },
    "hero tracks switches left and shows big percentage"
  );
  await page.locator('[data-testid="ach-notify-open"]').click();
  assert.equal(
    await page.evaluate(
      () =>
        getComputedStyle(document.querySelector(".ach-notify-backdrop .ach-form-body"))
          .flexWrap
    ),
    "nowrap",
    "notification modal body never wraps into side columns"
  );
  await page.waitForSelector('[data-testid="ach-notify-modal"]', {
    state: "visible",
    timeout: 4000,
  });
  const notifyFit = await page.evaluate(() => {
    const m = document.querySelector('[data-testid="ach-notify-modal"]');
    const r = m.getBoundingClientRect();
    const vol = m.querySelector('[data-testid="ach-set-volume"]');
    const flag = m.querySelector(".ach-flag");
    return {
      fitsH: r.height <= window.innerHeight,
      fitsW: r.width <= window.innerWidth,
      rangeBorder: getComputedStyle(vol).borderTopWidth,
      switchRow: getComputedStyle(flag).flexDirection === "row",
    };
  });
  assert.deepEqual(
    notifyFit,
    { fitsH: true, fitsW: true, rangeBorder: "0px", switchRow: true },
    "notify modal fits viewport with clean switch rows and slider"
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-notify-modal"]'),
    null,
    { timeout: 4000 }
  );
  await page.locator('[data-testid="ach-gallery-open"]').click();
  await page.waitForSelector('[data-testid="ach-gallery"]', {
    state: "visible",
    timeout: 4000,
  });
  assert.ok(
    await page.evaluate(() => {
      const m = document
        .querySelector('[data-testid="ach-gallery"]')
        .getBoundingClientRect();
      return m.height <= window.innerHeight && m.width <= window.innerWidth;
    }),
    "screenshot gallery modal fits viewport"
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-gallery"]'),
    null,
    { timeout: 4000 }
  );

  // Seeded gallery items: file:// conversion + encoded chars, Trophy fallback without preview, real preview lightbox
  const shotDir = path.join(home, "seeded-shots");
  fs.mkdirSync(shotDir, { recursive: true });
  const goodShotFile = path.join(shotDir, "Good Shot #1.png");
  fs.copyFileSync(path.join(appRoot, "src", "public", "icon.png"), goodShotFile);
  const missingShotFile = path.join(shotDir, "Missing Shot #2.png");
  const dbFile = path.join(dataDir, "mysweetlauncher.db");
  let originalRow = null;
  const missingApiName = "__GALLERY_MISSING__";
  const seedDb = new DatabaseSync(dbFile);
  try {
    seedDb.exec("PRAGMA busy_timeout = 5000");
    originalRow = seedDb
      .prepare("SELECT game_id, api_name, screenshot_path FROM achievements LIMIT 1")
      .get();
    assert.ok(
      originalRow,
      "one existing achievement row available to seed a gallery screenshot"
    );
    const nowIso = new Date().toISOString();
    seedDb
      .prepare(
        "UPDATE achievements SET screenshot_path = ? WHERE game_id = ? AND api_name = ?"
      )
      .run(goodShotFile, originalRow.game_id, originalRow.api_name);
    seedDb
      .prepare(
        "INSERT INTO achievements (game_id, api_name, name, sort_order, screenshot_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        originalRow.game_id,
        missingApiName,
        "Gallery Missing Fixture",
        999999,
        missingShotFile,
        nowIso,
        nowIso
      );
  } finally {
    seedDb.close();
  }
  const errorsBeforeGallery = errors.length;
  try {
    await page.locator('[data-testid="ach-gallery-open"]').click();
    await page.waitForSelector('[data-testid="ach-gallery"]', {
      state: "visible",
      timeout: 4000,
    });
    await page.waitForFunction(
      () => {
        const items = Array.from(
          document.querySelectorAll('[data-testid="ach-gallery-item"]')
        );
        if (items.length !== 2) return false;
        return items.every(item => {
          const im = item.querySelector(".ach-gallery-thumb img");
          return (
            (im && im.complete && im.naturalWidth > 0) ||
            Boolean(item.querySelector(".ach-gallery-thumb svg"))
          );
        });
      },
      null,
      { timeout: 8000 }
    );
    const summary = await page.evaluate(() => {
      const items = Array.from(
        document.querySelectorAll('[data-testid="ach-gallery-item"]')
      );
      return items.map(item => {
        const im = item.querySelector(".ach-gallery-thumb img");
        return {
          hasImg: Boolean(im),
          src: im ? im.getAttribute("src") : "",
          naturalW: im ? im.naturalWidth : 0,
          fallback: Boolean(item.querySelector(".ach-gallery-thumb svg")),
          ariaDisabled: item.getAttribute("aria-disabled"),
        };
      });
    });
    const loaded = summary.find(s => s.hasImg);
    const fallback = summary.find(s => !s.hasImg);
    assert.ok(
      loaded && fallback,
      "one loaded image card and one fallback card: " + JSON.stringify(summary)
    );
    assert.ok(
      loaded.src.startsWith("file://") &&
        loaded.src.includes("%23") &&
        loaded.src.includes("%20"),
      "bare path converted to encoded file:// URL: " + loaded.src
    );
    assert.ok(loaded.naturalW > 0, "loaded thumbnail has natural width");
    assert.ok(
      fallback.fallback && fallback.ariaDisabled === "true",
      "broken screenshot shows Trophy fallback and disables preview"
    );
    const badItem = page
      .locator('[data-testid="ach-gallery-item"][aria-disabled="true"]')
      .first();
    await badItem.evaluate(el => el.click());
    await page.waitForTimeout(200);
    assert.equal(
      await page.locator('[data-testid="ach-gallery-preview"]').count(),
      0,
      "clicking a fallback thumbnail does not open a broken lightbox"
    );
    await page
      .locator('[data-testid="ach-gallery-item"]:not([aria-disabled])')
      .first()
      .click();
    await page.waitForSelector('[data-testid="ach-gallery-preview"]', {
      state: "visible",
      timeout: 4000,
    });
    await page.waitForFunction(
      () => {
        const im = document.querySelector(".ach-gallery-preview .ach-shot-img");
        return im && im.complete && im.naturalWidth > 0;
      },
      null,
      { timeout: 5000 }
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="ach-gallery-preview"]'),
      null,
      { timeout: 4000 }
    );
    assert.equal(
      await page.locator('[data-testid="ach-gallery"]').count(),
      1,
      "first Escape closes preview but keeps gallery open"
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="ach-gallery"]'),
      null,
      { timeout: 4000 }
    );
  } finally {
    const cleanDb = new DatabaseSync(dbFile);
    try {
      cleanDb.exec("PRAGMA busy_timeout = 5000");
      cleanDb
        .prepare("DELETE FROM achievements WHERE game_id = ? AND api_name = ?")
        .run(originalRow.game_id, missingApiName);
      cleanDb
        .prepare(
          "UPDATE achievements SET screenshot_path = ? WHERE game_id = ? AND api_name = ?"
        )
        .run(
          originalRow.screenshot_path || "",
          originalRow.game_id,
          originalRow.api_name
        );
    } finally {
      cleanDb.close();
    }
  }

  // Remove only the intentional missing-screenshot load error (matched by its encoded filename URL); leave all other errors intact.
  const missingMarker = encodeURIComponent(path.basename(missingShotFile));
  let matchedMissingErrors = 0;
  for (let i = errors.length - 1; i >= errorsBeforeGallery; i -= 1) {
    if (
      errors[i].startsWith("console.error: Failed to load resource:") &&
      errors[i].includes(missingMarker)
    ) {
      errors.splice(i, 1);
      matchedMissingErrors += 1;
    }
  }
  assert.ok(
    matchedMissingErrors >= 1,
    "missing screenshot produced an expected file load error handled by fallback"
  );

  // detail page section
  await page.locator('[data-testid="ach-game-link"]').click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 15000 });

  await page.waitForSelector('[data-testid="ach-row"]', { timeout: 15000 });
  assert.equal(await page.locator('[data-testid="ach-row"]').count(), 1);
  assert.equal(
    await page.locator('[data-testid="ach-row"]').first().getAttribute("data-unlocked"),
    "1"
  );
  assert.equal(
    await page.locator('[data-testid="ach-filter-trophy"]').count(),
    0,
    "trophy filter is hidden when the game has no trophy types"
  );
  assert.match(
    await page.textContent('[data-testid="ach-count"]'),
    /1 \/ 1 unlocked · 100%/
  );
  assert.equal((await page.textContent('[data-testid="ach-row-name"]')).trim(), "ACH_1");
  assert.match(await page.textContent('[data-testid="ach-row-state"]'), /Unlocked/);

  const classIntegrity = await page.evaluate(() => {
    const unlockedRow = document.querySelector(
      '[data-testid="ach-row"][data-unlocked="1"]'
    );
    if (!unlockedRow) return false;
    const st = unlockedRow.querySelector('[data-testid="ach-row-state"]');
    return Boolean(
      unlockedRow.classList.contains("ach-row") &&
      unlockedRow.classList.contains("ach-row-unlocked") &&
      st &&
      st.classList.contains("ach-row-state") &&
      st.classList.contains("ach-state-on")
    );
  });
  assert.equal(classIntegrity, true, "unlocked rows keep both base and modifier classes");

  // ---------- second unlock while a game is in front (launcher blurred): overlay toast path
  await first.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find(win => win.mspMainWindow)
      ?.blur()
  );
  await new Promise(resolve => setTimeout(resolve, 300));
  writeGoldberg(realId, "1175460", {
    ACH_1: { earned: true, earned_time: Math.floor(Date.now() / 1000) - 60 },
    ACH_2: { earned: true, earned_time: Math.floor(Date.now() / 1000) - 86400 },
  });
  const secondToast = await overlayToastText(first.app, 30000, /ACH_2/);
  assert.match(
    secondToast,
    /ACH_2/,
    "backfilled unlocks show the overlay toast when the launcher is not focused"
  );
  await first.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(item => item.mspMainWindow);
    win?.show();
    win?.focus();
  });
  await new Promise(resolve => setTimeout(resolve, 400));
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('[data-testid="ach-row"]')].filter(
        r => r.getAttribute("data-unlocked") === "1"
      ).length === 2,
    null,
    { timeout: 15000 }
  );
  assert.equal(
    (await page.textContent('[data-testid="ach-count"]')).trim(),
    "2 / 2 unlocked · 100%"
  );

  // search narrows a 2-row list: query matches one, nonsense shows the no-match block, clearing restores both
  await page.fill('[data-testid="ach-search"]', "ach_2");
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length === 1,
    null,
    { timeout: 5000 }
  );
  assert.equal(
    await page.locator('[data-testid="ach-row"]').first().getAttribute("data-api-name"),
    "ACH_2"
  );
  await page.fill('[data-testid="ach-search"]', "zzz-nothing");
  await page.waitForSelector('[data-testid="ach-empty-filter"]', { timeout: 5000 });
  assert.equal(
    await page.locator('[data-testid="ach-row"]').count(),
    0,
    "search hides non-matching rows"
  );
  await page.fill('[data-testid="ach-search"]', "");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-empty-filter"]'),
    null,
    { timeout: 5000 }
  );
  assert.equal(await page.inputValue('[data-testid="ach-search"]'), "");
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length === 2,
    null,
    { timeout: 5000 }
  );

  // unlock for an unrelated appid in the same prefix must not create anything
  writeGoldberg(realId, "999999", {
    WRONG: { earned: true, earned_time: Math.floor(Date.now() / 1000) },
  });
  await page.evaluate(() => window.electron.msp.achievements.rescan());
  const state = await page.evaluate(() => window.electron.msp.achievements.state());
  assert.equal(state.games.length, 1, "only the matched game is tracked");
  assert.ok(state.games[0].total === 2, `count stays 2 (got ${state.games[0].total})`);

  // let the overlay toast from the blurred unlock finish and hide before testing the focused path
  for (let i = 0; i < 160; i += 1) {
    if ((await visibleOverlayWindows(first.app)) === 0) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(
    await visibleOverlayWindows(first.app),
    0,
    "overlay toast hides after its dismissal"
  );

  // destroying an overlay window on a windowed desktop can hand focus to another window; refocus main explicitly
  await focusMain(first.app);
  // ---------- manual unlock inside the launcher toasts too (no watcher involved)
  const plainId = created[1].id;
  await page.evaluate(
    plainIdArg =>
      window.electron.msp.achievements.save({
        gameId: plainIdArg,
        achievement: { name: "Manual Spark", apiName: "manual_spark", unlocked: false },
      }),
    plainId
  );
  await page.evaluate(
    plainIdArg =>
      window.electron.msp.achievements.unlock({
        gameId: plainIdArg,
        apiName: "manual_spark",
        unlocked: true,
      }),
    plainId
  );
  const manualToggleToast = (await inAppToastText(page, 15000, /Manual Spark/)).replace(
    /\s+/g,
    " "
  );
  assert.match(
    manualToggleToast,
    /Manual Spark/,
    "manual unlock toggle shows the in-launcher toast"
  );
  assert.match(manualToggleToast, /ACHIEVEMENT UNLOCKED/i);
  assert.match(manualToggleToast, /PlainGame/);
  assert.equal(
    await visibleOverlayWindows(first.app),
    0,
    "manual unlock while focused opens no overlay window"
  );

  // already-unlocked rows must not re-toast: re-unlocking and editing an unlocked achievement stay silent
  const inAppIds = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="inapp-toast"]')].map(
        node => node.dataset.toastId
      )
    );
  const idsBefore = await inAppIds();
  assert.ok(
    idsBefore.length >= 1,
    "manual unlock toast is still on screen for the identity check"
  );
  await page.evaluate(
    plainIdArg =>
      Promise.all([
        window.electron.msp.achievements.unlock({
          gameId: plainIdArg,
          apiName: "manual_spark",
          unlocked: true,
        }),
        window.electron.msp.achievements.save({
          gameId: plainIdArg,
          achievement: { apiName: "manual_spark", name: "Manual Spark", unlocked: true },
        }),
      ]),
    plainId
  );
  await new Promise(resolve => setTimeout(resolve, 600));
  const newIds = (await inAppIds()).filter(id => !idsBefore.includes(id));
  assert.deepEqual(
    newIds,
    [],
    "no extra toast when an unlocked achievement is re-unlocked or re-saved"
  );

  // creating a manual achievement that is already unlocked toasts as well
  await focusMain(first.app);
  await page.evaluate(
    plainIdArg =>
      window.electron.msp.achievements.save({
        gameId: plainIdArg,
        achievement: { name: "Manual Blaze", apiName: "manual_blaze", unlocked: true },
      }),
    plainId
  );
  const manualSaveToast = (await inAppToastText(page, 15000, /Manual Blaze/)).replace(
    /\s+/g,
    " "
  );
  assert.match(
    manualSaveToast,
    /Manual Blaze/,
    "saving an unlocked manual achievement shows the in-launcher toast"
  );

  // lock both back so the restart counts below stay 2/2 on RealQuest and 2 unlocked overall
  await page.evaluate(
    plainIdArg =>
      Promise.all([
        window.electron.msp.achievements.unlock({
          gameId: plainIdArg,
          apiName: "manual_spark",
          unlocked: false,
        }),
        window.electron.msp.achievements.unlock({
          gameId: plainIdArg,
          apiName: "manual_blaze",
          unlocked: false,
        }),
      ]),
    plainId
  );

  await quit(first.app);

  // ---------- restart: unlocks survive, no duplicate toast for old unlocks
  const second = await launch();
  const page2 = second.page;
  const detailAfter = await page2.evaluate(
    id => window.electron.msp.achievements.game(id),
    realId
  );
  assert.deepEqual(detailAfter.counts, {
    total: 2,
    unlocked: 2,
    pointsEarned: 0,
    pointsTotal: 0,
  });
  const hub = await page2.evaluate(() => window.electron.msp.achievements.state());
  assert.equal(hub.summary.unlocked, 2);
  const overlayVisible = await second.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(
      item => !item.isDestroyed() && item.isAlwaysOnTop() && item.isVisible()
    )
  );
  assert.equal(overlayVisible, false, "no toast replay on restart");
  assert.equal(
    await page2.locator('[data-testid="inapp-toast"]').count(),
    0,
    "no in-launcher toast replay on restart"
  );
  await quit(second.app);

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "achievements smoke: PASS — focused unlock → in-launcher toast, blurred unlock → overlay toast, hub 1/1 then 2/2, detail state, manual unlock/save toasts, foreign appid ignored, restart persistence without replay"
  );
}

main()
  .catch(async error => {
    console.error("achievements smoke: FAIL");
    console.error(error);
    if (appRef) await quit(appRef).catch(() => {});
    process.exit(1); // live Electron child would otherwise keep node alive
    setTimeout(() => process.exit(1), 300).unref();
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
