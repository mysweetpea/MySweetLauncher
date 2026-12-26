# Launch runners & play sessions

**Phase 4** · `electron/modules/core/launch.js` (pure: command building, Proton detection, session SQL) + `launch-ipc.js` (spawn, stop, heartbeat, IPC) + `src/shell/LaunchOptions.jsx`, `useLaunchState.js`, Play/Stop on the detail page.

## Runners

A game's launch config lives in `launch_configs` (`runner`, `executable`, `args`, `working_dir`, `env`, `prefix`), edited from **Launch options** on the detail page.

| Runner | Spawned command | Notes |
|---|---|---|
| `native` | `executable` + args | Must be an executable file; relative paths resolve against the working dir (or `$HOME`). Default cwd = executable's folder. |
| `command` | `/bin/sh -c "<command> [args…]"` | `executable` is a command line (`sleep 3 && echo ok`). Args are appended quoted. cwd defaults to `$HOME`. |
| `proton` | `umu-run "Z:\\…\\game.exe" [args…]` | Env: `PROTONPATH`, `GAMEID`, `WINEPREFIX`. Needs umu-run on `PATH`. |
| `wine` | `wine <exe> [args…]` | Env: `WINEPREFIX`. Needs `wine`/`wine64` on `PATH`. |
| `steam` | — | Honest error for now ("isn't wired yet") — lands with the Steam importer. |
| `emulator` | — | Honest error; Phase 6. |

Arguments are split shell-style (`"two words"`, `'two words'`, `\ `); an unclosed quote is a launch error.

### Env / args overrides

`env` is stored as a JSON object, edited in the dialog as `KEY=value` lines (blank lines and `#` comments ignored, surrounding quotes stripped). It is merged over the launcher's own environment.

### Proton resolution (verified on the owner's machine)

1. `PROTONPATH` in the per-game env wins (must contain an executable `proton` script).
2. Otherwise the **newest GE-Proton** found in: `~/.local/share/Steam/compatibilitytools.d`, `~/.steam/steam/compatibilitytools.d`, `~/.steam/root/compatibilitytools.d`, the flatpak Steam path, `/usr/share/steam/compatibilitytools.d`, `/usr/lib/steam/compatibilitytools.d`, `~/.ascendara/runners`, `~/.local/share/Steam/steamapps/common`.
3. No GE-Proton → a CachyOS Proton → any other build with a `proton` script.

`GAMEID` defaults to `umu-default`; override it in the env box. Prefix: the config's `prefix`, else `$XDG_DATA_HOME/MySweetLauncher/prefixes/<gameId>` (created on launch).

On this PC that resolves to `GE-Proton11-18-x86_64` via `/usr/bin/umu-run` — the same path VODKA uses.

## Play sessions

- `play` → `play_sessions` row (`started_at`, `ended_at NULL`, `seconds 0`) → spawn → heartbeat every 30 s writes `seconds` (row stays open).
- Normal exit / **Stop** → `ended_at` set, `seconds` = wall time, and the game gets `playtime_seconds += seconds`, `play_count += 1`, `last_played_at = ended_at`.
- Spawn failure → the row is deleted; the error is returned to the UI (`Executable not found: …`, `No executable set in the launch options`, `Command not found: …`, `No Proton build found …`, `umu-run was not found …`).
- Double launch of the same game → error "Game is already running". Different games may run at once.
- **Folder tracking (`trackingMode: "folder"`):** after the spawned process exits, the session stays open while
  any process runs from the install folder. Wine/Proton games are matched too: their `/proc/<pid>/exe` is
  `wine-preloader` and the game path sits in argv as `Z:\\...` (mapped back to `/...`).
- **Steam / xdg-open handoffs are watched dynamically:** the wrapper exits at once and the real game can take
  minutes to appear (prefix upgrade, Vulkan shader processing). The launcher polls `/proc` every 2 s
  (cap 20 min for the game to show up, 12 h hard stop), opens the `play_sessions` row at the FIRST sighting
  of a folder process — so the pre-launch wait is never counted as playtime — and finishes the session
  when that process disappears. While the game is still invisible the running state carries `pending: true`
  (the UI shows a spinner + "Launching"; it flips to the Stop pill when the process is detected). Stop
  finalizes immediately. Other short-lived wrappers keep the 15 s
  The emulator and native runners are the game process itself: their exit closes the session at once
  (no hand-off grace window); other short wrappers still get the start-up window.
  start-up window; a native exe exiting early still ends the session at once.
- **App quits mid-game:** games are spawned `detached` (own process group/session) and keep running; `before-quit` (and the relaunch IPC path, which uses `app.exit()`) runs `settleRunningSessions()` so the session closes at quit time with its playtime. After a crash, the row stays `ended_at IS NULL` and the next start's `recoverOpenSessions()` settles it: `ended_at = started_at + seconds` (last heartbeat), totals updated.

## Stop = entire process tree

Proton/umu games `setsid()` through pressure-vessel, so a simple group kill leaves the wine tree alive. Stop therefore:

1. snapshots `/proc` and collects **every descendant** of the game process (root included),
2. adds every pid whose environment carries the per-launch `MSP_LAUNCH_TOKEN` (injected at spawn; inherited by umu-run → pressure-vessel → proton → wine → game — verified 17 processes),
3. sends `SIGTERM` to every pid's process group, waits up to 5 s for exit, then `SIGKILL`s whatever survives (re-scanning by token) and waits up to 1.5 s more.

Verified: Bad North under GE-Proton (17-process tree) leaves zero processes after Stop.

## UI

- Detail page: **▶ Play** (becomes **■ Stop** while running), **Running · 0:12** pill with a live timer, honest error box under the header, Playtime/Play count fields refresh when the game stops, session history list.
- Library grid/list: `● Running` badge on cards/rows of running games (`useLaunchState()` follows `msp:launch:state`).
- Launch options dialog: runner select, executable (+ Browse…), arguments, working directory (+ Browse…), prefix, env lines.

## Evidence (isolated profile, 2026-12-19)

| Game | Runner | Result |
|---|---|---|
| osu! (`/usr/sbin/osu-lazer`, native AppImage) | native | running · stopped · 14 s, play count 1 |
| Bad North: Jotunn Edition (`BadNorth.exe`) | proton (GE-Proton11-18 + umu-run) | game window up (RAW FURY splash, DXVK 144 fps), stopped, 20 s, play count 1, **0 leftover processes** |
| `sleep 3 && echo command-entry-ok > file` | command | 3 s, play count 1, file written |

Screenshots + log: `docs/evidence/phase-4-*.png` / `phase-4-real-games.txt`.

## Add game: How to run is required, and prefilled (Dec 2026)

The wizard used to let Search game / Custom entry skip the How to run step, so a game could be
created with no launch target and failed on first Play ("No executable set in the launch options").
Now:

- **Gate.** `validateRunTarget(run, probe)` in `src/shell/runHelpers.mjs` decides whether a target is
  ready: `native`/`proton` need an existing file (native also needs the executable bit — probed by
  `msp:launch:checkTarget` → `launch.probeTarget`), `steam` needs a `steam://rungameid/<id>` link (a bare
  app id or store URL is normalised by `normalizeSteamTarget` on blur), `command` needs any text.
  `RunFields` runs the probe (300 ms debounce) and shows `.runx-check` under the field; the wizard
  turns **Next** off until `runCheck.ok`, with the reason in a footer hint beside the button.
- **Prefill.** `locateInstalledGame({name, appid, roots})` (library-import.js, IPC
  `msp:import:locateGame`) looks for the game: Steam manifest by app id (then title), Heroic
  Epic/GOG and Lutris records, then the scan folders from the Scan folder tab. Entering How to run
  calls it once (`wz-locate` banner: searching → "Filled in from your installed copy · Steam · path"
  or "No installed copy found"). It fills only empty fields: Steam titles get runner `steam` +
  `steam://rungameid/<appid>` + the install folder and manifest size; other hits get the executable
  (runner inferred) + install folder. A metadata pick with a Steam app id already pre-fills the
  Steam link, so the step is valid before the lookup returns.
- A folder game or a game that is not installed stays gated until the user points at its executable
  or types a Steam link / command — the wizard no longer sends a game without a launchConfig.

## OnlineFix games (Steam-backed Proton launch)

OnlineFix games ship `OnlineFix.ini` + `dlllist.txt` + `winmm.dll`; under Proton they fail with
"Failed to load steam overlay dll / original steamclient (error 126/998)" unless the game runs like
a Steam title. `launch.buildLaunchPlan` (Proton runner only) now detects OnlineFix via
`achievements.detectEmulator` and, before every launch:

1. **Steam env**: sets `UMU_USE_STEAM=1`, `SteamClientLaunch=1`, `SteamAppId`/`SteamGameId` (from
   `RealAppId`) and `STEAM_COMPAT_CLIENT_INSTALL_PATH` to the host Steam root (native or Flatpak),
   so Proton keeps its Steam bridge instead of forcing `lsteamclient=d`.
2. **Prefix Steam files**: copies `steamclient64.dll`, `steamclient.dll`,
   `GameOverlayRenderer64.dll`, `Steam.dll` and `steam.exe` from the host Steam folder into
   `<prefix>/drive_c/Program Files (x86)/Steam/` when missing or stale.
3. **dlllist.txt**: trims blank lines and writes CRLF with **no trailing newline** (Wine's winmm
   loader tries to load the trailing empty entry once the real DLLs succeed), once, keeping the
   original as `dlllist.txt.msp-bak`. Looks next to the exe first, then the install folder; a BOM
   and CR/LF line endings are normalized; an existing `.msp-bak` is never overwritten.
4. **WINEDLLOVERRIDES**: merges the user's explicit entries first, then
   `onlinefix-parser.scanModLoaderOverrides()` (`winmm=n,b` for proxy DLLs, `=n` for every DLL in
   `dlllist.txt`, plus mod-loader DLLs like `dinput8`/`version`).
5. **Detection**: strong OnlineFix/SteamFix markers (or `detectEmulator`), with a 32-bit PE check
   that requires Steam's 32-bit `steamclient.dll`; Steam appid comes from `RealAppId`, else the
   embedded `AppId`, else Spacewar `480`.

Steam must be installed, running and signed in; the launcher errors before starting with a plain
message otherwise. Verified with How to Fish (OnlineFix, appid 4001890): 0 error dialogs, game
window up, Steam overlay/client DLLs loaded.
