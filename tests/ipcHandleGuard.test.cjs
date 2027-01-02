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
    `async function collectCycles() { for (let i = 0; i < 6; i++) { global.gc(); await nextTurn(); } }`,
    `function fakeIpcMain() {`,
    `  const map = new Map();`,
    `  return { map, handle(ch, fn) { map.set(ch, fn); }, invoke(ch, ...args) { return Promise.resolve(map.get(ch)({ sender: {} }, ...args)); } };`,
    `}`,
    `(async () => {`,
    `  let bareWeak;`,
    `  function startBare() { const b = fakeIpcMain(); b.handle('x', () => { const p = new Promise(() => {}); bareWeak = new WeakRef(p); p.then(() => {}); return p; }); b.invoke('x').then(() => {}); }`,
    `  startBare();`,
    `  await collectCycles();`,
    `  const bareCollected = bareWeak.deref() === undefined;`,
    `  const ipc = fakeIpcMain();`,
    `  const guard = installIpcHandleGuard(ipc, { maxRootMs: 30000 });`,
    `  let weakG, finish;`,
    `  const resultBox = { value: undefined };`,
    `  ipc.handle('work', (_ev, n) => { const p = new Promise(r => { finish = () => r(n * 2); }); weakG = new WeakRef(p); return p; });`,
    `  function startGuarded() { ipc.invoke('work', 21).then(v => { resultBox.value = v; }); }`,
    `  startGuarded();`,
    `  await collectCycles();`,
    `  const aliveDuringGc = weakG.deref() !== undefined;`,
    `  const countWhilePending = guard.pendingCount();`,
    `  finish(); finish = null;`,
    `  await nextTurn(); await nextTurn();`,
    `  const countAfterSettle = guard.pendingCount();`,
    `  installIpcHandleGuard(ipc);`,
    `  ipc.handle('sync', (_e, a) => a + 1);`,
    `  const syncVal = await ipc.invoke('sync', 2);`,
    `  console.log(JSON.stringify({ bareCollected, aliveDuringGc, countWhilePending, countAfterSettle, value: resultBox.value, syncVal }));`,
    `})().catch(e => { console.error(e); process.exit(1); });`,
  ].join("\n");
  const res = JSON.parse(runChild(script));
  assert.equal(res.bareCollected, true, "control unrooted promise is collected by V8 GC (sanity check)");
  assert.equal(res.aliveDuringGc, true, "guarded promise stays alive across forced GC while pending");
  assert.equal(res.countWhilePending, 1, "one promise rooted while pending");
  assert.equal(res.countAfterSettle, 0, "root reference is released after settle (no leak)");
  assert.equal(res.value, 42, "handler result is still delivered to renderer after GC");
  assert.equal(res.syncVal, 3, "synchronous handler results pass through");
});
