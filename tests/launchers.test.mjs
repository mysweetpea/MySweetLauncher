import test from "node:test";
import assert from "node:assert/strict";
import { runMetadataEnrichment } from "../src/shell/enrich.mjs";
import {
  DEFAULT_LAUNCHERS,
  LIBRARY_CHANGED_EVENT,
  normalizeLaunchers,
  refreshLibrary,
  suggestedLaunchers,
  syncEnabledLaunchers,
  syncGameLaunchers,
  trackBackgroundWork,
} from "../src/shell/launchers.mjs";

test("normalizeLaunchers keeps only known launcher ids and fills defaults", () => {
  assert.deepEqual(normalizeLaunchers(null), DEFAULT_LAUNCHERS);
  assert.deepEqual(normalizeLaunchers({ steam: true, bogus: true }), { steam: true, epic: false, gog: false });
  assert.deepEqual(suggestedLaunchers(), { steam: true, epic: true, gog: true });
});

test("syncGameLaunchers imports enabled launchers, skips disabled, dispatches on change", async () => {
  const calls = [];
  let events = 0;
  globalThis.window = {
    electron: {
      msp: {
        importLibraries: {
          run: async ({ source }) => {
            calls.push(source);
            return source === "steam" ? { imported: 2, linked: 0 } : { imported: 0, linked: 0 };
          },
        },
      },
    },
    dispatchEvent: event => {
      assert.equal(event.type, LIBRARY_CHANGED_EVENT);
      events += 1;
    },
  };
  const result = await syncGameLaunchers({ steam: true, epic: true, gog: false });
  assert.deepEqual(calls, ["steam", "epic"]);
  assert.deepEqual(result.steam, { imported: 2, linked: 0 });
  assert.equal(events, 1);

  // nothing new → no library-changed event
  calls.length = 0;
  globalThis.window.electron.msp.importLibraries.run = async ({ source }) => {
    calls.push(source);
    return { imported: 0, linked: 0 };
  };
  await syncGameLaunchers({ steam: true });
  assert.equal(events, 1);

  // failure is captured per launcher, not thrown
  globalThis.window.electron.msp.importLibraries.run = async () => {
    throw new Error("scan failed");
  };
  const failed = await syncGameLaunchers({ gog: true });
  assert.equal(failed.gog.error, "scan failed");
});

test("syncEnabledLaunchers reads saved toggles and dedupes concurrent runs", async () => {
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: true, epic: false, gog: true } }),
      msp: {
        importLibraries: {
          run: async ({ source }) => {
            calls.push(source);
            if (source === "steam") await gate;
            return { imported: source === "steam" ? 3 : 0, linked: 0 };
          },
        },
      },
    },
    dispatchEvent: () => {},
  };
  const first = syncEnabledLaunchers();
  const second = syncGameLaunchers({ steam: true });
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.steam.imported, 3);
  assert.equal(b.steam.imported, 3);
  assert.deepEqual(calls.filter(source => source === "steam"), ["steam"], "concurrent requests share one scan");
  assert.ok(calls.includes("gog"), "second enabled launcher scanned");
  assert.ok(!calls.includes("epic"), "disabled launcher skipped");

  globalThis.window.electron.getSettings = async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } });
  const none = await syncEnabledLaunchers();
  assert.deepEqual(none, {});
});

test("refreshLibrary reports step failures, surfaces launcher errors, tolerates missing helpers and honours abort", async () => {
  const events = [];
  let measuredOptions = null;
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: true, epic: false, gog: false } }),
      msp: {
        importLibraries: {
          run: async () => {
            throw new Error("steam scan down");
          },
        },
        library: {
          list: async () => [],
          verifyInstall: async () => {
            throw new Error("verify broken");
          },
          measureSizes: async options => {
            measuredOptions = options;
            throw new Error("sizes broken");
          },
        },
      },
    },
    dispatchEvent: event => events.push(event.type),
  };
  const result = await refreshLibrary();
  assert.deepEqual(measuredOptions, { force: true });
  assert.equal(result.aborted, false);
  assert.equal(events.filter(type => type === LIBRARY_CHANGED_EVENT).length, 1);
  assert.ok(result.errors.some(line => /launcher import \(steam\): steam scan down/.test(line)));
  assert.ok(result.errors.some(line => /installed check: verify broken/.test(line)));
  assert.ok(result.errors.some(line => /size measurement: sizes broken/.test(line)));

  // minimal library: no verifyInstall/measureSizes at all, no launchers enabled
  events.length = 0;
  globalThis.window.electron.getSettings = async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } });
  globalThis.window.electron.msp.library = { list: async () => [] };
  const minimal = await refreshLibrary();
  assert.equal(minimal.errors.length, 0);
  assert.equal(events.filter(type => type === LIBRARY_CHANGED_EVENT).length, 1);

  // already aborted: no work, no event
  events.length = 0;
  const controller = new AbortController();
  controller.abort();
  const skipped = await refreshLibrary({ signal: controller.signal });
  assert.equal(skipped.aborted, true);
  assert.equal(events.length, 0);
});

test("refreshLibrary marks a busy metadata pass pending and aborts its wait promptly", async () => {
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } }),
      msp: {
        library: {
          list: async () => [],
          verifyInstall: async () => ({}),
          measureSizes: async () => 0,
        },
      },
    },
    dispatchEvent: () => {},
  };
  let polls = 0;
  const pending = await refreshLibrary({
    metadataPass: async () => ({ busy: true, polls: ++polls }),
    metadataWaitMs: 30,
    metadataPollMs: 5,
  });
  assert.equal(pending.metadataPending, true, "still-busy pass is informational, not an error");
  assert.equal(pending.errors.length, 0);
  assert.ok(polls >= 1);

  const controller = new AbortController();
  const started = Date.now();
  const running = refreshLibrary({
    metadataPass: async () => ({ busy: true }),
    metadataWaitMs: 60_000,
    metadataPollMs: 5_000,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 30);
  const stopped = await running;
  assert.equal(stopped.aborted, true);
  assert.ok(Date.now() - started < 1000, "abort resolves the wait without waiting out the poll timer");
});

test("refreshLibrary stops waiting on a long IPC when aborted and reports metadata failures", async t => {
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } }),
      msp: {
        library: {
          list: async () => [],
          measureSizes: async () => 0,
        },
      },
    },
    dispatchEvent: () => {},
  };
  const controller = new AbortController();
  let releaseVerify;
  globalThis.window.electron.msp.library.verifyInstall = () => new Promise(resolve => { releaseVerify = resolve; });
  t.after(() => releaseVerify?.({ entriesFlagged: 0 }));
  const started = Date.now();
  const running = refreshLibrary({ signal: controller.signal, metadataPass: async () => ({ busy: false, failed: 0 }) });
  setTimeout(() => controller.abort(), 25);
  const stopped = await running;
  assert.equal(stopped.aborted, true);
  assert.ok(Date.now() - started < 1000, "abort resolves without waiting for the hung verifyInstall IPC");
  releaseVerify({ entriesFlagged: 0 });
  await new Promise(resolve => setImmediate(resolve));

  globalThis.window.electron.msp.library.verifyInstall = async () => ({ entriesFlagged: 0 });
  const failed = await refreshLibrary({
    metadataPass: async () => ({ busy: false, checked: 3, failed: 2, stopped: true }),
  });
  assert.ok(failed.errors.some(line => /metadata: 2 games failed, pass stopped early/.test(line)));
  assert.equal(failed.errors.length, 1);

  const noApi = await refreshLibrary({
    metadataPass: async () => ({ busy: false, checked: 0, failed: 0, stopped: true }),
  });
  assert.equal(noApi.errors.length, 0, "no library API is degraded, not a stopped scan");

  const stoppedEarly = await refreshLibrary({
    metadataPass: async () => ({ busy: false, checked: 2, pending: 5, failed: 0, stopped: true }),
  });
  assert.ok(stoppedEarly.errors.some(line => /metadata: metadata scan stopped early/.test(line)));
});

test("refreshLibrary waits for a real in-flight enrichment pass, then runs its own", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const initial = runMetadataEnrichment({ api: { list: () => gate }, now: 0 });
  let windowListCalls = 0;
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } }),
      msp: {
        library: {
          list: async () => {
            windowListCalls += 1;
            return [];
          },
          verifyInstall: async () => ({ entriesFlagged: 0 }),
          measureSizes: async () => 0,
        },
      },
    },
    dispatchEvent: () => {},
  };
  const running = refreshLibrary();
  await new Promise(resolve => setTimeout(resolve, 10));
  release();
  await initial;
  const result = await running;
  assert.equal(result.aborted, false);
  assert.equal(result.metadataPending, false, "the in-flight pass finished inside the wait budget");
  assert.ok(windowListCalls >= 1, "refresh ran its own enrichment pass after the in-flight one");
  assert.equal(result.errors.length, 0);
});

test("refreshLibrary dispatches library-changed when metadata updates even after a launcher import", async () => {
  const events = [];
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: true, epic: false, gog: false } }),
      msp: {
        importLibraries: { run: async () => ({ imported: 1, linked: 0, importedIds: [] }) },
        library: { list: async () => [], verifyInstall: async () => ({ entriesFlagged: 0 }), measureSizes: async () => 0 },
      },
    },
    dispatchEvent: event => events.push(event.type),
  };
  await refreshLibrary({ metadataPass: async () => ({ busy: false, checked: 1, updated: 1, failed: 0 }) });
  assert.ok(
    events.filter(type => type === LIBRARY_CHANGED_EVENT).length >= 2,
    "launcher import event + refresh event for the metadata change"
  );
});

test("refreshLibrary folds the connected store accounts' owned library (deleted entries return) and reports its failure", async () => {
  const calls = [];
  const events = [];
  const storeAccountsImport = {
    run: async store => {
      calls.push(store);
      return { success: true, data: { imported: 1, linked: 0, existing: 0, errors: [] } };
    },
  };
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } }),
      msp: { library: { list: async () => [] }, storeAccountsImport },
    },
    dispatchEvent: event => events.push(event.type),
  };
  const quiet = { metadataPass: async () => ({ busy: false, checked: 0, updated: 0, failed: 0 }) };
  const result = await refreshLibrary(quiet);
  assert.deepEqual(calls, [""], "the owned fold runs over every connected account");
  assert.equal(result.stores.imported, 1, "the fold summary rides on the refresh result");
  assert.equal(events.filter(type => type === LIBRARY_CHANGED_EVENT).length, 1, "a restored game dispatches library-changed");

  globalThis.window.electron.msp.storeAccountsImport = {
    run: async () => {
      throw new Error("vault locked");
    },
  };
  const failed = await refreshLibrary(quiet);
  assert.deepEqual(failed.stores, null);
  assert.ok(failed.errors.some(line => /store accounts: vault locked/.test(line)), "a vault error is reported, not swallowed");
});


test("refreshLibrary reports busy while tracked startup work is still running", async () => {
  globalThis.window = {
    electron: {
      getSettings: async () => ({ mspGameLaunchers: { steam: false, epic: false, gog: false } }),
      msp: {
        library: {
          list: async () => [],
          verifyInstall: async () => ({ entriesFlagged: 0 }),
          measureSizes: async () => 0,
        },
        storeAccountsImport: { run: async () => ({ imported: 0, linked: 0, errors: [] }) },
      },
    },
    dispatchEvent: () => {},
  };
  let release;
  const gate = new Promise(resolve => {
    release = resolve;
  });
  const tracked = trackBackgroundWork(gate);
  const result = await refreshLibrary();
  assert.equal(result.busy, true, "startup imports/folds block a concurrent manual refresh");
  release();
  await tracked;
  const after = await refreshLibrary({ metadataPass: async () => ({ busy: false, failed: 0 }) });
  assert.notEqual(after.busy, true, "refresh runs once startup work settles");
});
