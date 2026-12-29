/**
 * Edit game category smoke: the live Library-card preview, auto re-derive on genre/tag edits,
 * manual Primary genre pinning, Auto reset, and typed custom genres — all in the real Edit game modal.
 * Run: node tests/e2e/edit-category-smoke.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const work = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-editcat-"));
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
        name: "Edit Cat Quest",
        platform: "PC",
        categories: ["Store: 📦Other📦", "Playable: 👤Singleplayer"],
        genres: [],
        tags: [],
      })
    );
    assert.ok(game?.id, "fixture game created");

    const openEdit = async () => {
      await page.locator('.nav-item[data-nav-path="/library"]').first().click();
      await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 15000 });
      await page.fill('[data-testid="pnl-search"]', "Edit Cat Quest");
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
    const pickBucket = async labelText => {
      await page.locator('[data-testid="gf-bucket"]').click();
      const option = page.locator('[role="option"]').filter({ hasText: labelText }).first();
      await option.waitFor({ timeout: 5000 });
      await option.click();
    };
    const savedCategories = () =>
      page.evaluate(
        id =>
          window.electron.msp.library.get(id).then(found => (found.categories || []).map(item => item.name || item)),
        game.id
      );

    // 1. Genre-less entry: preview shows the Single-player row with no genre part yet.
    await openEdit();
    const previewText = (await page.locator('[data-testid="gf-cat-preview"]').innerText()).replace(/\s+/g, " ");
    assert.match(previewText, /Store/);
    assert.match(previewText, /Other/);
    assert.match(previewText, /Playable.*Singleplayer/);
    assert.match(previewText, /sits under in the Library hub/);
    assert.equal(await previewGenre(), "", "no genre part before a genre is picked");

    // 2. Adding Music as a genre re-derives the category live.
    await addChip("genre", "Music");
    await page.waitForSelector('[data-testid="gf-cat-preview-genre"]', { timeout: 5000 });
    assert.match(await previewGenre(), /Music/);
    assert.equal(await page.locator('[data-testid="gf-save"]').isDisabled(), false);
    await page.locator('[data-testid="gf-save"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="game-form"]'), null, { timeout: 8000 });
    let categories = await savedCategories();
    assert.ok(categories.some(name => /Playable: 👤Singleplayer 🎵Music🎵/.test(name)), `saved Music bucket: ${categories}`);

    // 3. A manual Primary genre pick stays pinned through a tag edit; Auto re-derives.
    await openEdit();
    assert.match(await previewGenre(), /Music/);
    await page.locator('[data-testid="gf-tab-basics"]').click();
    await page.waitForSelector('[data-testid="gf-cat-preview-play"]', { timeout: 5000 });
    await pickBucket("Puzzle");
    await sleep(300);
    assert.match(await previewGenre(), /Puzzle/);
    await page.locator('[data-testid="gf-tab-details"]').click();
    await addChip("tag", "Indie"); // neutral tag: does not outscore the Music genre bucket
    await sleep(400);
    assert.match(await previewGenre(), /Puzzle/, "manual Primary genre survives genre/tag edits");
    await page.locator('[data-testid="gf-tab-basics"]').click();
    await pickBucket("Auto");
    await sleep(300);
    assert.match(await previewGenre(), /Music/, "Auto re-derives from the genres/tags");

    // 4. A typed custom genre becomes the primary genre (same as the wizard's Add your own).
    await page.locator('[data-testid="gf-tab-details"]').click();
    await addChip("genre", "Visual Novel");
    await page.waitForFunction(
      () => /Visual Novel/.test(document.querySelector('[data-testid="gf-cat-preview-genre"]')?.textContent || ""),
      null,
      { timeout: 5000 }
    );
    assert.match(await previewGenre(), /Visual Novel/);
    await page.locator('[data-testid="gf-tab-basics"]').click();
    const bucketButton = await page.locator('[data-testid="gf-bucket"]').innerText();
    assert.match(bucketButton.replace(/\s+/g, " "), /Visual Novel \(custom\)/);
    await page.locator('[data-testid="gf-save"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="game-form"]'), null, { timeout: 8000 });
    categories = await savedCategories();
    assert.ok(
      categories.some(name => /Playable: 👤Singleplayer 🎮Visual Novel🎮/.test(name)),
      `saved custom genre bucket: ${categories}`
    );

    assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
    console.log("edit category smoke: PASS — live preview, Music auto re-derive, manual pin, Auto reset, custom genre saved");
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("edit category smoke: FAIL");
  console.error(error);
  process.exit(1);
});
