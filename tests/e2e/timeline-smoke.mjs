/**
 * Timeline page smoke: the activity feed reads recorded sessions, unlocked achievements, added
 * games and first plays, with type pills, title search, month/year jump, store filter and the
 * List / Calendar / Grid views.
 *
 * Run: node tests/e2e/timeline-smoke.mjs (needs a display; wrap with xvfb-run on CI)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { localDateKey } from "../../src/shell/playtimeStats.mjs";
import { MONTHS_LONG } from "../../src/shell/timelineStats.mjs";
import { pickSelect } from "./select.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-timeline-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-timeline-data-"));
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
    const waitSummary = expected =>
      page.waitForFunction(
        exp => (document.querySelector('[data-testid="tl-summary"]')?.innerText || "").includes(exp),
        expected,
        { timeout: 8000 }
      );
    await page.waitForFunction(() => Boolean(window.electron?.msp?.library?.create), null, { timeout: 20000 });
    await page.waitForSelector(".topbar nav", { timeout: 30000 });

    // fixture: 3 games added today, 4 sessions on Alpha (two today, one yesterday, one 3 days ago),
    // its first play 3 days ago, one achievement each for Alpha and Beta
    const ids = await page.evaluate(
      async ({ today, yesterday, threeDays }) => {
        const alpha = await window.electron.msp.library.create({
          name: "Timeline Alpha",
          platform: "PC",
          categories: ["Store: Steam"],
        });
        const beta = await window.electron.msp.library.create({
          name: "Timeline Beta",
          platform: "PC",
          categories: ["Store: 📦Other📦"],
        });
        const gamma = await window.electron.msp.library.create({
          name: "Timeline Gamma",
          platform: "PC",
          categories: ["Store: Steam"],
        });
        for (const [date, seconds] of [
          [today, 120],
          [today, 300],
          [yesterday, 60],
          [threeDays, 45],
        ]) {
          await window.electron.msp.library.addPlaySession({ gameId: alpha.id, date, seconds });
        }
        const ach = window.electron.msp.achievements;
        if (!ach?.save || !ach?.unlock) throw new Error("achievements IPC unavailable");
        await ach.save({ gameId: alpha.id, achievement: { name: "Time Lord", apiName: "time_lord" } });
        await ach.unlock({ gameId: alpha.id, apiName: "time_lord", unlocked: true, time: new Date().toISOString() });
        await ach.save({ gameId: beta.id, achievement: { name: "Other Badge", apiName: "other_badge" } });
        await ach.unlock({ gameId: beta.id, apiName: "other_badge", unlocked: true, time: new Date().toISOString() });
        return { alpha: alpha.id };
      },
      { today: daysAgo(0), yesterday: daysAgo(1), threeDays: daysAgo(3) }
    );
    assert.ok(ids.alpha, "fixture game created");

    // Timeline is the second tab inside Playtime
    await page.locator('.nav-item[data-nav-path="/playtime"]').click();
    await page.waitForSelector('[data-testid="playtime-page"]', { timeout: 20000 });
    await page.locator('[data-testid="pt-tab-timeline"]').click();
    await page.waitForSelector('[data-testid="timeline-panel"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="tl-bar"]', { timeout: 20000 });
    assert.match(await text('[data-testid="tl-summary"]'), /^\d+ events? · \d{4}$/, "defaults to the current year");

    // ---- year: All years holds the whole fixture (3 added + 4 sessions + 1 first play + 2 achievements)
    await pickSelect(page, "tl-year", "All years");
    await waitSummary("10 events · All years");
    assert.equal(await page.locator('[data-testid="tl-type-all"]').getAttribute("aria-pressed"), "true", "All pill starts active");
    assert.equal(await page.locator('[data-testid="tl-view-list"]').getAttribute("aria-pressed"), "true", "List view starts active");

    // list: day sections, sessions of one game on one day collapse into one row
    assert.equal(await page.locator('[data-testid="tl-day"]').count(), 3, "today, yesterday and three days ago");
    assert.match(await page.locator(".tl-day-title").first().innerText(), /^Today, /);
    const todayRows = page.locator('[data-testid="tl-day"]').first().locator('[data-testid="tl-row"]');
    assert.equal(await todayRows.count(), 3, "Alpha's game row and two achievement rows (the added group is its own row type)");
    assert.match(
      await page.locator('[data-testid="tl-day"]').first().locator('[data-testid="tl-added-group"]').innerText(),
      /2 games added/,
      "Beta and Gamma were only added today"
    );
    const alphaRow = todayRows.filter({ has: page.locator(".tl-title", { hasText: /^Timeline Alpha$/ }) });
    assert.match(await alphaRow.innerText(), /2 sessions/, "the day's two sessions fold into one row");
    assert.match(await alphaRow.innerText(), /7m/, "120s + 300s = 7m");
    assert.match(
      await page.locator('[data-testid="tl-day"]').nth(2).innerText(),
      /First played/,
      "the game's first session is marked First played"
    );

    // ---- type pills
    await page.locator('[data-testid="tl-type-session"]').click();
    await waitSummary("4 events · All years");
    assert.equal(await page.locator('[data-testid="tl-row"]').count(), 3, "3 days of sessions after collapsing");
    assert.equal(await page.locator('[data-testid="tl-added-group"]').count(), 0, "no added group under the Sessions pill");
    await page.locator('[data-testid="tl-type-achievement"]').click();
    await waitSummary("2 events · All years");
    assert.equal(await page.locator('[data-testid="tl-row"]').count(), 2, "one row per achievement");
    assert.equal(await page.locator('[data-testid="tl-row"]', { hasText: "Time Lord" }).count(), 1, "achievement titled by its name");
    await page.locator('[data-testid="tl-type-game_added"]').click();
    await waitSummary("3 events · All years");
    const addedGroup = page.locator('[data-testid="tl-added-group"]');
    assert.equal(await addedGroup.count(), 1, "three games added the same day become one group row");
    assert.match(await addedGroup.innerText(), /3 games added/);
    assert.equal(await page.locator('[data-testid="tl-added-list"]').count(), 0, "the list starts collapsed");
    await addedGroup.click();
    assert.equal(await page.locator('[data-testid="tl-added-list"] a').count(), 3, "expanding lists every added game");
    await addedGroup.click();
    assert.equal(await page.locator('[data-testid="tl-added-list"]').count(), 0, "clicking again collapses it");
    await page.locator('[data-testid="tl-type-first_played"]').click();
    await waitSummary("1 event · All years");
    assert.match(await text('[data-testid="tl-row"]'), /Timeline Alpha/, "the first-played row is the game");
    assert.match(await text('[data-testid="tl-row"]'), /First played/);
    await page.locator('[data-testid="tl-type-all"]').click();
    await waitSummary("10 events · All years");

    // ---- title search
    await page.locator('[data-testid="tl-search"]').fill("Beta");
    await waitSummary("2 events · All years");
    assert.equal(await page.locator('[data-testid="tl-row"]').count(), 2, "Beta's added game + its achievement");
    assert.deepEqual((await page.locator('[data-testid="tl-row"] .tl-title').allInnerTexts()).sort(), ["Other Badge", "Timeline Beta"]);
    await page.locator('[data-testid="tl-search"]').fill("");
    await waitSummary("10 events · All years");

    // ---- store filter
    await pickSelect(page, "tl-store", "Other");
    await waitSummary("2 events · All years");
    assert.equal(await page.locator('[data-testid="tl-row"]').count(), 2, "only Beta is on Other");
    assert.deepEqual((await page.locator('[data-testid="tl-row"] .tl-title').allInnerTexts()).sort(), ["Other Badge", "Timeline Beta"]);

    // ---- clear filters puts the defaults back (type All, current year, no search/store/month)
    await page.locator('[data-testid="tl-clear"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="tl-clear"]'), null, { timeout: 8000 });
    assert.match(await text('[data-testid="tl-summary"]'), /^\d+ events? · \d{4}$/);
    assert.match(await page.locator('[data-testid="tl-store"]').innerText(), /All stores/, "clear resets the store picker");

    // ---- jump to month: scope label names the month and year
    await pickSelect(page, "tl-year", "All years");
    await pickSelect(page, "tl-month", MONTHS_LONG[new Date().getMonth()]);
    await waitSummary(`· ${MONTHS_LONG[new Date().getMonth()]}`);
    assert.match(await text('[data-testid="tl-summary"]'), new RegExp(`^\\d+ events? · ${MONTHS_LONG[new Date().getMonth()]}$`));

    // ---- calendar view
    await page.locator('[data-testid="tl-view-calendar"]').click();
    await page.waitForSelector('[data-testid="tl-calendar"]', { timeout: 8000 });
    const now = new Date();
    assert.equal(
      await text('[data-testid="tl-cal-title"]'),
      `${MONTHS_LONG[now.getMonth()]} ${now.getFullYear()}`,
      "calendar opens on the current month"
    );
    const todayCell = page.locator(`[data-testid="tl-cal-day-${localDateKey(now)}"]`);
    assert.equal(await todayCell.count(), 1, "today has events and is clickable");
    assert.match(await text('[data-testid="tl-cal-total"]'), /\d+ events?/);
    assert.equal(await page.locator('[data-testid="tl-cal-next"]').isDisabled(), true, "next is disabled on the current month");
    await todayCell.click();
    await page.waitForSelector('[data-testid="tl-day-panel"]', { timeout: 5000 });
    assert.match(await text(".tl-daypanel-title"), /^Today, /);
    assert.ok((await page.locator('[data-testid="tl-day-panel"] [data-testid="tl-row"]').count()) >= 1, "the day panel lists the day's rows");
    await page.locator('[data-testid="tl-day-close"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="tl-day-panel"]'), null, { timeout: 5000 });
    const calTitle = await text('[data-testid="tl-cal-title"]');
    await page.locator('[data-testid="tl-cal-prev"]').click();
    await page.waitForFunction(
      prev => document.querySelector('[data-testid="tl-cal-title"]')?.innerText.trim() !== prev,
      calTitle,
      { timeout: 5000 }
    );
    const calTotal = await text('[data-testid="tl-cal-total"]');
    if (calTotal.startsWith("0 events")) {
      assert.match(await text('[data-testid="tl-cal-empty"]'), /No events in this period/, "an empty month says so");
    }
    assert.equal(await page.locator('[data-testid="tl-cal-next"]').isDisabled(), false, "next is enabled once in the past");
    await page.locator('[data-testid="tl-cal-next"]').click();
    await page.waitForFunction(
      title => document.querySelector('[data-testid="tl-cal-title"]')?.innerText.trim() === title,
      calTitle,
      { timeout: 5000 }
    );

    // ---- grid view with Group by
    await pickSelect(page, "tl-year", "All years");
    await pickSelect(page, "tl-month", "Jump to month");
    await page.locator('[data-testid="tl-view-grid"]').click();
    await page.waitForSelector('[data-testid="tl-grid"]', { timeout: 8000 });
    assert.equal(
      await page.locator('[data-testid="tl-tile"]').count(),
      5,
      "one tile per game per day: Alpha on 3 days + Beta + Gamma"
    );
    assert.match(await page.locator(".tl-gtitle").first().innerText(), /^Today, /, "default Group by is Day");
    await page.locator('[data-testid="tl-group-month"]').click();
    assert.match(await page.locator(".tl-gtitle").first().innerText(), new RegExp(`${MONTHS_LONG[now.getMonth()]} ${now.getFullYear()}`));
    const alphaMonths = new Set([daysAgo(0), daysAgo(1), daysAgo(3)].map(day => day.slice(0, 7)));
    assert.equal(
      await page.locator('[data-testid="tl-tile"]').count(),
      alphaMonths.size + 2,
      "grouping by month collapses Alpha to one tile per month"
    );
    await page.locator('[data-testid="tl-group-week"]').click();
    assert.match(await page.locator(".tl-gtitle").first().innerText(), /^Week of /);
    await page.locator('[data-testid="tl-group-day"]').click();
    assert.match(await page.locator(".tl-gtitle").first().innerText(), /^Today, /);

    // ---- back to the list restores the day sections
    await page.locator('[data-testid="tl-view-list"]').click();
    await page.waitForSelector('[data-testid="tl-day"]', { timeout: 8000 });

    // nothing overflows the page scroller horizontally
    const overflow = await page.evaluate(() => {
      const scroller = document.querySelector(".content");
      return scroller.scrollWidth - scroller.clientWidth;
    });
    assert.ok(overflow <= 1, `page must not scroll horizontally (overflow ${overflow}px)`);

    assert.deepEqual(errors, [], "no renderer errors");
    console.log("timeline page smoke: PASS — type pills, search, month/year jump, store filter, list/calendar/grid views, added group expand");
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
