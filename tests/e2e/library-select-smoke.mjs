/**
 * Library mouse-drag highlight + keyboard selection/delete smoke.
 * Run: node tests/e2e/library-select-smoke.mjs (needs DISPLAY)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-sel-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-sel-data-"));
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

const tileIds = page => page.$$eval(".hub-tiles .pnl-tile[data-game-id]", els => els.map(el => el.dataset.gameId));
const selectedIds = page =>
  page.$$eval(".hub-tiles .pnl-tile.selected[data-game-id]", els => els.map(el => el.dataset.gameId));
const waitSelected = (page, count) =>
  page.waitForFunction(
    expected => document.querySelectorAll(".hub-tiles .pnl-tile.selected[data-game-id]").length === expected,
    count,
    { timeout: 3000 }
  );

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
    await page.evaluate(async () => {
      for (const name of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]) {
        await window.electron.msp.library.create({ name, platform: "PC" });
      }
    });
    await page.reload();
    await page.waitForSelector('[data-testid="hub-hero"]', { timeout: 60000 });
    await page.click('[data-testid="hub-hero"]', { button: "right" });
    await page.waitForFunction(() => document.querySelectorAll(".hub-tiles .pnl-tile[data-game-id]").length === 6, null, {
      timeout: 30000,
    });

    // Drag from the centre of tile 0 to the centre of tile 1: marquee highlights both.
    const boxes = await page.$$eval(".hub-tiles .pnl-tile[data-game-id]", els =>
      els.slice(0, 2).map(el => {
        const rect = el.getBoundingClientRect();
        return { id: el.dataset.gameId, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })
    );
    await page.mouse.move(boxes[0].x, boxes[0].y);
    await page.mouse.down();
    await page.mouse.move((boxes[0].x + boxes[1].x) / 2, (boxes[0].y + boxes[1].y) / 2, { steps: 4 });
    await page.waitForSelector('[data-testid="pnl-marquee"]', { timeout: 3000 });
    await page.mouse.move(boxes[1].x, boxes[1].y, { steps: 4 });
    await page.mouse.up();
    await page.waitForSelector('[data-testid="pnl-marquee"]', { state: "detached", timeout: 3000 });
    const dragged = await selectedIds(page);
    assert.ok(dragged.includes(boxes[0].id) && dragged.includes(boxes[1].id), "drag highlights both tiles");
    assert.ok(dragged.length >= 2, "drag highlight selects multiple tiles");
    await page.waitForSelector('[data-testid="pnl-bulk"]', { timeout: 3000 });
    assert.equal(await page.locator(".pnd").count(), 0, "drag does not open a detail page");

    // Delete: first Delete asks for confirmation, second Delete removes the highlighted games.
    const beforeDelete = await tileIds(page);
    await page.keyboard.press("Delete");
    await page.waitForSelector('[data-testid="pnl-delete-confirm"]', { timeout: 3000 });
    await page.keyboard.press("Delete");
    await page.waitForFunction(
      expected => document.querySelectorAll(".hub-tiles .pnl-tile[data-game-id]").length === expected,
      beforeDelete.length - dragged.length,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-testid="pnl-delete-confirm"]').count(), 0, "confirmation closes after delete");

    // Arrow keys move the highlight; Shift+Arrow extends it; Escape clears.
    await page.keyboard.press("ArrowRight");
    await waitSelected(page, 1);
    const first = (await selectedIds(page))[0];
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      previous => {
        const selected = document.querySelector(".hub-tiles .pnl-tile.selected[data-game-id]");
        return selected && selected.dataset.gameId !== previous;
      },
      first,
      { timeout: 3000 }
    );
    await page.keyboard.press("Shift+ArrowRight");
    await waitSelected(page, 2);
    await page.keyboard.press("Escape");
    await waitSelected(page, 0);

    // Enter on the keyboard-highlighted tile opens details; Escape leaves focus mode.
    await page.keyboard.press("ArrowRight");
    await waitSelected(page, 1);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".pnd", { timeout: 5000 });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".hub-tiles .pnl-tile[data-game-id]", { timeout: 3000 });

    // Normal click still opens details after a drag (the drag-swallow flag is gone).
    await page.locator(".hub-tiles .pnl-tile[data-game-id]").first().click();
    await page.waitForSelector(".pnd", { timeout: 5000 });

    assert.deepEqual(errors, [], "no console or page errors");
    console.log("library-select smoke: PASS — drag marquee, Delete confirm/delete, arrow + Shift selection, Enter detail");
  } finally {
    await app.close().catch(() => {});
    rmSync(configDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
