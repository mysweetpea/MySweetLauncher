/**
 * Epic Games metadata smoke test (isolated HOME, local mock discovery service):
 * Epic-imported entry → Change metadata searches IGN + Epic, picks the Epic row,
 * reviews the fields, applies them and downloads official cover/background artwork.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import zlib from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-epic-"));
const home = path.join(workDir, "home");
function png(width, height, rgb = [30, 40, 80]) {
  const chunk = (type, data) => {
    let crc = 0xffffffff;
    const bytes = Buffer.concat([Buffer.from(type), data]);
    for (const byte of bytes) {
      crc ^= byte;
      for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    bytes.copy(out, 4);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width * 3; x += 3) { row[1 + x] = rgb[0]; row[2 + x] = rgb[1]; row[3 + x] = rgb[2]; }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const IMAGES = {
  "/epic-cover.png": png(900, 1200),
  "/epic-bg.png": png(1600, 900, [60, 40, 100]),
  "/epic-icon.png": png(400, 400, [100, 80, 40]),
};

let epicHits = 0;

function startMock() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (IMAGES[url.pathname]) {
      res.setHeader("Content-Type", "image/png");
      return res.end(IMAGES[url.pathname]);
    }
    res.setHeader("Content-Type", "application/json");
    const base = `http://${req.headers.host}`;
    if (url.pathname === "/api/ign/search") return res.end(JSON.stringify({ results: [] }));
    if (url.pathname === "/api/epic/search") {
      return res.end(JSON.stringify({
        query: "Fortnite",
        results: [{ title: "Fortnite", id: "0917", namespace: "fn", slug: "fortnite", releaseDate: "2017-07-21", artwork: { cover: `${base}/epic-cover.png` } }],
      }));
    }
    if (url.pathname === "/api/epic/game") {
      epicHits += 1;
      return res.end(JSON.stringify({
        matched: true, title: "Fortnite", namespace: "fn", slug: "fortnite",
        url: "https://store.epicgames.com/en-US/p/fortnite",
        description: "Everything you love, all in Fortnite.\n\nDrop into Battle Royale with your squad.",
        developer: "Epic Games", publisher: "Epic Games", releaseDate: "2017-07-21",
        tags: ["Action", "Shooter", "Battle Royale", "Windows", "Recommend this Game", "Live Service"],
        artwork: { cover: `${base}/epic-cover.png`, background: `${base}/epic-bg.png`, icon: `${base}/epic-icon.png`, gallery: [] },
      }));
    }
    if (url.pathname === "/api/how-to-play") return res.end(JSON.stringify({ matched: false }));
    if (url.pathname === "/api/search") return res.end(JSON.stringify({ query: url.searchParams.get("q") || "", results: [] }));
    if (url.pathname === "/api/art/search") return res.end(JSON.stringify({ results: [] }));
    res.statusCode = 404;
    res.end(JSON.stringify({ detail: "not found" }));
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

const envFor = ({ enrich = false } = {}) => {
  const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local", "share"), XDG_CACHE_HOME: path.join(home, ".cache") };
  if (!enrich) env.MSP_DISABLE_ENRICH = "1";
  else delete env.MSP_DISABLE_ENRICH;
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
};

const errors = [];
let mock = null;
let appRef = null;

async function launch(options = {}) {
  const app = await electron.launch({ args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"], cwd: appRoot, env: envFor(options), timeout: 90000 });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error" && !/Failed to load resource|net::ERR/.test(message.text())) errors.push(`${message.type()}: ${message.text()}`);
  });
  await page.waitForFunction(() => Boolean(window.electron?.msp?.library?.create), null, { timeout: 20000 });
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  return { app, page };
}

async function main() {
  fs.mkdirSync(home, { recursive: true });
  mock = await startMock();
  const service = `http://127.0.0.1:${mock.port}`;
  let { app, page } = await launch();
  appRef = app;
  await page.evaluate(url => localStorage.setItem("msp:servicesUrl", url), service);
  const id = await page.evaluate(() => window.electron.msp.library.create({ name: "Fortnite", platform: "PC" }).then(row => row.id));
  await app.close();
  appRef = null;

  const dbPath = path.join(home, ".local", "share", "MySweetLauncher", "mysweetlauncher.db");
  const db = new DatabaseSync(dbPath);
  const now = new Date().toISOString();
  db.prepare("INSERT INTO external_entries (game_id, source, external_id, install_path, installed, first_seen_at, last_seen_at) VALUES (?, 'epic', ?, '', 1, ?, ?)")
    .run(id, "fn:4fe75bbc5a674f4f9b353b356d07d680:Fortnite", now, now);
  db.close();

  ({ app, page } = await launch());
  appRef = app;
  await page.evaluate(url => localStorage.setItem("msp:servicesUrl", url), service);
  await page.evaluate(() => { window.location.hash = "#/library"; });
  await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 30000 });
  await page.fill('[data-testid="pnl-search"]', "Fortnite");
  await page.waitForTimeout(700);
  await page.locator(".pnl-tile").first().click();
  await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 15000 });
  await page.locator('[data-testid="pnd-more"]').click();
  await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 5000 });
  await page.locator('[data-testid="pnd-menu-edit"]').click();
  await page.waitForSelector('[data-testid="game-form"]', { timeout: 5000 });
  await page.locator('[data-testid="gf-meta-open"]').click();
  await page.waitForSelector('[data-testid="meta-match-result"][data-provider="epic"]', { timeout: 10000 });
  assert.match(await page.locator('[data-testid="meta-match-result"][data-provider="epic"]').innerText(), /Fortnite/);
  await page.locator('[data-testid="meta-match-result"][data-provider="epic"]').click();
  await page.waitForSelector('[data-testid="meta-review"]', { timeout: 15000 });
  assert.match(await page.locator('[data-testid="meta-review-count"]').innerText(), /changes? differ from the fetched metadata/);
  for (const key of ["description", "developer", "publisher", "releaseDate", "genres", "tags", "links"]) {
    assert.equal(await page.locator(`[data-testid="meta-review-${key}"]`).count(), 1, `review row ${key}`);
  }
  await page.locator('[data-testid="meta-review-apply"]').click();
  await page.waitForSelector('[data-testid="gf-meta-note"]', { timeout: 20000 });
  const note = (await page.locator('[data-testid="gf-meta-note"]').innerText()).replace(/\s+/g, " ");
  assert.match(note, /Replaced \d+ fields? from Fortnite/);
  assert.match(note, /artwork fetched \(icon, cover, background\)/, "Epic artwork fetched after the review");
  assert.match(await page.locator('[data-testid="gf-description"]').inputValue().catch(() => page.locator('[data-testid="gf-description"]').innerText()), /Everything you love/);
  await page.locator('[data-testid="gf-save"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="game-form"]'), null, { timeout: 10000 });
  await page.waitForFunction(
    async gameId => {
      const game = await window.electron.msp.library.get(gameId);
      return Boolean(game && game.links && game.links.length);
    },
    id,
    { timeout: 10000 }
  );
  const saved = await page.evaluate(gameId => window.electron.msp.library.get(gameId), id);
  assert.equal(saved.media?.cover, "cover.png");
  assert.equal(saved.media?.background, "background.png");
  assert.equal(saved.media?.icon, "icon.png");
  assert.ok(saved.links.some(link => link.url === "https://store.epicgames.com/en-US/p/fortnite"));
  assert.ok(saved.tags.some(tag => tag.name === "Live Service"));
  assert.ok(saved.genres.some(genre => genre.name === "Battle Royale"));

  // Regression: a saved Epic 3:4 cover must settle the background enrichment pass.
  // Previously existingArtOk rejected it as a bad cover ratio, re-downloading it every pass
  // and self-triggering LIBRARY_CHANGED_EVENT forever (the "Integrating games 0 / 1" popup).
  await app.close();
  appRef = null;
  epicHits = 0;
  ({ app, page } = await launch({ enrich: true }));
  appRef = app;
  await page.evaluate(url => localStorage.setItem("msp:servicesUrl", url), service);
  await page.waitForFunction(() => !document.querySelector('[data-testid="integration-progress"]'), null, { timeout: 15000 });
  await page.waitForTimeout(4500);
  assert.equal(epicHits, 1, `Epic catalog fetched once, not repeatedly (${epicHits})`);
  assert.equal(await page.locator('[data-testid="integration-progress"]').count(), 0, "no repeated integrating toast");
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log("epic metadata smoke: PASS — Epic search result + review + fields + official artwork + settled enrichment");
}

main()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(async () => {
    if (appRef) await appRef.close().catch(() => {});
    if (mock?.server) {
      if (typeof mock.server.closeAllConnections === "function") mock.server.closeAllConnections();
      mock.server.close();
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  });
