/**
 * Store accounts smoke: Settings → Launcher → Store accounts card renders the three stores,
 * Connect is offered while disconnected, import option + auto-refresh toggles persist, and
 * "Refresh all" with no connected accounts explains itself instead of failing.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-data-"));
const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

async function main() {
  const errors = [];
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  await page.reload();
  await page.waitForSelector(".topbar .nav-item", { timeout: 60000 });

  try {
    await page.locator('.nav-item[data-nav-path="/settings"]').first().click();
    await page.locator('[data-testid="set-tab-launcher"]').click();
    await page.waitForSelector('[data-testid="store-accounts-card"]', { timeout: 15000 });
    assert.match(
      (await page.locator('[data-testid="store-accounts-card"] h2').innerText()) || "",
      /Stores/,
      "one merged Stores card owns accounts and the installed-games import toggle"
    );
    assert.equal(await page.locator('[data-testid="launchers-card"]').count(), 0, "the separate Official game launchers card is gone");
    for (const store of ["steam", "epic", "gog"]) {
      assert.equal(
        await page.locator(`[data-testid="set-launcher-${store}"]`).count(),
        1,
        `${store} row carries the installed-games import toggle`
      );
    }

    for (const store of ["steam", "epic", "gog"]) {
      await page.waitForSelector(`[data-testid="store-account-${store}"]`, { timeout: 5000 });
      assert.equal(
        await page.locator(`[data-testid="store-account-connect-${store}"]`).count(),
        1,
        `${store} offers Connect while disconnected`
      );
      assert.match(
        (await page.textContent(`[data-testid="store-account-${store}-status"]`)) || "",
        /Sign in to pull/,
        `${store} explains what connecting does`
      );
    }

    // import options + auto-refresh persist to the settings store
    const settingsFile = path.join(configDir, "MySweetLauncher", "ascendarasettings.json");
    await page.locator('[data-testid="store-import-playtime"]').uncheck();
    await page.waitForTimeout(500);
    let settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(settings.mspStoreImportOptions.playtime, false, "playtime toggle persisted");
    assert.equal(settings.mspStoreImportOptions.games, true, "other options untouched");
    await page.locator('[data-testid="store-import-playtime"]').check();
    await page.locator('[data-testid="store-auto-refresh"]').uncheck();
    await page.waitForTimeout(500);
    settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(settings.mspStoreAutoRefresh, false, "auto-refresh toggle persisted");

    // Refresh all with no connected accounts says so
    await page.locator('[data-testid="store-accounts-refresh-all"]').click();
    await page.waitForFunction(
      () => /Connect a store account first/.test(document.querySelector('[data-testid="store-accounts-note"]')?.textContent || ""),
      null,
      { timeout: 15000 }
    );

    assert.deepEqual(errors, [], `page errors: ${errors.join("\n")}`);
    console.log("store-accounts smoke: PASS — card renders, connect offered, options persist, refresh-all guard works");
  } finally {
    await app.close().catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
