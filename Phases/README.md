# MySweetLauncher — Execution Plan (Phases)

**Plan version:** v1.1 — owner re-order 2026-12-19 · **Created:** 2026-12-19 · **Owner:** mysweetpea
**Current phase:** Phase 18 pass 2 — Vision completion DONE (2026-12-20); owner focus = make the local launcher match the vision first, then **Phase 12 → 17** (13 → 15 → 16 → 18 ✓ → ~~14~~ delayed → vision completion ✓ → 12 → 17)
**Execution order (owner, 2026-12-19):** `13 → 15 → 16 → 18 → 14 → 12 → 17` (Phase 18 = one feature-exploration pass in that slot; it stays ONGOING/parallel throughout). Phases 0–11 are DONE. ⚠ 14 (Social) is listed before 12 (Accounts) even though 14's block depends on 12's accounts — either 14 pulls the account slice it needs forward or 12 goes first; confirm at 14's start.

Canonical roadmap for every session / agent working on MySweetLauncher.
Read order: [`../ARCHITECTURE.md`](../ARCHITECTURE.md) → this file → the phase's referenced docs.

---

## How to use this file

1. Read `ARCHITECTURE.md`, then this file.
2. Pick the first phase whose status is `TODO` and whose dependencies are `DONE` (or `NEXT` if marked).
3. Before starting: set its status to `IN PROGRESS`, add date + who (session/agent) in the phase block.
4. Work in small verified slices — one feature at a time, each non-trivial piece leaves one runnable check (unit test or `assert` / self-check). No big-bang.
5. When done: tick every exit criterion with real evidence (command output, log, screenshot, commit), set status `DONE (date)`, update the status board and the change log.
6. Design changes go into `ARCHITECTURE.md` (Decisions D-xx / Open questions) first. Never silently change scope here.

**Status values:** `TODO` · `NEXT` · `IN PROGRESS` · `BLOCKED (reason)` · `DONE (date)` · `ONGOING` (parallel, continuous)

**Owner's machine rule (Linux learning mode):** agents do read-only recon and write files/scripts/artifacts into the project folder; state-changing commands on the owner's PC (installs, package changes, system or network config) are delivered to the owner as exact single-line commands with a one-line why. Never run them directly unless the owner explicitly hands the terminal over for that session.

**Copy/licence rules:** never copy code from Hydra (Commons Clause). Keep MIT notices (Ascendara, Playnite, PlayniteAchievements). Gopeed / RecompLauncher / Fluxer stay separate processes/services in the open layer; publish any modifications to them. No bundled pirated index or download catalogue anywhere: Discover = metadata + prices only; DRM-free installs only from links the user supplies.

**Spend rule:** no paid sign-up (domain, Stripe/Paddle fees, VPS change, API key tier) without owner approval.

**Definition of done for a phase:** exit criteria checked with real evidence; no regressions in existing tests/lint; decisions + docs updated; changes committed and pushed.

**Sizes:** S / M / L = relative effort only (no calendar promise). Order is binding unless the owner re-orders.

---

## Status board

| # | Phase | Outcome (one line) | Size | Depends on | Status |
|---|---|---|---|---|---|
| 0 | Blueprint & repo bootstrap | Architecture + decisions locked; repo working; backup audit done | S | — | DONE (2026-12-19) |
| 1 | App shell & foundation | Our app runs on CachyOS: routes, DB, tests, CI, packaged smoke build | M | 0 | DONE (2026-12-19) |
| 2 | Library core | Playnite-class library schema, CRUD, views, filters | L | 1 | DONE (2026-12-19) |
| 3 | Playnite backup import | Owner's backup imported read-only with field mapping report | M | 2 | DONE (2026-12-19) |
| 4 | Launch core | Native / Proton / Wine games launch with playtime tracking | L | 2 | DONE (2026-12-19) |
| 5 | Unified library importers | Steam, Heroic/Epic/GOG, folder scans — one library | M | 4 | DONE (2026-12-19) |
| 6 | Emulation shelf | Emulator profiles, ROM scan, launch, saves awareness, Recomp probe | M | 4 | DONE (2026-12-19) |
| 7 | Discover, metadata & detail | Search + rich game pages via discovery service (metadata, prices, ProtonDB, HLTB, crack status, guides) | L | 2 | DONE (2026-12-19) |
| 8 | Downloads & DRM-free install | User link/magnet → Gopeed → extract → library → launch; Tor/VPN proxy | L | 4 | DONE (2026-12-19) |
| 9 | Achievements | Local watcher (Goldberg, onlinefix, GOG, Ubisoft…) + PlayniteAchievements port | L | 4 | DONE (2026-12-19) |
| 10 | Home, themes & customization | Anker-style home, row config, theme system, Playnite-class customization | M | 2, 7 | DONE (2026-12-19) |
| 11 | Plugins & Playnite bridge | Launcher plugin API + plugin browser; Playnite plugin port shortlist + bridge memo | M | 4 | DONE (2026-12-19) |
| 12 | Cloud accounts & monetization | Accounts, billing, entitlements, Pro gates, cloud sync | L | 7 | TODO |
| 13 | Release pipeline & auto-update | CI releases, AppImage/deb, electron-updater | M | 1 | DONE (2026-12-20) |
| 14 | Social (Fluxer) | Self-hosted Fluxer + friends/presence/wishlist integration | M | 12 | DEFERRED (owner, 2026-12-20) |
| 15 | Game updates R&D | Incremental DRM-free game updates prototype + memo (can run in parallel after 8) | M | 8 | DONE (2026-12-20) |
| 16 | Upstream sync & hardening | Ascendara merge runbook + dry run; security/perf/licence audit | M | several | DONE (2026-12-20) |
| 17 | Beta & public launch | Onboarding, legal, site/pricing, beta, v1.0 + Pro launch | M | all | TODO |
| 18 | Feature exploration (ongoing) | Living idea backlog in `docs/feature-ideas.md`; triaged at phase boundaries | S | — | ONGOING |

Sizes are effort classes, not deadlines. Phases 0–4 are the walking skeleton (library → launch); 5–9 add breadth; 10–11 experience; 12–14 platform; 15–17 launch.

**Owner re-order (2026-12-19):** remaining phases run **13 → 15 → 16 → 18 (one exploration pass) → 14 → 12 → 17**. 15 may still overlap 13 if useful (its block allows parallel after 8). Phase numbers are stable identifiers — they keep their original numbers, only the execution order changed.

---

## Phase 0 — Blueprint & repo bootstrap

**Status:** DONE (2026-12-19) · **Size:** S · **Depends on:** —
**Goal:** lock the architecture and decisions, audit the design source, get the repository ready.

**Scope**
- Write `ARCHITECTURE.md` + this plan (v0.1 done 2026-12-19).
- Audit the Playnite backup (`/mnt/software/misc/playnite-backup-20261022/`) → `docs/playnite-backup-audit.md` — done 2026-12-19 (≈1,800 games, 45 extensions mapped, themes, settings, ExtensionsData fixtures).
- Licence check noted (Ascendara MIT in LICENSE; stale CC-BY-NC in package.json).
- Owner sign-off on ARCHITECTURE decisions D-01…D-13 and open questions; adjust plan.
- Repo bootstrap: git init in `/mnt/software/projects/MySweetLauncher`, pull existing remote README, bring in Ascendara history as the base, set remotes (`origin` = mysweetpea/MySweetLauncher, `ascendara` = Ascendara/ascendara), keep MIT LICENSE + notices. Commands in `docs/dev-setup.md` (node, yarn, rust, electron deps).
- First-run proof: install deps and open the dev app (commands handed to owner); record result.
- Seed `docs/upstream-sync.md` runbook stub — done 2026-12-19 (base SHA recorded).
- Seed `docs/feature-ideas.md` (living idea backlog, Phase 18) and `docs/download-engine-comparison.md` (D-04 input) — done 2026-12-19.

**Exit criteria**
- [x] Owner approved architecture + phase order (this file marked v1.0; D-02/D-04/D-11 locked 2026-12-19).
- [x] `docs/playnite-backup-audit.md` written (inventory + phase mapping) — 2026-12-19.
- [x] Repo initialised from Ascendara history; `origin` + `ascendara` remotes set; LICENSE/NOTICE intact — commit `090ec868` on Ascendara `857a7f83`; `origin/main` pushed 2026-12-19; remotes `origin` + `ascendara`.
- [x] Dev environment works on CachyOS and the app window opens — `HUSKY=0 yarn install --frozen-lockfile` ✓; `yarn test` 470 pass / 1 skipped ✓; `yarn build` ✓; `yarn start` opened the window (evidence: `docs/evidence/phase-0-first-run.png` + `.log`, isolated `HOME` so the live `~/.ascendara` was untouched).
- [x] Every open question in ARCHITECTURE resolved or explicitly deferred (2026-12-19).

## Phase 1 — App shell & foundation

**Status:** DONE (2026-12-19) · **Size:** M · **Depends on:** 0
**Goal:** the forked base becomes MySweetLauncher: identity, skeleton navigation, policy-clean sources, data layer, test harness, CI.

**Scope**
- Rebrand: product name, app id, protocol, icons, about/window titles; remove Ascendara-branded store/promo surfaces.
- Remove or hard-gate Ascendara's bundled download index/private sources (community-index, index-relay, torznab, privateSources, qbittorrent/usenet) per D-05; keep the download utilities we will reuse later.
- Renderer skeleton: nav + routes — Home, Library, Discover, Downloads, Emulation, Achievements, Wishlist, Plugins, Social, Settings; placeholder pages; dark theme tokens first.
- Data layer: SQLite bootstrap + migration runner; settings persistence (reuse `core/settings`); XDG paths.
- IPC contract module + preload conventions (`docs/ipc.md`).
- Test harness: Playwright `_electron.launch()` boot smoke (routes reachable, zero console errors); unit test runner; GitHub Actions lint+test workflow.
- Packaging smoke: build + AppImage dev build opens on CachyOS.

**Delivered (notes)**
- Identity: package `mysweetlauncher` v0.1.0, `app.setName("MySweetLauncher")`, appId `com.mysweetpea.mysweetlauncher`, protocol `mysweetlauncher://`, window title, placeholder icon (`readme/logo/mysweetlauncher-icon.svg` → png + `src/public/icon.png`), AGPL-3.0 root `LICENSE` with Ascendara MIT text kept in `licenses/Ascendara-MIT.txt` + THIRD_PARTY_NOTICES.
- Renderer shell replaced with our own minimal React app in `src/shell/` (HashRouter, 10 routes, dark tokens). Old Ascendara renderer files stay in the repo unused and get pruned as phases replace them.
- Fixed local-server port changed `46859 → 46870` so MySweetLauncher can run next to an installed Ascendara.
- Ascendara network/promo startup calls disabled (broken-version check, time sync, live ping); upstream Ascendara workflows removed, replaced by `.github/workflows/msp-ci.yml`.
- Gated per D-04/D-05: privateSources, torznab, usenet, qBittorrent and localRefresh IPC handlers are no longer registered; old UI no longer bundled.
- Data: `electron/modules/core/msp.js` — `node:sqlite` (Electron 40 / Node 24, no native module) at `$XDG_DATA_HOME/MySweetLauncher/mysweetlauncher.db`, migration runner via `PRAGMA user_version` (v1 = `kv`), `msp:info` IPC, `mspSidebarCollapsed` setting in `core/settings` defaults, `docs/ipc.md`.
- Tests: `yarn test` (470 pass / 1 skipped), `yarn test:e2e` shell smoke (10 routes, IPC info, SQLite v1, setting survives restart, zero console errors), CI workflow run on push, AppImage `dist/MySweetLauncher-0.1.0.AppImage` built and launched (evidence `docs/evidence/phase-1-*`).

**Exit criteria**
- [x] Fresh clone → documented steps → app opens on CachyOS — dev run + `dist/MySweetLauncher-0.1.0.AppImage` both verified 2026-12-19 (`docs/evidence/phase-1-packaged.png`, `phase-1-shell-dev.png`).
- [x] Every placeholder route reachable; smoke test zero console errors — `yarn test:e2e` PASS.
- [x] SQLite file created; migration recorded; a setting survives restart — `user_version = 1` + `mspSidebarCollapsed` verified across relaunch in the smoke.
- [x] Ascendara indexed sources gone/gated; nothing in UI references them — handlers unregistered in `electron/app.js`; new shell has no index UI.
- [x] Playwright smoke + unit tests green locally and in CI — local PASS; CI run green on push (`.github/workflows/msp-ci.yml`).
- [x] `docs/dev-setup.md` and `docs/ipc.md` written.

## Phase 2 — Library core

**Status:** DONE (2026-12-19) · **Size:** L · **Depends on:** 1
**Goal:** Playnite-class library data model with CRUD and views (fixture data; no importers yet).

**Delivered (notes)**
- Schema **v2** (`msp-db.js`, pure Node): `platforms`, `genres`, `tags`, `features`, `series`, `companies`, `completion_statuses` (7 seeded), `games`, `game_genres`, `game_tags`, `game_features`, `game_links`, `media`, `launch_configs`, `play_sessions` + indexes. `msp.js` is now thin glue over `msp-db.js` (`getDb()` added).
- Repo `electron/modules/core/library.js` (pure, unit-testable): list/get/create/update/delete, lookups, media upsert/clear; boundary validation; case-insensitive lookup find-or-create; LIKE escaping; sort whitelist with nulls-last; transactions; cascade deletes.
- IPC `electron/modules/core/library-ipc.js`: `msp:library:*` channels + `msp-artwork://art/<gameId>/<kind>` protocol (privileged scheme in `app.js`), artwork cache at `$XDG_DATA_HOME/MySweetLauncher/artwork/<gameId>/<kind>.<ext>`; pick-file dialog; manual URL fetch (http/https, 20 s, PNG/JPG/WebP/GIF ≤ 15 MB). Documented in `docs/ipc.md`.
- Renderer: `src/shell/library.jsx` (grid/list toggle persisted as `mspLibraryView`; search debounce; filters status/platform/genre/tag + show-hidden; sort + direction; honest empty/placeholder states; detail page renders every field incl. launch config + sessions) and `src/shell/GameForm.jsx` (add/edit modal, artwork pick/URL/remove when editing; unsaved edits survive artwork reloads).
- Tests: `tests/libraryRepo.test.cjs` (8 tests: fresh + v1→v2 upgrade, validation, CRUD, cascade, lookups, fixture filter/sort) against `tests/fixtures/library-fixture.json`; `tests/e2e/library-smoke.mjs` (add 2 games → filter → search → sort → list view → detail → edit rating/tags + cover via local HTTP image → restart → delete → restart). `yarn test:e2e` now runs shell-smoke then library-smoke.
- No hard-coded user paths: DB/artwork derive from `XDG_DATA_HOME`; e2e overrides `XDG_CONFIG_HOME` + `XDG_DATA_HOME`.

**Scope**
- Schema v1 + migrations for the library entities in ARCHITECTURE §5.2 (games, platforms, genres, tags, features, series, companies, completion status, ratings, links, media, launch_config, play_sessions).
- Domain/repository API in main process + typed IPC; input validation.
- UI: library grid (cover cards), list view, basic detail page; add/edit/delete; status/rating/tags/genres; filter (status/platform/genre/tag), sort, search.
- Artwork: local file picker + copy into artwork cache; URL fetch manual.
- Fixtures + unit tests for repository; e2e: add → edit → filter → restart-persist.

**Exit criteria**
- [x] Add/edit/delete and restart persistence proven (unit + e2e).
- [x] Search/filter/sort correct on fixture data — `tests/libraryRepo.test.cjs` (fixture) + e2e.
- [x] Migration test passes (fresh DB and v1→v2 upgrade path).
- [x] Detail page renders every field; missing art shows an honest placeholder.
- [x] No hard-coded user paths; data dirs overridable for tests.

## Phase 3 — Playnite backup import

**Status:** DONE (2026-12-19) · **Size:** M · **Depends on:** 2
**Goal:** one-click import of the owner's Playnite backup as the first library.

**Delivered (notes)**
- Reused the fork's LiteDB v4 (datafile v7) reader `electron/modules/library/litedb-reader.js` (verified identical to the Playnite recovery reader on the real games.db).
- `electron/modules/core/playnite-backup.js` (pure): `loadBackup`, `mapGame`, `scanBackup` (dry-run report: per-field in-backup/imported counts, coverage %, unmapped Playnite fields, warnings), `importBackup` (idempotent — Playnite GUID becomes `games.id`; artwork COPIED to `artwork/<gameId>/<kind>.<ext>` with byte-sniffed extension; `Modified` restored after setMedia; progress callback). `playnite-ipc.js` = `msp:playnite:{pickBackup,scan,import}` + `msp:playnite:progress` events.
- `library.createGame/updateGame` extended: optional `id` (UUID), `lastPlayedAt`/`createdAt`/`updatedAt`, `launchConfig` (upsert/delete); lookup-name limit raised to 200 (long company names).
- UI `src/shell/PlayniteImport.jsx`: "Import from Playnite" button on Library → folder picker + remembered path (`mspPlayniteBackupPath`), dry-run report table (fields, coverage, unmapped, warnings, logos), import with progress bar, summary (imported/skipped/failed).
- Mapping doc `docs/playnite-import-mapping.md` (every field, single-value limits, real-backup numbers).
- Tests: `tests/mspPlayniteImport.test.cjs` (synthetic LiteDB v7 fixture via `tests/helpers/litedb-v7-writer.cjs`: mapping, dates, dry-run report, artwork copy, idempotent re-import, backup byte-identical; real-backup dry-run 97.7% coverage + real import into temp DB — auto-skip when the backup is absent) and `tests/e2e/playnite-import-smoke.mjs` (real app UI: scan → import → cards+covers → detail → re-scan/import skip → backup hash unchanged). `yarn test:e2e` now runs three smokes.
- Real import executed into the owner's profile DB: 1805 games imported in 152 s, 0 failed; 1706 covers / 1648 backgrounds / 1567 icons (4921 files, 1.6 GB); 1795 visible (10 hidden); 5 sampled games = 69 field checks, 0 failures (`docs/evidence/phase-3-*`); backup `games.db` sha256 unchanged + no files touched.

**Scope**
- LiteDB v5 reader for `library/games.db` + the other `.db` files (platforms, genres, tags, features, series, companies, completionstatuses, ageratings, regions). Documented mapping → our tables.
- Import `ExtraMetadata/games/<id>` (manual metadata, covers) and relevant Playnite fields: name, sort name, install dir, executable, arguments, play count, playtime, completion status, user/community score, favorite, hidden, tags, genres, features, series, links, source, release date, cover/background.
- Idempotent (key = Playnite game id), dry-run report, summary screen (imported / skipped / warnings), read-only against the backup.
- Tests: synthetic LiteDB fixture + dry-run against the real backup; field-mapping assertions.

**Exit criteria**
- [x] Dry-run + real import of `/mnt/software/misc/playnite-backup-20261022` succeeds with a report (1805 games, 97.71% core-field coverage, unmapped list in the UI + mapping doc).
- [x] Re-import is idempotent (no duplicates) — unit test + e2e + real re-run (imported 0, skipped 1805).
- [x] 5 sampled games verified field-by-field against the backup; library browsable with covers — 69 checks 0 failures (`docs/evidence/phase-3-sampled-games.txt`), screenshots `docs/evidence/phase-3-library-grid.png` / `phase-3-detail.png`.
- [x] Source backup untouched (read-only evidence) — games.db sha256 unchanged, zero files modified; e2e asserts byte-identical.

## Phase 4 — Launch core

**Status:** DONE (2026-12-19) · **Size:** L · **Depends on:** 2
**Goal:** launch library games on Linux with playtime tracking.

**Delivered (notes)**
- `electron/modules/core/launch.js` (pure): `splitArgs` (quotes/escapes), `buildLaunchPlan` for runners **native / command / proton / wine** (steam + emulator = honest errors), `detectProtonDir` (newest GE-Proton → CachyOS → any; scanned dirs in `docs/launch-runners.md`), session SQL (`openSession`, `heartbeatSession`, `finishSession`, `discardSession`, `recoverOpenSessions`), `/proc` helpers (`parseProcStat`, `collectDescendants`).
- Proton = **umu-run** with `PROTONPATH` + `GAMEID` (default `umu-default`) + `WINEPREFIX` (default `$XDG_DATA_HOME/MySweetLauncher/prefixes/<gameId>`); resolves to GE-Proton11-18 on this PC (same path VODKA uses). Wine via `wine` + `WINEPREFIX`. `command` runs `/bin/sh -c`.
- `launch-ipc.js`: spawn detached (own process group) with `MSP_LAUNCH_TOKEN` env, 30 s heartbeat into `play_sessions.seconds`, exit → `finishSession` (playtime, play count, last played), broadcast `msp:launch:state`; graceful quit (and the relaunch IPC) settles running sessions via `settleRunningSessions()`, and `recoverOpenSessions` at startup settles sessions left open by a crash; double-launch guard; honest errors (missing exe / not runnable / umu-run or Proton missing / command not found).
- **Stop kills the whole tree**: /proc descendant snapshot + token sweep (Proton/umu `setsid()` through pressure-vessel — a group kill alone left the wine tree alive; fixed and verified, 17-process Bad North tree → 0 left).
- UI: ▶ Play / ■ Stop + `Running · 0:12` pill on the detail page, `● Running` badge on library cards/rows (`useLaunchState`), **Launch options** dialog (`LaunchOptions.jsx`: runner, executable + Browse, args, working dir + Browse, prefix, `KEY=value` env lines), `formatPlaytime` now shows seconds.
- Docs `docs/launch-runners.md`; IPC in `docs/ipc.md`. Tests: `tests/launch.test.cjs` (13 tests — arg splitting, all runners, Proton detection, honest errors, `/proc` tree, session accounting incl. crash recovery) and `tests/e2e/launch-smoke.mjs` (native stub env/args echo, Stop kills parent+child, library badge, missing-exe error, quit-mid-game → recovery; `yarn test:e2e` = four smokes).
- Real-game evidence (isolated profile): native **osu!** `/usr/sbin/osu-lazer` 14 s · Proton **Bad North** `BadNorth.exe` (GE-Proton11-18 + umu-run, DXVK window up) 20 s, 0 leftovers · **command** entry 3 s — each play count 1, `docs/evidence/phase-4-*`.

**Scope**
- Runner abstraction + `launch_config`; runners: native, Proton (GE-Proton/CachyOS), Wine; per-game overrides (args, env, working dir, prefix, runner).
- Prefix management; reuse Ascendara `compat/*` + `AscendaraGameHandler` where they fit; verify Proton resolution on the owner's machine.
- Start/stop, process-tree tracking (reuse `gameExitMonitor`), `play_sessions`, running state, double-launch guard, behaviour when app closes mid-game.
- UI: Play button (detail/card), launch options dialog, now-playing indicator.
- Unit test for command building; e2e with a stub executable; real-game evidence.

**Exit criteria**
- [x] Launches + records playtime for: one native Linux game (osu!), one Proton DRM-free game (Bad North), one `command` entry; evidence logs/screenshots (`docs/evidence/phase-4-*`).
- [x] Stop kills the process tree (e2e: parent+child dead; real Proton: 17-pid tree → 0 left); a crashed session still closes cleanly after restart (e2e quit-mid-game → recovery + DB check, no open sessions).
- [x] Per-game env/args override honoured (e2e stub echoes `MSP_TEST_ENV=hello world` and `--alpha two words`).
- [x] Launch failures surface honest errors; no zombie processes.

## Phase 5 — Unified library importers

**Status:** DONE (2026-12-19) · **Size:** M · **Depends on:** 4
**Goal:** bring in the rest of the owner's existing libraries.

**Delivered (notes)**
- Schema v3 `external_entries` (source, external_id, install_path, installed, size_bytes, last_played, executable, first_seen_at/last_seen_at, UNIQUE(source, external_id)) — the idempotency + rescan key. `library.listGames` rows now carry `missing`; `library.getGame` carries `imported`.
- `electron/modules/core/library-import.js` (pure): `scanSteam` (libraryfolders.vdf + appmanifest acf, reuses fork's `parseVdf`/`SUPPORT_TITLE`; skips 228980 + support/DLC/uninstalled; SizeOnDisk/LastPlayed), `scanHeroic` (legendary installed.json + gog_store installed.json + per-game winePrefix), `scanFolders` (one folder = one game, bounded BFS executable heuristics reusing `NON_GAME_EXECUTABLE`/`HELPER`), `previewImport` (dry run), `importEntries` (existing/linked/new + missing flagging), `buildLaunchConfig` (steam→`steam` runner URI; .exe→proton; linux/.sh→native). `import-ipc.js` = `msp:import:scan|run`.
- Merge rules: existing link → update; else link by install path (working_dir/executable containment) → else by normalized name (same-source preferred); merge fills only missing source/launchConfig/lastPlayedAt. Never overwrites user values.
- Rescan: idempotent; entries that vanish are flagged `installed = 0` (Missing badge on cards/rows + detail banner) and restored when they reappear; moved folder games link by name and flag the old path.
- Launch core: `steam` runner implemented (opens `steam://rungameid/<appid>` via `steam` or `xdg-open`, validated URI).
- UI `src/shell/LibraryImport.jsx` — Library → "Import libraries": Steam / Heroic (Epic + GOG) / Folder scan cards, per-card dry-run preview + import summary, folder roots kept in `mspImportFolders` (add/typed/Browse/remove). Detail page shows "Imported from".
- Docs `docs/library-import.md`. Tests: `tests/libraryImport.test.cjs` (10) + `tests/e2e/import-smoke.mjs` (fixture HOME: all sources, idempotent rescan, Missing flag + restore, GOG-Linux import launched) + steam runner coverage in `tests/launch.test.cjs`.
- Real evidence: Steam import into the owner's profile = **7 found → 1 new (Deadlock) + 6 linked** to Playnite games (Brawlhalla, Bulb Boy, CoD BO3, Counter-Strike 2, Diplomacy, THE FINALS); 1,805 → 1,806 games; rescan 0 new / 7 existing. Steam client cross-check: 16 appmanifests → 9 support/runtime filtered → 7 games. Heroic: Epic + GOG installed lists empty on this PC (0 installed) — covered by fixtures. Folder dry run `/mnt/games/drmfree`: 46 → 29 new / 17 linked (left un-imported for the owner's click).

**Scope**
- Steam importer: parse `libraryfolders.vdf` + `appmanifest_*.acf` (installed state, size, last played; launch via steam://).
- Heroic importer: Epic/GOG installed titles (inspect `~/.config/heroic`), reusing Ascendara `launcher-import` / `hydra-import` where useful.
- Generic folder scan (user-picked roots → executable heuristics; reuse Ascendara executable scan). Lutris optional.
- Dedupe by path/appid/name; merge rules; incremental rescan; UI import wizard + per-source config. ROMs stay in Phase 6.

**Exit criteria**
- [x] Steam import count matches the Steam client (7 games = 16 manifests minus 9 support/runtime entries; spot-verified names + play state); Heroic/Epic + GOG importers import and produce launchable configs (owner has 0 installed Heroic titles; verified with fixture Heroic installs in unit + e2e — Epic proton plan, GOG-Linux launched with recorded playtime).
- [x] Re-scan idempotent (preview 0 new / 7 existing; e2e rescan); moved/deleted games flagged `installed = 0` (Missing badge + detail banner), never silently removed; restored when they come back.
- [x] Sources opt-in — nothing imported until Scan/Import is clicked (e2e asserts an empty library on startup; `msp:import:*` only reachable from the dialog).

## Phase 6 — Emulation shelf

**Status:** DONE (2026-12-19) · **Size:** M · **Depends on:** 4
**Goal:** make emulation first-class and clean — the gap in Ascendara (paywalled), Hydra (limited) and Playnite (unfriendly).

**Delivered (notes)**
- Schema v4 `emulator_profiles` (platform PK, name, executable, args_template, config_dir, save_dirs JSON, updated_at) — one profile per console.
- `electron/modules/core/emulation.js` (pure): console catalogue (Playnite-named platforms → emulator + args template + folder aliases), emulator detection (binary names across PATH-ish dirs + `~/Applications`, `~/AppImages`, `~/Downloads`, `/mnt/software/appimages`), read-only `scanRoms` (per-console discovery via the fork's retro scanner; Switch DLC/update subfolders skipped; Xbox 360 Xenia content scan restricted to game content types + `generate-games.py` TitleID map; pkg-only PS3 folders warned), `cleanRomName`, profile CRUD, `autoDetectProfiles`, `emulationContext`, `saveDirToOpen`. `emulation-ipc.js` = `msp:emulation:{state,autodetect,saveProfile,scan,openSaves}`.
- ROM import through Phase 5's `importEntries` (source `rom:<console>`, external_id = ROM file path, `launchConfig = { runner: "emulator" }`); console-scoped fuzzy slug link for release-name variants (numeric-only tails never match); missing ROMs flagged `installed = 0` + restored; console folders with 0 results still mark their source.
- Launch runner `emulator` in `launch.js`: resolves ROM path/console from the `rom:*` entry + profile at Play time; args template placeholders `{rom}` `{romdir}` `{config}`; per-game override via Launch options; honest errors for no ROM / missing ROM / no emulator / bad binary. Launch-ipc attaches `emulation.emulationContext(db, gameId)`.
- UI `src/shell/Emulation.jsx`: ROM folders (default `/mnt/cloudstorage/roms`, add/Browse/remove), Scan ROMs → summary + per-console counts + warnings, Detect emulators, profile rows (binary, args template, game count, Saves, Edit modal with name/binary/args/config folder/save folders).
- Docs `docs/emulation.md` + `docs/recomp-launcher-probe.md` (RecompLauncher GPL-3.0 Tauri catalog; one flow tested: TLOU v0.6.6 linux zip digest-verified → `./TLOU-Game --game=CUSA00552` → Vulkan 60 FPS Naughty Dog splash; verdict: don't depend on it, absorb the `recomplauncher.json` manifest model later).
- Tests: `tests/emulation.test.cjs` (13) + `tests/e2e/emulation-smoke.mjs` (8-console fixture scan, profile edit + autodetect keeps user binary, stub emulator launch asserts args template expansion + play count, missing-emulator error, missing ROM flag + restore).
- Real evidence: scan 66 ROM games over 9 consoles in 49 ms (3DS 4, DS 12, GBC 2, GBA 3, PS1 2, PS3 8 + 7 pkg skipped, Switch 10, Wii 3, Xbox 360 22) → 47 linked + 19 new (library 1,806 → 1,825); auto-detect saved 11 profiles (8 emulators found); 4 real launches with playtime (DuckStation/Rayman 13 s, Dolphin/Spore Hero 14 s, melonDS/Pokemon Diamond 15 s, mGBA/Pokemon Crystal 10 s, 0 leftovers). `docs/evidence/phase-6-*`.

**Scope**
- Emulator profiles per platform: binary, args template, config dir, save dirs; auto-detect installed emulators + manual add. Platform list from Playnite backup + Ascendara retro data as reference.
- ROM root scanning read-only (owner: `/mnt/cloudstorage/roms/{ps1,ps3,xbox360,switch,3ds,wii,gb-gba}` + user-added roots); title parsing; optional artwork.
- Launch via the Phase 4 runtime (platform → profile → args → process tracking); per-game emulator override.
- Save awareness: locate save dirs per emulator (RetroArch saves, RPCS3 dev_hdd0, PCSX2 memcards, Dolphin, Ryujinx/Citron…) and offer "open saves folder"; no sync yet.
- RecompLauncher probe: read its docs/code, test one recomp flow, verdict memo.

**Exit criteria**
- [x] Scan of owner's ROM roots finds games across ≥4 platforms with correct platform + emulator mapping — 9 consoles (PS1, PS3, Wii, 3DS, DS, GBC, GBA, Switch, Xbox 360) → 66 entries, 11 emulator profiles auto-detected (`phase-6-rom-scan.txt`, `phase-6-emulation-profiles.png`).
- [x] ≥3 emulated titles launched from the shelf with playtime recorded — 4: Rayman 13 s (DuckStation), Spore Hero 14 s (Dolphin), Pokemon Diamond 15 s (melonDS), Pokemon Crystal 10 s (mGBA); play count 1 each; 0 leftover processes (`phase-6-evidence.txt`, `phase-6-running-*.png`).
- [x] Missing emulator → honest setup instructions ("No emulator is set up for Nintendo 3DS … Emulation page"); ROM files never modified — scans are read-only (`fs.readdirSync`/`statSync`/header reads only), `emulation-smoke` asserts the Missing/restore cycle.
- [x] RecompLauncher verdict recorded in `docs/` — `docs/recomp-launcher-probe.md` (docs read, one recomp flow tested end to end, verdict + manifest contract for a later importer).

## Phase 7 — Discover, metadata & detail

**Status:** DONE (2026-12-19) · **Size:** L · **Depends on:** 2
**Goal:** search and rich game pages with real data; discovery service standing.

**Delivered (notes)**
- Private repo `mysweetpea/MySweetLauncher-services`: FastAPI app (`app.py`), providers (`providers.py`), SQLite TTL cache (`cache.py`), `guides.json`, Dockerfile + compose + nginx site; 11 pytest tests. Endpoints: `/health`, `/api/search`, `/api/game/{appid}` (+ `/prices` `/proton` `/hltb` `/crack`), `/api/guides` (+ id). Keyless providers: Steam storesearch/appdetails, ProtonDB, HowLongToBeat (`howlongtobeatpy`, query variants), GOG catalogue, Epic GraphQL (public launcher client credentials); pluggable crack-status source (off; no keyless source reachable). ETag/304, X-Cache header, per-source TTLs, HIT/MISS log lines.
- Deployed on the VPS: `/opt/launcher-services` docker compose (container `launcher-services`, 127.0.0.1:8710, cache volume), nginx site `launcher.mysweetpea.cc` + certbot HTTPS (expires 2027-03-19), DNS A record added through the Cloudflare MCP connection (DNS only).
- Client: `src/shell/discoverApi.mjs` (fetch + localStorage cache + offline fallback), `src/shell/discover.jsx` (DiscoverPage, DiscoverDetailPage with every §5.5 field, GuidesPage, WishlistPage), routes `/discover/:appid` `/guides`, nav Guides item, CSS. Wishlist = settings `mspWishlist`. No links on Discover/detail; guides link only to an informational allowlist.
- Evidence: `docs/discover-services.md`, `docs/evidence/phase-7-*` — 5 real searches → details; price spot-check 3 titles vs live stores 9/9 match; cache HIT logs; offline-from-cache banner + honest search error; no API key in the client bundle; no download links (tests + e2e).
- Tests: `tests/discoverApi.test.cjs` (5), `tests/e2e/discover-smoke.mjs` (mock service: search→detail, prices, crack, wishlist persistence across reload, guides expand, offline cache + error states, policy). Suite 525 tests.

**Scope**
- Create private repo `MySweetLauncher-services`: FastAPI skeleton (+ PostgreSQL or SQLite for dev), compose deploy on VPS, nginx + certbot. Public cached endpoints: search, game detail, prices, protondb, hltb, crackstatus, guides. Scrapling worker for stealth pages; provider keys (IGDB, SteamGridDB, …) live server-side, never in the client.
- Client: Discover search + results; game detail page for installed *and* non-installed games with all ARCHITECTURE §5.5 fields; price block (Steam/Epic/GOG); wishlist add/remove; crack status; guides.
- Guides page: curated safe-sailing content (owner-reviewed) + links.
- Wishlist local storage for now.
- Tests: endpoint tests on fixtures; client shows honest empty/error states when the service is down (no fake data).

**Exit criteria**
- [x] 5 real searches → detail pages populated where data exists; missing fields honest — Hades II, Hollow Knight, Baldur's Gate 3, Disco Elysium, The Last of Us Part I (`phase-7-researches.txt`/`phase-7-vps-evidence.txt`; install size/last updated/crack reported missing).
- [x] Prices spot-checked correct vs live stores for 3 titles — Hollow Knight, Disco Elysium, Baldur's Gate 3 × Steam/GOG/Epic = 9/9 match (incl. not-listed parity).
- [x] Wishlist persists; detail renders offline from cache — settings `mspWishlist` survives reload; `dd-cached` banner with cached detail (`discover-smoke`).
- [x] Service deployed on VPS; cache hits visible in logs; no API key in the client bundle — docker compose on VPS + nginx, `cache HIT` lines in `docker logs`, bundle grep clean.
- [x] Policy check: no direct download link anywhere in Discover surfaces (client + service) — detail page renders zero anchors; guides allowlist test; e2e asserts no external links on Discover.

## Phase 8 — Downloads & DRM-free install

**Status:** DONE (2026-12-19) · **Size:** L · **Depends on:** 4
**Goal:** user-supplied link → playable game in the library.

**Delivered (notes)**
- Engine: `electron/modules/core/gopeed.js` (pure: REST client for gopeed v2 with token auth + envelope errors, proxy URL → `req.proxy`, task payload builders, task summaries, `cleanGameName`, output detection via `executableScan`) + `gopeed-ipc.js` (supervisor: binary locate → `mspGopeedBinary` setting → `<data>/bin/gopeed` → PATH; pinned engine download `gopeed-web-v2.0.0-linux-amd64.zip` sha256-verified; spawn on random 127.0.0.1 port with per-run token + storage `<data>/gopeed`, downloads `<data>/downloads`; config `downloadDir` sync; `will-quit` stop; extension install through `POST /api/v1/extensions {url:<vendored folder>, devMode:true}` with version check + reinstall; env override `MSP_GOPEED_URL`/`MSP_GOPEED_TOKEN` for tests).
- Extension: owner's `gopeed-extension-filehosters` v2.0.2 vendored at `extensions/gopeed-extension-filehosters/`; resolver patterns listed in the UI.
- IPC `msp:downloads:*`: `state`, `engine {action}`, `resolve`, `create`, `pause`, `resume`, `remove {deleteFiles}`, `testProxy`, `detect`, `finish`. Settings added: `mspGopeedBinary`, `mspProxyProfiles`.
- UI `src/shell/Downloads.jsx`: engine card (status/version/binary, install/download engine, locate binary, reinstall extension), add form (URL/magnet/.torrent + profile + Resolve → name/size/files + Download), queue & history (1.5 s poll, progress/speed/status/extracted, Pause/Resume/Retry/Cancel/Remove/Add to library, readable errors), proxy profiles (Direct, Tor socks5h://127.0.0.1:9050, custom; per-profile Test = real engine probe of api.ipify.org showing exit IP), finish modal (detected exe candidates, name, runner proton/native → library game `source:"download"`).
- Policy D-05: no catalogue/index/source browsing; unknown hoster → engine resolve error shown verbatim; magnet/direct still work.
- Evidence: `docs/downloads.md`, `docs/evidence/phase-8-evidence.txt` + `p8-01…p8-11` (real gopeed 2.0.0: extension patterns, RealQuest.zip resolve→download→auto-extract→detect→library→Proton launch playtime 17 s, pause 5% partial-on-disk → resume → cancel cleans disk, 404 readable, VPN HTTP proxy exit IP 81.171.74.62), `phase-8-proxy-magnet.txt` (Tor socks5h exit IP 185.129.61.7 vs direct 208.70.222.136; Big Buck Bunny magnet metadata 276 MB + bytes downloaded).
- Tests: `tests/gopeed.test.cjs` (7), `tests/e2e/downloads-smoke.mjs` (mock engine via MSP_GOPEED_URL: status/extension patterns, resolve→download→done·extracted, detect→confirm→library entry proton, proxy add/select/test, pause/resume/cancel, readable failure, no external links). Suite 532 tests + 8 e2e smokes.

**Scope**
- Gopeed engine (D-04; `docs/download-engine-comparison.md`): bundle/locate binary, main-process supervisor (start/stop/health, localhost REST/CLI, auth token, download dir); rely on per-task proxy + auto-extract. (Ascendara's Rust downloader, index/sources, qBittorrent and usenet modules are not part of this phase.)
- Extensions: install owner's `gopeed-extension-filehosters`; resolver list UI; update path.
- Add-download UI: URL / magnet / `.torrent`; queue with progress, speed, pause/resume/cancel, history.
- Proxy profiles: none / Tor SOCKS5 / custom SOCKS5/HTTP (VPN); per-job toggle; connection test; privacy caveats doc.
- Pipeline: extract 7z/rar/zip (+ multi-part) using Ascendara utilities where possible; detect executable/installer layout; propose a library entry → confirm → Game.
- No bundled index, no source browsing (D-05).

**Exit criteria**
- [x] E2E: extension-supported host link → resolved → downloaded → extracted → detected → game created → launched (Proton). Evidence — `phase-8-evidence.txt` (RealQuest.zip → RealQuest.exe → playCount 1, playtime 17 s under umu-run + GE-Proton 11-18); extension installed + 12 resolver patterns live in the engine.
- [x] Magnet download works via Gopeed — Big Buck Bunny infohash: metadata 276,445,467 bytes, bytes flowing ~600 KB/s (`phase-8-proxy-magnet.txt`).
- [x] Proxy test proves traffic goes through Tor/custom proxy (log/IP check) — direct 208.70.222.136; Tor socks5h exit 185.129.61.7; VPN HTTP proxy exit 81.171.74.62 (UI Test result + probe file download).
- [x] Cancel/resume leaves disk consistent; failures readable — paused 5% (1.5 MB partial on disk) → resumed 8% → cancelled (files removed); 404 → `http request fail, code:404` shown.
- [x] Grep/test: no index/source browsing left in UI or code paths; unknown hoster falls back honestly — no catalogue UI; Ascendara source modules remain unregistered; e2e asserts no external links; resolve errors surfaced verbatim.

## Phase 9 — Achievements

**Status:** DONE · 2026-12-19 (see `docs/achievements.md` + `docs/evidence/phase-9-evidence.txt`)
**Goal:** working local achievement watcher + rich achievement metadata, no sign-in, no paywall.

**Scope**
- Watcher adapters for DRM-free state: Goldberg/steam_emu, onlinefix, GOG/Galaxy emu, Ubisoft/uplay emu, Epic (if feasible). Ascendara `AscendaraAchievementWatcher` as baseline/reference.
- Unlock events → toast overlay + sound; unlock + progress storage; game matching via exe/appid/save paths.
- Port PlayniteAchievements (MIT) to TS: providers, icons, descriptions, rarity, guides, completion; use its cache from the backup (`ExtensionsData/e6aad2c9…`) as fixture.
- UI: game detail progress/list, achievements hub, playtime.

**Exit criteria**
- [ ] Real Goldberg-game achievement unlock → toast + progress + hub entry. Evidence.
- [ ] Watcher idle cost low; survives restart; matches games correctly (exe/appid tests).
- [ ] Ported metadata displays for ≥10 real games (icons/descriptions).
- [ ] No account or network required for core watcher.

**Post-Phase 9 add-on (2026-12-19): Playnite plugin integrations** — 21 selected backup plugins ported/imported; see `docs/playnite-plugin-integrations.md` + `docs/evidence/phase-pnext-evidence.txt`.

## Phase 10 — Home, themes & customization

**Status:** DONE (2026-12-19) — see `docs/home-and-themes.md` · **Size:** M · **Depends on:** 2, 7
**Goal:** the home page players see first + Playnite-class customisation.

**Scope**
- Home: hero/slideshow, continue playing, recent, favourites, collections, wishlist/deals, trending (from discovery data); row show/hide/reorder.
- Theme system: token sets + background/accent/density settings; at least two shipped themes (dark default + one more) inspired by the owner's Playnite backup (Mythic desktop / Aniki ReMake, PS5ish fullscreen motifs — recreated, not WPF-copied).
- Settings import/export.

**Exit criteria**
- [x] Home uses real library + discovery data; empty states honest.
- [x] Row configuration persists; ≥2 themes switch live without restart (screenshots).
- [x] Theme settings exported/imported round-trip.

## Phase 11 — Plugins & Playnite bridge

**Status:** DONE (2026-12-19) — see `docs/plugins.md` + `docs/playnite-bridge-memo.md` · **Size:** M · **Depends on:** 4
**Goal:** an extension surface of our own, plus a grounded answer on Playnite plugins.

**Scope**
- Documented JS plugin API on top of Ascendara's plugin system (lifecycle, settings schema, launch hooks, metadata/achievement hooks, UI slots where feasible); plugin browser UI.
- Using the Phase 0 audit: port shortlist (e.g. SteamEmuUtility Goldberg config, LibraryManagement cleanup tools, GameActivity stats, ThemeModifier) — port 1–2 in this phase; the rest scheduled.
- Playnite bridge research memo: can a headless .NET Playnite-SDK host load plugins on Linux? (feasibility, effort, verdict). Keep watching Playnite's Linux plans.

**Exit criteria**
- [x] Plugin API doc + one real plugin shipped through it.
- [x] Audit shortlist finalised with per-plugin effort.
- [x] Bridge memo written with a clear go/no-go.

**Delivered:** renderer plugin host (`src/shell/pluginHost.mjs`) + Plugins page (installed/registry/folder install, settings forms, enable/disable/uninstall, open folder) on Ascendara's manifest/permission system; plugin settings storage in `plugins.json` (`msp:plugins:setSetting`); API doc `docs/plugins.md`; shipped plugin `plugins/nav-hide` in the local registry; port shortlist with effort; `docs/playnite-bridge-memo.md` (NO-GO, data bridge kept); tests `tests/pluginHost.test.mjs` + `tests/e2e/plugin-system-smoke.mjs`.

## Phase 12 — Cloud accounts & monetization

**Status:** TODO · **Size:** L · **Depends on:** 7
**Goal:** accounts, Pro subscription, entitlements, sync — generous free tier.

**Scope**
- *(from the 2026-12-20 triage)* Save game backup/restore via the Ludusavi engine (already vendored upstream) as the prerequisite for Pro cloud saves; Pro cloud saves as a stretch alongside the sync base; store-account achievement metadata providers (GOG/Epic) if accounts land.
- Extend `MySweetLauncher-services`: accounts (email+password or OAuth — owner decision), sessions, password reset, delete account; PostgreSQL schema; tests.
- Billing: Stripe or Paddle (owner decision); checkout + portal via web; webhooks → entitlement; plan state; offline grace (signed entitlement cache); device limits if any.
- Cloud sync: wishlist/settings/library metadata; simple conflict policy (per-record last-write-wins).
- Launcher UI: account page, plan status, upgrade link; feature gates mapped to a documented free-vs-Pro matrix.
- Opt-in telemetry only; privacy policy input.

**Exit criteria**
- [ ] Test-mode purchase → entitlement active in app → gated feature unlocks → cancel/refund state handled.
- [ ] Entitlement survives offline within grace; tampering isn't trivially bypassable (document limits).
- [ ] Sync round-trip between two installs; conflict case tested.
- [ ] Free-vs-Pro matrix published in `docs/`; no account required for free tier.

## Phase 13 — Release pipeline & auto-update

**Status:** DONE (2026-12-19) — see `docs/release-checklist.md` · **Size:** M · **Depends on:** 1
**Goal:** shipping and updating the app without manual steps.

**Scope**
- electron-builder: AppImage first, `.deb` next; appId, productName, icon, protocol handler; version from package.json.
- GitHub Actions: lint/test/build on push; tag → release artifacts + release notes; changelog.
- electron-updater wired to GitHub releases (or generic feed); update check UI; download/install on quit; rollback story.
- `docs/release-checklist.md`.

**Exit criteria**
- [x] Tag creates a CI release with working AppImage (+ deb).
- [x] Installed app finds + installs the next version automatically. Evidence.
- [x] Release checklist documented and followed once.

**Delivered (2026-12-19):** electron-builder AppImage + deb (`build.publish` github mysweetpea/MySweetLauncher private:true), `.github/workflows/msp-release.yml` (tag vX.Y.Z → version check → unit tests → build → electron-builder → verify artifacts → `gh release create --generate-notes` with AppImage, deb, latest-linux.yml), `electron/modules/core/updater.js` + `src/shell/Updates.jsx` (Settings → App updates card) with `msp:updater:*` IPC; `CHANGELOG.md`, `docs/release-checklist.md`.
**Evidence:** releases v0.1.0 and v0.1.1 published by CI (assets verified); the v0.1.0 AppImage — run from the release asset — found v0.1.1 via the in-app check, downloaded it, Restart & install swapped the AppImage on disk and relaunched into v0.1.1; a second check on 0.1.1 reported latest. `docs/evidence/phase-13-evidence.txt` + `p13-01..05`. Found+fixed while releasing: packaged app served a 404 page (renderer root was `<app>/electron` instead of `<app>/build` — `resolvePublicFile(rendererRoot, …)` now uses `path.join(__dirname, "..", "build")`); electron-updater must be required lazily (its `autoUpdater` getter throws ERR_UPDATER_INVALID_VERSION in a dev checkout).
**Rollback story:** GitHub releases are immutable snapshots — replace the AppImage with the previous release's asset (electron-updater never downgrades); .deb: `apt install --allow-downgrades ./mysweetlauncher_<old>_amd64.deb`; broken release → mark as pre-release so the updater skips it.

## Phase 14 — Social (Fluxer)

**Status:** DEFERRED (owner, 2026-12-20 — not blocked by 12; the phase itself is delayed to after the current run of 12 → 17) · **Size:** M · **Depends on:** 12
**Goal:** friends, presence, wishlists — Discord-style, on Fluxer.

**Scope**
- *(from the 2026-12-20 triage, on top of the base below)* "Play together" pings, profile pages (avatar, bio, favourite games, achievement showcase) — activity feed and library/wishlist sharing are already in the base scope.
- Deploy self-hosted Fluxer (unmodified service) on the VPS behind its own subdomain; backups; hardening.
- Launcher integration: link Fluxer account, friends add/remove, presence (`now playing …`), opt-in view of friend's library/wishlist, activity feed, invite links; notification hooks.
- Moderation/admin basics; cosmetics/theme perks (monetisation hook — owner decides).

**Exit criteria**
- [ ] Two test accounts become friends and see presence + opt-in wishlist/library through the launcher.
- [ ] Service survives restart; data backed up.
- [ ] Privacy switches (who can see what) respected server-side.

## Phase 15 — Game updates R&D

**Status:** DONE (2026-12-19) — `docs/game-updates.md` · **Size:** M · **Depends on:** 8 · *can run in parallel anytime after 8*
**Goal:** update DRM-free games without redownloading the whole thing — feasibility first.

**Scope**
- Research: FitGirl base + El Amigos update patches, GameBounty multi-part version pages; Ascendara `differential-update` as prior art.
- Design: installed-version detection (files/ini/registry), patch discovery from user-supplied links, apply via Gopeed + extractor, verification, fallback to full reinstall.
- Prototype on one real title; write `docs/game-updates.md` (coverage, limits, risks).

**Exit criteria**
- [x] Memo written with a go/no-go per source type.
- [x] Prototype updates one real title without full redownload (evidence).

**Delivered (2026-12-19):** memo `docs/game-updates.md` with a go/no-go per source type (GameBounty/SteamRIP/FitGirl: full builds only → metadata GO, incremental NO-GO; ElAmigos + scene RUNE/TENOKE installers and STALKER-2-style xdelta packs: packs exist but installer/delta formats → recognised, plan = reinstall; scene **extract-overwrite** packs = GO with a user-supplied archive; MaGamers update index gives per-game update history + pack sizes as metadata; most download links ride ad-gate iframe hosts and fikper.com is parked → never automate those). Prototype: pure-Node `electron/modules/core/game-updates.js` + `scripts/game-update.cjs` (status | plan | apply | verify | rollback | history) + `tests/game-updates.test.cjs` (5 tests). Evidence `docs/evidence/phase-15-evidence.txt`: on a copy of the real BattleBlock Theater install (v1.4, 1.85 GB, 1,738 tracked files) a zipped extract-overwrite pack (2 changed / 1 added / 1 deleted, 1,221,467 bytes = 0.06% of the install) was detected, applied (dry-run → apply → verified, version 1.4 → 1.5-demo, history entry, full-manifest verify clean), rolled back (all originals sha256-identical) and re-applied. ⚠ Honest caveat: no public incremental pack for any installed title was reachable that day (ad-gated/dead hosts), so the pack content is synthetic real-file bytes on a real install — the mechanism/manifest/accounting are the real thing; a live real-pack run needs one user-supplied archive. Limits/risks (size-only verification, base mismatch, no IPC/UI yet) are in the memo §4–5.

## Phase 16 — Upstream sync & hardening

**Status:** DONE (2026-12-20) — docs/upstream-sync.md · docs/security-review.md · docs/performance-review.md · docs/licence-audit.md · **Size:** M · **Depends on:** several
**Goal:** keep the foundation fresh and the product tight before launch.

**Scope**
- Ascendara upstream merge dry-run; write `docs/upstream-sync.md` (cadence, commands, conflict zones, tests to run, upstream commit tracked).
- PlayniteAchievements port map maintained (`docs/porting/playniteachievements.md`).
- Security review: IPC guard, external links, path traversal, archive extraction safety (zip-slip), credential storage, updater, input validation.
- Performance: startup time, large library (5k games) scroll/search, memory; offline behaviour; error copy.
- Licence/NOTICE audit (THIRD_PARTY_NOTICES, no Hydra code, GPL boundaries respected).

**Exit criteria**
- [x] Upstream merge done once cleanly with the runbook.
- [x] Security + perf checklists passed with evidence.
- [x] Licence/notice audit clean.

**Delivered (2026-12-20):**
- **Upstream sync**: `ascendara/main` was still at our base `857a7f83` (v12.4.2) — the moving branch is `ascendara/development` (tag `testing`), 6 commits ahead. Merged cleanly (0 conflicts, 9 files +182/−28 — upstream's legacy renderer/back-end only), `f7703356`; `yarn test` 561/560/1, build ok, shell + library e2e smokes PASS. `docs/upstream-sync.md` updated: branch model, sync log, conflict-zone watchlist, exact commands. `docs/porting/playniteachievements.md` written (capability map + how PA's constant updates are handled without a code port).
- **Security** (`docs/security-review.md`, 11-point checklist): IPC guard (`installIpcMainGuard` + trusted-webcontents origin registry) verified by new `tests/security.test.cjs` (untrusted sender/subframe/other origin blocked); traversal tests for local-server file resolver (9 cases), openExternal https-only, auth-popup allowlist; **FIX**: `game-updates.js` now validates every path from a user-supplied update pack/backup manifest (`isSafeRelative` + `safeJoin`) — `_deleted.txt` traversal refused (test added, 6/6). Plugin zip-slip guard + `resolveInside` reviewed. Credentials = safeStorage seal + 0600 atomic writes (`tests/secretStorage.test.cjs`). Updater reviewed (Phase 13 evidence). Accepted risks documented: main-window `webSecurity:false`/`sandbox:false` (compensating navigation+IPC guards; follow-up: route discovery via IPC), legacy secret fallback w/o keyring, no CSP on local server.
- **Performance** (`docs/performance-review.md`, evidence `phase-16-perf.txt` + `p16-01/02`): 5,000-game DB — list 11.3 ms, search 0.57 ms, filters 0.64 ms, homeRows 5.6 ms; startup 524 ms fresh / 498 ms with 5k games; library page 1.26 s (5,000 DOM cards — virtualization noted as ceiling, not built); memory 0.89 GB → 1.30 GB RSS at 5k; offline Discover error in 32 ms with honest copy. **Bundle fix**: `app.asar` **278 MB → 18.1 MB** (41 renderer-only packages moved to devDependencies, `node_modules/**` removed from `build.files`; prod deps 52 → 11; packaged app verified).
- **Licence audit** (`docs/licence-audit.md`): 11 prod deps all permissive (jszip dual MIT/GPL → MIT elected); node_modules scan 1,213 pkgs, no copyleft-only; Gopeed GPL-3.0 separate-process boundary intact; no Hydra code (only upstream's user-data importer); `THIRD_PARTY_NOTICES.md` extended with runtime deps section; Ascendara MIT + UnRAR + HatchZip notices preserved.

## Phase 17 — Beta & public launch

**Status:** TODO · **Size:** M · **Depends on:** all
**Goal:** v1.0 in the hands of users, free tier + Pro live.

**Scope**
- *(from the 2026-12-20 triage)* Accessibility pass (keyboard-only navigation, screen-reader labels, reduced motion) as a launch gate; the first-run wizard below doubles as the onboarding tour.
- First-run onboarding (import library, paths, theme), sensible defaults, empty states.
- Website + pricing page, screenshots, demo video; docs/FAQ; support channel.
- Legal pages: ToS, privacy policy, DMCA/takedown, disclaimers; licence/EULA; final licence review.
- Beta with friends → triage → fix blockers.
- Launch checklist: release notes, announcements, version pin, monitoring (service uptime/first-hour errors).

**Exit criteria**
- [ ] Beta feedback blockers closed.
- [ ] v1.0 release live with Pro subscription working.
- [ ] Legal pages + docs published; launch checklist complete.

## Phase 18 — Feature exploration (ongoing, parallel)

**Status:** ONGOING · **Size:** S per pass · **Depends on:** —
**Goal:** keep a living list of feature ideas and triage them into the roadmap without derailing the current phase.

**Scope**
- Maintain `docs/feature-ideas.md`: the owner or any agent adds ideas there at any time — one line each, no gatekeeping at capture time.
- Triage pass at each phase boundary (or whenever the owner asks): send each new idea to an existing phase's scope, a new phase, the post-v1 backlog, or drop it — with a one-line reason.
- Never edits the current phase's scope mid-phase.

**Exit criteria (per triage pass)**
- [x] Every new idea since the last pass is triaged (phase / new phase / post-v1 / dropped) with a reason. *(pass 1: 2026-12-20)*
- [x] `Phases/README.md` / `ARCHITECTURE.md` updated wherever a triage changes a decision. *(pass 1: 2026-12-20)*

**Pass log**
- **Pass 1 — 2026-12-20:** all 88 seed ideas in `docs/feature-ideas.md` triaged — DONE 25 · Phase 14 +6 (friends presence, wishlist/library sharing, activity feed, play-together pings, profile pages, achievement showcase) · Phase 12 +4 (Ludusavi save backup/restore, Pro cloud saves, Steam/GOG/Epic achievement metadata providers, Pro cloud sync already in scope) · Phase 17 +2 (onboarding tour, accessibility pass) · **NEW candidate Phase 19 — Console & handheld mode** (3: console 10-foot UI + controller nav, Steam Deck/handheld mode, gamescope/HDR/FSR helpers) · post-v1 47 · DROP 1 (Playnite plugin bridge — Phase 11 NO-GO memo). Phase scopes 12/14/17 updated below; candidate sketch added after this block.

---

## Phase 19 — Console & handheld mode (candidate, unscheduled)

**Status:** CANDIDATE (from the 2026-12-20 feature triage) · **Size:** L · **Depends on:** 10, 17 · **Placement:** after v1.0 unless the owner pulls it forward.

**Goal:** a controller-first, fullscreen 10-foot experience — on a TV and on a Steam Deck/handheld.

**Scope sketch**
- Fullscreen 10-foot home/library layout with gamepad navigation and focus rings; big-type mode; reduced-motion aware.
- Steam Deck / handheld profile (gamescope wrapper, controller mapping hints, on-screen keyboard where needed).
- Guided gamescope / HDR / FSR helper toggles (no raw env vars) built on the Phase 4 launchConfig overrides.
- Launch-from-big-picture path reusing the Phase 10 Home rows + Phase 4 launch runners.

**Exit criteria (draft)**
- [ ] Gamepad-only reach: home → library → detail → play → back.
- [ ] Steam Deck profile launches a real title via gamescope from the 10-foot UI (evidence).
- [ ] gamescope/HDR/FSR toggles round-trip into a game's launchConfig and survive restart.

---

## Vision → phase map (check nothing is dropped)

| Owner brief item | Phase |
|---|---|
| Custom downloads via Gopeed | 8 |
| Tor / VPN / private download routing | 8 |
| Guides on sailing better/safer + links | 7 |
| Crack status (crackwatch-like) | 7 |
| Cleaner emulator section (beyond Hydra/Ascendara/Playnite) | 6 |
| Rich game overview/detail (ProtonDB, achievements, HLTB, controller, languages, sysreqs, install size, release/updated) | 7 |
| Anker-style Home (slideshow, trending, collections) | 10 |
| Discovery = prices, not DRM-free downloads | 7 (policy D-05) |
| Better achievement watcher (Goldberg, onlinefix, GOG, Ubisoft; no paywall/sign-in) | 9 |
| Richer achievement info (PlayniteAchievements on Linux) | 9 |
| Seamless game updates without full redownload | 15 |
| Playnite plugin port / conversion layer | 11 (plus 3, 7, 9 for specific plugins) |
| Playnite depth + deep customisation (themes, settings) | 2, 10 |
| Dynamic upstream updates (Ascendara, Hydra, Playnite/plugins) | 0, 16 + ARCHITECTURE §5.11 |
| Recomp games | 6 |
| Other launchers (Steam, Epic, Xbox, …) | 5 |
| FastAPI backend | 7, 12 |
| Social (friends, wishlists, Discord-like) via Fluxer | 14 |
| Subscription monetisation, generous free tier | 12 (with 13) |
| Linux first → Windows/handhelds later | non-goal v1 (backlog) |
| Playnite's future Linux plans | watch item (11) |

## Post-v1 backlog (not scheduled)

- Windows/macOS/handheld (SteamOS) ports.
- Cloud saves (Ascendara's ludusavi hooks exist if needed).
- Theme/plugin marketplace; price-drop notifications.
- Playnite Linux integration re-evaluation if upstream ships it.
- Wider recomp-game support.

## Change log

- **2026-12-19 — v0.1** — Initial architecture (`../ARCHITECTURE.md`) + 18-phase plan written; Phase 0 started (blueprint).
- **2026-12-19 — v0.2** — Owner approved D-02 (fork Ascendara). Added D-04 download-engine comparison (`docs/download-engine-comparison.md`, recommends Gopeed only) and D-11 licence recommendation (AGPL-3.0). Added Phase 18 — Feature exploration + `docs/feature-ideas.md`.
- **2026-12-19 — v1.0** — Owner approved D-04 (Gopeed only) + D-11 (AGPL-3.0). Phase 0: playnite backup audit, dev-setup, upstream-sync docs written. Remaining Phase 0: owner runs repo bootstrap + first-run proof.
- **2026-12-19 — Phase 0 DONE** — repo bootstrapped (090ec868 on Ascendara 857a7f83, pushed); yarn install + tests (470/471) + build + dev window verified in an isolated HOME (evidence `docs/evidence/`). Phase 1 started.
- **2026-12-19 — Phase 1 DONE** — rebrand (app id, protocol, icons, AGPL-3.0 + MIT notices), new `src/shell` renderer with 10 placeholder routes, SQLite via `node:sqlite` (migration v1), `msp:info` IPC, `mspSidebarCollapsed` setting, port 46870, index/qbt/usenet handlers gated, CI workflow `msp-ci.yml`, Playwright shell smoke, AppImage smoke. Phase 2 next.
- **2026-12-19 — Phase 2 DONE** — schema v2 library tables, `library.js` repo + `library-ipc.js` handlers + `msp-artwork://` protocol, Library grid/list/detail UI + add/edit modal with artwork, fixtures + repo unit tests, Playwright library smoke (incl. restart persistence + artwork URL flow). Phase 3 next.
- **2026-12-19 — Phase 3 DONE** — Playnite LiteDB v4 import (`playnite-backup.js` + `playnite-ipc.js` + `PlayniteImport.jsx`), dry-run report, idempotent import with artwork copy, mapping doc, synthetic fixture + real-backup tests, e2e smoke; real backup imported (1805 games, 97.7% coverage, 0 failed) with sampled-game verification. Phase 4 next.
- **2026-12-19 — Phase 4 DONE** — launch core: native / command / Proton (umu-run) / Wine plans, Play/Stop + Launch options UI, play_sessions with heartbeat + crash recovery, full-tree stop (proc snapshot + launch token), unit + e2e tests, real-game evidence (osu!, Bad North Proton, command). Phase 5 next.
- **2026-12-19 — Phase 5 DONE** — unified library importers: schema v3 external_entries, Steam/Heroic(epic+gog)/folder scanners with reuses of launcher-discovery helpers, dedupe/merge rules, rescan Missing flags, steam runner, LibraryImport UI, unit + e2e tests, real Steam import (7 → 1 new + 6 linked). Phase 6 next.
- **2026-12-19 — Phase 6 DONE** — emulation shelf: emulator_profiles v4, ROM scan (9 consoles, 66 games real), emulator runner with profile-resolved args, saves folders, RecompLauncher probe memo; 4 real emulator launches with playtime. Phase 7 next.
- **2026-12-19 — Phase 7 DONE** — MySweetLauncher-services (FastAPI + SQLite cache) on the VPS; client Discover/Guides/Wishlist with prices, ProtonDB, HLTB, offline cache; 5 real searches + 9/9 live price matches; cache HIT logs. Phase 8 next.
- **2026-12-19 — Phase 8 DONE** — Gopeed engine supervisor + vendored filehoster extension, add-download UI (resolve/queue/proxy profiles/test), detect→library pipeline, Proton launch of a downloaded game; Tor/VPN IP proofs; magnet works. Phase 9 (achievements) next.
- **2026-12-19 — Phase 9 DONE** — achievements watcher (`achievements.js` + `achievements-ipc.js`, migration v5), Goldberg/OnlineFix state parsing, keyless Steam schema scrape, hub + detail + toasts, tests + evidence. Then post-Phase 9 **Playnite plugin integration batch** (21 picked extensions): extensions importer (`playnite-extensions.js` — achievements cache 30,306 defs / 1,164 unlocks + icons, HLTB, SystemChecker, Goldberg payload), Steam extras (news/players/reviews/trailers + IGDB stub) via `MySweetLauncher-services`, hover card, MindGame, Year in Review, install verify, related games — `docs/playnite-plugin-integrations.md`.
- **2026-12-19 — Phase 10 DONE** — Home page (hero, continue, recent, favourites, collections, wishlist, deals, trending, Year in Review) + row customizer, 3 live themes (Obsidian/Mythic/Aniki ReMake) with accent + density, theme export/import; services `/api/home/featured` — `docs/home-and-themes.md`.
- **2026-12-19 — Phase 11 DONE** — renderer plugin host + Plugins page (installed/registry/folder install, settings, enable/disable/uninstall), plugin settings storage, API doc `docs/plugins.md`, shipped `plugins/nav-hide`, port shortlist, Playnite bridge memo NO-GO (`docs/playnite-bridge-memo.md`).
- **2026-12-19 — v1.1 owner re-order** — remaining phases run **13 → 15 → 16 → 18 → 14 → 12 → 17** (accounts/monetization deferred until after release pipeline, game-update R&D, hardening and a feature pass; 14-before-12 dependency flagged for confirmation at 14's start). Status board synced (6/7/10/11 DONE).
- **2026-12-19 — Phase 13 DONE** — release pipeline + auto-update (see the phase block + `docs/release-checklist.md`); releases v0.1.0 and v0.1.1 cut by CI; 0.1.0 AppImage self-updated to 0.1.1 in-app. Phase 15 (Game updates R&D) next per owner order.
- **2026-12-19 — Phase 15 DONE** — game-updates R&D memo (`docs/game-updates.md`) + extract-overwrite update prototype (core module, CLI, 5 tests, evidence `phase-15-evidence.txt`). Phase 16 (Upstream sync & hardening) next per owner order.
- **2026-12-20 — Phase 16 DONE** — first clean upstream merge (`f7703356`), security review + hardening (game-updates path traversal fix, security tests), performance review (5k library + bundle 278 MB → 18.1 MB), licence audit + PlayniteAchievements port map. Next per owner order: Phase 18 exploration pass.
- **2026-12-20 — Phase 18 pass 1** — triaged all 88 ideas in `docs/feature-ideas.md` (DONE 25, Phase 14 +6, Phase 12 +4, Phase 17 +2, new candidate Phase 19 Console & handheld mode (3), post-v1 47, DROP 1 Playnite bridge); scopes of 12/14/17 updated; candidate sketch added; current phase line: 12 → 14 → 17 remain, Phase 18 passes repeat at each boundary.
- **2026-12-20 — owner re-order (v1.2):** Phase 14 (Social/Fluxer) deferred; remaining order is **12 → 17**. Phase 14's research was done before the deferral (Fluxer AGPL-3.0, one fluxerd container ~2 CPU / 2 GB RAM / 20 GB disk idle ~550 MB; VPS has only 8.1 GB free → Fluxer would run on the k3s cluster behind VPS edge at social.mysweetpea.cc like media.mysweetpea.cc; Helm chart oci://ghcr.io/fluxerapp/charts/fluxer; OAuth2 + Gateway presence update exist). Current phase = Phase 12.
- **2026-12-20 — Phase 18 pass 2 (vision completion)**: owner marked the vision-gap audit (`docs/vision-gap-audit.md`) — do all except VG-12 (IGDB creds) and VG-16 (web companion). Shipped in commits `37371864` (schema v6: categories, filter presets, logo media, achievement richness, bulk edit, duplicates, launch behaviour — VG-05/06/07/08/13/15), `33242551` (RecompLauncher source VG-01, game-updates IPC+UI VG-02, Goldberg ColdClientLoader VG-14), `68b165a3` (theme depth VG-11, Lutris importer VG-03, Heroic GOG achievements cache VG-04), `362e345b` (onboarding + a11y VG-10, console mode VG-09), plus `scripts/test-vm/` QEMU distro harness. VG-04 full GOG/Ubisoft store sync + any leftover store accounts → Phase 12; Xodus (Xbox on Linux) documented as immature (no library contract). New tests: `tests/visionCompletion.test.cjs`, `tests/recomp.test.cjs`, `tests/gogAchievements.test.cjs`.

- **2026-12-20 — Polish pass 1 (Playnite library parity, foundation)**: new `/library` workspace mirrors the owner's customized Playnite (two-pane: category tree with expanding 2:3 cover grids + zoom slider on the left, details pane on the right with Video / Related games / Activity / Reviews tabs and the Play/Stop + metadata sidebar). Old grid/list view moved to `/library/classic`; `/library/:id` unchanged. `library.explorer()` + `parseCategoryLabel()`; Playnite import backfills `game_categories` for existing libraries (idempotent; dev profile backfilled: 41 categories, 1795 games, counts match the Playnite tree). Details in `docs/playnite-library-parity.md` (reference + polish backlog). Tests: `tests/playniteLibrary.test.cjs`; shell smoke PASS; screenshot check on the real dev library.

- **2026-12-20 — Polish pass 1b (shell)**: left sidebar → top navigation bar (Ascendara-style): labelled primary tabs + icon-only secondary tabs + console button; Home page and its e2e smoke removed (`/` → `/library`); collapse-sidebar setting dropped; e2e selectors moved `.sidebar` → `.topbar`.

- **2026-12-20 — Polish pass 1c (library detail)**: schema v7 game `description` (Playnite Description import + re-import backfill, 1694 in dev DB); Overview/Video tab split; More menu (Edit in place / Open install folder / Delete with inline confirm); `+ Add game` in the Playnite toolbar; Uncategorised explorer row for games without categories; GameForm gains Description + Categories fields.

- **2026-12-20 — Neo-Noir redesign (owner pick from design/mockups/mockups.html)**: new default theme `neonoir` + shell chrome (gradient-hairline top bar, uppercase nav tabs with glowing active underline), Neo-Noir library explorer + detail pane (gradient border, amber Play button, glowing tab underline, amber/ice HLTB, motion: detail enter, cover fade-in, tab content fade, breathing glow, pulsing In-Game dot). Dev profile theme switched to neonoir.

- **2026-12-20 — Library QoL pass**: hover tooltip (name + source), Playnite-style multi-select (Ctrl/Shift+click, Ctrl+A, Esc) with a floating bulk bar (favorite/unfavorite/set status/delete), click-to-focus mode (tree collapses, detail goes full width, ← Library back button), dynamic category vocabulary + 4-step add-game wizard with metadata lookup & suggestions, explorer semantic category merge, edit-dialog State control (Playable/Completed(year,quarter)/Abandoned).

- **2026-12-20 — Library sections + Playtime**: Emulation/Recomps/Translation layers moved inside Library as section tabs (search filters all sections; /emulation redirects to /library/emulation); new Playtime tab next to Achievements with playtimeOverview aggregates (totals, most-played bars, recent sessions).

- **2026-12-20 — Add-game metadata via IGN**: wizard "Find on IGN" lists every matching title with thumbnail, release date + platforms, studio (IGN GraphQL persisted queries through launcher-services /api/ign/*); picking fills developer/publisher/date/description/genres and links the IGN page; fixes the React crash from rendering the Steam price object.

- **2026-12-20 — Wizard v3**: Download Metadata button + premium IGN result rows; success meta card; fields hidden until metadata grabbed; Custom game switch (manual fields, genre/tag chips + custom tags); How-you-play confirmation page pulls SteamDB-style genres/tags/play-style via /api/how-to-play (SteamSpy tags) and drives the game's genres/tags/categories.

- **2026-12-20 — Smart categories + wizard v4**: smartGenreBucket scores curated genre buckets against Steam genres/tags and puts each game in ONE Playable category (override select on Review); Search rename; emoji replaced by lucide glyphs and real store logos (Simple Icons SVGs); blank-click clears selection; right-click context menu (open/edit/favorite/unfavorite/delete, bulk-aware).

- **2026-12-20 — Store Other free text + Version/DLC**: Other store reveals a name field (Store: 📦<name>📦, source=<name>); wizard Basics gains Version + DLC; schema v8 adds games.version/dlc (edit form + detail rows too).

- **2026-12-20 — Wizard v5**: metadata card with banner + release/developer/publisher (inputs removed from Search mode, kept in Custom), Version auto "Latest", Steam DLC checkbox picker (service resolves appdetails dlc ids to names), polished result/DLC lists; fetch no-store.

- **2026-12-20 — Wizard v6**: Version hidden until metadata, real latest Steam build (steamcmd.net buildid) as "Build N", square contain banner (IGN art is 1:1), premium meta card (fact strip, platforms line, IGN/HLTB stat tiles).

- **2026-12-20 — IGN extras ported (Jeshibu 0.6.2 parity)**: player review score tile (UserReviewAnalytics), background gallery saved as game backdrop on create (ObjectImageGallery), company legal-suffix trimming, region passthrough on detail.

- **2026-12-20 — HLTB extras**: HLTB id/URL/cover + All styles / Co-op / Multiplayer times from howlongtobeatpy; HLTB page link on detail bar and Discover fact.

- **2026-12-20 — Wizard v8**: live-service version fallback (VALORANT/League), Riot Games store, artwork picker (metadata thumbnails or custom URLs), source switch preserves metadata.

- **2026-12-20 — Wizard v9**: renaming the search clears the previous metadata result (no stale GoW fields in Custom mode).

- **2026-12-20 — Wizard v10 (BASICS polish)**: lede, icon source cards, search icon + amber/secondary Search, empty-state panel + skeleton, section eyebrows, wizard field styling, Cancel footer, centered modal.

- **2026-12-20 — Wizard v11**: BASICS renamed Game Entry and stripped of helper clutter (no lede copy, empty-state panel, card subtitles, or duplicated heading).

- **2026-12-20 — Hallmark polish (wizard)**: sloplint sweep — sentence-case untracked labels, tokenised colours, :active/:focus-visible states, instant focus rings, reduced-motion, copy without dashes/arrows; stamp + --wz-* tokens.

- **2026-12-20 — Wizard v12 (How you play)**: big question heading, horizontal mode cards with radio dots, unified pill chips with check marks and one amber accent, duplicate Singleplayer tag filtered, stepper checks, nested scroll removed, helper hints removed; Hallmark-clean.

- **2026-12-20 — Wizard v13 (Store + Review)**: 5×2 brand tiles with check badges, helper notes removed; Review summary card + fact tiles + chip rows + bigger artwork tiles with check badges, landscape background thumbs.

- **2026-12-20 — Playnite artwork system**: Icon/Cover/Background artwork rows with a search panel backed by `/api/art/search` (Steam CDN + IGN + web images), shared ArtworkSearch component in wizard Review + Edit game dialog, detail icon.

- **2026-12-20 — Artwork More results + smart category v2**: paginated /api/art/search (page + hasMore, 2x Steam assets, smarter query suffix), More results button; curated weighted tag/genre taxonomy with rank scaling + override learning/bias memory (GoW/Ragnarök/TLOU → Story Rich).

- **2026-12-20 — Artwork resolutions + Scan folder**: per-tile resolution badges + recommended sizes (512×512 / 600×900 / 1920×1080) with server-side dims probing; Playnite-library "Scan folder" bulk import dialog (checklist, select/deselect all, partial import) over a multi-layout folder scanner.

- **2026-12-20 — Run settings + Scan folder in Add game**: wizard source switch gained Scan folder; Edit game gained How to run (runner/exe/args), Installation (folder, Calculate size via msp:library:dirSize, playtime tracking folder/process/none), Scripts (Before start / After start / After exit); schema v9; launch uses install folder as default cwd; folder tracking polls /proc exes after wrapper exit.

- **2026-12-20 — Hallmark + OCR round**: sloplint clean on changed UI; 44 OCR findings addressed (launch slot reservation/stop-during-pre-launch/folder tracking grace, import installDir backfill, script partial updates, UI request tokens, nested ternaries, emulator runner option, docs/ipc.md, new tests; 600 tests pass).

- **2026-12-20 — Wizard source tabs + How to run step**: renamed tabs (Search game / Custom entry), Scan folder embedded inline in step 0 with Add N games footer, Next gated on fetched metadata (custom: name, folder: selection), new How to run step (shared RunFields: runner/exe/args, install folder+size, tracking, scripts) wired into create payload.

- **2026-12-20 — Wizard v2: dup warning, merged Play+Store (multi-store), premium How to run cards, AnkerGames×Ascendara scan**: 4-step wizard; RunFields cards with runner tiles/size chip/tracking control/scripts disclosure; multi-folder scan with free space, Sure/Likely/Possible confidence, per-folder executable picker, library duplicates excluded; 602 tests.
