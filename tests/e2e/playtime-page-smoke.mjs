/**
 * Playtime page smoke: the dashboard reads recorded sessions plus imported totals and shows
 * them as KPI tiles, a 12-month heatmap, session stats/histogram, breakdowns, the most-played
 * table, the recent session preview and the year recap.
 *
 * Run: node tests/e2e/playtime-page-smoke.mjs (needs a display; wrap with xvfb-run on CI)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { formatPlaytime } from "../../src/shell/playtimeFormat.mjs";
import { localDateKey } from "../../src/shell/playtimeStats.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-playtime-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-playtime-data-"));
const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", MSP_DISABLE_ENRICH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

const errors = [];
const daysAgo = count => {
  const now = new Date();
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - count));
};

async function main() {
  const app = await electron.launch({ args: [path.join(root, "electron/app.js"), "--no-sandbox"], cwd: root, env, timeout: 90000 });
  try {
    const page = await app.firstWindow({ timeout: 90000 });
    page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
    page.on("console", message => {
      if (message.type() === "error" && !/Failed to load resource|net::ERR/.test(message.text())) errors.push(`console.error: ${message.text()}`);
    });
    const text = async selector => (await page.locator(selector).innerText()).replace(/\s+/g, " ").trim();
    await page.waitForFunction(() => Boolean(window.electron?.msp?.library?.create), null, { timeout: 20000 });
    await page.waitForSelector(".topbar nav", { timeout: 30000 });

    // fixture: 1h imported + three recorded sessions today / yesterday / three days ago (35m)
    const fixture = [
      { date: daysAgo(0), seconds: 1200 },
      { date: daysAgo(1), seconds: 600 },
      { date: daysAgo(3), seconds: 300 },
    ];
    const year = new Date().getFullYear();
    // Year in review counts only the sessions that fall inside the current calendar year, so the
    // expectation must follow the fixture when the smoke runs across New Year.
    const yearSeconds = fixture.filter(item => Number(item.date.slice(0, 4)) === year).reduce((sum, item) => sum + item.seconds, 0);
    const alpha = await page.evaluate(() =>
      window.electron.msp.library.create({
        name: "Playtime Alpha",
        platform: "PC",
        playtimeSeconds: 3600,
        categories: ["Store: Steam", "Playable: Shooter"],
      })
    );
    await page.evaluate(() => window.electron.msp.library.create({ name: "Playtime Beta", platform: "PC" }));
    await page.evaluate(
      async ({ id, sessions }) => {
        for (const session of sessions) {
          await window.electron.msp.library.addPlaySession({ gameId: id, date: session.date, seconds: session.seconds });
        }
      },
      { id: alpha.id, sessions: fixture }
    );

    await page.click('[data-nav-path="/playtime"]');
    await page.waitForSelector('[data-testid="playtime-page"]', { timeout: 20000 });
    await page.waitForSelector('[data-testid="pt-total"]', { timeout: 20000 });

    // KPI tiles
    assert.equal(await text('[data-testid="pt-total"]'), "1h 35m", "total = imported + recorded");
    assert.equal(await text('[data-testid="pt-played"]'), "1", "only games with playtime count");
    assert.equal(await text('[data-testid="pt-launches"]'), "3", "three recorded launches");
    assert.equal(await text('[data-testid="pt-session-count"]'), "3", "sessions recorded tile");
    assert.equal(await text('[data-testid="pt-top"]'), "Playtime Alpha", "most played game");
    assert.match(await text('[data-testid="pt-imported"]'), /1h imported/, "imported remainder is called out");
    assert.match(await text('[data-testid="pt-last-session"]'), /Last recorded session/);

    // heatmap: 53 weeks of cells, exactly three active days, best day is today's 20m
    assert.equal(await page.locator('[data-testid="pt-heatmap"] .pt-heat-grid .pt-heat-cell').count(), 53 * 7, "53-week calendar grid");
    const activeDays = await page.locator('[data-testid="pt-heatmap"] .pt-heat-cell[data-seconds]:not([data-seconds="0"])').count();
    assert.equal(activeDays, 3, "three active days in the heatmap");
    assert.match(await page.locator(".pt-heat-best").innerText(), /20m/, "best day shows the 20m session day");

    // session stats + histogram
    assert.match(await text('[data-testid="pt-session-stats"]'), /Average session 12m/, "average = 35m / 3");
    assert.match(await text('[data-testid="pt-session-stats"]'), /Longest streak 2 days/, "today + yesterday are consecutive");
    assert.equal(await page.locator('[data-testid="pt-session-lengths"] .pt-hist-col').count(), 7, "seven length buckets");
    assert.match(await text('[data-testid="pt-session-stats"] .pt-hist-col:nth-child(3)'), /^2 5-15m$/, "two sessions land in 5-15m");

    // breakdowns: store + genre rows
    assert.match(await text('[data-testid="pt-by-store"]'), /Steam 1h 35m 100%/, "all playtime is on Steam");
    assert.match(await text('[data-testid="pt-by-genre"]'), /Shooter 1h 35m 100%/, "Playable category buckets as a genre");

    // most played row carries time, share and last played
    assert.equal(await page.locator('[data-testid="pt-row-0"] .pt-name').innerText(), "Playtime Alpha");
    assert.match(await text('[data-testid="pt-row-0"]'), /1h 35m/, "row time");
    assert.match(await text('[data-testid="pt-row-0"]'), /100%/, "row share of total");

    // recent sessions: preview of 8 rows, grouped by local day
    assert.equal(await page.locator('[data-testid="pt-session-row"]').count(), 3, "three session rows in the preview");
    assert.equal(await page.locator('[data-testid="pt-sess-group"]').count(), 3, "one group per played day");
    assert.match(await page.locator(".pt-sess-head").first().innerText(), /1 session · 20m/, "today's group totals 20m");

    // year recap reflects the recorded time inside the current calendar year only
    await page.waitForSelector('[data-testid="yr-hours"]', { timeout: 15000 });
    assert.equal(await text('[data-testid="yr-hours"]'), formatPlaytime(yearSeconds), "year recap counts recorded sessions only");
    assert.equal(await text('[data-testid="yr-games"]'), "1");
    assert.match(await text('[data-testid="yr-imported"]'), /Imported history \(1h\)/, "imported time is footnoted");

    // ---- toggles: more than 8 sessions (one day split by the preview) and more than 10 games
    await page.evaluate(
      async ({ id, today, yesterday }) => {
        for (let i = 0; i < 3; i += 1) {
          await window.electron.msp.library.addPlaySession({ gameId: id, date: today, seconds: 60 });
        }
        for (let i = 0; i < 5; i += 1) {
          await window.electron.msp.library.addPlaySession({ gameId: id, date: yesterday, seconds: 60 });
        }
        for (let i = 0; i < 10; i += 1) {
          await window.electron.msp.library.create({ name: `Filler ${i + 1}`, platform: "PC", playtimeSeconds: 600 });
        }
      },
      { id: alpha.id, today: daysAgo(0), yesterday: daysAgo(1) }
    );
    await page.reload();
    await page.waitForSelector('[data-testid="pt-session-row"]', { timeout: 20000 });
    assert.equal(await page.locator('[data-testid="pt-session-row"]').count(), 8, "the preview stops at 8 session rows");
    const splitDay = page.locator('[data-testid="pt-sess-group"]').nth(1);
    assert.match(await splitDay.locator(".pt-sess-head").innerText(), /6 sessions · 15m/, "a day split by the preview keeps its full daily total");
    const sessionsToggle = page.locator('[data-testid="pt-sessions-toggle"]');
    assert.match(await sessionsToggle.innerText(), /Show all 11/, "toggle is offered even with fewer than 20 sessions");
    await sessionsToggle.click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="pt-session-row"]').length === 11, null, { timeout: 15000 });
    assert.match(await sessionsToggle.innerText(), /Show recent/);
    assert.equal(await page.locator('[data-testid="pt-row-0"]').count(), 1, "ranking still renders");
    await page.locator('[data-testid="pt-games-toggle"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="pt-games"] .pt-row').length === 11, null, { timeout: 6000 });
    assert.match(await page.locator('[data-testid="pt-games-toggle"]').innerText(), /Show top 10/);

    // nothing overflows the page scroller horizontally
    const overflow = await page.evaluate(() => {
      const scroller = document.querySelector(".content");
      return scroller.scrollWidth - scroller.clientWidth;
    });
    assert.ok(overflow <= 1, `page must not scroll horizontally (overflow ${overflow}px)`);

    assert.deepEqual(errors, [], "no renderer errors");
    console.log("playtime page smoke: PASS — KPI tiles, heatmap, session stats/histogram, breakdowns, most played, session preview, year recap");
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
