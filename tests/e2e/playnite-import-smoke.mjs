/**
 * MySweetLauncher Playnite import smoke test (Phase 3 exit evidence).
 *
 * Builds a synthetic Playnite backup folder (LiteDB v7 files via the test writer),
 * drives the import dialog end to end in the real Electron app with isolated XDG
 * dirs, checks artwork copies, idempotent re-import, and that the backup is
 * left byte-identical. Fails on any console error / page error.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { openLibraryTools } from "./select.mjs";

const require = createRequire(import.meta.url);
const { writeLiteDb } = require("../helpers/litedb-v7-writer.cjs");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-playnite-"));
const configDir = path.join(workDir, "config");
const dataDir = path.join(workDir, "data");
const backupDir = path.join(workDir, "backup");
const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

const G_PC = "10000000-0000-4000-8000-000000000001";
const G1 = "20000000-0000-4000-8000-000000000001";
const G2 = "20000000-0000-4000-8000-000000000002";
const T1 = "30000000-0000-4000-8000-000000000001";
const C1 = "60000000-0000-4000-8000-000000000001";
const SRC = "70000000-0000-4000-8000-000000000001";
const HK_ID = "0a0a0a0a-1111-4222-8333-444444444444";
const CEL_ID = "0b0b0b0b-1111-4222-8333-444444444444";
const OLD_ID = "0c0c0c0c-1111-4222-8333-444444444444";

function buildBackup() {
  const lib = path.join(backupDir, "library");
  fs.mkdirSync(path.join(lib, "files", HK_ID), { recursive: true });
  const writeDb = (file, collection, docs) =>
    fs.writeFileSync(path.join(lib, file), writeLiteDb(collection, docs));

  writeDb("platforms.db", "Platform", [{ _id: G_PC, Name: "PC (Windows)" }]);
  writeDb("genres.db", "Genre", [
    { _id: G1, Name: "Metroidvania" },
    { _id: G2, Name: "Platformer" },
  ]);
  writeDb("tags.db", "Tag", [{ _id: T1, Name: "favorite" }]);
  writeDb("companies.db", "Company", [{ _id: C1, Name: "Team Cherry" }]);
  writeDb("sources.db", "GameSource", [{ _id: SRC, Name: "Steam" }]);

  const date = new Date("2025-03-22T19:07:32.893Z");
  writeDb("games.db", "Game", [
    {
      _id: HK_ID,
      Name: "Hollow Knight",
      Playtime: 7200,
      PlayCount: 5,
      Favorite: true,
      Hidden: false,
      UserScore: 90,
      ReleaseDate: "2017-2-24",
      CompletionStatus: { _id: "80000000-0000-4000-8000-000000000002", Name: "Playing" },
      PlatformIds: [G_PC],
      GenreIds: [G1],
      TagIds: [T1],
      DeveloperIds: [C1],
      SourceId: SRC,
      InstallDirectory: "Z:\\Games\\Hollow Knight",
      GameActions: [
        { Type: "File", IsPlayAction: true, Path: "Z:\\Games\\Hollow Knight\\hk.exe", Arguments: "" },
      ],
      CoverImage: `${HK_ID}\\cover.png`,
      Added: date,
      Modified: date,
    },
    {
      _id: CEL_ID,
      Name: "Celeste",
      Playtime: 0,
      PlayCount: 0,
      Favorite: false,
      Hidden: false,
      CommunityScore: 100,
      ReleaseDate: "2018-01-25",
      CompletionStatus: { _id: "80000000-0000-4000-8000-000000000005", Name: "Completed" },
      PlatformIds: [G_PC],
      GenreIds: [G2],
      TagIds: [],
      Added: date,
      Modified: date,
    },
    {
      _id: OLD_ID,
      Name: "Old Game",
      Playtime: 60,
      PlayCount: 1,
      Favorite: false,
      Hidden: false,
      CompletionStatus: { _id: "80000000-0000-4000-8000-000000000001", Name: "Played" },
      PlatformIds: [G_PC],
      GenreIds: [],
      TagIds: [],
      Added: date,
      Modified: date,
    },
  ]);
  fs.writeFileSync(path.join(lib, "files", HK_ID, "cover.png"), TINY_PNG);
}

function backupFingerprint(dir) {
  const out = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        out.push(
          `${path.relative(dir, full)}:${crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex")}`
        );
      }
    }
  };
  walk(dir);
  return out.sort();
}

const errors = [];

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
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.locator("h1", { hasText: "Library" }).first().waitFor({ timeout: 60000 });
  return { app, page };
}

async function main() {
  buildBackup();
  const before = backupFingerprint(backupDir);

  const { app, page } = await launch();
  await page.waitForSelector('[data-testid="library-empty"]', { timeout: 15000 });

  // ---- dry run
  await openLibraryTools(page);
  await page.click('[data-testid="lib-import"]');
  await page.waitForSelector('[data-testid="playnite-import"]', { timeout: 5000 });
  await page.fill('[data-testid="pi-path"]', backupDir);
  await page.click('[data-testid="pi-scan"]');
  await page.waitForSelector('[data-testid="pi-report"]', { timeout: 15000 });
  const reportLine = (await page.textContent('[data-testid="pi-report-line"]')).replace(/\s+/g, " ");
  assert.match(reportLine, /3 games in backup/);
  assert.match(reportLine, /3 new/);
  assert.match(await page.textContent('[data-testid="pi-mapped"]'), /Core-field coverage: \d/);
  const reportText = await page.textContent('[data-testid="pi-report"]');
  assert.match(reportText, /Hollow Knight|Name/);
  assert.match(reportText, /Cover/);
  assert.equal(
    await page.locator('[data-testid="game-card"]').count(),
    0,
    "dry run must not import anything"
  );

  // ---- import
  await page.click('[data-testid="pi-import"]');
  await page.waitForSelector('[data-testid="pi-summary"]', { timeout: 30000 });
  const summaryLine = (await page.textContent('[data-testid="pi-summary-line"]')).replace(/\s+/g, " ");
  assert.match(summaryLine, /Imported 3 games/);
  assert.match(summaryLine, /skipped 0/);
  assert.match(summaryLine, /failed 0/);
  await page.click('[data-testid="pi-close"]');
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="game-card"]').length === 3,
    null,
    { timeout: 15000 }
  );
  const names = await page.$$eval('[data-testid="game-card"] .lib-card-name', els =>
    els.map(el => el.textContent.trim())
  );
  assert.deepEqual(names.sort(), ["Celeste", "Hollow Knight", "Old Game"]);

  // the copied cover renders through msp-artwork://
  await page.waitForFunction(
    () => {
      const card = [...document.querySelectorAll('[data-testid="game-card"]')].find(el =>
        el.textContent.includes("Hollow Knight")
      );
      const img = card && card.querySelector("img");
      return Boolean(img && img.complete && img.naturalWidth > 0);
    },
    null,
    { timeout: 10000 }
  );

  // detail page shows imported fields + launch config
  await page.locator('[data-testid="game-card"]', { hasText: "Hollow Knight" }).click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.equal((await page.textContent('[data-testid="detail-status"]')).trim(), "—", "removed Playing status imports as no status");
  assert.equal((await page.textContent('[data-testid="detail-rating"]')).trim(), "4.5 / 5");
  assert.equal((await page.textContent('[data-testid="detail-platform"]')).trim(), "PC (Windows)");
  assert.match(await page.textContent('[data-testid="detail-genres"]'), /Metroidvania/);
  assert.match(await page.textContent('[data-testid="detail-launch-config"]'), /Z:\\Games\\Hollow Knight/);
  await page.click('[data-testid="detail-back"]');
  // a kept status survives the import (regression guard against folding everything away)
  await page.locator('[data-testid="game-card"]', { hasText: "Celeste" }).click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.equal((await page.textContent('[data-testid="detail-status"]')).trim(), "Completed", "Completed survives the import");
  await page.click('[data-testid="detail-back"]');
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="game-card"]').length === 3,
    null,
    { timeout: 15000 }
  );

  // ---- re-import is idempotent
  await openLibraryTools(page);
  await page.click('[data-testid="lib-import"]');
  await page.waitForSelector('[data-testid="playnite-import"]', { timeout: 5000 });
  await page.click('[data-testid="pi-scan"]');
  await page.waitForSelector('[data-testid="pi-report"]', { timeout: 15000 });
  const againLine = (await page.textContent('[data-testid="pi-report-line"]')).replace(/\s+/g, " ");
  assert.match(againLine, /3 already in library/);
  assert.match(againLine, /0 new/);
  await page.click('[data-testid="pi-import"]');
  await page.waitForSelector('[data-testid="pi-summary"]', { timeout: 30000 });
  const againSummary = (await page.textContent('[data-testid="pi-summary-line"]')).replace(/\s+/g, " ");
  assert.match(againSummary, /Imported 0 games/);
  assert.match(againSummary, /skipped 3/);
  await page.click('[data-testid="pi-close"]');
  assert.equal(await page.locator('[data-testid="game-card"]').count(), 3, "no duplicates");

  await app.close();

  assert.deepEqual(backupFingerprint(backupDir), before, "the backup must stay byte-identical");
  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "playnite import smoke: PASS — dry run report, import 3 games + cover, idempotent re-import, backup untouched"
  );
}

main()
  .catch(error => {
    console.error("playnite import smoke: FAIL");
    console.error(error);
    process.exit(1); // live Electron child would otherwise keep node alive
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
