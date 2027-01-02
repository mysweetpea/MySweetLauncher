/**
 * Library scroll-return smoke: scrolling the hub, opening a game's detail and pressing Back
 * lands on the same scroll offset instead of the top of the library (hub + classic grid).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-scroll-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-scroll-data-"));
process.on("exit", () => {
  rmSync(configDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});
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
let launchCount = 0;

async function launch() {
  launchCount += 1;
  const app = await electron.launch({
    args: [path.join(root, "electron/app.js"), "--no-sandbox"],
    cwd: root,
    env,
    timeout: 90000,
  });
  try {
    const page = await app.firstWindow({ timeout: 90000 });
    page.on("pageerror", error => {
      pageErrors.push(`launch ${launchCount} pageerror: ${error.message}`);
      console.log(`PAGEERROR: ${error.message}`);
    });
    page.on("console", message => {
      if (message.type() === "error") pageErrors.push(`launch ${launchCount} console.error: ${message.text()}`);
    });
    return { app, page };
  } catch (error) {
    await app.close().catch(() => {});
    throw error;
  }
}

/** Click an item that is fully visible inside a scroller, so the browser doesn't scroll it into view. */
async function clickVisible(page, scrollerSelector, itemSelector) {
  return page.evaluate(
    ({ scrollerSelector, itemSelector }) => {
      const scroller = document.querySelector(scrollerSelector);
      if (!scroller) return null;
      const box = scroller.getBoundingClientRect();
      const item = [...document.querySelectorAll(itemSelector)].find(el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= box.top + 10 && rect.bottom <= box.bottom - 10;
      });
      if (!item) return null;
      const name = item.querySelector(".hub-tile-name")?.textContent || item.textContent.trim().slice(0, 40);
      const top = scroller.scrollTop;
      item.click();
      return { name, top };
    },
    { scrollerSelector, itemSelector }
  );
}

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Wait until a scroller's offset is back within a small tolerance of the expected value. */
function waitForTop(page, scrollerSelector, expected) {
  return page.waitForFunction(
    ({ scrollerSelector, expected }) =>
      Math.abs((document.querySelector(scrollerSelector)?.scrollTop || 0) - expected) <= 8,
    { scrollerSelector, expected },
    // interval polling instead of default rAF: on a real X display an occluded window pauses rAF
    { timeout: 5000, polling: 50 }
  );
}

async function main() {
  let app = null;
  let page = null;
  try {
    ({ app, page } = await launch());
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
    await page.evaluate(async () => {
      await Promise.all(
        Array.from({ length: 96 }, (_, index) =>
          window.electron.msp.library.create({ name: `Scroll Game ${String(index + 1).padStart(2, "0")}`, platform: "PC" })
        )
      );
    });
    await app.close();
    app = null;

    ({ app, page } = await launch());
    // a normal laptop-sized window so the grid is taller than the viewport
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.mspMainWindow) || BrowserWindow.getAllWindows()[0];
      if (win) win.setSize(1400, 860);
    });
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
    // search gives a tile grid inside the same .hub-scroll scroller
    await page.fill('[data-testid="pnl-search"]', "Scroll Game");
    await page.waitForFunction(() => document.querySelectorAll(".hub-tile").length > 6, null, { timeout: 30000 });
    // the windowed grid grows its scroll height over a couple of frames — keep nudging until it sticks
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const top = await page.evaluate(() => {
        const scroller = document.querySelector(".hub-scroll");
        if (!scroller) return 0;
        if (scroller.scrollTop < 400) scroller.scrollTop = 900;
        return scroller.scrollTop;
      });
      if (top > 400) break;
      await page.waitForTimeout(100);
    }
    const scrolled = await page.evaluate(() => document.querySelector(".hub-scroll").scrollTop);
    assert.ok(scrolled > 400, `hub is scrollable enough to test (scrolled=${scrolled})`);
    await settle(page);

    const clicked = await clickVisible(page, ".hub-scroll", ".hub-tile");
    assert.ok(clicked && clicked.name, "a hub tile was visible to click");
    assert.ok(clicked.top > 400, `the hub was still scrolled down when the tile was clicked (top=${clicked.top})`);

    await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 10000 });
    const hubStillMounted = await page.evaluate(() => {
      const hub = document.querySelector(".hub-scroll");
      if (!hub) return false;
      hub.dataset.hubKept = "1";
      return true;
    });
    assert.equal(hubStillMounted, true, "LibraryHub stays mounted while a game detail is open (no hub remount on Back)");
    await page.locator('[data-testid="pnd-back"]').click();
    await page.waitForSelector(".hub-scroll .hub-tile", { timeout: 10000 });
    // the windowed grid's height estimate can settle a few px after the remount, so allow a small delta
    await waitForTop(page, ".hub-scroll", clicked.top);
    const restored = await page.evaluate(() => document.querySelector(".hub-scroll").scrollTop);
    assert.ok(restored > 400, `back landed scrolled down (restored=${restored})`);
    assert.equal(
      await page.evaluate(() => document.querySelector(".hub-scroll")?.dataset.hubKept || ""),
      "1",
      "Back restored onto the exact same mounted hub DOM node (not a fresh rebuild)"
    );

    // Hub home → Store full view (RMB) → Back to Library restores the hub position; fresh Store opens at top.
    await page.setViewportSize({ width: 1097, height: 860 });
    await page.fill('[data-testid="pnl-search"]', "");
    await page.waitForSelector('[data-testid="hub"]', { timeout: 10000 });
    await page.evaluate(async () => {
      const list = await window.electron.msp.library.list({});
      const ids = list.map(g => g.id);
      await window.electron.msp.library.bulkUpdate(ids, { store: "Store: 🔵Steam🔵" });
      await window.electron.msp.library.bulkUpdate(ids.slice(0, 24), { category: "Playable: 👥Multiplayer 🐉Casual" });
      await window.electron.msp.library.bulkUpdate(ids.slice(24, 48), { category: "Playable: 👤Singleplayer 🥊Fighting" });
      await window.electron.msp.library.bulkUpdate(ids.slice(48, 72), { category: "Playable: 🏠Local Co-op" });
      await window.electron.msp.library.bulkUpdate(ids.slice(72, 84), { status: "Completed" });
      await window.electron.msp.library.bulkUpdate(ids.slice(84), { status: "Abandoned" });
      window.dispatchEvent(new Event("msp:library-changed"));
    });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-sec="store"] .bstb').length >= 1 && document.querySelectorAll('.bstk[data-testid^="hub-col-"]').length >= 1,
      null,
      { timeout: 15000 }
    );
    await settle(page);
    await page.waitForTimeout(250);
    const homeBeforeStore = await page.evaluate(() => {
      const scroller = document.querySelector(".hub-scroll");
      scroller.scrollTop = 420;
      return scroller.scrollTop;
    });
    assert.ok(homeBeforeStore > 250, `hub home scrolled down (homeBeforeStore=${homeBeforeStore}, sh=${await page.evaluate(() => { const s = document.querySelector(".hub-scroll"); return s.scrollHeight + "/" + s.clientHeight; })})`);
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      document.querySelector('[data-sec="store"] .bstb').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await page.waitForSelector('[data-testid="hub-collection"]', { timeout: 8000 });
    await page.waitForTimeout(250);
    assert.ok(
      (await page.evaluate(() => document.querySelector(".hub-scroll").scrollTop)) < 5,
      "fresh Store open still starts at the top of the Store"
    );

    // Inside Store: scroll down, open a game detail, Back → Store view's own offset comes back
    const storeScrolled = await page.evaluate(() => {
      const scroller = document.querySelector(".hub-scroll");
      scroller.scrollTop = 420;
      return scroller.scrollTop;
    });
    assert.ok(storeScrolled > 200, `store view itself is scrollable (storeScrolled=${storeScrolled})`);
    await page.waitForTimeout(200);
    assert.ok(await clickVisible(page, ".hub-scroll", ".pnl-tile[data-game-id]"), "clicked a visible tile inside the Store view");
    await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 10000 });
    await page.locator('[data-testid="pnd-back"]').click();
    await page.waitForSelector('[data-testid="hub-collection"]', { timeout: 8000 });
    await waitForTop(page, ".hub-scroll", storeScrolled);

    // Back ("Collections" pill) from Store → original hub home position
    await page.locator('[data-testid="hub-back"]').click();
    await page.waitForSelector('[data-testid="hub"]', { timeout: 8000 });
    await waitForTop(page, ".hub-scroll", homeBeforeStore);
    await page.waitForSelector('[data-testid="pnl-search"]', { state: "visible", timeout: 5000 });

    // Hub home → genre Collection full view → Back to Library also restores where home was
    await page.evaluate(prevTop => {
      const scroller = document.querySelector(".hub-scroll");
      scroller.scrollTop = Math.max(40, prevTop - 140);
    }, homeBeforeStore);
    await page.waitForTimeout(200);
    const homeBeforeGenre = await page.evaluate(() => document.querySelector(".hub-scroll").scrollTop);
    await page.evaluate(() => {
      document.querySelector('.bstk[data-testid^="hub-col-"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await page.waitForSelector('[data-testid="hub-collection"]', { timeout: 8000 });
    await page.waitForTimeout(250);
    assert.ok(
      (await page.evaluate(() => document.querySelector(".hub-scroll").scrollTop)) < 5,
      "fresh collection open starts at the top"
    );
    await page.locator('[data-testid="hub-back"]').click();
    await page.waitForSelector('[data-testid="hub"]', { timeout: 8000 });
    await waitForTop(page, ".hub-scroll", homeBeforeGenre);

    // classic grid (/library/classic) → detail route → Back returns to the same offset too
    await page.evaluate(() => {
      window.location.hash = "#/library/classic";
    });
    await page.waitForSelector('[data-testid="library-page"] [data-testid="game-card"]', { timeout: 15000 });
    const classic = await page.evaluate(() => {
      const content = document.querySelector(".content");
      if (!content) return 0;
      content.scrollTop = 600;
      return content.scrollTop;
    });
    assert.ok(classic > 300, `classic grid is scrollable (scrolled=${classic})`);
    await settle(page);
    const clickedCard = await clickVisible(page, ".content", '[data-testid="game-card"]');
    assert.ok(clickedCard, "a classic grid card was visible to click");
    assert.ok(clickedCard.top > 300, "the classic grid stayed scrolled when clicked");
    await page.waitForSelector('[data-testid="game-detail"]', { timeout: 10000 });
    await page.locator('[data-testid="detail-back"]').click();
    await page.waitForSelector('[data-testid="library-page"] [data-testid="game-card"]', { timeout: 10000 });
    await waitForTop(page, ".content", clickedCard.top);

    // a fresh visit to the classic grid (new history entry) starts at the top again
    await page.evaluate(() => {
      window.location.hash = "#/library";
    });
    await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 10000 });
    await page.evaluate(() => {
      window.location.hash = "#/library/classic";
    });
    await page.waitForSelector('[data-testid="library-page"] [data-testid="game-card"]', { timeout: 15000 });
    // the restore effect waits on loaded + presets + settings, so give it a beat to (not) fire
    await settle(page);
    await page.waitForTimeout(300);
    const freshTop = await page.evaluate(() => document.querySelector(".content")?.scrollTop || 0);
    assert.ok(freshTop < 5, `a fresh visit to the classic grid starts at the top (got ${freshTop})`);

    assert.deepEqual(pageErrors, [], "no renderer errors");
    console.log(`library scroll return smoke: PASS — back from ${clicked.name} scrollTop ${restored} (was ${clicked.top})`);
  } finally {
    if (app) await app.close().catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
