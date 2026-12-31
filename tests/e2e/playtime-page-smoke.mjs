/**
 * Playtime page smoke: the dashboard reads recorded sessions plus imported totals and shows
 * them as KPI tiles, a 12-month heatmap, session stats/histogram, breakdowns, the most-played
 * table, the recent session preview and the year recap.
 *
 * Run: node tests/e2e/playtime-page-smoke.mjs (needs a display; wrap with xvfb-run on CI)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { formatPlaytime } from "../../src/shell/playtimeFormat.mjs";
import { localDateKey } from "../../src/shell/playtimeStats.mjs";
import { monthTitle } from "../../src/shell/gameActivity.mjs";
import { pickSelect } from "./select.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-playtime-config-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "msp-e2e-playtime-data-"));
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
const daysAgo = count => {
  const now = new Date();
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - count));
};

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
      if (
        message.type() === "error" &&
        !/Failed to load resource|net::ERR/.test(message.text())
      )
        errors.push(`console.error: ${message.text()}`);
    });
    const text = async selector =>
      (await page.locator(selector).innerText()).replace(/\s+/g, " ").trim();
    await page.waitForFunction(
      () => Boolean(window.electron?.msp?.library?.create),
      null,
      { timeout: 20000 }
    );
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
    const yearSeconds = fixture
      .filter(item => Number(item.date.slice(0, 4)) === year)
      .reduce((sum, item) => sum + item.seconds, 0);
    const alpha = await page.evaluate(() =>
      window.electron.msp.library.create({
        name: "Playtime Alpha",
        platform: "PC",
        playtimeSeconds: 3600,
        categories: ["Store: Steam", "Playable: Shooter", "Playable: 👤Singleplayer"],
      })
    );
    await page.evaluate(() =>
      window.electron.msp.library.create({ name: "Playtime Beta", platform: "PC" })
    );
    await page.evaluate(
      async ({ id, sessions }) => {
        for (const session of sessions) {
          await window.electron.msp.library.addPlaySession({
            gameId: id,
            date: session.date,
            seconds: session.seconds,
          });
        }
      },
      { id: alpha.id, sessions: fixture }
    );

    await page.click('[data-nav-path="/playtime"]');
    await page.waitForSelector('[data-testid="playtime-page"]', { timeout: 20000 });
    await page.waitForSelector('[data-testid="pt-total"]', { timeout: 20000 });

    // tabs: Overview is the default, Timeline lives inside Playtime and shows the event feed
    assert.equal(
      await page.locator('[data-testid="pt-tab-overview"]').getAttribute("aria-pressed"),
      "true",
      "overview tab starts active"
    );
    await page.locator('[data-testid="pt-tab-timeline"]').click();
    await page.waitForSelector('[data-testid="timeline-panel"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="tl-bar"]', { timeout: 10000 });
    assert.match(page.url(), /tab=timeline/, "the timeline tab is mirrored in the URL");
    await page.locator('[data-testid="pt-tab-overview"]').click();
    await page.waitForSelector('[data-testid="pt-overview"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="pt-total"]', { timeout: 10000 });
    assert.ok(!page.url().includes("tab="), "overview keeps the URL clean");

    // section jump bar: the overview map — five anchors, clicking scrolls and moves the pill.
    // A spacer keeps the page scrollable for the whole block: a tiled half-screen test window is
    // tall enough to fit the entire overview, and a page that fits never scrolls.
    await page.evaluate(() => {
      const spacer = document.createElement("div");
      spacer.id = "pt-smoke-spacer";
      spacer.style.height = "1200px";
      // child of the page (not a section): survives the overview → drill-in → overview swap
      document.querySelector(".pt-page").appendChild(spacer);
    });
    assert.equal(
      await page.locator('[data-testid="pt-secnav"] .pt-secnav-btn').count(),
      5,
      "five section anchors"
    );
    assert.match(
      await page.locator('[data-testid="pt-secnav-summary"]').getAttribute("class"),
      /\bon\b/,
      "summary is active at the top"
    );
    await page.locator('[data-testid="pt-secnav-year"]').click();
    await page.waitForFunction(
      () =>
        /\bon\b/.test(
          document.querySelector('[data-testid="pt-secnav-year"]')?.className || ""
        ),
      null,
      { timeout: 6000 }
    );
    // jumping lands the section head just under the strip and the pill stays on the target
    await page.locator('[data-testid="pt-secnav-breakdown"]').click();
    await page.waitForFunction(
      () => {
        const nav = document.querySelector(".pt-secnav");
        const sec = document.querySelector("#pt-sec-breakdown");
        const btn = document.querySelector('[data-testid="pt-secnav-breakdown"]');
        if (!nav || !sec || !btn) return false;
        const gap = Math.round(
          sec.getBoundingClientRect().top - nav.getBoundingClientRect().bottom
        );
        return gap >= 19 && gap <= 21 && /\bon\b/.test(btn.className);
      },
      null,
      { timeout: 4000 }
    );
    assert.match(
      await page.locator('[data-testid="pt-secnav-breakdown"]').getAttribute("class"),
      /\bon\b/,
      "the pill stays on the section it jumped to"
    );
    await page.locator('[data-testid="pt-secnav-summary"]').click();
    await page.waitForFunction(
      () =>
        /\bon\b/.test(
          document.querySelector('[data-testid="pt-secnav-summary"]')?.className || ""
        ) && document.querySelector(".content").scrollTop === 0,
      null,
      { timeout: 6000 }
    );
    // the strip sticks flush under the topbar once scrolled (sticky offsets sit below .content's
    // padding, so the offset is written from that padding — this pins the geometry)
    await page.evaluate(() => {
      document.querySelector(".content").scrollTop = 600;
    });
    const stickyDelta = () =>
      page.evaluate(() => {
        const scroller = document.querySelector(".content");
        const nav = document.querySelector(".pt-secnav");
        if (!scroller || !nav) return null;
        return Math.round(
          nav.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        );
      });
    await page.waitForFunction(
      () => {
        const scroller = document.querySelector(".content");
        const nav = document.querySelector(".pt-secnav");
        if (!scroller || !nav) return false;
        return (
          Math.abs(
            Math.round(
              nav.getBoundingClientRect().top - scroller.getBoundingClientRect().top
            )
          ) <= 1
        );
      },
      null,
      { timeout: 4000 }
    );
    const stuck = await page.evaluate(() => {
      const nav = document.querySelector(".pt-secnav");
      if (!nav) return null;
      return {
        height: Math.round(nav.getBoundingClientRect().height),
        text: nav.innerText.replace(/\s+/g, " ").trim(),
      };
    });
    const delta = await stickyDelta();
    assert.ok(
      delta !== null && Math.abs(delta) <= 1,
      "section strip sticks flush under the topbar"
    );
    assert.ok(stuck, "the section strip is in the DOM");
    assert.ok(stuck.height >= 30, "the stuck strip is fully visible, not clipped");
    assert.equal(
      stuck.text,
      "Summary Activity Breakdown Games Year in review",
      "every section anchor is visible while stuck"
    );
    await page.evaluate(() => {
      document.querySelector(".content").scrollTop = 0;
    });
    await page.waitForFunction(
      () =>
        /\bon\b/.test(
          document.querySelector('[data-testid="pt-secnav-summary"]')?.className || ""
        ),
      null,
      { timeout: 4000 }
    );

    // KPI tiles
    assert.equal(
      await text('[data-testid="pt-total"]'),
      "1h 35m",
      "total = imported + recorded"
    );
    assert.equal(
      await text('[data-testid="pt-played"]'),
      "1",
      "only games with playtime count"
    );
    assert.equal(
      await text('[data-testid="pt-launches"]'),
      "3",
      "three recorded launches"
    );
    assert.equal(
      await text('[data-testid="pt-session-count"]'),
      "3",
      "sessions recorded tile"
    );
    assert.equal(
      await text('[data-testid="pt-top"]'),
      "Playtime Alpha",
      "most played game"
    );
    assert.match(
      await text('[data-testid="pt-imported"]'),
      /1h imported/,
      "imported remainder is called out"
    );
    assert.match(await text('[data-testid="pt-last-session"]'), /Last recorded session/);

    // heatmap: 53 weeks of cells, exactly three active days, best day is today's 20m
    assert.equal(
      await page
        .locator('[data-testid="pt-heatmap"] .pt-heat-grid .pt-heat-cell')
        .count(),
      53 * 7,
      "53-week calendar grid"
    );
    const activeDays = await page
      .locator(
        '[data-testid="pt-heatmap"] .pt-heat-cell[data-seconds]:not([data-seconds="0"])'
      )
      .count();
    assert.equal(activeDays, 3, "three active days in the heatmap");
    assert.match(
      await page.locator(".pt-heat-best").innerText(),
      /20m/,
      "best day shows the 20m session day"
    );

    // session stats + histogram
    assert.match(
      await text('[data-testid="pt-session-stats"]'),
      /Average session 12m/,
      "average = 35m / 3"
    );
    assert.match(
      await text('[data-testid="pt-session-stats"]'),
      /Longest streak 2 days/,
      "today + yesterday are consecutive"
    );
    assert.equal(
      await page.locator('[data-testid="pt-session-lengths"] .pt-hist-col').count(),
      7,
      "seven length buckets"
    );
    assert.match(
      await text('[data-testid="pt-session-stats"] .pt-hist-col:nth-child(3)'),
      /^2 5-15m$/,
      "two sessions land in 5-15m"
    );

    // breakdown: one card with a dimension switcher (Store | Genre | Play style)
    assert.equal(
      await page.locator('[data-testid="pt-breakdown"] .pt-tab').count(),
      3,
      "three breakdown dimensions"
    );
    assert.match(
      await text('[data-testid="pt-by-store"]'),
      /Steam 1h 35m 100%/,
      "all playtime is on Steam"
    );
    assert.equal(
      (await text('[data-testid="pt-break-meta"]')).trim(),
      "1h 35m across 1 store",
      "breakdown meta names the dimension"
    );
    await page.locator('[data-testid="pt-break-genre"]').click();
    await page.waitForSelector('[data-testid="pt-by-genre"]', { timeout: 5000 });
    assert.match(
      await text('[data-testid="pt-by-genre"]'),
      /Shooter 1h 35m 100%/,
      "Playable category buckets as a genre"
    );
    assert.equal(
      await page.locator('[data-testid="pt-break-genre"]').getAttribute("aria-pressed"),
      "true",
      "switcher marks the picked dimension"
    );
    assert.equal(
      await page.locator('[data-testid="pt-break-store"]').getAttribute("aria-pressed"),
      "false"
    );
    await page.locator('[data-testid="pt-break-store"]').click();
    await page.waitForSelector('[data-testid="pt-by-store"]', { timeout: 5000 });

    // most played row carries time, share and last played
    assert.equal(
      await page.locator('[data-testid="pt-row-0"] .pt-name').innerText(),
      "Playtime Alpha"
    );
    assert.match(await text('[data-testid="pt-row-0"]'), /1h 35m/, "row time");
    assert.match(await text('[data-testid="pt-row-0"]'), /100%/, "row share of total");

    // recent sessions: preview of 10 rows, grouped by local day
    assert.equal(
      await page.locator('[data-testid="pt-session-row"]').count(),
      3,
      "three session rows in the preview"
    );
    assert.equal(
      await page.locator('[data-testid="pt-sess-group"]').count(),
      3,
      "one group per played day"
    );
    assert.match(
      await page.locator(".pt-sess-head").first().innerText(),
      /1 session · 20m/,
      "today's group totals 20m"
    );
    // the sessions card ends with a jump to the Timeline tab inside Playtime
    await page.locator('[data-testid="pt-sessions-timeline"]').click();
    await page.waitForSelector('[data-testid="timeline-panel"]', { timeout: 10000 });
    await page.locator('[data-testid="pt-tab-overview"]').click();
    await page.waitForSelector('[data-testid="pt-overview"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="pt-total"]', { timeout: 10000 });
    assert.ok(
      !page.url().includes("tab="),
      "coming back from the timeline lands on the overview"
    );

    // year recap reflects the recorded time inside the current calendar year only
    await page.waitForSelector('[data-testid="yr-hours"]', { timeout: 15000 });
    assert.equal(
      await text('[data-testid="yr-hours"]'),
      formatPlaytime(yearSeconds),
      "year recap counts recorded sessions only"
    );
    assert.equal(await text('[data-testid="yr-games"]'), "1");
    assert.match(
      await text('[data-testid="yr-imported"]'),
      /Imported history \(1h\)/,
      "imported time is footnoted"
    );

    // ---- toggles: more than 8 sessions (one day split by the preview) and more than 10 games
    await page.evaluate(
      async ({ id, today, yesterday }) => {
        for (let i = 0; i < 3; i += 1) {
          await window.electron.msp.library.addPlaySession({
            gameId: id,
            date: today,
            seconds: 60,
          });
        }
        for (let i = 0; i < 5; i += 1) {
          await window.electron.msp.library.addPlaySession({
            gameId: id,
            date: yesterday,
            seconds: 60,
          });
        }
        for (let i = 0; i < 10; i += 1) {
          await window.electron.msp.library.create({
            name: `Filler ${i + 1}`,
            platform: "PC",
            playtimeSeconds: 600,
          });
        }
      },
      { id: alpha.id, today: daysAgo(0), yesterday: daysAgo(1) }
    );
    await page.reload();
    await page.waitForSelector('[data-testid="pt-session-row"]', { timeout: 20000 });
    assert.equal(
      await page.locator('[data-testid="pt-session-row"]').count(),
      10,
      "the preview stops at 10 session rows"
    );
    const splitDay = page.locator('[data-testid="pt-sess-group"]').nth(1);
    assert.match(
      await splitDay.locator(".pt-sess-head").innerText(),
      /6 sessions · 15m/,
      "a day split by the preview keeps its full daily total"
    );
    const sessionsToggle = page.locator('[data-testid="pt-sessions-toggle"]');
    assert.match(
      await sessionsToggle.innerText(),
      /Show all 11/,
      "toggle is offered even with fewer than 20 sessions"
    );
    await sessionsToggle.click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="pt-session-row"]').length === 11,
      null,
      { timeout: 15000 }
    );
    assert.match(await sessionsToggle.innerText(), /Show recent/);
    assert.equal(
      await page.locator('[data-testid="pt-row-0"]').count(),
      1,
      "ranking still renders"
    );
    await page.locator('[data-testid="pt-games-toggle"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="pt-games"] .pt-row').length === 11,
      null,
      { timeout: 6000 }
    );
    assert.match(
      await page.locator('[data-testid="pt-games-toggle"]').innerText(),
      /Show top 10/
    );

    // ---- tooltips: hovering a chart mark names the day/period plus playtime and sessions
    // The tooltip hides on scroll, so bring the mark into view and let the scroll settle first.
    const hoverTip = async selector => {
      const target = page.locator(selector).first();
      // centre the target: the sticky section strip sits at the top edge and would cover it
      await target.evaluate(el => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(300);
      let tip = null;
      let probe = null;
      for (let attempt = 0; attempt < 3 && tip === null; attempt += 1) {
        await target.hover();
        try {
          await page.waitForSelector('[data-testid="chart-tip"]', { timeout: 1500 });
          tip = await page.locator('[data-testid="chart-tip"]').innerText();
        } catch {
          probe = await target.evaluate(el => {
            const r = el.getBoundingClientRect();
            const x = Math.round(r.left + r.width / 2);
            const y = Math.round(r.top + r.height / 2);
            const hit = document.elementFromPoint(x, y);
            return {
              x,
              y,
              hit: hit ? hit.className.toString().slice(0, 80) : null,
              tip: el.getAttribute("data-tip"),
            };
          });
          await page.mouse.move(5 + attempt * 7, 5);
          await page.waitForTimeout(180);
        }
      }
      assert.ok(tip !== null, `tooltip appears for ${selector} ${JSON.stringify(probe)}`);
      await page.mouse.move(4, 4);
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="chart-tip"]'),
        null,
        { timeout: 4000 }
      );
      return tip;
    };
    assert.match(
      await hoverTip('[data-testid="pt-heatmap"] .pt-heat-cell:not(.l0)'),
      /· \d+ sessions?/,
      "heatmap cell tooltip shows playtime and sessions"
    );
    assert.match(
      await hoverTip('[data-testid="pt-session-lengths"] .pt-hist-col:not(.is-zero)'),
      /^(<1m|\d+-\d+m|\d+-\d+h|\d+h\+)\s+\d+ sessions?$/,
      "histogram column tooltip shows its bucket label and count"
    );
    assert.match(
      await hoverTip('[data-testid="pt-session-row"] .pt-session-time'),
      /\d{1,2}[:.]\d{2}.*[–-].*\d{1,2}[:.]\d{2}/,
      "session tooltip shows the start–end window"
    );

    // ---- filters: installation, store, genre, play style and name
    const deltaId = await page.evaluate(async today => {
      const delta = await window.electron.msp.library.create({
        name: "Playtime Delta",
        platform: "PC",
        playtimeSeconds: 900,
        categories: ["Store: 📦Other📦", "Playable: 🤝Local"],
      });
      await window.electron.msp.library.addPlaySession({
        gameId: delta.id,
        date: today,
        seconds: 300,
      });
      return delta.id;
    }, daysAgo(0));
    // owned-but-not-installed: an external entry with installed = 0 is what a store import writes
    const rawDb = new DatabaseSync(
      path.join(dataDir, "MySweetLauncher", "mysweetlauncher.db")
    );
    try {
      rawDb.exec("PRAGMA busy_timeout = 5000");
      rawDb
        .prepare(
          "INSERT INTO external_entries (game_id, source, external_id, installed, first_seen_at, last_seen_at) VALUES (?, 'steam', ?, 0, datetime('now'), datetime('now'))"
        )
        .run(deltaId, "e2e-delta");
    } finally {
      rawDb.close();
    }
    await page.reload();
    await page.waitForSelector('[data-testid="pt-filters"]', { timeout: 20000 });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="pt-row-0"]'),
      null,
      { timeout: 15000 }
    );
    assert.equal(
      await text('[data-testid="pt-played"]'),
      "12",
      "ten fillers + Alpha + Delta have playtime"
    );

    const summaryText = () =>
      page.evaluate(
        () => document.querySelector('[data-testid="pt-filter-summary"]')?.innerText || ""
      );
    const waitPlayed = expected =>
      page.waitForFunction(
        exp =>
          (
            document.querySelector('[data-testid="pt-played"]')?.innerText || ""
          ).trim() === exp,
        expected,
        { timeout: 8000 }
      );
    const waitSummary = async expected => {
      await page.waitForFunction(
        exp =>
          (
            document.querySelector('[data-testid="pt-filter-summary"]')?.innerText || ""
          ).includes(exp),
        expected,
        { timeout: 8000 }
      );
    };

    // installation
    await page.locator('[data-testid="pt-filter-installed-missing"]').click();
    await waitSummary("Showing 1 of 12 played games");
    assert.equal(
      (await page.locator('[data-testid="pt-chip-installed"]').innerText()).trim(),
      "Not installed",
      "an active filter shows as a removable chip"
    );
    assert.match(await summaryText(), /20m/, "summary shows the filtered playtime");
    assert.equal(await text('[data-testid="pt-played"]'), "1");
    assert.equal(
      await page.locator('[data-testid="pt-row-0"] .pt-name').innerText(),
      "Playtime Delta"
    );
    await pickSelect(page, "pt-filter-store", "Other");
    await waitSummary("Showing 1 of 12 played games");
    await pickSelect(page, "pt-filter-store", "All stores");
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="pt-filter-store"]')
          ?.innerText.includes("All stores"),
      null,
      { timeout: 4000 }
    );
    assert.match(
      await summaryText(),
      /Showing 1 of 12 played games/,
      "the install filter still holds after clearing the store"
    );
    await page.locator('[data-testid="pt-filter-installed-all"]').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="pt-filter-summary"]'),
      null,
      { timeout: 8000 }
    );
    await waitPlayed("12");

    // store alone: only Delta is on Other, and the store breakdown follows the filter
    await pickSelect(page, "pt-filter-store", "Other");
    await waitSummary("Showing 1 of 12 played games");
    assert.match(
      await text('[data-testid="pt-by-store"]'),
      /Other 20m 100%/,
      "breakdown follows the filter"
    );
    assert.equal(
      (await page.locator('[data-testid="pt-chip-store"]').innerText()).trim(),
      "Store: Other",
      "the store filter gets its own chip"
    );
    // contradiction → empty state, and its Clear button resets every filter
    await pickSelect(page, "pt-filter-genre", "Shooter");
    await page.waitForSelector('[data-testid="pt-filter-empty"]', { timeout: 8000 });
    assert.match(
      await text('[data-testid="pt-filter-empty"]'),
      /No games match these filters/
    );
    await page.locator('[data-testid="pt-filter-empty-clear"]').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="pt-filter-summary"]'),
      null,
      { timeout: 8000 }
    );
    await waitPlayed("12");
    await pickSelect(page, "pt-filter-store", "Other");
    await page.locator('[data-testid="pt-filter-q"]').fill("zzz-no-match-zzz");
    await page.waitForSelector('[data-testid="pt-filter-empty"]', { timeout: 8000 });
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
      "pt-filter-q",
      "typing into an empty filter result keeps keyboard focus on the search input"
    );
    await page.locator('[data-testid="pt-filter-empty-clear"]').click();
    await waitPlayed("12");
    assert.match(
      await page.locator('[data-testid="pt-filter-store"]').innerText(),
      /All stores/,
      "clear resets the selects"
    );

    // play style, then name, then genre
    await pickSelect(page, "pt-filter-style", "Local");
    await waitSummary("Showing 1 of 12 played games");
    assert.equal(
      await page.locator('[data-testid="pt-row-0"] .pt-name').innerText(),
      "Playtime Delta"
    );
    // removing the chip clears only that one filter
    assert.equal(
      (await page.locator('[data-testid="pt-chip-style"]').innerText()).trim(),
      "Play style: Local"
    );
    await page.locator('[data-testid="pt-chip-style"]').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="pt-filter-summary"]'),
      null,
      { timeout: 8000 }
    );
    assert.match(
      await page.locator('[data-testid="pt-filter-style"]').innerText(),
      /All play styles/,
      "the chip reset its select"
    );
    assert.equal(
      await page.locator('[data-testid="pt-filter-chips"]').count(),
      0,
      "the chip row goes away with the last filter"
    );
    await pickSelect(page, "pt-filter-style", "Local");
    await waitSummary("Showing 1 of 12 played games");
    await page.locator('[data-testid="pt-filter-clear"]').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="pt-filter-summary"]'),
      null,
      { timeout: 8000 }
    );
    await page.locator('[data-testid="pt-filter-q"]').fill("Delta");
    await waitSummary("Showing 1 of 12 played games");
    assert.equal(
      await page.locator('[data-testid="pt-row-0"] .pt-name').innerText(),
      "Playtime Delta"
    );
    await page.locator('[data-testid="pt-filter-clear"]').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="pt-filter-summary"]'),
      null,
      { timeout: 8000 }
    );
    assert.equal(
      await page.locator('[data-testid="pt-filter-q"]').inputValue(),
      "",
      "clear empties the name box"
    );
    await pickSelect(page, "pt-filter-genre", "Shooter");
    await waitSummary("Showing 1 of 12 played games");
    assert.equal(
      await page.locator('[data-testid="pt-row-0"] .pt-name').innerText(),
      "Playtime Alpha"
    );
    await page.waitForFunction(
      () => document.querySelector('[data-testid="yr-games"]')?.innerText.trim() === "1",
      null,
      { timeout: 8000 }
    );

    // ---- game activity drill-in: clicking a game in Playtime opens its per-game month view
    // Alpha now holds 11 sessions: today 1,380s / 4, yesterday 900s / 6, three days ago 300s / 1.
    // A run across New Year can split those days over two months, so the expectations follow the
    // fixture's own local dates.
    const todayKey = daysAgo(0);
    const monthOf = key => key.slice(0, 7);
    const monthKeys = [
      ...new Set([daysAgo(0), daysAgo(1), daysAgo(3)].map(monthOf)),
    ].sort();
    const latestKey = monthKeys[monthKeys.length - 1];
    const latestSeconds =
      (monthOf(todayKey) === latestKey ? 1380 : 0) +
      (monthOf(daysAgo(1)) === latestKey ? 900 : 0) +
      (monthOf(daysAgo(3)) === latestKey ? 300 : 0);
    const latestSessions =
      (monthOf(todayKey) === latestKey ? 4 : 0) +
      (monthOf(daysAgo(1)) === latestKey ? 6 : 0) +
      (monthOf(daysAgo(3)) === latestKey ? 1 : 0);
    const latestDays =
      (monthOf(todayKey) === latestKey ? 1 : 0) +
      (monthOf(daysAgo(1)) === latestKey ? 1 : 0) +
      (monthOf(daysAgo(3)) === latestKey ? 1 : 0);
    const latestTitle = monthTitle(latestKey);

    // opening a game starts the drill-in at the top; coming back restores the overview's spot.
    // The reloads above dropped the first spacer, so this block adds its own to be scrollable.
    await page.evaluate(() => {
      if (!document.querySelector("#pt-smoke-spacer")) {
        const spacer = document.createElement("div");
        spacer.id = "pt-smoke-spacer";
        spacer.style.height = "1200px";
        document.querySelector(".pt-page").appendChild(spacer);
      }
      document.querySelector(".content").scrollTop = 700;
    });
    await page.waitForTimeout(150);
    const beforeDrill = await page.evaluate(() =>
      Math.round(document.querySelector(".content").scrollTop)
    );
    assert.ok(
      beforeDrill > 600,
      `the overview is scrolled before opening a game (${beforeDrill})`
    );
    await page.evaluate(() => document.querySelector('[data-testid="pt-row-0"]').click());
    await page.waitForSelector('[data-testid="pt-game-activity"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="ga-day-chart"]', { timeout: 10000 });
    assert.equal(
      await page.evaluate(() => Math.round(document.querySelector(".content").scrollTop)),
      0,
      "the drill-in starts at the top"
    );
    assert.match(page.url(), /game=/, "the open game is mirrored in the URL");
    assert.equal(
      await text('[data-testid="ga-name"]'),
      "Playtime Alpha",
      "the drill-in names the game"
    );
    assert.match(
      await text('[data-testid="ga-sub"]'),
      /1h 43m all time · 11 sessions tracked/,
      "header summarises all-time play"
    );
    assert.match(
      await text('[data-testid="ga-imported"]'),
      /1h imported/,
      "imported remainder is still called out"
    );
    assert.equal(
      await text('[data-testid="ga-month"]'),
      latestTitle,
      "opens on the latest month with play"
    );
    assert.equal(
      await text('[data-testid="ga-month-total"]'),
      `${formatPlaytime(latestSeconds)} · ${latestSessions} ${latestSessions === 1 ? "session" : "sessions"}`
    );
    assert.equal(
      await page.locator('[data-testid="ga-session"]').count(),
      latestSessions,
      "one row per session in the month"
    );
    assert.equal(
      await text('[data-testid="ga-active-days"]'),
      String(latestDays),
      "days played in the month"
    );
    assert.equal(
      await text('[data-testid="ga-total-sessions"]'),
      "11",
      "all-time sessions"
    );
    assert.equal(
      await text('[data-testid="ga-average"]'),
      formatPlaytime(Math.round(latestSeconds / latestSessions))
    );
    assert.equal(
      await page.locator('[data-testid="ga-day-chart"] .ga-col').count(),
      new Date(Number(latestKey.slice(0, 4)), Number(latestKey.slice(5, 7)), 0).getDate(),
      "one bar per calendar day"
    );
    // day-chart tooltip names the day with its playtime and sessions
    assert.match(
      await hoverTip(`[data-testid="ga-day-chart"] .ga-col[data-date="${todayKey}"]`),
      /· 4 sessions?\b/,
      "day bar tooltip"
    );
    if (monthKeys.length > 1) {
      // across a month boundary: the stepper walks back to the earlier month
      const earlier = monthKeys[0];
      const earlierSeconds =
        (monthOf(daysAgo(3)) === earlier ? 300 : 0) +
        (monthOf(daysAgo(1)) === earlier ? 900 : 0) +
        (monthOf(todayKey) === earlier ? 1380 : 0);
      await page.locator('[data-testid="ga-prev"]').click();
      await page.waitForFunction(
        title =>
          (document.querySelector('[data-testid="ga-month"]')?.innerText || "").trim() ===
          title,
        monthTitle(earlier),
        { timeout: 5000 }
      );
      assert.match(
        await text('[data-testid="ga-month-total"]'),
        new RegExp(`^${formatPlaytime(earlierSeconds)}`),
        "stepper shows the earlier month's total"
      );
      assert.equal(
        await page.locator('[data-testid="ga-next"]').isDisabled(),
        false,
        "next re-enables"
      );
      assert.equal(
        await page
          .locator(`[data-testid="ga-strip-${earlier}"]`)
          .getAttribute("class")
          .then(c => /\bis-current\b/.test(c)),
        true,
        "the strip marks the open month"
      );
    } else {
      assert.equal(
        await page.locator('[data-testid="ga-prev"]').count(),
        0,
        "a single played month shows no stepper arrows"
      );
      assert.equal(
        await page.locator('[data-testid="ga-month-strip"]').count(),
        0,
        "a single played month hides the by-month card"
      );
    }
    await page.locator('[data-testid="ga-back"]').click();
    await page.waitForSelector('[data-testid="pt-overview"]', { timeout: 10000 });
    assert.ok(!page.url().includes("game="), "back clears the game param");
    await page.waitForFunction(
      target =>
        Math.abs(Math.round(document.querySelector(".content").scrollTop) - target) <= 2,
      beforeDrill,
      { timeout: 4000 }
    );
    // session rows are drill-in links too
    await page.locator('[data-testid="pt-session-row"] .pt-name').first().click();
    await page.waitForSelector('[data-testid="pt-game-activity"]', { timeout: 10000 });
    assert.equal(
      await text('[data-testid="ga-name"]'),
      "Playtime Alpha",
      "a session row opens the same view"
    );
    await page.locator('[data-testid="ga-back"]').click();
    await page.waitForSelector('[data-testid="pt-overview"]', { timeout: 10000 });

    // nothing overflows the page scroller horizontally
    await page.evaluate(() => document.querySelector("#pt-smoke-spacer")?.remove());
    const overflow = await page.evaluate(() => {
      const scroller = document.querySelector(".content");
      return scroller.scrollWidth - scroller.clientWidth;
    });
    assert.ok(
      overflow <= 1,
      `page must not scroll horizontally (overflow ${overflow}px)`
    );

    assert.deepEqual(errors, [], "no renderer errors");
    console.log(
      "playtime page smoke: PASS — Overview/Timeline tabs, section jump bar, summary split + facts, filter chips, heatmap, session stats/histogram, switchable breakdown, most played, session preview, year recap, chart tooltips, filters, game activity drill-in"
    );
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
