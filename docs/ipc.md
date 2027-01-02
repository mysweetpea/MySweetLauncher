# MySweetLauncher — IPC guide

**Phases 1–8** · living doc — update it whenever a new `msp:` channel or rule lands.

## Process model

```
renderer (src/shell, React)  ──►  window.electron  ──►  preload (electron/preload.js)  ──►  main (electron/modules/*)
        no Node, no require          contextBridge            ipcRenderer.invoke / on             ipcMain.handle
```

- `contextIsolation: true`, `nodeIntegration: false` (inherited window settings).
- The renderer only ever talks to the main process through `window.electron` (a `contextBridge` object defined in `electron/preload.js`). Never import `electron` or Node modules in `src/`.
- The inherited Ascendara code registered a large legacy IPC surface (channels like `get-settings`, `retro-*`, `downloads-*`). The shell must not add new callers to legacy channels; new work goes through the `msp:` namespace. When a later phase reuses an Ascendara module, document the channels it uses in its phase notes.

## The `msp:` namespace (forward surface)

- Channel naming: `msp:<area>:<action>` (e.g. `msp:info`, later `msp:library:list`, `msp:db:...`).
- Main process: register with `ipcMain.handle` in a module under `electron/modules/core/` (or a phase module) — `electron/modules/core/msp.js` owns the Phase 1 surface. Validate every argument at the boundary; return plain serializable objects; throw `new Error(...)` for failures (the renderer promise rejects with it).
- Preload: expose thin functions under `window.electron.msp` that call `ipcRenderer.invoke("msp:...")`. No logic in preload beyond argument passthrough.
- Main → renderer events: `webContents.send(channel, payload)`; preload wraps them with `preloadIpc.subscribe(channel, callback)` and returns an unsubscribe function. Existing example: `window.electron.onSettingsChanged((_event, settings) => …)`.

### Current channels

| Channel | Args | Returns | Notes |
|---|---|---|---|
| `msp:info` | — | `{ name, version, schemaVersion, dbPath, dataDir, userDataDir }` | Shell identity + DB proof. `window.electron.msp.info()` |
| `msp:backups:list` | — | `{ dir, items[{ name, kind, size, mtime, path }] }` | Local database snapshots beside the DB (`backups/`): daily `snapshot-*` (kept 7), `pre-migration-*` (kept 5, written before schema upgrades), `pre-restore-*` (kept 2). Newest first. |
| `msp:backups:restore` | `name` (file name inside `backups/`) | `{ ok: true, restarting: true }` | Validates name + `quick_check`s the snapshot, snapshots the live DB as `pre-restore-*`, closes the DB, moves WAL/SHM aside, swaps the snapshot in and relaunches the app (`app.relaunch()` + exit after 400 ms). On any failure the sidecars are put back and the existing DB is reopened. |
| `msp:library:list` | filters `{ q, statusId, platformId, genreId, tagId, includeHidden, sort, dir }` | `GameSummary[]` | Grid/list query. Hidden games excluded unless `includeHidden`. Sort whitelist: `name`, `rating`, `release_date`, `playtime`, `created`, `updated`, `last_played`; nulls last. |
| `msp:library:get` | `id` | `Game \| null` | Full detail: relations as `{id,name}`, links, media, launchConfig, recent sessions. |
| `msp:library:create` | input object | `Game` | Validates + normalizes; resolves/creates platform/status/dev/publisher/series/genre/tag/feature rows by name. Optional `id` (UUID), `lastPlayedAt`/`createdAt`/`updatedAt` (ISO) and `launchConfig` ({runner, executable, args, workingDir, env, prefix}) exist for the Playnite importer. Existing id → `MSP_CONFLICT`. |
| `msp:library:update` | `id`, partial input | `Game` | Only the provided keys change; arrays (`genres`/`tags`/`features`/`links`) replace the whole set; `""`/`null` clears a lookup; `launchConfig: null` removes the launch config. |
| `msp:playnite:pickBackup` | — | `string \| null` | Native folder picker for a Playnite backup folder. |
| `msp:playnite:scan` | `backupPath` | `ScanReport` | Dry run: `{ backupPath, total, alreadyInLibrary, newGames, unreadable, fields:[{key,label,present,mapped}], mappedPercent, unmapped:[{field,count}], logos, warnings: string[] }`. Writes nothing. |
| `msp:playnite:import` | `backupPath` | `ImportSummary` | `{ total, imported, skipped, failed, failures[], warnings[] }`. Existing game ids are skipped (idempotent). Emits `msp:playnite:progress` events `{processed,total,imported}` while running. |
| `msp:launch:play` | `gameId` | `{ gameId, pid, startedAt, runner }` | Builds the launch plan, spawns detached, opens a `play_sessions` row. Errors: `MSP_LAUNCH` (no executable, missing file, not runnable, umu-run/Proton/wine missing, command not found), "Game is already running". |
| `msp:launch:stop` | `gameId` | `{ stopped: boolean }` | Kills the whole process tree (snapshot + `MSP_LAUNCH_TOKEN` sweep), SIGTERM → 5 s → SIGKILL. Session finalizes on exit. |
| `msp:launch:state` | — | `[{ gameId, name, pid, startedAt, seconds, pending, paused }]` | Snapshot of running games. Broadcasts `msp:launch:state` (`pending: true` = steam/xdg-open handoff waiting for the game process; session opens on detection) `{ gameId, name, running, pid, startedAt? / code? signal?, pending?, paused?, seconds? }` on start/exit/pause. |
| `msp:launch:pickExecutable` / `msp:launch:pickDirectory` | — | `string \| null` | Native file/folder pickers for the launch options dialog. |
| `msp:import:scan` | `{ source, roots? }` (`steam` \| `heroic` \| `folders`) | `Preview` | Dry run, writes nothing: `{ source, roots, total, newCount, linkedCount, existingCount, missingCount, newNames[], linkedNames[], missingNames[], warnings[] }`. `folders` needs a non-empty `roots` array. |
| `msp:import:run` | `{ source, roots? }` | `ImportSummary` | `{ source, total, imported, linked, existing, missing, missingInstalls, warnings[] }`. Idempotent; vanished entries are flagged `installed = 0`. |
| `msp:import:scanFolders` | `{ roots[] }` | `{ roots[], skippedRoots[], warnings[], groups{ sure[], likely[], possible[] }, counts{ found, alreadyInLibrary, sure, likely, possible } }` | Scan folder tab: walks every root 4 deep; each candidate `{ installPath, name, confidence, evidence[], executables[{path,name}], appid }`. Sure = matches a Steam record, Likely = embedded Steam App ID, Possible = names only. Anything already in the library is excluded and counted. |
| `msp:import:importFolder` | `{ selections[{ installPath, name, executable }] }` | `{ ...ImportSummary, warnings[] }` | Imports the ticked scan rows with the chosen executable (must live inside the folder and be an exe, else falls back to `findGameExecutable`); backfills `installDir`; folders without any executable are skipped with a warning. |
| `msp:import:cancelFolder` | — | `{ ok }` | Ask the running `msp:import:importFolder` to stop between entries/files. Returns `ok: false` when no import is running. The in-flight prefix clone finishes and is discarded; the summary comes back with `cancelled: true` and partial counts. |
| `msp:import:diskFree` | `dir` | `{ path, freeBytes, totalBytes }` | `statfs` free space for a "Where to look" folder. |
| `msp:import:suggestRoots` | — | `{ roots[] }` | First-run defaults: `~/Games` plus each Steam library's `steamapps/common`. |
| `msp:emulation:state` | — | `{ platforms[] }` | Every console in the catalogue with `profile \| null` and `games` count (ROM external entries). |
| `msp:emulation:autodetect` | — | `{ detected, updated[], platforms[] }` | Finds known emulator binaries and saves profiles for matching consoles without overwriting a user-set binary. |
| `msp:emulation:saveProfile` | `platform`, `{ name, executable, argsTemplate, configDir, saveDirs[] }` | `{ platforms[] }` | Upserts the console's `emulator_profiles` row; unknown console throws. |
| `msp:emulation:scan` | `{ roots[] }` | `ScanSummary` | Dry-read scan + idempotent import: `{ total, imported, linked, existing, missing, missingInstalls, roots, perPlatform, warnings[], platforms[] }`. ROM games use source `rom:<console>`; vanished files are flagged `installed = 0`. |
| `msp:emulation:openSaves` | `platform` | `{ opened }` | Opens the first existing save folder of the console profile (falls back to the ROM folder for emulators that save next to the ROM). |
| `msp:library:delete` | `id` | `{ ok }` | Cascades relations; removes the game's artwork folder. |
| `msp:library:lookups` | — | `{ platforms, genres, tags, features, series, companies, completionStatuses, runners, linkKinds }` | Filter dropdowns + form datalists. |
| `msp:library:pickArtwork` | `gameId`, `kind` (`cover`/`background`/`icon`) | `{ kind, file } \| null` | Native file picker → copies image into the artwork cache. `null` when cancelled. |
| `msp:library:artworkFromUrl` | `gameId`, `kind`, `url` | `{ kind, file }` | Main-process fetch (http/https only, 20 s timeout, PNG/JPG/WebP/GIF, ≤ 15 MB) → saved like a picked file. |
| `msp:library:removeArtwork` | `gameId`, `kind` | `{ kind, file: null }` | Deletes the file + media row. |
| `msp:library:storeIconFromUrl` | `url` | `data:image/…;base64,…` | Fetches an image URL (same download path as artwork, 80 MP decode guard). PNG/JPEG come back fitted to 192px (aspect kept, no crop); WebP/GIF are returned as-is for the renderer's `normalizeIconDataUrl` canvas, which letterboxes everything into the 96px square. |
| `msp:artwork:webSearch` | `query`, `kind` (`icon`/`cover`/`background`/`any`) | `{ query, results: [{url, thumb, title, source:"web", w, h}], sources }` | Manual-picker web image search. Runs client-side in a hidden Electron window against DuckDuckGo Images (user's IP), not on the VPS; quotes the title and appends the kind keyword unless already present. No key, no server call. |
| `msp:library:dirSize` | `dir` | `{ path, bytes, files, truncated }` | Recursive folder size for the Edit game → Installation section (symlinks skipped, unreadable entries ignored, stops at 400k entries with `truncated: true`). |
| `msp:library:explorer` | — | `{ total, categories[{ id, prefix, parts[{ icon, text }], count, games[{ id, name, source, cover, background, updatedAt, playtimeSeconds, lastPlayedAt, createdAt, favorite, sizeBytes, installed, developerName, publisherName }] }] }` | Category tree for the Collections hub + Playnite tree. `installed` = install folder set or an external entry marked installed. `developerName`/`publisherName` are flat strings (unlike `getGame`'s `{ id, name }` `developer`/`publisher`); the "Publisher/developer contains" smart rule reads them. |
| `msp:library:smartList` | — | `SmartCollection[]` (`{ id, name, rules[{ t, n?, v?, join?: "and"\|"or" }], match: "all"\|"any", createdAt, updatedAt }`) | Smart collections in display order (user-created only; migration 16 removed the old auto-seeded starter sets). `match` is the fallback connector (`all` AND / `any` OR). Each rule after the first may carry `join` (`and`/`or`); rules are evaluated top to bottom and rules without `join` use `match`. Missing post-first `join` values are materialized from `match` on save, and stored `match` mirrors the joins (`any` only when all are `or`, otherwise `all`). |
| `msp:library:smartSave` | `{ id?, name, rules[], match? }` | `SmartCollection` | Creates (no id) or updates a smart collection. `match` = `"all"` (AND, default for new rows) or `"any"` (OR); omitting it on update keeps the stored mode. Rules may carry `join: "and" | "or"` (connector before that rule, evaluated top to bottom); omitted joins fall back to `match`. Omitted post-first joins are filled from the fallback `match`, and `match` is derived from the resulting joins (all-OR -> `any`, otherwise `all`). The first surviving rule's `join` is ignored/dropped. Fails on empty name, no rules, > 20 rules, an invalid match mode/join, or a rule missing its value (`Rule value is invalid` / `Rule value is required`). |
| `msp:library:smartDelete` | `id` | `{ ok }` | Deletes a smart collection (games are untouched). |
| `msp:library:measureSizes` | `{ force?: boolean }` | `number` (rows updated) | Default fills `install_size_bytes` for games with an install folder but no size yet (one batched `du -sk`, Linux/macOS, 2 min cap). `{ force: true }` (Refresh library) re-measures every install folder so updates change the number and uninstalled folders drop to 0. `msp:library:cancelSizes` cancels the active measurement (kills the running `du` within ~250 ms). |
| `msp:library:steamAssets` | `appid` | `{ cover, coverFallback, backgroundRaw, backgroundGenerated, background, backgroundUltra, icon, lastModified } \| null` | Steam store artwork via keyless `IStoreBrowseService/GetItems/v1` hashed `store_item_assets` URLs (new app ids whose legacy CDN files 404); cached 12 h. `backgroundRaw` is `raw_page_background` (real page art), `backgroundGenerated` is `page_background` (Steam's generated page fill); `background` prefers raw. |
| `msp:library:copyData` | `{ gameId, sourcePath }` (`sourcePath` optional — defaults to the game's `prefixSource` then `prefix`) | updated game | Copies a data home (compatdata root or direct WINEPREFIX) into the game's own prefix (`<dataDir>/prefixes/<gameId>/pfx`): first copy clones the prefix folder, a repeat merges `drive_c/users`, `drive_c/ProgramData`, `user.reg`, `userdef.reg`. The game's launch config becomes `{ prefix: "", prefixSource: source, prefixCopiedAt: now }`. Used by the Edit game "Copy into MySweetLauncher" / "Refresh from …" actions. |
| `msp:library:dataHomes` | `queries[{ name, installDir, appid, links, gameId }]` | `Candidate[][]` (one array per query, same order) | Existing game-data prefixes (Wine/Proton saves, settings, emulator achievement state) left by Ascendara, Lutris, Heroic, Steam compatdata or MySweetLauncher's own prefixes, matched by install folder, Steam app id or exact normalised title. Candidate: `{ id, source, launcher, gameName, installDir, appid, path, winePrefix, match, score, bytes, files, lastModified, hasData, checked }` — `path` is the compatdata/prefix root stored in `launch_configs.prefix`; `checked: false` means the size walk was skipped by the whole-call time budget (2 s, per-prefix 40 ms, 2500 entries). |

Preload: `window.electron.msp.library.{list, get, create, update, remove, lookups, pickArtwork, artworkFromUrl, removeArtwork, dirSize, dataHomes, copyData, explorer, smartList, smartSave, smartDelete, measureSizes, cancelSizes, steamAssets}`, `window.electron.msp.playnite.{pickBackup, scan, importBackup, onProgress}`, `window.electron.msp.launch.{play, stop, state, pickExecutable, pickDirectory, onState}`, `window.electron.msp.importLibraries.{scan, run, scanFolders, cancelScan, onScanProgress, importFolder, cancelFolder, diskFree, suggestRoots}` and `window.electron.msp.emulation.{state, autodetect, saveProfile, scan, openSaves}`.

Errors thrown by `library.js` carry `code = "MSP_VALIDATION"` (bad input) or `MSP_NOT_FOUND`; Electron rethrows them in the renderer as `Error: Error invoking remote method '<channel>': Error: <message>` — the UI strips the prefix via `cleanError()`.

## Launcher overlay (toasts + quick panel)

The overlay is owned by `electron/modules/core/overlay-host.js` and rendered by the bundled
`overlay-page.html` via the narrow `overlay-preload.js` bridge (no generic Node or `ipcRenderer`).
The host has two modes with separate windows:

- **Toast mode** — one short-lived transparent, click-through window sized to the active stack
  (`430px` wide, `100px` cards). It is created when a toast is queued, shown only after the
  renderer acknowledges the card, tears down when the last card expires, and falls back to
  `Notification` if rendering fails. The window is destroyed, never left mapped while empty.
- **Menu mode** — `Ctrl+Alt+O` (Cmd+Option+O on macOS) or the tray's "Launcher overlay" opens a
  centred always-on-top panel showing running sessions (with Stop, disabled when the game
  helper cannot flush playtime) and the six most recent achievements, plus Open launcher.
  Escape or the same chord closes it. The chord also works from the launcher window; editable
  targets (input, textarea, select, contenteditable) and AltGr are ignored.

**The overlay shortcut on Hyprland** (`electron/modules/core/hyprland-hotkey.js`): Electron's
`globalShortcut` on Wayland goes through the XDG GlobalShortcuts portal, and Hyprland's portal
registers a shortcut without ever binding a key chord to it (Hyprland only dispatches chords
from its own config binds; the portal identity also needs an installed `.desktop` file, which a
dev run does not have). `globalShortcut.register()` therefore returns `true` on Hyprland while
the chord does nothing as soon as the launcher window loses focus — a game is focused. So when
`HYPRLAND_INSTANCE_SIGNATURE` is set and `hyprctl` answers, the host binds the chord itself:
`hyprctl eval 'hl.bind("<chord>", hl.dsp.exec_cmd("printf x >> '<userData>/overlay-hotkey.trigger'"), { dont_inhibit = true })'`.
`dont_inhibit` keeps it working while a game inhibits shortcuts; the bind's command appends one
byte to the trigger file, `fs.watchFile` sees the size change and calls the same toggle the
shortcut callback uses (`overlay-hotkey.trigger` is reset on startup, `overlay-hotkey.json`
remembers the chord so a restart still recognises its own stale bind). Hyprland drops runtime
binds on config reload, so a 10 s re-assert timer (`hyprctl -j binds`) reinstalls the bind when it
disappears. A chord Hyprland already owns is refused (`hotkeyState.ok = false`, error
`That shortcut is already used in Hyprland`) and the previous chord is restored; changing the
chord or turning the switch off calls `hl.unbind`. `hotkeyState` gains `backend: "hyprland" |
"global"` (the settings card names it: *Active in Hyprland, works in fullscreen games*).

Channels (all invoke handlers are guarded by `security.js`; the overlay document is trusted only
for this exact bundled file path and channel allowlist, verified with `fs.realpathSync` and root
confinement):

| Channel | Direction | Payload / notes |
|---|---|---|
| `msp:overlay:toggle` | main window -> main | Toggle the menu (also exposed as `window.electron.msp.overlay.toggle()`). |
| `msp:overlay:open` | main window -> main | Open the menu idempotently (`window.electron.msp.overlay.open()`); duplicate OS-shortcut toggles within 400 ms are ignored. |
| `overlay:toast` / `overlay:init` / `overlay:prefs` / `overlay:toast-remove` | main -> overlay | Renderer updates only: add `{ id, name, game, icon, kind, tone, ms }`, set mode/corner/title, remove a card. The menu window uses its own title (`MySweetLauncher Overlay Menu`) so Hyprland can tell it apart from toast surfaces. |
| `overlay:toast-ready` / `overlay:toast-failed` / `overlay:menu-ready` | overlay -> main | Renderer acknowledgements; ack timeout (1.5 s) triggers the desktop fallback. |
| `overlay:menu-action` | overlay -> main | `"close"` or `"open-launcher"`. |
| `overlay:menu-data` | overlay -> main | `{ sessions, current, recent }`: running sessions, the most recent active game's achievement ledger (unlocked-first sort, filtered rows dropped) with `counts` progress, and recent library unlocks for the idle state. |
| `msp:launch:state` | overlay -> main | Same running-session snapshot the launcher uses; the menu polls it to keep paused/pending states and playtime live. |
| `msp:launch:stop` | overlay -> main | Same stop handler as the in-app Stop button. |

`getMainWindow()` / `getDialogOwner()` (`electron/modules/core/window-identity.js`) skip the
`mspOverlay`-marked window so menus, dialogs, protocol focus and updates always target the
launcher, never the toast or quick panel.

## Playtime pause shortcut

`electron/modules/core/playtime-shortcut.js` owns a second user-configurable shortcut (default
`CommandOrControl+Alt+P`, settings keys `mspPlaytimeHotkey` / `mspPlaytimeHotkeyEnabled`). It
freezes/resumes the playtime clock of every game with an open session — the game itself keeps
running. Paused time is excluded from the heartbeat, from the finished `play_sessions` row, and
from the game total; quitting or stopping while paused settles the session with the paused span
subtracted.

- `launch-ipc.js` keeps per-entry `pausedAt` / `pausedMs` plus `manualPaused` / `focusPaused`:
  `togglePlaytimePause()` toggles the manual flag on all open sessions and `syncPauseState()`
  pauses/resumes the clock for `manualPaused || focusPaused`, broadcasting `msp:launch:state`
  with `paused` + active `seconds`; `launch.state()` reports the same. `launch.js`
  `heartbeatSession` / `finishSession` accept `pausedMs`.
- Focus-loss auto-pause (settings key `mspPlaytimePauseUnfocused`, default on): every 2 s while a
  session is open, `pollFocus()` asks the compositor for the active window (`hyprctl -j
  activewindow` via `hyprland-hotkey.runHyprctlAsync`; no answer elsewhere → the clock is left
  alone) and compares its pid with the tracked game: the launcher child pid, any process whose
  `/proc/<pid>/environ` carries `MSP_LAUNCH_TOKEN=<token>`, or a process running from the install
  folder (`launch.pidInFolder`, covers Steam hand off games). Unfocused → `focusPaused = true` and
  the clock freezes; focused again → resumes. Turning the setting off clears `focusPaused` and
  resumes. No toast is shown for auto pause/resume.
- Registration rides `electron/modules/core/shortcut-host.js` (`createShortcutHost`), the shared
  host extracted from the overlay: Electron `globalShortcut` elsewhere, the Hyprland
  `hl.bind` + trigger-file bridge on Hyprland, with its own `playtime-hotkey.trigger` /
  `playtime-hotkey.json` and a 10 s re-assert timer. A taken chord restores the previous one.
- The main window chord handler in `App.jsx` calls the same IPC; `toggle()` ignores a second
  toggle within 300 ms so the renderer chord and the OS shortcut cannot double-fire.
- Feedback: `noticeFor()` builds a `kind: "playtime"` toast (`eyebrow`, `name`, `gameName`,
  `tone: pause | resume | idle`, `sound: false`). Launcher focused → `InAppToasts` via
  `msp:playtime:notice`; otherwise the desktop overlay toast (`overlay.showToast`).
  With no tracked session the toast says "No game running".

| Channel | Direction | Payload / notes |
|---|---|---|
| `msp:playtime:toggle` | main window -> main | Toggle playtime pause (`window.electron.msp.playtime.toggle()`). |
| `msp:playtime:hotkey-state` | main window -> main | `{ accelerator, enabled, ok, error, backend }` for the settings card. |
| `msp:playtime:focus-supported` | main window -> main | `boolean` — whether the active window can be read (Hyprland); the Settings switch is disabled with a note otherwise. |
| `msp:playtime:notice` | main -> windows | In-launcher toast payload (`inApp: true` only for the focused launcher). |

Settings → General → Playtime (`ShortcutCard.jsx`, shared with Overlay) offers the enable switch,
the key recorder, Reset, and the armed status ("Shortcut active" / "Active in Hyprland, works in
fullscreen games" / "Shortcut is off"). It also carries the "Pause playtime when the game loses
focus" switch (`set-pause-unfocused`).

## Settings persistence

Settings live in the existing main-process settings store (`electron/modules/core/settings.js`), file:
`app.getPath("userData")/ascendarasettings.json` → with the new app name that is
`$XDG_CONFIG_HOME/MySweetLauncher/ascendarasettings.json`.

**Rule:** every key the shell persists MUST be declared in `defaultSettings` in `settings.js`. `loadSettings()` copies only keys that exist in `defaultSettings`; anything else written to the file is silently dropped on next start (learned in Phase 1 with `mspSidebarCollapsed`).

Preload wrappers used by the shell (`window.electron`):
- `getSettings()` → full settings object (`get-settings`).
- `updateSetting(key, value)` → `boolean` (`update-setting`); writes the file, updates in-memory settings and broadcasts `settings-updated`.
- `updateNestedSetting(key, field, value)` → `boolean` (`update-nested-setting`).
- `onSettingsChanged(callback)` → unsubscribe fn; callback receives `(null, settings)`.

Shell keys so far: `mspSidebarCollapsed` (boolean, default `false`), `mspLibraryView` (`"grid"` | `"list"`, default `"grid"`), `mspPlayniteBackupPath` (string, default `""`).

## Local database

`electron/modules/core/msp-db.js` (pure Node, unit-testable) owns schema + open; `electron/modules/core/msp.js` is the Electron glue (paths, `msp:info`, `getDb()`):
- `node:sqlite` (`DatabaseSync`) — built into Electron 40's Node 24; **no native module**.
- Path: `$XDG_DATA_HOME/MySweetLauncher/mysweetlauncher.db` (default `~/.local/share/MySweetLauncher/mysweetlauncher.db`); dirs created on first run; `journal_mode = WAL`, `foreign_keys = ON`.
- Migrations: ordered array `MIGRATIONS` in `msp-db.js`; version tracked with `PRAGMA user_version`; each migration runs in a transaction. **Append only** — never edit a shipped migration.
  - v1 `baseline-kv`: `kv (key, value)`.
  - v2 `library-core`: `platforms`, `genres`, `tags`, `features`, `series`, `companies`, `completion_statuses` (7 seeded), `games`, `game_genres`, `game_tags`, `game_features`, `game_links`, `media`, `launch_configs`, `play_sessions` + indexes.
- `init()` is called once in `electron/app.js` before IPC handlers / window creation.

## Library domain (Phase 2)

- `electron/modules/core/library.js` — pure repo (takes `DatabaseSync`, no Electron): `listGames`, `getGame`, `createGame`, `updateGame`, `deleteGame`, `setMedia`, `clearMedia`, `getMedia`, `lookups`. Validate at the boundary: name ≤ 200, rating 0–5, release date `YYYY-MM-DD` (real date), links http(s) ≤ 2000, ≤ 40 genres/tags/features per game, ≤ 30 links, ≤ 5000 notes.
- `electron/modules/core/library-ipc.js` — Electron glue: registers `msp:library:*` handlers and the artwork protocol.
- **Artwork cache:** `$XDG_DATA_HOME/MySweetLauncher/artwork/<gameId>/<kind>.<ext>` (one file per kind; replaced on upload; folder removed with the game). `gameId` must match `[A-Za-z0-9-]{8,64}`.
- **`msp-artwork://` protocol** (registered privileged in `electron/app.js` before ready, served in `library-ipc.js`): `msp-artwork://art/<gameId>/<kind>` reads the media row and returns the file; URLs with `?v=<updatedAt>` are served `cache-control: private, max-age=31536000, immutable` (so windowed tile remounts, collection entry/exit and inline tray toggles reuse Chromium's image cache instead of re-fetching bytes over IPC) and unversioned URLs `max-age=60`. Optional `?w=<64..3840>` serves a Lanczos-pre-filtered downscaled variant (never upscaled; cached in `artwork/<id>/.variants/`, max 4 files per game, fallback to master on decode failure) used by hub tiles (`coverVariantWidth`) and cover fans. Renderer `<img>` uses `msp-artwork://art/<id>/cover?v=<updatedAt>` (`&w=<px>` when a variant width applies).
- **Renderer:** `src/shell/library.jsx` (LibraryPage grid/list + filters/sort/search, LibraryDetailPage rendering every field incl. honest "No cover"/"No background"/empty states), `src/shell/GameForm.jsx` (add/edit modal + artwork pick/URL/remove when editing) and `src/shell/PlayniteImport.jsx` (import dialog).
- **Downloads (Phase 8):** `msp:downloads:*` — `state` `{engine:{available,external,running,version,binaryPath,error,hints[]}, tasks:[summary], extension:{identity,title,version,patterns[]}|null, paths:{downloads,engine}}`; `engine` `{action: "start"|"stop"|"restart"|"install-engine"|"pick-binary"|"clear-binary"|"reinstall-extension"}` (install-engine downloads the pinned gopeed-web v2.0.0 zip, sha256-checked; pick-binary = native dialog → settings `mspGopeedBinary`); `resolve` `{url, proxyUrl}` → `{rid, name, size, files[]}`; `create` `{url, rid?, name?, proxyUrl?, autoExtract?}` → `{id, dir}`; `pause`/`resume` `(id)`; `remove` `{id, deleteFiles}` (force=true removes partial files); `testProxy` `{url}` → `{ok, ip, ms}` | `{ok:false, error}` (real engine probe of api.ipify.org through the proxy); `detect` `{id}` → `{task, proposal:{name, installDir, executable, runner, installer, candidates[]}}`; `finish` `{id, name, executable, installDir, runner}` → `{gameId, game}` (creates the library game with `source:"download"`, `launchConfig {runner, executable, workingDir}`). Settings: `mspGopeedBinary`, `mspProxyProfiles` (array of `{id,name,url}`). Env override for tests: `MSP_GOPEED_URL` + `MSP_GOPEED_TOKEN` (external engine, no spawn). Details: `docs/downloads.md`.
- **Discover (Phase 7):** no new IPC. The renderer calls the public discovery service (`MySweetLauncher-services`, https://launcher.mysweetpea.cc) from `src/shell/discoverApi.mjs`; base URL overridable via `localStorage["msp:servicesUrl"]` (dev/tests). Details/guides are cached in `localStorage` under `msp:meta:v1:*`; the wishlist is the settings key `mspWishlist` (array of `{appid, name, image, price, addedAt}`) via the existing `useSetting` settings IPC. Details: `docs/discover-services.md`.
- **Emulation shelf (Phase 6):** schema v4 `emulator_profiles`; `emulation.js` (console catalogue, emulator detection, read-only ROM scanning via the fork's retro scanner + Xenia content scan, profile CRUD, launch context), `emulation-ipc.js` (`msp:emulation:*`), `src/shell/Emulation.jsx`. Launch runner `emulator`: resolves binary + args template from the console profile at Play time using the game's `rom:*` external entry (per-game override via the game's Launch options). Details: `docs/emulation.md`; RecompLauncher probe: `docs/recomp-launcher-probe.md`.
- **Library importers (Phase 5):** schema v3 `external_entries`; `library-import.js` (steam / heroic epic+gog / folder scanners, dedupe+merge rules, rescan/missing flags), `import-ipc.js` (`msp:import:*`), `src/shell/LibraryImport.jsx`. `library.listGames` rows carry `missing` (any linked entry `installed = 0`), `library.getGame` carries `imported: {source, externalId, installPath, installed, sizeBytes, lastPlayed, lastSeenAt} | null`. Details: `docs/library-import.md`. Runner `steam` (launch core) opens `steam://rungameid/<appid>` via `steam` or `xdg-open`.
- **Launch core (Phase 4):** `electron/modules/core/launch.js` (pure runners/sessions/`/proc` helpers) + `launch-ipc.js` (`msp:launch:*`, spawn/stop/heartbeat, startup session recovery). Runner rules, Proton resolution, stop semantics and evidence: `docs/launch-runners.md`. UI: detail Play/Stop + `Running · 0:12` pill, library `● Running` badges (`src/shell/useLaunchState.js`), `src/shell/LaunchOptions.jsx`.
- **Playnite import (Phase 3):** `electron/modules/core/playnite-backup.js` — pure mapping/scan/import on top of the fork's LiteDB v4 reader (`electron/modules/library/litedb-reader.js`); `playnite-ipc.js` registers the `msp:playnite:*` channels (artwork copied into the same `artwork/<gameId>/` cache with sniffed extensions); field mapping + real-backup numbers in `docs/playnite-import-mapping.md`.

- **Achievements (Phase 9):** `msp:achievements:*` — `state` `{games:[{gameId,name,appid,emulator,watched,total,unlocked,lastUnlockedAt,playtimeSeconds}], summary:{games,total,unlocked}, watcher:{running,intervalMs,lastPlanAt}}`; `game(gameId)` → `{gameId,name,appid,emulator,watched,metaAt,counts:{total,unlocked},items:[{apiName,name,description,hidden,iconLocked,iconUnlocked,rarity,points,unlockedAt,unlockSource}]}`; `refresh({gameId, appid?})` → fetches the keyless Steam schema page for the appid (storing a manual override in `kv` `achievement_appid:<gameId>` when `appid` is passed) and returns the detail; `linkAppid({gameId, appid})` alias; `rescan()` → `{scanned, unlocked, at}`. Event pushed to the window: `msp:achievements:unlocked` `{gameId, gameName, apiName, name, description, icon, unlockedAt, unlockTime}`. Details: `docs/achievements.md`.


## Playnite plugin integrations (post-Phase 9)

- **Library additions:** `msp:library:related(id)` → `[{id,name,seriesName,hasCover,reason:"series"|"developer"|"publisher"|"genre"}]`; `msp:library:verifyInstall()` → `{checked, missing:[{id,name,executable,runner}], entriesChecked, entriesFlagged, at}` (re-checks launch executables + `external_entries.install_path`, updates `installed`); `msp:library:installTarget(gameId, open?, store?)` → `[{store, url, fallbackUrl?, label}]` — every store that owns an owned-but-not-installed game (Steam `steam://install/<appid>`, Epic launcher URI + store search fallback, GOG game page); with `open=true` main opens the chosen `store` target (or the first) itself (`msp:app:openExternal` stays http(s)-only); `msp:storeAccounts:import(store|"")` → `{imported, linked, existing, importedIds, playtimeChanged, wishlistAdded, errors, stores}` — folds the store-accounts vault's owned library into the SQLite library (Store: categories, installed flags, Steam playtime, Steam wishlist); `msp:library:yearReview(year)` → `{year, sessions, totalSeconds, gamesPlayed, daysPlayed, monthly[12], top[5], achievementsUnlocked, gamesAdded, hasData}`; `msp:app:openExternal(url)` (https only); `msp:library:timeline()` → `{ events[{ type: "session"|"achievement"|"game_added"|"first_played", ts, game{ id, name, updatedAt, hasIcon, hasCover }, stores[], seconds?|name?/apiName?/icon? }] }` — the whole Timeline feed newest first (every recorded session, unlocked achievement, added game and each game's first recorded session); Playtime's Timeline tab (`/playtime?tab=timeline`, the old `/timeline` route redirects there) filters, groups and paginates it; `msp:library:gameActivity(id)` → `{ game{id,name,playtimeSeconds,playCount,lastPlayedAt,updatedAt,hasIcon}, activity[{date,seconds,sessions}], sessions[{id,startedAt,endedAt,seconds}] }` — one game's recorded play for the Playtime game drill-in (`/playtime?game=<id>`): local-day buckets (all) and its sessions (newest 500). Preload: `msp.library.related/verifyInstall/installTarget/yearReview/timeline/gameActivity`, `msp.storeAccountsImport.run`, `msp.openExternal`.
- **Playnite extensions data:** `msp:playnite:scanExtensions(backupPath)` → `{achievements:{games,matchedGames,definitions,unlocked,unlockedGames,providers}, hltb:{titles}, systemChecker:{machine,cpus,gpus,requirementFiles,requirementsNonEmpty,matchedLibraryGames}, goldberg:{files,bytes}, notes[]}`; `msp:playnite:importExtensions(backupPath)` → `{achievements:{games,definitions,unlocks,iconsCopied}, hltb:{titles}, systemChecker:{machine,requirements,benchMatched}, goldberg:{dir,files,bytes}}`; `msp:playnite:hltbUserStats()` / `systemProfile()` / `gameRequirements(gameId)` read the imported kv rows. Unlocked achievement icons are served by the artwork protocol at `msp-artwork://ach/<gameId>/<file>`. Details: `docs/playnite-plugin-integrations.md`.


## Phase 10 — Home, themes & customization

- `msp:library:home()` → `{hero[], continuePlaying[], recent[], favourites[], collections[{id,name,count,games[]}], counts{games,favourites}}` (preload `msp.library.home`).
- `msp:theme:exportSettings({path?})` → `{path, data:{app,kind:"theme-export",version,exportedAt,appearance:{theme,accent,density,homeRows,sidebarCollapsed}}}`; `msp:theme:importSettings({path?})` → `{path, applied}` (validated + whitelisted, broadcasts `settings-updated`). Preload: `msp.theme.exportSettings/importSettings`.
- Settings keys: `mspTheme` (obsidian|mythic|aniki), `mspAccent` ("" | #rrggbb), `mspDensity` (comfortable|compact), `mspHomeRows` (`[{id,enabled}]`), `mspWishlist`.
- Services: `GET /api/home/featured` (Steam specials/topSellers/newReleases, 1800 s cache) → `src/shell/discoverApi.mjs` `getFeatured()`.


## Phase 11 — plugins

- `msp:plugins:setSetting(id, key, value)` → merged settings values object (validated against the manifest schema; stored in `<userData>/plugins/plugins.json` → `settings.<id>`). Preload: `electron.plugins.setSetting(id, key, value)`.
- `plugins-list` now returns `settingsValues` per plugin; `plugins-sources` now includes `values` (schema defaults + saved) for each enabled plugin.
- Registry default: `https://raw.githubusercontent.com/mysweetpea/MySweetLauncher/main/plugins` (env `MSP_PLUGIN_REGISTRY` overrides; local checkout `plugins/` in dev).
- Renderer host: `src/shell/pluginHost.mjs` (`evaluatePluginModule`, `normalizeGame`, `createPluginHost`, `browserPluginBridge`, `getPluginHost`); UI `src/shell/Plugins.jsx` (`PluginsPage`, `PluginRuntime`, `usePluginActions`); nav links carry `data-nav-path`. Docs: `docs/plugins.md`.


## Phase 13 — app updates

- `msp:updater:status()` → `{state, currentVersion, canSelfUpdate, availableVersion, releaseNotes, progress, error, checkedAt}`; `state` = idle|disabled|manual|checking|available|not-available|downloading|downloaded|error (`disabled` in dev / `MSP_DISABLE_UPDATER=1`; `manual` for .deb — reinstall to update).
- `msp:updater:check()` / `msp:updater:download()` / `msp:updater:install()`; event `msp:updater:event` `{type, status}`. Preload `msp.updater.{status,check,download,install,onEvent}`.
- electron-updater wired to `build.publish` (github mysweetpea/MySweetLauncher, private: true while the repo is private — app needs GH_TOKEN). Release workflow: `.github/workflows/msp-release.yml` (tag vX.Y.Z → unit tests → electron-builder AppImage+deb → gh release create with generated notes + latest-linux.yml). Docs: `docs/release-checklist.md`.

## Phase 18 pass 2 — vision completion (schema v6)

- Schema v6 (`categories`, `game_categories`, `filter_presets`; `media.kind` adds `logo`; `achievements` adds `category`, `category_type`, `trophy_type`, `is_capstone`, `rarity_label`).
- Library: `msp:library:list` accepts `categoryId` + `presetId` (preset applies its Playnite filter: Favorite/IsInstalled/IsUnInstalled/Category GUIDs + default sort); `msp:library:presets` → `[{id,name,settings,sort,dir,grouping,position}]`; `msp:library:bulkUpdate(ids, patch)` → `{updated,addedTags,removedTags}` (status/favorite/hidden/notes/rating/releaseDate/sortName/platform + `tags`/`removeTags`/`category` + `store` = a `Store: …` category string replacing all Store categories, `""` clears store); `msp:library:bulkDelete(ids)` → `{removed}`; `msp:library:duplicates` → groups of `{id,name,platform,cover}`. Lookups gain `categories: [{id,name,guid}]`; game detail gains `categories[]`, `media.logo`; list rows gain `logo`. Preload: `msp.library.{presets,bulkUpdate,bulkDelete,duplicates}`.
- Game updates (VG-02): `msp:updates:status(gameId)` → `{gameDir, managed, installed, state:{version,size,fileCount,metadataPath,…}, history}`; `msp:updates:pickPack(gameId)` → `{packDir,files,deleted,bytes,sample}`; `msp:updates:plan({gameId,packDir,targetVersion})`; `msp:updates:apply({gameId,packDir,targetVersion})` → `{ok,id,from,to,changed[],added[],deleted[],state,history}`; `msp:updates:rollback({gameId,id?})`. Preload `msp.updates.*`; UI `src/shell/GameUpdates.jsx` (detail card).
- RecompLauncher (VG-01): `msp:recomp:catalog(force?)` → `{fetchedAt,count,apps:[{id,name,game,repo,blurb,version,tag,size,needs,license,stars,cover,icon,linuxAsset,linuxSha256}]}` (cached 24h in `<data>/recomp-catalog.json`, fetched from recomplauncher.com/pc-catalog.json); `msp:recomp:inspect(folder)`; `msp:recomp:pickFolder(title?)`; `msp:recomp:releases(repo)` → Linux `.zip` assets with sha256 digests; `msp:recomp:install({repo,tag?})` → pick destination → Gopeed download (fallback HTTPS) → digest verify → safe unzip → `{dest,tag,asset,sha256,manifestFolder}`; `msp:recomp:import({folder,inputs,program?,name?})` → `{gameId,name,executable,inputs}` (inputs validated against `check.file` / `check.ids`). Preload `msp.recomp.*`; UI `src/shell/RecompImport.jsx` (Library → Recomps).
- Goldberg loader (VG-14): `msp:goldberg:status(gameId)` → `{ready,payload,installed,usingLoader,exeName,exeDir}`; `msp:goldberg:prepare(gameId)` copies the ColdClientLoader payload next to the game exe, writes ColdClientLoader.ini (Exe/AppId/args) and points the launch config at `steamclient_loader_x64.exe` (or `steamclient_loader_x86.exe` for PE32 target exes). Preload `msp.goldberg.*`; UI `src/shell/Goldberg.jsx`.
- Achievements (VG-04/VG-13): watcher `tick()` also merges Heroic's GOG cache (`~/.config/heroic/store_cache/gog_achievements.json`) for games linked to `gog` entries (`ach.mergeHeroicGog`); achievement items gain `category`, `categoryType`, `trophyType`, `isCapstone`, `rarityLabel`.
- Lutris importer (VG-03): `msp:import:scan|run` accept `source: "lutris"` (`scanLutris`: pga.db `installed = 1`, executable from `~/.config/lutris/games/<slug>.yml`).
- Launch behaviour (VG-15): settings `mspAfterLaunch` (`none|minimize|hide`), `mspAfterClose` (`restore|none`), plus existing `openOnStartup` / `startMinimized` toggles (Settings → Launch behaviour).
- Themes (VG-11): 6 built-in themes (obsidian, mythic, aniki, ps4like, ps5ish, reps5); `mspThemeTokens` custom colour overrides (Theme page + exported/imported in theme files); `applyAppearance(doc, {theme, accent, density, tokens})`.
- Onboarding/a11y (VG-10): `msp:info` returns `showOnboarding` (true when `!settings.mspOnboardingDone` and `MSP_DISABLE_ONBOARDING !== "1"`); wizard `src/shell/Onboarding.jsx`; skip-link + `:focus-visible` + reduced-motion CSS.
- Console mode (VG-09): route `/fullscreen` (`src/shell/Fullscreen.jsx`) — keyboard + gamepad navigation, Enter/A play, Esc/B exit; sidebar button `[data-testid="open-fullscreen"]`.
- Distro test harness: `scripts/test-vm/test-vm.sh <distro>` (see `scripts/test-vm/README.md`).

## Paths summary

| What | Path |
|---|---|
| App identity | `app.setName("MySweetLauncher")` in `electron/app.js` (before any `app.getPath`) |
| Config / userData | `$XDG_CONFIG_HOME/MySweetLauncher/` (settings, Chromium data) |
| Local DB / data | `$XDG_DATA_HOME/MySweetLauncher/` |
| Tests | set `XDG_CONFIG_HOME` + `XDG_DATA_HOME` to temp dirs to isolate a run (the shell smoke does this) |

## Testing

- `yarn test` — existing unit tests (`node --test tests/*.test.cjs`).
- `yarn test:e2e` — Playwright `_electron.launch()` shell smoke (`tests/e2e/shell-smoke.mjs`): 10 routes, IPC info, SQLite v1, persisted setting across restart, zero console/page errors.

## Game run settings (schema v9)

| Field | Meaning |
|---|---|
| `installDir`, `installSizeBytes` | Installation folder path + cached size from `msp:library:dirSize` (also the default working directory when a launch config has no `workingDir`). |
| `trackingMode` | `folder` (default: session stays open while a process runs from the install folder — Wine/Proton `Z:\\...` argv matched, 2 min start-up window for steam/xdg-open handoffs), `process`, or `none`. |
| `scripts` | `{ preLaunch, postLaunch, postExit }` — `/bin/sh -c` with `MSP_GAME_ID`, `MSP_GAME_NAME`, `MSP_INSTALL_DIR`, `MSP_RUNNER`; pre-launch blocks the launch (120 s cap). |
| `launchConfig` | Runner `native \| proton \| wine \| command \| steam \| emulator`, executable, args, workingDir, env, prefix. `msp:launch:play` reserves the running slot before the pre-launch script so a double start or `stop()` during it is handled. |

| `msp:soundtrack:steam` | `name` | Steam soundtrack tracklist (`discs`) |
