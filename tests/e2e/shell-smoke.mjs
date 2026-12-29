/**
 * MySweetLauncher shell smoke test (Phase 1 exit evidence).
 *
 * Launches the Electron app with isolated XDG dirs, walks every shell route,
 * toggles the persisted sidebar setting, restarts and checks it stuck, and
 * fails on any console error / page error.
 *
 * Run: yarn test:e2e   (needs a display; on CI wrap with xvfb-run)
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const require = createRequire(import.meta.url);
const { SCHEMA_VERSION } = require("../../electron/modules/core/msp-db.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-data-"));
const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

const PAGES = [
  ["Library", "/library", "Library"],
  ["Discover", "/discover", "Discover"],
  ["Downloads", "/downloads", "Downloads"],
  ["Achievements", "/achievements", "Achievements"],
  ["Playtime", "/playtime", "Playtime"],
  ["Wishlist", "/wishlist", "Wishlist"],
  ["Plugins", "/plugins", "Plugins"],
  ["Social", "/social", "Social"],
  ["Settings", "/settings", "Settings"],
];

async function launch() {
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  const page = await app.firstWindow({ timeout: 90000 });
  return { app, page };
}

function watchErrors(page, errors) {
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
}

async function main() {
  const errors = [];

  // ---- first launch
  const first = await launch();
  watchErrors(first.page, errors);
  await first.page.reload();
  await first.page.waitForSelector(".topbar .nav-item", { timeout: 60000 });

  assert.equal(await first.page.title(), "MySweetLauncher", "window title");
  assert.equal(await first.page.locator(".nav-item").count(), 10, "nav items");

  for (const [label, hash, heading] of PAGES) {
    await first.page.locator(`.nav-item[data-nav-path="${hash}"]`).first().click();
    await first.page.waitForFunction(h => window.location.hash === `#${h}`, hash, {
      timeout: 5000,
    });
    await first.page.locator("h1", { hasText: heading }).first().waitFor({ timeout: 5000 });
    const h1 = (await first.page.locator("h1").first().textContent())?.trim();
    assert.equal(h1, heading, `${label} heading`);
  }

  // Settings hub: merged Appearance lives in General, updates + about in their own categories
  await first.page.waitForSelector('[data-testid="appearance-section"]', { timeout: 8000 });
  assert.ok(await first.page.locator('[data-testid="theme-card-aniki"]').isVisible(), "theme gallery is part of Settings → General");
  await first.page.locator('[data-testid="set-tab-updates"]').click();
  await first.page.waitForSelector('[data-testid="updater-card"]', { timeout: 8000 });
  // the status starts as "Checking the updater…" until the main-process answer lands — wait for it
  await first.page.waitForFunction(
    () => /packaged AppImage/.test(document.querySelector('[data-testid="updater-status"]')?.textContent || ""),
    { timeout: 8000 }
  );
  assert.match(await first.page.textContent('[data-testid="updater-status"]'), /packaged AppImage/);
  assert.equal(await first.page.locator('[data-testid="updater-check"]').isDisabled(), true, "update check disabled in dev");
  await first.page.locator('[data-testid="set-tab-about"]').click();
  await first.page.waitForSelector('[data-testid="this-install-card"]', { timeout: 8000 });

  // IPC info + SQLite proof
  const info = await first.page.evaluate(() => window.electron.msp.info());
  assert.equal(info.name, "MySweetLauncher");
  assert.equal(info.version, JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version, "version from package.json");
  assert.equal(info.schemaVersion, SCHEMA_VERSION, "schema migrated to the latest version");
  assert.equal(info.dbPath, path.join(dataDir, "MySweetLauncher", "mysweetlauncher.db"));
  assert.equal(info.userDataDir, path.join(configDir, "MySweetLauncher"));
  assert.ok(existsSync(info.dbPath), "sqlite file created");

  // Theme choice persists in the settings store across restarts
  await first.page.locator('[data-testid="set-tab-general"]').click();
  await first.page.locator('[data-testid="theme-card-aniki"]').click();
  await first.page.waitForTimeout(400);
  const settingsFile = path.join(configDir, "MySweetLauncher", "ascendarasettings.json");
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.equal(settings.mspTheme, "aniki", "theme setting written to settings store");

  // Custom-colours studio opens inline inside Appearance and edits the live override
  await first.page.locator('[data-testid="theme-custom-card"]').click();
  await first.page.waitForSelector('[data-testid="theme-tokens"]', { timeout: 5000 });
  await first.page.locator('[data-testid="theme-token-bg"]').evaluate(el => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setValue.call(el, "#101010");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await first.page.waitForFunction(() => document.documentElement.style.getPropertyValue("--bg") === "#101010", null, { timeout: 5000 });
  await first.page.locator('[data-testid="theme-tokens-reset"]').click();
  await first.page.waitForFunction(() => document.documentElement.style.getPropertyValue("--bg") === "#080c13", null, { timeout: 5000 });

  // Reduce effects flips the document flag that kills CSS motion
  await first.page.locator('[data-testid="set-reduce-motion"]').check();
  await first.page.waitForFunction(() => document.documentElement.dataset.reduceMotion === "true", null, { timeout: 5000 });
  await first.page.locator('[data-testid="set-reduce-motion"]').uncheck();

  // Missing-cover web search defaults on, turns off and stays off across a relaunch
  const autoWebArt = first.page.locator('[data-testid="set-auto-web-art"]');
  assert.equal(await autoWebArt.isChecked(), true, "automatic missing-cover web search defaults on");
  await autoWebArt.uncheck();
  await first.page.waitForTimeout(400);
  assert.equal(JSON.parse(readFileSync(settingsFile, "utf8")).mspAutoWebArt, false, "toggle persisted");

  // "Open on launch" drives the index redirect
  await first.page.evaluate(() => window.electron.updateSetting("mspStartPage", "downloads"));
  await first.page.evaluate(() => { window.location.hash = "#/"; });
  await first.page.waitForFunction(() => window.location.hash === "#/downloads", null, { timeout: 8000 });

  // Old Themes deep links land on the merged Settings page
  await first.page.evaluate(() => { window.location.hash = "#/themes"; });
  await first.page.waitForFunction(() => window.location.hash === "#/settings", null, { timeout: 5000 });

  // the retired /timeline route opens Playtime on its Timeline tab
  await first.page.evaluate(() => { window.location.hash = "#/timeline"; });
  await first.page.waitForFunction(
    () => window.location.hash.startsWith("#/playtime") && window.location.hash.includes("tab=timeline"),
    null,
    { timeout: 5000 }
  );
  await first.page.waitForSelector('[data-testid="timeline-panel"]', { timeout: 8000 });

  await first.app.close();

  // ---- relaunch: setting and database survive
  const second = await launch();
  watchErrors(second.page, errors);
  await second.page.waitForSelector(".topbar .nav-item", { timeout: 60000 });
  await second.page.waitForFunction(() => window.electron.getSettings().then(s => s.mspTheme === "aniki"), null, { timeout: 15000 });
  await second.page.waitForFunction(() => window.electron.getSettings().then(s => s.mspAutoWebArt === false), null, {
    timeout: 15000,
  });
  await second.page.evaluate(() => window.electron.updateSetting("mspAutoWebArt", true));
  const info2 = await second.page.evaluate(() => window.electron.msp.info());
  assert.equal(info2.schemaVersion, SCHEMA_VERSION);

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(info2.dbPath, { readOnly: true });
  assert.equal(
    db.prepare("PRAGMA user_version").get().user_version,
    SCHEMA_VERSION,
    "user_version persisted"
  );
  db.close();

  await second.app.close();

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    `shell smoke: PASS — 10 routes, Settings hub (Appearance merged), IPC info, SQLite v${SCHEMA_VERSION}, theme persisted across restart`
  );
}

main()
  .catch(error => {
    console.error("shell smoke: FAIL");
    console.error(error);
    // exit hard: a failed assertion skips app.close(), and the live Electron child would keep node
    // alive until CI's outer `timeout 300s` kills the step (exit 124 after 5 wasted minutes)
    process.exit(1);
  })
  .finally(() => {
    rmSync(configDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });
