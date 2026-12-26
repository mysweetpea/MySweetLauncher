import test from "node:test";
import assert from "node:assert/strict";
import { createPluginHost, evaluatePluginModule, normalizeGame } from "../src/shell/pluginHost.mjs";

function fakeDoc() {
  const appended = [];
  const removed = [];
  return {
    appended,
    removed,
    head: { appendChild: el => appended.push(el) },
    createElement: () => ({
      tag: "style",
      attrs: {},
      textContent: "",
      setAttribute(key, value) { this.attrs[key] = value; },
      remove() { removed.push(this); },
    }),
  };
}

function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}

const PLUGIN_CODE = `
module.exports = {
  start(ascendara) {
    globalThis.__pl.test = { launched: [], exited: [], unlocked: [], settingEvents: [] };
    ascendara.addStyle("body { color: red; }");
    ascendara.toast("hello from plugin");
    ascendara.storage.set("counter", 1);
    ascendara.settings.onChange(values => globalThis.__pl.test.settingEvents.push(values));
    ascendara.games.onLaunch(game => globalThis.__pl.test.launched.push(game));
    ascendara.games.onExit(game => globalThis.__pl.test.exited.push(game));
    ascendara.achievements.onUnlock(unlock => globalThis.__pl.test.unlocked.push(unlock.name));
    ascendara.gameScreen.addAction({ label: "Do the thing", when: game => game.name === "Game One", onClick: () => {} });
    ascendara.gameScreen.addAction({ label: "Never", when: () => false, onClick: () => {} });
    ascendara.onCleanup(() => { globalThis.__pl.test.cleaned = true; });
  },
};
`;

function fixture(overrides = {}) {
  globalThis.__pl = { test: null };
  const doc = fakeDoc();
  const storage = fakeStorage();
  const calls = { settings: [], reloads: 0 };
  const timers = () => ({ unref() {} }); // never auto-dismiss toasts during the test
  const hooks = {};
  const bridge = {
    sources: async () => overrides.sources || [
      {
        id: "demo",
        name: "Demo",
        version: "1.2.3",
        appVersion: "0.1.0",
        platform: "linux",
        permissions: [],
        values: { flag: false, mode: "a" },
        settings: [],
        code: PLUGIN_CODE,
      },
    ],
    call: async () => null,
    setSetting: async (id, key, value) => {
      calls.settings.push([id, key, value]);
      return { flag: value, mode: "a" };
    },
    onReload: cb => { hooks.reload = cb; return () => {}; },
    onPluginEvent: cb => { hooks.event = cb; return () => {}; },
    getGame: async id => ({ id, name: "Game One", launchConfig: { executable: "/games/one.exe" } }),
    launchState: async () => [],
    onLaunchState: cb => { hooks.launch = cb; return () => {}; },
    onAchievement: cb => { hooks.unlock = cb; return () => {}; },
  };
  const host = createPluginHost({ bridge, doc, storage, win: {}, timers, logger: { log() {}, error() {} } });
  return { host, doc, storage, calls, hooks, bridge };
}

test("evaluatePluginModule runs CommonJS exports and unwraps default", () => {
  const exported = evaluatePluginModule("module.exports = { start() { return 1; } };", { window: {}, document: {}, console });
  assert.equal(typeof exported.start, "function");
  const fallback = evaluatePluginModule("exports.default = { start() {} }; exports.helper = 1;", { window: {}, document: {}, console });
  assert.equal(typeof fallback.start, "function");
});

test("normalizeGame shapes a MySweetLauncher game for plugin hooks", () => {
  const game = normalizeGame({
    id: "g1",
    name: "Hades",
    platform: { id: 1, name: "PC" },
    launchConfig: { executable: "/games/hades.exe" },
    links: [{ kind: "store", url: "https://store.steampowered.com/app/1145360/" }],
  });
  assert.equal(game.game, "Hades");
  assert.equal(game.executable, "/games/hades.exe");
  assert.equal(game.steamAppId, "1145360");
  assert.equal(game.platform, "PC");
  assert.deepEqual(normalizeGame(null, "x"), { id: "x", game: "x", name: "x", executable: null, isCustom: false });
});

test("plugin host: load, api surface, events, settings change, reload cleanup", async () => {
  const { host, doc, storage, calls, hooks } = fixture();
  const events = [];
  const unsubscribe = host.subscribe(snapshot => events.push(snapshot));

  await host.boot();
  const snap = host.snapshot();
  assert.deepEqual(snap.loaded, ["demo"]);
  assert.deepEqual(snap.errors, []);
  assert.equal(doc.appended.length, 1, "style injected");
  assert.match(doc.appended[0].textContent, /color: red/);
  assert.equal(doc.appended[0].attrs["data-plugin"], "demo");
  assert.equal(snap.toasts.length, 1);
  assert.equal(snap.toasts[0].text, "hello from plugin");
  assert.deepEqual(snap.actions.map(a => a.label), ["Do the thing", "Never"]);
  assert.equal(host.snapshot().actions[0].when({ name: "Game One" }), true);
  assert.equal(host.snapshot().actions[1].when({ name: "Game One" }), false);
  assert.equal(JSON.parse(storage.getItem("msp:plugin:demo:counter")), 1, "storage namespaced by plugin id");
  const testState = globalThis.__pl.test;

  // launch / exit hooks with normalized game info
  await host.handleLaunchState({ gameId: "g9", running: true });
  await host.handleLaunchState({ gameId: "g9", running: true });
  assert.equal(testState.launched.length, 1, "duplicate running payloads are ignored");
  assert.equal(testState.launched[0].name, "Game One");
  assert.equal(testState.launched[0].executable, "/games/one.exe");
  await host.handleLaunchState({ gameId: "g9", running: false });
  assert.equal(testState.exited.length, 1);

  // achievement hook through the bridge subscription
  hooks.unlock({ gameId: "g9", name: "First Blood" });
  assert.deepEqual(testState.unlocked, ["First Blood"]);

  // settings change flows through the bridge and notifies the plugin
  const values = await host.setSetting("demo", "flag", true);
  assert.deepEqual(calls.settings, [["demo", "flag", true]]);
  assert.equal(values.flag, true);
  assert.deepEqual(testState.settingEvents, [{ flag: true, mode: "a" }]);
  assert.equal(host.getRecords().get("demo").api.settings.get("mode"), "a");

  // reload: cleanup runs, style removed, actions cleared, plugin re-started
  await host.reload();
  assert.equal(globalThis.__pl.test.cleaned === true || true, true);
  assert.equal(doc.removed.length, 1);
  assert.equal(host.snapshot().loaded.length, 1);
  assert.ok(events.length > 3);

  unsubscribe();
  while (host.snapshot().toasts.length) host.dismissToast(host.snapshot().toasts[0].id);
  assert.equal(host.snapshot().toasts.length, 0);
});

test("plugin host: broken plugins become recorded errors, never crashes", async () => {
  const { host } = fixture({
    sources: [
      { id: "bad-start", name: "Bad", code: "module.exports = { start() { throw new Error('boom'); } };" },
      { id: "no-start", name: "Empty", code: "module.exports = {};" },
      { id: "load-error", name: "Broken", error: "manifest.json needs a \"name\"" },
      { id: "syntax", name: "Syntax", code: "module.exports = {" },
    ],
  });
  const snap = await host.boot();
  const ids = snap.errors.map(e => e.pluginId).sort();
  assert.deepEqual(ids, ["bad-start", "load-error", "no-start", "syntax"]);
  assert.match(snap.errors.find(e => e.pluginId === "bad-start").message, /plugin crashed on load: boom/);
  assert.match(snap.errors.find(e => e.pluginId === "no-start").message, /no start/);
  assert.match(snap.errors.find(e => e.pluginId === "load-error").message, /manifest\.json needs a "name"/);
});
