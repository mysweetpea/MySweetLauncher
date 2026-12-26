/**
 * MySweetLauncher plugin system smoke test (Phase 11, offline).
 *
 *  - a fixture plugin pre-installed in userData/plugins loads through the host at
 *    startup: toast, style, storage, gameScreen action (detail button), settings
 *  - settings edits persist and reach the plugin live
 *  - registry (local checkout) lists plugins incl. the shipped nav-hide plugin,
 *    installs it, its settings hide a nav item live, disabling restores it,
 *    uninstall removes it
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-plugin-system-"));
const home = path.join(workDir, "home");
const configDir = path.join(home, ".config");
const userData = path.join(configDir, "MySweetLauncher");
const pluginsDir = path.join(userData, "plugins");

const DEMO_MANIFEST = {
  name: "Demo Toast",
  version: "1.0.0",
  author: "Test",
  description: "Fixture plugin for the plugin-system smoke test.",
  minAppVersion: "0.1.0",
  apiVersion: 1,
  main: "index.js",
  settings: [
    { key: "greeting", type: "text", label: "Greeting", default: "hi" },
    { key: "loud", type: "boolean", label: "Loud" },
  ],
};

const DEMO_CODE = `module.exports = {
  start(ascendara) {
    const greeting = ascendara.settings.get("greeting");
    ascendara.toast(greeting + (ascendara.settings.get("loud") ? "!" : ""));
    ascendara.settings.onChange(values => ascendara.toast("settings:" + values.greeting + ":" + values.loud));
    ascendara.addStyle(".demo-plugin-marker { outline: 1px solid red; }");
    ascendara.gameScreen.addAction({
      label: "Plugin Ping",
      when: game => game.name === "Plugin Game",
      onClick: game => ascendara.toast("pinged " + game.name),
    });
    ascendara.storage.set("started", ascendara.storage.get("started", 0) + 1);
  },
};
`;

const errors = [];
let appRef = null;

async function main() {
  fs.mkdirSync(path.join(pluginsDir, "demo-toast"), { recursive: true });
  fs.writeFileSync(path.join(pluginsDir, "demo-toast", "manifest.json"), JSON.stringify(DEMO_MANIFEST));
  fs.writeFileSync(path.join(pluginsDir, "demo-toast", "index.js"), DEMO_CODE);
  fs.writeFileSync(
    path.join(pluginsDir, "plugins.json"),
    JSON.stringify({ enabled: { "demo-toast": true }, sources: { "demo-toast": "local" }, settings: {} }, null, 2)
  );

  const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", HOME: home, XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: path.join(home, ".local", "share"), XDG_CACHE_HOME: path.join(home, ".cache") };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"], cwd: appRoot, env, timeout: 90000 });
  appRef = app;
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error" && !/Failed to load resource|net::ERR/.test(message.text())) errors.push(`console.error: ${message.text()}`);
  });
  const text = async selector => (await page.textContent(selector)).replace(/\s+/g, " ").trim();
  const go = async hash => page.evaluate(value => { window.location.hash = value; }, hash);
  await page.waitForSelector(".topbar nav", { timeout: 30000 });

  // seed library: one game the plugin acts on, one it ignores
  const pg = await page.evaluate(() => window.electron.msp.library.create({ name: "Plugin Game", platform: "PC" }));
  const other = await page.evaluate(() => window.electron.msp.library.create({ name: "Other Game", platform: "PC" }));

  // ---------- host boot toast (demo-toast enabled in plugins.json)
  await page.waitForSelector('[data-testid="plugin-toast"]', { timeout: 15000 });
  assert.match(await text('[data-testid="plugin-toast"]'), /Demo Toast|demo-toast/);
  assert.match(await text('[data-testid="plugin-toast"]'), /hi/);
  const styleInjected = await page.evaluate(() => [...document.querySelectorAll("style[data-plugin]")].map(el => el.getAttribute("data-plugin")));
  assert.deepEqual(styleInjected, ["demo-toast"], "plugin style injected with data-plugin");

  // ---------- game screen action on the matching game only
  await go(`#/library/${pg.id}`);
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="plugin-action"]', { timeout: 8000 });
  assert.equal(await text('[data-testid="plugin-action"]'), "Plugin Ping");
  await page.click('[data-testid="plugin-action"]');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="plugin-toast"]')].some(el => el.textContent.includes("pinged Plugin Game")), null, { timeout: 8000 });

  await go(`#/library/${other.id}`);
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 15000 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-testid="plugin-action"]').count(), 0, "when() hides the action on other games");

  // ---------- plugins page: installed card + settings persist to the plugin live
  await go("#/plugins");
  await page.waitForSelector('[data-testid="plugins-page"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="pl-settings-demo-toast"]', { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="pl-toggle-demo-toast"]').isChecked(), true);
  await page.fill('[data-testid="pl-setting-demo-toast-greeting"]', "yo");
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="plugin-toast"]')].some(el => el.textContent.includes("settings:yo:false")), null, { timeout: 8000 });
  await page.click('[data-testid="pl-setting-demo-toast-loud"]');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="plugin-toast"]')].some(el => el.textContent.includes("settings:yo:true")), null, { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="pl-setting-demo-toast-loud"]').checked === true, null, { timeout: 5000 });
  const stateOnDisk = JSON.parse(fs.readFileSync(path.join(pluginsDir, "plugins.json"), "utf8"));
  assert.deepEqual(stateOnDisk.settings["demo-toast"], { greeting: "yo", loud: true });

  // storage survives a restart and is namespaced per plugin
  await page.reload();
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="plugin-toast"]')].some(el => el.textContent.includes("yo!")), null, { timeout: 15000 });
  const started = await page.evaluate(() => JSON.parse(localStorage.getItem("msp:plugin:demo-toast:started")));
  assert.ok(started >= 2, `plugin storage kept across launches (started=${started})`);

  // ---------- registry: local checkout lists plugins; install the shipped nav-hide plugin
  await go("#/plugins");
  await page.waitForSelector('[data-testid="plugins-page"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="pl-registry-item"]', { timeout: 15000 });
  const registryCount = await page.locator('[data-testid="pl-registry-item"]').count();
  // the index is built from the checkout — compare with what is actually shipped (upstream may add/drop plugins)
  const checkoutPlugins = fs
    .readdirSync(path.join(appRoot, "plugins"), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(appRoot, "plugins", entry.name, "manifest.json")))
    .length;
  assert.ok(
    registryCount >= checkoutPlugins,
    `registry lists the checkout's plugins (${registryCount} of ${checkoutPlugins})`
  );
  const navHideItem = page.locator('[data-testid="pl-registry-item"][data-plugin-id="nav-hide"]');
  await navHideItem.waitFor({ timeout: 8000 });
  assert.equal(await navHideItem.locator('[data-testid="pl-incompatible"]').count(), 0, "nav-hide is compatible");
  assert.ok((await page.locator('[data-testid="pl-incompatible"]').count()) >= 10, "Ascendara-only plugins marked incompatible");
  assert.equal(await page.locator('[data-testid="pl-source"]').count(), 1, "registry source switch visible in a source checkout");

  await page.click('[data-testid="pl-registry-install-nav-hide"]');
  await page.waitForSelector('[data-testid="pl-toggle-nav-hide"]', { timeout: 15000 });
  assert.equal(await page.locator('[data-testid="pl-toggle-nav-hide"]').isChecked(), true);
  assert.match(await text('[data-testid="pl-msg"]'), /Installed nav-hide/);

  // hide Discover via the nav-hide plugin's own settings
  assert.equal(await page.locator('.topbar .nav-item:visible').count(), 10);
  await page.click('[data-testid="pl-setting-nav-hide-discover"]');
  await page.waitForFunction(() => [...document.querySelectorAll(".topbar .nav-item")].filter(el => el.offsetParent !== null).length === 9, null, { timeout: 8000 });
  assert.equal(await page.locator('.topbar .nav-item[data-nav-path="/discover"]').isVisible(), false, "Discover nav item hidden by plugin CSS");

  // disabling the plugin undoes its style; re-enabling restores it
  await page.click('[data-testid="pl-toggle-nav-hide"]');
  await page.waitForFunction(() => [...document.querySelectorAll(".topbar .nav-item")].filter(el => el.offsetParent !== null).length === 10, null, { timeout: 8000 });
  await page.click('[data-testid="pl-toggle-nav-hide"]');
  await page.waitForFunction(() => [...document.querySelectorAll(".topbar .nav-item")].filter(el => el.offsetParent !== null).length === 9, null, { timeout: 8000 });

  // uninstall (two-step confirm) removes it and the nav comes back
  await page.click('[data-testid="pl-uninstall-nav-hide"]');
  await page.click('[data-testid="pl-uninstall-nav-hide"]');
  await page.waitForSelector('[data-testid="pl-toggle-nav-hide"]', { state: "detached", timeout: 10000 });
  await page.waitForFunction(() => [...document.querySelectorAll(".topbar .nav-item")].filter(el => el.offsetParent !== null).length === 9 + 1 || document.querySelectorAll('.topbar .nav-item[data-nav-path="/discover"]').length === 1, null, { timeout: 8000 });
  const discoverVisible = await page.locator('.topbar .nav-item[data-nav-path="/discover"]').isVisible();
  assert.equal(discoverVisible, true, "uninstalling the plugin restores the nav item");
  assert.equal(await page.locator('[data-testid="pl-toggle-demo-toast"]').isChecked(), true, "demo-toast untouched");

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "plugin-system smoke: PASS — host loads enable-listed plugins, toast/style/storage/settings, game screen action, live settings persist, registry install → nav-hide hides a nav item → disable/uninstall restore"
  );
  try {
    await app.evaluate(({ app: electronApp }) => setTimeout(() => electronApp.quit(), 30));
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 900));
  fs.rmSync(workDir, { recursive: true, force: true });
  process.exit(0);
}

main().catch(async error => {
  console.error("plugin-system smoke: FAIL");
  console.error(error);
  if (appRef) {
    try {
      await appRef.evaluate(({ app }) => setTimeout(() => app.quit(), 30));
    } catch {}
  }
  process.exit(1); // live Electron child would otherwise keep node alive
  setTimeout(() => process.exit(1), 400).unref();
});
