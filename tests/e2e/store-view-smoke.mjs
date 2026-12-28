/**
 * Installed-vs-owned smoke: an owned-but-not-installed game (Store category + external entry with
 * installed = 0) stays out of collections, shows in its Store view under "Not installed" with a
 * badge, and its detail page swaps Play for Install instead of showing Play.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-owned-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-owned-data-"));
const env = {
  ...process.env,
  MSP_DISABLE_ONBOARDING: "1",
  MSP_DISABLE_AUTO_ACH: "1",
  MSP_DISABLE_ENRICH: "1",
  XDG_CONFIG_HOME: configDir,
  XDG_DATA_HOME: dataDir,
};
delete env.ELECTRON_RUN_AS_NODE;

const pageErrors = [];

async function launch() {
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => {
    pageErrors.push(error.message);
    console.log(`PAGEERROR: ${error.message}`);
  });
  return { app, page };
}

async function main() {
  let { app, page } = await launch();
  await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
  const [installedId, ownedId] = await page.evaluate(async () => {
    const installed = await window.electron.msp.library.create({ name: "Alpha", platform: "PC" });
    const owned = await window.electron.msp.library.create({ name: "Beta", platform: "PC" });
    return [installed.id, owned.id];
  });
  await app.close();

  // Seed what the store-accounts import writes: Beta = owned on Steam, not installed; both in Store: Steam
  const db = new DatabaseSync(path.join(dataDir, "MySweetLauncher", "mysweetlauncher.db"));
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, first_seen_at, last_seen_at) VALUES (?, 'steam', '999', '', 0, ?, ?)"
  ).run(ownedId, now, now);
  // same game owned on two more stores: the Install button must let the user choose
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, first_seen_at, last_seen_at) VALUES (?, 'epic', 'ns123:cat456:App789', '', 0, ?, ?)"
  ).run(ownedId, now, now);
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, first_seen_at, last_seen_at) VALUES (?, 'gog', '1207659150', '', 0, ?, ?)"
  ).run(ownedId, now, now);
  const category = db
    .prepare("INSERT INTO categories (guid, name) VALUES (?, ?) RETURNING id")
    .get("store-view-smoke-steam", "Store: 🔵Steam🔵");
  for (const id of [installedId, ownedId]) {
    db.prepare("INSERT INTO game_categories (game_id, category_id) VALUES (?, ?)").run(id, category.id);
  }
  db.close();

  ({ app, page } = await launch());
  try {
    await page.waitForSelector('[data-testid="hub-hero"]', { timeout: 60000 });
    const hero = await page.locator('[data-testid="hub-hero"]').innerText();
    assert.match(hero, /1 installed · 1 owned, not installed/, "hero counts installed vs owned");

    const storeCard = page.locator('[data-testid="hub-col-store:Steam"]');
    assert.match(await storeCard.innerText(), /1 installed · 2 owned/, "store card splits installed / owned");

    // the meta row must never clip against the card's content edge (installed/owned + disk size wrap)
    const metaFit = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".bstb")];
      let items = 0;
      const over = [];
      const fits = cards.every(card => {
        const info = card.querySelector(".bstb-info");
        if (!info) return true;
        const rows = [...card.querySelectorAll(".bstb-meta-item")];
        items += rows.length;
        // the meta's true content edge: .bstb-info's padding box minus its right reserve
        const edge = info.getBoundingClientRect().right - (parseFloat(getComputedStyle(info).paddingRight) || 0);
        const bad = rows.filter(item => item.getBoundingClientRect().right > edge + 0.5);
        for (const item of bad) over.push({ text: item.innerText.replace(/\s+/g, " ").trim(), over: Math.round(item.getBoundingClientRect().right - edge), card: Math.round(card.getBoundingClientRect().width) });
        return bad.length === 0;
      });
      // at the default zoom nothing should need the ellipsis fallback from the narrow-card CSS
      const truncated = [...document.querySelectorAll(".bstb-meta-item > span")]
        .filter(span => span.scrollWidth > span.clientWidth + 1)
        .map(span => span.textContent.trim());
      return { cards: cards.length, items, fits, over, truncated };
    });
    assert.ok(metaFit.cards > 0 && metaFit.items > 0, "store cards with meta are rendered");
    assert.ok(metaFit.fits, `store card meta fits inside the card (wraps instead of clipping): ${JSON.stringify(metaFit.over)}`);
    assert.deepEqual(metaFit.truncated, [], "store meta labels are not ellipsized at the default zoom");

    // RMB expands the collection's games directly under its own card (not below the row); RMB again collapses.
    await storeCard.click({ button: "right" });
    await page.waitForSelector('[data-testid="hub-peek"]', { timeout: 5000 });
    assert.equal(await page.locator('[data-testid="hub-store-tools"]').count(), 0, "right-click does not enter the collection");
    await page.waitForSelector(`[data-testid="hub-peek"] [data-testid="peek-game-${installedId}"]`, { timeout: 5000 });
    await page.waitForSelector(`[data-testid="hub-peek"] [data-testid="peek-game-${ownedId}"]`, { timeout: 5000 });
    assert.equal(await page.locator(`[data-testid="hub-peek"] [data-testid="peek-game-${installedId}"]`).count(), 1, "peek lists the installed game once");
    assert.equal(await page.locator(`[data-testid="hub-peek"] [data-testid="peek-game-${ownedId}"]`).count(), 1, "peek lists the owned game once");
    assert.match(await page.locator('[data-testid="hub-peek"]').innerText(), /2 games/);
    await page.waitForTimeout(500);
    const peekFit = await page.evaluate(() => {
      const peek = document.querySelector('[data-testid="hub-peek"]');
      const col = peek && peek.closest(".hub-col");
      const card = col && col.querySelector(".bstb, .bstk");
      if (!peek || !card) return null;
      const p = peek.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      return { dx: Math.abs(p.left - c.left), dw: Math.abs(p.width - c.width), gap: p.top - c.bottom };
    });
    assert.ok(peekFit, "peek sits inside the card's own column");
    assert.ok(peekFit.dx < 2 && peekFit.dw < 2, `peek matches its card width (dx ${peekFit.dx}, dw ${peekFit.dw})`);
    assert.ok(peekFit.gap >= 0 && peekFit.gap < 30, `peek sits directly under its card (gap ${peekFit.gap})`);
    await storeCard.click({ button: "right" });
    await page.waitForFunction(() => !document.querySelector('[data-testid="hub-peek"]'), null, { timeout: 5000 });

    await storeCard.click();
    await page.waitForSelector('[data-testid="hub-group-installed"]', { timeout: 10000 });
    assert.match(await page.locator('[data-testid="hub-group-installed"]').innerText(), /1/);
    assert.match(await page.locator('[data-testid="hub-group-owned"]').innerText(), /1/);
    assert.equal(await page.locator(`[data-testid="hub-owned-${ownedId}"]`).count(), 1, "owned tile has a Not installed badge");
    assert.equal(await page.locator(`[data-testid="hub-owned-${installedId}"]`).count(), 0, "installed tile has no badge");

    // minimal toolbar: search and the segmented install filter share one row
    const toolbar = await page.evaluate(() => {
      const wrap = document.querySelector('[data-testid="hub-store-tools"]');
      const search = wrap && wrap.querySelector('[data-testid="hub-store-search"]');
      if (!wrap || !search) return null;
      const s = search.getBoundingClientRect();
      const seg = wrap.querySelector('[data-testid="hub-store-filter"]');
      const active = wrap.querySelector('[data-testid="hub-store-filter-all"][aria-selected="true"]');
      if (!seg || !active) return null;
      const g = seg.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      return {
        active: active.innerText.trim(),
        aligned: Math.abs(s.top + s.height / 2 - (g.top + g.height / 2)) < 6,
        rightAligned: Math.abs(g.right - w.right) < 2,
      };
    });
    assert.ok(toolbar && toolbar.aligned, "search + segmented filter share one toolbar row");
    assert.equal(toolbar.active, "All");
    assert.ok(toolbar.rightAligned, "segmented filter sits at the right edge of the toolbar");

    // Store-scoped search narrows both groups; the count chip follows the results
    await page.fill('[data-testid="hub-store-search"]', "alpha");
    await page.waitForTimeout(250);
    assert.match(await page.locator('[data-testid="hub-store-search-count"]').innerText(), /1 of 2/);
    assert.equal(await page.locator(`[data-testid="pnl-tile-${installedId}"]`).count(), 1, "search keeps the matching installed tile");
    assert.equal(await page.locator('[data-testid="hub-group-owned"]').count(), 0, "search hides the group with no match");
    await page.fill('[data-testid="hub-store-search"]', "");
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="hub-group-owned"]').count(), 1, "clearing the search brings both groups back");
    assert.equal(await page.locator('[data-testid="hub-store-search-count"]').count(), 0, "the count chip hides without a query");

    await page.locator('[data-testid="hub-store-filter-notinstalled"]').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('[data-testid="hub-group-installed"]').count(), 0, "Not installed filter hides the installed group");
    // filter + search: exactly one truthful empty state
    await page.fill('[data-testid="hub-store-search"]', "alpha");
    await page.waitForTimeout(250);
    assert.equal(await page.locator(".hub-none").count(), 1, "one empty state when the search only matches the hidden group");
    assert.match(await page.locator(".hub-none").innerText(), /No not-installed Steam game matches/);
    await page.fill('[data-testid="hub-store-search"]', "zzz");
    await page.waitForTimeout(250);
    assert.equal(await page.locator(".hub-none").count(), 1);
    assert.match(await page.locator(".hub-none").innerText(), /No Steam game matches/);
    await page.fill('[data-testid="hub-store-search"]', "");
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="hub-group-owned"]').count(), 1);

    await page.locator(`[data-testid="pnl-tile-${ownedId}"]`).click();
    await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 10000 });
    assert.equal(await page.locator('[data-testid="pnd-play"]').count(), 0, "no Play button on an uninstalled owned game");
    assert.equal(await page.locator('[data-testid="pnd-install"]').count(), 1, "Install button replaces Play");
    assert.match(await page.locator('[data-testid="pnd-install"]').innerText(), /Install/);
    assert.match(
      await page.locator('[data-testid="pnd-owned"]').innerText(),
      /Not installed · Steam · Epic Games · GOG/,
      "the chip names every store that owns the game"
    );
    await page.locator('[data-testid="pnd-install"]').click();
    await page.waitForSelector('[data-testid="pnd-install-menu"]', { timeout: 5000 });
    assert.deepEqual(
      await page.locator('[data-testid="pnd-install-menu"] button').allInnerTexts(),
      ["Install with Steam", "Open Epic Games store page", "Open GOG store page"],
      "multi-store owned game offers which store to install from"
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[data-testid="pnd-install-menu"]').count(), 0, "Escape closes the store menu");

    assert.deepEqual(pageErrors, [], "no renderer errors while browsing the store view");
    console.log("store view smoke: PASS — hero/store counts, installed vs not installed groups, badge, filter, Install replaces Play, multi-store picker");
  } finally {
    await app.close().catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
