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
import { NEW_MARKS_EVENT, NEW_MARKS_KEY } from "../../src/shell/newMarks.mjs";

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

async function scrollHubToBottom(page, parentSelector, id) {
  return page.evaluate(({ parentSelector, id }) => {
    const scroller = document.querySelector(".hub-scroll");
    const parent = scroller && scroller.querySelector(parentSelector);
    if (!scroller || !parent) throw new Error(`hub scroller / ${parentSelector} not found`);
    const spacer = document.createElement("div");
    spacer.id = id;
    spacer.style.height = "4200px"; // e2e spacer on a React-managed node; removed by cleanupHubSpacer
    parent.appendChild(spacer);
    scroller.scrollTop = scroller.scrollHeight;
    return scroller.scrollTop;
  }, { parentSelector, id });
}

async function cleanupHubSpacer(page, id) {
  await page.evaluate(id => {
    const scroller = document.querySelector(".hub-scroll");
    document.getElementById(id)?.remove();
    if (scroller) scroller.scrollTop = 0;
  }, id);
  await page.waitForTimeout(150);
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

    // Hub home never shows the back-to-top button even when scrolled far down.
    const homeScrollTop = await scrollHubToBottom(page, ".hub", "e2e-home-spacer");
    assert.ok(homeScrollTop > 1000, "hub home scrolled far down for the guard check");
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="hub-back-to-top"]').count(), 0, "back-to-top never appears on hub home");
    await cleanupHubSpacer(page, "e2e-home-spacer");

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

    // Hovering a collection card shows only the glyph-only right-click hint (no Games pill).
    assert.equal(
      await storeCard.evaluate(el => getComputedStyle(el.querySelector(".card-rmb")).opacity),
      "0",
      "right-click hint is hidden until the card is hovered"
    );
    const cardHandle = await storeCard.elementHandle();
    await storeCard.hover();
    await page.waitForFunction(
      el => {
        const hint = el && el.querySelector(".card-rmb");
        return Boolean(hint && getComputedStyle(hint).opacity === "1");
      },
      cardHandle,
      { timeout: 2500 }
    );
    assert.equal(await page.locator(".bstk-open, .bstb-open").count(), 0, "collection cards no longer show a Games pill on hover");
    const rmbHint = await storeCard.evaluate(el => {
      const hint = el.querySelector(".card-rmb");
      if (!hint) return null;
      const box = hint.getBoundingClientRect();
      const cardBox = el.getBoundingClientRect();
      const glyph = hint.querySelector("svg");
      const glyphBox = glyph ? glyph.getBoundingClientRect() : { width: 0, height: 0 };
      return {
        text: hint.textContent.trim(),
        svg: Boolean(glyph),
        width: box.width,
        height: box.height,
        glyphWidth: glyphBox.width,
        glyphHeight: glyphBox.height,
        insetRight: cardBox.right - box.right,
        insetTop: box.top - cardBox.top,
      };
    });
    assert.ok(rmbHint, "store card renders the right-click hint");
    assert.equal(rmbHint.text, "", "right-click hint is glyph-only (no label text)");
    assert.ok(
      rmbHint.svg && rmbHint.width >= 24 && rmbHint.height >= 24 && rmbHint.glyphWidth >= 12 && rmbHint.glyphHeight >= 14,
      "right-click hint renders a visible mouse glyph inside the badge"
    );
    assert.ok(
      Math.abs(rmbHint.insetRight - 12) < 1.5 && Math.abs(rmbHint.insetTop - 12) < 1.5,
      "right-click hint sits in the card's top-right corner"
    );

    // viewing a collection inline (LMB) clears its "N new" badge just like opening it (RMB)
    await page.evaluate(
      ({ key, eventName, ids }) => {
        const games = {};
        for (const id of ids) games[id] = Date.now();
        localStorage.setItem(key, JSON.stringify({ games, seen: {} }));
        window.dispatchEvent(new Event(eventName));
      },
      { key: NEW_MARKS_KEY, eventName: NEW_MARKS_EVENT, ids: [installedId, ownedId] }
    );
    await page.waitForSelector('[data-testid="hub-col-store:Steam-new"]', { timeout: 5000 });
    assert.equal((await page.textContent('[data-testid="hub-col-store:Steam-new"]')).trim(), "2 new");

    // LMB expands the collection's game tiles inline under the store row, without navigating.
    await storeCard.click();
    await page.waitForSelector('[data-testid="hub-inline-view"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="hub-col-store:Steam-new"]', { state: "detached", timeout: 3000 });
    assert.equal(
      await storeCard.evaluate(el => getComputedStyle(el.querySelector(".card-rmb")).display),
      "none",
      "right-click hint hides while the card is expanded"
    );
    assert.equal(await page.locator('[data-testid="hub-hero"]').count(), 1, "hub stays mounted behind the inline view");
    const inline = page.locator('[data-testid="hub-inline-view"]');
    assert.equal(await inline.locator('[data-testid="hub-chips"]').count(), 0, "inline view has no chips row");
    assert.equal(await inline.locator('[data-testid="hub-store-tools"]').count(), 0, "inline view has no tools row");
    assert.equal(await inline.locator('[data-testid="hub-view-title"], [data-testid="hub-inline-close"]').count(), 0, "inline view has no header or close bar");
    assert.equal(await inline.locator(".hub-tiles").count(), 1, "inline view is just the game tiles grid");
    await page.waitForSelector(`[data-testid="hub-inline-view"] [data-testid="pnl-tile-${installedId}"]`, { timeout: 5000 });
    await page.waitForSelector(`[data-testid="hub-inline-view"] [data-testid="pnl-tile-${ownedId}"]`, { timeout: 5000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="hub-inline-view"]');
        return el && el.getAnimations().every(animation => animation.playState === "finished");
      },
      null,
      { timeout: 3000 }
    );
    const inlineFit = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="hub-inline-view"]');
      const grid = panel && panel.closest(".hub-grid");
      const card = document.querySelector('[data-testid="hub-col-store:Steam"]');
      if (!panel || !grid || !card) return null;
      const p = panel.getBoundingClientRect();
      const g = grid.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length;
      const tiles = [...panel.querySelectorAll(".pnl-tile")].map(tile => tile.getBoundingClientRect());
      const caretLeft = parseFloat(getComputedStyle(panel, "::after").left);
      const cardCenter = c.left - p.left + c.width / 2;
      return {
        caretAligned: Math.abs(caretLeft - cardCenter) < 3,
        aligned: (Math.abs(p.left - c.left) < 2 || Math.abs(p.right - g.right) < 2) && p.left >= g.left - 1 && p.right <= g.right + 1,
        fitsGrid: p.right <= g.right + 1,
        shrinks: p.width < g.width - 40,
        below: p.top >= c.bottom,
        cols,
        sameRow: tiles.length < 2 || Math.abs(tiles[0].top - tiles[1].top) < 2,
      };
    });
    assert.ok(inlineFit, "inline view sits in the card grid");
    assert.ok(inlineFit.aligned && inlineFit.fitsGrid, "inline view stays aligned under its card and inside the grid");
    assert.ok(inlineFit.caretAligned, "inline arrow points at its collection card");
    assert.ok(inlineFit.shrinks, "inline box is dynamically sized to its tiles");
    assert.ok(inlineFit.sameRow, "inline box fits its game tiles on one row");
    assert.ok(inlineFit.below, "inline view appears below the collection card row");
    assert.ok(inlineFit.cols > 1, "store grid is multi-column (guard for the dynamic-width assertion)");
    await page.waitForFunction(() => {
      const hero = document.querySelector(".hub-hero-wrap");
      const panel = document.querySelector('[data-testid="hub-inline-view"]');
      if (!hero || !panel) return false;
      const opacity = parseFloat(getComputedStyle(hero).opacity);
      return opacity < 0.999 && hero.getAnimations().every(animation => animation.playState !== "running");
    }, null, { timeout: 3000 });
    const spotlight = await page.evaluate(() => {
      const hub = document.querySelector(".hub.has-inline");
      const panel = document.querySelector('[data-testid="hub-inline-view"]');
      const hero = document.querySelector(".hub-hero-wrap");
      const card = document.querySelector('[data-testid="hub-col-store:Steam"]');
      const tile = panel && panel.querySelector(".pnl-tile");
      const sub = tile && tile.querySelector(".hub-tile-sub");
      const beam = panel && panel.querySelector(".hub-inline-beam");
      const b = beam ? beam.getBoundingClientRect() : null;
      const c = card ? card.getBoundingClientRect() : null;
      return {
        hub: !!hub,
        body: document.body.classList.contains("has-inline-view"),
        heroOpacity: hero ? parseFloat(getComputedStyle(hero).opacity) : NaN,
        heroFilter: hero ? getComputedStyle(hero).filter : "",
        subDisplay: sub ? getComputedStyle(sub).display : "missing",
        beamAligned: Boolean(b && c && Math.abs((b.left + b.width / 2) - (c.left + c.width / 2)) < 3),
      };
    });
    assert.ok(spotlight.hub, "inline open adds the has-inline class to the hub");
    assert.ok(spotlight.body, "inline open adds the body spotlight class");
    assert.ok(Math.abs(spotlight.heroOpacity - 0.4) < 0.02, "the hub hero recedes while a collection is expanded inline");
    assert.match(spotlight.heroFilter, /saturate\(\s*0?\.\d+\s*\)/, "dimmed hub content is desaturated too");
    assert.equal(spotlight.subDisplay, "none", "inline tiles drop the genre subline for a cleaner caption");
    assert.ok(spotlight.beamAligned, "the connector beam aligns with the expanded collection card");
    const afterPaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.keyboard.press("Escape");
    await afterPaint();
    assert.equal(await page.locator('[data-testid="hub-inline-view"]').count(), 1, "Escape does not close the inline view");
    await page.locator(".hub-scroll .hub-footnote").click();
    await afterPaint();
    assert.equal(await page.locator('[data-testid="hub-inline-view"]').count(), 1, "blank click does not close the inline view");
    await storeCard.click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="hub-inline-view"]'), null, { timeout: 5000 });
    await page.waitForFunction(() => !document.body.classList.contains("has-inline-view"), null, { timeout: 3000 });
    assert.equal(await page.locator(".hub.has-inline").count(), 0, "closing the inline view removes the hub spotlight class");

    // RMB opens the collection page.
    await storeCard.click({ button: "right" });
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

    // Back-to-top: hidden at the top, appears once scrolled, scrolls the view back to the top.
    assert.equal(await page.locator('[data-testid="hub-back-to-top"]').count(), 0, "back-to-top button is hidden at the top of the store view");
    const storeScrollTop = await scrollHubToBottom(page, ".hub-view", "e2e-scroll-spacer");
    assert.ok(storeScrollTop > 1000, "store view scrolled far down for the back-to-top check");
    await page.waitForSelector('[data-testid="hub-back-to-top"]', { timeout: 2500 });
    await page.locator('[data-testid="hub-back-to-top"]').click();
    await page.waitForFunction(() => document.querySelector(".hub-scroll").scrollTop < 5, null, { timeout: 4000 });
    assert.equal(
      await page.evaluate(() => Boolean(document.activeElement && document.activeElement.classList.contains("hub-scroll"))),
      true,
      "back-to-top moves keyboard focus to the scroller"
    );
    await page.waitForFunction(() => !document.querySelector('[data-testid="hub-back-to-top"]'), null, { timeout: 2500 });
    await cleanupHubSpacer(page, "e2e-scroll-spacer");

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

    // ArtCross on a failed swap keeps the last good art-prev on screen (never art-cur's broken icon),
    // and a failed art-prev is also removed. Seed two installed backgrounds in isolation at the end
    // (so store counts above stay untouched), reload to hub home, and exercise a real hero crossfade.
    const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await page.evaluate(async ({ alphaId, png }) => {
      const gamma = await window.electron.msp.library.create({ name: "Gamma", platform: "PC" });
      await window.electron.msp.library.artworkFromUrl(alphaId, "background", png);
      await window.electron.msp.library.artworkFromUrl(gamma.id, "background", png);
    }, { alphaId: installedId, png: dataUrl });
    await page.reload();
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 30000 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // CI runners under Xvfb report visibilityState "hidden" on unfocused windows (which pauses useArtCycle).
    // This block exercises ArtCross's error recovery during a crossfade, so force visible/unheld state.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      delete document.documentElement.dataset.reduceMotion;
      document.activeElement?.blur();
    });
    await page.mouse.move(0, 0);
    await page.waitForSelector(".hub-hero-art img.art-prev", { timeout: 20000 });
    const crossResult = await page.evaluate(async () => {
      const layer = document.querySelector(".hub-hero-art");
      const cur = layer && layer.querySelector("img.art-cur");
      if (!cur) return { hadPrev: false };
      cur.dispatchEvent(new Event("error"));
      await new Promise(r => setTimeout(r, 150));
      const prevKept = layer.querySelectorAll("img.art-prev").length;
      const curAfter = layer.querySelectorAll("img.art-cur").length;
      for (const prev of [...layer.querySelectorAll("img.art-prev")]) prev.dispatchEvent(new Event("error"));
      await new Promise(r => setTimeout(r, 150));
      return { hadPrev: true, prevKept, curAfter, imgsLeft: layer.querySelectorAll("img").length };
    });
    assert.equal(crossResult.hadPrev, true, "hero crossfade produced an outgoing art-prev image");
    assert.equal(crossResult.curAfter, 0, "failed ArtCross art-cur unmounts instead of rendering a broken icon");
    assert.equal(crossResult.prevKept, 1, "previous good picture stays on screen when the incoming picture fails");
    assert.equal(crossResult.imgsLeft, 0, "failed art-prev is removed by its own onError handler");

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
