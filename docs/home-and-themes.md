# Phase 10 — Home, themes & customization (DONE 2026-12-19)

## Home page (`src/shell/Home.jsx`)

The welcome placeholder is gone. Home is built from real library data + the discovery
service, with every row renderable, hideable and reorderable:

| Row id | Title | Source |
|---|---|---|
| `hero` | Slideshow | `library.homeRows().hero` — up to 5 favourites/recent/high-playtime games with a background (`msp-artwork://art/<id>/background`), auto-advances every 8 s, dots to jump, Open / Library buttons. Falls back to top-rated games when no backgrounds exist. |
| `continue` | Continue playing | games with `play_count > 0`, newest `last_played_at` first (12) |
| `recent` | Recently added | `created_at` desc (12) |
| `favourites` | Favourites | `favorite = 1`, playtime desc (12) |
| `collections` | Collections | completion-status groups (`collections[] {id,name,count,games[8]}`) with status chips |
| `wishlist` | Wishlist | the `mspWishlist` setting (`/wishlist` page data) → links to `/discover/<appid>` |
| `deals` | Deals | `GET /api/home/featured` → `specials` (discount badge, struck original, final price) |
| `trending` | Trending on Steam | `topSellers` strip + "New releases" sub-strip |
| `yearreview` | Year in Review | existing `YearReview` component (sessions, unlocks, additions) |

Honest empty states everywhere (`hm-empty-<row>`: "Nothing played yet…", "No favourites yet…",
"No completion statuses yet…", "Discovery service unreachable — deals unavailable (…)"; cached
Steam data keeps the rows with a `hm-featured-note` banner). No fake data.

**Customize home** (`hm-customize-toggle`): checkbox per row + ↑/↓ reorder + reset. Persisted in
the main settings store as `mspHomeRows` `[{id, enabled}]` (`normalizeHomeRows` fills any missing
row, drops unknown ids). Applies immediately; survives reload (`tests/e2e/home-themes-smoke.mjs`).

Main-process helper: `library.homeRows(db)` (`msp:library:home`).

## Services: `/api/home/featured` (`MySweetLauncher-services`)

Steam's keyless `store.steampowered.com/api/featuredcategories?cc=us&l=en` parsed to
`{specials, topSellers, newReleases}` (appid, name, image, discountPercent, originalPrice,
finalPrice, currency, windows, linux), cached 1800 s, `sources.featured`, ETag. Client accessor:
`getFeatured()` in `src/shell/discoverApi.mjs` (localStorage cache fallback like the other
discovery calls). Deployed to the VPS and verified live (ELDEN RING -35 % $38.99, Baldur's Gate 3,
Cyberpunk 2077 -70 %, Steam top sellers).

## Themes (`src/shell/theme.mjs` + `src/shell/Themes.jsx`, nav route `/themes`)

- Token sets applied live to `<html>` via `applyAppearance(document, {theme, accent, density})`
  (inline CSS vars override `:root`), so **switching needs no restart**; the hook
  `useAppearanceEffect()` re-applies on every settings change (including imports).
- **Obsidian** (default — unchanged current look, mint accent `#6ee7b7`).
- **Mythic** — graphite/steel recreated from the owner's Playnite *Mythic* desktop theme
  (`bg #111214`, panels `#1b1e25/#262c38`, accent `#8ab4f8`), sidebar gradient.
- **Aniki ReMake** — deep navy + gold glass recreated from the *Aniki_ReMake* fullscreen theme
  (`bg #080c13`, surface `#111820/#1b242e`, accent `#d6b16f`), gold glow on cards + sidebar gradient.
- **Accent override** (`mspAccent`, `#rrggbb` or empty = theme default) — recolours `--accent` +
  derived `--accent-dim`; "Reset to theme".
- **Density** (`mspDensity`: `comfortable` | `compact`) — compact sets body 13 px and trims card /
  nav / detail-section padding.

## Settings export / import (`electron/modules/core/theme-ipc.js`)

- `msp:theme:exportSettings({path?})` → `{app:"MySweetLauncher", kind:"theme-export", version:1,
  exportedAt, appearance:{theme, accent, density, homeRows, sidebarCollapsed}}`; native save
  dialog when no path.
- `msp:theme:importSettings({path?})` → validates `kind`, whitelists + sanitises every field
  (theme id regex, accent hex or empty, density enum, homeRows ≤ 24 known ids, boolean), applies
  through the settings manager, broadcasts `settings-updated` so the window updates live, and
  rejects foreign/invalid JSON with a clear error.
- UI: Themes page → Export / Import buttons (`theme-export` / `theme-import`, message in
  `theme-msg`).

## Tests

- `tests/appearance.test.mjs` (4) — theme token completeness, home-row normalise/move, hexToRgba,
  `applyAppearance` (fake document: tokens, accent override, invalid fallbacks, density).
- `tests/pluginExtras.test.cjs` — `homeRows` aggregation (hero fallback, continue, favourites,
  collections, counts).
- `tests/e2e/home-themes-smoke.mjs` (offline, mock `/api/home/featured`): every row renders; chips
  switch collections; customize hide/reorder persists across reload + reset; 3 themes switch live
  with CSS var assertions; accent override/reset; density; export → mutate → import round-trip
  (theme/accent/density + hidden row restored); foreign file rejected; theme persists across
  reload on disk. `yarn test` now runs `tests/*.test.cjs tests/*.test.mjs`.
- `tests/e2e/shell-smoke.mjs` updated for 12 nav items (Themes) and the new Home heading.

## Evidence (copy of the real 1,815-game DB, live discovery service)

`docs/evidence/phase-10-evidence.txt` + `p10-01…07-*.png`:
- hero `★ From your favourites — Brawlhalla · 3.35/5 · 1552.6 h played`, continue 12, recent 12,
  favourites 10, collections 5 chips, wishlist 0 (honest empty state), live deals
  (`-35% ELDEN RING $59.99 → $38.99 …`), trending (Steam top sellers + new releases)
- theme switch: observed `--bg/--surface/--accent` per theme (obsidian `#0b0d11/#12161e/#6ee7b7`
  → mythic `#111214/#1b1e25/#8ab4f8` → aniki `#080c13/#111820/#d6b16f`), accent override
  `#ff8800` + dim, compact body 13 px
- export file content shown; import restored aniki + default accent + comfortable, errors `[]`

## Limits / skipped

- Deals/trending are Steam `cc=us` (USD) — the service has one locale for everyone.
- The Home hero plays no video/trailer (Phase 10 spec = hero/slideshow; trailer playback stays on
  the detail pages via Steam extras).
- Themes are colour token sets (no background images / custom wallpaper upload); density is two
  presets. A theme editor would be a Phase 18 candidate.
- Playnite `Themes/` WPF packages (Mythic, Aniki_ReMake, PS5ish) are not loaded — only palettes
  were recreated from their `Constants.xaml`.
