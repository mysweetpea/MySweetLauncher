# Playnite library parity — reference + status

The owner's target look is his own customized **Playnite (Desktop)**, running in WinBoat.
Reference screenshots (Dec 20 2026, Civ VI + his category tree): the library is a
**two-pane workspace**:

- **Left** — a tree of categories he made in Playnite (`Abandoned: 🗑️Incomplete Games🗑️`,
  `Completed: 🏆(2025 | Q2)🏆`, `Playable: 👤Singleplayer ⚔️Combat⚔️`, `Store: 🔵Steam🔵`, …).
  Each row shows chevron + `Prefix:` + icon-labelled parts + a count pill. Expanding a row
  shows its games as a **2:3 cover grid without captions**. A **zoom slider** (bottom-left)
  changes cover size. Nothing selected → the right pane is an empty dark panel.
- **Right (selected game)** — the details pane over blurred background art:
  - Title row (logo + title + "N In-Game" player pill + ✕), star rating, tab strip
    **Video · Related games · Activity · Reviews**.
  - **Video**: trailer player, stats card (Last Played / Time Played / Completion Status),
    HowLongToBeat bar (main / main+extra / completionist + "you" marker), genres/features
    chips, News (date, title, Open news), Description.
  - **Related games**: collapsible rows — Same developer / Same series / Same publisher —
    covers with names underneath.
  - **Activity**: playtime bar chart by date + HLTB bar + stats.
  - **Reviews**: filter chips row, recommendation summary, carousel of Steam reviews
    (vote, author, hours, date, helpful, text, 1/N counter).
  - **Sidebar**: background + cover art, big **Play** (or Stop) button, More / Edit…,
    metadata rows (Recent Activity, Installation Folder, Install Size, Library, Platform,
    Category, Release Date, Developer, Publisher, Series, Community Score, Critic Score),
    Tags (right-aligned list), Links.

## What is built (pass 1 — foundation, 2026-12-20)

- Route `/library` → `src/shell/PlayniteLibrary.jsx` (new default library view);
  old grid/list page kept at `/library/classic` (all import/add/duplicates/recomps tools live there);
  `/library/:id` detail page unchanged (More / Edit… buttons open it).
- `library.explorer()` IPC (`msp:library:explorer`): all categories sorted
  Abandoned → Completed → Playable → Store → other (insertion order inside a group),
  each with parsed label (`prefix`, `parts:[{icon, text}]`) and its games
  (`id, name, cover, background`), plus `total`.
- `parseCategoryLabel()` handles the padded Playnite names AND the single-spaced form
  saved by the editor; strips leading/trailing emoji (incl. ZWJ clusters like 🏴‍☠️).
  `parseCategories()` (editor writes) keeps original padding so category names
  round-trip; `lookupId("categories", …)` no longer collapses spaces.
- Playnite import `backfillCategories()`: re-running the import on an existing library
  fills `game_categories` from `CategoryIds` without touching other fields (idempotent,
  summary field `categorized`). The dev profile was backfilled: 41 categories,
  1795 games linked — counts match the owner's Playnite tree exactly
  (Abandoned 121; Completed 29/11/12/5/1/3; Local 37; Pokemon 22; Combat 7; Steam 849; Epic 592; Xbox 360 167; Sailor 58; …).
- `src/shell/PlayniteDetail.jsx`: title row, rating, 4 tabs, trailer box (mp4 / hls via
  hls.js / webm), stats card, HLTB bar (uses discover detail `hltb` main/mainExtra/completionist
  + Playnite HLTB user stats), chips, news, description (discover `shortDescription`/`synopsis`,
  fallback notes), related rows, activity chart (`game.activity` per-date seconds), reviews
  carousel (Steam extras), sidebar with Play/Stop, metadata, tags, links.
- Zoom persisted in two separate settings: collection covers `mspLibraryZoom` (72–360 px, default 112) and the whole-library hub cards `mspLibraryHubZoom` (200–640 px, default 280). Both sliders update their CSS grids live and reflow automatically; the footer switches scope between hub and collection views.
- Narrow window (< 980px): detail replaces the split.

## Polish backlog (next passes)

1. Category row visuals closer to Playnite (spacing/emojis, hover, exact icon set), cover hover zoom.
2. Details: split Overview out of Video tab (Playnite has a separate overview section), add logo
   asset, screenshot gallery, "N In-Game" only when extras load; better empty states.
3. Description is missing for Playnite imports — import `Description` from the backup (currently
   an "unmapped" note); fall back to discover synopsis only when a Steam appid exists.
4. "More" should be a real menu (Play with options, Install folder, Edit…) instead of both buttons
   opening `/library/:id`.
5. Related tab: more than 8 items (`library.related` limit), include "Similar" sources later.
6. Reviews: filter chips are decorative; wire Steam review filters/summary when the service exposes them.
7. Achievements: Playnite shows per-game achievement progress — surface ours in the detail pane.
8. Playnite-style list/caption options, sorting, and the top toolbar icon strip.
9. Performance: 1800+ covers in expanded categories — virtualise long cover grids if needed.

## Shell: top navigation bar (2026-12-20)

Owner direction: condense the left sidebar into an **Ascendara-style top bar** and drop **Home**
(this launcher is the library). Implemented in `Layout.jsx`: `.topbar` replaces the `.sidebar`
(brand left · labelled tabs **Library, Discover, Downloads, Emulation, Achievements** · icon-only
tabs Guides, Wishlist, Themes, Plugins, Social, Settings · console-mode button right).
`/` redirects to `/library`; `Home.jsx` and its e2e smoke are gone; the "Collapse sidebar"
setting is removed (mspSidebarCollapsed is now unused). Plugin CSS still hides nav items via
`.nav-item[data-nav-path=…]`. Labels hide below 980px (icon-only row), brand text below 640px.

## Pass 2 — description, More menu, Overview/Video split, add/delete (2026-12-20)

- **Description import** (schema v7, `description TEXT`): Playnite `Description` mapped in the importer
  (previously an "unmapped" field) and backfilled on re-import for existing libraries
  (`backfillDescription`, summary `described`; dev profile: 1694 games with descriptions).
  Detail shows `game.description` → discover synopsis → notes. GameForm gained Description + Categories
  fields (categories picked from the lookups datalist, padding preserved).
- **Overview / Video split**: detail tabs are now **Overview · Video · Related games · Activity · Reviews**.
  Overview = stats card, HLTB bar, chips, news, description; Video = the trailer player alone.
  Default tab is Overview.
- **More menu** (`More ▾` in the sidebar): Edit game… (opens the GameForm modal in place),
  Open install folder (`msp:app:openPath`, only when a folder exists), Delete game… with an inline
  "Click again to delete" confirm → `library.remove` → closes the pane and refreshes the tree.
  The `Edit…` button opens the same modal.
- **Add game**: `+ Add game` in the library toolbar opens GameForm (lookups loaded on demand)
  → creates the entry and refreshes the explorer. Games with no category appear in a trailing
  **Uncategorised** row (`id: "uncategorised"` in `library.explorer()`), so hand-added games
  are always visible; assign categories via Edit or the classic grid view.

## Neo-Noir redesign (owner pick, 2026-12-20)

Owner chose mockup **B · Neo-Noir** from `design/mockups/mockups.html`. Applied to the app:

- **New theme `neonoir`** in `theme.mjs` (bg #05060a, surface #0d0f15, text #f3f5f8, muted #9aa3b1,
  accent amber #ffb35c) — now the default for fresh profiles (`Themes.jsx` useSetting default);
  the dev profile's `mspTheme` was switched to `neonoir`. Other themes stay selectable.
- **Shell chrome**: 52 px glass top bar with an amber→ice gradient hairline bottom border,
  uppercase letter-spaced nav tabs, active tab = gradient underline + glow (icon tabs get an
  inset ring), amber primary buttons (`.btn-primary`), radial light wash behind content.
- **Library explorer**: 6 px rows with a 2 px amber bar on the open row and an ice-tinted wash,
  ice part icons, outline count pills, 4 px cover tiles with hairline ring + deep shadow and
  a lift-on-hover, cover grid fades/rises in on expand (`pnlCoversIn` 280 ms).
- **Detail pane**: gradient hairline border (amber → ice), 26 px/800 title, amber-outlined
  `N IN-GAME` pill with pulsing dot, glowing gradient tab underline, uppercase micro-labels,
  card surfaces rgba(255,255,255,.025) with 6 px radius, amber gradient Play button with glow,
  amber/ice HLTB segments, ice scrollbar-free metadata values that wrap instead of truncating,
  ambient amber glow that breathes (6 s), pane enters 14 px fade-up (320 ms), tab content
  fades/rises (260 ms).
- **Motion rules**: slow cinematic easing cubic-bezier(.2,.8,.2,1), 220–320 ms; global
  `prefers-reduced-motion` still neutralises everything.

Screenshot check at 1400×860 on the real library: border, labels, wrapping verified after a
fix pass (label contrast #8f9aa9, HLTB title spaced "How long to beat", close ✕ neutral,
HLTB "you" ice, sidebar widened to 38 %). Follow-ups (not done): Category row still wraps
over ~3 lines (real category names with emoji); lower/right gradient edge could be stronger;
per-game ambient accent extraction not wired (glow is fixed amber).

## Library QoL pass (2026-12-20)

- **Hover tooltip** — hovering/focusing a cover shows a floating tooltip with the game name and its
  store/source (`.pnl-tip`, fixed position, clears on scroll); mirrors Ascendara's hover-name feel.
- **Playnite-style multi-select** — Ctrl/⌘+click toggles a game, Shift+click selects the range from
  the last clicked game inside the same category grid, Ctrl+A selects every game currently shown
  (all visible categories), Esc clears. Selected covers get the amber selection ring. With 2+
  selected a floating bulk bar (`.pnl-bulk`) offers ★ Favorite, ☆ Unfavorite, Set status (completion
  status list) + Apply, Delete (two-click confirm) and Clear — all through `bulkUpdate` / `bulkDelete`.
- **Focus mode** — a plain click opens the game in a focused detail view: the category tree column
  animates to 0fr (320 ms grid-template-columns transition) and the detail pane takes the full
  width; a `← Library` back button (`pnd-back`) appears at the top-left of the detail header, and
  Esc also returns to the split view. Ctrl/Shift clicks never enter focus mode.
- **Dynamic categories + add-game wizard** — `src/shell/categories.mjs` holds the vocabulary
  (STORES, MODES with subs, GENRES) and builds compact Playnite-style category strings
  (`Store: 🔵Steam🔵`, `Playable: 👤Singleplayer ⚔️Combat⚔️`, `Completed: 🏆(2025 | Q3)🏆`,
  `Abandoned: 🗑️Incomplete Games🗑️`). `AddGameWizard.jsx` (4 steps: Basics + "Find metadata" via
  the discovery service → play style + genres with suggestions from metadata → store → review)
  pre-fills developer/publisher/release date/description/genres and previews the categories it
  will create. `library.explorer()` now **merges categories that parse to the same semantic
  label**, so legacy padded Playnite names and compact wizard-built names share one row; games
  with no categories land in an `Uncategorised` row.
- **State in the edit dialog** — GameForm gained a State control (Playable / Completed + year +
  quarter / Abandoned); saving rewrites the Completed/Abandoned category via `withStateCategory`
  and the edit form reads it back with `parseStateFromCategories`.
- Tests: `tests/categories.test.mjs` (vocabulary ↔ parseCategoryLabel round-trips, state
  round-trip, metadata suggestions), explorer-merge test in `tests/playniteLibrary.test.cjs`.
  Full unit suite 585 pass / 0 fail. E2E-verified in the real app: tooltip text, ctrl+click=2,
  shift→4, Esc clears, focus mode class + back restores, wizard create (categories preview
  exact), edit → Completed persisted, bulkUpdate favorite/status, bulkDelete.

### Empty-category fix (2026-12-20, 3182e72b)

Wiping every game left 44 category rows in the tree (count 0) because deleting a game never touched
the `categories` lookup table. Fix: `library.explorer()` skips categories with zero games, and
`deleteGame`/`deleteMany` prune orphaned `categories`/`genres`/`tags`/`features` rows
(`pruneLookups`). Pruning is NOT done inside `writeRelations` — during a Playnite import the
category seed runs before games are linked, so pruning on every write deleted not-yet-linked seeded
categories and lost their GUIDs (visionCompletion import test caught it). Owner's DB was pruned
(backup `.bak-20261220-postwipe`): 0 categories/genres/tags/features, explorer `{total:0, categories:[]}`,
UI shows the "No library yet" empty state.

## Library sections + Playtime tab (2026-12-20)

- **Top nav**: Emulation leaf tab removed; Playtime added next to Achievements
  (Library · Discover · Downloads · Achievements · Playtime + the 6 icon tabs = 11).
- **Library sections**: the Library toolbar now has a section row — Games · Emulation · Recomps ·
  Translation layers (`SECTIONS` in PlayniteLibrary.jsx, routes `/library`, `/library/emulation`,
  `/library/recomp`, `/library/layers`). The same search box filters whichever section is open
  (games → category tree; emulation → `EmulationPage query` filters console name/emulator/key;
  recomps → game name; layers → name + blurb). `/emulation` redirects to `/library/emulation`.
- **Emulation section** renders the existing EmulationPage inline (ROM folders, detect/scan,
  per-console profiles).
- **Recomps section** lists library games whose `source === "recomp"` as cover tiles with the
  same multi-select/focus/detail machinery as games, an empty state, and a "+ Import recomp"
  button opening RecompImport. `summaryFromRow` now includes `source`.
- **Translation layers section** is a catalog stub (`src/shell/layers.mjs`): Vodka + AnyPS5 cards,
  status pill "Catalogued · setup wiring later"; search filters it. Owner said expand later.
- **Playtime tab** (`/playtime`, Playtime.jsx): stat cards (Total playtime / Games played /
  Launches / Most played), ranked most-played list with amber bars (click → `/library/:id`),
  recent sessions from play_sessions, empty state with Open library. Backed by new
  `library.playtimeOverview(db)` (totals, per-game ranking, last 20 sessions) exposed as
  `msp:library:playtime` + `library.playtime()`.
- Tests: `tests/playtime.test.cjs`, `tests/layers.test.mjs`; shell-smoke PAGES list updated
  (Emulation → Playtime); emulation-smoke now reaches Emulation through the library section tab
  (`gotoEmulation()` helper). E2E-checked on the real app: 11 nav items, 4 section tabs, layers
  search, emulation search filter, recomp empty state, playtime empty state, legacy redirect.

## Add-game metadata now from IGN (2026-12-20)

- **Crash fixed**: the wizard "Find metadata" used to call the Steam search endpoint and render
  `item.price` directly (`{item.price}`) — Steam search returns a price OBJECT, React threw
  "Objects are not valid as a React child" and the window went dark. The wizard no longer touches
  Steam search at all.
- **IGN source**: services added `GET /api/ign/search?q=` and `GET /api/ign/game/{slug}` backed by
  IGN's public GraphQL (`mollusk.apis.ign.com/graphql`) persisted queries (`SearchObjectsByName`,
  `ObjectSelectByTypeAndSlug`) — no API key. Search results are shaped in `providers._ign_shape`:
  US releases → per-platform earliest dates (`releaseDates`), `platforms`, overall `releaseDate`,
  producers/publishers/genres/features/franchises, image, IGN URL, age rating. Detail adds long
  description, review score/verdict, HLTB hours, steamAppId. Cached (search 12h, detail 7d).
- **Wizard** (`AddGameWizard.jsx`): "Find on IGN" lists up to 12 matches as rows with a 120 px
  thumbnail (`?width=120` — raw IGN images are ~2.4 MB), name, "date · platforms", studio. Picking
  one fills name/release date/developer/publisher, description (IGN long description), genres +
  features, pre-ticks suggested genre chips, and adds an IGN link to the game. The meta note shows
  platforms · date · IGN score · HLTB. Review step lists platforms and the IGN review.
- `categories.mjs` deckbuilders hint tightened (`/deck.?build|card.?battl|card game/` — the old
  `/card|deck/` matched IGN feature "Memory Card" and pre-ticked Deckbuilders for God of War).
- Verified live: search "god of war" → 12 rows incl. God of War (2018, PC/PS4), Ragnarok
  (PS4/PS5/PC), [2005] PS2, II PS2, III PS3, Saga, Origins, Ascension; details for god-of-war-2005
  give IGN 9.8/10, HLTB 9.1h, description, publisher. Services tests 20 pass; app unit tests green.

## Wizard v3 — metadata card, SteamDB-style confirmation, custom entries (2026-12-20)

- **Button renamed** "Find on IGN" → **"Download Metadata"**; results rows re-laid out: full title
  + right-aligned year, studio below, platform chips left-aligned under the name (max 4 + "+N",
  short names PS5/PS4/PC/…). Scroll list capped (~268 px) with tidy rows.
- **Success panel**: green one-liner replaced by a bordered meta card (amber→ice hairline): head
  "Metadata downloaded" + IGN badge; grid cells Platforms (chips) · Release date · IGN review
  (score/10 + verdict) · How long to beat (h main story).
- **Release date / Developer / Publisher fields stay hidden until a metadata grab succeeds**
  (visible immediately in Custom mode).
- **Custom game switch**: segmented control on step 1 — "Download metadata" | "Custom game".
  Custom shows Name + Release date/Developer/Publisher + Description right away, skips lookup, and
  the How-you-play step offers the curated genre chips plus TAG_SUGGESTIONS chips and an
  "Add a tag…" input (Enter/Add) for anything else.
- **How you play is now a confirmation page fed by Steam metadata** (new service endpoint
  `GET /api/how-to-play?name=&appid=` → `providers.how_to_play`: resolves appid from IGN's
  `steamAppId` or an exact-name Steam store search match; genres = Steam genres; tags = top-16
  SteamSpy user tags, minus duplicates of the genre names; mode/sub derived from Steam categories
  (`_steam_play_style`: Single-player → singleplayer; Local Co-op/Shared Split → local/coop;
  Co-op/Multi-player/PvP → multiplayer/casual). No Steam page → IGN genres as chips + IGN-derived
  mode suggestion. All chips pre-ticked, user unticks what doesn't fit. Genres section + Tags
  section each have a label/hint; tag chips get the ice-tinted selected state.
- **Create payload**: genres = selected genre names; tags = selected tag names; categories =
  `Playable: <mode> + <genre icon><name>` built from arbitrary names (`genreIcon` maps curated
  labels to their emoji, unknown → 🎮). `STORES` cleaned up (PlayStation, EA, dropped Sailor);
  Steam is pre-selected when the metadata came from a Steam match.
- Verified live (RE7 Biohazard): Download Metadata → 12 IGN rows → pick → meta card (PS4/PS5/PC/…
  2017, IGN 9/10, HLTB) → fields appear prefilled (2017-01-24) → How you play: Singleplayer auto,
  genres Action+Adventure, 14 SteamSpy tags → Store Steam preselected → preview `Store: 🔵Steam🔵 ·
  Playable: 👤Singleplayer 🎮Action🎮 · Playable: 👤Singleplayer 🗺️Adventure🗺️`. Custom flow verified
  (fields immediately, 13 genre chips + 24 tag chips + custom "Cyberpunk" tag). No console errors.

## Smart dynamic categories + wizard polish v4 (2026-12-20)

- **Smart category algorithm** (`categories.mjs`): `smartGenreBucket({genres, tags})` scores every
  curated genre bucket against the game's metadata — genres weigh 5, Steam tags weigh
  2 + 4·(1 − rank/n) so the top SteamSpy tags dominate — and returns the ONE best bucket.
  `smartPlayableCategory` builds `Playable: <mode> [<sub>] <icon><bucket><icon>`;
  `buildSmartCategories` = Store + that single Playable row. God of War (Action/Adventure/RPG +
  Story Rich/Combat tags) → **Combat**; RE7 → **Horror**; Celeste → **Platformers**; Life is
  Strange → **Story Rich**; Slay the Spire → **Deckbuilders**. Review step shows a
  "Primary genre category" select (`Auto — Combat` + every bucket) to override the pick; the
  preview is now two icon chips (Store logo + Playable mode+genre glyphs) instead of raw `code`.
- **Rename**: "Download Metadata" → **"Search"**; source switch tabs are "Search metadata" /
  "Custom game".
- **No emoji in the wizard**: lucide glyphs for modes (`wizardIcons.jsx` ModeGlyph/SubGlyph/
  GenreGlyph) and **real store logos** for the store cards + preview chips (Simple Icons single-
  path SVGs in `storeLogos.mjs`: Steam, Epic, GOG, Xbox, PlayStation, Nintendo Switch, EA,
  Ubisoft; Package for Other). Store grid 3×3, click-again-to-unset hint.
- **Library selection fixes**: clicking empty space inside the split (left pane blank area,
  covers gaps, empty right pane) now clears the selection and closes the detail pane in split
  mode (handler on `.pnl-left` + `.pnl-split`, ignoring buttons/links/inputs/`.pnd`);
  Esc still clears. Verified: after create no tile is selected; click tile → back → blank click
  clears (2 rings → 0) and closes detail.
- **Right-click context menu on tiles** (`.pnl-ctx`): Open details · Edit… (opens the detail
  pane in focus mode and triggers its edit dialog via `editRequest`) · ★ Add to favorites ·
  ☆ Remove from favorites · Delete (two-click confirm). Right-clicking a tile inside a multi-
  selection acts on the whole selection ("N games" header, bulk favorite/delete). Closes on
  outside click, Esc or scroll.
- Verified with Playwright on the real app (God of War): Search → pick → How you play (3 mode
  glyphs, genre chips with lucide icons, 13 SteamSpy tags) → Store (9 logo cards, Steam
  preselected) → Review (Auto — Combat, 2 icon chips) → Create → `Store: 🔵Steam🔵` +
  `Playable: 👤Singleplayer ⚔️Combat⚔️` only (genres 3, tags 13 saved) → blank click clears →
  context menu works (edit opens, delete removes). Unit 590 pass.

## Wizard: custom store name + Version/DLC fields (2026-12-20)

- **Store "Other" free text**: picking Other on the store step reveals a "Where did you get it?"
  input (`wz-store-other-name`, e.g. itch.io / GameBounty). The typed name becomes the store label:
  `Store: 📦itch.io📦` category + `source = "itch.io"`; empty falls back to "Other".
  `storeCategory(storeId, customName)` only honours the custom name for `other`.
- **Version + DLC on the BASICS step** (both sources): `wz-version` (e.g. v1.0.12 · Build 204.2)
  and `wz-dlc` (comma separated names) inputs, shown in the Review summary, sent on create.
- **Schema v8** migration `game-version-dlc`: `games.version`, `games.dlc` TEXT columns; readInput /
  createGame / updateGame / getGame / updateMany carry them. GameForm edit dialog gained Version +
  DLC inputs (`gf-version`, `gf-dlc`); PlayniteDetail shows Version / DLC meta rows when set.
- Verified live (custom flow): Version v1.0.12 + DLC "Season Pass, Skin Pack" + store Other
  "itch.io" → created with source itch.io, categories `Store: 📦itch.io📦` +
  `Playable: 👤Singleplayer ⚔️Combat⚔️`; edited fields round-trip. Unit 592 pass (schema pins 7→8).

## Wizard v5: banner metadata card, Steam DLC picker, Latest version (2026-12-20)

- **Metadata downloaded card** re-laid out: 16:9 **banner** (IGN primaryImage ?width=640) on the
  left; right side = title + "Metadata downloaded" + IGN badge, Platforms row, 3-col grid with
  **Release date · Developer · Publisher · IGN review · How long to beat**. The separate
  Release date / Developer / Publisher inputs are **removed from Search metadata mode** (kept in
  Custom mode); values still flow into the payload.
- **Version** auto-fills to **"Latest"** when a metadata result is chosen (editable).
- **DLC picker** (metadata mode): service `/api/how-to-play` now returns `dlc` names — Steam
  appdetails `dlc` appids resolved to names via `providers.steam_dlc(appid, limit=12)`, cached
  with the how-to-play entry. Wizard renders them as checkbox chips (all pre-selected, count
  hint "N of M selected · from Steam"); selection becomes the game's DLC string. Custom mode
  keeps the comma-separated text field.
- **Polish**: result rows restyled (card gradient, 54px cover with shadow ring, amber year pill,
  brighter studio/chips, scrollbar gutter); DLC chips styled as ice-tinted toggles.
- Fix: `discoverApi.request()` now sends `cache: "no-store"` — Chromium was serving stale
  max-age=3600 JSON responses (the old how-to-play payload without `dlc`) from its HTTP cache.
- Verified live (RE7): banner, Capcom developer/publisher, Jan 24 2017, IGN 7.7 GOOD, HLTB 9.2h,
  Version Latest, 6 DLC chips → untick one → 5 of 6; created with version Latest, 5 DLC names,
  dev/publisher, smart category `Playable: 👤Singleplayer 👻Horror👻`; custom mode keeps the
  manual fields. No console errors.

## Wizard v6: real Steam build version, uncropped square banner, premium meta card (2026-12-20)

- **Version** now hidden in Search metadata mode until a result is chosen (custom mode keeps it
  always). On a metadata pick the service returns the actual latest Steam build:
  `providers.steam_build(appid)` reads `https://api.steamcmd.net/v1/info/<appid>` →
  `depots.branches.public.buildid`, exposed as `version: "Build <id>"` + `build {buildId, updatedAt}`
  from `/api/how-to-play` (cached separately under `build:<appid>`, 12h TTL). The field is labelled
  "Version · latest Steam build" when the value looks like a build; editable; no Steam page → empty
  input with placeholder. Verified: God of War → Build 11168363, Ragnarok → Build 18979360,
  Kingdom Rush 6: Genesis TD → Build 27301008.
- **Banner uncropped**: IGN primary images are square 1:1 "button" art; the old 16:9 box with
  object-fit:cover cropped them. The banner tile is now a 172px square with `object-fit: contain`
  (letterboxes if a non-square image ever arrives).
- **Meta card restructured**: kicker row (METADATA DOWNLOADED + IGN badge) → 17px title →
  bordered 3-column fact strip (Release date · Developer · Publisher, values wrap) → Platforms
  line → two stat tiles with stacked labels: IGN review (amber number + verdict) and How long to
  beat (ice number + "main story"). DLC picker below with count hint.

## Ported from Jeshibu's IGN Metadata Provider 0.6.2 (2026-12-20)

Compared the Playnite extension (same IGN GraphQL persisted queries we independently
reverse-engineered) and ported its three extras:
- **Community score**: `providers.ign_game` calls `UserReviewAnalytics(objectId)` (hash
  `1af10a…`) → `community: {score (0-10), count}` (God of War 9.3, 13,216). UI: third stat tile
  "Player reviews — 9.3/10 · 13.2k rated" (`wz-meta-community`); `.wz-metastats` is now
  auto-fit 3-up.
- **Background gallery**: `ObjectImageGallery(slug, count=10)` (hash `06204b…`) → `gallery` URL
  list on the detail payload. Wizard's create now sends `artwork: {cover: meta.image,
  background: gallery[0]}` and PlayniteLibrary downloads them via `artworkFromUrl` after create
  (cover.jpg + background.jpg land in the game's artwork dir → detail pane backdrop).
- **Company-name trimming**: `_trim_company()` strips trailing legal forms ("Capcom Co., Ltd."
  → "Capcom", "Bandai Namco Entertainment Inc." → "Bandai Namco Entertainment", leaves
  "Santa Monica Studio" alone) for producers/publishers in search + detail.
- **Region**: `_ign_shape` now emits `region`/`regions` (resolved via `_ign_pick_region`, US
  preferred, else first with releases); `/api/ign/game/{slug}?region=` takes the region, cache
  key includes it, wizard passes the search result's `region` to `getIgnGame`.
- Tests: services 23 pass (`_trim_company`), app 592 pass. Verified live: GoW search → detail →
  3 stat tiles → create saves cover + background. Note: purge `ign:search:%` / `ign:game:%`
  cache rows after provider shape changes so regions/trims appear.

## Borrowed from Lacro59 HowLongToBeat 3.13 (2026-12-20)

`providers.hltb` (howlongtobeatpy) now also returns the HLTB record identity and extra modes:
`id`, `url` (howlongtobeat.com/game/<id>), `image`, `allStyles`, `coop`, `multiplayer`.
- Detail pane HLTB bar (`PlayniteDetail.jsx`): the title is a link button (`pnd-hltb-link`) that
  opens the HLTB page via `msp.openExternal`; below the track a muted line lists
  "Co-op Xh · Multiplayer Yh · All styles Zh" when present (`pnd-hltb-modes`).
- Discover page HLTB fact (`discover.jsx`): value is a link button (`dd-hltb-link`) and appends
  co-op / all-styles times.
- Verified live: It Takes Two (appid 1426210) → main 12.9h / 14.2h / 16.5h, Co-op 14.2h,
  Multiplayer 2.3h, All styles 14.2h, HLTB link present. Services 23 tests, app 592 pass.

## Wizard v8: non-Steam versions, Riot store, artwork picker, source-switch fix (2026-12-20)

- **Non-Steam version**: `/api/how-to-play` now falls back to `providers.live_version(name)` when
  no Steam build exists — VALORANT → `valorant-api.com/v1/version` (13.11), League of Legends →
  ddragon `versions.json` (16.24). Fortnite has no public version API → field stays empty with a
  neutral "Enter version if known" placeholder. Wizard's non-Steam branch now keeps that version
  (was reset to ""). Version still hidden until metadata, editable.
- **Stores**: added **Riot Games** (`riot`, simple-icons logo added to storeLogos.mjs); store
  grid auto-fills (10 cards); removed the placeholder ghost text on the Other name input.
- **Artwork picker (Review step)**: with metadata, cover + background each get a thumbnail row
  (IGN primary image + gallery, 11 options) + a None tile; defaults cover=primary,
  background=gallery[0]; the chosen URLs are downloaded after create (`artworkFromUrl`). Custom
  games get Cover/Background URL inputs instead (`wz-art-cover-url`, `wz-art-bg-url`).
- **Source-switch bug**: switching Search metadata → Custom game → back no longer wipes metadata
  (switchSource used to call resetGame(true)). Metadata card, version, answers all survive and
  the custom fields show the metadata values while in Custom mode.
- Verified: VALORANT → version 13.11, custom shows 2020-06-02/Riot Games, back → meta card intact,
  Riot card with logo, Other placeholder empty, 11 artwork options, bg selection saved with game
  (cover.jpg + background.png), custom URL inputs present.

## Wizard v9: stale metadata after renaming a search (2026-12-20)

- Bug: resolve God of War → type "Plasma Burst" → Search (no real match) → switch to Custom
  game and the old GoW release date / developer / publisher / description were still filled in.
- Fix: `clearResult()` (new helper in AddGameWizard) wipes every metadata-derived field (meta,
  release/dev/pub/description, genres/tags, version/dlc, mode/sub, artwork) while keeping the
  name and store pick; `resetGame` now delegates to it. The name inputs call `changeName()` —
  editing the title to something other than the resolved `meta.name` clears the stale result
  immediately — and `findMetadata` clears the previous result as soon as a new search starts.
  Switching Search metadata ↔ Custom game with the same name still keeps the metadata card
  (previous fix intact). Verified: GoW → Custom shows 2018-04-19 / Santa Monica Studio; back →
  card intact; rename to Plasma Burst → card gone; search → Custom shows empty release/dev/
  pub/description/dlc/version.
- Playnite reference: its built-in IGDB metadata provider (2.15) has plugin.cfg
  `BackendEndpoint: https://api2.playnite.link/api/` — Playnite proxies IGDB through its own
  backend with Playnite's Twitch credentials; users never enter IGDB keys.

## Wizard v10 — BASICS deep polish (2026-12-20)

- Lede block (h3 "Basics" + explanatory copy) above the source picker; source picker is now two
  icon cards (Search metadata / Custom game) with one-line subtitles.
- Search row: leading search icon inside the field, placeholder, amber gradient Search button
  that dims to a neutral secondary once metadata is loaded (single primary CTA = Next).
- Empty state panel (wz-blank) describing what the search pulls, with ✓ feature chips; no-results
  panel (wz-noresults) with a "Switch to Custom game" action; shimmer skeleton while the search
  runs; spinner line while details load.
- Wizard-scoped field styling: uppercase micro-labels, 40px inputs, focus ring amber glow;
  section eyebrows with hairline rules ("Details", "Version & DLC" / "Version" when no DLC).
- Footer: Cancel on step 0, Back afterwards; disabled Next/Search styled unmistakably dim.
- Modal centred via `.modal-backdrop:has(> .wz-modal)`; wider (700px) and roomier padding.
- Verified DOM: blank panel + switch copy; results header "IGN results · 12 matches"; RE7 shows
  "Version & DLC" + 6 chips; GoW shows "Version" only; no console errors; 592 unit pass.

## Wizard v11 — clutter strip on Game Entry (2026-12-20)

- Step renamed **Basics → Game Entry** (stepper label). Removed the explanatory helper copy the
  owner flagged as clutter: the lede paragraph, the empty-state panel ("Search the IGN catalogue"
  + body + feature chips), the source-card subtitles ("Cover, dates…" / "Enter everything by
  hand"), the Custom-mode note line, and the duplicated body heading (the stepper carries the
  step name). Source cards are single-line (icon + label); no-results copy shortened to one line.
  Step now reads: stepper → two toggle cards → Game name field + Search → footer Cancel/Next.

## Hallmark polish pass — wizard (2026-12-20)

Ran the Hallmark design linter (sloplint, `--scope app --genre atmospheric`, static tier) over
`src/shell/AddGameWizard.jsx` + `src/shell/shell.css` and fixed the wizard's tells in place:
- **Labels (gate 67):** every tracked-uppercase micro-label became sentence case, untracked, body
  face (stepper, field labels, meta card cells, section eyebrows, chips, art labels, dlc chips);
  tiny 8.5–10px labels bumped to 11px.
- **Colour literals (gate 48):** 80+ raw hex/rgba values in the wizard rules now resolve through
  app tokens (`--text/--muted/--faint/--accent/--ice`) and `color-mix()` tints, plus seven
  `--wz-*` tokens declared in a `:root` block.
- **States / motion:** `:active` press feedback and `:focus-visible` rings on switch cards, mode
  cards, chips, stores, DLC chips, artwork tiles, search button; input focus rings no longer
  transition (gate 15); reduced-motion block kills wizard animations/transitions.
- **Copy (19/63):** em dashes and arrows removed from wizard copy ("Next", "Back", "Search by
  title, e.g. …", "(latest Steam build)"), middle-dot joins replaced with commas, placeholders
  "None".
- Global fixes hit on the way: `.modal-body` grid minmax(0,1fr), `.btn:disabled` adds colour +
  border channels, meta banner `fetchPriority="high"`.
- Stamp: Hallmark check stamp now line 1 of shell.css. sloplint after: **0 FAIL / 0 REFLEX / 0
  WARN mentioning any `.wz-` rule**; 392 pre-existing FAIL remain in the untouched legacy parts
  of shell.css (pnl-*, pt-*, pt/others, outside this run's scope).
- Screenshots re-verified: Game entry step + meta card intact, no console errors; 592 unit pass.

## Wizard v12 — How you play deep polish + Hallmark cleanup (2026-12-20)

- Step heading: "How do you play it?" promoted to an 18px display line; inline "Suggested from
  Steam metadata" hint removed.
- Play-style cards: horizontal (icon tile + label + radio dot), icon muted until selected, blurbs
  removed, radio dot makes single-select explicit. Local's single sub (Co-op) is auto-selected and
  no longer renders a one-chip row; multiplayer subs get check glyphs.
- Group hints removed throughout (Genres / Tags labels only). Genres list no longer nests its own
  scroll — the modal body scrolls instead.
- Chips unified: same pill geometry/padding/casing for genres and tags; selected chips show a
  check icon instead of the glyph and one amber accent for both groups (tags no longer ice-cyan).
  Tags equal to play-style words (Singleplayer, Multiplayer, Co-op, Casual, Competitive) are
  filtered out — kills the duplicate Singleplayer chip.
- Stepper: completed steps show a check instead of the number; rail contrast raised.
- Pull-note wording shortened; tag-add row unchanged.
- Hallmark sloplint after: 0 FAIL / 0 REFLEX / 0 WARN on any `.wz-` rule or wizard JSX (392 legacy
  FAIL remain outside the wizard, untouched).

## Wizard v13 — Store + Review deep polish (2026-12-20)

**Store:** helper notes removed (pre-selected + optional-toggle essays), tiles are now neutral brand
tiles in a balanced 5×2 grid (mobile 2 cols), logos muted until selected, amber check badge in the
corner, Other input labelled "Store name".

**Review:** summary card (cover thumb, name, date/studio/platforms line) replaces the raw dl dump;
four fact tiles (Store, How you play, Version, DLC — empty values muted); Genres and Tags render as
read-only chip rows (genre chips slightly brighter); the "Auto, Combat" select is labelled
"Auto (Combat)" and now spans the row, helper note gone; "Categories" preview under its label;
Artwork thumbs enlarged to 52px with a check badge, background thumbs use landscape 70×40 tiles;
the "Completed / abandoned…" footer note removed.
Hallmark: 0 `.wz-` / wizard JSX findings after the pass.

## OCR review findings fixed (2026-12-20)

`ocr review 9faf3f34..HEAD` returned 18 comments; fixed:
- Store check badge had no `content`/`position` after the badge rework → restored (now renders).
- `.btn:disabled` colour override broke `.btn-primary:disabled` ink → `.btn-primary:disabled` keeps
  `--wz-on-amber`.
- Focus ring: `outline: none` on wizard inputs replaced with a real outline (forced-colors safe).
- `.wz-metastat-line em` 9px → 11px (was winning over `.wz-metastat em` bump).
- `.wz-warn` now uses a dedicated `--wz-warn` token; IGN badge + Search button use the amber ramp
  (`--wz-amber-glow`/`--wz-amber-deep`), no accent→accent flat gradient.
- Removed `.wz-name-row:focus-within` halo (fake focus on Search while input autofocused).
- JSX: single-sub modes default their sub via `firstSubFor()` (Local keeps Co-op when metadata
  omits sub); play-style words filtered at merge time from tag options + selection (no hidden
  selected tags); dead `howto`/`usingSteamData` state removed; summary date + sub label hoisted
  (no nested ternary, no double `subLabelFor`); review chips use `.size`; `changeName` clears stale
  lookup results so the no-results headline matches the query.
- Removed 20 dead CSS rules (`.wz-lede*`, `.wz-switch-text*`, `.wz-blank-tags*`, `.wz-group-head/hint`,
  `.wz-review*`, `.wz-artopt-on` typo).

Second OCR pass (fix commits) → 4 low findings, all fixed: `pickMode` reuses `firstSubFor`; merged
the duplicated `.wz-artrow-bg .wz-artopt-none` rule; added app-level `--accent-ink` for
`.btn-primary:disabled`; user-typed tags now lead `uniqueByCase([...addedTags, ...TAG_SUGGESTIONS])`
so casing matches `tagNames`.

## Playnite-style artwork system: Icon / Cover / Background with image search (2026-12-20)

- **Three artworks** everywhere: `icon`, `cover`, `background` (media kinds already existed in the
  DB). Wizard state `artIcon/artCover/artBackground` → create payload `artwork {icon, cover,
  background}`; `PlayniteLibrary` downloads all three via `artworkFromUrl`; the detail pane shows
  the icon in the title row (`pnd-appicon`).
- **Search engine for artwork**: new service `GET /api/art/search?q=&kind=icon|cover|background|any` (`any` = unshaped web image search for store icons: raw query, no aspect shaping, no size probe, up to 50 results on page 1)`
  (launcher-services `providers.art_search`, 6h cache) aggregating Steam CDN assets (library_600x900
  cover, library_hero + page background + screenshots, client icon via steamcmd `common.icon`), IGN
  art (square primary for icon; gallery + primary for background) and a general web image search
  (Bing images via curl_cffi, kind-aware suffix: icon png / cover art / wallpaper). Results carry
  `url/thumb/title/source` plus a `sources` map. Client helper `discoverApi.searchArtwork()`.
- **Shared `ArtworkSearch.jsx` component**: row = preview thumb + label + Search/None (+ optional
  Choose file); panel = query + Search, "or paste an image URL" + Use URL, shimmer skeletons, error
  / empty notes, aspect-correct result grid (icon square contain, cover 2:3, background 16:9).
  Used by the wizard Review step (three rows) and the Edit game dialog (`ArtworkField` now wraps
  it for icon/cover/background — file picker kept, URL picker moved inside the panel).
- Gotcha: the edit dialog is a `<form>` — ArtworkSearch must not render nested `<form>` elements
  (submitting bubbled to the dialog and closed it); it uses divs + Enter key handlers.
- Verified: wizard review 3 rows; icon search returned 20 results in 2.1 s; picked IGN art;
  create saved icon.jpg/cover.jpg/background.jpg + media rows; edit dialog shows 3 artwork fields
  with 20 search results; detail pane renders the app icon; sloplint 0 wizard/artp findings;
  592 client tests; services pytest 24 passed.

## Artwork "More results" + category algorithm v2 (2026-12-20)

**Artwork search**
- Service `/api/art/search` gained `page` (1–10): page 1 = Steam CDN assets (now with 2x
  `library_600x900_2x` cover + `library_hero_2x` hero) + IGN art + first web page; later pages hit
  Bing's `first = 1 + 35·(page−1)` offset and return only web images. Response carries `page` and
  `hasMore`; cache key `art:<kind>:<norm>:p<page>`.
- Smarter query suffix: kind keywords are only appended when the user hasn't already typed
  icon/logo, cover/box art, wallpaper/background. Results dedupe by URL; dead thumbnails hide
  themselves (`onError` → `.artp-broken`).
- Picker: **More results** button (appends + dedupes, shows Loading…, hidden when `hasMore` false).
  Verified: GoW icon search 26 → 54 items after More.

**Smart genre category algorithm v2** (`categories.mjs`)
- Diagnosed why GoW/Ragnarök/TLOU landed in Combat: genre labels (Action/Adventure/RPG) scored 5
  each and additive regex matches let several broad hits outvote a single `Story Rich` tag.
- v2: curated per-bucket **Steam tag weights** (`BUCKET_TAGS`: Story Rich 16, Souls-like 9,
  Metroidvania 12, Roguelike Deckbuilder 12 …), curated genre weights (`BUCKET_GENRES`: Action 1,
  Adventure 1.6, Strategy 6 …), rank scaling (#1 tag ×1.25 → tail ×0.35), regex rules only as a
  low-weight fallback for tags not in the tables (new Steam tags keep working).
- Dynamic: `bias` map (`bucket|token` → count) from the user's manual overrides is added to the
  score; the Review step's bucket select now records the choice (learning, key
  `msp:bucketLearning:v1`) and remembers it per title (`msp:bucketOverrides:v1`) for the next add.
- Verified picks: GoW / Ragnarök / TLOU1 / TLOU2 → **Story Rich**; Hades, Elden Ring, Dark Souls III,
  Dead Cells, Isaac → Combat; Hollow Knight, Celeste → Platformers; RE7 → Horror; Slay the Spire,
  Balatro → Deckbuilders; Portal 2 → Puzzle; P5R, RDR2, Cyberpunk → Story Rich; Factorio, Civ VI,
  Stardew → Strategy & Management. 592 unit tests pass (categories tests expanded).

## Artwork resolution guidance + Scan folder bulk import (2026-12-20)

**Artwork resolution**
- `/api/art/search` results now carry `w`/`h` (pixels). Steam assets ship known dimensions
  (cover 600×900 / 1200×1800, hero 3840×1240 / 7680×2480, screenshots 1920×1080); everything else
  is probed server-side with a 64 KB HTTP Range read and a header-only parser (PNG/GIF/JPEG/WebP)
  in `providers.probe_image_size` (8-way thread pool, failures just omit dims).
- The picker shows a resolution badge on every tile (amber + `is-low` border when below the
  recommendation), `Recommended 512×512 / 600×900 / 1920×1080 or larger` next to each artwork label,
  and the chosen image's own resolution (measured on preview load) with a "below recommended" note.
- Fixed on the way: the legacy `.btn-primary:hover { background: #8df0cd }` rule was turning every
  primary button mint on hover — now the amber gradient stays.

**Scan folder (Ascendara-style bulk import)**
- Playnite library toolbar gained **Scan folder** (`pnl-scan-folder`) → new `FolderScan.jsx` modal:
  path + Browse… + Scan, `N games found · N new` summary with Select all/Deselect all, checklist of
  detected games (name + executable), "In library" / "Updates existing" badges, skipped-folders
  disclosure, then **Add N games** → `Added N games` result and library refresh.
- Backend: `library-import.scanFolders` now understands three folder layouts (root/Game,
  root/Publisher/Game×2+, root itself as a game); new pure helpers `scanFolderDetail` (per-game
  new/linked/existing status) and `importFolderPick` (imports only ticked folders, never flags
  other games missing); IPC `msp:import:scanFolder` / `msp:import:importFolder`; preload
  `importLibraries.scanFolder(root)` / `importFolder(root, dirs)`.
- Verified e2e: synthetic library (Game Alpha + Publisher/Game Beta + Publisher/Game Gamma + Tools)
  → 3 found / 3 new / all ticked → Added 3 games; cleanup done; 592 client tests, services pytest
  24 pass.

## Run settings: How to run, Installation, Scripts + Scan folder inside Add game (2026-12-20)

- **Scan folder** moved out of the library toolbar into the Add game wizard's source switch
  (third card `wz-source-folder`, opens the same `FolderScan` dialog and closes the wizard).
- **Schema v9 `game-run-settings`**: `games.install_dir`, `install_size_bytes`, `tracking_mode`
  (folder default / process / none), `script_pre_launch`, `script_post_launch`, `script_post_exit`.
  `library.getGame` exposes `installDir`, `installSizeBytes`, `trackingMode`,
  `scripts { preLaunch, postLaunch, postExit }`; `updateGame`/`createGame` accept them.
- **Edit game → How to run**: runner select (Native / Proton / Wine / Shell command / Steam link),
  executable + Browse…, arguments. Saves a `launchConfig` only when the game already had one or the
  user touched the fields. `buildLaunchPlan` now falls back to `game.installDir` as the working
  directory (explicit `workingDir` still wins), so relative executables resolve inside it.
- **Installation**: installation folder + Browse… + Calculate size (`msp:library:dirSize` →
  `library.folderSize`, recursive walk, symlinks skipped, returns `{ path, bytes, files }`),
  readout in B/KB/MB/GB, and playtime tracking select.
- **Playtime tracking**: `folder` (default; watches /proc exes under the install folder after the
  launched wrapper exits via `launch.folderProcessRunning`, 5 s poll), `process` (session ends with
  the launched wrapper), `none` (no session recorded). Sessions still heartbeat every 30 s.
- **Scripts**: run through `/bin/sh -c` with `MSP_GAME_ID`, `MSP_GAME_NAME`, `MSP_INSTALL_DIR`,
  `MSP_RUNNER` env and cwd = install folder; Before start blocks the launch (120 s cap), After start
  and After exit are detached. Verified e2e: stub game got `--fullscreen --test-arg`, pre/post/exit
  markers written, playCount 1, 2 s tracked, tracking none skipped the session; 595 tests pass.

## Hallmark + OCR pass on the artwork / scan-folder / run-settings work (2026-12-20)

- **Hallmark** (`sloplint --genre atmospheric --scope app`): new CSS block and all changed JSX back to
  0 FAIL/REFLEX/WARN (legacy baseline in `shell.css` / `PlayniteLibrary.jsx` untouched). Fixes:
  `FolderScan` summary/result copy lost its middle dots, "Don't track" became "No tracking", the
  legacy emoji placeholder in `GameForm` became plain text, duplicate appended `.artp-label` /
  `.artp-dim` / `.fscan-*` overrides consolidated.
- **OCR review** (`ocr review --from 4c012ceb --to HEAD --audience agent`, session
  `1ceb0a21-9a96-43bb-9400-6fdad84b43d6`, 44 comments) — applied:
  - `launch-ipc`: running slot reserved before the awaited pre-launch script (double Play rejected,
    `stop()` aborts the pending start); heartbeat lives until `finishEntry`; `entry.stopping` skips
    folder tracking; folder poll has a 5 s hand-off grace + 12 h hard cap and finishes once a seen
    folder process exits; scripts spawn detached and are killed by process group on timeout with
    exit codes logged; installDir `~` expanded; `stop()` on a pending launch returns stopped.
  - `launch.js`: `folderProcessRunning` resolves symlinks and also matches `/proc/<pid>/cmdline`
    (scripts, AppImages, wine wrappers), safe prefix for `/`.
  - `library.js`: `folderSize` returns `truncated`; partial `scripts` updates only touch the keys
    sent.
  - `library-import.js`: `subdirectories` reports readdir failures as warnings; root-as-game only
    when no child yields a game, single generic sub-folder (Game/bin) named after the root,
    publisher probe stops at 2 hits; `scanFolderDetail` status map (no nested ternary);
    `importFolderPick` warns about selections that vanished; imports backfill `installDir`.
  - UI races: `ArtworkSearch` + `FolderScan` use a generation token; `GameForm` size result is
    ignored when the folder changed; `ArtworkSearch.choose` validates http(s) and clears the URL
    field; wizard learning revision invalidates the bucket memos; dead `artOptions` removed;
    emulator runner option added; artwork uploads use `Promise.allSettled`.
  - Docs/tests: `docs/ipc.md` gained dirSize/scanFolder/importFolder + run-settings tables;
    `tests/e2e/library-smoke.mjs` uses the new artwork picker test ids; new unit tests for layouts,
    scanFolderDetail/importFolderPick, folderProcessRunning, script partial update, learning
    helpers. 601 tests, 600 pass, 0 fail.
  - Skipped: `folderSize` stays synchronous (capped + truncated flag), `tracking_mode` CHECK
    constraint (v9 already applied — JS validation enforces), deletion of legacy dead `.art-*` /
    `.wz-artpick*` CSS.

## Wizard: source tabs, metadata gate, Scan folder inline, How to run step (2026-12-20)

- Source switch labels: **Search game** | **Custom entry** | **Scan folder** (3 columns in one row).
- **Scan folder is a wizard source mode now**: step 0 swaps its body to the folder scanner
  (path + Browse + Scan, found/new summary, checklist, skipped disclosure) inside the same modal;
  switching tabs back and forth keeps both the metadata and the scan results. The stepper is hidden
  while scanning; the footer primary button becomes **Add N games** (`wz-folder-add`) → imports the
  ticked folders (`importFolder`), refreshes the library and closes the wizard. `FolderScan.jsx`
  modal and the `pnl-scan-folder` flow are gone.
- **Next gating**: metadata mode requires a fetched metadata card (`meta`), custom entry requires a
  name, scan folder requires at least one ticked game (typing alone no longer enables Next).
- **New "How to run" step** (step 4 of 5: Game entry → How you play → Store → How to run → Review)
  reuses the shared `RunFields.jsx` component (also used by Edit game): Runner (incl. Emulator),
  Executable + Browse, Arguments, Installation folder + Calculate size, Playtime tracking, and the
  Before start / After start / After exit scripts. `create` sends `installDir`, `installSizeBytes`,
  `trackingMode`, `scripts`, and `launchConfig` (when the user touched runner/exe/args).
  Test ids: `wz-run-section`, `wz-launch-runner`, `wz-launch-exe`, `wz-launch-args`,
  `wz-install-dir`, `wz-install-size-btn`, `wz-install-size`, `wz-tracking`, `wz-script-pre/post/exit`.
- Verified e2e: Next disabled while typing / before picking a metadata result; enabled after the
  metadata card; no-result search stays disabled until switched to Custom entry; Scan folder inline
  (single modal, stepper hidden, results kept across tab switches); How to run saved and read back
  (runner native, args `--wiz-arg`, installDir, size 84 B, tracking process, pre script); folder bulk
  import added 3 games with installDir + executable. 600 tests pass.

## Wizard: duplicate warning, merged Play+Store step with multi-store, premium How to run, AnkerGames×Ascendara scan (2026-12-20)

- **Duplicate warning**: the wizard loads the library names on open; typing/picking a name that
  already exists shows an amber banner on step 1 (`wz-dup`: "Already in your library. Adding it
  again creates a second entry.") and again on Review (`wz-dup-review`). Duplicates stay allowed
  from Search game / Custom entry — only Scan folder refuses them.
- **Steps are now 4**: Game entry → How you play → How to run → Review. The standalone Store step
  is gone; the store tiles live inside "How you play" and are **multi-select** (`stores[]`):
  every picked store becomes its own `Store: <brand>` category (`storeCategories` /
  `buildSmartCategories({ stores })`), `source` joins the labels. Steam still pre-picks itself
  when metadata carries an app id (adds, never replaces).
- **How to run rebuilt as `RunFields` cards** (shared by the wizard step and Edit game, Hallmark
  clean): runner tiles (Native · Proton · Wine · Command · Steam · Emulator, radio group), runner
  aware executable label/placeholder, Arguments with optional tag, Installation card with a size
  chip ("Size not measured" → "Measuring…" → `12.4 GB` + "Measure again"), 3-way playtime-tracking
  segmented control with a dynamic hint, and the three scripts folded into a "Launch scripts"
  disclosure that opens by default only when a script exists.
- **Scan folder — AnkerGames × Ascendara**:
  - *Where to look*: a folder list persisted in `localStorage msp:scanFolders:v1` (first run seeds
    `~/Games` + Steam library `steamapps/common` folders via `msp:import:suggestRoots`), each row
    with free space from `msp:import:diskFree` (statfs), add (`pickDirectory`) / remove, note
    "Checks up to 4 folders deep. Nothing is moved or changed."
  - *`scanFolderCandidates({db, roots})`* walks each root 4 deep, returns groups `sure` / `likely`
    / `possible` with per-row evidence, appid and **every executable in the folder**:
    Sure = folder name or embedded Steam App ID matches a Steam record (installed manifests +
    Steam library rows); Likely = embedded `steam_appid.txt` / `*.ini` AppId with no record;
    Possible = names only. Anything `planEntry` would link/exist on is **skipped** and counted in
    `counts.alreadyInLibrary` (folder scan never adds duplicates). Overlapping/nested roots are
    merged; missing roots reported in `skippedRoots`.
  - Results show stats chips (`found / selected / already in library`), three tier groups (Sure =
    "Matches a Steam record", Likely = "Embedded Steam App ID", Possible = "Check these"), a
    checkbox per row (Sure/Likely pre-ticked, Possible never), an executable `<select>` when the
    folder holds several executables (Ascendara-style), and "Not this game" to dismiss a row.
  - Footer "Add N games" → `importFolderSelections({ selections })` imports the ticked folders
    with the chosen executable, backfills `installDir`, never flags unpicked games missing.
- Tests: new `scanFolderCandidates` / `importFolderSelections` and multi-store
  `buildSmartCategories` cases (603 tests, 602 pass). Verified e2e: duplicate banner, two-store
  creation (`Store: GOG` + `Store: Steam`, source "Steam, GOG"), proton runner + args +
  install size + process tracking + pre script saved from the wizard; scan found 2 / 1 already in
  library, offered 2 executables, imported the chosen one and excluded the library game.

## Scan folder deep polish + duplicate warning beside Next + Not this game picker (2026-12-20)

- Duplicate warning moved next to the footer CTA (`wz-dup-foot`, left of Next on step 0, same row);
  the duplicate body banner on step 0 was removed (Review keeps `wz-dup-review`).
- **Not this game** now opens the `fscan-pick` dialog (portal to body, covers the viewport, Escape
  closes and restores focus): prefilled search of the IGN catalogue, result rows with cover art, plus
  **Add as its own game** (restores the detected folder name via `detectedName`) and
  **Remove from scan**. Picking a result overrides the row's name/evidence ("Chosen by you: X"),
  keeps the original detection tier, ticks the row; overrides live in `scanOverrides`.
- Backend `scanFolderCandidates` rows carry `root`, `rootName`, `relativePath` so the UI shows
  `rootName/relative` (separator-safe on Windows) instead of the full path; possible rows no longer
  carry the "names only" evidence (it moved to the Possible group sub-line).
- Premium pass: Where-to-look panel header (icon tile + title + subtitle + neutral Add a folder…),
  folder rows with tile/name/path/free-space pill, skeleton shimmer while scanning, stats pills
  (found / selected / in library, skipped), tier cards with color-coded left rule (green Sure, ice
  Likely, amber Possible) and count beside the title, custom amber checkbox, relative paths,
  single-executable metadata label vs executable select, per-row Not this game, themed slim
  scrollbars. One primary CTA only: the source-panel Scan button demotes to a neutral "Scan again"
  once results exist; the footer Add N games stays the sole amber primary.

## Official launchers, cleaner scan, optimized artwork (2026-12-20, commits 682e7eb8 + eaa53342)

- **Official launchers**: `mspGameLaunchers {steam, epic, gog}` (`src/shell/launchers.mjs`,
  `LAUNCHERS_SETTING_KEY`, `LIBRARY_CHANGED_EVENT`). Onboarding gained step 3 "Game launchers"
  (suggested all on; Skip/early "Go to Library" never persist or import). Settings has an
  "Official game launchers" card with the same toggles, per-toggle progress + result note,
  checkboxes disabled until settings load and while a sync runs. Enabled launchers are synced at
  app start (Layout, once per run after settings resolve) and when toggled on; new games refresh
  the Library via the event. Backend `scanSource("epic"|"gog")` filters the Heroic scanner to one
  store (warnings scoped to that store too).
- **Scan folder cleanup**: `JUNK_DIR` (`_*`, `*redist*`, directx, vcredist, dotnet, installers,
  EasyAntiCheat, BattlEye, UnityCrashHandler, soundtracks, docs…) filtered from candidate
  folders, `scanFolderRoot` and `collectExecutables`. Official launcher install paths
  (db external_entries + live scanSteam / scanHeroic / scanLutris, canonicalPath/realpath) are
  excluded from both `scanFolderCandidates` (`counts.officialSkipped`, wizard chip "N launcher
  games skipped") and `scanFolders`/`scanFolderRoot` (Library → Import libraries card). First-run
  scan suggestions no longer include Steam common folders (only ~/Games).
- **Artwork optimization**: `saveArtwork` runs `optimizeArtwork` (Electron nativeImage): downscale
  to fit both width and height — background 3840×2160, cover 1200×1800, logo 1536×1536, icon
  512×512 (never upscales; PNG stays PNG so alpha survives, else JPEG q92; the real format is
  sniffed from the magic bytes, not the Content-Type or extension; the fit uses the decoded size
  so EXIF-rotated JPEGs don't stretch; in-cap PNGs skip the decode, >80M-pixel images throw
  "Image is too large (max 80 MP)", empty encode falls back to original bytes). The detail
  banner paints in a 16:9 `.gd-bg` band at the top of the pane — not `background-size: cover`
  over the whole tall scroller, which upscaled 16:9 art 1.3× on tiled 1369×1413 panes.
  `.pnd-bg` no longer blurs/scales the banner (crisp cover art, brightness .58; `.pnd-art-bg`
  crisp too). Services `/api/art/search` sorts results by `_art_fit`: pixel area weighted by
  aspect fit (wide for background, portrait for cover, square for icon) so the top pick is
  never a 720p thumbnail or square art for a background. Existing God of War / Ragnarok entries
  re-downloaded from Steam hero 2x (2560x827 background) + library cover 600x900.
- Tests 608 (607 pass): junk + official skip in scanFolderCandidates and scanFolders, epic/gog
  source filter, launchers.mjs normalize/sync/error/event.

## Launch method clarity, Proton layers, install-folder autofill, hi-res default artwork (2026-12-20)

- `RunFields`: Launch method tiles reduced to Native · Proton · Steam · Command (Wine and
  Emulator hidden for new picks, shown only when a game already uses them; Emulation lives in
  Library → Emulation). Each tile has a one-line note; the field is labelled "Launch method".
  Typing/browsing an `.exe` flips Native↔Proton automatically (`inferRunner` in `runHelpers.mjs`);
  `.sh`/`.AppImage` picks Native. Proton shows a **Compatibility layer** select from the new
  `msp:launch:protons` IPC (`launch.collectProtonBuilds()`: newest GE-Proton, then CachyOS, then
  others) — Auto uses the newest build; a specific pick persists as `launchConfig.env.PROTONPATH`.
- **Installation folder autofill**: pointing the executable fills the install folder from its
  parent (`deriveInstallDir` steps out of bin/Binaries/Win64/… up to 3 levels) unless the user
  edited the folder; browsing an executable also measures the derived folder.
- **Broken native Windows launches fixed at the root**: `buildLaunchPlan` routes `native` + `.exe`
  through Proton automatically; DB migration v10 rewrites existing `native` + `.exe` rows to
  `proton` (the re-added God of War: Ragnarok entry now launches via umu-run + GE-Proton 11-18).
- **Hi-res default artwork**: choosing metadata now fetches best-fit hi-res cover/background from
  `/api/art/search` (Steam 2× assets first) instead of the 720p IGN gallery thumbnail; manual
  artwork picks win. The new Ragnarok entry's background/cover were re-fetched from Steam 2322010
  (2560×827 banner, 600×900 cover).
- Tests 612 (611 pass): runHelpers (deriveInstallDir/inferRunner), launch native-.exe→Proton,
  collectProtonBuilds order, schema v10 assertions.

## Fix: re-added game artwork + Edit game crash (f2fd64d1, 2026-12-20)

- **Default artwork was still a coin flip**: `applyDefaultArt` took the raw first art-search
  result, which for "God of War: Ragnarok" was an 8K web wallpaper that timed out on download
  (silently swallowed by `Promise.allSettled`), leaving no background media, and a 1200×2588 web
  poster as the cover. Now metadata with a `steamAppId` sets the deterministic official Steam 2×
  assets (`library_600x900_2x.jpg` cover + `library_hero_2x.jpg` background) directly; only
  metadata without an app id falls back to art search, where Steam results and
  aspect-correct (`w ≥ 1280 && w ≥ h·1.3` for backgrounds, portrait for covers) results are
  preferred over arbitrary web hits. Artwork download failures in `PlayniteLibrary` now log a
  warning instead of vanishing. The Ragnarok entry was re-fetched (2560×827 background,
  600×900 cover) and shows the crisp hero banner again.
- **Edit game crash**: `GameForm` rendered `ratingOptions.map(...)` but the constant was never
  defined — opening Edit game threw `ReferenceError: ratingOptions is not defined` and unmounted
  the React tree (blank launcher). Restored `const ratingOptions = [1, 2, 3, 4, 5]`.

## Fix: artwork 403 downloads + overlapping picker grid (dabe96a8, 2026-12-20)

- `artworkFromUrl` now sends browser headers (Chrome UA, Accept image/*, Accept-Language,
  Referer = host origin, retry with google referer on 401/403); when Electron's network stack is
  still rejected (HTTP 403 — e.g. xtrafondos-style hotlink WAFs block BoringSSL/Chromium TLS),
  the image is fetched with the system `curl` (different TLS fingerprint) via `curlDownload`
  (`-fsSL --max-time 20 -A … -e … -w '\n%{content_type}'`), parsed for type + bytes. Verified:
  a 403 host now saves `background.jpg`.
- Artwork picker overlap: Chrome shrinks `auto` grid rows inside a `max-height` + `overflow-y`
  scroll container when items size with `aspect-ratio` (rows 54px for 134px tiles). Fixed with
  `grid-auto-rows: max-content` on `.artp-grid` (+ `align-items: start`, images absolute-fill).
  Verified: rows 134px + 6px gap, no overlap.

## Scan list v2 + library artwork refresh (54763351, 2026-12-20)

- **Library tiles didn't show changed artwork** because their `msp-artwork://` URL had no version
  query while the detail pane appended `?v=<games.updated_at>` (which library.setMedia bumps on
  every save). Every artwork URL now carries `?v=updatedAt` (PlayniteLibrary tiles, PlayniteDetail
  similar row, library.jsx hover card, MindGame).
- **Possible split**: `possible` tier is now two groups — `possible-single` ("One executable —
  quick check", ≤1 executable) and `possible-multi` ("Several executables — pick the right one",
  multi-exe rows get an amber-tinted executable select). Group testids `fscan-group-possible-single`
  / `fscan-group-possible-multi`; both stay unchecked by default like before.
- **Bulk controls**: filter input (`fscan-filter`) matching name/path/evidence/executables; global
  toggle `fscan-select-all` ("Select all"/"Deselect all"/"Select shown (n)" while filtering) acting
  on visible rows; per-group checkbox + "All" pill (`fscan-group-check-<tier>`) with indeterminate
  state; group count pill shows `selected/total`. Rows sorted A→Z, selected rows highlighted,
  `content-visibility: auto` for 100+ lists.
- Verified e2e on a synthetic tree (2 single-exe, 2 multi-exe): groups split 0/2 + 0/2, filter
  narrows to 2, group select → 2 selected, select-all ↔ deselect-all toggle 4↔0.

## Hallmark pass, single scroll region, OCR fixes (25f676c8 + e051c934, 2026-12-21)

- Hallmark/sloplint on the new scan block: fixed the only new finding (`39a` disabled button
  relied on opacity — now uses faint text + transparent surface).
- **Scroll trap fixed**: the per-group `.fscan-list` scroll areas (`max-height` + `overflow-y`)
  nested inside the wizard's `.wz-body` scroller trapped the wheel; after reaching the bottom,
  wheel-up scrolled the inner list instead of the modal. Removed inner scrolling entirely — one
  scroll region (`.wz-body`), plus dropped `content-visibility` whose height estimates caused
  scroll jitter. Verified: 120-row scan → body scrollTop 0 → 6638 → 0 on wheel.
- OCR review over f4fa6b50..HEAD produced 12 findings, all addressed: `explorer()` and
  `relatedGames()` now return `updatedAt` (without it the `?v=` on library tiles was a constant
  no-op); filter-aware bulk button labels ("Select shown (n)" / "Deselect shown (n)"); per-group
  All checkbox and selected/total pill now act on the full tier (not just filtered rows) so hidden
  selections are consistent; `scanFilter` reset in resetScanResults + open effect; filter input
  aria-label; `item.executables || []` guard; `scanSomeVisibleSelected` removed; nested ternary
  replaced with `scanSelectAllLabel`; mixed checkbox dash resets inherited border; duplicated
  `.fscan-group-title` dropped.

## Fix: duplicate scan entries across tiers — one folder = one game (2026-12-21)

- Symptom: Phantom Blade Zero (PBZ.exe) appeared twice — once in the embedded-app-id group
  (badge Sure) and once in the single-executable Possible group (badge Likely) — because the
  scanner walked every sub-folder and emitted a candidate per executable-bearing directory
  (`steam/` and `platform/steam/` each became its own game).
- Dynamic fix in `library-import.js` `collectRootCandidates` (used by `scanFolderCandidates` and
  the legacy `scanFolderRoot`): each top-level folder under a scan root is ONE game — all
  executables inside are collected into its Executable list and embedded Steam App IDs are
  detected across the whole folder (depth 4, 800-entry budget, junk/engine folders skipped).
  A folder is only expanded as a publisher layout when ≥2 sub-folders each hold a game with a
  DIFFERENT executable name; same-named executables (steam/PBZ.exe + platform/steam/PBZ.exe) stay
  alternative launches of the single game. No hardcoded game names/paths.
- Verified on the real `/mnt/games/drmfree` root: Phantom Blade Zero appears once (likely,
  installPath `/mnt/games/drmfree/Phantom Blade Zero`, executables [PBZ.exe, PBZ.exe, …]);
  zero entries named `steam`/`platform`. Tests 613 (612 pass) incl. new nested-variant + publisher
  regression test.

## Fix: TLOU2 helper sub-folders split the game + App ID 480 (2026-12-21)

- Follow-up to the scan dedupe: a folder that has its OWN game executable (directly or in a
  generic bin/ folder) is now always ONE game — publisher expansion only runs when the folder has
  no direct executable. That stops helper sub-folders like `t2r-steam/` and `t2r-maps/` (distinct
  exe names) from being expanded into separate `t2r-steam` entries; `The Last of Us Part II
  Remastered` returns as one entry with all 7 executables in its Executable dropdown (tlou-ii.exe
  first) and its steam_emu.ini App ID 2531310.
- `detectEmbeddedAppId` ignores App ID 480 ("Spacewar" placeholder used by cracks/Goldberg), so a
  stray `steam_appid.txt` containing 480 no longer promotes a folder into the Sure/Likely tiers.
- Tests 614 (613 pass).

## Premium shared dropdown — all native selects replaced (60b2f86c, 2026-12-21)

- Native `<select>` popups in Electron/GTK rendered their option text invisible in the dark
  theme (readable only on the hovered row). Added `src/shell/Select.jsx`, a drop-in replacement:
  styled trigger button (token surface, chevron rotates, amber/accent focus ring), portalled
  fixed listbox with solid `--surface-2` card, rounded option rows, hover/active accent tint,
  check mark + bold on the selected option, type-safe option parsing from native `<option>`
  children, keyboard support (open with Enter/Space/Arrows, Arrow/Home/End move, Enter/Space
  choose, Escape closes and refocuses, outside click closes), auto flip-up + viewport clamping,
  scroll/resize reposition, `aria-combobox`/`listbox`/`option` wiring. Same `value` +
  `onChange({target:{value}})` contract as `<select>`, so all 20 call sites in 11 files were
  swapped mechanically (Plugins, pages Settings, RecompImport, wizard exe + bucket, GameForm x5,
  library filters x3, MindGame, Downloads x3, RunFields proton layer, LaunchOptions,
  PlayniteLibrary bulk status). CSS block `.msp-select*` (opaque menu — no backdrop-filter
  ghosting). Verified e2e: scan executable menu shows both options legibly with check on the
  selected one, click + keyboard change the value; GameForm rating dropdown opens with 6 options
  and picks 3/5. Tests 614 / 613 pass.

## Scan row executable column — dynamic overflow fix (9e06ffc7, 2026-12-21)

- Long executable names (ELDEN RING NIGHTREIGN, Palworld) expanded their dropdown past the
  column and wrapped the row into an extra line because `.msp-select-btn { max-width:100% }`
  out-ranked `.fscan-exe { max-width:150px }`, and the button grew to its content.
- Dynamic layout: every scan-row dropdown now sits in a fixed `clamp(150px, 26vw, 230px)`
  column (same width for every row), the trigger label ellipsizes cleanly with the full name as
  a `title` tooltip, and menu options wrap (`white-space: normal; overflow-wrap: anywhere`) so
  arbitrarily long executable names stay readable in the open list. Single-exe metadata uses the
  same clamp. Row height stays constant; no horizontal overflow.
- Bonus from the same scan: executable names matching SUPPORT_TITLE (artbook/soundtrack/DLC…)
  are excluded from the executable candidates, and scoring now also credits a folder name that
  ENDS WITH the exe name — ELDEN RING NIGHTREIGN now defaults to `nightreign.exe` instead of
  `Digital Artbook & Mini Soundtrack.exe`. Tests 614 / 613 pass.

## Playnite-style metadata enrichment (dynamic, library-wide)

Playnite runs metadata plugins at import and refreshes them on launch. MySweetLauncher now has the
same loop in `src/shell/enrich.mjs`, triggered by `Layout.jsx` 3 s after app start and after every
library change (scan import, wizard create, launcher sync, Refresh button; debounced):

1. **Candidates** — NEW entries only: every game whose `needsEnrichment` says so — no mark yet
   (fresh import/scan), renamed since the last pass, or a metadata-policy bump (Epic catalog,
   artwork policy, link sweep, Steam about backfill). A marked entry is never re-checked on a
   timer (the 6 h / 24 h / 30 min retries were removed on 2026-12-26: they re-integrated the
   whole library on every launch once the library grew past a few hundred owned games). Manual
   "Refresh metadata" in Edit game still re-runs a pass on demand. Emulator/ROM entries are
   skipped. Works for every source: folder scans, Steam, Epic, GOG, Lutris, manual imports.
2. **Fetch** — IGN search (`searchTitle` strips trademarks/edition noise, `pickBestIgnResult`
   prefers exact + PC matches) → IGN detail (description, developer, publisher, release date,
   link, genres, square image, `steamAppId`); `/api/how-to-play` (by IGN name or app id from
   importer/Steam link/IGN) → Steam genres, SteamSpy tags (mode words and genre names filtered
   out), play mode, build version.
3. **Merge safely** — only empty fields, or fields that still equal the value this engine wrote
   earlier, are updated; each mark records the applied values (`applied`) so a later refresh
   updates stale metadata without clobbering the owner's edits. Adds a missing `Store:` category
   (from the importer source) and a missing `Playable:` category (smart bucket) without removing
   existing ones. Adds an IGN link when absent.
4. **Artwork** — Steam CDN `library_600x900_2x` / `library_hero_2x` for app-id games with
   `library_600x900` / `library_hero` fallbacks; when a CDN URL 404s or a search host blocks the
   download, the next ranked art-search result is tried (up to 8). Icon from IGN image.
5. **State** — marks live under localStorage `msp:enrichMarks:v1` (name, at, none, applied);
   failed batches back off after 3 consecutive service errors. The engine notifies the UI
   through `LIBRARY_CHANGED_EVENT`, so tiles/rows/detail refresh live without a manual reload.
6. **Detail view** — `PlayniteDetail` now renders a Tags chip row beside Genres.

Live verification on the owner library: 78/78 games have description, genres, cover, background
and categories; 42 have Steam tag sets (unmatched titles keep IGN genres and retry on later
launches); a freshly created "Hades" probe entry was enriched automatically after dispatching
`msp:library-changed` (description, 4 genres, 12 tags, 3 artwork kinds, Store/Playable
categories). Tests 621 / 620 pass.

## Startup official-launcher scan + persisted shell settings

Goal: every launch scans the official launchers enabled in settings (Steam / Epic / GOG) and
imports newly installed games automatically.

- Root cause found while testing on a fresh data dir: `SettingsManager.loadSettings()` only
  keeps keys present in `defaultSettings`, and the shell keys (`mspGameLaunchers`,
  `mspOnboardingDone`, `mspTheme`, `mspAccent`, `mspDensity`, `mspThemeTokens`, `mspCoverSize`,
  `mspHideNames`, `mspLibraryZoom`, `mspLibraryHubZoom`, `mspAfterLaunch`, `mspAfterClose`, `mspWishlist`,
  `mspRomRoots`) were missing from the defaults — so they were written to disk but dropped on
  every restart. `getSettings()` returned no launcher toggles, so `normalizeLaunchers(undefined)`
  became all-false and no startup scan ran (and the onboarding flag / theme / shell prefs reset
  each launch). All shell keys are now in `defaultSettings` with the same fallbacks the UI used.
- `Layout.jsx` scans enabled launchers on mount (every app start) and re-applies whenever the
  saved launcher toggles change (`settings-updated` from onboarding or the Settings card).
- `syncGameLaunchers` shares in-flight scans per launcher (startup scan + Settings toggle can
  overlap); `syncEnabledLaunchers()` reads the saved toggles for the manual Refresh button.
  A successful import dispatches `msp:library-changed`, which reloads the library and triggers
  metadata enrichment for the new entries.
- Isolated-startup verification: fresh XDG data/config with `mspGameLaunchers` all true → 7 Steam
  entries imported automatically on first start, no onboarding wizard, settings readable via
  `getSettings()`; deleting one entry and relaunching re-imported it on startup.
  Tests 622 / 621 pass (dedupe + saved-toggle test added).

## Artwork quality policy v2 + integration progress bar

- **Progress bar**: `src/shell/integration.mjs` holds background-task tokens; `Layout.jsx` renders a
  bottom-center glass progress widget (`data-testid="integration-progress"`, role=progressbar) while
  the official-launcher scan runs (indeterminate “Scanning official launchers · Steam”) and while
  metadata/artwork enrichment runs (`Integrating games · 28 / 77 · 36%` + current game). Enrichment
  reports start/update/end through `integrationUpdate`; the bar disappears when both finish.
- **Artwork shape validation in the main process** (`library-ipc.js`): `artworkFromUrl(gameId, kind, url, constraints)`
  decodes the real file header (PNG/JPEG/GIF/WebP — pure-JS dimensions parser, because `nativeImage`
  cannot decode WebP) and rejects wrong aspect/size before saving. New `library.artworkInfo(gameId, kind)`
  returns saved dimensions. `Accept` no longer advertises AVIF (CDNs were serving AVIF that was
  rejected as "not an image"); unknown content-types are sniffed from magic bytes.
- **Selection** (`enrich.mjs`): cover shape 2:3 (ratio 0.60–0.72, ≥600×800), background 16:9
  (1.45–2.05, ≥1280×640) so ultra-wide 3.1:1 Steam heroes are never used as pane backdrops (they were
  cropped to a narrow zoomed strip = the "condensed banner" look). Console boxes are filtered by
  shape + title/host keywords (PS4/PS5/Xbox/Switch/Steelbook/retail stores), comic/concept/portfolio
  sources (DeviantArt/Wixmp/ArtStation/Squarespace/etc.) and titles are blocked; results must
  mention the game title (tokens must all appear). IGN matching now requires full token equality
  (Invincible ≠ Invincible VS) with a small noise-token allowance for messy folder names.
  Background results span pages 1–2 when page 1 lacks a strong 16:9 candidate; Steam CDN covers are
  tried first for released app ids; SteamGridDB capsule-cards (Steam/Windows framed) are swapped for
  clean "Grid for …" uploads; official Steam screenshots are a fallback. Old applied artwork is
  re-validated against real file dimensions on every run (`ARTWORK_POLICY_VERSION = 2`) and replaced
  when it violates the policy — manual picks clear the mark via `markArtworkManual`.
- **Rendering**: detail pane background is now an `<img>` (`object-fit: cover`, focal 32%) instead of
  a CSS background; tile hover lift no longer scales (`translateY(-3px)` only) so images are never
  re-rasterized on hover; JPEG re-encode quality 92. Verified on the owner library copy: all 7
  problem games now have clean 2:3 covers and 16:9 banners (Avatar, Invincible VS, VOID/BREAKER,
  Mortal Shell II, Phantom Blade Zero, PRAGMATA, 007 First Light, TLOU2), progress bar measured
  2/77→77/77 in 16 s, hover transform scale 1 → 1 (translate only). Tests 625 / 624 pass.

## SteamGridDB fallback for missing covers/banners (policy v3)

- Why covers went missing: upcoming/unreleased games (High On Life 2, Kingdom Rush 6 Genesis TD,
  God of War III Remastered, etc.) have no Steam CDN `library_600x900` capsule yet; art search page 1
  only returned those 404 Steam URLs, so the cover stayed empty.
- `fetchArtworkForKind` now falls back (keyless) to SteamGridDB assets surfaced by our art-search
  service: it queries `${game name} grid` and `${game name} steamgriddb`, keeps only
  `cdn2.steamgriddb.com` results and downloads them through the same shape validator. The raw
  library title (not the edition-stripped metadata title) is used so "III Remastered" stays intact.
- Title relevance is now token-based on the **result title only** (roman numerals normalised — III
  = 3; URLs/hashes ignored so "High on Life" cannot satisfy "High On Life 2"). The first clean
  SteamGridDB grid set is reused before trying the second query.
- Missing artwork is retried on launch when the mark is from an older policy or older than 30 min
  (`ARTWORK_POLICY_VERSION = 3`), so entries that had no cover last time fill in automatically.
- Verified on a fresh copy of the owner library: all 78 games now have cover + background; High On
  Life 2, Happy Wheels, Kingdom Rush 6 Genesis TD and God of War III Remastered all resolve clean
  2:3 covers and 16:9 banners with no platform headers; progress bar 0/3 → 3/3 in 5 s. Tests 626 / 625.

## Folder-scan banner thumbnails

- Every scan result row shows a 16:9 banner thumbnail beside the checkbox/name. With an embedded
  Steam App ID the Steam CDN `header.jpg` is used directly; otherwise the service resolves the app
  id via `/api/how-to-play` and uses the same header, falling back to the ranked background/cover
  art search when no header exists. Loads are lazy (IntersectionObserver) and queued (4 at a time)
  with a per-session cache so 100+ folder scans stay responsive.
