# Unified library importers (Phase 5)

`electron/modules/core/library-import.js` (pure scanners + merge logic) · `import-ipc.js` (`msp:import:scan|run`) · `src/shell/LibraryImport.jsx` (Library → **Import libraries**). Schema v3 adds `external_entries`.

## Sources

| Source (`source`) | Read from | Entry identity (`external_id`) | Launch config |
|---|---|---|---|
| `steam` | `libraryfolders.vdf` (in `steamapps/` or `config/` of every Steam root) → each library's `steamapps/appmanifest_*.acf` | Steam **appid** | runner `steam`, executable `steam://rungameid/<appid>` |
| `epic` | **Epic Games Launcher (native Linux)** `$XDG_DATA_HOME/com.epicgames.eglv2/installations.jsonl` (latest complete record per `installationId`), plus classic `*.item` manifests under Wine prefixes, plus Heroic's `installed.json` as fallback | Epic AppName (`<namespace>:<itemId>:<artifactId>`) | EGL entry → runner `command`, `xdg-open com.epicgames.launcher://apps/<AppName>?action=launch&silent=true`; Heroic fallback keeps `.exe` → `proton` / `.sh` → `native` |
| `gog` | `~/.config/heroic/gog_store/installed.json` (`installed[]`) | GOG appName | `platform === "linux"` or `.sh` → `native`, else `proton` |
| `folder` | user-added roots (settings `mspImportFolders`), one sub-folder = one game | install path | `.exe` → `proton`, else `native` |

Steam roots: `~/.steam/steam`, `~/.steam/root`, `$XDG_DATA_HOME/Steam`, `~/.local/share/Steam`, flatpak Steam. Per-library VDFs add more libraries.

**Steam filters** (same rules as the fork's launcher discovery, reused): skip `appid 228980` (Steamworks Common Redistributables), support titles (`Steam Linux Runtime`, `Proton …`, `Steamworks … Redistributables`, soundtracks/artbooks/dedicated servers, DLC/tool type) and anything whose `StateFlags` lacks the installed bit (`& 4`). `SizeOnDisk` → `size_bytes`, `LastPlayed` (unix) → `last_played` (ISO). A manifest whose `common/<installdir>` is missing is still listed with `installed = 0`.

**Heroic**: per-game `winePrefix` from `~/.config/heroic/config.json` → `games[app].winePrefix`; if absent, `~/Games/Heroic/Prefixes/<app>` is used when that folder exists, else the launcher default prefix. DLC entries are skipped. A missing `installed.json` produces a warning, not an error. `scanSource("epic")` merges official EGL entries with Heroic Epic entries (official wins on the same AppName).

**Epic Games Launcher (EGL v2)**: reads the JSON-lines journal `~/.local/share/com.epicgames.eglv2/installations.jsonl`. The journal is append-only; keep the last complete record per AppName (so a reinstall with a new `installationId` replaces the old one), include only `complete === true` records whose `dir` still exists, and build `AppName` as `<namespace>:<itemId>:<artifactId>`. Classic manifests produce a Proton launch config from the mapped Windows executable (backslash paths are normalized; the manifest's Wine prefix is reused) — they belong to a Wine prefix, so they do not use the Linux EGL deep link; a manifest whose folder cannot be found warns instead of disappearing silently.

Classic Playnite-style manifests at `~/.wine/drive_c/ProgramData/Epic/EpicGamesLauncher/Data/Manifests/*.item` (or directories listed in `MSP_EPIC_MANIFEST_DIRS`, split by `path.delimiter`) are also read (`bIsIncompleteInstall` skipped; `C:/…` install paths are resolved under that manifest's `drive_c` with traversal rejected). EGL owns its installs: an entry with no launch config gets the journal's `dir` and the deep-link launch config (an entry moved to a missing folder is repointed too); a hand-tuned config is left untouched, and an existing Epic deep link keeps any user edits. When Epic republishes a title under a new AppName the deep link's app path is updated (query args/env preserved verbatim) and the superseded Epic link row is dropped so the game stays installed; a corrupt EGL journal or Heroic `installed.json` prevents Epic rows from being flagged missing.

**Folder scan**: direct child folders of each root (hidden dirs ignored), then a bounded BFS (≤ 4 levels, ≤ 400 entries) for `.exe` / `.sh` / `.AppImage` / `.x86_64`, rejecting the fork's `NON_GAME_EXECUTABLE` + `HELPER` patterns (unins/setup/redist/crash handler/launcher/anticheat…), scoring name similarity with the folder name, then shallow depth. No candidate → skipped with a warning. ROM folders stay in Phase 6.

## external_entries (schema v3) and dedupe / merge

```sql
external_entries(id, game_id, source, external_id, install_path, installed,
                 size_bytes, last_played, executable, first_seen_at, last_seen_at,
                 UNIQUE(source, external_id))
```

For each scanned entry:

1. **existing** — a row with the same `(source, external_id)` exists → update path/size/last played/executable/last_seen, keep the game.
2. **linked** — no row yet, but a game already exists:
   - whose launch config `working_dir` equals the install path, or `executable` is the path or inside it (path match wins), or
   - whose name equals the entry name (case/space-insensitive; preferring the same `source`) → a new `external_entries` row points at that game. Merge fills only missing fields: `games.source` if empty, a `launchConfig` if there is none (or its executable is empty), `last_played_at` if empty. Existing values are never overwritten.
3. **new** — create the game (`source` = Steam / Epic Games / GOG / Folder scan) with the launch config from the table above.

Name matching never merges a Steam entry into a Playnite game that happens to be spelled differently — only exact (normalized) name equality or path containment.

## Rescan

- Idempotent: re-importing the same entries yields `imported 0`, `existing = total`.
- **Missing, never silently removed**: entries of the scanned sources that were `installed = 1` and did not appear in the scan are flagged `installed = 0`. The game stays in the library and shows a **Missing** badge (grid/list) and a "Install location missing — last seen …" banner on the detail page. When the entry reappears the flag clears.
- A folder game that moves (same name, new path) links to the existing game and flags the old path missing — no duplicate.
- A source whose data was unreadable (e.g. Steam not installed, Heroic config missing) contributes no scanned sources, so it flags nothing.

## UI (opt-in)

Library → **Import libraries** → four cards (Steam / Epic Games / Heroic (Epic + GOG) / Folder scan). Each card: **Scan** (dry run: `N found · A new · B linked to existing · C already imported [· D will be flagged missing]`, names of new/linked/missing, warnings) and **Import** (summary line + warnings). Folder scan keeps its root list in `mspImportFolders` (typed path + Add, Browse…, Remove). Nothing runs until Scan/Import is clicked.

Detail page shows **Imported from** (`source · externalId`) for imported games.

## Steam playtime caveat

The `steam` runner opens `steam://rungameid/<appid>` (via `steam` or `xdg-open`) and returns immediately — Steam owns the game process, so play sessions for Steam titles are 0 s and the play count is +1 per launch. Real Steam playtime needs a Steam process watcher (future phase).

## Evidence (owner's machine, 2026-12-19)

- **Real Steam import into the owner's profile**: 7 found → **1 new** (Deadlock) + **6 linked** to Playnite-imported games (Brawlhalla, Bulb Boy, Call of Duty: Black Ops III, Counter-Strike 2, Diplomacy is Not an Option: Shareware, THE FINALS). Games 1,805 → 1,806; rescan preview: 0 new / 7 already imported. Steam manifest count verified against the 16 appmanifests: 9 support/runtime manifests filtered, 7 games (`StateFlags & 4`). `docs/evidence/phase-5-steam-import.txt`, `phase-5-ui.txt`, screenshots `phase-5-*.png`.
- **Heroic**: Epic and GOG `installed.json` are both empty on this PC (logged in, nothing installed) → 0 entries imported; covered by unit tests + the Playwright smoke with fixture Heroic configs (Epic proton launch config; GOG-Linux native launch recorded playtime).
- **Folder scan** dry run on `/mnt/games/drmfree`: 46 entries → 29 new, 17 linked, 1 skipped (AnkerGames — no executable). Not imported into the owner's library (left for an explicit click).
- Tests: `tests/libraryImport.test.cjs` (10) + `tests/e2e/import-smoke.mjs` (fixture HOME: all three sources, idempotent rescan, Missing flag + restore, imported GOG-Linux game launched).
