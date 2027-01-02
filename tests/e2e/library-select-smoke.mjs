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
import { pickSelect } from "./select.mjs";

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

    // Bulk "More fields" edit: Ctrl+click multi-select, Change Store (built-in + custom + clear), tags, platform, category, hide/unhide.
    if (await page.locator('[data-testid="pnd-back"]').count()) {
      await page.locator('[data-testid="pnd-back"]').first().click();
      await page.waitForSelector(".pnd", { state: "detached", timeout: 5000 });
    }
    const token = `BulkPick${Date.now()}`;
    const ids = await page.evaluate(async prefix => {
      const a = await window.electron.msp.library.create({
        name: `${prefix} Alpha`,
        platform: "PC",
        categories: ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer"],
        tags: ["seed-tag"],
      });
      const b = await window.electron.msp.library.create({
        name: `${prefix} Beta`,
        categories: ["Store: 📦Old Store📦"],
      });
      localStorage.setItem("msp:customStores:v1", JSON.stringify([{ id: "custom-itch", label: "Itch Shelf", icon: "" }]));
      return [a.id, b.id];
    }, token);
    await page.reload();
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 30000 });
    await page.locator('[data-testid="pnl-search"]').fill(token);
    for (const id of ids) {
      await page.waitForSelector(`[data-testid="pnl-tile-${id}"]`, { state: "attached", timeout: 10000 });
    }
    for (const id of ids) {
      await page.locator(`[data-testid="pnl-tile-${id}"]`).first().click({ modifiers: ["Control"] });
    }
    await page.waitForSelector('[data-testid="pnl-bulk"]', { timeout: 5000 });
    assert.equal(await page.locator('[data-testid="pnl-bulk-count"]').innerText(), "2 selected");
    await page.locator('[data-testid="pnl-bulk-more"]').click();
    await page.waitForSelector('[data-testid="pnl-bulk-more-panel"]', { timeout: 3000 });

    await page.setViewportSize({ width: 1097, height: 800 });
    await page.waitForTimeout(250);
    const fits = await page.evaluate(() => {
      const rect = sel => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      return { bar: rect('[data-testid="pnl-bulk"]'), panel: rect('[data-testid="pnl-bulk-more-panel"]'), vw: window.innerWidth, vh: window.innerHeight };
    });
    for (const [name, r] of [["bar", fits.bar], ["panel", fits.panel]]) {
      assert.ok(r.left >= 0 && r.right <= fits.vw, `bulk ${name} fits horizontally at 1097px (${JSON.stringify(r)})`);
      assert.ok(r.top >= 0 && r.bottom <= fits.vh, `bulk ${name} fits vertically at 1097px (${JSON.stringify(r)})`);
    }

    const pollGames = async (check, label) => {
      let last = null;
      for (let i = 0; i < 50; i += 1) {
        last = await page.evaluate(gameIds => Promise.all(gameIds.map(id => window.electron.msp.library.get(id))), ids);
        if (last.every(check)) return last;
        await new Promise(r => setTimeout(r, 100));
      }
      assert.fail(`${label}: last=${JSON.stringify(last)}`);
    };

    // Change Store to built-in GOG: replaces each game's Store categories, keeps Playable/category/tags, selection stays
    await pickSelect(page, "pnl-bulk-store", "GOG");
    await page.click('[data-testid="pnl-bulk-store-apply"]');
    await pollGames(
      g => {
        const cats = g.categories.map(c => c.name);
        return cats.filter(n => /^Store\s*:/i.test(n)).join("|") === "Store: 🔵GOG🔵" && !g.hidden;
      },
      "both games switched to Store: GOG"
    );
    const alphaAfterStore = await page.evaluate(id => window.electron.msp.library.get(id), ids[0]);
    assert.ok(alphaAfterStore.categories.some(c => c.name === "Playable: 👤Singleplayer"), "Playable category untouched by store change");
    assert.ok(alphaAfterStore.tags.some(t => t.name === "seed-tag"), "tags untouched by store change");
    assert.ok(await page.locator('[data-testid="pnl-bulk-more-panel"]').isVisible(), "More fields stays open to chain edits");

    // Custom store from localStorage appears in picker and applies Store: 📦Itch Shelf📦
    await pickSelect(page, "pnl-bulk-store", "Itch Shelf");
    await page.click('[data-testid="pnl-bulk-store-apply"]');
    await pollGames(
      g => g.categories.map(c => c.name).filter(n => /^Store\s*:/i.test(n)).join("|") === "Store: 📦Itch Shelf📦",
      "custom store applied"
    );

    // No store clears Store categories
    await pickSelect(page, "pnl-bulk-store", "No store");
    await page.click('[data-testid="pnl-bulk-store-apply"]');
    await pollGames(g => !g.categories.some(c => /^Store\s*:/i.test(c.name)), "store cleared");

    // Tags add (comma-separated) and remove
    await page.fill('[data-testid="pnl-bulk-tags"]', "bulk-one, bulk-two");
    await page.click('[data-testid="pnl-bulk-tag-add"]');
    await pollGames(g => ["bulk-one", "bulk-two"].every(tag => g.tags.some(t => t.name === tag)), "bulk tags added");
    await page.fill('[data-testid="pnl-bulk-tags"]', "bulk-one");
    await page.click('[data-testid="pnl-bulk-tag-remove"]');
    await pollGames(g => !g.tags.some(t => t.name === "bulk-one") && g.tags.some(t => t.name === "bulk-two"), "bulk tag removed");

    // Platform
    await pickSelect(page, "pnl-bulk-platform", "Linux");
    await page.click('[data-testid="pnl-bulk-platform-apply"]');
    await pollGames(g => g.platform && g.platform.name === "Linux", "bulk platform set to Linux");

    // Category add
    await page.fill('[data-testid="pnl-bulk-category"]', "Bulk Shelf X");
    await page.click('[data-testid="pnl-bulk-category-apply"]');
    await pollGames(g => g.categories.some(c => c.name === "Bulk Shelf X"), "bulk category added");

    // Hide then Unhide keeps selection + panel open so Unhide can be applied right after
    await page.click('[data-testid="pnl-bulk-hide"]');
    await pollGames(g => g.hidden === true, "bulk hide");
    assert.ok(await page.locator('[data-testid="pnl-bulk"]').isVisible(), "bulk bar still visible while hidden games selected");
    await page.click('[data-testid="pnl-bulk-unhide"]');
    await pollGames(g => g.hidden === false, "bulk unhide");

    // Failed bulk update surfaces inline in the bar (grid stays mounted), keeps typed input and selection
    await page.fill('[data-testid="pnl-bulk-tags"]', "x".repeat(120));
    await page.click('[data-testid="pnl-bulk-tag-add"]');
    await page.waitForSelector('[data-testid="pnl-bulk-error"]', { timeout: 4000 });
    assert.ok((await page.locator('[data-testid="pnl-bulk-error"]').innerText()).trim().length > 0, "bulk error message shown inline");
    assert.equal(await page.inputValue('[data-testid="pnl-bulk-tags"]'), "x".repeat(120), "typed tags preserved on failure");
    assert.equal(await page.locator('[data-testid="pnl-error"]').count(), 0, "page-level error screen not shown");
    assert.ok(await page.locator('[data-testid="pnl-bulk-count"]').isVisible(), "selection kept on bulk failure");

    // Boundary layout: clicking bar Status outside the panel closes it; reopen with Completed controls added and test 360px width
    await pickSelect(page, "pnl-bulk-status", "Completed");
    await page.waitForSelector('[data-testid="pnl-bulk-more-panel"]', { state: "detached", timeout: 3000 });
    await page.click('[data-testid="pnl-bulk-more"]');
    await page.waitForSelector('[data-testid="pnl-bulk-more-panel"]', { timeout: 3000 });
    await page.setViewportSize({ width: 360, height: 700 });
    await page.waitForTimeout(300);
    const narrowFit = await page.evaluate(() => {
      const r = sel => {
        const b = document.querySelector(sel).getBoundingClientRect();
        return { l: b.left, r: b.right, t: b.top, b: b.bottom };
      };
      return {
        bar: r('[data-testid="pnl-bulk"]'),
        panel: r('[data-testid="pnl-bulk-more-panel"]'),
        store: r('[data-testid="pnl-bulk-store"]'),
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
    });
    for (const key of ["bar", "panel", "store"]) {
      const b = narrowFit[key];
      assert.ok(
        b.l >= 0 && b.r <= narrowFit.vw && b.t >= 0 && b.b <= narrowFit.vh,
        `${key} stays fully inside 360x700 viewport even with wrapped bar (${JSON.stringify(b)})`
      );
    }
    await page.fill('[data-testid="pnl-bulk-tags"]', "");

    // Escape closes only the More fields panel (selection intact); second Escape clears selection
    await page.locator('[data-testid="pnl-bulk-more"]').focus();
    await page.keyboard.press("Escape");
    await page.waitForSelector('[data-testid="pnl-bulk-more-panel"]', { state: "detached", timeout: 3000 });
    assert.ok(await page.locator('[data-testid="pnl-bulk"]').isVisible(), "selection kept after Escape closes panel");
    await page.keyboard.press("Escape");
    await page.waitForSelector('[data-testid="pnl-bulk"]', { state: "detached", timeout: 3000 });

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
