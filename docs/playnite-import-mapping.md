# Playnite → MySweetLauncher import mapping

**Phase 3** · implemented in `electron/modules/core/playnite-backup.js` (mapping + scan + import), `electron/modules/core/playnite-ipc.js` (IPC), `src/shell/PlayniteImport.jsx` (UI).
Reading the database files goes through the fork's existing `electron/modules/library/litedb-reader.js` (LiteDB v4 / datafile v7 — Playnite uses LiteDB 4.1.4).

## Inputs

A Playnite data folder, read-only:

| File | Used for |
|---|---|
| `library/games.db` | `Game` documents (one per game) |
| `library/platforms.db` | platform names |
| `library/genres.db`, `tags.db`, `features.db`, `series.db`, `companies.db` | lookup names for the GUID arrays on each game |
| `library/sources.db` | library source name (Steam, Epic Games, …) |
| `library/files/<gameId>/<guid>.<ext>` | cover / background / icon files (COPIED into our artwork cache) |
| `ExtraMetadata/games/<gameId>/Logo.png` | counted in the report, not imported (no logo media kind yet) |

Nothing in the backup is ever written: the importer only reads, artwork is copied.

## Identity & idempotency

The Playnite game GUID (`_id`) becomes the MySweetLauncher `games.id`. A re-run skips every id that already exists, so importing twice never duplicates a game. `library.createGame` accepts an explicit UUID for this.

## Field mapping

| Playnite field | MySweetLauncher target | Rule |
|---|---|---|
| `_id` | `games.id` | GUID kept (idempotency key) |
| `Name` | `games.name` | trimmed |
| `SortingName` | `games.sort_name` | falls back to `lower(Name)` |
| `Playtime` | `games.playtime_seconds` | Playnite stores seconds |
| `PlayCount` | `games.play_count` | |
| `LastActivity` | `games.last_played_at` | ISO timestamp |
| `Added` / `Modified` | `games.created_at` / `games.updated_at` | ISO timestamps (restored after artwork writes) |
| `CompletionStatus.Name` | `completion_statuses.name` (+ `games.completion_status_id`) | find-or-create by name (`Played`, `Playing`, `Not Played`, `Completed`, `Abandoned`, …) |
| `UserScore` then `CommunityScore` | `games.rating` | 0–100 score ÷ 20 → 0–5 (UserScore wins; 1 game has UserScore, 1,575 have CommunityScore) |
| `Favorite`, `Hidden` | `games.favorite`, `games.hidden` | |
| `Notes` | `games.notes` | 1 game has notes |
| `ReleaseDate` | `games.release_date` | `YYYY-M-D` padded to `YYYY-MM-DD`; invalid calendar dates left empty (warned) |
| `PlatformIds` | `platforms` (+ `games.platform_id`) | **single FK**: `PC (Windows)` preferred, otherwise the first resolvable platform |
| `DeveloperIds` / `PublisherIds` | `companies` (+ `developer_id` / `publisher_id`) | single FK: first resolvable id (extras warned) |
| `SeriesIds` | `series` (+ `games.series_id`) | single FK: first |
| `GenreIds` / `TagIds` / `FeatureIds` | `game_genres` / `game_tags` / `game_features` | all ids; missing lookup records are skipped + warned |
| `Links[] {Name, Url}` | `game_links` | kind inferred from the URL/name (store / community / wiki / database / official / other); non-http(s) skipped |
| `SourceId` | `games.source` | name from `sources.db`; unknown ids skipped + warned |
| `CoverImage` / `BackgroundImage` / `Icon` | `media` + `artwork/<gameId>/<kind>.<ext>` | file copied from `library/files/…`; extension sniffed from the bytes (PNG/JPEG/WebP/GIF/ICO) |
| `InstallDirectory` | `launch_configs.working_dir` | Playnite placeholder paths (`{EmulatorDir}`, `{InstallDir}`) are skipped + warned |
| `GameActions[IsPlayAction]` | `launch_configs.runner/executable/args` | `File` → runner `native`, `executable`/`args` from the action; `Emulator` → runner `emulator` (executable stays empty — emulator profiles are Phase 6) |

### Not imported (report lists them with counts)

Playnite fields with no target in the v2 schema: `Description` (synopsis — Phase 7),
`CriticScore`, `InstallSize`, `CategoryIds`, `AgeRatingIds`, `RegionIds`, `Roms` (Phase 6),
`GameId` + `PluginId`, `PreScript` / `PostScript` / `GameStartedScript` (Phase 4), and the
`ExtraMetadata` `Logo.png` files. `Description` and the metadata fields return with Phase 7.

### Known single-value limits

Phase 2's schema has one platform/developer/publisher/series per game; Playnite stores arrays.
The first (or `PC (Windows)`) value is kept and the report counts the games that had extras
(real backup: 40 platforms, 197 developers, 164 publishers, 22 series). Multi-value junctions
can come later if wanted.

## Real backup dry-run (2026-12-19)

`/mnt/software/misc/playnite-backup-20261022` — 1,805 games, 0 unreadable, core-field coverage 97.71%:

| Field | In backup | Imported |
|---|---:|---:|
| Name | 1805 | 1805 |
| Sort name | 346 | 1805 (derived) |
| Platform | 1792 | 1792 |
| Completion status | 1805 | 1805 |
| Rating (user/community score) | 1575 | 1575 |
| Favorite / Hidden | 1805 | 1805 |
| Playtime / Play count | 1805 | 1805 |
| Release date | 1680 | 1651 (29 unparseable) |
| Genres | 1642 | 1557 (743 stale genre ids skipped) |
| Tags | 1805 | 1805 |
| Features | 1772 | 1772 |
| Developer / Publisher | 1657 / 1655 | 1657 / 1655 |
| Series | 757 | 757 |
| Links | 1708 | 1708 |
| Source | 1805 | 1542 (263 unknown source ids) |
| Notes | 1 | 1 |
| Cover / Background / Icon | 1706 / 1648 / 1567 | 1706 / 1648 / 1567 |
| Install directory | 557 | 362 (195 template paths skipped) |
| Play executable | 588 | 358 (227 emulator actions) |
