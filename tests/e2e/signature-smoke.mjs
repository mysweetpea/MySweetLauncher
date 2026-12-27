/**
 * Signature smoke: manual inputs Cartoony + Ragdoll + Physics + Explosives become the curated
 * Physics Brawler card; adding Party switches it dynamically to Party Brawler; saved as auto.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { chipSlug } from "../../src/shell/categories.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const work = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-signature-"));
const configDir = path.join(work, "config");
const dataDir = path.join(work, "data");
fs.mkdirSync(configDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
const env = {
  ...process.env,
  MSP_DISABLE_ONBOARDING: "1",
  MSP_DISABLE_AUTO_ACH: "1",
  MSP_DISABLE_ENRICH: "1",
  XDG_CONFIG_HOME: configDir,
  XDG_DATA_HOME: dataDir,
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.HYPRLAND_INSTANCE_SIGNATURE;
const errors = [];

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

    const game = await page.evaluate(() =>
      window.electron.msp.library.create({
        name: "Signature Manual Test",
        platform: "PC",
        categories: ["Store: 📦Other📦", "Playable: 👤Singleplayer"],
        genres: [],
        tags: [],
      })
    );
    await page.locator('.nav-item[data-nav-path="/library"]').first().click();
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 15000 });
    await page.fill('[data-testid="pnl-search"]', "Signature Manual Test");
    await page.waitForSelector(`[data-testid="pnl-tile-${game.id}"]`, { timeout: 10000 });
    await page.locator(`[data-testid="pnl-tile-${game.id}"]`).click();
    await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 10000 });
    await page.locator('[data-testid="pnd-more"]').click();
    await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 5000 });
    await page.locator('[data-testid="pnd-menu-edit"]').click();
    await page.waitForSelector('[data-testid="game-form"]', { timeout: 5000 });
    await page.locator('[data-testid="gf-tab-details"]').click();
    await page.waitForSelector('[data-testid="gf-cat-preview"]', { timeout: 5000 });

    const previewGenre = async () => {
      const el = page.locator('[data-testid="gf-cat-preview-genre"]');
      return (await el.count()) ? (await el.innerText()).replace(/\s+/g, " ").trim() : "";
    };
    const addChip = async (value) => {
      await page.click('[data-testid="gf-genre-own"]');
      await page.fill('[data-testid="gf-genre-input"]', value);
      await page.click('[data-testid="gf-genre-add"]');
    };

    for (const label of ["Cartoony", "Ragdoll", "Physics"]) {
      await addChip(label);
      const chip = `[data-testid="gf-genre-${chipSlug(label)}"]`;
      await page.waitForFunction(
        selector => document.querySelector(selector)?.getAttribute("aria-pressed") === "true",
        chip,
        { timeout: 5000 }
      );
    }
    assert.notEqual(await previewGenre(), "Physics Brawler", "no signature before the brawler evidence");
    await addChip("Explosives");
    await page.waitForFunction(
      () => /Physics Brawler/.test(document.querySelector('[data-testid="gf-cat-preview-genre"]')?.textContent || ""),
      null,
      { timeout: 5000 }
    );
    assert.equal(await previewGenre(), "Physics Brawler");

    // Adding Party (a built-in genre chip) flips the dynamic Signature to Party Brawler.
    await page.locator('[data-testid="gf-genre-party"]').click();
    await page.waitForFunction(
      () => /Party Brawler/.test(document.querySelector('[data-testid="gf-cat-preview-genre"]')?.textContent || ""),
      null,
      { timeout: 5000 }
    );
    assert.equal(await previewGenre(), "Party Brawler");

    // Remove Party again → back to Physics Brawler.
    await page.locator('[data-testid="gf-genre-party"]').click();
    await page.waitForFunction(
      () => /Physics Brawler/.test(document.querySelector('[data-testid="gf-cat-preview-genre"]')?.textContent || ""),
      null,
      { timeout: 5000 }
    );

    await page.locator('[data-testid="gf-save"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="game-form"]'), null, { timeout: 8000 });
    const saved = await page.evaluate(id => window.electron.msp.library.get(id), game.id);
    assert.equal(saved.bucketManual, false, "signature is automatic, not a manual pin");
    assert.ok(
      (saved.categories || []).some(cat => /Playable: 👤Singleplayer.*Physics Brawler/.test(cat.name)),
      `saved signature category: ${JSON.stringify(saved.categories)}`
    );
    assert.deepEqual((saved.genres || []).map(g => g.name).sort(), ["Cartoony", "Explosives", "Physics", "Ragdoll"]);

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log("signature smoke: PASS — four descriptors → Physics Brawler, Party flips to Party Brawler, saved auto");
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("signature smoke: FAIL");
  console.error(error);
  process.exit(1);
});
