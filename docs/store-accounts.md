# Store accounts — owned libraries, installed vs not installed

Sign in to Steam / Epic / GOG once and the launcher pulls your **whole owned library** (not just
what is installed on this PC). Settings → Launcher → **Stores** — one card for all three stores:
the account (owned list) and, in the same row, the *Import installed games from this PC* toggle
(the old separate "Official game launchers" card).

## What happens

- **Connect** opens the upstream store sign-in window (`electron/modules/store-accounts`, isolated
  session, vault encrypted with `safeStorage`), pulls the owned list, then our
  `electron/modules/core/store-accounts-import.js` folds it into the SQLite library.
- **Owned games** create a library row + a `Store:` category (`Store: 🔵Steam🔵`,
  `Store: 🔵Epic Games🔵`, `Store: 🔵GOG🔵`), so every owned game belongs to its Store collection.
- **Installed flag**: owned games are external entries (`source` = store, `external_id` = store id)
  marked installed when our own launcher scanners see them on disk, else `installed = 0`.
- **Collections stay installed-only.** `deriveHub()` (src/shell/smartCollections.mjs) builds
  play-style rows, genre cards, uncategorised, smart collections and All games from
  `installedGames`; the Store row keeps every owned game and its view splits **Installed** /
  **Not installed** (All / Installed / Not installed chips). Search still covers every owned game
  and tiles carry a **Not installed** badge.
- **Detail page**: an owned-but-not-installed game swaps Play for **Install** (Steam →
  `steam://install/<appid>`) or **Open store page** (Epic → Epic launcher URI with a store search
  fallback; GOG → gog.com game page). A game owned on several stores shows an Install menu to pick
  the store ("Install with Steam" / "Open Epic Games store page" / "Open GOG store page") and the
  `Not installed · …` chip names every store that owns it. IPC `msp:library:installTarget`.
  Opening a target: Steam URLs go straight to Steam's own launcher (`/usr/bin/steam <url>`, or
  `flatpak run com.valvesoftware.Steam <url>`), NOT xdg-open — a broken desktop
  `x-scheme-handler/steam` entry (e.g. an SLSsteam-native.desktop naming a missing steam-native)
  makes `shell.openExternal` resolve while nothing opens. Other stores are opened with xdg-open
  and its exit code is checked, so Epic falls back to the store page when the launcher URI has
  no handler.
- **Steam playtime (hybrid)**: `GetOwnedGames` answers `playtime_forever` (minutes) and
  `rtime_last_played`; the providers keep them on the vault record (`playTime` seconds,
  `lastPlayed`) and the import raises `games.playtime_seconds` (never shrinks, manual locks win) —
  so playtime covers every device, not just sessions on this PC. Local Steam stats
  (`steam-local.js`, `appcache/stats`) also travel with the import: local playtime is the
  fallback when the account had none, and the account's **unlocked achievements** are merged into
  the achievements table (`unlock_source: steam-local`, definitions upserted with `origin: steam`).
- **Steam wishlist** merges into the local `mspWishlist` setting (Discover → Wishlist), keeping
  existing entries untouched.
- **Auto refresh**: once a day at startup (setting `mspStoreAutoRefresh`, date stamped in
  `localStorage mspStoreAutoRefreshLocalDate` (local calendar date)): refresh connected accounts, then import.
- **Library Refresh / app start re-fold the owned list** from the vault (no network): an entry
  deleted from the library comes back if the account still owns it (Playnite's library-update
  behaviour). The fold is cheap (0.3 s for ~1000 entries): `PRAGMA synchronous = NORMAL` under
  WAL replaces ~1000 per-statement fsyncs, and `mergeSteamLocal` skips the achievement upsert
  when the local schema + unlocks are already stored.
- **Import options** (Settings card, `mspStoreImportOptions`): Owned games, Steam playtime,
  Steam wishlist — each can be switched off. `Refresh all` refreshes every connected account.

## Invariants

- `installed` for a game = **any** external entry installed (`MAX(installed)`), never `MIN` — a game
  owned on two stores stays installed while either copy is on disk.
- The owned import calls `importEntries({ scannedSources: [] })` so it can never flag installed
  entries as missing.
- Store account disconnect leaves the imported games in the library (their external entries stay,
  already-installed games keep their install flag).

## IPC

| Channel | Purpose |
| --- | --- |
| `store-accounts-{state,connect,refresh,disconnect,cancel,open-game}` | upstream store-accounts module (responses `{success, data|error}`) |
| `msp:storeAccounts:import` | `{store}` or `{""}` → import owned games, playtime, wishlist; returns `{imported, linked, existing, importedIds, playtimeChanged, wishlistAdded, errors, stores}` |
| `msp:library:installTarget` | `(gameId, open?, store?)` → `[{store, url, fallbackUrl?, label}]`, one per store that owns the game (first = default). `open=true` opens the chosen `store` target (or the first) in main |

Preload: `window.electron.storeAccounts.*` (upstream) and
`window.electron.msp.storeAccountsImport.run(store)`.
