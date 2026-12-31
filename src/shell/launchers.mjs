/**
 * Official game launchers (Steam, Epic Games, GOG). Enabling one imports its
 * installed games into the library at startup and whenever the toggle is flipped
 * on; folder scans never pick these games up (their importers own them).
 */

import { integrationEnd, integrationStart, integrationUpdate } from "./integration.mjs";
import { runMetadataEnrichment, waitForMetadataIdle } from "./enrich.mjs";
import { markNewGames } from "./newMarks.mjs";
import { refreshConnectedStoreAccounts, storeOwnedChanged } from "./storeAccounts.mjs";

export const GAME_LAUNCHERS = [
  { id: "steam", name: "Steam", hint: "Installed Steam games" },
  { id: "epic", name: "Epic Games", hint: "Installed Epic games" },
  { id: "gog", name: "GOG", hint: "Installed GOG games" },
];

export const DEFAULT_LAUNCHERS = { steam: false, epic: false, gog: false };

export const LAUNCHERS_SETTING_KEY = "mspGameLaunchers";
export const LIBRARY_CHANGED_EVENT = "msp:library-changed";

/** Onboarding suggestion: every launcher starts switched on, the user opts out. */
export function suggestedLaunchers() {
  const out = {};
  for (const { id } of GAME_LAUNCHERS) out[id] = true;
  return out;
}

export function normalizeLaunchers(value) {
  const out = { ...DEFAULT_LAUNCHERS };
  if (value && typeof value === "object") {
    for (const { id } of GAME_LAUNCHERS) out[id] = Boolean(value[id]);
  }
  return out;
}

const inFlight = new Map();

/** Import the installed games of every enabled launcher. Dispatches msp:library-changed when new rows arrived. */
export async function syncGameLaunchers(launchers = {}) {
  const api = typeof window !== "undefined" ? window.electron?.msp?.importLibraries : null;
  if (!api || typeof api.run !== "function") return {};
  const results = {};
  let changed = false;
  const enabled = GAME_LAUNCHERS.filter(({ id }) => launchers && launchers[id]);
  if (!enabled.length) return results;
  integrationStart("launcher-scan", { label: "Scanning official launchers", detail: "Checking installed games…" });
  try {
  for (const { id, name } of enabled) {
    integrationUpdate("launcher-scan", { detail: `Scanning ${name}…` });
    try {
      // A launcher may be requested by both the startup scan and the Settings toggle — share one run.
      let job = inFlight.get(id);
      if (!job) {
        job = Promise.resolve(api.run({ source: id })).finally(() => inFlight.delete(id));
        inFlight.set(id, job);
      }
      const res = await job;
      const imported = Number((res && res.imported) || 0);
      const linked = Number((res && res.linked) || 0);
      results[id] = { imported, linked };
      if (res && Array.isArray(res.importedIds) && res.importedIds.length) markNewGames(res.importedIds);
      if (imported > 0 || linked > 0) changed = true;
    } catch (error) {
      results[id] = { error: (error && error.message) || String(error) };
    }
  }
  } finally {
    integrationEnd("launcher-scan");
  }
  if (changed && typeof window !== "undefined") window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
  return results;
}

/** Read the saved launcher toggles and scan every enabled official launcher (app start / manual refresh). */
export async function syncEnabledLaunchers() {
  const getSettings = typeof window !== "undefined" ? window.electron?.getSettings : null;
  if (typeof getSettings !== "function") return {};
  const settings = await getSettings().catch(() => null);
  const launchers = normalizeLaunchers(settings && settings[LAUNCHERS_SETTING_KEY]);
  if (!GAME_LAUNCHERS.some(({ id }) => launchers[id])) return {};
  return syncGameLaunchers(launchers);
}

const REFRESH_ENRICH_WAIT_MS = 30 * 1000;
const REFRESH_ENRICH_POLL_MS = 1500;
const ABORTED = Symbol("aborted");
const pendingWork = new Set();

/** Track background library work (startup imports/folds) so a manual Refresh cannot overlap it. */
export function trackBackgroundWork(promise) {
  const source = Promise.resolve(promise);
  pendingWork.add(source);
  const clear = () => pendingWork.delete(source);
  source.then(clear, clear);
  return source;
}

let libraryNotice = "";
export const LIBRARY_NOTICE_EVENT = "msp:library-notice";

/** Persistent library problem notice (survives route changes; shown above the library grid). */
export function setLibraryNotice(message) {
  libraryNotice = message ? String(message) : "";
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(LIBRARY_NOTICE_EVENT, { detail: { message: libraryNotice } }));
    } catch {
      // no window
    }
  }
}

export function getLibraryNotice() {
  return libraryNotice;
}

/** Race a pending promise (or null = timer only) against a timeout and an abort signal.
 * Resolves "resolved" | "rejected" | "timeout" | "aborted"; cleans up timer/listeners. */
function raceWait(pending, ms, signal) {
  return new Promise(resolve => {
    if (signal && signal.aborted) {
      resolve("aborted");
      return;
    }
    let done = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const finish = state => {
      if (done) return;
      done = true;
      cleanup();
      resolve(state);
    };
    const onAbort = () => finish("aborted");
    const timer = setTimeout(() => finish("timeout"), ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    if (pending) {
      Promise.resolve(pending).then(
        () => finish("resolved"),
        () => finish("rejected")
      );
    }
  });
}

/** Resolve with ABORTED as soon as the signal fires; the underlying IPC keeps running (tracked so
 * a new refresh cannot overlap it) and its late completion still notifies subscribers. */
function withAbort(promise, signal) {
  const source = trackBackgroundWork(promise);
  if (!signal) return source;
  if (signal.aborted) return Promise.resolve(ABORTED);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      resolve(ABORTED);
      source.then(
        () => {
          if (typeof window !== "undefined") {
            try {
              window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
            } catch {
              // no window
            }
          }
        },
        () => {}
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
    source.then(
      value => {
        cleanup();
        resolve(signal.aborted ? ABORTED : value);
      },
      error => {
        cleanup();
        if (signal.aborted) resolve(ABORTED);
        else reject(error);
      }
    );
  });
}

/** Wait for an in-flight enrichment promise (timeout / abort aware). */
function waitForIdle(idle, ms, signal) {
  return raceWait(idle, ms, signal);
}

/** Abort-aware wait: resolves false when the signal fires, true when the timer elapses. */
async function waitFor(ms, signal) {
  return (await raceWait(null, ms, signal)) === "timeout";
}

/**
 * Playnite-style Refresh library: verify installs, import newly installed launcher games,
 * re-measure install sizes (updates/uninstalls included) and refresh stale metadata + artwork.
 */
let activeRefresh = null;

export async function refreshLibrary(options = {}) {
  if (activeRefresh || pendingWork.size) {
    return {
      verified: null,
      launchers: {},
      stores: null,
      sized: 0,
      enriched: null,
      metadataPending: false,
      errors: [],
      warnings: [],
      aborted: false,
      busy: true,
    };
  }
  const run = runRefresh(options);
  activeRefresh = run;
  try {
    return await run;
  } finally {
    if (activeRefresh === run) activeRefresh = null;
  }
}

async function runRefresh({
  onChange,
  signal,
  metadataPass = runMetadataEnrichment,
  metadataWaitMs = REFRESH_ENRICH_WAIT_MS,
  metadataPollMs = REFRESH_ENRICH_POLL_MS,
} = {}) {
  const lib = typeof window !== "undefined" ? window.electron?.msp?.library : null;
  const result = {
    verified: null,
    launchers: {},
    stores: null,
    sized: 0,
    enriched: null,
    metadataPending: false,
    errors: [],
    warnings: [],
    aborted: false,
  };
  const fail = (where, error) => {
    const message = (error && error.message) || String(error);
    result.errors.push(`${where}: ${message}`);
  };
  const aborted = () => Boolean(signal && signal.aborted);
  if (aborted()) {
    result.aborted = true;
    return result;
  }
  let mutated = false; // verify/size changes; launcher imports dispatch their own event
  let launcherChanged = false;
  integrationStart("library-refresh", {
    label: "Refreshing library",
    detail: "Scanning game launchers…",
    done: 0,
    total: 5,
  });
  try {
    try {
      const scanned = await withAbort(syncEnabledLaunchers(), signal);
      if (scanned === ABORTED) {
        result.aborted = true;
        return result;
      }
      result.launchers = scanned || {};
    } catch (error) {
      fail("launcher import", error);
    }
    for (const [id, outcome] of Object.entries(result.launchers)) {
      if (outcome && outcome.error) fail(`launcher import (${id})`, outcome.error);
      if (outcome && (Number(outcome.imported) > 0 || Number(outcome.linked) > 0)) launcherChanged = true;
    }
    // Store accounts: actually refresh each connected account from its store first (new purchases
    // only exist in the vault after a network refresh), then fold the vault's owned library in
    // again so entries deleted from the library come back like Playnite's refresh.
    try {
      integrationUpdate("library-refresh", { detail: "Refreshing store accounts…", done: 1 });
      const synced = await withAbort(refreshConnectedStoreAccounts(signal), signal);
      if (synced && synced !== ABORTED) {
        for (const line of Array.isArray(synced.errors) ? synced.errors : []) {
          fail("store accounts", new Error(line));
        }
        for (const line of Array.isArray(synced.warnings) ? synced.warnings : []) {
          result.warnings.push(line);
        }
      }
      if (synced === ABORTED || (synced && synced.aborted)) {
        result.aborted = true;
        return result;
      }
      const owned = (synced && synced.owned) || null;
      result.stores = owned;
      if (storeOwnedChanged(owned)) launcherChanged = true;
    } catch (error) {
      fail("store accounts", error);
    }
    if (aborted()) {
      result.aborted = true;
      return result;
    }
    integrationUpdate("library-refresh", { detail: "Checking installed games…", done: 2 });
    if (lib && typeof lib.verifyInstall === "function") {
      try {
        const verified = await withAbort(lib.verifyInstall(), signal);
        if (verified === ABORTED) {
          result.aborted = true;
          return result;
        }
        result.verified = verified;
        if (result.verified && Number(result.verified.entriesFlagged) > 0) mutated = true;
      } catch (error) {
        fail("installed check", error);
      }
    }
    if (aborted()) {
      result.aborted = true;
      return result;
    }
    integrationUpdate("library-refresh", { detail: "Measuring game sizes…", done: 3 });
    if (lib && typeof lib.measureSizes === "function") {
      try {
        const sized = await withAbort(lib.measureSizes({ force: true }), signal);
        if (sized === ABORTED) {
          result.aborted = true;
          return result;
        }
        result.sized = Number(sized) || 0;
        if (result.sized > 0) mutated = true;
      } catch (error) {
        fail("size measurement", error);
      }
    }
    if (aborted()) {
      result.aborted = true;
      return result;
    }
    integrationUpdate("library-refresh", { detail: "Refreshing metadata and artwork…", done: 4 });
    try {
      let enriched = await withAbort(metadataPass({ onChange }), signal);
      if (enriched === ABORTED) {
        result.aborted = true;
        return result;
      }
      if (enriched && enriched.busy) {
        // An automatic pass may hold the single-flight slot; wait for its promise (bounded),
        // then run our own pass so the refreshed library is covered. Injected passes without an
        // idle hook fall back to bounded polling.
        const idle = waitForMetadataIdle();
        if (idle) {
          const state = await waitForIdle(idle, metadataWaitMs, signal);
          if (aborted() || state === "aborted") {
            result.aborted = true;
            return result;
          }
          if (state === "rejected") {
            fail("metadata", new Error("the in-flight metadata refresh failed"));
            enriched = null; // do not report it as pending or retry silently
          } else if (state === "resolved") {
            enriched = await withAbort(metadataPass({ onChange }), signal);
            if (enriched === ABORTED) {
              result.aborted = true;
              return result;
            }
          }
        } else {
          const deadline = Date.now() + metadataWaitMs;
          while (enriched && enriched.busy && Date.now() < deadline && !aborted()) {
            const waited = await waitFor(metadataPollMs, signal);
            if (!waited || aborted()) break;
            enriched = await withAbort(metadataPass({ onChange }), signal);
            if (enriched === ABORTED) {
              result.aborted = true;
              return result;
            }
          }
        }
      }
      if (aborted()) {
        result.aborted = true;
        return result;
      }
      if (enriched && enriched.busy) result.metadataPending = true;
      result.enriched = enriched;
      if (enriched && !enriched.busy) {
        if (Number(enriched.updated) > 0) mutated = true;
        const failedCount = Number(enriched.failed) || 0;
        if (failedCount > 0) {
          fail(
            "metadata",
            new Error(`${failedCount} ${failedCount === 1 ? "game" : "games"} failed${enriched.stopped ? ", pass stopped early" : ""}`)
          );
        } else if (enriched.stopped && (Number(enriched.checked) > 0 || Number(enriched.pending) > 0)) {
          fail("metadata", new Error("metadata scan stopped early"));
        }
      }
    } catch (error) {
      fail("metadata", error);
    }
    let detail = "Library is up to date";
    if (result.errors.length) {
      detail = `Finished with ${result.errors.length} ${result.errors.length === 1 ? "issue" : "issues"}`;
    } else if (result.warnings.length) {
      detail = `Library refreshed with ${result.warnings.length} ${result.warnings.length === 1 ? "warning" : "warnings"}`;
    } else if (result.metadataPending) {
      detail = "Library refreshed; metadata is still running";
    }
    integrationUpdate("library-refresh", { detail, done: 5 });
    return result;
  } finally {
    integrationEnd("library-refresh");
    const shouldDispatch = mutated || (!result.aborted && !launcherChanged);
    if (shouldDispatch && typeof window !== "undefined") {
      try {
        window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
      } catch {
        // no window (tests)
      }
    }
  }
}
