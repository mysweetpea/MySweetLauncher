/**
 * Store accounts (Settings → Launcher → Store accounts).
 *
 * Renders the upstream store-accounts vault (connect / refresh / disconnect) and runs our
 * owned-library import (msp:storeAccounts:import) after a connect or refresh: owned games get
 * a library row + Store category, Steam playtime raises the library playtime, and the Steam
 * wishlist merges into the local mspWishlist setting.
 */
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import { markNewGames } from "./newMarks.mjs";

export const STORE_ACCOUNT_ROWS = [
  { store: "steam", label: "Steam" },
  { store: "epic", label: "Epic Games" },
  { store: "gog", label: "GOG" },
];

export const STORE_IMPORT_OPTIONS_KEY = "mspStoreImportOptions";
export const STORE_AUTO_REFRESH_KEY = "mspStoreAutoRefresh";
const AUTO_REFRESH_STAMP = "mspStoreAutoRefreshLocalDate";

const storeApi = () => (typeof window !== "undefined" ? window.electron?.storeAccounts : null);

/** storeAccounts IPC answers { success, data | error } — unwrap to data or throw the message. */
function unwrap(result, fallback) {
  if (result && result.success === false) throw new Error(result.error || fallback || "Store account request failed");
  return result && typeof result === "object" && "data" in result ? result.data : result;
}

export function normalizeImportOptions(value) {
  const raw = value && typeof value === "object" ? value : {};
  return {
    games: raw.games !== false,
    playtime: raw.playtime !== false,
    wishlist: raw.wishlist !== false,
  };
}

export async function storeAccountsState() {
  const api = storeApi();
  if (!api || typeof api.state !== "function") {
    return { available: false, secureStorage: false, accounts: [] };
  }
  try {
    const data = unwrap(await api.state(), "Could not read the store accounts");
    return {
      available: true,
      secureStorage: data?.secureStorage !== false,
      accounts: Array.isArray(data?.accounts) ? data.accounts : [],
    };
  } catch (error) {
    return { available: true, secureStorage: true, accounts: [], error: error.message };
  }
}

/** Summary counters that mean the owned fold changed library / Discover state. */
const OWNED_CHANGE_FIELDS = ["imported", "linked", "playtimeChanged", "installedChanged", "achievementsUnlocked", "wishlistAdded"];

/** Did the owned fold change anything the library / Discover views care about? */
export function storeOwnedChanged(summary) {
  return Boolean(summary && OWNED_CHANGE_FIELDS.some(field => (Number(summary[field]) || 0) > 0));
}

/** Fold the vault's owned library into the SQLite library (games, playtime, wishlist). */
export async function importStoreOwned(store = "") {
  const api = window.electron?.msp?.storeAccountsImport;
  if (!api || typeof api.run !== "function") return null;
  const summary = unwrap(await api.run(store || ""), "Could not import the owned library");
  // store-account additions get the hub's "N new" pill just like wizard / folder / launcher imports
  if (summary && Array.isArray(summary.importedIds) && summary.importedIds.length) {
    markNewGames(summary.importedIds);
  }
  // playtime / wishlist change app state too — the library and Discover reload on this event
  if (storeOwnedChanged(summary)) {
    window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
  }
  return summary;
}

export async function connectStoreAccount(store) {
  if (!storeApi()) throw new Error("Store accounts are not available in this build.");
  unwrap(await storeApi().connect(store), "Could not connect the store account");
  return importStoreOwned(store);
}

export async function refreshStoreAccount(store) {
  if (!storeApi()) throw new Error("Store accounts are not available in this build.");
  unwrap(await storeApi().refresh(store), "Could not refresh the store account");
  return importStoreOwned(store);
}

export async function disconnectStoreAccount(store) {
  if (!storeApi()) throw new Error("Store accounts are not available in this build.");
  return unwrap(await storeApi().disconnect(store), "Could not disconnect the store account");
}

export async function cancelStoreAccount(store) {
  if (!storeApi()) return null;
  return unwrap(await storeApi().cancel(store), "Could not cancel");
}

/** One-line summary of an import run, for the settings card note. */
export function summarizeImport(summary) {
  if (!summary) return "";
  const parts = [];
  if (summary.imported) parts.push(`${summary.imported} new game${summary.imported === 1 ? "" : "s"}`);
  if (summary.linked) parts.push(`${summary.linked} linked`);
  if (summary.playtimeChanged) parts.push(`${summary.playtimeChanged} with more playtime`);
  if (summary.installedChanged) parts.push(`${summary.installedChanged} now installed`);
  if (summary.achievementsUnlocked) parts.push(`${summary.achievementsUnlocked} achievements unlocked`);
  if (summary.wishlistAdded) parts.push(`${summary.wishlistAdded} wishlisted`);
  if (Array.isArray(summary.errors) && summary.errors.length) parts.push(summary.errors.join("; "));
  return parts.length ? `Library updated: ${parts.join(" · ")}.` : "Your library is already up to date.";
}

/** Fold the cached vault once; collect thrown and summary errors into `errors`. */
async function foldOwned(errors) {
  let owned = null;
  try {
    owned = await importStoreOwned("");
    for (const line of owned && Array.isArray(owned.errors) ? owned.errors : []) errors.push(String(line));
  } catch (error) {
    errors.push((error && error.message) || String(error));
  }
  return owned;
}

/** Local calendar date (YYYY-MM-DD): the auto-refresh day follows the user's clock, not UTC. */
function localDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Refresh every connected account from its store (network) and fold its owned library in.
 * One failing store never blocks the next. Never gated by the daily stamp — used by the
 * library Refresh button and by the once-a-day startup pass.
 */
export async function refreshConnectedStoreAccounts(signal) {
  const state = await storeAccountsState();
  const rows = Array.isArray(state.accounts) ? state.accounts : [];
  const connected = rows.filter(account => account.connected && !account.busy);
  const errors = [];
  const warnings = [];
  if (state && state.error) errors.push(String(state.error));
  for (const account of rows) {
    if (account.connected && account.busy) warnings.push(`${account.store}: refresh already running — skipped`);
  }
  const api = storeApi();
  const inFlight = new Set(connected.map(account => account.store));
  const cancelAll = () => {
    for (const store of inFlight) {
      inFlight.delete(store);
      try {
        const result = api && typeof api.cancel === "function" ? api.cancel(store) : null;
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {
        // best-effort cancellation
      }
    }
  };
  if (signal) {
    if (signal.aborted) cancelAll();
    else signal.addEventListener("abort", cancelAll, { once: true });
  }
  let refreshed = 0;
  let aborted = Boolean(signal && signal.aborted);
  try {
    // stores use isolated sessions, so refresh them in parallel; one failure never blocks the rest
    const outcomes = await Promise.all(
      connected.map(async account => {
        if (signal && signal.aborted) return { aborted: true };
        if (!api || typeof api.refresh !== "function") {
          return { error: `${account.store}: Store account refresh is unavailable in this build.` };
        }
        try {
          const data = unwrap(await api.refresh(account.store), "Could not refresh the store account");
          inFlight.delete(account.store);
          const notes = [];
          const rowErrors = [];
          for (const row of Array.isArray(data && data.accounts) ? data.accounts : []) {
            if (!row || row.store !== account.store) continue;
            if (row.error) rowErrors.push(`${row.store}: ${row.error}`);
            else if (row.warning) notes.push(`${row.store}: ${row.warning}`);
          }
          // partial Epic catalog failures come back as per-account warnings (not thrown)
          return { ok: true, notes, rowErrors };
        } catch (error) {
          inFlight.delete(account.store);
          if (signal && signal.aborted) return { aborted: true };
          return { error: `${account.store}: ${(error && error.message) || String(error)}` };
        }
      })
    );
    for (const outcome of outcomes) {
      if (outcome.aborted) aborted = true;
      else if (outcome.ok) {
        refreshed++;
        warnings.push(...(outcome.notes || []));
        errors.push(...(outcome.rowErrors || []));
      } else if (outcome.error) errors.push(outcome.error);
    }
  } finally {
    if (signal) signal.removeEventListener("abort", cancelAll);
  }
  const owned = aborted ? null : await foldOwned(errors);
  return { refreshed, errors, warnings, owned, aborted };
}

/**
 * Once a day on startup (setting mspStoreAutoRefresh): refresh every connected account and
 * re-import its owned library. Returns { refreshed, errors } (0 refreshed = nothing to do).
 */
export async function autoRefreshStoreAccounts(settings) {
  const enabled = !(settings && settings[STORE_AUTO_REFRESH_KEY] === false);
  const today = localDate();
  let last = "";
  try {
    last = localStorage.getItem(AUTO_REFRESH_STAMP) || "";
  } catch {
    // private mode / storage blocked — still refresh, just never stamp the date
  }
  if (enabled && last !== today) {
    const result = await refreshConnectedStoreAccounts();
    // Offline start (nothing refreshed) retries on the next launch instead of waiting a day
    if (result.refreshed > 0) {
      try {
        localStorage.setItem(AUTO_REFRESH_STAMP, today);
      } catch {
        // ignore
      }
    }
    return result;
  }
  // already refreshed today (or auto-refresh off): still fold the cached vault once for restore
  const errors = [];
  const owned = await foldOwned(errors);
  return { refreshed: 0, errors, warnings: [], owned, aborted: false };
}
