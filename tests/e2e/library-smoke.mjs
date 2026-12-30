/**
 * MySweetLauncher library smoke test (Phase 2 exit evidence).
 *
 * Launches the Electron app with isolated XDG dirs and walks the library UI:
 * add two games, filter, search, sort, list view, detail fields, edit,
 * restart persistence, delete with confirm, restart again. Fails on any
 * console error / page error.
 *
 * Run: yarn test:e2e   (needs a display; on CI wrap with xvfb-run)
 */
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickSelect } from "./select.mjs";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-lib-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-lib-data-"));
const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", MSP_DISABLE_ENRICH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

const errors = [];

// 1x1 PNG served locally so the "Use URL" artwork flow can be exercised offline
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const imageServer = http.createServer((request, response) => {
  if (String(request.url || "").startsWith("/referer.png")) {
    const expected = `http://${request.headers.host}/source`;
    if (request.headers.referer !== expected) {
      response.writeHead(403, { "content-type": "text/plain" });
      response.end("hotlink blocked");
      return;
    }
  }
  if (String(request.url || "").startsWith("/declared-jpeg.png")) {
    // PNG bytes with a lying Content-Type: the saver must trust the magic bytes
    response.writeHead(200, { "content-type": "image/jpeg" });
    response.end(TINY_PNG);
    return;
  }
  response.writeHead(200, { "content-type": "image/png" });
  response.end(TINY_PNG);
});
let imageUrl = "";
let refererImageUrl = "";
let refererPageUrl = "";

async function launch() {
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
  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  // the classic grid/list library (import tools, filters, cards) lives at /library/classic
  await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 60000 });
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.locator("h1", { hasText: "Library" }).first().waitFor({ timeout: 30000 });
  await page.waitForSelector('[data-testid="lib-filter-status"]', { timeout: 30000 });
  await page.waitForSelector('[data-testid="lib-sort"]', { timeout: 30000 });
  // the filter triggers render before lookups arrive; open one and wait for its options
  await page.click('[data-testid="lib-filter-status"]');
  await page.waitForFunction(
    () => document.querySelectorAll(".msp-select-menu .msp-select-opt").length > 1,
    null,
    { timeout: 30000 }
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".msp-select-menu"), null, { timeout: 3000 });
  return { app, page };
}

const waitCards = (page, count) =>
  page.waitForFunction(
    expected => document.querySelectorAll('[data-testid="game-card"]').length === expected,
    count,
    { timeout: 8000 }
  );

const cardNames = page =>
  page.$$eval('[data-testid="game-card"] .lib-card-name', els =>
    els.map(el => el.textContent.trim())
  );

const pick = pickSelect;

async function addChip(page, kind, value) {
  // the dashed "Add your own" chip opens the inline editor (shared with the Add game wizard)
  if (await page.locator(`[data-testid="gf-${kind}-own"]`).count()) await page.click(`[data-testid="gf-${kind}-own"]`);
  await page.fill(`[data-testid="gf-${kind}-input"]`, value);
  await page.click(`[data-testid="gf-${kind}-add"]`);
}

async function addGame(page, fields) {
  await page.click('[data-testid="lib-add"]');
  await page.locator('[data-testid="game-form"]').waitFor({ timeout: 5000 });
  assert.equal(await page.locator('[data-testid^="gf-tab-"]').count(), 2, "add mode: basics + details tabs");
  await page.fill('[data-testid="gf-name"]', fields.name);
  if (fields.status) await pick(page, "gf-status", fields.status);
  if (fields.date) await page.fill('[data-testid="gf-release"]', fields.date);
  if (fields.developer) await page.fill('[data-testid="gf-developer"]', fields.developer);
  if ((fields.genres || []).length || (fields.tags || []).length) await page.click('[data-testid="gf-tab-details"]');
  for (const genre of fields.genres || []) await addChip(page, "genre", genre);
  for (const tag of fields.tags || []) await addChip(page, "tag", tag);
  await page.click('[data-testid="gf-save"]');
  await page.locator('[data-testid="game-form"]').waitFor({ state: "detached", timeout: 8000 });
  await page.waitForFunction(
    name =>
      [...document.querySelectorAll('[data-testid="game-card"] .lib-card-name')].some(
        el => el.textContent.trim() === name
      ),
    fields.name,
    { timeout: 8000 }
  );
}

async function main() {
  // ---- first launch: add, filter, search, sort, views, detail, edit
  let { app, page } = await launch();
  await page.waitForSelector('[data-testid="library-empty"]', { timeout: 10000 });
  assert.match(await page.textContent('[data-testid="library-empty"]'), /No games yet/);

  await addGame(page, {
    name: "Hollow Knight",
    status: "On Hold",
    date: "2017-02-24",
    developer: "Team Cherry",
    genres: ["Metroidvania", "Action"],
    tags: ["favorite"],
  });
  await addGame(page, {
    name: "Celeste",
    status: "Completed",
    date: "2018-01-25",
    genres: ["Platformer"],
    tags: ["favorite"],
  });
  await waitCards(page, 2);

  // filter by status
  await pick(page, "lib-filter-status", "On Hold");
  await waitCards(page, 1);
  assert.deepEqual(await cardNames(page), ["Hollow Knight"]);
  await pick(page, "lib-filter-status", "Status: all");
  await waitCards(page, 2);

  // search
  await page.fill('[data-testid="lib-search"]', "cele");
  await waitCards(page, 1);
  assert.deepEqual(await cardNames(page), ["Celeste"]);
  await page.fill('[data-testid="lib-search"]', "");
  await waitCards(page, 2);

  // sort by name asc / desc
  await pick(page, "lib-sort", "Sort: Name");
  await waitCards(page, 2);
  assert.strictEqual(await page.getAttribute('[data-testid="lib-dir"]', "aria-label"), "Sort ascending, click to sort descending", "ascending sort button should expose current state and action");
  assert.deepEqual(await cardNames(page), ["Celeste", "Hollow Knight"]);
  await page.click('[data-testid="lib-dir"]');
  await page.waitForFunction(
    () => {
      const first = document.querySelector('[data-testid="game-card"] .lib-card-name');
      return first && first.textContent.trim() === "Hollow Knight";
    },
    null,
    { timeout: 8000 }
  );
  assert.deepEqual(await cardNames(page), ["Hollow Knight", "Celeste"]);
  await page.click('[data-testid="lib-dir"]');
  await waitCards(page, 2);

  // list view toggle
  await page.click('[data-testid="lib-view-list"]');
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="game-row"]').length === 2,
    null,
    { timeout: 8000 }
  );
  await page.click('[data-testid="lib-view-grid"]');
  await waitCards(page, 2);

  // Filters + Layout popovers: open, toggle, close on outside click / Escape
  await page.click('[data-testid="lib-filters"]');
  await page.waitForSelector(".lib-filters-pop", { timeout: 3000 });
  await page.click('[data-testid="lib-show-hidden"]');
  await page.waitForSelector('[data-testid="lib-clear-active"]', { timeout: 3000 });
  await page.mouse.click(8, 8);
  await page.waitForSelector(".lib-filters-pop", { state: "detached", timeout: 3000 });
  await page.click('[data-testid="lib-clear-active"]');
  await page.waitForSelector('[data-testid="lib-clear-active"]', { state: "detached", timeout: 3000 });
  await page.click('[data-testid="lib-display"]');
  await page.waitForSelector(".lib-display-pop", { timeout: 3000 });
  await page.click('[data-testid="lib-hide-names"]');
  await page.waitForFunction(() => document.querySelector(".lib-grid")?.classList.contains("hide-names"), null, { timeout: 3000 });
  await page.click('[data-testid="lib-hide-names"]');
  await page.keyboard.press("Escape");
  await page.waitForSelector(".lib-display-pop", { state: "detached", timeout: 3000 });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")), "lib-display");

  // detail page renders fields + honest placeholder
  await page.locator('[data-testid="game-card"]', { hasText: "Hollow Knight" }).click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.equal((await page.textContent("h1")).trim(), "Hollow Knight");
  assert.equal((await page.textContent('[data-testid="detail-platform"]')).trim(), "—");
  assert.equal((await page.textContent('[data-testid="detail-status"]')).trim(), "On Hold");
  assert.equal((await page.textContent('[data-testid="detail-rating"]')).trim(), "Unrated");
  assert.equal((await page.textContent('[data-testid="detail-developer"]')).trim(), "Team Cherry");
  assert.equal((await page.textContent('[data-testid="detail-release"]')).trim(), "2017-02-24");
  assert.match(await page.textContent('[data-testid="detail-genres"]'), /Metroidvania/);
  assert.match(await page.textContent('[data-testid="detail-genres"]'), /Action/);
  assert.match(await page.textContent('[data-testid="detail-tags"]'), /favorite/);
  // the detail's own placeholder — the hidden grid behind keeps its own placeholders in the DOM
  await page.waitForSelector('[data-testid="game-detail"] [data-testid="cover-placeholder"]', { state: "visible", timeout: 8000 });
  assert.match(
    await page.textContent('[data-testid="detail-no-launch-config"]'),
    /No launch configuration/
  );

  // main-process image probe honors the source-page referer (a bare <img> probe gets 403 here)
  const probeResult = await page.evaluate(
    async ({ url, referer }) => {
      try {
        const result = await window.electron.msp.artwork.probeImage(url, { referer, includeData: true });
        return { ok: result.ok, width: result.width, dataUrl: result.dataUrl || "" };
      } catch (error) {
        return { error: error.message };
      }
    },
    { url: refererImageUrl, referer: refererPageUrl }
  );
  assert.equal(probeResult.ok, true, `referer probe failed: ${probeResult.error || ""}`);
  assert.equal(probeResult.width, 1);
  assert.match(probeResult.dataUrl, /^data:image\/png;base64,/);
  const savedFromData = await page.evaluate(
    async ({ name, dataUrl }) => {
      const games = await window.electron.msp.library.list({ q: name });
      const game = games.find(entry => entry.name === name);
      if (!game) return { error: "game missing" };
      try {
        return await window.electron.msp.library.artworkFromUrl(game.id, "icon", dataUrl);
      } catch (error) {
        return { error: error.message };
      }
    },
    { name: "Hollow Knight", dataUrl: probeResult.dataUrl }
  );
  assert.ok(savedFromData && savedFromData.file, `data URL artwork save failed: ${savedFromData?.error || ""}`);
  // Saved artwork larger than the stored bounds is downscaled once to the kind's cap (cover
  // 1200×1800): the taller-than-2:3 image proves the height bound alongside the width bound.
  // (The wizard's materialized pick is a data URL, so this covers the artworkFromUrl save path.)
  const bigCover = await page.evaluate(async name => {
    const games = await window.electron.msp.library.list({ q: name });
    const game = games.find(entry => entry.name === name);
    if (!game) return { error: "game missing" };
    const canvas = document.createElement("canvas");
    canvas.width = 1800;
    canvas.height = 3600;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffb35c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    try {
      await window.electron.msp.library.artworkFromUrl(game.id, "cover", canvas.toDataURL("image/png"));
      return await window.electron.msp.library.artworkInfo(game.id, "cover");
    } catch (error) {
      return { error: error.message };
    }
  }, "Celeste");
  assert.ok(bigCover && bigCover.file, `oversized picked cover was not saved: ${JSON.stringify(bigCover)}`);
  assert.deepEqual(
    { width: bigCover.width, height: bigCover.height },
    { width: 900, height: 1800 },
    "oversized picked cover is downscaled to the stored bounds"
  );
  assert.equal(bigCover.file, "cover.png", "a PNG cover stays PNG after the downscale");
  // PNG bytes served with a lying image/jpeg Content-Type save as .png (magic bytes beat the header)
  const sniffedIcon = await page.evaluate(async url => {
    const games = await window.electron.msp.library.list({ q: "Celeste" });
    const game = games.find(entry => entry.name === "Celeste");
    try {
      await window.electron.msp.library.artworkFromUrl(game.id, "icon", url);
      return await window.electron.msp.library.artworkInfo(game.id, "icon");
    } catch (error) {
      return { error: error.message };
    }
  }, `http://127.0.0.1:${imagePort}/declared-jpeg.png`);
  assert.equal(
    sniffedIcon && sniffedIcon.file,
    "icon.png",
    `PNG bytes served as JPEG save as .png: ${JSON.stringify(sniffedIcon)}`
  );
  const blockedProbe = await page.evaluate(async url => {
    try {
      await window.electron.msp.artwork.probeImage(url);
      return "ok";
    } catch (error) {
      return error.message;
    }
  }, refererImageUrl);
  assert.match(blockedProbe, /HTTP 403|download/i, "without the page referer the hotlink host refuses");

  // edit: tag chip + cover from URL (tabbed modal)
  await page.click('[data-testid="detail-edit"]');
  await page.locator('[data-testid="game-form"]').waitFor({ timeout: 5000 });
  assert.equal(await page.locator('[data-testid^="gf-tab-"]').count(), 4, "edit mode: four tabs");
  assert.equal(await page.inputValue('[data-testid="gf-name"]'), "Hollow Knight");
  await page.click('[data-testid="gf-tab-details"]');
  await addChip(page, "tag", "indie");
  await page.click('[data-testid="gf-tab-artwork"]');
  await page.click('[data-testid="gf-cover-search"]');
  await page.fill('[data-testid="gf-cover-url"]', imageUrl);
  await page.click('[data-testid="gf-cover-use-url"]');
  await page.waitForSelector('[data-testid="gf-art-cover"] img', { timeout: 10000 });
  assert.equal(
    await page.locator('[data-testid="gf-tag-indie"]').getAttribute("aria-pressed"),
    "true",
    "artwork reload must not wipe unsaved edits"
  );
  await page.click('[data-testid="gf-save"]');
  await page.locator('[data-testid="game-form"]').waitFor({ state: "detached", timeout: 8000 });
  await page.waitForFunction(
    () => /indie/.test(document.querySelector('[data-testid="detail-tags"]')?.textContent || ""),
    null,
    { timeout: 8000 }
  );
  assert.match(await page.textContent('[data-testid="detail-tags"]'), /indie/);
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".detail-cover img");
      return img && img.complete && img.naturalWidth > 0;
    },
    null,
    { timeout: 8000 }
  );
  assert.equal(
    await page.locator('[data-testid="game-detail"] [data-testid="cover-placeholder"]').count(),
    0,
    "cover replaces the placeholder"
  );

  await page.click('[data-testid="detail-back"]');
  await waitCards(page, 2);
  await app.close();

  // ---- relaunch: everything survived the restart
  ({ app, page } = await launch());
  await waitCards(page, 2);
  assert.deepEqual((await cardNames(page)).sort(), ["Celeste", "Hollow Knight"]);

  await page.locator('[data-testid="game-card"]', { hasText: "Celeste" }).click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.equal((await page.textContent("h1")).trim(), "Celeste");
  assert.match(await page.textContent('[data-testid="detail-genres"]'), /Platformer/);

  // delete with inline confirm
  await page.click('[data-testid="detail-delete"]');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="detail-delete"]').textContent.includes("Confirm"),
    null,
    { timeout: 5000 }
  );
  await page.click('[data-testid="detail-delete"]');
  await page.locator("h1", { hasText: "Library" }).first().waitFor({ timeout: 8000 });
  await waitCards(page, 1);
  assert.deepEqual(await cardNames(page), ["Hollow Knight"]);
  await app.close();

  // ---- third launch: delete persisted
  ({ app, page } = await launch());
  await waitCards(page, 1);
  assert.deepEqual(await cardNames(page), ["Hollow Knight"]);
  await app.close();

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "library smoke: PASS — add, filter, search, sort, views, detail, edit, restart persistence, delete"
  );
}

await new Promise(resolve => imageServer.listen(0, "127.0.0.1", resolve));
const imagePort = imageServer.address().port;
imageUrl = `http://127.0.0.1:${imagePort}/cover.png`;
refererImageUrl = `http://127.0.0.1:${imagePort}/referer.png`;
refererPageUrl = `http://127.0.0.1:${imagePort}/source`;

main()
  .catch(error => {
    console.error("library smoke: FAIL");
    console.error(error);
    process.exit(1); // live Electron child would otherwise keep node alive
  })
  .finally(() => {
    imageServer.close();
    rmSync(configDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });
