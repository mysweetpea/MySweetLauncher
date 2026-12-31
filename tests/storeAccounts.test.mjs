import test from "node:test";
import assert from "node:assert/strict";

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
        if (store === "gog" && globalThis.__failGog) return { success: false, error: "GOG session expired" };
        return { success: true, data: { games: 1 } };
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
  assert.deepEqual(calls, ["refresh:epic", "import:epic", "refresh:gog", "import:gog"]);
  const stampKey = "mspStoreAutoRefreshLocalDate";
  assert.match(store.get(stampKey) || "", /^\d{4}-\d{2}-\d{2}$/);
  const second = await mod.autoRefreshStoreAccounts({});
  assert.equal(second.refreshed, 0, "second start on the same local day skips");
  const off = await mod.autoRefreshStoreAccounts({ mspStoreAutoRefresh: false });
  assert.equal(off.refreshed, 0);
});

test("manual refresh forces a network sync even when the daily stamp is set and reports per-store errors", async () => {
  store.clear();
  calls.length = 0;
  store.set("mspStoreAutoRefreshLocalDate", "2999-01-01");
  globalThis.__failGog = true;
  const result = await mod.refreshConnectedStoreAccounts();
  assert.equal(result.refreshed, 1);
  assert.deepEqual(result.errors, ["gog: GOG session expired"]);
  assert.deepEqual(calls, ["refresh:epic", "import:epic", "refresh:gog"]);
  globalThis.__failGog = false;
});
