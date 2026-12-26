/**
 * MySweetLauncher launch smoke test (Phase 4 exit evidence).
 *
 * Drives the real Electron app (isolated XDG dirs) against shell stubs:
 *  - native runner: args + env override honoured, playtime + play count recorded
 *  - Stop kills the whole process tree (parent + child)
 *  - launch failure surfaces an honest error, nothing left running
 *  - app quit mid-game leaves the game running and settles its session at quit
 * Fails on any console error / page error.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { DatabaseSync } from "node:sqlite";
import { pickSelect } from "./select.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-launch-"));
const configDir = path.join(workDir, "config");
const dataDir = path.join(workDir, "data");
const stubs = path.join(workDir, "stubs");
fs.mkdirSync(stubs, { recursive: true });

const env = { ...process.env, MSP_DISABLE_ONBOARDING: "1", MSP_DISABLE_AUTO_ACH: "1", XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

function writeStub(name, body) {
  const file = path.join(stubs, name);
  fs.writeFileSync(file, body);
  fs.chmodSync(file, 0o755);
  return file;
}

const ECHO_STUB = writeStub(
  "stub-echo.sh",
  `#!/usr/bin/env bash
OUT=""
ARGS=()
while [ $# -gt 0 ]; do
  if [ "$1" = "--out" ]; then OUT="$2"; shift 2; else ARGS+=("$1"); shift; fi
done
{ echo "ARGS:\${ARGS[*]}"; echo "MSP_TEST_ENV:\${MSP_TEST_ENV:-}"; } > "$OUT"
sleep 1.5
`
);
const TREE_STUB = writeStub(
  "stub-tree.sh",
  `#!/usr/bin/env bash
echo "$$" > "$1"
sleep 600 &
echo "$!" > "$2"
wait
`
);

const errors = [];

async function launchApp() {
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

async function addAndOpen(page, name) {
  await page.click('[data-testid="lib-add"]');
  await page.locator('[data-testid="game-form"]').waitFor({ timeout: 5000 });
  await page.fill('[data-testid="gf-name"]', name);
  await page.click('[data-testid="gf-save"]');
  await page.locator('[data-testid="game-form"]').waitFor({ state: "detached", timeout: 8000 });
  await page.waitForFunction(
    n =>
      [...document.querySelectorAll('[data-testid="game-card"] .lib-card-name')].some(
        el => el.textContent.trim() === n
      ),
    name,
    { timeout: 8000 }
  );
  await page.locator('[data-testid="game-card"]', { hasText: name }).first().click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
}

const RUNNER_LABELS = {
  native: "Native (Linux)",
  proton: "Proton (GE-Proton via umu-run)",
  wine: "Wine",
  steam: "Steam (steam://rungameid/<appid>)",
  emulator: "Emulator (profile for the ROM console)",
  command: "Command line (/bin/sh -c)",
};

async function setLaunchOptions(page, { runner = "native", executable, args = "", envLines = "" }) {
  await page.click('[data-testid="detail-launch-options"]');
  await page.waitForSelector('[data-testid="launch-options"]', { timeout: 5000 });
  assert.ok(RUNNER_LABELS[runner], `unknown runner "${runner}"`);
  await pickSelect(page, "lo-runner", RUNNER_LABELS[runner]);
  await page.fill('[data-testid="lo-executable"]', executable);
  await page.fill('[data-testid="lo-args"]', args);
  await page.fill('[data-testid="lo-env"]', envLines);
  await page.click('[data-testid="lo-save"]');
  await page.waitForSelector('[data-testid="launch-options"]', { state: "detached", timeout: 8000 });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate, timeoutMs = 6000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

const text = async (page, selector) => (await page.textContent(selector)).trim();

async function main() {
  const { app, page } = await launchApp();
  await page.waitForSelector('[data-testid="library-empty"]', { timeout: 15000 });

  // ---------- 1. native stub: env + args override, playtime recorded
  const outFile = path.join(workDir, "echo-out.txt");
  await addAndOpen(page, "Stub Native");
  // no launch config yet -> Play surfaces an honest error, not a crash
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-launch-error"]', { timeout: 5000 });
  assert.match(await text(page, '[data-testid="detail-launch-error"]'), /No executable set/);

  await setLaunchOptions(page, {
    executable: ECHO_STUB,
    args: `--out ${outFile} --alpha "two words"`,
    envLines: "MSP_TEST_ENV=hello world",
  });
  assert.match(await text(page, '[data-testid="detail-launch-config"]'), /stub-echo\.sh/);
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-stop"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="detail-running"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="detail-play"]', { timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="detail-play-count"]')?.textContent.trim() === "1",
    null,
    { timeout: 8000 }
  );
  const echoed = fs.readFileSync(outFile, "utf8");
  assert.match(echoed, /^ARGS:--alpha two words$/m, `args override not honoured: ${echoed}`);
  assert.match(echoed, /^MSP_TEST_ENV:hello world$/m, `env override not honoured: ${echoed}`);
  assert.match(await text(page, '[data-testid="detail-playtime"]'), /^\d+s$/, "playtime recorded in seconds");
  console.log("native stub: PASS — args + env honoured, playtime + play count recorded");

  // ---------- 2. Stop kills the process tree
  const pidFile = path.join(workDir, "tree-parent.pid");
  const childFile = path.join(workDir, "tree-child.pid");
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });
  await addAndOpen(page, "Stub Tree");
  await setLaunchOptions(page, { executable: TREE_STUB, args: `"${pidFile}" "${childFile}"` });
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-stop"]', { timeout: 8000 });
  await waitFor(() => fs.existsSync(pidFile) && fs.existsSync(childFile));
  const parentPid = Number(fs.readFileSync(pidFile, "utf8").trim());
  const childPid = Number(fs.readFileSync(childFile, "utf8").trim());
  assert.ok(parentPid > 1 && childPid > 1);
  assert.ok(alive(parentPid) && alive(childPid), "stub tree running");

  // now-playing badge shows on the library card while running
  await page.locator(".topbar .nav-item", { hasText: "Library" }).first().click();
  await page.locator('[data-testid="pnl-classic-link"]').click();
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="card-running"]', { timeout: 8000 });
  assert.match(await text(page, '[data-testid="card-running"]'), /Running/);
  await page.locator('[data-testid="game-card"]', { hasText: "Stub Tree" }).first().click();
  await page.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });

  await page.click('[data-testid="detail-stop"]');
  await page.waitForSelector('[data-testid="detail-play"]', { timeout: 12000 });
  await waitFor(() => !alive(parentPid) && !alive(childPid), 5000);
  await page.waitForFunction(
    () => document.querySelector('[data-testid="detail-play-count"]')?.textContent.trim() === "1",
    null,
    { timeout: 8000 }
  );
  console.log("stop tree: PASS — parent + child killed, session closed");

  // ---------- 3. honest failure for a missing executable
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });
  await addAndOpen(page, "Bad Exe");
  await setLaunchOptions(page, { executable: "/nonexistent/nope" });
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-launch-error"]', { timeout: 5000 });
  assert.match(await text(page, '[data-testid="detail-launch-error"]'), /Executable not found/);
  assert.equal(await page.locator('[data-testid="detail-stop"]').count(), 0, "nothing marked running");
  console.log("failure: PASS — missing executable reported honestly");

  // ---------- 4. quit mid-game: game survives, session settles at quit
  const crash1 = path.join(workDir, "crash-parent.pid");
  const crash2 = path.join(workDir, "crash-child.pid");
  await page.click('[data-testid="detail-back"]');
  await page.waitForSelector('[data-testid="library-page"]', { timeout: 8000 });
  await addAndOpen(page, "Crash Stub");
  await setLaunchOptions(page, { executable: TREE_STUB, args: `"${crash1}" "${crash2}"` });
  await page.click('[data-testid="detail-play"]');
  await page.waitForSelector('[data-testid="detail-stop"]', { timeout: 8000 });
  await waitFor(() => fs.existsSync(crash1) && fs.existsSync(crash2));
  const crashParent = Number(fs.readFileSync(crash1, "utf8").trim());
  const crashChild = Number(fs.readFileSync(crash2, "utf8").trim());
  // let a full second tick so the quit-settle duration is measurable
  await new Promise(resolve => setTimeout(resolve, 1200));
  // quit the launcher gracefully (Playwright's close() waits on the detached game's pipes)
  await app.evaluate(({ app: electronApp }) => {
    setTimeout(() => electronApp.quit(), 50);
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("app did not quit within 8s")), 8000);
    app.process().once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.ok(alive(crashParent), "game keeps running after the launcher quits");

  // quit settles the session now: nothing is left open for the next start to recover
  const quitDb = new DatabaseSync(path.join(dataDir, "MySweetLauncher", "mysweetlauncher.db"), { readOnly: true });
  const openAfterQuit = quitDb.prepare("SELECT COUNT(*) AS n FROM play_sessions WHERE ended_at IS NULL").get().n;
  const quitRow = quitDb.prepare("SELECT ended_at, seconds FROM play_sessions ORDER BY id DESC LIMIT 1").get();
  quitDb.close();
  assert.equal(openAfterQuit, 0, "quit finalizes the running session");
  assert.ok(quitRow && quitRow.ended_at, "session has an end time before the next start");
  assert.ok(Number(quitRow.seconds) >= 1, "the session kept the playtime up to quit");

  const { app: app2, page: page2 } = await launchApp();
  await page2.waitForFunction(
    () =>
      [...document.querySelectorAll('[data-testid="game-card"] .lib-card-name')].some(
        el => el.textContent.trim() === "Crash Stub"
      ),
    null,
    { timeout: 15000 }
  );
  await page2.locator('[data-testid="game-card"]', { hasText: "Crash Stub" }).first().click();
  await page2.waitForSelector('[data-testid="game-detail"]', { timeout: 8000 });
  await page2.waitForFunction(
    () => document.querySelector('[data-testid="detail-play-count"]')?.textContent.trim() === "1",
    null,
    { timeout: 8000 }
  );
  assert.equal(await page2.locator('[data-testid="detail-stop"]').count(), 0, "stale session not shown as running");
  console.log("quit settle: PASS — interrupted session closed on quit, game still running");

  try {
    process.kill(-crashParent, "SIGKILL");
  } catch {
    try {
      process.kill(crashParent, "SIGKILL");
    } catch {}
  }
  try {
    process.kill(crashChild, "SIGKILL");
  } catch {}
  await app2.close();

  // direct DB check: no open sessions left
  const db = new DatabaseSync(path.join(dataDir, "MySweetLauncher", "mysweetlauncher.db"), { readOnly: true });
  const open = db.prepare("SELECT COUNT(*) AS n FROM play_sessions WHERE ended_at IS NULL").get().n;
  const sessions = db.prepare("SELECT COUNT(*) AS n FROM play_sessions").get().n;
  db.close();
  assert.equal(open, 0, "every session closed after recovery");
  assert.equal(sessions, 3, "three sessions recorded (native, tree, crash)");

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log("launch smoke: PASS — native stub, tree stop, honest failure, crash recovery");
}

main()
  .catch(error => {
    console.error("launch smoke: FAIL");
    console.error(error);
    process.exit(1); // live Electron child would otherwise keep node alive
  })
  .finally(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });
