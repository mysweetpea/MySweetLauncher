/**
 * MySweetLauncher Discover smoke test (Phase 7 exit evidence).
 *
 * Runs the real app against a fixture HOME and a local mock of the discovery
 * service (the client's `msp:servicesUrl` override points at it):
 *  - search → results → detail page renders every §5.5 field + price block + crack status
 *  - wishlist add/remove persists across a reload
 *  - guides render and expand; their links are informational only
 *  - service down: detail still renders from the local cache with a banner;
 *    search shows an honest error card; guides fall back to cache
 *  - policy: no external/download links on Discover or detail surfaces
 * Fails on any console error / page error.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-discover-"));
const home = path.join(workDir, "home");
const shots = process.env.MSP_EVIDENCE_DIR || "";

const DETAIL = {
  appid: 1145360,
  name: "Hades",
  type: "game",
  shortDescription: "Defy the god of the dead as you hack and slash out of the Underworld.",
  synopsis: "A rogue-lite dungeon crawler from the creators of Bastion and Transistor.",
  genres: ["Action", "Indie", "RPG"],
  developers: ["Supergiant Games"],
  publishers: ["Supergiant Games"],
  releaseDate: "Sep 17, 2020",
  comingSoon: false,
  headerImage: null,
  screenshots: [],
  ratings: { metacritic: 93, steamRecommendations: 289325 },
  controllerSupport: "full",
  languages: ["English", "French", "Italian"],
  systemRequirements: { minimum: ["Minimum:", "OS *: Windows 7 SP1", "Memory: 8 GB"], recommended: null },
  installSize: null,
  lastUpdated: null,
  achievements: { total: 49 },
  categories: ["Single-player"],
  platforms: { windows: true },
  price: { currency: "USD", initial: 2499, final: 624, discountPercent: 75 },
  prices: {
    steam: { currency: "USD", initial: 2499, final: 624, discountPercent: 75 },
    gog: { store: "GOG", available: true, price: { amount: "12.49", base: "24.99", currency: "USD", discountPercent: 50 } },
    epic: null,
  },
  proton: { tier: "platinum", bestReportedTier: "platinum", trendingTier: "platinum", score: 0.91, total: 766, confidence: "strong" },
  hltb: { name: "Hades", main: 23.6, mainExtra: 48.7, completionist: 95.3 },
  crack: { available: false, reason: "no crack-status source configured" },
  sources: { steam: "ok", gog: "ok", epic: "not-listed", proton: "ok", hltb: "ok", crack: "unavailable" },
  fetchedAt: "2026-12-19T20:00:00Z",
};

const GUIDES = {
  guides: [
    {
      id: "check-before-you-buy",
      title: "Check how a game runs before you buy",
      summary: "ProtonDB tiers tell you more than system requirements.",
      tags: ["buying", "linux"],
      body: ["First paragraph of the guide.", "Second paragraph of the guide."],
      links: [{ label: "ProtonDB", url: "https://www.protondb.com/" }],
      updated: "2026-12-19",
    },
    {
      id: "verify-your-downloads",
      title: "Verify what you download",
      summary: "Check the hash before you extract.",
      tags: ["safety"],
      body: ["Hash paragraph."],
      links: [],
      updated: "2026-12-19",
    },
  ],
};

function startMock() {
  const state = { hits: [] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    state.hits.push(url.pathname + url.search);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", "application/json");
    const send = body => {
      res.statusCode = 200;
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/api/search") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      if (q === "hades") {
        return send({
          query: "hades",
          results: [
            { appid: 1145360, name: "Hades", image: null, metascore: 93, platforms: { windows: true, linux: true }, price: { currency: "USD", initial: 2499, final: 624 } },
            { appid: 1145350, name: "Hades II", image: null, metascore: 94, platforms: { windows: true }, price: null },
          ],
        });
      }
      return send({ query: q, results: [] });
    }
    if (url.pathname === "/api/game/1145360/extras")
      return send({ appid: 1145360, name: "Hades", news: null, players: 1234, reviews: null, trailers: null, igdb: null, sources: { news: "unavailable", players: "ok", reviews: "unavailable", trailers: "unavailable", igdb: "unconfigured" }, fetchedAt: "2026-12-19T20:00:00Z" });
    if (url.pathname === "/api/game/1145360") return send(DETAIL);
    if (url.pathname === "/api/guides") return send(GUIDES);
    res.statusCode = 404;
    res.end(JSON.stringify({ detail: "not found" }));
  });
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, state }));
  });
}

const errors = [];
let allowNetErrors = false;

async function main() {
  fs.mkdirSync(home, { recursive: true });
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const { server, port, state } = await startMock();

  const env = {
    ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1",
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
  };
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"],
    cwd: appRoot,
    env,
    timeout: 90000,
  });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() !== "error") return;
    if (allowNetErrors && /Failed to load resource|ERR_CONNECTION_REFUSED|net::ERR/.test(message.text())) return;
    errors.push(`console.error: ${message.text()}`);
  });
  const text = async selector => (await page.textContent(selector)).replace(/\s+/g, " ").trim();
  const shot = async name => {
    if (shots) await page.screenshot({ path: path.join(shots, name) });
  };
  const go = async hash => {
    await page.evaluate(value => {
      window.location.hash = value;
    }, hash);
  };

  // point the client at the mock service
  await page.evaluate(url => localStorage.setItem("msp:servicesUrl", url), `http://127.0.0.1:${port}`);

  // ---------- guides while the service is up
  await go("#/guides");
  await page.waitForSelector('[data-testid="guides-page"]', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="guide-card"]').length === 2, null, { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="guide-body"]').count(), 0, "guides start collapsed");
  await page.locator('[data-testid="guide-toggle"]').first().click();
  await page.waitForSelector('[data-testid="guide-body"]', { timeout: 5000 });
  assert.match(await text('[data-testid="guide-body"]'), /First paragraph of the guide/);
  const linkHref = await page.locator('[data-testid="guide-link"]').first().getAttribute("href");
  assert.equal(linkHref, "https://www.protondb.com/");

  // ---------- discover: search → results → detail
  await page.locator(".topbar .nav-item", { hasText: "Discover" }).first().click();
  await page.waitForSelector('[data-testid="discover-page"]', { timeout: 10000 });
  await page.fill('[data-testid="disc-input"]', "hades");
  await page.click('[data-testid="disc-search-btn"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="disc-result"]').length === 2, null, { timeout: 10000 });
  const resultsText = await text('[data-testid="disc-results"]');
  // search results derive the discount from initial/final when discountPercent is absent
  assert.match(resultsText, /−75%.*\$24\.99.*\$6\.24/);
  assert.match(resultsText, /Hades/);
  assert.match(resultsText, /\$6\.24/);
  assert.match(resultsText, /Not sold on Steam/); // Hades II has no price object in the fixture
  // no external links on the results surface
  const resultLinks = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="discover-page"] a[href]')].map(anchor => anchor.getAttribute("href"))
  );
  assert.ok(resultLinks.every(href => href.startsWith("#/")), `unexpected links on Discover: ${resultLinks}`);
  await shot("phase-7-discover-results.png");

  // wishlist from the results row
  await page.locator('[data-testid="disc-result-wishlist"]').first().click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="disc-result-wishlist"]')?.textContent.trim() === "On wishlist",
    null,
    { timeout: 5000 }
  );

  // open the detail page
  await page.locator('[data-testid="disc-result"]').first().click();
  await page.waitForSelector('[data-testid="dd-page"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="dd-name"]', { timeout: 10000 });
  assert.equal(await text('[data-testid="dd-name"]'), "Hades");
  assert.equal(await text('[data-testid="dd-meta"]'), "Sep 17, 2020 · Supergiant Games");
  assert.match(await text('[data-testid="dd-synopsis"]'), /rogue-lite dungeon crawler/);
  assert.match(await text('[data-testid="dd-proton"]'), /platinum.*91% · 766 reports/);
  assert.match(await text('[data-testid="dd-hltb"]'), /main 23\.6h \+ extras 48\.7h completionist 95\.3h/);
  assert.match(await text('[data-testid="dd-ratings"]'), /Metacritic 93 Steam recommendations 289,325/);
  assert.match(await text('[data-testid="dd-controller"]'), /Controller support\s*Full/);
  assert.match(await text('[data-testid="dd-achievements"]'), /Achievements\s*49/);
  assert.match(await text('[data-testid="dd-size"]'), /Install size\s*Not published/);
  assert.match(await text('[data-testid="dd-updated"]'), /Not published/);
  assert.match(await text('[data-testid="dd-release"]'), /Sep 17, 2020/);
  assert.match(await text('[data-testid="dd-languages"]'), /English, French, Italian/);
  assert.match(await text('[data-testid="dd-reqs"]'), /OS \*: Windows 7 SP1/);
  assert.match(await text('[data-testid="price-steam"]'), /Steam\s*Best price.*−75%.*\$24\.99.*\$6\.24/);
  assert.match(await text('[data-testid="price-gog"]'), /−50%.*\$24\.99.*\$12\.49/);
  assert.match(await text('[data-testid="price-epic"]'), /Not listed/);
  assert.match(await text('[data-testid="dd-crack"]'), /Not available: no crack-status source configured/);
  assert.match(await text('[data-testid="dd-sources"]'), /Sources\s*Steam\s*ProtonDB\s*HowLongToBeat\s*GOG/);
  assert.equal(await text('[data-testid="dd-wishlist"]'), "Remove from wishlist");
  const detailLinks = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="dd-page"] a[href]')].map(anchor => anchor.getAttribute("href"))
  );
  assert.deepEqual(detailLinks, [], "detail page carries no links");
  await shot("phase-7-game-detail.png");

  // ---------- wishlist page: persists across reload, then remove
  await page.locator('.topbar .nav-item[data-nav-path="/wishlist"]').first().click();
  await page.waitForSelector('[data-testid="wishlist-card"]', { timeout: 10000 });
  assert.match(await text('[data-testid="wishlist-card"]'), /Hades/);
  await page.reload();
  await page.waitForSelector('[data-testid="wishlist-card"]', { timeout: 15000 });
  assert.match(await text('[data-testid="wishlist-card"]'), /Hades/);
  await shot("phase-7-wishlist.png");
  await page.click('[data-testid="wishlist-remove"]');
  await page.waitForSelector('[data-testid="wishlist-empty"]', { timeout: 5000 });

  // re-point after reload (localStorage persists, but make sure the override is live)
  await page.evaluate(url => localStorage.setItem("msp:servicesUrl", url), `http://127.0.0.1:${port}`);

  // ---------- service down: detail from cache, honest search error, cached guides
  allowNetErrors = true;
  await new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
  await go("#/discover/1145360");
  await page.waitForSelector('[data-testid="dd-cached"]', { timeout: 15000 });
  assert.match(await text('[data-testid="dd-cached"]'), /Offline\. Showing cached data from/);
  assert.equal(await text('[data-testid="dd-name"]'), "Hades", "detail renders from cache while offline");
  assert.match(await text('[data-testid="price-gog"]'), /\$12\.49/);
  await shot("phase-7-detail-offline.png");

  await go("#/discover");
  await page.waitForSelector('[data-testid="discover-page"]', { timeout: 10000 });
  await page.fill('[data-testid="disc-input"]', "hades");
  await page.click('[data-testid="disc-search-btn"]');
  await page.waitForSelector('[data-testid="disc-error"]', { timeout: 15000 });
  assert.match(await text('[data-testid="disc-error"]'), /Discovery service unavailable/);
  assert.equal(await page.locator('[data-testid="disc-result"]').count(), 0, "no fake results when the service is down");

  await go("#/guides");
  await page.waitForSelector('[data-testid="guides-cached"]', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="guide-card"]').length === 2, null, { timeout: 10000 });
  assert.match(await text('[data-testid="guides-cached"]'), /Offline\. Showing cached guides from/);

  const requestedDetail = state.hits.filter(hit => hit === "/api/game/1145360").length;
  assert.ok(requestedDetail >= 1, "the mock service was called");

  await app.evaluate(({ app: electronApp }) => setTimeout(() => electronApp.quit(), 50));
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 5000);
    app.process().once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "discover smoke: PASS — search→detail fields + prices + crack, wishlist persists, guides expand, offline cache banner + honest search error, no download links"
  );
}

main()
  .catch(error => {
    console.error("discover smoke: FAIL");
    console.error(error);
    process.exit(1); // live Electron child would otherwise keep node alive
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
