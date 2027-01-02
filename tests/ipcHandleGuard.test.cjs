const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const GUARD = path.resolve(__dirname, "../electron/modules/core/ipc-handle-guard.js");

function runChild(script) {
  const out = spawnSync(process.execPath, ["--expose-gc", "-e", script], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(out.status, 0, `child exited non-zero:\n${out.stdout}\n${out.stderr}`);
  return out.stdout.trim();
}

test("ipc handle guard keeps unrooted pending invoke promises alive across V8 GC and releases them on settle", () => {
  const script = [
    `const { installIpcHandleGuard } = require(${JSON.stringify(GUARD)});`,
    `const nextTurn = () => new Promise(r => setImmediate(r));`,
    `const sleep = ms => new Promise(r => setTimeout(r, ms));`,
    `async function collectCycles() { for (let i = 0; i < 6; i++) { global.gc(); await nextTurn(); } }`,
    `function fakeIpcMain() {`,
    `  const map = new Map();`,
    `  return { map, handle(ch, fn) { map.set(ch, fn); }, invoke(ch, ...args) { return Promise.resolve(map.get(ch)({ sender: {} }, ...args)); } };`,
    `}`,
    `(async () => {`,
    // Control WITHOUT guard: never-resolving promise has zero external roots (no resolver captured outside),
    // and startBare's frame returns before collectCycles so WeakRef target is solely collectible by V8.
    `  let bareWeak;`,
    `  function startBare() { const b = fakeIpcMain(); b.handle('x', () => { const p = new Promise(() => {}); bareWeak = new WeakRef(p); p.then(() => {}); return p; }); b.invoke('x').then(() => {}); }`,
    `  startBare();`,
    `  await collectCycles();`,
    `  const bareCollected = bareWeak.deref() === undefined;`,
    // Guarded WITHOUT external resolver root: WeakRef must still be alive after the same GC cycles, proving
    // ONLY the guard's rooted Set kept p alive.
    `  const ipc = fakeIpcMain();`,
    `  const guard = installIpcHandleGuard(ipc, { maxRootMs: 30000 });`,
    `  let guardWeak;`,
    `  function startGuarded() { ipc.handle('never', () => { const p = new Promise(() => {}); guardWeak = new WeakRef(p); p.then(() => {}); return p; }); ipc.invoke('never').then(() => {}); }`,
    `  startGuarded();`,
    `  await collectCycles();`,
    `  const aliveDuringGc = guardWeak.deref() !== undefined;`,
    `  const countForNeverPending = guard.pendingCount();`,
    `  // Separate settling handler (no resolver held outside): delivers value AND releases root after settle.`,
    `  ipc.handle('work', (_ev, n) => Promise.resolve().then(() => new Promise(r => setTimeout(() => r(n * 2), 10))));`,
    `  const value = await ipc.invoke('work', 21);`,
    `  await nextTurn();`,
    `  const countAfterWorkSettled = guard.pendingCount() - countForNeverPending;`,
    `  // Rejecting handler also releases root and propagates rejection to caller.`,
    `  ipc.handle('boom', () => Promise.reject(new Error('boom-error')));`,
    `  let rejectedMessage = '';`,
    `  try { await ipc.invoke('boom'); } catch (e) { rejectedMessage = e.message; }`,
    `  await nextTurn();`,
    `  const countAfterRejectSettled = guard.pendingCount() - countForNeverPending;`,
    // maxRootMs ceiling: on a separate instance with maxRootMs=20ms, a never-settling handler is released after expiry.
    `  const boundedIpc = fakeIpcMain();`,
    `  const boundedGuard = installIpcHandleGuard(boundedIpc, { maxRootMs: 20 });`,
    `  boundedIpc.handle('hang', () => new Promise(() => {}));`,
    `  boundedIpc.invoke('hang').catch(() => {});`,
    `  const boundedCountBefore = boundedGuard.pendingCount();`,
    `  await sleep(60);`,
    `  const boundedCountAfter = boundedGuard.pendingCount();`,
    // Idempotency + synchronous handler passthrough.
    `  const guardAgain = installIpcHandleGuard(ipc);`,
    `  ipc.handle('sync', (_e, a) => a + 1);`,
    `  const syncVal = await ipc.invoke('sync', 2);`,
    `  console.log(JSON.stringify({ bareCollected, aliveDuringGc, value, countForNeverPending, countAfterWorkSettled, countAfterRejectSettled, rejectedMessage, boundedCountBefore, boundedCountAfter, sameHandle: guardAgain === guard, syncVal }));`,
    `})().catch(e => { console.error(e); process.exit(1); });`,
  ].join("\n");
  const res = JSON.parse(runChild(script));
  assert.equal(res.bareCollected, true, "control unrooted promise IS collected by V8 GC when guard is absent (non-vacuous test)");
  assert.equal(res.aliveDuringGc, true, "guarded promise stays alive across the exact same GC cycles with no external resolver root");
  assert.equal(res.countForNeverPending, 1, "one promise rooted for never-settling handler");
  assert.equal(res.value, 42, "async handler result is delivered to caller");
  assert.equal(res.countAfterWorkSettled, 0, "root reference is released after promise resolves");
  assert.equal(res.rejectedMessage, "boom-error", "rejection propagates to caller unchanged");
  assert.equal(res.countAfterRejectSettled, 0, "root reference is released after promise rejects");
  assert.equal(res.boundedCountBefore, 1, "bounded instance roots stuck handler initially");
  assert.equal(res.boundedCountAfter, 0, "maxRootMs ceiling releases permanently stuck handler so it can be GC'd");
  assert.equal(res.sameHandle, true, "installIpcHandleGuard is idempotent");
  assert.equal(res.syncVal, 3, "synchronous handler results pass through");
});
