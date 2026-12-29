/**
 * Manual-entry genre/tag robustness smoke: custom tags drive the Library card when nothing
 * scores, genres/tags never stay selected in both lists, every custom label is pickable as the
 * primary genre, and a manual Primary genre pin survives reopening.
 * Run: node tests/e2e/manual-tags-smoke.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { chipSlug } from "../../src/shell/categories.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const work = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-manualtags-"));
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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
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
        name: "Bomb Squad Test",
        platform: "PC",
        categories: ["Store: 📦Other📦", "Playable: 👤Singleplayer 🧭Action-Adventure🧭"],
        genres: [],
        tags: [],
      })
    );
    assert.ok(game?.id, "fixture game created");

    const openEdit = async () => {
      await page.locator('.nav-item[data-nav-path="/library"]').first().click();
      await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 15000 });
      await page.fill('[data-testid="pnl-search"]', "Bomb Squad Test");
      await page.waitForSelector(`[data-testid="pnl-tile-${game.id}"]`, { timeout: 10000 });
      await page.locator(`[data-testid="pnl-tile-${game.id}"]`).click();
      await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 10000 });
      await page.locator('[data-testid="pnd-more"]').click();
      await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 5000 });
      await page.locator('[data-testid="pnd-menu-edit"]').click();
      await page.waitForSelector('[data-testid="game-form"]', { timeout: 5000 });
      await page.locator('[data-testid="gf-tab-details"]').click();
      await page.waitForSelector('[data-testid="gf-cat-preview"]', { timeout: 5000 });
    };
    const previewGenre = async () => {
      const el = page.locator('[data-testid="gf-cat-preview-genre"]');
      return (await el.count()) ? (await el.innerText()).replace(/\s+/g, " ").trim() : "";
    };
    const addChip = async (kind, value) => {
      await page.click(`[data-testid="gf-${kind}-own"]`);
      await page.fill(`[data-testid="gf-${kind}-input"]`, value);
      await page.click(`[data-testid="gf-${kind}-add"]`);
    };
    const chipPressed = async (kind, label) => {
      const loc = page.locator(`[data-testid="gf-${kind}-${chipSlug(label)}"]`);
      return (await loc.count()) ? loc.first().getAttribute("aria-pressed") : null;
    };
    const pickBucket = async labelText => {
      await page.locator('[data-testid="gf-bucket"]').click();
      const option = page.locator('[role="option"]').filter({ hasText: labelText }).first();
      await option.waitFor({ timeout: 5000 });
      await option.click();
    };

    await openEdit();
    // 1. Custom tags are stored for smart collections; the automatic Library card stays broad.
    await addChip("tag", "Ragdoll Physics");
    await sleep(250);
    assert.equal(await chipPressed("tag", "Ragdoll Physics"), "true");
    assert.equal(await previewGenre(), "Action-Adventure");
    await addChip("tag", "Explosives / Combat");
    await sleep(250);
    assert.equal(await previewGenre(), "Action-Adventure", "tags do not replace the broad card");

    // 2. Same label in both sections is impossible: adding it as a Genre moves it out of Tags,
    // and a user-authored custom Genre becomes the Library card override.
    await addChip("genre", "Explosives / Combat");
    await page.waitForFunction(
      () => /Explosives\s*\/?\s*Combat/.test(document.querySelector('[data-testid="gf-cat-preview-genre"]')?.textContent || ""),
      null,
      { timeout: 5000 }
    );
    await sleep(250);
    assert.equal(await chipPressed("genre", "Explosives / Combat"), "true");
    assert.notEqual(await chipPressed("tag", "Explosives / Combat"), "true", "tag duplicate removed");
    await addChip("genre", "Cartoony");
    await sleep(250);
    assert.equal(await chipPressed("genre", "Cartoony"), "true");
    assert.notEqual(await chipPressed("tag", "Cartoony"), "true");
    assert.match(await previewGenre(), /Explosives\s*\/?\s*Combat/, "first typed custom genre stays the override");

    // 3. Every custom genre/tag is offered as a Primary genre choice and can be saved.
    await page.locator('[data-testid="gf-tab-basics"]').click();
    await pickBucket("Ragdoll Physics");
    await page.locator('[data-testid="gf-save"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="game-form"]'), null, { timeout: 8000 });
    let saved = await page.evaluate(id => window.electron.msp.library.get(id), game.id);
    assert.equal(saved.bucketManual, true, "manual Primary genre pin is saved");
    assert.ok(
      (saved.categories || []).some(cat => /Playable: 👤Singleplayer.*Ragdoll Physics/.test(cat.name)),
      `saved custom primary genre: ${JSON.stringify(saved.categories)}`
    );
    assert.deepEqual((saved.tags || []).map(t => t.name).sort(), ["Ragdoll Physics"], "duplicate tags are gone");
    assert.deepEqual((saved.genres || []).map(g => g.name).sort(), ["Cartoony", "Explosives / Combat"]);

    // 4. Reopening keeps the pin: editing tags again does not silently override it.
    await openEdit();
    assert.match(await previewGenre(), /Ragdoll Physics/);
    await addChip("tag", "Neon");
    await sleep(300);
    assert.match(await previewGenre(), /Ragdoll Physics/, "saved manual pin survives a new tag edit");

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log("manual tags smoke: PASS — custom tags stay for smart collections, custom genre overrides the card, no duplicates, saved pin");
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("manual tags smoke: FAIL");
  console.error(error);
  process.exit(1);
});
