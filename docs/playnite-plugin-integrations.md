# Playnite plugin integrations (post-Phase 9 batch, 2026-12-19)

The owner picked 21 of the 45 extensions installed in the Playnite backup for integration.
This is what landed where, and what had nothing portable in the backup.

## Data imported from `ExtensionsData/` (new importer)

`electron/modules/core/playnite-extensions.js` (pure, tested in `tests/playniteExtensions.test.cjs`)
plus IPC `msp:playnite:scanExtensions` / `msp:playnite:importExtensions` and a section in the
**Import from Playnite** dialog (Library → Import from Playnite → "Scan extensions data" /
"Import extensions data"). The user picks the Playnite appdata folder (the one containing
`library/games.db` + `ExtensionsData/`). Read-only on the backup; idempotent; runs in one
SQLite transaction.

| Plugin | Backup data | Imported as |
|---|---|---|
| **24 Playnite Achievements** (Justin Delano) | `e6aad2c9-…-5f7b/achievement_cache.db` (1.5 GB with icons): 1,263 games, 30,306 definitions, 1,164 unlocked rows for 6 providers (Steam 914, Epic 208, Xbox 25, Manual 15, Xenia 2, RPCS3) | Rows in `achievements` joined by `PlayniteGameId` → `games.id` (all 642 games present in the library matched). `GlobalPercentUnlocked` → `rarity`, `Hidden` → `hidden`, `Points` → `points`; unlocked rows → `unlocked_at` (epoch from `UnlockTimeUtc`, seconds precision, missing time → import time) + `unlock_source='playnite'`. **Unlocked icons** are copied from `icon_cache/<guid>/128/<api>.png` to `<data>/achievement-icons/<gameId>/<api>.png` and served via `msp-artwork://ach/<gameId>/<api>.png` (locked icons are not copied — 1.1 GB; live Steam metadata fills those for Steam titles). |
| **13 HowLongToBeat** (Lacro59) | `e08cd51f-…/HltbUserStats.json` | kv `hltbUserStats` `{login, titles:[{name, currentSeconds, timeToBeatSeconds, remainingSeconds, statuses…}]}` → library detail section "HowLongToBeat (your tracking)" (name match, tolerant of punctuation/case). |
| **14 SystemChecker** (Lacro59) | `e248b230-…/Configurations.json`, `CpuDataList.json` (6,041 rows), `VideoCardDataList.json` (2,864 rows), `SystemChecker/<playniteId>.json` (123 non-empty) | kv `systemProfile` (machine name, OS, CPU, GPU, RAM, display, benchmark row match) → Settings → "This PC (Playnite SystemChecker)" card; kv `systemRequirements:<gameId>` → library detail "System requirements" section (Minimum / Recommended CPU, GPU, RAM, storage + your PC's benchmark ranks). |
| **25 Steam Emu Utility** (TuruSudiro) | `a237961d-…/Goldberg/` (12 files, 44.5 MB: ColdClientLoader + Goldberg DLLs) | Copied to `<data>/goldberg/` (runtime payload). Full GreenLuma/Goldberg launch integration is **not** wired to the launch runner yet; the payload + `ColdClientLoader.ini` are in place for it (see docs/achievements.md for the existing emulator achievement watcher). |

## Live features (keyless services + client)

Services (`MySweetLauncher-services`): new `GET /api/game/{appid}/extras` (cached, ETag) with
- **11 Steam News and Players Viewer** → `providers.steam_news` (ISteamNews v2) + `providers.steam_players` (GetNumberOfCurrentPlayers)
- **10 Steam Reviews Viewer** → `providers.steam_reviews`: the old `store.steampowered.com/appreviews/<appid>?json=1` endpoint now 302s (tested from VPS **and** the PC), so the summary comes from the store page (`game_review_summary` + tooltip percentages) and the review cards are parsed from `steamcommunity.com/app/<appid>/reviews/?browsefilter=toprated`
- **12 Steam Trailers** → `providers.steam_trailers` (appdetails `movies` — modern shape is `dash_*`/`hls_h264` only, no mp4); the client plays them with **hls.js** (lazy dynamic import) in a modal
- **7 IGDB metadata provider** → `providers.igdb_game` (Twitch client-credentials OAuth + `api.igdb.com/v4/games` query: summary, rating, genres, franchises, similar games). **Unconfigured by default** — set `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` in the services environment (`/opt/launcher-services/.env` / docker-compose env); until then `sources.igdb = "unconfigured"`.
- **21 YouTube Game Search** → library detail "YouTube" button → `shell.openExternal("https://www.youtube.com/results?search_query=<name> trailer")` via `msp:app:openExternal` (https only).
- **30 Game Relations** → `library.relatedGames(db, id)` (`msp:library:related`): in-library games sharing series → developer → publisher (offline; 757 games have a series, e.g. Call of Duty 18). Rendered as "Related games" cards on the detail page. (Backup itself had no relation data — the plugin stored only config.)

Client (`src/shell/steamExtras.jsx`): `SteamExtras({appid})` renders players-in-game, trailers
(thumbnail row → hls.js modal), reviews and news; used on the library detail ("Steam live") when
the game has a Steam link (1,567 of 1,825 library games carry a `/app/<id>` link) and on the
Discover detail page.

## Library UX ports (client + small main-process helpers)

| Plugin | Port |
|---|---|
| **31 GameHoverDetails** | Library grid/list hover card (`#lib-hover`, fixed-position, pointer-events none): cover, platform, status, rating, playtime, play count, last played, release date, favourite/missing flags. |
| **36 MindGame — Find a game to play** | Library header "Pick for me" → modal: pool from the current library view, filter Unplayed/Played/Anything + favourites only, random pick, "Pick another", "Open details". |
| **37 Year In Review** (SparrowBrain) | Home page card: `library.yearReview(db, year)` aggregates `play_sessions` (total time, games played, active days, monthly histogram, top 5), achievements unlocked that year and games added; year navigation (2026 ← →). |
| **39 Installation Status Updater** | Library header "Check installed files" → `library.verifyInstallations(db)`: re-checks every file-based launch executable (not Steam/emulator/command-runner entries, whose executables may live on PATH) and every imported `install_path`, updates `external_entries.installed`, and reports `Checked N launch paths · M missing: … · K import status flags updated`. |

## Already covered / nothing to port

| Plugin | Verdict |
|---|---|
| **1 Steam library integration**, **2 Epic Store library integration** | Already Phase 5 importers (Steam VDF + Heroic Epic/GOG). |
| **34 PlayState** | `PlayState.txt` is empty; the plugin is a Discord-RPC/play-state helper (Windows notifications). Skipped — no local feature or data. |
| **29 Game Scrobbler** | Backup holds only cloud-sync hashes for gamescrobbler.com (web dashboard service). Our Phase 4 play sessions already record the same local play log; no cloud account integration. |
| **28 PlayerActivities** | `FriendsData.json` has 0 friends recorded — nothing to import; friend feeds belong to the Phase 14 social work (Fluxer). |
| **43 Aniki Helper** | ExtensionsData has only empty asset folders + monthly play-count JSON; the theme itself lives in `Themes/` (Mythic, Aniki_ReMake) and is Phase 10 theme reference material. |

## Evidence (real backup, copy of the real 1,825-game DB)

`docs/evidence/phase-pnext-evidence.txt` + `pnext-01…11-*.png`:
- scan: `Playnite Achievements: 1263 library games · 30306 definitions · 1164 unlocked · providers Epic, Manual, RPCS3, Steam, Xbox, Xenia` · HLTB 9 titles · SystemChecker `SWEET-PEAS-DESK — Ryzen 7 9700X / RTX 4070 Ti SUPER · 123 games with requirements (123 in library)` · Goldberg 12 files 44.5 MB
- import in **4 s**: 30,306 definitions · 1,164 new unlocks · 1,164 icons · 9 HLTB titles · 123 requirements · 12 Goldberg files
- hub: 1,164 unlocked / 30,306 tracked / 642 games; ELDEN RING 42/42 100 % with local icons and real unlock dates (Aug 2022 – Aug 2023)
- Steam extras live on ELDEN RING: 29,052 players in-game, 6 trailers, trailer modal playing (`readyState 4`, 1280 px, blob from hls.js), news + reviews
- RDR2: requirements sections + this PC (`CPU rank 424 / 6041, mark 36929`, `GPU rank 39 / 2864`), Settings "This PC" card
- Call of Duty: Black Ops → 8 related games (series); hover card; MindGame pool 1,618; verify → `Checked 358 launch paths · 358 missing…` (Playnite's old Windows paths, honest)
- Year in Review 2026: 34 achievements unlocked, 455 games added
- zero console/page errors

Tests: 545 unit (544 pass, 1 skip), 10 e2e smokes (`plugins-smoke.mjs` added — offline, mock extras service).

## Limits

- IGDB needs Twitch API credentials (`IGDB_CLIENT_ID`/`IGDB_CLIENT_SECRET`) on the services host; until then the IGDB block stays hidden (`sources.igdb="unconfigured"`).
- Goldberg payload is imported but no `goldberg` launch runner exists yet (ColdClientLoader path not wired).
- Imported unlocked icons are 128 px PNGs from the Playnite cache; locked icons for non-Steam providers show the ★ placeholder until live metadata is fetched.
- Playnite Achievement tiers/categories (`Rarity` string, `Category`, `TrophyType`, `ProgressMax`) are not stored — the achievements table only has `rarity` (percent), `hidden`, `points`.
