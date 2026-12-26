# Port map — PlayniteAchievements → MySweetLauncher

Source: **PlayniteAchievements** by Justin Delano — https://github.com/justin-delano/PlayniteAchievements
(MIT). Owner brief (`PlayniteAchievements/playnite.txt`): "this playnite addon does get constant
updates, which I do want, so it needs to be integrated dynamically".

It is a Playnite/WPF C# extension, so it is **not ported as code** — we port capabilities and data,
and keep the metadata side keyless so it keeps working without an account. The Playnite backup's
1.47 GB PlayniteAchievements cache is imported as data (read-only) and the live parts are our own
watcher + Steam schema provider (see `docs/achievements.md`).

Last reviewed: 2026-12-20. Re-check this map when PlayniteAchievements cuts a release
(`gh release list -R justin-delano/PlayniteAchievements`).

## Capability map

| PlayniteAchievements capability | MySweetLauncher | Where | Status |
|---|---|---|---|
| **Steam** achievements (definitions, icons, global %, hidden) | Keyless scrape of `steamcommunity.com/achievements/<appid>` SSR data → `achievements` table; 15/15 real titles verified | `electron/modules/core/achievements.js` (`fetchSteamSchema`), `achievements-ipc.js` (`refresh`) | **DONE** (local copies; no Steam account) |
| **Local emulator state** (unlock detection for DRM-free copies) | Own 3 s watcher parsing Goldberg / GSE / EMPRESS JSON and RUNE / CODEX / OnlineFix / Hoodlum INI from Proton prefixes + native Linux paths | `achievements.js` (`detectEmulator`, `stateFiles`, `parseStateFile`) | **DONE** (own design — PA reads store APIs, not emu files) |
| **PlayniteAchievements cache import** (definitions + unlocks + icons for 1,263 games, 6 providers) | One-shot importer into the same `achievements` table (`unlock_source='playnite'`), unlocked icons copied to `msp-artwork://ach/...` | `electron/modules/core/playnite-extensions.js` (importers), `docs/playnite-plugin-integrations.md` | **DONE** (30,306 defs / 1,164 unlocks / 642 games matched) |
| Automatic syncing / refresh | Watcher ticks 3 s (mtime-cached); watch plan rebuilt every 60 s or on rescan; metadata cached in DB, `Refresh info` re-fetches | `achievements-ipc.js` | **DONE** |
| Unlock notifications (toast + sound) | Bottom-right toast stack + WebAudio chime, silent catch-up for unlocks older than 180 s | `src/shell/Achievements.jsx` (`AchievementToasts`) | **DONE** (no screenshot/recording capture — see below) |
| Hidden achievements ("Unlock to reveal") | `hidden` flag → "Hidden achievement · Unlock to reveal what this is." | `Achievements.jsx`, `achievements.js` | **DONE** |
| Rarity (global % of players) | `globalpercentages` → `rarity` → "x% of players" | `achievements.js` / detail UI | **DONE** |
| Achievement points | `points` column; imported from PA cache where present | `msp-db.js` | Stored, not shown in UI yet |
| Achievement groups / categories | Not shipped (PA "Categories" grouping) | — | **BACKLOG** (`docs/feature-ideas.md`) |
| Custom achievement icons | Locked icons come from Steam metadata; unlocks from PA cache | — | **PARTIAL** (no custom-icon override) |
| Manual achievement tracking | PA "Manual Tracking" rows in the cache import as `unlock_source='playnite'`; no manual toggle UI | — | **BACKLOG** |
| Storefront sources: GOG, Epic, PSN, Xbox, RetroAchievements, RPCS3/ShadPS4, Exophase, HoYoverse, FFXIV, GW2, Hypixel | Not ported — they need store accounts/API keys or online presence; the launcher is local-first (D-05) and DRM-free copies are tracked from emulator files instead. The PA cache import still carries their historical unlocks. | — | **OUT OF SCOPE** (revisit with Phase 12 accounts if a member-facing cloud achievements feature lands) |
| Friends achievement data | Not ported — Playnite friends feed; Phase 14 (Fluxer social) is the natural home if wanted | — | **DEFERRED → Phase 14** |
| Achievement screenshots / recordings on unlock | Not ported — needs screen capture during play; Phase 18 idea | — | **BACKLOG** |
| Hotkeys, tags, theme migration (SuccessStory), Crowdin translations | Playnite-specific mechanics (theme migration is N/A; hotkeys/tags are Playnite features) | — | **N/A** |

## How "constant updates" is handled

- **Data keeps flowing without code changes**: the Playnite cache importer re-reads whatever
  PlayniteAchievements last wrote whenever the user re-runs it (Import from Playnite →
  Import extensions data), so new definitions/unlocks from a fresh PA cache land in the library.
- **Live metadata is independent of PA releases**: Steam schema/rarity scrape is keyless and
  cached in SQLite; PA publishing a new version does not invalidate anything.
- **Watch list**: PA releases are checked at phase boundaries (no runtime dependency). If a new
  PA release adds a *provider* we want (e.g. a new local emulator), the gap shows up in the
  capability table above.
- No PA C# code, assets or binaries are shipped with MySweetLauncher; only user-owned cache data
  is imported at runtime.
