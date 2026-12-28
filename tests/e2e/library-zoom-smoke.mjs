/**
 * Library zoom smoke: separate hub (whole library) and collection cover zoom sliders,
 * live/dynamic sizing, raised limits, persistence across view switches and reload.
 * Run: node tests/e2e/library-zoom-smoke.mjs
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { COVER_ZOOM, HUB_ZOOM } from "../../src/shell/libraryZoom.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-zoom-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-zoom-data-"));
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
let launchCount = 0;
const COVER_TILE_SCALE = 1.25;

async function launch() {
  launchCount += 1;
  const tag = message => `launch ${launchCount} ${message}`;
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  try {
    const page = await app.firstWindow({ timeout: 90000 });
    page.on("pageerror", error => errors.push(tag(`pageerror: ${error.message}`)));
    page.on("console", message => {
      if (message.type() === "error") errors.push(tag(`console.error: ${message.text()}`));
    });
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
    return { app, page };
  } catch (error) {
    await app.close().catch(() => {});
    throw error;
  }
}

async function setRange(page, testId, value) {
  await page.evaluate(
    ({ testId, value }) => {
      const input = document.querySelector(`[data-testid="${testId}"]`);
      if (!input) throw new Error(`range ${testId} not found`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { testId, value }
  );
}

const firstWidth = (page, selector) => page.$eval(selector, el => el.offsetWidth);

async function waitRangeValue(page, testId, value) {
  await page.waitForFunction(
    ({ testId, value }) => document.querySelector(`[data-testid="${testId}"]`)?.value === String(value),
    { testId, value },
    { timeout: 5000 }
  );
}

const POLL_ATTEMPTS = 40;
const POLL_MS = 120;

// Tiles are exact-size tracks (no 1fr stretch), so the rendered width IS the slider px (or the
// container width when a single track would overflow it).
async function expectedGridTileWidth(page, gridSelector, { track }) {
  return page.$eval(
    gridSelector,
    (grid, { track }) => {
      const style = getComputedStyle(grid);
      const width =
        grid.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
      return Math.min(track, width);
    },
    { track }
  );
}

async function waitPersisted(page, key, expected) {
  for (let i = 0; i < POLL_ATTEMPTS; i += 1) {
    const settings = await page.evaluate(() => window.electron.getSettings());
    if (settings && settings[key] === expected) return;
    await page.waitForTimeout(POLL_MS);
  }
  assert.fail(`setting ${key} was not persisted as ${expected}`);
}

async function waitForStableWidth(page, selector) {
  let previous = -1;
  for (let i = 0; i < POLL_ATTEMPTS; i += 1) {
    const width = await firstWidth(page, selector);
    if (Math.abs(width - previous) < 0.5) return width;
    previous = width;
    await page.waitForTimeout(POLL_MS);
  }
  assert.fail(`${selector}: width did not stabilize`);
}

async function waitForWidthChange(page, selector, baseline, direction) {
  for (let i = 0; i < POLL_ATTEMPTS; i += 1) {
    const width = await firstWidth(page, selector);
    if (direction === ">" ? width > baseline + 4 : width < baseline - 4) return width;
    await page.waitForTimeout(POLL_MS);
  }
  assert.fail(`${selector}: width did not move ${direction} ${baseline}`);
}

async function main() {
  let { app, page } = await launch();
  try {
    // Empty library: no zoom control to adjust yet.
    await page.waitForSelector('[data-testid="pnl-empty-state"]', { timeout: 30000 });
    assert.equal(await page.locator('[data-testid="pnl-zoom-hub"]').count(), 0, "empty library hides the zoom footer");

    await page.evaluate(async () => {
      const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];
      for (const name of names) {
        await window.electron.msp.library.create({
          name,
          platform: "PC",
          categories: ["Playable: 👤Singleplayer 🎯Shooter🎯", "Store: 🔵Steam🔵"],
        });
      }
    });
    await page.reload();
    await page.waitForSelector('[data-testid="hub-hero"]', { timeout: 60000 });

    // Hub (library as a whole): own zoom control, own setting, raised limit.
    const hubRange = page.locator('[data-testid="pnl-zoom-hub"]');
    await hubRange.waitFor({ timeout: 15000 });
    assert.equal(await hubRange.getAttribute("min"), "200");
    assert.equal(await hubRange.getAttribute("max"), "640");
    assert.equal(await hubRange.inputValue(), "280");
    await page.waitForSelector(".hub-grid .bstk:not(.bstk-new)", { timeout: 15000 });
    const hubDefault = await waitForStableWidth(page, ".hub-grid .bstk:not(.bstk-new)");
    const hubDefaultExpected = await expectedGridTileWidth(page, ".hub-grid", { track: HUB_ZOOM.fallback });
    assert.ok(
      Math.abs(hubDefault - hubDefaultExpected) <= 2,
      `hub default card matches the 280px track: expected ~${hubDefaultExpected}, got ${hubDefault}`
    );
    assert.equal(await page.textContent('[data-testid="pnl-zoom-hub-value"]').then(t => t.trim()), "280px");

    await setRange(page, "pnl-zoom-hub", 200);
    await waitRangeValue(page, "pnl-zoom-hub", 200);
    const hubSmall = await waitForWidthChange(page, ".hub-grid .bstk:not(.bstk-new)", hubDefault, "<");
    assert.ok(hubSmall < hubDefault, "hub min zoom shrinks cards live");
    // neighbouring slider values must resize the cards (no dead zones between column counts)
    await setRange(page, "pnl-zoom-hub", 236);
    await waitRangeValue(page, "pnl-zoom-hub", 236);
    const hubMidA = await waitForWidthChange(page, ".hub-grid .bstk:not(.bstk-new)", hubSmall, ">");
    await setRange(page, "pnl-zoom-hub", 252);
    await waitRangeValue(page, "pnl-zoom-hub", 252);
    const hubMidB = await waitForWidthChange(page, ".hub-grid .bstk:not(.bstk-new)", hubMidA, ">");
    assert.ok(hubMidB - hubMidA >= 12, `236px → 252px moves the hub cards (${hubMidA} → ${hubMidB})`);
    await setRange(page, "pnl-zoom-hub", 640);
    await waitRangeValue(page, "pnl-zoom-hub", 640);
    const hubBig = await waitForWidthChange(page, ".hub-grid .bstk:not(.bstk-new)", hubSmall, ">");
    const hubBigExpected = await expectedGridTileWidth(page, ".hub-grid", { track: HUB_ZOOM.max });
    assert.ok(
      Math.abs(hubBig - hubBigExpected) <= 2,
      `hub max zoom applies the 640px track: expected ~${hubBigExpected}, got ${hubBig}`
    );
    assert.equal(await page.textContent('[data-testid="pnl-zoom-hub-value"]').then(t => t.trim()), "640px");
    await waitPersisted(page, "mspLibraryHubZoom", 640);

    // Inside a collection: the existing cover Zoom (raised max), independent value.
    await page.click('[data-testid="hub-hero"]', { button: "right" });
    await page.waitForSelector('[data-testid="pnl-zoom"]', { timeout: 15000 });
    assert.equal(await page.locator('[data-testid="pnl-zoom-hub"]').count(), 0, "hub zoom is not shown inside a collection");
    const coverRange = page.locator('[data-testid="pnl-zoom"]');
    assert.equal(await coverRange.getAttribute("min"), "72");
    assert.equal(await coverRange.getAttribute("max"), "360");
    assert.equal(await coverRange.inputValue(), "112");
    await page.waitForFunction(() => document.querySelectorAll(".hub-tiles .pnl-tile").length === 6, null, { timeout: 30000 });
    const coverDefault = await waitForStableWidth(page, ".hub-tiles .pnl-tile");
    const coverDefaultExpected = await expectedGridTileWidth(page, ".hub-tiles", { track: COVER_ZOOM.fallback * COVER_TILE_SCALE });
    assert.ok(
      Math.abs(coverDefault - coverDefaultExpected) <= 2,
      `cover default tile matches the 140px track: expected ~${coverDefaultExpected}, got ${coverDefault}`
    );
    await setRange(page, "pnl-zoom", 360);
    await waitRangeValue(page, "pnl-zoom", 360);
    const coverBig = await waitForWidthChange(page, ".hub-tiles .pnl-tile", coverDefault, ">");
    const coverBigExpected = await expectedGridTileWidth(page, ".hub-tiles", { track: COVER_ZOOM.max * COVER_TILE_SCALE });
    assert.ok(
      Math.abs(coverBig - coverBigExpected) <= 2,
      `cover max zoom applies the 450px track: expected ~${coverBigExpected}, got ${coverBig}`
    );
    await setRange(page, "pnl-zoom", 200);
    await waitRangeValue(page, "pnl-zoom", 200);
    const coverMid = await waitForWidthChange(page, ".hub-tiles .pnl-tile", coverBig, "<");
    const coverMidExpected = await expectedGridTileWidth(page, ".hub-tiles", { track: 200 * COVER_TILE_SCALE });
    assert.ok(
      Math.abs(coverMid - coverMidExpected) <= 2,
      `intermediate cover zoom applies the 250px track: expected ~${coverMidExpected}, got ${coverMid}`
    );
    assert.equal(await page.textContent('[data-testid="pnl-zoom-value"]').then(t => t.trim()), "200px");
    await setRange(page, "pnl-zoom", 72);
    await waitRangeValue(page, "pnl-zoom", 72);
    const coverMin = await waitForWidthChange(page, ".hub-tiles .pnl-tile", coverMid, "<");
    const coverMinExpected = await expectedGridTileWidth(page, ".hub-tiles", { track: COVER_ZOOM.min * COVER_TILE_SCALE });
    assert.ok(
      Math.abs(coverMin - coverMinExpected) <= 2,
      `cover min zoom applies the 90px track (72px setting times 1.25): expected ~${coverMinExpected}, got ${coverMin}`
    );
    assert.ok(coverMin >= 90 && coverMin < coverMid, "cover min zoom reaches the 72px setting floor");
    assert.equal(await page.textContent('[data-testid="pnl-zoom-value"]').then(t => t.trim()), "72px");
    await setRange(page, "pnl-zoom", 200);
    await waitRangeValue(page, "pnl-zoom", 200);
    await waitPersisted(page, "mspLibraryZoom", 200);

    // Back on the whole library the hub zoom was not touched by collection changes.
    await page.click('[data-testid="hub-back"]');
    await page.waitForSelector('[data-testid="pnl-zoom-hub"]', { timeout: 15000 });
    assert.equal(await page.locator('[data-testid="pnl-zoom-hub"]').inputValue(), "640");
    const hubRetained = await waitForStableWidth(page, ".hub-grid .bstk:not(.bstk-new)");
    assert.ok(Math.abs(hubRetained - hubBig) <= 2, "hub zoom is retained after collection changes");

    // Full app restart (new main process, same config/data): both settings persist independently.
    await app.close();
    ({ app, page } = await launch());
    await page.waitForSelector('[data-testid="pnl-zoom-hub"]', { timeout: 60000 });
    await waitRangeValue(page, "pnl-zoom-hub", 640);
    assert.equal(await page.locator('[data-testid="pnl-zoom-hub"]').getAttribute("max"), "640");
    await page.click('[data-testid="hub-hero"]', { button: "right" });
    await page.waitForSelector('[data-testid="pnl-zoom"]', { timeout: 15000 });
    await waitRangeValue(page, "pnl-zoom", 200);
    assert.equal(await page.locator('[data-testid="pnl-zoom"]').getAttribute("max"), "360");

    // Narrow containers: both grids clamp to one column and never overflow sideways.
    await page.evaluate(() => {
      const scroll = document.querySelector(".hub-scroll");
      if (scroll) {
        scroll.style.width = "200px";
        scroll.style.maxWidth = "200px";
        scroll.style.flex = "0 0 200px";
      }
    });
    await page.waitForFunction(
      () => {
        const scroll = document.querySelector(".hub-scroll");
        const grid = document.querySelector(".hub-tiles");
        return (
          scroll &&
          grid &&
          scroll.clientWidth <= 201 &&
          scroll.scrollWidth <= scroll.clientWidth + 1 &&
          getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length === 1
        );
      },
      null,
      { timeout: 8000 }
    );
    await page.click('[data-testid="hub-back"]');
    await page.waitForSelector('[data-testid="pnl-zoom-hub"]', { timeout: 15000 });
    await page.evaluate(() => {
      const scroll = document.querySelector(".hub-scroll");
      if (scroll) {
        scroll.style.width = "200px";
        scroll.style.maxWidth = "200px";
        scroll.style.flex = "0 0 200px";
      }
    });
    await page.waitForFunction(
      () => {
        const scroll = document.querySelector(".hub-scroll");
        const grid = document.querySelector(".hub-grid");
        const card = grid && grid.querySelector(".bstk, .bstb");
        return (
          scroll &&
          grid &&
          card &&
          scroll.clientWidth <= 201 &&
          getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length === 1 &&
          card.getBoundingClientRect().width <= scroll.clientWidth + 1
        );
      },
      null,
      { timeout: 8000 }
    );
    // Out-of-range persisted settings clamp both the sliders and the rendered grids.
    await app.close();
    const settingsFile = path.join(configDir, "MySweetLauncher", "ascendarasettings.json");
    assert.ok(existsSync(settingsFile), `settings file exists at ${settingsFile}`);
    const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    writeFileSync(
      settingsFile,
      JSON.stringify({ ...settings, mspLibraryZoom: 999, mspLibraryHubZoom: 10 }, null, 2)
    );
    ({ app, page } = await launch());
    await page.waitForSelector('[data-testid="pnl-zoom-hub"]', { timeout: 60000 });
    await waitRangeValue(page, "pnl-zoom-hub", 200);
    assert.equal(await page.textContent('[data-testid="pnl-zoom-hub-value"]').then(t => t.trim()), "200px");
    const clampedHub = await waitForStableWidth(page, ".hub-grid .bstk:not(.bstk-new)");
    const clampedHubExpected = await expectedGridTileWidth(page, ".hub-grid", { track: HUB_ZOOM.min });
    assert.ok(
      Math.abs(clampedHub - clampedHubExpected) <= 2,
      `out-of-range hub zoom clamps the grid to 200px: expected ~${clampedHubExpected}, got ${clampedHub}`
    );
    await page.click('[data-testid="hub-hero"]', { button: "right" });
    await page.waitForSelector('[data-testid="pnl-zoom"]', { timeout: 15000 });
    await waitRangeValue(page, "pnl-zoom", 360);
    assert.equal(await page.textContent('[data-testid="pnl-zoom-value"]').then(t => t.trim()), "360px");
    const clampedCover = await waitForStableWidth(page, ".hub-tiles .pnl-tile");
    const clampedCoverExpected = await expectedGridTileWidth(page, ".hub-tiles", { track: COVER_ZOOM.max * COVER_TILE_SCALE });
    assert.ok(
      Math.abs(clampedCover - clampedCoverExpected) <= 2,
      `out-of-range cover zoom clamps the grid to 360px: expected ~${clampedCoverExpected}, got ${clampedCover}`
    );

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log("library zoom smoke: PASS — separate hub/collection zooms, live scaling, raised limits, restart persistence, clamped legacy values, narrow clamp");
  } finally {
    await app.close().catch(() => {});
  }
}

main()
  .catch(error => {
    console.error("library zoom smoke: FAIL");
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    rmSync(configDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });
