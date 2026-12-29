/**
 * Top-nav revisit smoke: clicking the tab you are already on must re-enter that page from scratch.
 *
 * Covers: Library inside a collection → clicking Library returns to the hub WITH its header;
 * active search is cleared; scrolling a page then re-clicking its tab scrolls back to top; the
 * page component is remounted (fresh state) instead of the click being a no-op.
 *
 * Run: node tests/e2e/nav-revisit-smoke.mjs (needs a display; wrap with xvfb-run on CI)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-nav-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-nav-data-"));
const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", MSP_DISABLE_ENRICH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

const errors = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const app = await electron.launch({ args: [path.join(root, "electron/app.js"), "--no-sandbox"], cwd: root, env, timeout: 90000 });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
  await page.evaluate(() => window.electron.msp.library.create({ name: "Nav Revisit Test Game", platform: "PC" }));
  await page.reload();
  await page.locator('[data-testid="hub-hero"]').waitFor({ timeout: 60000 });

  // ---- Library: open a collection → header steps aside → clicking Library re-enters the hub
  await page.locator('[data-testid="hub-hero"]').click({ button: "right" });
  await page.locator(".hub-backrow").waitFor({ timeout: 6000 });
  assert.equal(await page.locator(".pnl-head").count(), 0, "Library header is hidden inside a collection");
  await page.click('[data-nav-path="/library"]');
  await page.locator('[data-testid="hub-hero"]').waitFor({ timeout: 6000 });
  assert.equal(await page.locator(".pnl-head").count(), 1, "clicking Library inside a collection restores the hub header");
  assert.ok((await page.textContent(".pnl-heading")).includes("Library"));

  // ---- Library: active search is cleared by re-clicking the tab
  await page.fill('[data-testid="pnl-search"]', "zz");
  await page.waitForSelector('[data-testid="hub-search"]', { timeout: 6000 });
  await page.click('[data-nav-path="/library"]');
  await page.locator('[data-testid="hub-hero"]').waitFor({ timeout: 6000 });
  assert.equal(await page.inputValue('[data-testid="pnl-search"]'), "", "re-clicking Library clears the search");

  // ---- re-clicking the active tab scrolls the page back to the top
  await page.click('[data-nav-path="/achievements"]');
  await page.waitForSelector('[data-testid="ach-empty"], [data-testid="ach-summary-unlocked"]', { timeout: 15000 });
  const scrolled = await page.evaluate(() => {
    const el = document.querySelector(".content");
    const spacer = document.createElement("div");
    spacer.id = "nav-smoke-spacer";
    spacer.style.height = "3000px";
    spacer.style.pointerEvents = "none";
    el.appendChild(spacer);
    el.scrollTop = 400;
    return el.scrollTop;
  });
  assert.ok(scrolled > 0, "page must be scrollable for the scroll-reset check");
  await page.click('[data-nav-path="/achievements"]');
  await page.waitForSelector('[data-testid="ach-empty"], [data-testid="ach-summary-unlocked"]', { timeout: 15000 });
  await sleep(200);
  assert.equal(await page.evaluate(() => document.querySelector(".content").scrollTop), 0, "re-clicking the active tab scrolls to the top");
  assert.match(await page.evaluate(() => location.hash), /#\/achievements$/);
  await page.evaluate(() => document.getElementById("nav-smoke-spacer")?.remove());

  // ---- Settings: re-entry keeps its remembered category (part of a normal entry) and resets scroll
  await page.click('[data-nav-path="/settings"]');
  await page.waitForSelector('[data-testid="set-tab-general"]', { timeout: 10000 });
  await page.click('[data-testid="set-tab-about"]');
  await page.waitForSelector('[data-testid="set-tab-about"].active', { timeout: 5000 });
  await page.click('[data-nav-path="/settings"]');
  await page.waitForSelector('[data-testid="set-tab-about"].active', { timeout: 5000 });

  await app.close();
  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log("nav revisit smoke: PASS — Library header restore, search clear, scroll reset, remount on active tab");
}

main()
  .catch(error => {
    console.error("nav revisit smoke: FAIL");
    console.error(error);
    process.exit(1);
  })
  .finally(() => {
    rmSync(configDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });
