# Vision-gap audit — what's built vs what the owner envisioned (2026-12-20)

**Method:** every requirement line in `mysweetlauncher.txt`, the Playnite-backup design source
(`docs/playnite-backup-audit.md` + `docs/playnite-plugin-integrations.md`) and the living idea list
(`docs/feature-ideas.md`) checked against the actual code, routes and docs on `main` @ `88fb1b9c`.
Verdicts: **DONE** · **PARTIAL** · **MISSING** · **POLISH** (exists, owner judges the feel).
Each gap has an id — mark the ones to schedule.

## Already aligned with the vision (no action)

| Vision line | Evidence |
|---|---|
| Gopeed downloads + VPN/proxy + Tor option, magnet/link only, no DRM-free browsing | Phase 8 (`docs/downloads.md`), proxy profiles with egress probe |
| Sailing guides | Guides page — 9 guides (`guides.json` in services) |
| Crack status | Discover detail (`dd-crack`) |
| Discover detail: ProtonDB, HLTB, achievements, controller support, languages, install size, sysreq, pricing | `discover.jsx` facts + services `/api/game/:id` |
| Emulator shelf: 9 consoles, profiles, autodetect, saves folders, launch | Phase 6 (`docs/emulation.md`) |
| Achievement watcher (Goldberg/GSE/EMPRESS/CODEX/RUNE/OnlineFix/Hoodlum + native) + PlayniteAchievements import (30,306 defs, 1,164 unlocks) | `docs/achievements.md`, `docs/playnite-plugin-integrations.md` |
| Playnite plugin ports (21 picked: PA cache, HLTB, SystemChecker, Steam extras, hover card, MindGame, Year in Review, related games…) | `docs/playnite-plugin-integrations.md` |
| Home screen with hero/continue/recent/favourites/collections/deals/trending + row customizer | Phase 10 (`docs/home-and-themes.md`) |
| FastAPI services | `MySweetLauncher-services` (FastAPI) |
| Dynamic to upstream (Ascendara merges) | Phase 16 `docs/upstream-sync.md`; Hydra blocked by licence; Playnite bridge DROP (owner-closed) |
| Playnite backup import (1,805 games, statuses, tags, notes, media, links) | P3 mapping doc |

## Gaps (mark these)

| ID | Gap | Vision source | State today | Effort | Suggested action |
|---|---|---|---|---|---|
| **VG-01** | **RecompLauncher source** — recomp titles as first-class entries | vision §"RecompLauncher… add into my own launcher" | Probe only (TLOU ran). No importer. | M | **Owner approved (2026-12-20)**: manifest import (`recomplauncher.json` → launch config: `{input}` folders w/ check.file+ids, program pick, saves/folders/actions) + GitHub-release install via Gopeed with digest verify + optional catalog metadata |
| **VG-02** | Game-updates UI + IPC | vision "seamless updates" | Module + CLI only (`docs/game-updates.md`) | M | IPC handlers, Settings/Game detail "Apply update pack" flow reusing P15 module |
| **VG-03** | More launcher importers — EA app, Ubisoft Connect, Xbox, Lutris/itch/Xodus | vision "unify other launchers… xodus nexus, etc." | Steam, Heroic (Epic/GOG), folder scan only | S–M each | Pick which; Lutris is the cheap win (SQLite DB) |
| **VG-04** | GOG + Ubisoft achievements source | vision "work for… gog and others (Ubisoft…)" | Watcher covers emulator-format stores only | M | Needs local GOG/Ubisoft achievement stores (research first) |
| **VG-05** | Saved filter presets (All, Recently Played, Most Played, singleplayer, multiplayer — his actual Playnite presets) | Playnite backup `filterpresets` | Ad-hoc dropdown filters only; presets not imported | S | Import presets in P3 importer + preset chips on Library |
| **VG-06** | Categories (Playnite `CategoryIds`) | Playnite backup | Not imported (tags/features/genres are) | S | Add `categories` table + importer field |
| **VG-07** | LibraryManagement port — bulk edit, duplicate finder, tag tools | Playnite plugin #? on his install | Not built (not in the 21 picked) | M | Bulk edit on multi-select + duplicate scan by name/platform |
| **VG-08** | Playnite grid/settings parity: cover size/ratio, hide names under covers, ExtraMetadata `Logo.png` overrides | Playnite config + audit | Fixed grid; logos not imported | S–M | Settings sliders + logo import via media `kind='logo'` |
| **VG-09** | Fullscreen / 10-foot UI + controller navigation (his Playnite fullscreen: Aniki_ReMake, 2×9 grid, controller on) | Playnite fullscreenConfig + vision "combine Playnite" | Nothing | L | This is the **Phase 19** candidate — pull forward if vision-first |
| **VG-10** | First-run onboarding + accessibility | Phase 17 scope | Not built | M | P17 as planned |
| **VG-11** | Theme depth: per-element overrides (ThemeModifier/Theme Options), theme packs, more themes | Playnite themes + plugins | 3 themes, accent/density, export/import | M | Theme editor pass |
| **VG-12** | IGDB metadata provider live | P7 (IGDB port) | Client done; **unconfigured** (needs Twitch client id/secret on VPS env) | S | Owner creates Twitch app (free) → env vars |
| **VG-13** | Achievement detail richness (tiers/categories/trophy types) | PA plugin data | rarity/hidden/points only (limits noted in integrations doc) | S | Add columns + importer mapping |
| **VG-14** | Goldberg launch runner (ColdClientLoader) | SteamEmuUtility integration | Payload imported to `<data>/goldberg/`; no runner | M | Runner `goldberg` in launch.js if wanted |
| **VG-15** | After-launch/after-close behaviour + start-on-boot toggle parity | Playnite config (AfterLaunch=1, AfterGameClose=2, StartOnBoot, tray) | `hideOnGameLaunch` ✓, tray ✓, login item wired ✓ — but thin Settings UI | S | Settings toggles |
| **VG-16** | "Playnite Web"-style remote/web companion | Playnite plugin + vision "unify" | Not built (post-v1 idea) | L | After Phase 12 accounts |

## Feels-wrong candidates (can't be audited from code — needs the owner's eye)

These exist but you already said the launcher is "not what I envisioned". Likely polish targets:

1. **Home** — hero styling, row sizes, density vs the AnkerGames look you referenced.
2. **Library grid/detail** — card anatomy, cover sizing, hover card feel, the sheer density of the detail page.
3. **Default theme/visual identity** — 3 themes (Obsidian/Mythic/Aniki ReMake) vs Mythic desktop + Aniki_ReMake fullscreen feel.
4. **Empty states / first-open experience** — no onboarding; brand-new user sees what?
5. **Discover look** — search-first page vs a richer browse.

## Proposed order (owner marks)

1. **VG-01 Recomp source** (already approved) + **QEMU distro test harness** (approved) — build first.
2. Owner marks the VG rows above; do the small S items + chosen M items as a "completion pass".
3. Then the polish pass on the feels-wrong surfaces (P17 scope) → v1.0 local launcher.
4. Then accounts (P12) → social (P14) → launch (P17) → console/handheld (P19).

---

## Completion pass — 2026-12-20 (owner: all except VG-12 and VG-16)

Status after the pass (schema v6):

| ID | Status | Where |
|---|---|---|
| VG-01 | **DONE** | `electron/modules/core/recomp.js` + `recomp-ipc.js` + `src/shell/RecompImport.jsx` (Library → Recomps: catalog search/install from GitHub releases with sha256 digest via Gopeed, or open an existing folder; `recomplauncher.json` → launch config with input validation). Tests `tests/recomp.test.cjs` |
| VG-02 | **DONE** | `electron/modules/core/game-updates-ipc.js` + `src/shell/GameUpdates.jsx` (installed version, pick pack folder, apply, history, rollback; detail-page card) |
| VG-03 | **DONE (Lutris)** | `scanLutris` in `library-import.js` (pga.db + per-game YAML executable) + Library import card. EA App / Ubisoft Connect arrive through Lutris prefixes or folder scan; **Xodus** (Xbox PC/Microsoft Store on Linux) is still an early reverse-engineering project with no library database contract — revisit if it matures. itch.io (not installed here) not added |
| VG-04 | **PARTIAL → Phase 12** | Heroic's GOG achievements cache (`store_cache/gog_achievements.json`) is merged into GOG-linked games on every watcher tick (`parseHeroicGogAchievements` / `mergeHeroicGog`, tests `tests/gogAchievements.test.cjs`). Full GOG/Ubisoft store sync needs store-account auth → lands with the Phase 12 store-account providers |
| VG-05 | **DONE** | Playnite `filterpresets.db` imported (All, Recently Played, Favorites, Most Played, singleplayer, multiplayer); Library preset chips + `listGames({presetId})` |
| VG-06 | **DONE** | `categories` + `game_categories` tables (Playnite GUIDs preserved), importer mapping, Library Category filter, detail field, `updateGame`/bulk category edit |
| VG-07 | **DONE** | Bulk select mode in Library (select all shown, favourite, status, add/remove tag, add category, delete), `updateMany`/`deleteMany`/`findDuplicates`, Duplicates dialog |
| VG-08 | **DONE (size + hide names + logos)** | Cover size (small/medium/large), hide names toggle, ExtraMetadata `Logo.png` imported to `media.kind='logo'` (cover ratio fixed 3:4) |
| VG-09 | **DONE (base)** | Console mode route `/fullscreen` (`src/shell/Fullscreen.jsx`): 10-foot shelf, keyboard + gamepad navigation (D-pad/left stick, A play, B/Esc exit), background art, running badge; entry in the sidebar. Phase 19 expands this (gamescope/FSR/HDR helpers, handheld) |
| VG-10 | **DONE (first pass)** | First-run onboarding wizard (`Onboarding.jsx`: welcome → import → theme → done; env guard `MSP_DISABLE_ONBOARDING=1` for e2e) + accessibility pass: skip-link, `:focus-visible` outlines, `prefers-reduced-motion` CSS, dialog semantics. Further a11y work stays in Phase 17 |
| VG-11 | **DONE** | 6 themes (added PS4 Like / PS5-ish / RePS5 from the owner's fullscreen themes), custom token colour overrides (`mspThemeTokens`), overrides exported/imported in theme files |
| VG-12 | **NOT DONE (owner)** | IGDB — needs Twitch client id/secret |
| VG-13 | **DONE** | PlayniteAchievements Category / CategoryType / TrophyType / IsCapstone / Rarity imported + shown on achievement rows (trophy/category chips, rarity label) |
| VG-14 | **DONE** | `electron/modules/core/goldberg.js` + `goldberg-ipc.js` + `src/shell/Goldberg.jsx`: installs the ColdClientLoader payload next to a Windows game exe, writes `ColdClientLoader.ini`, repoints the launch config at the loader |
| VG-15 | **DONE** | Settings → Launch behaviour: when a game starts (stay / minimize / hide to tray), when it closes (restore / nothing), start on sign-in + start minimized toggles |
| VG-16 | **NOT DONE (owner)** | web companion — post-v1 |

Infrastructure approved alongside: `scripts/test-vm/test-vm.sh` (QEMU cloud-VM distro harness: ubuntu-24.04, ubuntu-22.04, debian-12, fedora-41, arch) + `scripts/test-vm/README.md`.

---

## Polish pass 1 — Playnite library parity (2026-12-20)

Owner showed his customized Playnite (WinBoat) as the target: category tree
(`Abandoned:` / `Completed:` / `Playable:` / `Store:` rows with counts, expanding into 2:3 cover grids,
zoom slider) + right-hand details pane with Video / Related games / Activity / Reviews tabs.
Foundation built — see `docs/playnite-library-parity.md` for the reference, the data mapping
(`library.explorer`, category backfill) and the polish backlog. The old grid/list library lives on at
`/library/classic`.
