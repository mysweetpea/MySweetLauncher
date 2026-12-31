/**
 * Electron glue for the Goldberg ColdClientLoader (VG-14): `msp:goldberg:{status,prepare,restore}`.
 */

const fs = require("fs");
const path = require("path");
const { ipcMain, dialog, BrowserWindow } = require("electron");
const msp = require("./msp");
const library = require("./library");
const goldberg = require("./goldberg");
const achievements = require("./achievements");
const uplay = require("./uplay");
const os = require("os");
const { activeOwnPrefixRoot } = require("./prefixPaths");
const launch = require("./launch");

const schemaState = require("./achievement-schema");

function sameAppid(a, b) {
  const na = String(a || "").replace(/^0+/, "");
  const nb = String(b || "").replace(/^0+/, "");
  return Boolean(na && nb && na === nb);
}

function dbKv(db) {
  return {
    get: key => {
      const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key);
      return row ? row.value : null;
    },
    set: (key, value) => {
      db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(key, String(value));
    },
  };
}

/** Verified-empty Steam schema for this game/appid (schema gate "empty" state), not merely unfetched. */
function noSteamAchievementsOnSteam(db, gameId, appid, usingLoader) {
  if (usingLoader) return false;
  const state = schemaState.readSchemaState(dbKv(db), gameId);
  return Boolean(state && state.state === "empty" && sameAppid(state.appid, appid));
}

function kickWatcher() {
  try {
    require("./achievements-ipc").tick({ force: true });
  } catch {
    // watcher not running — the plan rebuilds on the next 60 s cycle
  }
}

function readFileSafe(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Detection roots for a launch target: the working dir (same scan buildPlan uses, so the card and
 * the watcher agree on emulator families living in a sibling bin folder like KCD2's Bin/Win64Shared)
 * plus the exe folder when it sits inside it.
 */
function detectGame(t) {
  try {
    return achievements.detectEmulator(t.appDir || t.exeDir, t.extraDirs || []);
  } catch {
    return null;
  }
}

/** Steam appid from any place the library already knows it (links, achieved meta, external entry, emulator files). */
function steamAppidFor(db, game, detected) {
  const bound = achievements.resolveBoundAppid(db, game.id);
  if (bound) return bound;
  if (detected && detected.appid) return detected.appid;
  return "";
}

function target(game) {
  const cfg = game.launchConfig || {};
  if (!cfg.executable || !/\.exe$/i.test(cfg.executable)) {
    return {
      ok: false,
      reasonCode: "need-exe",
      reason: "Set the game's launch executable to a Windows .exe first (Launch options).",
    };
  }
  // same resolution as buildPlan (expandHome + homedir-relative, game-level install_dir fallback)
  const { workDir, exePath } = launch.resolveLaunchDirs(
    { ...cfg, installDir: game.installDir || "" },
    { homedir: os.homedir(), requireExePath: true }
  );
  const exeDir = exePath ? path.dirname(exePath) : "";
  if (!exeDir) {
    return {
      ok: false,
      reasonCode: "need-exe",
      reason: "Set the game's working folder (Launch options) so its launch executable can be resolved.",
    };
  }
  const { appDir, extraDirs } = launch.emulatorScanRoots({ workDir, exeDir });
  return { ok: true, cfg, exeDir, exeName: path.basename(exePath), appDir, extraDirs };
}

function gameRunning(dir) {
  try {
    return launch.folderProcessRunning(dir);
  } catch {
    return false;
  }
}

function status(_event, gameId) {
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  const t = target(game);
  let requiredLoader = "";
  let archError = "";
  try {
    if (t.ok) requiredLoader = goldberg.loaderForExe(path.join(t.exeDir, t.exeName));
  } catch (error) {
    // Goldberg ships no loader for this PE machine — report it instead of offering a switch that fails
    archError = error && error.message ? error.message : String(error);
  }
  const payload = goldberg.payloadStatusFor(msp.xdgDataDir(), requiredLoader);
  // Steam-library games (runner "steam" / steam:// target) are launched and tracked by Steam itself —
  // no emulator switch belongs on them. (A DRM-free Steam-build copy launched via a Proton .exe is not
  // exempt: that is exactly the case where Goldberg is useful.)
  const cfg = game.launchConfig || {};
  if (cfg.runner === "steam" || /^steam:\/\//i.test(String(cfg.executable || ""))) {
    return {
      ready: false,
      exempt: true,
      reasonCode: "steam",
      payload: payload.ready,
      reason: "Steam games are launched and tracked through Steam.",
    };
  }
  if (!t.ok) return { ready: false, reasonCode: t.reasonCode || "need-exe", reason: t.reason, payload: payload.ready };
  if (archError) return { ready: false, reasonCode: "arch", reason: archError, payload: payload.ready };
  const loaderTarget = goldberg.isLoaderName(path.basename(t.cfg.executable));
  // A TENOKE release keeps its own steam_api emulator DLL: the loader alone isn't Goldberg until the swap ran
  const tenokePending = loaderTarget && !goldberg.tenokeSwapped(t.exeDir);
  const usingLoader = loaderTarget && !tenokePending;
  const detected = detectGame(t);
  // Manual override (user-picked family/appid/state file) wins; else Goldberg when our loader took
  // over, TENOKE while a TENOKE release still runs its own DLL, else whatever detectEmulator found.
  const override = achievements.readEmulatorOverride(db, gameId);
  const expectedAppid = steamAppidFor(db, game, detected);
  let emulator = null;
  if (override) {
    emulator = {
      ...achievements.emulatorInfo(override.emulator),
      appid: override.appid || (detected && detected.appid ? detected.appid : ""),
    };
  } else if (usingLoader) {
    emulator = { ...achievements.emulatorInfo("goldberg"), appid: detected && detected.appid ? detected.appid : "" };
  } else if (tenokePending) {
    emulator = { ...achievements.emulatorInfo("tenoke"), appid: detected && detected.appid ? detected.appid : "" };
  } else if (detected) {
    emulator = { ...achievements.emulatorInfo(detected.emulator), appid: detected.appid || "" };
  }
  const active = Boolean(emulator && emulator.supported);
  const detectedAppid = emulator && emulator.appid ? String(emulator.appid) : detected && detected.appid ? String(detected.appid) : "";
  // buildPlan exempts pins that resolve the mismatch (appid or state file), so the card says the same
  const overrideResolvesMismatch = Boolean(override && (override.appid || override.statePath));
  const appidMismatch = !overrideResolvesMismatch && Boolean(expectedAppid && detectedAppid && expectedAppid !== detectedAppid);
  const emulatorFamilies = achievements.emulatorFamilyOptions();
  // the switch gate follows the effective family (same inputs prepare() passes to switchGateFamily)
  const manifest = goldberg.readBackupManifest(t.exeDir);
  const standaloneManifest = goldberg.standaloneApiInstalled(t.exeDir);
  const gateFamily = goldberg.switchGateFamily({
    loaderActive: usingLoader || (standaloneManifest && goldberg.backupOwnedBy(manifest, gameId)),
    overrideEmulator: override && override.emulator,
    detectedEmulator: detected && detected.emulator,
  });
  const crack =
    detected && (detected.emulator === "flt" || detected.emulator === "tenoke") ? detected.emulator.toUpperCase() : "";
  const backup = goldberg.backupOwnedBy(manifest, gameId);
  const foreignBackup = Boolean(manifest && !backup);
  const standaloneApi = standaloneManifest && backup;
  const noSteamAchievements = noSteamAchievementsOnSteam(db, gameId, expectedAppid, usingLoader);
  const gdkOnlineFix = goldberg.isGDKOnlineFixBuild(t.appDir || t.exeDir, t.exeDir);
  const policy = goldberg.preparePolicy({
    payloadReady: payload.ready,
    appid: expectedAppid,
    emulatorId: gateFamily,
    usingLoader,
    standaloneApi,
    tenokePending,
    appidMismatch,
    foreignBackup,
    active,
    emulatorLabel: emulator ? emulator.label : "",
    noSteamAchievements,
    gdkOnlineFix,
  });
  const loaderTargetCfg = goldberg.isLoaderName(path.basename(String(t.cfg.executable || "")));
  const steamInstallDir = goldberg.resolveStandaloneSteamApiDir(path.join(t.exeDir, t.exeName));
  const needsStandaloneApi =
    !usingLoader &&
    !loaderTargetCfg &&
    !tenokePending &&
    policy.mode === "install" &&
    !standaloneApi &&
    !gdkOnlineFix &&
    (goldberg.needsStandaloneSteamApi(t.exeDir, path.join(t.exeDir, t.exeName)) ||
      (steamInstallDir !== t.exeDir &&
        fs.existsSync(path.join(steamInstallDir, goldberg.steamApiFileForExe(path.join(t.exeDir, t.exeName))))));
  let definitions = 0;
  try {
    definitions = db.prepare("SELECT COUNT(*) AS n FROM achievements WHERE game_id = ?").get(gameId).n || 0;
  } catch {
    definitions = 0;
  }
  // renderer gate for the switch: any family the shared blocker table refuses (Ubisoft, SOVEREIGN,
  // OnlineFix) — one source of truth instead of a renderer-side family list
  const blockedFromSwitch = policy.switchBlockers.length > 0;
  return {
    ready: true,
    payload: payload.ready,
    payloadMissing: payload.missing || [],
    override,
    // a pinned state file is only read when an appid is known (schema gate / row matching)
    overrideNeedsAppid: Boolean(override && override.statePath && !expectedAppid && !(detected && detected.appid)),
    emulatorFamilies,
    blockedFromSwitch,
    noSteamAchievements,
    gdkOnlineFix,
    installed: goldberg.loaderInstalled(t.exeDir),
    usingLoader,
    standaloneApi,
    needsStandaloneApi,
    tenokePending,
    exeName: t.exeName,
    exeDir: t.exeDir,
    emulator,
    active,
    gogBuild: !emulator ? goldberg.detectGogBuild(t.appDir || t.exeDir, t.exeDir, t.exeName) : "",
    appidMismatch,
    expectedAppid,
    detectedAppid,
    crack,
    backup,
    backupDir: goldberg.backupRoot(t.exeDir),
    definitions,
    mode: policy.mode,
    canPrepare: policy.canPrepare,
    blockers: policy.blockers,
  };
}

async function prepare(_event, gameId) {
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  const t = target(game);
  if (!t.ok) throw new Error(t.reason);
  // Emulators that already track achievements (Ubisoft Connect, SOVEREIGN, OnlineFix) refuse a
  // Goldberg Steam switch — the family list lives in goldberg.emulatorBlocker.
  const detectedNow = detectGame(t);
  // A game already launching through the Goldberg loader (appid repair) keeps the previous
  // emulator's config files, so the family guard only applies to a fresh switch.
  const loaderTarget = goldberg.isLoaderName(path.basename(t.cfg.executable));
  const overrideNow = achievements.readEmulatorOverride(db, gameId);
  const clearPinnedOverride = () => {
    if (!overrideNow) return;
    try {
      achievements.writeEmulatorOverride(db, gameId, null);
      require("./achievements-ipc").invalidatePlan();
    } catch {
      // leave it — the user can clear it from the card
    }
    if (overrideNow.appid) {
      try {
        // after the clear, so dropping the override cannot delete the binding we are carrying over
        require("./achievements-ipc").setAppidOverride(gameId, overrideNow.appid);
      } catch {
        // best effort — the pinned appid still wins via the override until it is cleared
      }
    }
  };
  const tenokePendingNow = loaderTarget && !goldberg.tenokeSwapped(t.exeDir);
  const usingLoaderNow = loaderTarget && !tenokePendingNow;
  const standaloneNow =
    goldberg.standaloneApiInstalled(t.exeDir) && goldberg.backupOwnedBy(goldberg.readBackupManifest(t.exeDir), gameId);
  const gateFamilyNow = goldberg.switchGateFamily({
    loaderActive: usingLoaderNow || standaloneNow,
    overrideEmulator: overrideNow && overrideNow.emulator,
    detectedEmulator: detectedNow && detectedNow.emulator,
  });
  let effectiveId = (detectedNow && detectedNow.emulator) || "";
  if (overrideNow) effectiveId = overrideNow.emulator;
  else if (usingLoaderNow) effectiveId = "goldberg";
  else if (tenokePendingNow) effectiveId = "tenoke";
  const effectiveInfo = effectiveId ? achievements.emulatorInfo(effectiveId) : null;
  const expectedForGate = steamAppidFor(db, game, detectedNow);
  const switchBlocks = goldberg.switchBlockers({
    family: gateFamilyNow,
    active: Boolean(effectiveInfo && effectiveInfo.supported),
    usingLoader: usingLoaderNow,
    tenokePending: tenokePendingNow,
    emulatorLabel: effectiveInfo ? effectiveInfo.label : "",
    noSteamAchievements: noSteamAchievementsOnSteam(db, gameId, expectedForGate, usingLoaderNow),
    standaloneApi: standaloneNow,
    gdkOnlineFix: goldberg.isGDKOnlineFixBuild(t.appDir || t.exeDir, t.exeDir),
  });
  if (switchBlocks.length) throw new Error(switchBlocks[0].message);
  if (gameRunning(t.exeDir)) {
    throw new Error("Close the game first — its files are in use while it is running.");
  }
  const expectedAppid = steamAppidFor(db, game, detectedNow);
  if (loaderTarget && goldberg.tenokeSwapped(t.exeDir)) {
    const detectedLoaderAppid = detectedNow && detectedNow.appid ? String(detectedNow.appid) : "";
    if (expectedAppid && detectedLoaderAppid && detectedLoaderAppid !== expectedAppid) {
      const existingManifest = goldberg.readBackupManifest(t.exeDir);
      if (!goldberg.backupOwnedBy(existingManifest, gameId)) {
        throw new Error(
          "This game folder already has a Goldberg backup from another library entry — restore or clear it there first."
        );
      }
      goldberg.setLoaderAppId(t.exeDir, expectedAppid);
      clearPinnedOverride();
      kickWatcher();
      return {
        ok: true,
        repaired: true,
        message: `ColdClientLoader.ini appid updated to ${expectedAppid} — the watcher now reads this game's achievements.`,
      };
    }
    return { ok: true, already: true, message: "This game already launches through the Goldberg loader." };
  }
  // A TENOKE release where the loader is already installed but its emulator DLL swap never ran:
  // point ColdClientLoader at the original game exe again (from the ini or the backup manifest).
  let exeName = t.exeName;
  if (loaderTarget) {
    const manifest = goldberg.readBackupManifest(t.exeDir);
    const iniExe = (/^Exe=(.+)$/m.exec(readFileSafe(path.join(t.exeDir, "ColdClientLoader.ini"))) || [])[1] || "";
    const previousExe = manifest && manifest.previous && manifest.previous.executable ? path.basename(manifest.previous.executable) : "";
    const candidate = (iniExe.trim() || previousExe || "").replace(/^.*[\\/]/, "");
    if (candidate && /\.exe$/i.test(candidate) && fs.existsSync(path.join(t.exeDir, candidate))) exeName = candidate;
  }
  const manifest = goldberg.readBackupManifest(t.exeDir);
  const previous = loaderTarget
    ? (manifest && manifest.previous) || {
        executable: path.join(t.exeDir, exeName),
        args: t.cfg.args || "",
        workingDir: t.cfg.workingDir || "",
      }
    : { executable: t.cfg.executable, args: t.cfg.args || "", workingDir: t.cfg.workingDir || "" };
  const appid = expectedAppid;
  // ColdClientLoader has to write AppId= for Goldberg to know which achievement set to track;
  // an empty appid would install the loader but track nothing.
  if (!appid) {
    throw new Error(
      "No Steam appid for this game yet — link it on Steam (Edit game → Find on Steam) so Goldberg knows which achievements to track, then switch again."
    );
  }
  // A Goldberg switch only records what its schema knows: fetch official Steam definitions for
  // THIS appid BEFORE touching any game files when they aren't ready for it. Read-only fetch +
  // definition upsert only (never changes appid binding or the user's exclusion flag on abort).
  let goldbergDefs = null;
  const gateState = schemaState.readSchemaState(dbKv(db), gameId);
  const hasReadySchemaForAppid = Boolean(
    gateState && gateState.state === "ready" && sameAppid(gateState.appid, appid)
  );
  if (!hasReadySchemaForAppid) {
    let parsed = null;
    try {
      parsed = await achievements.fetchSteamSchema(appid);
    } catch (error) {
      if (!/did not contain a schema|answered HTTP 404/.test(String(error.message || error))) {
        throw new Error(
          `Could not fetch Steam's achievement list for appid ${appid} before switching (${error.message || error}). Nothing was changed in the game folder.`
        );
      }
      parsed = { achievements: [] };
    }
    if (!parsed.achievements.length) {
      throw new Error(
        `This game has no Steam achievements on Steam (appid ${appid}), so switching to Goldberg cannot track achievements. Nothing was changed in the game folder.`
      );
    }
    achievements.upsertDefinitions(db, gameId, parsed.achievements, "steam");
    schemaState.recordSuccess(dbKv(db), gameId, { appid: String(appid), empty: false });
    try { require("./achievements-ipc").invalidatePlan(); } catch { /* watcher not running */ }
    // raw parseSteamSchemaHtml items ({ apiName, ... }) — writeSteamSettings accepts them directly
    goldbergDefs = parsed.achievements;
  } else {
    goldbergDefs = db
      .prepare("SELECT api_name, name, description, hidden FROM achievements WHERE game_id = ? AND origin = 'steam' ORDER BY sort_order, id")
      .all(gameId);
    if (!goldbergDefs.length) {
      throw new Error(
        `No cached Steam achievement definitions for appid ${appid} — refresh its Steam achievements first. Nothing was changed in the game folder.`
      );
    }
  }
  // network fetch above could have taken seconds while the user launched the game: recheck before writing
  if (gameRunning(t.exeDir)) {
    throw new Error("Close the game first — its files are in use while it is running.");
  }
  const hadBackup = goldberg.hasBackup(t.exeDir);
  let result;
  let useStandaloneApi = false;
  let seeded = null;
  let preserved = null;
  try {
    const exeFullPath = path.join(t.exeDir, exeName);
    const resolvedInstallDir = goldberg.resolveStandaloneSteamApiDir(exeFullPath);
    const steamTargetDir = (standaloneNow && goldberg.manifestTargetDir(goldberg.readBackupManifest(t.exeDir))) || resolvedInstallDir;
    useStandaloneApi =
      standaloneNow ||
      (!loaderTarget &&
        !tenokePendingNow &&
        (goldberg.needsStandaloneSteamApi(t.exeDir, exeFullPath) ||
          (steamTargetDir !== t.exeDir &&
            fs.existsSync(path.join(steamTargetDir, goldberg.steamApiFileForExe(exeFullPath))))));
    if (useStandaloneApi) {
      result = goldberg.installSteamApi({
        gameDir: t.exeDir,
        installDir: steamTargetDir,
        exeName,
        appid,
        gameId,
        rollback: true,
        previous,
      });
    } else {
      const requiredLoader = goldberg.loaderForExe(path.join(t.exeDir, exeName));
      result = goldberg.prepare({
        payload: goldberg.payloadDir(msp.xdgDataDir(), requiredLoader),
        loaderName: requiredLoader,
        gameDir: t.exeDir,
        exeName,
        args: t.cfg.args || "",
        appid,
        gameId,
        rollback: true,
        // recorded in the backup manifest so restore can put the launch config back
        previous,
      });
    }
    goldberg.writeSteamSettings({
      gameDir: t.exeDir,
      ...(useStandaloneApi && steamTargetDir !== t.exeDir ? { targetDir: steamTargetDir } : {}),
      appid,
      achievements: goldbergDefs,
      update: true,
    });
    // keep the previous emulator's SteamID so saves keyed by account id (God of War, …) still load
    const prefix = t.cfg.prefix || activeOwnPrefixRoot({
      prefixesDir: path.join(msp.xdgDataDir(), "prefixes"),
      gameId,
      launchConfig: t.cfg,
    });
    // TENOKE: carry its existing unlocks (SteamData/user_stats.ini) into Goldberg's achievement state
    try {
      seeded = goldberg.seedFromTenoke({ gameDir: t.exeDir, prefix, appid });
    } catch {
      seeded = null;
    }
    try {
      preserved = goldberg.preserveIdentity({
        gameDir: t.exeDir,
        ...(useStandaloneApi && steamTargetDir !== t.exeDir ? { targetDir: steamTargetDir } : {}),
        prefix,
      });
    } catch {
      preserved = null;
    }
    library.updateGame(db, gameId, {
      launchConfig: {
        ...t.cfg,
        executable: useStandaloneApi ? t.cfg.executable : result.loader,
        args: useStandaloneApi ? t.cfg.args || "" : "",
        workingDir: t.cfg.workingDir || t.exeDir,
      },
    }, { automatic: true, overrideFields: ["launchConfig"] });
    if (result.rollback) goldberg.discardRollback(result.rollback);
  } catch (error) {
    // Undo the exact files prepare touched (even when an older backup existed), then drop a backup
    // manifest created by this run so the folder matches the untouched launch config again.
    if (result && result.rollback) {
      try {
        goldberg.rollbackPrepare(result.rollback);
      } catch {
        // best effort — surface the original failure
      }
    }
    if (!hadBackup) {
      try {
        fs.rmSync(goldberg.backupRoot(t.exeDir), { recursive: true, force: true });
      } catch {
        // best effort — surface the original failure
      }
    }
    throw error;
  }
  // any pinned family/state file would shadow the Goldberg config just installed; safe to fail.
  // A pinned appid that made this install correct becomes the standard appid binding first.
  clearPinnedOverride();
  // let the achievement watcher pick the game up right away (goldberg appid + prefix state files)
  kickWatcher();
  const preservedNote = preserved
    ? preserved.from === "steam"
      ? " Goldberg uses your Steam account's ID so Steam-keyed saves line up."
      : " Existing Steam ID carried over so saves keep loading."
    : "";
  let message = "";
  if (useStandaloneApi) {
    if (standaloneNow) {
      message = `Goldberg's steam_api is already installed next to ${exeName}; synced steam_appid.txt to ${appid}, refreshed achievement definitions and steam_interfaces.txt. The game still launches through ${exeName} and achievements are tracked.`;
    } else {
      const where = result.installDir && result.installDir !== t.exeDir ? `in ${result.installDir}` : `next to ${exeName}`;
      message = `Installed Goldberg's ${goldberg.steamApiFileForExe(path.join(t.exeDir, exeName))} ${where} so the game loads Goldberg's Steam API instead of its missing or non-Steam bridge DLL. The game still launches through ${exeName} and achievements are tracked.${preservedNote} Original files were backed up, so you can switch back from this card.`;
    }
  } else {
    message = `Goldberg loader installed in ${t.exeDir} — the game now launches through ${path.basename(result.loader)} and achievements are tracked.${preservedNote}${result.swapped && result.swapped.length ? " Replaced the release's emulator DLL with the original Steam API DLL (backed up)." : ""}${
      seeded && seeded.seeded ? ` Carried ${seeded.seeded} existing TENOKE achievement${seeded.seeded === 1 ? "" : "s"} over.` : ""
    } Original files were backed up, so you can switch back from this card.`;
  }
  return {
    ok: true,
    loader: result.loader || t.cfg.executable,
    standaloneApi: Boolean(useStandaloneApi),
    copied: result.copied.length,
    backupDir: result.backupDir,
    swapped: result.swapped || [],
    seededAchievements: seeded ? seeded.seeded : 0,
    preservedSteamId: preserved ? preserved.steamId : "",
    preservedFrom: preserved ? preserved.from : "",
    message,
  };
}

function restore(_event, gameId) {
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  const cfg = game.launchConfig || {};
  const t = target(game);
  const rawDir = cfg.executable && /[\\/]/.test(String(cfg.executable)) ? path.dirname(String(cfg.executable)) : "";
  const exeDir = t.ok ? t.exeDir : rawDir;
  if (!exeDir) return { ok: false, message: t.reason || "No launch executable set for this game." };
  if (gameRunning(exeDir)) {
    throw new Error("Close the game first — its files are in use while it is running.");
  }
  const usingLoader = goldberg.isLoaderName(path.basename(cfg.executable || ""));
  const manifest = goldberg.readBackupManifest(exeDir);
  // Validate BEFORE touching files: a rejected restore must not remove the loader or restore DLLs.
  const allowed = goldberg.restorePolicy({ manifest, gameId, usingLoader });
  if (!allowed.ok) return { ok: false, message: allowed.message };
  const result = goldberg.restoreBackup(exeDir);
  if (!result) return { ok: false, message: "No Goldberg backup found for this game." };
  const prev = result.previous || {};
  const next = { ...cfg };
  if (usingLoader) {
    next.executable = prev.executable;
    next.args = prev.args !== undefined && prev.args !== null ? prev.args : "";
    if (prev.workingDir !== undefined && prev.workingDir !== null) next.workingDir = prev.workingDir;
  }
  library.updateGame(db, gameId, { launchConfig: next }, { automatic: true, overrideFields: ["launchConfig"] });
  kickWatcher();
  return { ok: true, restored: result.restored, removed: result.removed, message: "Original emulator files restored." };
}

// --- Goldberg Uplay R2 (Ubisoft Connect) achievements switch --------------------------------------

function uplayTarget(gameId) {
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  const cfg = game.launchConfig || {};
  const gameDir = cfg.executable ? path.dirname(cfg.executable) : cfg.workingDir || "";
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error("Game folder not found");
  const definitions = db
    .prepare("SELECT api_name AS apiName, name, description FROM achievements WHERE game_id = ? ORDER BY sort_order, id")
    .all(gameId);
  return { gameDir, definitions };
}

function uplayStatus(_event, gameId) {
  const { gameDir, definitions } = uplayTarget(gameId);
  return uplay.status({ gameDir, definitions });
}

function uplayEnable(_event, gameId) {
  const { gameDir, definitions } = uplayTarget(gameId);
  const result = uplay.enable({ gameDir, definitions });
  kickWatcher();
  return { ...result, status: uplay.status({ gameDir, definitions }) };
}

/** Save (or clear) the game's manual emulator override, then re-read the card status. */
async function setOverride(_event, gameId, override) {
  const db = msp.getDb();
  const game = library.getGame(db, gameId);
  if (!game) throw new Error("Game not found");
  if (override !== null && override !== undefined) {
    if (typeof override !== "object" || Array.isArray(override)) throw new Error("Invalid emulator override payload.");
    if (override.emulator !== undefined && typeof override.emulator !== "string") {
      throw new Error("Invalid emulator override payload.");
    }
  }
  const saved = achievements.writeEmulatorOverride(db, gameId, override || null);
  // the cached plan holds appid/emulator/statePath and a forced tick is skipped while a scan runs,
  // so invalidate it for every path (save, clear, family change). refresh() rebuilds it synchronously.
  const watcher = require("./achievements-ipc");
  watcher.invalidatePlan();
  let refreshed = false;
  if (saved && saved.appid) {
    try {
      // fetch the pinned appid's schema now; otherwise the watcher defers state parsing 5 minutes
      await watcher.refresh(gameId, saved.appid);
      refreshed = true;
    } catch {
      // offline or no schema — the watcher falls back on its own
    }
  }
  if (!refreshed) kickWatcher();
  return status(null, gameId);
}

/** Native picker for the emulator override: choose the emulator file, folder, or its state file. */
async function pickEmulator(_event, options = {}) {
  const mode = options && options.mode === "dir" ? "dir" : "file";
  const startDir = options && typeof options.startDir === "string" ? options.startDir : "";
  const dialogOptions = {
    title: mode === "dir" ? "Choose your Steam emulator folder" : "Choose your Steam emulator file",
    properties: [mode === "dir" ? "openDirectory" : "openFile"],
  };
  if (startDir) {
    let usable = startDir;
    try {
      if (fs.existsSync(startDir) && fs.statSync(startDir).isFile()) usable = path.dirname(startDir);
    } catch {
      usable = startDir;
    }
    dialogOptions.defaultPath = usable;
  }
  const win = BrowserWindow.getFocusedWindow();
  let picked;
  try {
    picked = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
  } catch (error) {
    return { ok: false, message: (error && error.message) || "Could not open the file picker." };
  }
  if (!picked || picked.canceled || !Array.isArray(picked.filePaths) || !picked.filePaths[0]) {
    return { ok: false, cancelled: true };
  }
  const filePath = picked.filePaths[0];
  return { ok: true, path: filePath, inferred: achievements.inferEmulatorSource(filePath) };
}

function registerHandlers() {
  ipcMain.handle("msp:goldberg:status", status);
  ipcMain.handle("msp:goldberg:pickEmulator", pickEmulator);
  ipcMain.handle("msp:goldberg:prepare", prepare);
  ipcMain.handle("msp:goldberg:restore", restore);
  ipcMain.handle("msp:goldberg:setOverride", setOverride);
  ipcMain.handle("msp:uplay:status", uplayStatus);
  ipcMain.handle("msp:uplay:enable", uplayEnable);
}

module.exports = { registerHandlers };
