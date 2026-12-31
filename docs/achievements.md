# Achievements (Phase 9)

Local achievement tracking for DRM-free games — no account, no network required for the core watcher.
Emulators write achievement state to disk; the launcher watches those files, merges unlocks into the
library DB, and enriches them with keyless Steam metadata on request.

## Watcher core (`electron/modules/core/achievements.js`, pure)

- **Emulator detection** (`detectEmulator(appDir)`): breadth-first scan (≤4 levels, 400 dirs) of the
  game folder for `steam_settings/steam_appid.txt` (Goldberg → appid), `OnlineFix.ini` (`[Main] RealAppId`
  wins over `FakeAppId=480`), `steam_emu.ini` / `valve.ini` / `ALI213.ini` / `hlm.ini` / `ds.ini` /
  `SteamConfig.ini` (`AppId`), `steam_appid.txt` fallback. Returns `{appid, emulator}` or null.
- **State file locations** (`stateFiles({prefix, home, appid})`): inside the game's Proton prefix
  (`<prefix>/pfx/drive_c/...`) for every `users/*` account + `Public`:
  Goldberg (`AppData/Roaming/Goldberg SteamEmu Saves/<appid>/achievements.json`), GSE Saves, EMPRESS
  (`EMPRESS/<appid>/remote/<appid>/achievements.json`), CODEX (`AppData/Roaming/Steam/CODEX/<appid>/achievements.ini`
  and `Public/Documents/Steam/CODEX/<appid>/achievements.ini`), RUNE (`Public/Documents/Steam/RUNE/<appid>/achievements.ini`),
  OnlineFix (`Public/Documents/OnlineFix/<appid>/Stats/achievements.ini`), ProgramData/Steam
  (`ProgramData/Steam/<appid>/stats/achievements.ini`); native Linux Goldberg
  (`~/.config/Goldberg SteamEmu Saves/<appid>/achievements.json`, `~/.local/share/…`).
  SKIDROW `.dat` / SSE `stats.bin` are listed but not parsed (return []).
- **Parsers**: Goldberg/GSE/EMPRESS JSON `{ "<api>": { "earned": true, "earned_time": <unix s> } }`
  (verified against gse_fork `steam_user_stats_achievements.cpp`; handles the nested `{earned:{…}}` legacy
  shape, ms → s and pre-2000 invalid timestamps); INI `[Achievements]` + `[AchievementsUnlockTimes]`
  (RUNE/CODEX/OnlineFix/hoodlum — `hoodlum` maps are inside `[ACHIEVE_DATA]` and parsed as JSON).

## Metadata provider (keyless)

`fetchSteamSchema(appid)` → `GET https://steamcommunity.com/achievements/<appid>` (the public SSR page;
no key, no login) → parse the `<script id="valve-ssr-data">` JSON → `renderContext.queryData.queries`:
- `['achievements', appid, 'schema_v2']` → groups → achievements: `api_name, name, description, hidden,
  icon_achieved, icon_unachieved, internal_key`
- `['achievements', appid, 'globalpercentages']` → `percentages[internal_key]` = % of players (rarity)

Icons: `https://shared.akamai.steamstatic.com/community_assets/images/apps/<appid>/<file>` (the legacy `/steamcommunity/public/images/apps` path 404s for newer apps; migration v18 rewrites stored legacy URLs).
Definitions are cached in the `achievements` table (`upsertDefinitions` never clears `unlocked_at`);
`Refresh info` re-fetches. `Link appid` stores a manual appid override in `kv` (`achievement_appid:<gameId>`)
for games whose emulator files don't declare one.
Tested against 15/15 real Steam titles (see evidence): names, descriptions, both icons and rarity for
every achievement (e.g. Hollow Knight 63, Fraymakers 127, Elden Ring 42, BG3 54, TLOU Part I 29).

## Storage — schema v5 (`msp-db.js`)

```sql
CREATE TABLE achievements (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  api_name TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0, icon_locked TEXT NOT NULL DEFAULT '', icon_unlocked TEXT NOT NULL DEFAULT '',
  rarity REAL, points INTEGER, sort_order INTEGER NOT NULL DEFAULT 0,
  unlocked_at TEXT, unlock_source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (game_id, api_name)
);
```
`recordUnlocks` inserts placeholder rows for unlocks seen before metadata exists (name = api name) and
only reports unlocks that were previously NULL (idempotent re-reads). `hubSummary` aggregates
per-game totals/unlocked/last-unlocked + playtime.

## Main-process glue (`achievements-ipc.js`)

- **Watch plan**: every game with a launch config (not emulator/steam) → `workingDir || dirname(exe)` →
  `detectEmulator` → `{gameId, appid, emulator, prefix: launchConfig.prefix || <data>/prefixes/<gameId>}`.
  Rebuilt every 60 s or on `rescan` / appid link.
- **Tick** (every 3 s, `timer.unref()`): stat each candidate state file; only changed files (mtime cache)
  are parsed; new unlocks go to the DB and emit `msp:achievements:unlocked` to the window unless the
  unlock timestamp is older than 180 s (catch-up imports stay silent). Initial scan 1.5 s after start.
- IPC `msp:achievements:*`: `state` (hub rows: watched + games with data), `game(gameId)` (detail: appid,
  emulator, watched, metaAt, counts, items), `refresh({gameId, appid?})`, `rescan`, `linkAppid({gameId, appid})`.

## UI (`src/shell/Achievements.jsx`)

- **Achievements hub** (`#/achievements`): summary (unlocked / tracked / games, watcher status, Rescan now),
  per-game rows: name → detail link, `appid · emulator · playtime · last unlock`, progress bar + `n / m`
  (or `watched · no info yet`).
- **Game detail section** (`GameAchievements`, inside the library detail page): `n / m unlocked · %`,
  `Fetch achievement info` / `Refresh info`, rows with unlocked/locked icon, name (hidden → "Hidden
  achievement" + "Unlock to reveal what this is."), description, `x% of players`, `Unlocked <date>` /
  `Locked`; shows 8 with `Show all N`.
- **Toasts** (`AchievementToasts` in Layout): bottom-right stack, icon + "Achievement unlocked" + name +
  game, two-note WebAudio chime, auto-dismiss 6.5 s.

## Evidence (2026-12-19)

- `docs/evidence/phase-9-evidence.txt` + screenshots `p9-01-hub.png`, `p9-02-detail.png`, `p9-03-toast.png`
  (fixture HOME, **real** `/mnt/games/drmfree/Fraymakers` folder):
  - watcher plan: `Fraymakers · appid 1175460 · goldberg`;
  - metadata: **127 achievements in ~0.6 s** — `Revitalized` (56.4%) "Return to the station 5 times"…;
  - Goldberg-format save `…/Goldberg SteamEmu Saves/1175460/achievements.json { achieve_revitalized:
    {earned:true, earned_time:now} }` → **toast** "Achievement unlocked · Revitalized · Fraymakers",
    hub `1 / 127 · last unlock Dec 19, 2026`, detail `1 / 127 unlocked · 1%` with real icon, description,
    rarity and unlocked date;
  - idle cost: main process **0.01 s CPU over 10 s idle** (ticks every 3 s); rescan IPC < 8 ms;
  - metadata provider: **15/15 real games** with icons/descriptions/rarity for all achievements.
- `tests/achievements.test.cjs` (8) — INI/appid parsing, emulator detection (Goldberg/steam_emu/OnlineFix),
  prefix + native state paths, Goldberg JSON (ms → s, invalid ts), INI parser, `parseStateFile` on real
  files, Steam schema fixture parse (63 Hollow Knight achievements w/ icons+rarity), DB repo (v5, unlocks
  fresh-only, metadata upsert preserves unlock, hub summary).
- `tests/e2e/achievements-smoke.mjs` — fixture games (Goldberg + plain): unlock → toast → hub 1/1 → detail
  row unlocked → second unlock 2/2 → foreign appid ignored → restart keeps 2/2 with no toast replay.

## Limits

- Razor1911 patched releases (1911.dll tagged Razor1911 or Launcher_with_cracktro.exe) have no Steam API layer: detected as unsupported family and the Goldberg switch is blocked (RDR2 1491.50).
- Razor1911 **Steam emulator** DLLs (steam_api64.dll/steam_api.dll containing `/.1911` + `getHomePath` + `ISteamUserStats`, e.g. Red Dead Redemption 2668510) are a separate supported family `razor1911steam` ("Razor1911 Steam"): readable, overridable, no Goldberg blocker. State is `%APPDATA%/.1911/achievement` (one `"<api_name> <earned 0|1> <unix_time>"` line per achievement; `stats` is ignored); `stateFiles` lists it per prefix user when the effective emulator is `razor1911steam`, and `parseStateFile`/`parseRazor1911Achievements` parse it (first int is earned, second is unlock time). Detection checks the 2 MiB head of steam_api DLLs because the markers sit ~1.2 MiB in. The browse picker and `inferEmulatorSource` recognize the DLL, the game folder and `.1911/achievement` / the `.1911` folder.
- SmartSteamEmu (SSE) is detected (SmartSteamEmu.ini / SmartSteamEmu.dll) and named on the card as unsupported — its achievements.db/achprogress.db/stats.bin state is not parsed; the card offers a Goldberg switch instead.
- SKIDROW `.dat` and SSE `stats.bin` state files are not parsed (listed as candidates only).
- Achievements only match games whose folder is a launch-config target in the library (use **Link appid**
  in the detail section for games without emulator files — planned UI control: refresh with `appid`).
- Metadata fetch needs network once per game (cached in DB afterwards); icons hotlink Steam's CDN.
- Ascendara's legacy `achievements.ascendara.json` store is not imported (all 7 files on this machine had
  zero unlocked achievements).

## Playnite Achievements parity + Game Scrobbler playtime (schema v11, 2026-12-21)

- **Schema v11**: `achievements` + `progress_max/num/denom`, `notes`, `filtered`, `origin`
  (`playnite | steam | gog | manual`), `screenshot_path`; new `achievement_game_meta`
  (`game_id PK, provider, source_id, excluded`).
- **Matching** (`playnite-extensions.js`): Playnite cache rows match the library by exact
  PlayniteGameId → Steam appid (`external_entries` steam, `game_links` steam URL, kv
  `achievement_appid:*`, `achievement_game_meta`) → unique normalized name. PA "Manual" provider rows
  carry the linked Steam appid in `ProviderGameId` and are treated as steam.
- **Import**: definitions (category/type, trophy, capstone, rarity label, points, ProgressMax),
  **both** locked (`<name>-locked.png`) and unlocked icons, progress rows from
  `UserAchievements.ProgressNum/Denom`, `game_custom_data.db` ManualLink (provider/source link +
  `UnlockStates`/`UnlockTimes` overrides) and per-game meta. Only current-user rows (`Users.IsCurrentUser=1`).
- **Game Scrobbler** (`ExtensionsData/32975fed-…/gs_library_hashes.json`): entries are
  `playtimeSeconds|playCount|lastPlayedIso|hash` — the first field is **seconds** (identical to
  Playnite's `Game.Playtime`), NOT minutes. `MAX()` upserts into `games.playtime_seconds/play_count/
  last_played_at`, so re-imports never lower values. Scan/import UI shows matched/with-playtime/hours.
  Verified against Playnite library: Brawlhalla 5,589,481 s = 1,552.6 h / 848 launches.
- **Manual achievements & editing**: `saveAchievement` (create → `manual:<slug>[-n]`, edit any row),
  `deleteAchievement` (manual origin only), `setAchievementUnlock` (source `manual`),
  `reorderAchievements`, `setAchievementMeta` (provider/source/excluded), `achievementStats` (points,
  capstones, rarity tiers; excludes filtered). `upsertDefinitions(defs, origin)` never blanks text
  fields (CASE on excluded != ''); refresh cannot erase a description you edited.
- **IPC**: `save`, `delete`, `unlock`, `reorder`, `meta`, `refreshAll` (sequential Steam refresh, skips
  excluded/no-appid), `screenshots` (toggle). All mutations return the fresh `gameDetail`.
  `state()` returns `stats` and `settings.screenshots`; hub-only rows resolve appid through
  `resolveAppid` (meta → kv → plan → external → links).
- **Unlock screenshots**: on a fresh watcher unlock, `captureUnlockShot` grabs the screen —
  Wayland: `grim -t png -` (then /usr/sbin, /usr/bin), else Electron `desktopCapturer`; buffers under
  8 KB are rejected (Electron returns a black frame on some Wayland sessions). Saved to
  `achievement-shots/<gameId>/<api>-<ts>.png`, served at `msp-artwork://achshot/<gameId>/<file>`
  (library-ipc protocol handler), shown as a thumbnail in the row → framed lightbox (icon + name +
  date caption). Toggle: hub "Unlock screenshots" pill (kv `achievement_screenshots`, default on).
- **UI**: grouped by category (Base flat when alone; "Default"/"Base" category types hidden),
  All/Unlocked/Locked/Filtered chips, progress bars, chips (trophy, category, Capstone, points),
  row actions (edit, unlock toggle — Lock/Check icons, portalled menu: Move up/down, Hide/Show in
  list, Delete for manual), portalled edit modal (`.ach-modal`; body scrolls, pinned footer) and
  portalled screenshot lightbox. Hub adds points cell, rarity breakdown, Refresh all.
- **Live import (real backup)**: 24 games matched (18 name / 6 appid) · 823 defs · 250 unlocks ·
  1,602 icons · 0 progress rows matched (all progress rows belong to games not in the current 79-game
  library); Game Scrobbler 11 matched, 10 with playtime (1,919.6 h total).
- **Tests**: `tests/achievementParity.test.cjs` (CRUD, meta, stats, appid matching, progress, manual
  link override, scrobbler import + idempotency), `tests/playniteExtensions.test.cjs` updated for the
  real PA schema, e2e achievements-smoke + detail-smoke green.

### Not yet built (chosen follow-ups)
- Live storefront providers (Epic/GOG/PSN/Xbox logins) — multi-session provider framework.
- Friends achievement data / friends tab.

## Goldberg ColdClientLoader + FLT releases (2026-12-23)

- FLT releases (`flt.ini` + `steamclient64.dll` emulator) only keep `AppData/Roaming/FLT/steam_id.txt` — the emulator has no stats/achievements API, so the watcher can never track them as-is.
- `detectEmulator` reads `ColdClientLoader.ini` (`[SteamClient] AppId=`) as `{appid, emulator: "goldberg"}` — the fingerprint of `msp:goldberg:prepare`. The payload is the GSE fork: on first boot it creates `AppData/Roaming/GSE Saves/settings/configs.user.ini` and stores state under `GSE Saves/<appid>/achievements.json` (stateFiles covers both GSE Saves and Goldberg SteamEmu Saves).
- **Steamless builds without `steam_api(64).dll`:** ColdClientLoader's `steamclient` mode hooks underneath Valve's `steam_api(64).dll` and fails `LoadLibrary` (`err 126`) when the game folder has no `steam_api(64).dll` at all (e.g. SteamRIP's Steamless-unpacked Untitled Goose Game, which uses Facepunch.Steamworks). `needsStandaloneSteamApi` detects that case in `goldberg-ipc.prepare` and `installSteamApi` copies GSE's regular `steam_api(64).dll` from `binaries/goldberg/steam-api/` directly beside the game exe (plus `steam_settings/steam_interfaces.txt` generated from upstream's patterns, `steam_appid.txt` and `achievements.json`) and marks the backup manifest `standaloneApi: true` while leaving `launchConfig.executable` pointing at the game exe. `detectEmulator` then sees `steam_settings` (`goldberg`, correct appid) so the card shows **Active · Goldberg** with Restore available (Restore removes the newly created DLL because `recordBackup` recorded `existed:false`; rollback covers the same files). Games that already have a `steam_api(64).dll` keep the existing ColdClientLoader path (and TENOKE's `*_o.dll` swap). Repeat/repair calls on a manifest-marked standalone install only re-sync `steam_appid.txt` and `steam_settings/achievements.json` (`preparePolicy` mode `repair` on appid mismatch, `already` otherwise) — they never stack ColdClientLoader or overwrite the DLL.
- `msp:goldberg:prepare` also writes `<gameDir>/steam_settings/steam_appid.txt` + `achievements.json` (Goldberg array schema: name/displayName/description/hidden/icon/icongray) from the library's definitions when the game has no steam_settings, then forces a watcher plan rebuild (`tick({force:true})`).
- `GoldBergCard` (detail → Achievements): `status.crack === "FLT"` shows that the FLT emulator doesn't record achievements and preparing Goldberg routes the game through the Goldberg Steam emulator so the watcher can track unlocks.
- Live check: God of War (appid 1593500) prepared with Goldberg → launches through `steamclient_loader_x64.exe` (umu + GE-Proton11-18), GoW.exe runs, GSE `configs.user.ini` created with a Goldberg SteamID. Rollback: copy `_crack-flt-backup/steamclient64.dll` back into the game folder and set the launch executable back to GoW.exe.

### Generic emulator switch (SteamID carry-over + prefix refresh) — 2026-12-23 later

- **SteamID carry-over**: many games key their save folder off the Steam account id (God of War: `Saved Games/God of War/<accountId>/`, accountId = steamID64 − 76561197960265728). A new Goldberg install invents a random SteamID, so switching from FLT to Goldberg made the game start fresh. `goldberg.preserveIdentity({ gameDir, prefix })` now reads the previous identity — FLT `AppData/Roaming/FLT/steam_id.txt` (+ `flt.ini` `UserName`), RUNE/CODEX-style `steam_emu.ini` `AccountId`/`SteamId` (32-bit → SteamID64), or an existing GSE/Goldberg `configs.user.ini` — and upserts `account_steamid` / `account_name` into `<drive_c>/users/steamuser/AppData/Roaming/GSE Saves/settings/configs.user.ini` and `<gameDir>/steam_settings/configs.user.ini`. `msp:goldberg:prepare` calls it for every game (returns `preservedSteamId`); the prepare message says when an existing Steam ID was carried over.
- **Generic appid resolution** in prepare: links → kv `achievement_appid:<id>` → `achievement_game_meta` (steam) → `external_entries` (steam) → `detectEmulator(exeDir)` — so games without a Steam link in links still get a ColdClientLoader AppId.
- **prefix refresh EEXIST**: `copyGamePrefix` refresh used `fs.cpSync(..., { verbatimSymlinks: true })`, which throws `EEXIST … /pfx/drive_c/users` when Wine's own alias symlinks (`users/<name> -> steamuser`, `Application Data -> ./AppData/Roaming`) already exist at the destination. `mergeCopy()` removes and recreates symlinks per entry and merges files/dirs (`prefixCopy.js`). Unit test reproduces the real symlink layout.
- Verified live: God of War after carry-over boots to a main menu with **Continue / Load Game / New Game+** (old Ascendara save profile found again); before carry-over it showed a fresh profile.

### Bundled Goldberg payload + reversible switch (UI polish) — 2026-12-23 evening

- **Payload bundled**: the GSE-fork ColdClientLoader package now ships in `binaries/goldberg/` (added to electron-builder `extraResources` as `goldberg` for linux/win/mac). `goldberg.payloadDir(dataDir)` returns `<data>/goldberg` when a Playnite import put a ready copy there, else `process.resourcesPath/goldberg`, else the repo/unpacked `binaries/goldberg`. Fresh installs no longer need a Playnite import to enable the card. `THIRD_PARTY_NOTICES.md` notes the bundled package (README/CHANGELOG/Version kept in the folder).
- **Backup + restore**: `goldberg.prepare` snapshots every payload file / ColdClientLoader.ini it is about to overwrite or create into `<gameDir>/_msp-goldberg-backup/files/…` and writes `manifest.json` (`{version, createdAt, previous:{executable,args,workingDir}, files:[{path, existed}]}`). `writeSteamSettings` (steam_settings/steam_appid.txt, achievements.json) and `preserveIdentity` (steam_settings/configs.user.ini) record their files too. `restoreBackup(gameDir)` copies overwritten files back, deletes files Goldberg created, removes an empty steam_settings dir and the backup folder. New IPC `msp:goldberg:restore` puts the launch config back from `manifest.previous` when the executable is still the loader. `status()` returns `backup` + `backupDir`.
- **Card (detail → Achievements)**: heading "Steam emulator (Goldberg)" with an `Active` / `Not active` pill; "Use Goldberg emulator" primary button, "Restore original emulator" when a backup exists, backup note naming `_msp-goldberg-backup`, and FLT-specific copy when `flt.ini` is present.
- God of War's pre-existing switch was given a manifest (`_msp-goldberg-backup/files/steamclient64.dll` taken from `_crack-flt-backup/`, previous executable GoW.exe) so its Restore button works like any other game.
- Tests: bundled payloadDir fallback (data-dir copy wins), prepare backup manifest + full restore (overwritten files restored, created files removed incl. empty steam_settings, second restore no-op), existing unit + detail/achievements smokes green (722 unit pass).

### Exemption: Steam-library games (2026-12-23 late)

- The Goldberg card is hidden for games that launch through Steam itself — `launchConfig.runner === "steam"` or a `steam://` executable (official Steam-library imports). `msp:goldberg:status` returns `{ ready:false, exempt:true }` for those; `GoldBergCard` renders nothing. Steam tracks their achievements and real Steam DRM games wouldn't run under an emulator anyway.
- Exemption is by launch method, not by the `Store: Steam` category label: a DRM-free / pre-cracked Steam-build copy launched via a Proton `.exe` may legitimately be labelled Store: Steam and still gets the Goldberg card.

### Identity fallback + prepare-then-copy order + Game data clarity (2026-12-24)

- **No previous emulator → use the user's Steam account**: `goldberg.readSteamLoginIdentity(home)` reads Steam's `loginusers.vdf` (`~/.local/share/Steam/config/`, `~/.steam/steam/config/`, flatpak) and picks the `AutoLogin=1` account, else the most recent `timestamp`. `preserveIdentity` now returns the previous emulator's identity when one exists (`from: "emulator"`), otherwise that Steam account (`from: "steam"`, writes the same GSE/steam_settings configs), otherwise null. Brand-new own prefixes write into `<prefix>/drive_c` (not `pfx/drive_c`) so `launch.js` still creates the `pfx -> .` link.
- **Copy-after-prepare order**: `syncGoldbergIdentity(gameId)` in `library-ipc` (called after `msp:library:copyData` and after an `update` that copies a source; same hook in `library-import.mergeIntoGame`) re-runs `goldberg.preserveIdentity` when the launch executable is the Goldberg loader. Previously prepare-first gave Goldberg a random id; copying Ascendara afterwards brought FLT saves + `steam_id.txt` into the prefix but GSE's config kept the random id → game started fresh. Verified with an Electron probe: prepare → copyData → GSE `configs.user.ini` + `steam_settings/configs.user.ini` carry the copied FLT id and the save lands in `prefixes/<id>/pfx/...`.
- **Game data card clarity** (`RunFields.jsx`, props `editing`/`previousSource` from `GameForm`): status banner "Game data copied from X · Copied <date> · <path>" with `Refresh from X` + (edit) `Replace from another launcher…` toggling the candidate list; tags `Current` (the copied source) / `Selected` / `Recommended`; pending replacement shows "Will copy from Y when you save — replaces the copy from X"; edit mode shows "Using MySweetLauncher's own prefix — no other launcher's data is linked." and hides the misleading "Start fresh" option (it only cleared the label, never the files).

### Real Steam account fallback is now gated on matching saves (2026-12-24)

- `goldberg.preserveIdentity` only falls back to the user's Steam account (`readSteamLoginIdentity`) when the prefix actually contains save/profile folders stamped with that account — `prefixMatchesSteamAccount(prefix, steamId)` walks `drive_c/users` + `ProgramData` (depth ≤ 4, 4000-entry budget, symlinks skipped) looking for a directory named with the 32-bit account id (`SteamID64 − 76561197960265728`, e.g. `909347899`) or the 17-digit SteamID64.
- Bare prefixes, or saves under another id (e.g. an FLT emulator account `1346358681`), get no fallback at all → Goldberg generates its own random id as before. Previous emulator identities (FLT/RUNE/CODEX/GSE) still win over the fallback.
- So the real SteamID only appears in Goldberg configs when it demonstrably matches the saves being used (e.g. copied from Windows Steam / Steam Cloud), never on a plain switch.

### TENOKE support + Goldberg switch fix on TENOKE releases (2026-12-24)

- **Why Kingdom Rush 6 (TENOKE) tracked nothing**: the release keeps its own emulator as `steam_api(64).dll` and Valve's original as `steam_api_o.dll`; it stores state in `<gameDir>/SteamData/user_stats.ini` (not in the prefix). ColdClientLoader copied Goldberg's loader/DLLs and repointed the exe, but the game still called TENOKE's `steam_api.dll`, so Goldberg never handled Steam calls and no GSE state was written. The watcher also had no TENOKE support, so 0/60 showed despite 34 unlocks in `user_stats.ini`.
- **Native TENOKE tracking**: `detectEmulator` reads `tenoke.ini` (`[TENOKE] id`), priority after ColdClientLoader → emulator `tenoke`; `parseTenokeIni` / `parseTenokeStats` parse `tenoke.ini` and `SteamData/user_stats.ini` (`"api" = {unlocked = true, time = N}`); `stateFiles({..., gameDir})` adds `<gameDir>/SteamData/user_stats.ini` (kind `tenoke`), `achievements-ipc` passes `gameDir: entry.appDir`; `recordUnlocks` matches existing api names `COLLATE NOCASE` (TENOKE writes lowercase) and updates the canonical schema row / returns the canonical name for toasts.
- **Goldberg switch now works on TENOKE layouts**: `goldberg.tenokeDllSwaps(gameDir)` finds `steam_api.dll`↔`steam_api_o.dll` (and `steam_api64` pair) when `tenoke.ini` exists and emu ≠ original; `prepare` backs the emulator DLL up in `_msp-goldberg-backup` and copies the original over it so Valve's API forwards to Goldberg's steamclient. `readExistingIdentity` reads TENOKE `[TENOKE] account = 0x…` / `account_type = 1` / `user` → SteamID64 = `76561197960265728 + account`; `seedFromTenoke({gameDir, prefix, appid})` copies TENOKE unlocks into `GSE Saves/<appid>/achievements.json` mapped case-insensitively onto `steam_settings/achievements.json` names. `status` adds `crack: "TENOKE"` and `tenokePending` (loader installed but DLL swap not done → `usingLoader` false); `prepare` can re-run from the loader state (original exe from `ColdClientLoader.ini`/manifest) to finish the swap. Card copy for TENOKE: already tracked natively; switching swaps the DLL + carries achievements; pending state shows "Finish Goldberg switch".
- **Live**: Kingdom Rush 6's half-installed Goldberg switch was restored to the original TENOKE files + launch exe; the watcher probe reads 34/60 unlocks from `SteamData/user_stats.ini` (incl. DOC_IM_FROM_THE_FUTURE from 2026-10-19, COWARD_SPIES 2026-12-24).
- Tests: TENOKE detection/parse/stateFiles + lowercase→canonical recordUnlocks (achievements.test.cjs), TENOKE identity + DLL swap backup/restore + seedFromTenoke (recomp.test.cjs) — 726 unit pass, achievements + detail smokes pass.

### Desktop notification while a game is running (2026-12-24)

- `emitUnlock` in `achievements-ipc.js` still sends `msp:achievements:unlocked` to the renderer (in-app toast + WebAudio chime) on every fresh unlock. When **no BrowserWindow is focused** — the normal case while a fullscreen game covers the launcher — it also shows an Electron `Notification`: title "Achievement unlocked", body "<achievement> — <game>", `silent: true` (the in-app chime is the sound), and clicking it restores/focuses the launcher.
- Falls back silently if `Notification.isSupported()` is false or the call throws (logged: `[achievements] desktop notification failed:`); the in-app toast still fires.
- Verified with a Playwright Electron probe (window blurred/minimized, fixture GSE unlock): main logged the notification show and the call reached `org.freedesktop.Notifications` `Notify` on the session bus (Ryoku's shell `qs` owns the notifications name here). Backfilled old unlocks (>180 s) still emit nothing (recent-window check).

### Achievement icon host fix (2026-12-24)

- Steam's achievements schema now serves icons from `https://shared.akamai.steamstatic.com/community_assets/images/apps/<appid>/<file>`; the old `cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/...` path returns **404** for newer appids (Kingdom Rush 6 / 4259190 — all 60 icons broken in the UI). The new host serves both old and new apps (verified 200 for 730, 367520 and 4259190).
- `steamIconUrl` (achievements.js) now emits the new host; migration **v18 `achievement-icon-host`** rewrites legacy `.../steamcommunity/public/images/apps/` URLs already stored in `achievements.icon_locked/icon_unlocked` to the new host (323 rows rewritten on the live DB; 0 legacy rows left).

### Emulator detection hardening + "Steam emulator" status (2026-12-24)

- `detectEmulator` now collects every marker first (scan order no longer decides) and returns the most specific family: OnlineFix > Goldberg loader (`ColdClientLoader.ini`) > Goldberg (`steam_settings/`, appid from `steam_appid.txt` if present) > TENOKE (`tenoke.ini`) > RUNE (`steam_api.rne`/`steam_api64.rne`, or `steam_emu.ini` with the `-RUNE-` banner / `Steam\RUNE` path) > CODEX (`steam_emu.ini` banner) > EMPRESS > Hoodlum (`hlm.ini` / banner) > generic `steam_emu` > FLT (`flt.ini`, appid from `AppId`) > weak `steam_appid.txt` (`unknown`). Uplay R1 Orbit (`orbit_api.ini` from RELOADED) is detected as `uplay_orbit` (`supported: false`, appid `""` — `GameId` is Ubisoft's Orbit product id, not Steam): it writes `ProgramData\Orbit\<GameId>\<UserName>` savegames but never persists achievement unlocks (verified after a clean exit), so it is refused in `EMULATOR_BLOCKERS` and never offered the Goldberg switch (trackable families rank above it). Appids fill in even when the marker is found before the ini (e.g. `.rne` + `steam_emu.ini`). BFS descends up to 8 levels (`MAX_SCAN_DEPTH = 8`, 400-directory budget; skips only scan roots' top-level `Engine` UE trees which stay on `probeUeSteamworks`'s stricter `steam_api(64).dll` rule) to reach Electron `steamworks.js` native modules (`resources/app.asar.unpacked/node_modules/steamworks.js/dist/win64`, depth 6, e.g. Happy Wheels) which store Goldberg `steam_api64.dll` + `steam_settings` there while game saves/achievements go to `GSE Saves` in the prefix. `EMULATORS` + `emulatorInfo(id)` map ids to `{id,label,supported}` (supported = watcher has state paths + parser: goldberg, rune, codex, onlinefix, empress, tenoke, hoodlum, skidrow, steam_emu; flt/unknown are not supported). SKIDROW's PepeLePew emulator (`steam_32.dll` containing `SteamEmulator`, or ini-only `[GameSettings]` `steam_api.ini` that also carries `UserDataFolder` + a non-Spacewar `AppId`; generic `[GameSettings]` without `UserDataFolder` and RELOADED's `steam_api.ini` never mark it, and `hlm.ini`/`steam_emu.ini` outrank `steam_api.ini`) writes `[Achievements]` rows `<api>=<1|0>@<api>@<name>@…@<unix>` (`parseSkidrowAchievIni`, flag `1` only). With `UserDataFolder=MyDocuments` (default) state lives at `<Documents>/<UserName>/<appid>/SteamEmu/UserStats/achiev.ini` (`skidrow` config carried on detection → `buildPlan` → `stateFiles` so only the configured `UserName` is probed, Wine `Documents` symlink to host `~/Documents` followed); `UserDataFolder=.` checks `SteamEmu/UserStats/achiev.ini` along the `configDir`→`gameDir` chain. The manual override picker (`inferEmulatorSource`) also recognizes `SteamEmu` / `UserStats` folders and `SteamEmu/UserStats/achiev.ini`.
- **Goldberg switch policy (`goldberg.switchBlockers`, shared by `preparePolicy` and `prepare()`):** an already-active trackable Steam emulator never offers or runs a fresh Goldberg switch (only the `finish-tenoke` state and appid repair on an active loader are exempt); a game whose schema gate is verified `empty` (`noSteamAchievements`) refuses the switch and tells the user it has no Steam achievements; family blockers (`EMULATOR_BLOCKERS`) still apply. On a fresh switch `prepare()` ensures official Steam definitions are loaded first (read-only `achievements.fetchSteamSchema` + `upsertDefinitions` when no `ready` schema state matches this appid — never rebinding appid or clearing `excluded` on abort — and aborting before touching game files on fetch error or a 0-achievement schema, plus rechecking `gameRunning` after the fetch) and writes/updates `steam_settings/steam_appid.txt` + `achievements.json` with `update: true` (backed up once via `recordBackup` so Restore still reverts to pre-switch files). `prepare`'s rollback snapshot and `recordBackup` cover both `steam_settings` files so a failed switch or Restore reverts them too. Routine `achievements-ipc.refresh()` also syncs `steam_settings/achievements.json` for games currently launching through our Goldberg loader (`update: true, backup: false`, never touching `steam_appid.txt` or backup manifests), while default `writeSteamSettings` calls never overwrite game-shipped files. `uplay_orbit` cards render a "Jump to achievement checklist" button scrolling/focusing `ach-section`.
- `msp:goldberg:status` returns `emulator` (effective family, appid, label, supported) and `active` (= supported emulator detected, or Goldberg loader took over, or TENOKE still running under a pending swap). The card (detail → Achievements) is now titled **Steam emulator**: pill `Active · <family>` / `Not active`, copy names the detected emulator (e.g. "Detected the RUNE emulator (appid 2849080) — the achievement watcher reads its state files"), FLT/unsupported/None get guidance + "Use Goldberg emulator". Button/restore unchanged.
- Verified: Kingdom Rush 5: Alliance TD detected as **RUNE** (appid 2849080, `steam_api.rne` + `steam_emu.ini` banner; state at `Public/Documents/Steam/RUNE/2849080`) → `active: true`; Kingdom Rush 6 → TENOKE active; God of War → Goldberg active. Tests: 727 unit (+ RUNE/CODEX/EMPRESS/FLT/steam_settings detection + support table), detail + achievements smokes pass.

### SOVEREIGN (Rust Steam emulator)

- Borderlands 4 (GameBounty build) ships a **SOVEREIGN** emulator: `SOVEREIGN64.dll` (exports `CreateInterface`, the steamclient shim) loaded by a `winmm.dll` proxy, configured by `SOVEREIGN.ini` next to the exe (`[Game] AppID=1285190`, `[Profile]`, DLC list, `[Achievements]`). The UE `Engine/.../Steamworks/Steamv157/Win64` folder holds only Valve's genuine `steam_api64.dll`, so the Goldberg-oriented UE probe finds nothing there; `SOVEREIGN.ini`/`SOVEREIGN64.dll` are BFS markers for the `sovereign` family instead. Its save storage lives at `<prefix>/drive_c/users/<user>/AppData/Roaming/SOVEREIGN/Storage/SOVEREIGN/<appid>/{LocalSaves,LocalUGC}`; achievement state is the `[Achievements]` section of `SOVEREIGN.ini` (`Achievement_NN=0` locked, non-zero value = unlocked flag or unix timestamp; the `; [rarity] Name :: Description` comments are overlay docs). The keys match Steam's official api names (Borderlands 4: `Achievement_00..62`), so the watcher records them against the Steam schema directly. `stateFiles()` adds the ini only when the detected emulator is `sovereign`; `SOVEREIGN64.dll` is a fallback marker when the ini is missing. Do not press "Use Goldberg emulator" on a SOVEREIGN game.

#
### UE builds with a non-Steam bridge `steam_api` (GOG Galaxy wrapper — Ancestors)

Some SteamRIP/GOG Unreal Engine 4 builds ship `OnlineSubsystemSteam` (`DefaultPlatformService=Steam` in `WindowsEngine.ini`, with `Achievement_N_Id` matching Steam API names — Ancestors: `536270`, 13 `Ach_*` achievements) and put a **Galaxy bridge** `steam_api64.dll` at `<Project>/Engine/Binaries/ThirdParty/Steamworks/Steamv<ver>/Win64/steam_api64.dll` that imports `Galaxy64.dll` (`galaxy::api::Stats()`, `User()`, `Init()`, etc.) — GOG's wrapper onto the genuine Galaxy SDK. It is **not** a Steam emulator (`detectEmulator` returns `null`), needs a signed-in GOG Galaxy client (which offline Linux prefixes lack), and bypasses `steamclient64.dll` completely.

Consequences for the Goldberg switch on these builds:
- ColdClientLoader's `steamclient` mode hooks `steamclient64.dll`, which the Galaxy bridge never calls, so loader mode cannot track them.
- Putting GSE's `steam_api64.dll` beside the game exe is ignored too: UE `OnlineSubsystemSteam` loads `steam_api64.dll` by full path from `<EngineDir>/Binaries/ThirdParty/Steamworks/.../<arch>/` via `GetDllHandle`.
- `resolveStandaloneSteamApiDir(exePath)` locates that UE Steamworks arch folder (falling back to the exe folder when absent). `prepare()` uses the standalone `installSteamApi` path into that folder whenever an `installDir` distinct from `t.exeDir` contains `steam_api(64).dll` (and the target is not a loader or pending TENOKE swap — active trackable emulators are already blocked by `switchBlockers`).
- The backup manifest stays at `t.exeDir/_msp-goldberg-backup`, and entries backed up from a non-default directory store their own `dir` (`entry.dir`, deduped by `(dir, path)` rather than `path` alone so a later install into a second folder still backs up that folder's original DLL); rollback snapshots likewise resolve via `snapshot.filesDir`. `recordBackup`, `restoreBackup`, `makeRollbackSnapshot`/`rollbackPrepare`, `writeSteamSettings({ targetDir })`, and `preserveIdentity({ targetDir })` all write/restore relative to each entry's directory, so **Restore** puts both the original bridge DLL and any older beside-exe files back byte-identically in their own folders and removes empty `steam_settings` folders. `installSteamApi` also snapshots and backs up `steam_settings/configs.user.ini` so `preserveIdentity` writes are covered by rollback and Restore.

## UE Steamworks emulator detection + voices38 (2026-12-30)

- Unreal games keep the Steamworks module at `<Game>/Engine/Binaries/ThirdParty/Steamworks/<version>/<Win64|Win32>` — too deep for the BFS (depth 4) and outside the exe dir (`<Game>/<Project>/Binaries/Win64`). `probeUeSteamworks(appDir, mark)` runs after the BFS only when the game itself has no other emulator marker (and when a `steam_settings` without an appid was found), walks the app dir + up to 4 ancestors, and stops at the first level that has a `Steamworks` tree at all (so a shared parent folder's engine tree can never be claimed). Inside it accepts Goldberg `steam_settings` (only when `steam_api(64).dll` sits beside them) or the voices38 GSE marker `steam_api(64).v38` → new order key `goldbergV38` (emulator `goldberg`, appid `""`; the Steam-link appid fills in).
- First case: Mafia The Old Country (SteamRIP voices38 build) — `voices38.dll` next to the exe (exports `CreateInterface`; the exe aborts without it), `steam_api64.v38` (11 MB Goldberg/GSE `steam_api64`) + Valve's `steam_api64.dll` + `steam_settings/` (appid 1941540, `configs.user.ini` account voices38, DLC list) under `Engine/.../Steamv157/Win64`. Do NOT press "Use Goldberg emulator" on such a game: the exe requires voices38.dll and a Goldberg switch stacks a second emulator for no gain; with detection fixed the card reads Active · Goldberg and the watcher reads `GSE Saves/<appid>/achievements.json`.

### Emulator override — point to your emulator (2026-12-31)

- The Steam emulator card's **Emulator override** panel now has **Browse file…** (`gb-override-browse-file`) and **Folder…** (`gb-override-browse-folder`) beside the state-file field. `msp:goldberg:pickEmulator({mode, startDir})` opens the native Electron dialog and returns `{ok, path, inferred}`; `achievements.inferEmulatorSource(path)` reads the picked file/folder and fills what it recognizes: family (from `steam_emu.ini` banners/RUNE `.rne`/`ColdClientLoader.ini`/`tenoke.ini`/`steam_settings`/save-path segments), Steam appid (INI `AppId`/`RealAppId`, TENOKE `id`, sibling `steam_emu.ini`, numeric parent folder), and the state file when the pick is (or contains) `achievements.json|ini`, `user_stats.ini`, `achieve.dat`, `SOVEREIGN.ini`, etc. Picking either side of a rune (e.g. `steam_api64.rne` or its `steam_emu.ini`) fills RUNE + appid; picking the game folder runs emulator detection; picking the `Public/Documents/Steam/RUNE/<appid>/achievements.ini` fills family, appid, and statePath. Unrecognized picks leave the select for the user to choose and never overwrite existing fields except through the same form.
- Manual override remains the fallback for detection misses (e.g. emulator data outside the active prefix); `writeEmulatorOverride` validates the state file exists/is a file/<5 MiB. Test: `tests/achievements.test.cjs` covers RUNE config/rne/folder/state file, GSE save file, ColdClientLoader/steam_settings, and an unrecognized file.

### RUNE parser fix + overlay toast (2026-12-24)

- **RUNE `achievements.ini` format**: one `[API_NAME]` section per achievement with `Achieved=1` / `UnlockTime=<unix>`, plus a `[SteamAchievements]` index block (`00000=NAME`, `Count=N`). The generic INI parser treated that section as flags and recorded a bogus unlocked achievement named **"Count"** when `Count=1` (and missed the real unlocks). `parseRuneAchievements` now reads the per-achievement sections; the generic parser ignores `Count`/numeric keys in a `[SteamAchievements]` block. Migration **v19 `rune-achievement-metadata-cleanup`** deletes the bogus `Count` row; live DB re-parsed → Kingdom Rush 5 shows 3/98 (TIPPING_THE_SCALES, FIELD_TRIP_RUINER, LEARNING_THE_ROPES with real unlock times).
- **Overlay toast replaces the system notification while playing**: `emitUnlock` (launcher unfocused) now queues a custom frameless transparent always-on-top `BrowserWindow` (`type: "notification"`, `alwaysOnTop screen-saver`, `focusable:false`, click-through, positioned top-right of the cursor's display; now bottom-right, 6.2 s; outer shadow contained inside the card margins so no rectangular window seam shows): dark glass card with amber border/glow, 60px achievement icon (trophy fallback), `ACHIEVEMENT UNLOCKED` eyebrow, name, game, animated 4.2 s drain bar and slide-in. Unlocks queue sequentially (4.2 s each); hides when empty. On overlay failure it falls back to the Electron Notification. Verified on Hyprland: a `type:"notification"` alwaysOnTop window renders above a fullscreen window (screenshot pixel test), and an Electron probe captured the toast PNG (icon + text + bar, no clipping).

### Game data management (2026-12-24)

- `electron/modules/core/gameData.js` + IPC `msp:library:dataInfo` / `msp:library:deleteData` + preload `library.dataInfo` / `library.deleteData`: describes the game's own prefix (path, exists, save files/bytes/last-modified via dataHomes.describeHome) and any shared external prefix; deletion moves `<data>/MySweetLauncher/prefixes/<gameId>` to the OS **Trash** (`shell.trashItem`), never touches a shared prefix belonging to another launcher, and either clears the copy link (`forgetSource: true`) or keeps `prefixSource`/`prefixCopiedAt` (`forgetSource: false`) so "Copy from <launcher>" can restore it.
- Edit game → Launch → **Game data** card now shows the source/copy date, full path (ellipsized), live stats (files · size · last saved), and actions: Open folder (own or shared prefix), Refresh from <launcher> / Copy from <launcher>, Replace from another launcher…, **New game data…** (trash own prefix + clear link → fresh), **Delete game data…** (trash own copy, keep source link → "No data in MySweetLauncher — copy from X to restore it"), Cancel copy (pending state), Unlink prefix (shared external, folder untouched). Results reported inline ("Game data moved to Trash."); all destructive actions confirm first and run immediately (form baseline updated so unsaved edits remain dirty).
- Verified with an Electron probe (fixture prefix): copied state shows stats/buttons; Delete keeps link and moves prefix to Trash; Copy from Steam restores it; New game data clears the link and shows the fresh-prefix card; screenshot review (card stacked: text block, divider, actions row with Delete pushed right). 733 unit tests (+5 gameData tests) and library/detail smokes pass.

### Multiple game data sets (2026-12-24)

- Each game can keep several MySweetLauncher-managed prefixes ("Game data 1", "Game data 2", …). `launch_configs.prefix_sets` (migration v20) stores `{active, sets:[{id,name,dir,source,copiedAt,createdAt}]}`; the default set is `<prefixesDir>/<gameId>`, new sets are `<prefixesDir>/<gameId>--<setId>`. The active set is mirrored into `prefix_source`/`prefix_copied_at` (`prefix` stays `""` for own sets), and `prefixPaths.activeOwnPrefixRoot` is used by launch plans, the Goldberg prepare path, the achievement watcher and the data copy so the selected set is the one that runs/watches.
- **New game data…** adds a new empty set and selects it — existing sets and their folders are untouched (no Trash). **Selecting** a set radio switches the active prefix immediately (`msp:library:selectData`). **Delete game data…** (`msp:library:deleteData` with `setId`) moves only that set's own folder to Trash and removes it from the list (the default slot survives as a fresh empty prefix; other sets are kept). A shared external prefix is only unlinked, never deleted.
- UI: Game data card lists all sets (radio dot, name, IN USE tag, source/stats/added meta, ellipsized path) above the active set's summary/actions. IPC `msp:library:newData` / `selectData`; GameForm syncs form + baseline on each data operation. Tests: `tests/gameData.test.cjs` (8) + launch active-set plan test + Electron probe (new → 2 sets, default intact; select back shows copied state; delete new set trashes only its folder, default data stays). 737 unit + smokes pass.

### Every unlock toasts (incl. backfilled) + wizard store default (2026-12-24)

- Watcher no longer skips unlocks older than 180 s: every fresh unlock recorded by `recordUnlocks` (live, or already-unlocked achievements discovered when a game is added/copied) emits the bottom-right overlay toast, queued sequentially (6.2 s each). Freshness now only gates the unlock screenshot (backfilled unlocks take no screenshot). `emitUnlock` always shows the overlay window — even when the launcher is focused — and the in-app DOM toast was retired (renderer keeps the WebAudio chime via `msp:achievements:unlocked`).
- Add game wizard: default store selection is **Other** (`stores` initializes/resets to `["other"]`) for Search game and Custom entry; metadata no longer auto-adds Steam (`addStore("steam")` removed from `chooseResult`/`applyHowTo`). Users can still pick Steam manually. Verified via probe: Custom entry → store step has `wz-store-other` pressed, `wz-store-steam` not pressed.
- Achievements smoke updated: asserts the OS overlay window (`alwaysOnTop` + `isVisible`, reads body text) instead of the old DOM toast, adds an old-timestamp ACH_2 that still toasts, and checks no overlay replay after restart. One-time live DB nudge: GoW Ragnarok's 4 recorded unlocks had `unlocked_at` cleared so the restarted watcher re-detects them and shows their overlay toasts.

### Stacked overlay window (2026-12-24)

- One reusable frameless transparent BrowserWindow (`type: 'notification'`, `alwaysOnTop 'screen-saver'`, `focusable: false`, click-through) hosts a persistent HTML stack document (`.stack` bottom-aligned, 430×436 window anchored to the cursor display's bottom-right; padding supplies the 18 px inset). Cards (`.slot` → `.toast`) are added/removed with `executeJavaScript` (`window.__addToast` / `__removeToast`) — no window reload per toast — so up to `OVERLAY_MAX = 4` cards stack simultaneously, each with its own slide-in, 6.2 s lifetime and drain bar; extra unlocks wait in `pendingToasts` (4-at-a-time bursts) and the window hides 260 ms after the last card's leave animation. `emitUnlock` still always calls `showOverlayToast`; failure falls back to `Notification`, and the window is recreated if its load/execute fails.
- This mirrors PlayniteAchievements' model (justin-delano/PlayniteAchievements): one borderless topmost window with an ItemsControl holding a stack of toast cards (per-card animation/placement, monitor-aware positioning), rather than one window per notification. Electron has no Wayland layer-shell API; if a game bypasses the compositor (exclusive DRM/plane fullscreen) a Quickshell/gtk4-layer-shell helper would be the next step, but the notification-type window already sits over Proton/windowed games on Hyprland.
- Probe: 6 simultaneous Goldberg unlocks → 4 cards visible (`ACH_1..4`), after 6.9 s `ACH_5..6`, then window hidden; bounds 430×436 at bottom-right; screenshot reviewed. 737 unit + achievements smoke pass.

### Achievements parity pass (2026-12-24, items 1-2, 4-8)

- **Browse & sort**: per-game filters for rarity tier / trophy / category + sort (custom order, unlocked date, rarest/most common, name, points); hub search, status filter (all/completed/in progress/not started/no info), sort (recent/progress/unlocked/name), "Recent unlocks" strip (latest 12) and completed-games + Collection/Prestige score cards. `achievementStats` now returns `completedGames` + `scores`; `hubSummary` rows carry `completion`.
- **Completion model**: `achievementCompletion` / `completionFromCounts` (filtered rows ignored): completed when all non-filtered achievements are unlocked **or** all capstones are unlocked; badge `platinum` when a platinum trophy is unlocked, else `completed`. Hub/detail show Completed/Platinum badges. Watcher detects completion transitions: optional "Game completed" overlay toast (distinct style/arpeggio) and optional auto-mark of `games.completion_status_id` = Completed (only from Not Played/Plan to Play/Playing/NULL).
- **Notification settings** (hub → Notifications modal, persisted in `kv`): chime on/off, volume, duration (2–20 s), max stacked (1–5), corner (5 anchors incl. bottom-center), completion toast, auto-mark-completed, unlock-screenshot delay; Test toast button. Overlay window bounds/corner now follow these settings (`overlayLayout`, `applyOverlayPreferences`); the renderer chime picks rarity/completion tone and respects sound/volume from the emitted payload.
- **Screenshots**: capture delay setting applied before `grim`/`desktopCapturer`; backfilled completion unlocks always get a shot (normal backfills keep toasts but no shot); new Screenshots gallery modal (latest 300, click for lightbox).
- **Overrides & links**: detail header has "Exclude from refresh" toggle (uses `msp:achievements:meta`; persisted `excluded`), "View on Steam" (opens `steamcommunity.com/stats/<appid>/achievements`), Refresh disabled when excluded; `meta` IPC resets the watcher plan.
- **CSV & PA custom data**: detail header Export CSV (PA-compatible 14-column template) / Import CSV (partial-row edits by ID; unknown IDs become manual achievements). `playnite-extensions.js` now imports PA per-game custom data beyond ManualLink: notes, filtered names, order, category/type overrides, capstone, `ExcludedFromRefreshes`, Steam provider override, and `CustomAchievements`.
- Tests: `tests/achievementCompletion.test.cjs` (4) + existing suites; 741 unit tests pass + achievements smoke; Electron probe verified hub tools, notification settings persistence + test toast bounds, detail filters/sort, completion badge, CSV buttons, exclude/view controls. Deferred: local console emulator trophy readers (needs retro-library integration), RetroAchievements account provider (needs API key), store-account providers (per owner: future).

### Console emulator trophies + rarity/filter fixes (2026-12-24)

- **RPCS3 (PS3) local trophies** (`electron/modules/core/consoleAchievements.js`): scans RPCS3 `dev_hdd0/home/*/trophy/*` under `~/.config/rpcs3` (plus `~/.local/share/rpcs3`, Flatpak), parses `TROPCONF.SFM` + English `TROP_01.SFM`/`TROP.SFM` overlay + `TROPUSR.DAT` (table type 6, trophy id @+16, state @+20, .NET ticks/10 @+40). Trophy sets match PS3 retro games by normalized title; matched games mirror into hidden `games` rows (`id: "retro-<retroId>"`, `source: 'retro'`, `hidden: 1`) so achievements/completion/CSV share the same tables, and stale rows are removed on re-sync (only when every discovered trophy set parsed cleanly, so unreadable/corrupt files never cascade-delete cached progress). Trophy types (P/G/S/B), hidden, group→category/DLC and localized names are stored. Watcher handles retro plan entries, toasts backfilled + live unlocks through the overlay. Hub rows open the game detail page (GameAchievements shows the trophy list there). Deferred: ShadPS4/Vita3K/Xenia readers (platforms not in the retro shelf yet; the SFM parser is reusable).
- **Rarity tiers**: `rarityLabelForPct` (UltraRare ≤5%, Rare ≤15%, Uncommon ≤30%, Common >30%) derived in `parseSteamSchemaHtml`, `upsertDefinitions`, `saveAchievement`; migration **v21** backfills existing Steam rows. Hub breakdown + detail chips show tier + %, and the edit modal auto-derives the tier while typing %.
- **Per-game filters/sorts** in `src/shell/achievementFilters.mjs`: label-only rarities resolve to their tier tone; sorting is global (category groups only in custom order); hidden locked rows sort under "Hidden achievement"; Name uses visible names.
- Tests: `tests/achievementFilters.test.mjs`, `tests/consoleAchievements.test.cjs`, migration/CSV assertions in `tests/achievementCompletion.test.cjs` — 758 unit pass + smoke; Electron probes verified live-copy hub tiers, global name/rarest sort, Rare/Common filters, and RPCS3 fixture end-to-end (parse → hidden row → overlay "Secret Trail").


### Import race: lowercase ghost definitions + false auto-Complete (2026-12-27)

- Fresh Folder Scan imports start the watcher before the official Steam definitions land. TENOKE/CODEX
  state files use lowercase api names (`doc_im_from_the_future`, `ach_1`) while Steam uses uppercase
  (`DOC_IM_FROM_THE_FUTURE`, `ACH_1`); `recordUnlocks` had no schema yet so it inserted unlock-only
  ghost rows. Minutes later `upsertDefinitions` inserted the canonical rows, leaving duplicates:
  **Kingdom Rush 6 showed 34/94** (60 official + 34 lowercase ghosts, all 34 ghosts unlocked; real
  progress 34/60), Dishonored 2 showed one ghost `ach_1` beside `ACH_1`.
- The temporary unlock-only table also looked complete: completion computed 34/34 (or 1/1) and
  `autoComplete` set status **Completed** for 8 freshly imported games before their real schemas
  arrived. Fixes: `upsertDefinitions` now merges case-insensitive existing rows (carries
  unlocked_at/unlock_source onto the canonical row, deletes ghosts); `autoComplete` requires at
  least one official (`origin != ''`) definition; migration **v25** clears race-era Completed
  statuses (no manual status lock, schema contradicts, filtered achievements excluded, unlock rows
  created before definitions) and merges existing case duplicates (v25 + v26 append-only follow-up
  so already-migrated DBs get the corrected rule). Verified on a live DB copy: KR6 → 60 total / 34 unlocked,
  Dishonored 2 → 50 / 1, 8 false Completed statuses cleared. Tests: new lowercase-merge test in
  `tests/achievements.test.cjs`.


### Toast hardening: schema gate, local icons, dedupe, burst summary, display re-anchor

- Watcher defers state-file parsing while auto-refresh is armed for a game with a Steam appid but
  neither an official schema nor a finished/failed attempt (`awaitingOfficialSchema`), so fresh
  imports toast the real name/icon instead of lowercase unlock-only ghost rows. When auto-refresh
  is disabled or a schema fetch already failed, state files are read immediately (emulator-only
  games keep working; tests set MSP_DISABLE_AUTO_ACH=1).
- `toast-icons.js` caches Steam achievement icons under `userData/achievement-icon-cache` and
  resolves `msp-artwork://ach/` local icons to data URLs; `resolvePayloadIcon` passes a cached
  data URL when available and kicks off a background cache on miss. `refresh()` warms the icon
  cache for the fetched definitions before the next tick; the OS-notification fallback uses a
  `nativeImage` built from the data URL too.
- `emitUnlock` dedupes identical payloads within 4 s (`gameId|kind|apiName|unlockedAt`). More than
  4 backfilled unlocks in one tick (`BURST_BACKFILL_THRESHOLD`) collapse into one
  "N achievements unlocked" summary toast; live unlocks still toast individually.
- `overlay-host` re-anchors an open toast/menu on `display-added`, `display-removed` and
  `display-metrics-changed`.
- Tests: `tests/toastIcons.test.cjs`; unit suite 1099 / 1098 pass / 1 skipped; achievements-smoke
  PASS.


### Schema gate v2: per-game state machine + retry/backoff (2026-12-27)

- `achievement-schema.js` stores `achievement_schema:<gameId>` JSON `{state, appid, since, at,
  attempts, nextAt, reason}`. States: `pending → ready | empty | failed → fallback`. The watcher
  defers emulator state files while pending/failed; `fallback` releases after 5 minutes
  (`SCHEMA_FALLBACK_MS`) if Steam stays unreachable. State files stay on disk while deferred, so no
  unlocks are lost.
- Failures no longer release the gate and no longer retry 12 hours later: `recordFailure` backs
  off 1m → 5m → 15m → 60m; a failed refresh of a schema already marked `ready`/`empty` keeps the
  loaded schema usable while still recording `nextAt`/`attempts` for retry. `refreshStale()` skips
  games whose `nextAt` is in the future, schedules the next retry after finishing, and queues a
  rerun if an import/refresh is requested while a sweep is already running (new imports are first
  because rows are ordered `created_at DESC`).
- Gate is no longer tied to the UI Auto-fetch toggle: `autoRefreshEnabled()` only controls whether
  fetches run; the gate stays armed unless `MSP_DISABLE_AUTO_ACH=1` (test/operator kill switch).
  With Auto-fetch off, a pending game defers for the 5-minute fallback window, then lets the
  watcher read state files. Appid overrides clear `achievement_meta`/`achievement_attempt` and reset
  the schema state to pending; the gate resolves the live appid (`expectedSteamAppid || entry.appid`)
  so a newly linked appid inside the plan TTL cannot slip through. Schema readiness requires
  `origin='steam'` rows (`hasSteamSchema`) and a matching state appid. Deferral/fallback decisions
  log once per game.
- Tests: `tests/schemaState.test.cjs` (pending → ready/empty, failure backoff/fallback, appid
  reset, env bypass, legacy meta, ready-schema failure); unit 1104 / 1103 pass / 1 skipped;
  achievements-smoke PASS.


### Game Pass (WinGDK) OnlineFix builds (Palworld) — not a Steam crack

Game Pass builds (`.../Binaries/WinGDK/<Game>-WinGDK-Shipping.exe`, `MicrosoftGame.config`, `appxmanifest.xml`) cracked by online-fix.me's GDK patch carry an `OnlineFix.ini` with a Microsoft Store `ProductId` (12-char alphanumeric, e.g. Palworld `9NKV34XDW014`) rather than Steam's numeric `RealAppId`, plus `OnlineFix64.dll` and `dlllist.txt`. `detectEmulator` returns `null` deliberately (our `onlinefix` family requires numeric `RealAppId` and reads `Documents/OnlineFix/<SteamAppId>/Stats/Achievements.ini`, which this GDK crack never writes). Game binaries are WinGDK/Game Pass builds using `OnlineSubsystemGDK` / `XblAchievements` (`xsapi.dll`) and/or `EOS_Achievements` — zero Steamworks achievement calls (`OnlineSubsystemSteam` and `steam_api64` absent from Palworld's exe), so Goldberg switching cannot produce Steam achievements on this binary.

`goldberg.isGDKOnlineFixBuild(appDir, exeDir)` detects that pattern and `switchBlockers` emits `gdk-onlinefix-build` (honored by `preparePolicy.canPrepare`, card blocker note with no switch button and card title `Game Pass (GDK) build`, and backend `prepare` refusal). Tracking Steam achievements for the same title requires its Steam `Win64` build.
