/**
 * MySweetLauncher library importers smoke test (Phase 5 exit evidence).
 *
 * Runs the real app against a fixture HOME (Steam library + Heroic Epic/GOG +
 * a drm-free folder root) with isolated XDG dirs:
 *  - Steam scan/import (support content skipped), Heroic scan/import, folder scan/import
 *  - rescan is idempotent; the GOG Linux import is launched through the native runner
 *  - Epic import carries a proton launch config
 *  - a vanished game is flagged Missing on rescan and restored when it returns
 * Fails on any console error / page error.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { openLibraryTools } from "./select.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-import-"));
const home = path.join(workDir, "home");
const env = {
  ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1",
  HOME: home,
  XDG_CONFIG_HOME: path.join(home, ".config"),
  XDG_DATA_HOME: path.join(home, ".local", "share"),
  XDG_CACHE_HOME: path.join(home, ".cache"),
};
delete env.ELECTRON_RUN_AS_NODE;

function writeFile(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mode) fs.chmodSync(file, mode);
}

function makeFixtures() {
  // --- Steam: one installed game + support content that must be skipped
  const steam = path.join(home, ".local", "share", "Steam");
  const apps = path.join(steam, "steamapps");
  writeFile(
    path.join(steam, "config", "libraryfolders.vdf"),
    `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${steam}"\n\t}\n}\n`
  );
  writeFile(
    path.join(apps, "appmanifest_291550.acf"),
    `"AppState"\n{\n\t"appid"\t\t"291550"\n\t"name"\t\t"Brawlhalla"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Brawlhalla"\n\t"SizeOnDisk"\t\t"1593577385"\n\t"LastPlayed"\t\t"1700000000"\n}\n`
  );
  writeFile(
    path.join(apps, "appmanifest_228980.acf"),
    `"AppState"\n{\n\t"appid"\t\t"228980"\n\t"name"\t\t"Steamworks Common Redistributables"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Redist"\n}\n`
  );
  writeFile(path.join(apps, "common", "Brawlhalla", "Brawlhalla.exe"), "MZ");

  // --- Heroic: 1 Epic (Windows), 1 GOG Windows, 1 GOG Linux (launchable stub)
  const heroic = path.join(home, ".config", "heroic");
  const epicDir = path.join(home, "Games", "EpicSample");
  const gogWinDir = path.join(home, "Games", "GOGWin");
  const gogLinDir = path.join(home, "Games", "GOGSample");
  writeFile(path.join(epicDir, "EpicSample.exe"), "MZ");
  writeFile(path.join(gogWinDir, "gogwin.exe"), "MZ");
  writeFile(
    path.join(gogLinDir, "start.sh"),
    `#!/usr/bin/env bash\necho gog-linux-started > "${path.join(workDir, "gog-linux.out")}"\nsleep 1.2\n`,
    0o755
  );
  writeFile(
    path.join(heroic, "legendaryConfig", "legendary", "installed.json"),
    JSON.stringify({
      EpicSample: {
        app_name: "EpicSample",
        title: "Epic Sample",
        install_path: epicDir,
        executable: "EpicSample.exe",
        is_dlc: false,
      },
    })
  );
  writeFile(
    path.join(heroic, "gog_store", "installed.json"),
    JSON.stringify({
      installed: [
        {
          appName: "gog_win",
          title: "GOG Windows Sample",
          install_path: gogWinDir,
          executable: "gogwin.exe",
          platform: "windows",
        },
        {
          appName: "gog_lin",
          title: "GOG Linux Sample",
          install_path: gogLinDir,
          executable: "start.sh",
          platform: "linux",
        },
      ],
    })
  );
  writeFile(path.join(heroic, "config.json"), JSON.stringify({ games: {} }));

  // --- Folder root: 2 games, one later removed to test the Missing flag
  const drmfree = path.join(home, "drmfree");
  writeFile(path.join(drmfree, "Stub Game", "StubGame.exe"), "MZ");
  writeFile(path.join(drmfree, "Command Game", "run.sh"), "#!/usr/bin/env bash\nsleep 0.5\n", 0o755);
  return { drmfree, epicDir, gogLinDir };
}

const errors = [];

async function main() {
  const { drmfree } = makeFixtures();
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
  const text = async selector => (await page.textContent(selector)).replace(/\s+/g, " ").trim();
  const cards = () =>
    page.$$eval('[data-testid="game-card"] .lib-card-name', els => els.map(el => el.textContent.trim()));

  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.waitForSelector('[data-testid="library-empty"]', { timeout: 15000 });
  assert.equal((await cards()).length, 0, "nothing imported before user action");

  // ---------- open the import modal
  await openLibraryTools(page);
  await page.click('[data-testid="lib-import-libraries"]');
  await page.waitForSelector('[data-testid="library-import"]', { timeout: 5000 });

  // Steam
  await page.click('[data-testid="steam-scan"]');
  await page.waitForSelector('[data-testid="steam-preview-line"]', { timeout: 15000 });
  assert.equal(
    await text('[data-testid="steam-preview-line"]'),
    "1 found · 1 new · 0 linked to existing · 0 already imported"
  );
  await page.click('[data-testid="steam-import"]');
  await page.waitForSelector('[data-testid="steam-result-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="steam-result-line"]'), /^Imported 1 · linked to existing 0 · already imported 0 · flagged missing 0$/);

  // Heroic (Epic + GOG)
  await page.click('[data-testid="heroic-scan"]');
  await page.waitForSelector('[data-testid="heroic-preview-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="heroic-preview-line"]'), /^3 found · 3 new/);
  await page.click('[data-testid="heroic-import"]');
  await page.waitForSelector('[data-testid="heroic-result-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="heroic-result-line"]'), /Imported 3/);

  // Folder scan
  await page.fill('[data-testid="fi-root-input"]', drmfree);
  await page.click('[data-testid="fi-root-add"]');
  await page.waitForSelector('[data-testid="fi-root"]', { timeout: 5000 });
  await page.click('[data-testid="folders-scan"]');
  await page.waitForSelector('[data-testid="folders-preview-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="folders-preview-line"]'), /^2 found · 2 new/);
  await page.click('[data-testid="folders-import"]');
  await page.waitForSelector('[data-testid="folders-result-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="folders-result-line"]'), /Imported 2/);
  await page.click('[data-testid="fi-close"]');
  await page.waitForSelector('[data-testid="library-import"]', { state: "detached", timeout: 5000 });

  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="game-card"]').length === 6,
    null,
    { timeout: 15000 }
  );
  assert.deepEqual(
    (await cards()).sort(),
    ["Brawlhalla", "Command Game", "Epic Sample", "GOG Linux Sample", "GOG Windows Sample", "Stub Game"]
  );

  // ---------- rescan is idempotent
  await openLibraryTools(page);
  await page.click('[data-testid="lib-import-libraries"]');
  await page.waitForSelector('[data-testid="library-import"]', { timeout: 5000 });
  await page.click('[data-testid="steam-scan"]');
  await page.waitForSelector('[data-testid="steam-preview-line"]', { timeout: 15000 });
  assert.equal(
    await text('[data-testid="steam-preview-line"]'),
    "1 found · 0 new · 0 linked to existing · 1 already imported"
  );
  await page.click('[data-testid="steam-import"]');
  await page.waitForSelector('[data-testid="steam-result-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="steam-result-line"]'), /^Imported 0 · linked to existing 0 · already imported 1/);

  // ---------- vanished game: remove the folder executable, rescan → Missing flag
  fs.rmSync(path.join(drmfree, "Command Game", "run.sh"));
  await page.click('[data-testid="folders-scan"]');
  await page.waitForSelector('[data-testid="folders-preview"]', { timeout: 15000 });
  const folderPreview = await text('[data-testid="folders-preview-line"]');
  assert.match(folderPreview, /1 found/);
  assert.match(folderPreview, /1 will be flagged missing/);
  await page.click('[data-testid="folders-import"]');
  await page.waitForSelector('[data-testid="folders-result-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="folders-result-line"]'), /flagged missing 1/);
  await page.click('[data-testid="fi-close"]');
  await page.waitForSelector('[data-testid="card-missing"]', { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="game-card"]').count(), 6, "missing game stays in the library");

  // detail shows the missing banner
  await page.locator('[data-testid="game-card"]', { hasText: "Command Game" }).first().click();
  await page.waitForSelector('[data-testid="detail-missing"]', { timeout: 8000 });
  assert.match(await text('[data-testid="detail-missing"]'), /Install location missing/);
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });

  // restore the executable → rescan clears the flag, no duplicate
  writeFile(path.join(drmfree, "Command Game", "run.sh"), "#!/usr/bin/env bash\nsleep 0.5\n", 0o755);
  await openLibraryTools(page);
  await page.click('[data-testid="lib-import-libraries"]');
  await page.waitForSelector('[data-testid="library-import"]', { timeout: 5000 });
  await page.click('[data-testid="folders-scan"]');
  await page.waitForSelector('[data-testid="folders-preview-line"]', { timeout: 15000 });
  await page.click('[data-testid="folders-import"]');
  await page.waitForSelector('[data-testid="folders-result-line"]', { timeout: 15000 });
  assert.match(await text('[data-testid="folders-result-line"]'), /flagged missing 0/);
  await page.click('[data-testid="fi-close"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="card-missing"]'), null, { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="game-card"]').count(), 6);

  // ---------- imported GOG Linux game is launchable through the native runner
  await page.locator('[data-testid="game-card"]', { hasText: "GOG Linux Sample" }).first().click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.match(await text('[data-testid="detail-launch-config"]'), /native/);
  assert.match(await text('[data-testid="detail-launch-config"]'), /start\.sh/);
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-stop"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="detail-play"]', { timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="detail-play-count"]')?.textContent.trim() === "1",
    null,
    { timeout: 8000 }
  );
  assert.match(fs.readFileSync(path.join(workDir, "gog-linux.out"), "utf8"), /gog-linux-started/);
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });

  // ---------- Epic import carries a proton launch config + import source
  await page.locator('[data-testid="game-card"]', { hasText: "Epic Sample" }).first().click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.match(await text('[data-testid="detail-launch-config"]'), /proton/);
  assert.match(await text('[data-testid="detail-launch-config"]'), /EpicSample\.exe/);
  assert.match(await text('[data-testid="detail-imported"]'), /epic · EpicSample/);
  await page.click('[data-testid="detail-back"]');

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
    "library import smoke: PASS — steam + heroic (epic/gog) + folder scan, idempotent rescan, missing flag + restore, imported game launched"
  );
}

main()
  .catch(error => {
    console.error("library import smoke: FAIL");
    console.error(error);
    process.exit(1); // live Electron child would otherwise keep node alive
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
