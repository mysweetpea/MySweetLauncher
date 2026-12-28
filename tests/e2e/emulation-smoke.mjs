/**
 * MySweetLauncher emulation shelf smoke test (Phase 6 exit evidence).
 *
 * Runs the real app against a fixture HOME + fixture ROM root with isolated
 * XDG dirs:
 *  - scan ROM root: 8 consoles (ps1, gba, 3ds, switch, ds, wii, ps3, xbox360)
 *  - ROM games land in the library with console platforms, idempotent rescan
 *  - a console profile (binary + args template) launches a ROM game through a
 *    stub emulator: args template expanded with {rom}, play count recorded
 *  - a console with no emulator binary fails with honest setup instructions
 *  - vanished ROM file → Missing flag, restored on rescan
 * Fails on any console error / page error.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-emu-"));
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

const roms = path.join(home, "roms");
const stubOut = path.join(workDir, "emu-args.txt");
const savesDir = path.join(workDir, "ps1-saves");

function makeFixtures() {
  // ps1 (cue + referenced track)
  const ps1 = path.join(roms, "ps1", "games", "Stub Adventure (USA)");
  writeFile(path.join(ps1, "Stub Adventure (USA).cue"), 'FILE "Stub Adventure (USA) (Track 01).bin" BINARY\n  TRACK 01 MODE2/2352\n');
  writeFile(path.join(ps1, "Stub Adventure (USA) (Track 01).bin"), "BIN");
  // game boy advance
  writeFile(path.join(roms, "gb-gba", "games", "Stub Advance", "Stub Advance (USA).gba"), "ROM");
  // 3ds
  writeFile(path.join(roms, "3ds", "games", "Stub 3DS", "Stub 3DS.3ds"), "ROM");
  // switch
  writeFile(
    path.join(roms, "switch", "games", "Stub Switch", "Stub Switch [0100AAAA00000000][v0] (4.2 GB).nsp"),
    "NSP"
  );
  // ds
  writeFile(path.join(roms, "ds", "Stub DS", "Stub_DS_USA_NDS.nds"), "ROM");
  // wii
  writeFile(path.join(roms, "wii", "Stub Wii (USA)", "Stub Wii (USA).rvz"), "ROM");
  // ps3 disc dump
  writeFile(path.join(roms, "ps3", "games", "Stub PS3", "PS3_GAME", "USRDIR", "EBOOT.BIN"), "EB");
  // xbox360 content folder (21 MB sparse file + title map)
  const big = path.join(roms, "xbox360", "0000000000000000", "41560817", "00000002", "GAMEFILE00000001");
  fs.mkdirSync(path.dirname(big), { recursive: true });
  fs.writeFileSync(big, "");
  fs.truncateSync(big, 21 * 1024 * 1024);
  writeFile(
    path.join(roms, "xbox360", "generate-games.py"),
    'entries = [{"TitleID": "41560817", "Title": "Stub 360"}]\n'
  );
  // the stub emulator binary
  writeFile(
    path.join(workDir, "emu-stub.sh"),
    `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > '${stubOut}'\nsleep 1\n`,
    0o755
  );
  fs.mkdirSync(savesDir, { recursive: true });
}

const errors = [];

async function main() {
  makeFixtures();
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
    page.$$eval('[data-testid="game-card"]', els => els.map(el => el.textContent.trim()));
  // Emulation now lives inside Library as a section tab; make sure we are on the Library page first.
  const gotoEmulation = async () => {
    if (!(await page.locator('[data-testid="pnl-sec-emulation"]').count())) {
      await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
      await page.waitForSelector('[data-testid="pnl-sec-emulation"]', { timeout: 8000 });
    }
    await page.locator('[data-testid="pnl-sec-emulation"]').click();
  };
  const openConsole = async key => {
    await page.click(`[data-testid="emu-open-${key}"]`);
    await page.waitForSelector('[data-testid="emu-console-panel"]', { timeout: 8000 });
  };
  const closeConsole = async () => {
    await page.click('[data-testid="emu-console-close"]');
    await page.waitForSelector('[data-testid="emu-console-panel"]', { state: "detached", timeout: 5000 });
  };

  // ---------- Emulation page
  await gotoEmulation();
  await page.waitForSelector('[data-testid="emulation-page"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="emu-row-ps1"]', { timeout: 10000 });

  // remove the default root, add the fixture root
  while (await page.locator('[data-testid="emu-root-remove"]').count()) {
    await page.locator('[data-testid="emu-root-remove"]').first().click();
  }
  await page.fill('[data-testid="emu-root-input"]', roms);
  await page.click('[data-testid="emu-root-add"]');
  await page.waitForSelector('[data-testid="emu-root"]', { timeout: 5000 });

  await page.click('[data-testid="emu-scan"]');
  await page.waitForSelector('[data-testid="emu-scan-line"]', { timeout: 60000 });
  assert.equal(
    await text('[data-testid="emu-scan-line"]'),
    "Found 8 ROM games — imported 8 · linked to existing 0 · already in library 0 · flagged missing 0"
  );
  const perPlatform = await text('[data-testid="emu-scan-platforms"]');
  for (const name of [
    "Sony PlayStation: 1",
    "Nintendo Game Boy Advance: 1",
    "Nintendo 3DS: 1",
    "Nintendo Switch: 1",
    "Nintendo DS: 1",
    "Nintendo Wii: 1",
    "Sony PlayStation 3: 1",
    "Microsoft Xbox 360: 1",
  ]) {
    assert.ok(perPlatform.includes(name), `per-platform summary has ${name}: ${perPlatform}`);
  }

  // ---------- console sheet: opening a console lists its games with a Play action
  await openConsole("ps1");
  await page.waitForFunction(
    () => document.querySelector('[data-testid="emu-console-panel"]')?.textContent.includes("Stub Adventure"),
    null,
    { timeout: 8000 }
  );
  assert.equal(await page.locator('[data-testid="emu-console-panel"] [data-testid="emu-game"]').count(), 1);
  await closeConsole();

  // ---------- library has the ROM games with console platforms
  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 10000 });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="game-card"]').length === 8,
    null,
    { timeout: 15000 }
  );
  const names = (await cards()).join(" | ");
  for (const expected of ["Stub Adventure", "Stub Advance", "Stub 3DS", "Stub Switch", "Stub DS", "Stub Wii", "Stub PS3", "Stub 360"]) {
    assert.ok(names.includes(expected), `library has ${expected}: ${names}`);
  }

  // ---------- console profile: manual ps1 profile with the stub emulator
  await gotoEmulation();
  await page.waitForSelector('[data-testid="emu-row-ps1"]', { timeout: 10000 });
  assert.match(await text('[data-testid="emu-row-ps1"]'), /No emulator set/);
  await page.click('[data-testid="emu-edit-ps1"]');
  await page.waitForSelector('[data-testid="emu-profile-modal"]', { timeout: 5000 });
  await page.fill('[data-testid="emu-executable"]', path.join(workDir, "emu-stub.sh"));
  await page.fill('[data-testid="emu-args"]', "-batch {rom}");
  await page.fill('[data-testid="emu-savedirs"]', savesDir);
  await page.click('[data-testid="emu-save"]');
  await page.waitForSelector('[data-testid="emu-profile-modal"]', { state: "detached", timeout: 5000 });
  assert.match(await text('[data-testid="emu-row-ps1"]'), /emu-stub\.sh/);

  // detect emulators: real binaries on this machine fill in the other consoles, ps1 keeps our stub
  await page.click('[data-testid="emu-autodetect"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="emu-notice"]')?.textContent.trim().length > 0, null, {
    timeout: 15000,
  });
  // on a machine with emulators installed they are saved; on a bare CI runner nothing is detected
  assert.match(
    await text('[data-testid="emu-notice"]'),
    /Detected and saved emulator profiles|No new emulators found/
  );
  assert.match(await text('[data-testid="emu-row-ps1"]'), /emu-stub\.sh/, "user binary survives auto-detect");

  // ---------- launch the ps1 ROM game through the stub emulator (args template expansion)
  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 10000 });
  await page.locator('[data-testid="game-card"]', { hasText: "Stub Adventure" }).first().click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  assert.match(await text('[data-testid="detail-platform"]'), /Sony PlayStation/);
  assert.match(await text('[data-testid="detail-launch-config"]'), /emulator/);
  assert.match(await text('[data-testid="detail-imported"]'), /ROM scan/);
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-stop"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="detail-play"]', { timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="detail-play-count"]')?.textContent.trim() === "1",
    null,
    { timeout: 8000 }
  );
  const stubArgs = fs.readFileSync(stubOut, "utf8").trim().split("\n");
  assert.equal(stubArgs[0], "-batch");
  assert.ok(stubArgs[1].endsWith("Stub Adventure (USA).cue"), `rom path passed: ${stubArgs[1]}`);
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });

  // ---------- console sheet Play also launches through the saved profile
  await gotoEmulation();
  await page.waitForSelector('[data-testid="emu-row-ps1"]', { timeout: 10000 });
  await openConsole("ps1");
  await page.waitForSelector('[data-testid="emu-console-panel"] [data-testid="emu-game-play"]:not([disabled])', { timeout: 8000 });
  await page.click('[data-testid="emu-console-panel"] [data-testid="emu-game-play"]');
  await page.waitForSelector('[data-testid="emu-panel-note"]', { timeout: 12000 });
  assert.match(await text('[data-testid="emu-panel-note"]'), /Started Stub Adventure/);
  const panelArgs = fs.readFileSync(stubOut, "utf8").trim().split("\n");
  assert.equal(panelArgs[0], "-batch");
  assert.ok(panelArgs[1].endsWith("Stub Adventure (USA).cue"), `panel launch passes the ROM: ${panelArgs[1]}`);
  // The stub emulator sleeps 1s; wait until the launch session closes before the next test launches.
  let sessionClosed = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const sessions = await page.evaluate(() => window.electron.msp.launch.state());
    if (Array.isArray(sessions) && sessions.length === 0) {
      sessionClosed = true;
      break;
    }
    await page.waitForTimeout(200);
  }
  assert.ok(sessionClosed, "console sheet launch session closed");
  await closeConsole();

  // ---------- missing emulator → honest setup instructions
  await gotoEmulation();
  await page.waitForSelector('[data-testid="emu-row-3ds"]', { timeout: 10000 });
  await page.click('[data-testid="emu-edit-3ds"]');
  await page.waitForSelector('[data-testid="emu-profile-modal"]', { timeout: 5000 });
  await page.fill('[data-testid="emu-executable"]', "");
  await page.click('[data-testid="emu-save"]');
  await page.waitForSelector('[data-testid="emu-profile-modal"]', { state: "detached", timeout: 5000 });
  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 10000 });
  await page.locator('[data-testid="game-card"]', { hasText: "Stub 3DS" }).first().click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-launch-error"]', { timeout: 8000 });
  const setupError = await text('[data-testid="detail-launch-error"]');
  assert.match(setupError, /No emulator is set up for Nintendo 3DS/);
  assert.match(setupError, /Emulation page/);
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });

  // ---------- vanished ROM → Missing flag, restored on rescan
  fs.rmSync(path.join(roms, "3ds", "games", "Stub 3DS", "Stub 3DS.3ds"));
  await gotoEmulation();
  await page.waitForSelector('[data-testid="emulation-page"]', { timeout: 10000 });
  await page.click('[data-testid="emu-scan"]');
  await page.waitForSelector('[data-testid="emu-scan-line"]', { timeout: 60000 });
  assert.equal(
    await text('[data-testid="emu-scan-line"]'),
    "Found 7 ROM games — imported 0 · linked to existing 0 · already in library 7 · flagged missing 1"
  );
  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.waitForSelector('[data-testid="card-missing"]', { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="game-card"]').count(), 8, "missing ROM game stays in the library");

  writeFile(path.join(roms, "3ds", "games", "Stub 3DS", "Stub 3DS.3ds"), "ROM");
  await gotoEmulation();
  await page.waitForSelector('[data-testid="emulation-page"]', { timeout: 10000 });
  await page.click('[data-testid="emu-scan"]');
  await page.waitForSelector('[data-testid="emu-scan-line"]', { timeout: 60000 });
  assert.equal(
    await text('[data-testid="emu-scan-line"]'),
    "Found 8 ROM games — imported 0 · linked to existing 0 · already in library 8 · flagged missing 0"
  );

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
    "emulation smoke: PASS — 8-console ROM scan, console profiles + autodetect, stub emulator launch with args template, honest missing-emulator error, missing ROM flag + restore"
  );
}

main()
  .catch(error => {
    console.error("emulation smoke: FAIL");
    console.error(error);
    process.exit(1); // live Electron child would otherwise keep node alive
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
