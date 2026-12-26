# Playnite backup audit — MySweetLauncher design source of truth

**Date:** 2026-12-19 · **Phase:** 0 · **Source:** `/mnt/software/misc/playnite-backup-20261022/` (read-only — nothing in the backup was modified)
**Why this exists:** the owner's customised Playnite install is the reference for what "right" looks like. This audit records what is in the backup, what each piece does, and where (or whether) it lands in MySweetLauncher.

## Snapshot (measured 2026-12-19)

| Path | Size | What it is |
|---|---:|---|
| `library/` | 1.62 GB | LiteDB v5 databases + `files/` media |
| `library/games.db` | 12.3 MB | LiteDB `Game` collection — the library |
| `library/files/` | 1.60 GB | 1,716 per-game media folders (covers/backgrounds) |
| `library/*.db` (other) | small | platforms, genres, tags, features, series, companies, completionstatuses, ageratings, regions, categories, sources, emulators, scanners, tools, filterpresets, importexclusions |
| `ExtraMetadata/` | 162 MB | 1,846 per-game folders — logos, music, manual metadata overrides |
| `Extensions/` | 472 MB | 45 extensions |
| `ExtensionsData/` | 1.73 GB | plugin state/caches (PlayniteAchievements ≈ 1.47 GB dominates) |
| `Themes/` | 455 MB | Desktop: **Mythic**; Fullscreen: **Aniki_ReMake** (active), RePS5, PS5ish, PS4Like |
| `config.json` | 19 KB, 169 keys | Playnite desktop settings (theme, grid layout, tray, startup…) |
| `fullscreenConfig.json` | 1.7 KB | fullscreen layout (theme Aniki_ReMake, 2 rows × 9 columns, controller support on) |
| `JITProfiles/` | 151 KB | desktop + fullscreen JIT profiles |
| `Backup/` | 24 KB | copies of the three config JSONs |
| `playnite-appdata-2026-11-15/` | 8.9 GB | full appdata copy (same content + `cache/` + logs) — archive only |

### Library size

**≈ 1,800 games.** Evidence from a byte-level scan of `games.db` (LiteDB BSON; exact count needs the Phase 3 LiteDB reader):
- `Playtime` field present **1,804** times · `IsInstalled` field **1,799** times
- **1,816** distinct game GUIDs (BSON `_id` UUIDs)
- **1,846** `ExtraMetadata/games/` folders · **1,716** `library/files/` media folders
- Sample titles seen: Fortnite, Chivalry 2

### Playnite settings worth keeping (from `config.json`)

| Setting | Value |
|---|---|
| Desktop theme | Mythic (`Mythic_e231056c-…`) |
| Fullscreen theme | Aniki_ReMake (active in `fullscreenConfig.json`) |
| Grid | GridItemWidth 159, ratio 3:4, spacing 8, hide names under covers, darken window backgrounds |
| Startup | StartOnBoot on, tray enabled, close-to-tray on |
| Behaviour | AfterLaunch=1, AfterGameClose=2, DiscordPresence off |
| Font | Trebuchet MS 14 |
| Filter presets | **All**, **Recently Played**, **Most Played**, **singleplayer**, **multiplayer** |
| Playtime | days format off |
| Auto-backup | off |

## Extensions (45) — what each is, where it lands

Legend: **P#** = MySweetLauncher phase · **idea** = `docs/feature-ideas.md` · **skip** = not worth porting.

### Library integrations (→ P5)
| Extension | Notes |
|---|---|
| Steam library integration (built-in) | Steam importer → P5 |
| Epic Store library integration (built-in) | Epic importer (with Heroic) → P5 |
| EA app library (Origin, built-in) | optional in P5 |
| Ubisoft Connect library integration (built-in) | optional in P5 |
| Xbox library integration (built-in) | optional; Xbox on Linux is limited |
| Riot Games Library | skip v1 |

### Metadata & media (→ P3 / P7)
| Extension | Notes |
|---|---|
| IGDB metadata provider (built-in) | primary metadata source → P7 |
| IGN Metadata Provider | optional second provider → P7 |
| Universal Steam Metadata | Steam appdetails provider → P7 |
| Extra Metadata Loader | reads `ExtraMetadata/games/*`; manual overrides → P3 import + P7 editor |
| Metadata Utilities | bulk metadata tools → P7/P11 candidate |
| MetadataImageOptimizer | image optimisation → skip v1 |
| Description Fixer | description cleanup → skip |
| Company Companion | company info metadata → optional |
| Steam Reviews Viewer | Steam reviews (`reviewsDatabase.db` cached) → P7 candidate |
| NewsViewer — Steam News and Players Viewer | Steam news + player counts → P7 candidate |
| Steam Trailers | trailer links → P7/P10 (we already plan trailer previews) |
| Steam Search | in-app Steam search → minor, skip |
| YouTube Game Search | YouTube search helper → idea |
| HowLongToBeat | HLTB times + user stats → P7 |
| SystemChecker | hardware vs game requirements (has CPU/GPU lists) → P10 idea / P11 candidate |
| Playnite Web | web UI/remote API for Playnite → idea (web companion) |
| Nexus Mods checker | mod-update checker → idea |

### Library tools & UX (§P2 / P10 / P11)
| Extension | Notes |
|---|---|
| LibraryManagement | bulk edit, duplicates, tag tools, filters — the big one → **P11 port shortlist** |
| Game Relations | related games (series/DLC) → P2 relation data + P10 |
| GameActivity | play-session activity tracking → P2 play sessions / P10 stats |
| PlayerActivities | friend activity feed/profiles → P14 social reference |
| Playnite Achievements | achievement metadata/progress → **P9 port** |
| Steam Emu Utility | Goldberg/steam_emu config manager (46.6 MB data) → **P9 watcher / P11 port** |
| ThemeModifier | per-element theme overrides → P10 |
| Theme Options | theme helpers → P10 |
| Aniki Helper | companion for Aniki_ReMake fullscreen theme (48.9 MB assets) → P10 reference |
| Game Scrobbler | play scrobbling/tracking → skip/idea |
| GameHoverDetails | hover cards → UI nicety |
| Game Media Tools | PowerShell media helper module → skip/idea |
| Mo Data | minor plugin (Wi-Fi/notification helpers) → skip |
| PlayState | play-state/start-page helper (UWP notifications) → skip/idea |
| Cooperative Modes Importer | imports co-op mode metadata/tags → P10 idea |
| MindGame — Find a game to play | "what should I play" picker → idea (backlog picker) |
| Year In Review | stats recap page → P10 idea |
| Playnite Sounds Mod | UI sound effects → P10 idea |
| Installation Status Updater | updates installed status → covered by P2/P5 |
| Install Button | install button affordance → covered by our UI |
| ThemesDetailsViewToGridViewConverter | theme view converter → skip |
| SkipUacTask | Windows elevation helper → skip |

## ExtensionsData — worth reading (fixtures / porting references)

| Folder | Size | Contents / use |
|---|---:|---|
| `e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7b/` | 1.47 GB | **PlayniteAchievements** cache: `achievement_cache.db` (+WAL), `icon_cache`, per-platform dirs (xbox, gog, xenia), `game_custom_data.db`, migration backups → P9 fixtures |
| `e6aad2c9-6e06-4d8d-ac55-ac3b252b5f7c/` | 374 KB | second PlayniteAchievements data set (smaller, another profile/plugin id variant) |
| `cebe6d32-8c46-4459-b993-5a5189d60788/SuccessStory` | 10.4 MB | SuccessStory achievement plugin data → reference |
| `a237961d-d688-4be9-9576-fb635547f854/Goldberg` | 46.6 MB | SteamEmuUtility Goldberg configs → P8/P9/P11 |
| `e08cd51f-9c9a-4ee3-a094-fde03b55492f/` | 2.39 MB | HowLongToBeat: `HltbUserStats.json`, page cache, `.dat`, aliases → P7 fixtures |
| `705fdbca-e1fc-4004-b839-1d040b8b4429/` | 21 MB | ExtraMetadataLoader Steam appdetails JSON cache → P7 fixtures |
| `ca24e37a-76d9-49bf-89ab-d3cba4a54bd1/` | 3.67 MB | Review Viewer `reviewsDatabase.db` → P7 reviews source |
| `e248b230-6edf-41ea-a3c3-7861fa267263/` | 8.6 MB | SystemChecker CPU/GPU data lists |
| `96a983a3-3f13-4dce-a474-4052b718bb52/` | 48.9 MB | AnikiHelper: splash screens, packs, video center, cache |
| `3dbe2ee4-d6c9-4c09-b377-7a086369603e/` | 118 KB | PlayerActivities FriendsData |
| `3afdd02b-db6c-4b60-8faa-2971d6dfad2a/` | 50 MB | BackgroundChanger images (plugin id elsewhere) |
| `afbb1a0d-04a1-4d0c-9afa-c6e42ca855b4/` | 2.3 MB | SaveSession snapshots (save-state plugin) |
| `StoresData/` | 39 MB | Steam/Epic account caches (`Steam_User.dat`, `Epic_Token.dat`, xsts/login) — **sensitive: never copy into the repo** |

## What we take from this audit

1. **Phase 3 (Playnite import)**: `library/*.db` LiteDB files, `ExtraMetadata/games/` overrides, `config.json` prefs (subset), the five filter presets.
2. **Phase 7 (Discover/detail)**: HLTB, Steam reviews/news, Steam appdetails, IGN/IGDB, sysreq check, trailers — the audit lists the exact plugins the owner already used.
3. **Phase 9 (Achievements)**: PlayniteAchievements (1.47 GB of cached data as fixtures), SuccessStory, SteamEmuUtility/Goldberg.
4. **Phase 10 (Home/themes)**: Mythic desktop + Aniki_ReMake fullscreen visual reference; config values (grid size, cover ratio, blur/darken background, tray/startup) as defaults inspiration.
5. **Phase 11 (plugins)**: port shortlist — LibraryManagement, SystemChecker, SteamEmuUtility, GameActivity/PlayerActivities, ThemeModifier/Theme Options.
6. **Ideas list**: MindGame picker, Year In Review, Playnite Web, Sounds, Co-op modes importer, Nexus mods checker, YouTube search.

## Cautions

- Backup is **read-only** — importers must never write into it (tests assert).
- `StoresData/` and auth caches contain personal tokens — do not commit, do not log.
- `playnite-appdata-2026-11-15/` is an archive copy of the same data (8.9 GB); import from the root-level folders.
- Exact library count and full field extraction wait on the LiteDB reader (Phase 3).
