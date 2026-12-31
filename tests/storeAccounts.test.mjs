import test from "node:test";
import assert from "node:assert/strict";
import { NEW_MARKS_KEY } from "../src/shell/newMarks.mjs";

// minimal localStorage + window stubs
const store = new Map();
globalThis.localStorage = {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
};
const calls = [];
globalThis.window = {
  dispatchEvent: () => {},
  electron: {
    storeAccounts: {
      state: async () => ({ success: true, data: { accounts: [{ store: "epic", connected: true }, { store: "gog", connected: true }] } }),
      refresh: async store => {
        calls.push(`refresh:${store}`);
        if (store === "epic" && globalThis.__hangEpic) {
          return new Promise((_, reject) => {
            globalThis.__rejectEpic = reject;
          });
        }
        if (store === "gog" && globalThis.__failGog) return { success: false, error: "GOG session expired" };
        if (store === "epic" && globalThis.__warnEpic) {
          return { success: true, data: { accounts: [{ store: "epic", warning: "1 Epic catalog lookup failed. Try refreshing again." }] } };
        }
        return { success: true, data: { accounts: [] } };
      },
      cancel: async store => {
        calls.push(`cancel:${store}`);
        if (store === "epic" && globalThis.__rejectEpic) {
          const reject = globalThis.__rejectEpic;
          globalThis.__rejectEpic = null;
          reject(new Error("Account operation cancelled."));
        }
        return { success: true, data: {} };
      },
    },
    msp: {
      storeAccountsImport: {
        run: async store => {
          calls.push(`import:${store}`);
          return { success: true, data: { imported: 0, linked: 0, errors: [] } };
        },
      },
    },
  },
};

const mod = await import("../src/shell/storeAccounts.mjs");

test("auto refresh follows the local date and ignores the legacy UTC stamp", async () => {
  store.clear();
  calls.length = 0;
  globalThis.__failGog = false;
  // legacy UTC-date stamp from the old code path must not suppress today's refresh
  store.set("mspStoreAutoRefreshAt", "2026-12-31");
  const first = await mod.autoRefreshStoreAccounts({});
  assert.equal(first.refreshed, 2);
  assert.deepEqual(calls, ["refresh:epic", "refresh:gog", "import:"]);
  const stampKey = "mspStoreAutoRefreshLocalDate";
  assert.match(store.get(stampKey) || "", /^\d{4}-\d{2}-\d{2}$/);
  const second = await mod.autoRefreshStoreAccounts({});
  assert.equal(second.refreshed, 0, "second start on the same local day skips");
  calls.length = 0;
  const off = await mod.autoRefreshStoreAccounts({ mspStoreAutoRefresh: false });
  assert.equal(off.refreshed, 0);
  assert.deepEqual(calls, ["import:"], "auto-refresh off still folds the vault once for restore");
});

test("manual refresh forces a network sync even when the daily stamp is set and reports per-store errors", async () => {
  store.clear();
  calls.length = 0;
  store.set("mspStoreAutoRefreshLocalDate", "2999-01-01");
  globalThis.__failGog = true;
  const result = await mod.refreshConnectedStoreAccounts();
  assert.equal(result.refreshed, 1);
  assert.deepEqual(result.errors, ["gog: GOG session expired"]);
  assert.deepEqual(calls, ["refresh:epic", "refresh:gog", "import:"]);
  globalThis.__failGog = false;
});

test("aborting a manual refresh cancels the store jobs and skips the owned fold", async () => {
  store.clear();
  calls.length = 0;
  globalThis.__hangEpic = true;
  const controller = new AbortController();
  const pending = mod.refreshConnectedStoreAccounts(controller.signal);
  await new Promise(resolve => setTimeout(resolve, 10));
  controller.abort();
  const result = await pending;
  globalThis.__hangEpic = false;
  assert.equal(result.aborted, true);
  assert.equal(result.refreshed, 1, "GOG finished before the abort; Epic was cancelled");
  assert.deepEqual(calls, ["refresh:epic", "refresh:gog", "cancel:epic"], "only the still-running store is cancelled");
  assert.ok(!calls.includes("import:"), "no fold after abort");
});

test("store warnings and newly imported ids reach the caller and the new-marks store", async () => {
  store.clear();
  calls.length = 0;
  globalThis.__warnEpic = true;
  const result = await mod.refreshConnectedStoreAccounts();
  globalThis.__warnEpic = false;
  assert.ok(result.warnings.some(line => line === "epic: 1 Epic catalog lookup failed. Try refreshing again."));
  assert.equal(result.errors.length, 0);
  assert.equal(result.refreshed, 2);

  const importApi = globalThis.window.electron.msp.storeAccountsImport;
  const original = importApi.run;
  store.delete(NEW_MARKS_KEY);
  importApi.run = async () => ({ success: true, data: { imported: 1, importedIds: ["g-new"], errors: [] } });
  try {
    await mod.importStoreOwned("");
  } finally {
    importApi.run = original;
  }
  const marks = JSON.parse(store.get(NEW_MARKS_KEY) || "null");
  assert.ok(marks && marks.games["g-new"], "imported games are marked new for the hub pill");
});
