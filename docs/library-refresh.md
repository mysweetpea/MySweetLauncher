# Library refresh, metadata search, folder-scan data prompt

## Refresh library (Playnite-style)

`src/shell/launchers.mjs` → `refreshLibrary()` backs the Library header **Refresh** button. One click runs, in order:

1. `syncEnabledLaunchers()` — scans every enabled launcher from Settings:
   - Steam (`appmanifest_*.acf`), Epic Games (`com.epicgames.eglv2/installations.jsonl` + classic `.item` + Heroic fallback), GOG (Heroic).
   - New games are imported; existing games are linked by source id, install path or exact name; disappeared launcher entries are flagged Missing.
2. `library.verifyInstall()` — one filesystem check across the library (covers folder-scan entries and anything the launcher sync did not touch).
3. `library.measureSizes({ force: true })` — re-runs batched `du -sk` for every install folder, so updates change the size and an uninstalled (`0`-size) folder reports 0. A folder `du` could not finish keeps its previous value, and a missing path on an unmounted `/mnt` / `/media` volume (mountpoint not in `/proc/self/mountinfo`) is treated as unreadable rather than uninstalled.
4. `runMetadataEnrichment()` — integrates newly imported entries (metadata + missing auto-artwork, one pass per entry; settled entries are not re-checked on a timer). If another enrichment pass is busy, refresh waits briefly (30 seconds), then runs its own pass; if it is still busy it returns `metadataPending: true` and the progress line says "Library refreshed; metadata is still running" (not an error).

Progress is reported through the integration task `library-refresh` (4 steps). Step failures (including per-launcher `error` outcomes, metadata passes with `failed > 0` or `stopped` without failures) are collected in `result.errors`; the Refresh button shows the cleaned issues under the header (`pnl-refresh-error`) and ends the progress line with "Finished with N issues". The button stays disabled with "Refreshing…" until finished, then reloads from `msp:library-changed`. Moving to another section or opening a detail clears the banner. Unmounting aborts the refresh (`AbortSignal`): waits end immediately and long IPC calls (launcher scan, install verify, size measurement) are no longer awaited, though the main process finishes its own work. Launcher imports already dispatch their own `msp:library-changed`, so refresh only dispatches again for its own verify/size changes.

## Metadata search (replaces the Steam-only match in Edit game)

- Edit game → **Metadata** strip → **Search metadata** opens `MetadataMatch.jsx` (IGN search; no Steam page required).
- Picking a result fetches the IGN detail and Steam how-to-play data, then `applyMetadataPick()` (`src/shell/metadataMatch.mjs`) **replaces** the metadata fields: name, description, developer, publisher, release date, genres, tags, version, DLC and IGN/Steam links. Store, play-style categories, launch config and manual artwork are kept.
- Missing or auto-derived artwork is fetched again for the picked game.
- The Achievements tab still uses the Steam-specific matcher because achievements require a Steam app id.

## Folder-scan game-data prompt

When importing selected games via **Add game → Scan folder**, `importScanned()` waits for the row data lookups, then opens **Game data detected** (`fscan-data-notice`) if any selected game has saves/prefixes from Ascendara, Lutris, Heroic, Steam or an earlier MySweetLauncher prefix. The dialog lists each detected game with a `Copy from … (size)` / `Start fresh` picker (same state as the per-row Game data picker). **Add N games** confirms; **Back** closes the dialog without importing so the row picker can still be edited. A row already set to Start fresh bypasses the dialog for that game.

## Automatic artwork

- `msp:library:steamAssets` resolves Steam's hashed `store_item_assets` URLs through the keyless `IStoreBrowseService/GetItems/v1` endpoint (12 h cache). Newer app ids such as 007 First Light (3768760) have no legacy `cdn.cloudflare.steamstatic.com/steam/apps/<id>/page_bg_generated_v6b.jpg` file.
- `fetchArtworkForKind()` (`enrich.mjs`) and the Add-game wizard's `applyDefaultArt()` use those URLs first for cover, 16:9 background and icon; the legacy CDN names remain as fallback.
- `ARTWORK_POLICY_VERSION` is 6; older marks revalidate artwork, refresh a missing-provenance Steam background once, and keep failed background refreshes retryable (30 min backoff). Steam background order is raw page background → official `library_hero_2x`/`library_hero` → `page_bg_generated_v6b` last; generated fills are rejected as existing art unless chosen under policy 6.
- Editing artwork in the detail page now reloads both the detail and the parent library (`PlayniteDetail.onArtworkChanged` → `onChanged`), so hub hero, collection banner/aura and tile artwork stop serving the stale `?v=` URL immediately.

## Tests

- Unit: `tests/steamAssets.test.cjs`, `tests/metadataMatch.test.mjs`, `tests/libraryImport.test.cjs` (Epic journal/manifest + import), `tests/smartCollections.test.mjs` (force size re-measure), `tests/enrich.test.mjs` (Steam asset artwork path).
- E2E: `tests/e2e/detail-smoke.mjs` exercises Edit game → Search metadata → Save (IGN stub).
