/**
 * Folder-scan "Game data detected" notice e2e probe (isolated HOME).
 * Checks: scan a game folder with an Ascendara compatdata prefix → clicking Add games
 * first shows the data notice → choosing Start fresh imports the entry.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-foldernotice-"));
const home = path.join(workDir, "home");
fs.mkdirSync(home, { recursive: true });
const gamesRoot = path.join(home, "Games");
const gameDir = path.join(gamesRoot, "Test Saga");
fs.mkdirSync(gameDir, { recursive: true });
fs.writeFileSync(path.join(gameDir, "TestSaga.exe"), "MZ test executable");
const dataDir = path.join(home, ".ascendara", "compatdata", "Test_Saga", "pfx", "drive_c", "users", "steamuser", "Saved Games");
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, "save.dat"), Buffer.alloc(128 * 1024, 7));
// a second folder whose game is already in the library (from somewhere else) → greyed-out row
const knownDir = path.join(gamesRoot, "Known Game");
fs.mkdirSync(knownDir, { recursive: true });
fs.writeFileSync(path.join(knownDir, "KnownGame.exe"), "MZ test executable");

const errors = [];
let appRef = null;

async function main() {
  const server = http.createServer((req, res) => {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ detail: "not found" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  const env = {
    ...process.env,
    MSP_DISABLE_ONBOARDING: "1",
    MSP_DISABLE_AUTO_ACH: "1",
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"], cwd: appRoot, env, timeout: 90000 });
  appRef = app;
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error" && !/Failed to load resource|net::ERR/.test(message.text())) errors.push(`console.error: ${message.text()}`);
  });
  await page.waitForFunction(() => Boolean(window.electron?.msp?.library?.create), null, { timeout: 20000 });
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  await page.evaluate(url => localStorage.setItem("msp:servicesUrl", url), `http://127.0.0.1:${port}`);
  await page.evaluate(({ root }) => localStorage.setItem("msp:scanFolders:v1", JSON.stringify([root])), { root: gamesRoot });
  await page.evaluate(dir => window.electron.msp.library.create({ name: "Known Game", installDir: dir }), path.join(home, "Elsewhere", "Known Game"));

  await page.evaluate(() => { window.location.hash = "#/library"; });
  await page.waitForSelector('[data-testid="pnl-add"]', { timeout: 30000 });
  await page.locator('[data-testid="pnl-add"]').click();
  await page.waitForSelector('[data-testid="wizard"]', { timeout: 8000 });
  await page.locator('[data-testid="wz-source-folder"]').click();
  await page.waitForSelector('[data-testid="fscan-scan"]', { timeout: 5000 });
  await page.locator('[data-testid="fscan-scan"]').click();
  await page.waitForSelector('[data-testid="fscan-item"]', { timeout: 30000 });
  // the already-in-library game is listed greyed out, unticked and locked
  const greyed = await page.evaluate(() => ({
    count: document.querySelectorAll(".fscan-item.is-inlib").length,
    note: document.querySelector(".fscan-item.is-inlib .fscan-inlib-note")?.textContent?.trim() || "",
    disabled: [...document.querySelectorAll(".fscan-item.is-inlib input")].every(input => input.disabled),
    checked: [...document.querySelectorAll(".fscan-item.is-inlib input")].some(input => input.checked),
  }));
  assert.equal(greyed.count, 1, "already-in-library row is listed");
  assert.match(greyed.note, /Already in your Library from another folder/);
  assert.ok(greyed.disabled && !greyed.checked, "greyed row checkbox is locked and unticked");
  await page.locator('.fscan-item:not(.is-inlib) [data-testid="fscan-item"]').first().check();
  await page.locator('[data-testid="wz-folder-add"]').click();
  await page.waitForSelector('[data-testid="fscan-data-notice"]', { timeout: 15000 });
  assert.equal(
    await page.locator('[data-testid="fscan-data"]').count(),
    0,
    "scan rows carry no Game data picker — the notice asks after Add games"
  );
  const noticeText = (await page.textContent('[data-testid="fscan-data-notice"]')).replace(/\s+/g, " ").trim();
  assert.match(noticeText, /Game data detected/);
  assert.match(noticeText, /Test Saga/);
  assert.match(noticeText, /Copy from Ascendara/);
  // switch that row to Start fresh, then confirm
  await page.locator('[data-testid="fscan-data-choice"]').click();
  await page.locator('.msp-select-menu [data-value=""], .msp-select-menu li').filter({ hasText: "Start fresh" }).first().click();
  await page.locator('[data-testid="fscan-data-confirm"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="wizard"]'), null, { timeout: 20000 });
  const game = await page.evaluate(() => window.electron.msp.library.list({ q: "Test Saga" }).then(r => r[0] || null));
  assert.ok(game, "imported game exists");
  assert.equal(game.name, "Test Saga");

  // "Add anyway": an already-in-library row can be added as its own Folder Scan entry
  await page.locator('[data-testid="pnl-add"]').click();
  await page.waitForSelector('[data-testid="wizard"]', { timeout: 8000 });
  await page.locator('[data-testid="wz-source-folder"]').click();
  await page.waitForSelector('[data-testid="fscan-scan"]', { timeout: 5000 });
  await page.locator('[data-testid="fscan-scan"]').click();
  await page.waitForSelector('[data-testid="fscan-item"]', { timeout: 30000 });
  const inlibRow = page.locator('.fscan-item.is-inlib', { hasText: "Known Game" }).first();
  await inlibRow.waitFor({ timeout: 10000 });
  assert.equal(await inlibRow.locator('[data-testid="fscan-add-anyway"]').count(), 1, "row offers Add anyway");
  assert.ok(await inlibRow.locator('[data-testid="fscan-item"]').isDisabled(), "row is locked until Add anyway");
  await inlibRow.locator('[data-testid="fscan-add-anyway"]').click();
  await page.waitForFunction(
    () => /Adding anyway/.test(document.querySelector('.fscan-item.is-inlib.is-anyway')?.textContent || ""),
    null,
    { timeout: 5000 }
  );
  assert.equal(await inlibRow.locator('[data-testid="fscan-add-anyway"]').innerText(), "Cancel");
  assert.equal(await inlibRow.locator('[data-testid="fscan-item"]').isDisabled(), false, "checkbox unlocks");
  assert.ok(await inlibRow.locator('[data-testid="fscan-item"]').isChecked(), "opted-in row is ticked");
  await page.locator('[data-testid="wz-folder-add"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="wizard"]'), null, { timeout: 20000 });
  const known = await page.evaluate(async () => {
    const list = await window.electron.msp.library.list({ q: "Known Game" });
    const details = [];
    for (const item of list) details.push(await window.electron.msp.library.get(item.id));
    return details.map(item => ({
      id: item.id,
      name: item.name,
      installDir: item.installDir,
      categories: (item.categories || []).map(cat => cat.name),
    }));
  });
  assert.equal(known.length, 2, "Add anyway created a second Known Game entry");
  const elsewhere = known.find(item =>
    String(item.installDir || "").includes(path.join("Elsewhere", "Known Game"))
  );
  const added = known.find(item => item !== elsewhere);
  assert.ok(elsewhere, "the original library entry is untouched");
  assert.equal(added.installDir, knownDir, "the new entry points at the scanned folder");
  assert.ok(
    added.categories.includes("Store: 📦Folder Scan📦"),
    "the new entry lands in the Folder Scan store"
  );
  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log("folder data notice smoke: PASS — notice lists the detected save, Start fresh imports without copying, Add anyway adds a Folder Scan copy");
  try { await app.evaluate(({ app: a }) => setTimeout(() => a.quit(), 30)); } catch {}
  server.close();
  server.closeAllConnections?.();
  await new Promise(resolve => setTimeout(resolve, 900));
  fs.rmSync(workDir, { recursive: true, force: true });
  process.exit(0);
}

main().catch(async error => {
  console.error("folder data notice smoke: FAIL", error);
  if (errors.length) console.error(errors.join("\n"));
  if (appRef) { try { await appRef.evaluate(({ app }) => setTimeout(() => app.quit(), 30)); } catch {} }
  process.exit(1);
}).finally(() => setTimeout(() => fs.rmSync(workDir, { recursive: true, force: true }), 900).unref());
