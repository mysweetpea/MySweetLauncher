/**
 * MySweetLauncher Playnite-plugin integrations smoke test (offline, CI-safe).
 *
 * Covers the ported Playnite plugin features end to end without network:
 *  - Playnite extensions importer (achievements cache, HLTB, SystemChecker, Goldberg payload)
 *  - Achievements imported rows + local icons (msp-artwork://ach)
 *  - HLTB tracking line, SystemChecker requirements + Settings "This PC" card
 *  - Related games, hover details card, MindGame picker, installation verify, Year in Review
 *  - Steam live extras (news, players, reviews, trailers) against a local mock service
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";
import { openLibraryTools } from "./select.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-plugins-"));
const home = path.join(workDir, "home");
const backupDir = path.join(workDir, "playnite-backup");
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

const EXTRAS = {
  appid: 367520,
  name: "Hollow Knight",
  news: [
    {
      title: "Silksong update",
      url: "https://store.steampowered.com/news/1",
      source: "Steam News",
      date: 1700000000,
      contents: "A short news blurb.",
    },
  ],
  players: 4321,
  reviews: {
    summary: "Overwhelmingly Positive",
    tooltips: ["97% of the 100,000 user reviews are positive."],
    reviews: [
      {
        author: "HorusZA",
        votedUp: true,
        hours: 39.7,
        posted: "November 5, 2020",
        helpful: 921,
        text: "great game",
      },
    ],
  },
  trailers: [
    {
      name: "Launch Trailer",
      thumbnail: null,
      hls: null,
      mp4: "http://127.0.0.1:9/never.mp4",
      webm: null,
    },
  ],
  igdb: null,
  sources: {
    news: "ok",
    players: "ok",
    reviews: "ok",
    trailers: "ok",
    igdb: "unconfigured",
  },
  fetchedAt: "2026-12-19T22:00:00Z",
};

function startMock() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/game/367520/extras") {
      res.statusCode = 200;
      return res.end(JSON.stringify(EXTRAS));
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ detail: "not found" }));
  });
  return new Promise(resolve =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }))
  );
}

function buildBackup(gameId, gameName) {
  const extData = path.join(backupDir, "ExtensionsData");
  const paDir = path.join(extData, "e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7b");
  fs.mkdirSync(path.join(paDir, "icon_cache", "g-1", "128"), { recursive: true });
  const pa = new DatabaseSync(path.join(paDir, "achievement_cache.db"));
  pa.exec(`
    CREATE TABLE Games (Id INTEGER PRIMARY KEY, ProviderKey TEXT, ProviderGameId TEXT, PlayniteGameId TEXT, GameName TEXT);
    CREATE TABLE AchievementDefinitions (Id INTEGER PRIMARY KEY, GameId INTEGER, ApiName TEXT, DisplayName TEXT, Description TEXT,
      Hidden INTEGER, UnlockedIconPath TEXT, LockedIconPath TEXT, GlobalPercentUnlocked REAL, Points INTEGER,
      Category TEXT, CategoryType TEXT, TrophyType TEXT, IsCapstone INTEGER, Rarity TEXT, ProgressMax REAL);
    CREATE TABLE Users (Id INTEGER PRIMARY KEY, IsCurrentUser INTEGER);
    CREATE TABLE UserGameProgress (Id INTEGER PRIMARY KEY, UserId INTEGER, GameId INTEGER);
    CREATE TABLE UserAchievements (Id INTEGER PRIMARY KEY, UserGameProgressId INTEGER, AchievementDefinitionId INTEGER, Unlocked INTEGER, UnlockTimeUtc TEXT,
      ProgressNum INTEGER, ProgressDenom INTEGER);
  `);
  pa.prepare("INSERT INTO Users VALUES (1, 1)").run();
  pa.prepare("INSERT INTO Games VALUES (1, 'Steam', ?, ?, ?)").run(
    gameId,
    gameId,
    gameName
  );
  pa.prepare(
    "INSERT INTO AchievementDefinitions VALUES (1, 1, 'CHARMED', 'Charmed', 'Acquire your first Charm', 0, ?, '', 76.6, 5, NULL, NULL, NULL, 0, NULL, NULL)"
  ).run("icon_cache\\g-1\\128\\charmed.png");
  pa.prepare(
    "INSERT INTO AchievementDefinitions VALUES (2, 1, 'SECRET', 'Secret Thing', 'Hidden one', 1, '', '', 3.2, NULL, NULL, NULL, NULL, 0, NULL, NULL)"
  ).run();
  pa.prepare("INSERT INTO UserGameProgress VALUES (10, 1, 1)").run();
  pa.prepare(
    "INSERT INTO UserAchievements VALUES (100, 10, 1, 1, '2026-05-24T15:42:24.0000000Z', NULL, NULL)"
  ).run();
  pa.prepare(
    "INSERT INTO UserAchievements VALUES (101, 10, 2, 0, NULL, NULL, NULL)"
  ).run();
  pa.close();
  fs.writeFileSync(path.join(paDir, "icon_cache", "g-1", "128", "charmed.png"), PNG_1PX);

  const hltbDir = path.join(extData, "e08cd51f-9c9a-4ee3-a094-fde03b55492f");
  fs.mkdirSync(hltbDir, { recursive: true });
  fs.writeFileSync(
    path.join(hltbDir, "HltbUserStats.json"),
    JSON.stringify({
      Login: "sweetpea",
      TitlesList: [
        {
          GameName: gameName,
          Platform: "PC",
          CurrentTime: 7200,
          TimeToBeat: 14400,
          RemainingTime: 7200,
          GameStatuses: [],
        },
      ],
    })
  );

  const scDir = path.join(extData, "e248b230-6edf-41ea-a3c3-7861fa267263");
  fs.mkdirSync(path.join(scDir, "SystemChecker"), { recursive: true });
  fs.writeFileSync(
    path.join(scDir, "Configurations.json"),
    JSON.stringify([
      {
        Name: "TEST-PC",
        Os: "Win11",
        Cpu: "AMD Ryzen 7 9700X 8-Core Processor",
        CpuMaxClockSpeed: 3800,
        GpuName: "NVIDIA GeForce RTX 4070 Ti SUPER",
        GpuRam: 4293918720,
        Ram: 34359738368,
        RamUsage: "32 GB",
        CurrentVerticalResolution: 2160,
        CurrentHorizontalResolution: 3840,
      },
    ])
  );
  fs.writeFileSync(
    path.join(scDir, "CpuDataList.json"),
    JSON.stringify([{ Id: "cpu1", Name: "AMD Ryzen 7 9700X", Mark: 36929, Rank: 424 }])
  );
  fs.writeFileSync(
    path.join(scDir, "VideoCardDataList.json"),
    JSON.stringify([
      { Id: "gpu1", Name: "GeForce RTX 4070 Ti SUPER", Mark: 31842, Rank: 16 },
    ])
  );
  fs.writeFileSync(
    path.join(scDir, "SystemChecker", `${gameId}.json`),
    JSON.stringify({
      Id: gameId,
      Name: gameName,
      Items: [
        {
          IsMinimum: true,
          Os: ["10"],
          Cpu: ["Intel Core i3"],
          Gpu: ["GeForce GTX 560"],
          RamUsage: "8 GB",
          StorageUsage: "9 GB",
        },
      ],
    })
  );

  const goldDir = path.join(extData, "a237961d-d688-4be9-9576-fb635547f854", "Goldberg");
  fs.mkdirSync(goldDir, { recursive: true });
  fs.writeFileSync(path.join(goldDir, "ColdClientLoader.ini"), "[SteamClient]\n");
}

const errors = [];
let appRef = null;

async function main() {
  fs.mkdirSync(home, { recursive: true });
  const { server, port } = await startMock();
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
  const app = await electron.launch({
    args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"],
    cwd: appRoot,
    env,
    timeout: 90000,
  });
  appRef = app;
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
    (await page.textContent(selector)).replace(/\s+/g, " ").trim();
  const go = async hash =>
    page.evaluate(value => {
      window.location.hash = value;
    }, hash);
  await page.waitForFunction(
    () => Boolean(window.electron?.msp?.playnite?.importExtensions),
    null,
    { timeout: 20000 }
  );
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  await page.evaluate(
    url => localStorage.setItem("msp:servicesUrl", url),
    `http://127.0.0.1:${port}`
  );

  // ---------- library fixture: two related games (one linked to Steam), one unrelated
  const hk = await page.evaluate(() =>
    window.electron.msp.library.create({
      name: "Hollow Knight",
      series: "Hollow Knight Saga",
      developer: "Team Cherry",
      platform: "PC",
      links: [
        {
          kind: "community",
          url: "https://steamcommunity.com/app/367520",
          label: "Community Hub",
        },
      ],
    })
  );
  await page.evaluate(() =>
    window.electron.msp.library.create({
      name: "Hollow Knight: Silksong",
      series: "Hollow Knight Saga",
      developer: "Team Cherry",
      platform: "PC",
    })
  );
  await page.evaluate(() =>
    window.electron.msp.library.create({ name: "Unlinked Game", platform: "PC" })
  );

  // ---------- extension importer (achievements cache, HLTB, SystemChecker, Goldberg)
  buildBackup(hk.id, "Hollow Knight");
  const scan = await page.evaluate(
    dir => window.electron.msp.playnite.scanExtensions(dir),
    backupDir
  );
  assert.equal(scan.achievements.matchedGames, 1);
  assert.equal(scan.achievements.definitions, 2);
  assert.equal(scan.achievements.unlocked, 1);
  assert.equal(scan.hltb.titles, 1);
  assert.equal(scan.systemChecker.requirementsNonEmpty, 1);

  const report = await page.evaluate(
    dir => window.electron.msp.playnite.importExtensions(dir),
    backupDir
  );
  assert.equal(report.achievements.definitions, 2);
  assert.equal(report.achievements.unlocks, 1);
  assert.equal(report.achievements.iconsCopied, 1);
  assert.equal(report.hltb.titles, 1);
  assert.equal(report.systemChecker.requirements, 1);
  assert.equal(report.goldberg.files, 1);
  assert.ok(
    fs.existsSync(
      path.join(home, ".local/share/MySweetLauncher/goldberg/ColdClientLoader.ini")
    )
  );

  // ---------- library: hover details card + MindGame + installation verify
  await go("#/library/classic");
  await page.waitForSelector('[data-testid="game-card"]', { timeout: 15000 });
  await page.hover('[data-testid="game-card"]');
  await page.waitForSelector('[data-testid="lib-hover"]', { timeout: 5000 });
  assert.match(
    await text('[data-testid="lib-hover"]'),
    /PC/,
    "hover card shows the platform chip"
  );
  await page.mouse.move(5, 5);
  await page.waitForSelector('[data-testid="lib-hover"]', {
    state: "detached",
    timeout: 5000,
  });

  await openLibraryTools(page);
  await page.click('[data-testid="lib-mindgame"]');
  await page.waitForSelector('[data-testid="mindgame-modal"]', { timeout: 5000 });
  await page.click('[data-testid="mg-pick"]');
  await page.waitForSelector('[data-testid="mg-result"]', { timeout: 5000 });
  assert.ok((await text('[data-testid="mg-name"]')).length > 0);
  await page.click('[data-testid="mg-close"]');

  await openLibraryTools(page);
  await page.click('[data-testid="lib-verify"]');
  await page.waitForSelector('[data-testid="lib-verify-result"]', { timeout: 10000 });
  assert.match(await text('[data-testid="lib-verify-result"]'), /Checked 0 launch paths/);

  // ---------- detail: imported achievements (with local icon), HLTB, requirements, related, Steam extras
  await go(`#/library/${hk.id}`);
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="ach-row"]', { timeout: 10000 });
  assert.equal((await text('[data-testid="ach-count"]')).trim(), "1 / 2 unlocked · 50%");
  await page.waitForSelector(
    '[data-testid="detail-achievements"] [data-testid="goldberg-card"]',
    { timeout: 10000 }
  );
  const classicOrder = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="detail-achievements"]');
    const sec = root?.querySelector('[data-testid="ach-section"]');
    const card = root?.querySelector('[data-testid="goldberg-card"]');
    return Boolean(
      sec && card && sec.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
  assert.equal(
    classicOrder,
    true,
    "classic detail renders the checklist above any emulator tracking card"
  );
  assert.match(
    (await text('[data-testid="ach-row-name"]')).trim(),
    /^Charmed/,
    "achievement row shows the name (points badge may follow)"
  );
  const iconOk = await page
    .waitForFunction(
      () => {
        const img = document.querySelector('[data-testid="ach-row"] img.ach-icon');
        return img && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 8000 }
    )
    .then(() => true)
    .catch(() => false);
  assert.equal(iconOk, true, "imported achievement icon served via msp-artwork://ach");

  await page.waitForSelector('[data-testid="hltb-line"]', { timeout: 8000 });
  assert.match(
    await text('[data-testid="hltb-line"]'),
    /played 2\.0h · to beat 4\.0h · 2\.0h left/
  );
  await page.waitForSelector('[data-testid="req-item"]', { timeout: 8000 });
  assert.match(await text('[data-testid="req-list"]'), /Intel Core i3/);
  await page.waitForSelector('[data-testid="detail-related-item"]', { timeout: 8000 });
  assert.match(await text('[data-testid="detail-related"]'), /Silksong/);

  await page.waitForSelector('[data-testid="steam-extras"]', { timeout: 10000 });
  assert.match(await text('[data-testid="se-players"]'), /4,321 players in-game now/);
  assert.match(
    await text('[data-testid="se-review-summary"]'),
    /Overwhelmingly Positive/
  );
  assert.match(await text('[data-testid="se-news-item"]'), /Silksong update/);
  await page.click('[data-testid="se-trailer"]');
  await page.waitForSelector('[data-testid="se-modal"]', { timeout: 5000 });
  await page.click('[data-testid="se-modal-close"]');
  await page.waitForSelector('[data-testid="se-modal"]', {
    state: "detached",
    timeout: 5000,
  });

  // unlinked game: no Steam live section
  const unlinked = await page.evaluate(() =>
    window.electron.msp.library.list({ q: "Unlinked" })
  );
  await go(`#/library/${unlinked[0].id}`);
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 15000 });
  await page.waitForTimeout(400);
  assert.equal(
    await page.locator('[data-testid="detail-steam"]').count(),
    0,
    "no Steam section without a Steam link"
  );

  // ---------- settings: This PC card (Settings → About)
  await go("#/settings");
  await page.click('[data-testid="set-tab-about"]');
  await page.waitForSelector('[data-testid="settings-this-pc"]', { timeout: 10000 });
  assert.match(await text('[data-testid="settings-this-pc"]'), /AMD Ryzen 7 9700X/);

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "plugins smoke: PASS — extensions import (achievements+icons, HLTB, SystemChecker, Goldberg), hover card, MindGame, verify, related, Steam extras + trailer modal, This PC"
  );
  try {
    await app.evaluate(({ app: electronApp }) =>
      setTimeout(() => electronApp.quit(), 30)
    );
  } catch {}
  server.close();
  server.closeAllConnections?.();
  await new Promise(resolve => setTimeout(resolve, 900));
  fs.rmSync(workDir, { recursive: true, force: true });
  process.exit(0);
}

main()
  .catch(async error => {
    console.error("plugins smoke: FAIL");
    console.error(error);
    if (appRef) {
      try {
        await appRef.evaluate(({ app }) => setTimeout(() => app.quit(), 30));
      } catch {}
    }
    process.exit(1); // live Electron child would otherwise keep node alive
    setTimeout(() => process.exit(1), 400).unref();
  })
  .finally(() => {
    setTimeout(() => fs.rmSync(workDir, { recursive: true, force: true }), 800).unref();
  });
