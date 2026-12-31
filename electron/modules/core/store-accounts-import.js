/**
 * Store accounts → MySweetLauncher library.
 *
 * The store-accounts vault (electron/modules/store-accounts, upstream) holds each connected
 * Steam / Epic / GOG account's owned library. This module folds it into the SQLite library:
 *
 *   - every owned game gets a library row + its Store: category (Store: 🔵Steam🔵 …)
 *   - owned-but-not-installed titles become external entries with installed = 0, so they
 *     show up in their Store view and in search only (collections stay installed-only)
 *   - Steam playtime + last played from GetOwnedGames raise the library playtime (never shrink)
 *   - the Steam wishlist merges into the local mspWishlist setting
 *
 * IPC: msp:storeAccounts:import (store name, or "" = every connected account).
 */
const path = require("node:path");
const { steamLocalStats, steamRoots } = require("./steam-local");

const STORE_META = {
  steam: { label: "Steam", category: "Store: 🔵Steam🔵" },
  epic: { label: "Epic Games", category: "Store: 🔵Epic Games🔵" },
  gog: { label: "GOG", category: "Store: 🔵GOG🔵" },
};

function importOptions(settings) {
  const raw = (settings && settings.mspStoreImportOptions) || {};
  const games = raw.games !== false;
  return {
    games,
    // playtime rides on the owned entries, so it needs the games switch
    playtime: games && raw.playtime !== false,
    wishlist: raw.wishlist !== false,
  };
}

/**
 * Connected accounts straight from the vault (no sign-in, no network).
 * Returns { accounts, vaultError } — vaultError is set when the vault itself cannot be opened,
 * which must be reported rather than looking like "0 owned games".
 */
function readAccounts() {
  const { app, safeStorage } = require("electron");
  const { STORES, createVault } = require("../store-accounts/vault");
  let vault;
  try {
    vault = createVault(path.join(app.getPath("userData"), "store-accounts"), safeStorage);
  } catch (error) {
    return { accounts: [], vaultError: `Store account vault unavailable: ${error.message || "unknown error"}` };
  }
  const accounts = STORES.map(store => {
    let record = null;
    let error = null;
    try {
      record = vault.read(store);
    } catch (failure) {
      error = failure.message;
    }
    return {
      store,
      connected: Boolean(record),
      displayName: record?.displayName || "",
      lastSync: record?.lastSync || null,
      games: Array.isArray(record?.games) ? record.games : [],
      wishlist: Array.isArray(record?.wishlist) ? record.wishlist : [],
      error,
    };
  });
  return { accounts, vaultError: null };
}

/** Ids the installed-game scanners see on this PC — same rules as the Official game launchers toggles. */
function installedExternalIds(store, importer) {
  const ids = new Set();
  const take = scan => {
    for (const entry of (scan && scan.entries) || []) {
      if ((!entry.source || entry.source === store) && entry.installed !== false && entry.externalId) {
        ids.add(String(entry.externalId));
      }
    }
  };
  try {
    if (store === "steam") take(importer.scanSteam({}));
    else if (store === "epic") {
      take(importer.scanHeroic({}));
      take(importer.scanEpicLocal({}));
    } else if (store === "gog") take(importer.scanHeroic({}));
  } catch {
    // A missing launcher or unreadable file simply means "nothing detected as installed"
  }
  return ids;
}

/** Merge the Steam wishlist into the local mspWishlist array → { added, value }. */
function mergeWishlist(wishlist, settings) {
  const current = Array.isArray(settings && settings.mspWishlist) ? settings.mspWishlist : [];
  const byId = new Map(current.map(item => [String(item.appid), item]));
  let added = 0;
  for (const wish of wishlist || []) {
    const id = String((wish && wish.id) || "");
    if (!id || byId.has(id)) continue;
    byId.set(id, {
      appid: id,
      name: wish.name || id,
      addedAt: wish.addedAt || new Date().toISOString(),
      source: "steam",
    });
    added++;
  }
  return { added, value: [...byId.values()] };
}

/**
 * Core of the owned-library import. `accounts` are vault records ({store, games, wishlist}).
 * Returns the summary; a non-null `wishlist` entry is the merged mspWishlist array to persist.
 */
async function importFromAccounts({ db, library, importer, accounts, options, settings, detectInstalled }) {
  const summary = {
    stores: {},
    imported: 0,
    linked: 0,
    existing: 0,
    playtimeChanged: 0,
    installedChanged: 0,
    achievementsUnlocked: 0,
    wishlistAdded: 0,
    wishlist: null,
    importedIds: [],
    errors: [],
  };
  const detect = detectInstalled || (store => installedExternalIds(store, importer));
  for (const account of accounts) {
    const meta = STORE_META[account.store];
    if (!meta || !account.connected) continue;
    const playtimeBefore = new Map(
      db
        .prepare("SELECT id, playtime_seconds AS s FROM games")
        .all()
        .map(row => [row.id, Number(row.s)])
    );
    let result = { imported: 0, linked: 0, existing: 0 };
    const installedKeys = () =>
      new Set(
        db
          .prepare("SELECT source || ':' || external_id AS k FROM external_entries WHERE installed = 1")
          .all()
          .map(row => row.k)
      );
    const installedBefore = installedKeys();
    if (options.games) {
      const installed = detect(account.store);
      // Steam's keyless on-disk stats travel with the owned import too: unlocks from
      // appcache/stats and playtime from localconfig when the account API had none.
      // `steamLocal` is injectable so tests never read the machine's real Steam install.
      let localStats = null;
      if (account.store === "steam") {
        localStats = options.steamLocal !== undefined ? options.steamLocal : steamLocalStats(steamRoots());
      }
      const entries = [];
      for (const game of account.games || []) {
        if (!game || !game.id || !game.name) continue;
        const id = String(game.id);
        const existing = db
          .prepare("SELECT installed FROM external_entries WHERE source = ? AND external_id = ?")
          .get(account.store, id);
        const shortId = account.store === "epic" ? id.split(":").pop() : id;
        const isInstalled =
          installed.has(id) || installed.has(shortId) || Boolean(existing && Number(existing.installed) === 1);
        const localPlay = localStats ? localStats.playtime(id) : null;
        const localAchievements = localStats ? localStats.achievements(id) : null;
        let playtimeSeconds = Number(game.playTime) || 0;
        if (!playtimeSeconds && localPlay && localPlay.seconds > 0) playtimeSeconds = localPlay.seconds;
        const lastPlayed = game.lastPlayed || (localPlay && localPlay.lastPlayed) || "";
        entries.push({
          source: account.store,
          externalId: id,
          name: String(game.name),
          installPath: "",
          executable: "",
          installed: Boolean(isInstalled),
          sizeBytes: null,
          categories: [meta.category],
          ...(options.playtime && playtimeSeconds > 0 ? { playtimeSeconds } : {}),
          ...(options.playtime && lastPlayed ? { lastPlayed } : {}),
          ...(localAchievements ? { steamAchievements: localAchievements } : {}),
        });
      }
      try {
        // scannedSources: [] — the owned list must never flag installed entries as missing
        result = await importer.importEntries({ db, entries, library, scannedSources: [] });
      } catch (error) {
        summary.errors.push(`${meta.label}: ${error.message}`);
      }
      summary.imported += Number(result.imported) || 0;
      summary.linked += Number(result.linked) || 0;
      summary.existing += Number(result.existing) || 0;
      summary.achievementsUnlocked += Number(result.achievementsUnlocked) || 0;
      if (Array.isArray(result.importedIds)) {
        for (const id of result.importedIds) summary.importedIds.push(id);
      }
    }
    if (options.wishlist && account.store === "steam" && (account.wishlist || []).length) {
      const merged = mergeWishlist(account.wishlist, settings);
      if (merged.added) {
        summary.wishlist = merged.value;
        summary.wishlistAdded += merged.added;
      }
    }
    let raised = 0;
    for (const row of db.prepare("SELECT id, playtime_seconds AS s FROM games").all()) {
      if (Number(row.s) > (playtimeBefore.get(row.id) || 0)) raised++;
    }
    summary.playtimeChanged += raised;
    // an owned game that just got installed flips installed 0 -> 1 with no import count (the flag
    // is sticky here, so only appearances show up — the local scanners flag vanished installs)
    const installedAfter = installedKeys();
    for (const key of installedAfter) if (!installedBefore.has(key)) summary.installedChanged++;
    summary.stores[account.store] = {
      games: (account.games || []).length,
      imported: Number(result.imported) || 0,
      linked: Number(result.linked) || 0,
      existing: Number(result.existing) || 0,
    };
  }
  return summary;
}

async function runImport({ store = "" } = {}) {
  const { getSettingsManager } = require("./settings");
  const msp = require("./msp");
  const library = require("./library");
  const importer = require("./library-import");
  const db = msp.getDb();
  const settings = getSettingsManager().getSettings();
  const options = importOptions(settings);
  const { accounts: all, vaultError } = readAccounts();
  const inScope = all.filter(account => !store || account.store === store);
  const accounts = inScope.filter(account => account.connected);
  const summary = await importFromAccounts({ db, library, importer, accounts, options, settings });
  if (summary.wishlist) getSettingsManager().updateSetting("mspWishlist", summary.wishlist);
  delete summary.wishlist;
  // a connected store whose vault record failed to decrypt must say so, not look like "0 games"
  if (vaultError) summary.errors.push(vaultError);
  for (const account of inScope) {
    if (!account.error) continue;
    const label = (STORE_META[account.store] || {}).label || account.store;
    summary.errors.push(`${label}: ${account.error}`);
  }
  return summary;
}

function registerStoreAccountImportHandlers() {
  const { ipcMain } = require("electron");
  ipcMain.handle("msp:storeAccounts:import", async (_event, store) => {
    try {
      return { success: true, data: await runImport({ store: typeof store === "string" ? store : "" }) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = {
  runImport,
  readAccounts,
  importFromAccounts,
  importOptions,
  mergeWishlist,
  registerStoreAccountImportHandlers,
  STORE_META,
};
