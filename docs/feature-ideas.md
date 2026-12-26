# MySweetLauncher — Feature Ideas (living doc)

**Phase 18 input.** Nothing here is scheduled or promised — it is the place to talk about features we can add to the launcher. Captured ideas get triaged at phase boundaries into: an existing phase's scope / a new phase / the post-v1 backlog / dropped.

**How to add an idea:** append one bullet under the right section (or "Unsorted"). One line: **Name** — what it is, why it matters. Anyone (owner or agent) can add; no gatekeeping at capture time.
**How ideas get triaged:** at each phase boundary (or when the owner asks), review new bullets, assign each a verdict with a one-line reason, and update `Phases/README.md` / `ARCHITECTURE.md` if a decision changes. Never edit the current phase's scope mid-phase.

---

## Triage pass — 2026-12-20 (Phase 18, pass 1)

All 88 seed ideas triaged. Verdict legend:
`DONE` shipped (phase in the reason) · `→ Phase 12 / 14 / 17` enters that upcoming phase's scope · `→ Phase 19` new candidate phase (console & handheld mode, after v1.0) · `post-v1` backlog · `DROP`.

| Verdict | Count |
|---|---|
| DONE (shipped in phases 0–16) | 25 |
| → Phase 14 — Social (Fluxer) | 6 |
| → Phase 12 — Cloud accounts & monetization | 4 |
| → Phase 19 — Console & handheld mode (new candidate) | 3 |
| → Phase 17 — Beta & public launch | 2 |
| post-v1 backlog | 47 |
| DROP | 1 |

**New candidate phase — Phase 19 · Console & handheld mode** (sketch in `Phases/README.md`): fullscreen 10-foot UI with controller navigation, Steam Deck/handheld mode, gamescope/HDR/FSR helper toggles. Unscheduled after v1.0 unless the owner pulls it forward.
**Decision notes:** Playnite plugin bridge is DROPPED and closed (owner confirmed 2026-12-20 — the "conversion layer" idea is dead, not just parked; Phase 11 NO-GO memo). Save game backup/restore (Ludusavi) is pulled into Phase 12 as the prerequisite for Pro cloud saves. The 47 post-v1 items are parked, not rejected.

---

## Library & organisation

- Automatic metadata matching — match imported titles against IGDB/Steam automatically, with a manual override editor (Playnite ExtraMetadata style) — **post-v1** · needs a real metadata key/keyless pipeline beyond Discover detail; wait until Phase 12 accounts or a service key budget exists
- Metadata editor — custom fields, descriptions, sorting names, per-game notes — **DONE** · Phase 2 fields (+ Phase 10 sort name/notes) — detail editor
- Duplicate finder & merge — same game imported from two launchers or two folders — **DONE** · Phase 5 import dedupe (external_entries + merge by name/path); a standalone scanner is post-v1
- Missing-files / broken-path check — flag games whose exe/dir disappeared — **DONE** · Phase 2 verifyInstallations + Phase 5 installed=0 flags
- Bulk edit — multi-select → status, tags, features, platform, genre — **post-v1** · nice-to-have after v1; the IPC supports it, the UI does not
- Saved filters / smart shelves — Playnite-style custom filter presets — **post-v1** · needs saved-query design; after v1
- Backlog picker — "what should I play?" roulette — **DONE** · MindGame in the Playnite plugin batch (lib-mindgame)
- Playtime stats & charts — per-game, per-platform, per-month; Year in Review — **DONE** · Phase 10 Year in Review; chart visuals → post-v1
- Session timeline — list of play sessions — **DONE** · Phase 4 sessions on game detail (recent sessions)
- Personal rating & review — note + score per game — **DONE** · Phase 2 rating + notes
- Save game backup / restore — Ludusavi engine — **→ Phase 12** · prerequisite for Pro cloud saves; the upstream ludusavi module is already in the repo
- Cloud saves — sync save data with the account (Pro) — **→ Phase 12** · Pro stretch alongside the cloud-sync base
- Library export / import — JSON/CSV, and an Ascendara/Heroic/Playnite import for migration — **post-v1** · importers shipped in Phase 5; export stays post-v1
- Hidden / excluded games — hide entries from views without deleting them — **DONE** · Phase 2 hidden flag (+ show-hidden toggle)
- Game relations — series, DLC, remasters linked together — **DONE** · Phase 2 series + Phase 7 relatedGames
- Install-size tracker — show install size per game and folder usage — **post-v1** · scan of large trees is slow; after v1

## Launch & compatibility

- Proton version manager — install/update GE-Proton + CachyOS Proton, per-game pin — **post-v1** · Phase 4 detects runners and accepts per-game PROTONPATH env; an installer/manager is post-v1
- Launch presets — per-game env/args profiles (GameMode, gamescope, MangoHud, DXVK hints) — **DONE** · Phase 4 launchConfig env/args overrides
- Wine prefix manager — view, reset, backup, open winecfg — **post-v1** · after v1
- Compatibility badges on launch — ProtonDB tier and anti-cheat status — **DONE** · Phase 7 Discover shows ProtonDB tier + crack status; a pre-launch badge is post-v1
- Save location viewer — "open saves folder" per game/emulator — **post-v1** · after v1
- Community fixes — one-click winetricks verbs / DLL overrides — **post-v1** · after v1
- Gamescope / HDR / FSR helpers — guided toggles instead of raw env vars — **→ Phase 19** · belongs with console/handheld (gamescope is the wrapper there)
- Discord Rich Presence — show the game being played — **DONE** · upstream discord-rpc module, active in the app
- Startup / shutdown behaviour — close-to-tray, launch on boot, start minimised — **DONE** · upstream settings: openOnStartup / startMinimized / tray
- Steam Deck / handheld mode — fullscreen controller-driven layout — **→ Phase 19** · console/handheld candidate phase

## Downloads (Gopeed)

- Per-download Tor/VPN proxy — profiles: none / Tor SOCKS5 / custom — **DONE** · Phase 8 proxy profiles (with a real ipify probe)
- Hoster resolver manager — list/update Gopeed extensions — **post-v1** · extension is vendored + installed via the Gopeed API; a UI manager is post-v1
- Send-to-launcher — clipboard watcher + browser extension — **post-v1** · the official Gopeed browser extension covers remote push; after v1
- Download scheduler & speed limits — **post-v1** · Gopeed API supports limits; UI post-v1
- Checksum verification — SHA-256/size check after download — **post-v1** · game-updates verifies sizes on apply; download-time hashing post-v1
- Post-download scripts — **post-v1** · plugins can hook download events; user scripts post-v1
- Archive password list — **post-v1** · after v1
- Watch folder — auto-register games extracted into a watched folder — **post-v1** · after v1
- Usenet hand-off — send NZBs to SABnzbd / NZBGet — **post-v1** · external tool hand-off; after v1 (Gopeed stays the engine, D-04)
- "Sailing" guides — per-hoster tips, safety checklist — **DONE** · Phase 7 Guides page (9 guides)
- Download history & re-download — **post-v1** · after v1

## Emulation

- Emulator auto-detect + profiles — **DONE** · Phase 6 emulator profiles + autodetect (8 emulators)
- BIOS checker — **post-v1** · after v1
- RetroAchievements integration — **post-v1** · online account; after v1
- Save-state / save-file manager — **post-v1** · after v1
- Per-emulator controller mapping — **post-v1** · after v1
- ROM scraper — art/metadata (ScreenScraper / IGDB) — **post-v1** · after v1
- ROM organiser — rename, sort into platform folders — **post-v1** · after v1
- ES-DE integration — **post-v1** · launcher already scans the same ROM folders; deep integration post-v1
- RecompLauncher support — recomp titles as first-class shelf entries — **post-v1** (probe DONE, Phase 6: docs/recomp-launcher-probe.md; NOT built as an importer yet — recomp titles are added manually as native-runner entries today)
- Emulator updater — **post-v1** · after v1

## Achievements

- Achievement guides & rarity — description, global %, guide links — **DONE** · rarity + hidden + points in Phase 9; guide links post-v1
- RetroAchievements feed — **post-v1** · online account; after v1
- Achievement showcase — pinned achievements on the profile / game page — **→ Phase 14** · profile pages land with social
- Unlock sounds & toast styles — customisable; sound packs — **DONE** · Phase 9 toast + chime; custom packs post-v1
- Achievement stats — completion %, perfect games, yearly totals — **post-v1** · hub progress exists; a stats page post-v1
- Manual achievement marking — **post-v1** · after v1
- Steam/GOG/Epic metadata import — **DONE** · Steam keyless schema + PlayniteAchievements cache import; store-account providers → Phase 12

## Social (Fluxer)

- Friends presence — online / playing X — **→ Phase 14** · Phase 14 base
- Wishlist & library sharing — opt-in view — **→ Phase 14** · Phase 14 base
- Activity feed — unlocks, completed games, new additions — **→ Phase 14** · cheap once presence exists
- "Play together" pings — invite a friend to a multiplayer session — **→ Phase 14** · fits the Fluxer social base
- Screenshots gallery — capture & share with friends — **post-v1** · after v1
- Game clubs / events — small group pages — **post-v1** · after v1
- Community guides & mods — **post-v1** · after v1
- Profile pages — avatar, bio, favourite games, achievement showcase — **→ Phase 14** · Phase 14 profile

## Home & UX

- Home layouts / widgets — hero, continue, recent, favourites, collections, deals, trending; reorder rows — **DONE** · Phase 10 Home + row customizer
- Command palette — Ctrl+K for search, launch, navigation — **post-v1** · after v1
- Console mode — fullscreen 10-foot UI with controller navigation — **→ Phase 19** · new candidate phase
- Theme editor & theme packs — deep customisation; import/export — **DONE** · Phase 10 themes/accent/density/export-import; a full editor + packs post-v1
- Mini mode / quick launcher — **post-v1** · after v1
- Global hotkeys — **post-v1** · after v1
- Notification centre — **post-v1** · after v1
- Onboarding tour — first-run wizard — **→ Phase 17** · launch polish (import library, pick theme, optional account)
- Accessibility pass — keyboard-only navigation, screen-reader labels, reduced motion — **→ Phase 17** · launch gate for public beta

## Platform & ecosystem

- CLI & URI protocol — `mysweetlauncher run <game>`, `mysweetlauncher://...` deep links — **DONE** · protocol handler registered (Phase 13) + app.js deep links; a `run` CLI command post-v1
- Plugin API + plugin browser — **DONE** · Phase 11 plugin host + Plugins page
- Playnite plugin bridge — headless .NET Playnite SDK host on Linux — **DROP (closed by owner 2026-12-20)** · Phase 11 memo: NO-GO (Playnite is WPF-only, v11 rewrite private); curated plugin ports only
- Web companion dashboard — account, library, wishlist, friends on the services stack — **post-v1** · after v1 and Phase 12 accounts
- Mobile companion — library/wishlist viewing, remote download queue — **post-v1** · after v1
- More importers — Lutris, itch.io, Xbox app, EmuDeck/ES-DE configs — **post-v1** · Lutris first, after v1
- Game updates — incremental DRM-free updates — **DONE** · Phase 15 memo + extract-overwrite prototype; IPC/UI follow-up
- Price-drop alerts — notify when a wishlisted game hits a target price — **post-v1** · needs a price watcher on the service; after v1
- Game version tracking — installed version vs latest known — **post-v1** · Phase 15 readInstalledState groundwork exists; UI after v1
- Windows / macOS ports — **post-v1** · Linux-first (D-01)

## Monetisation / Pro tier ideas

- Pro: cloud sync — library metadata, settings, wishlist across devices — **→ Phase 12** · Phase 12 base
- Pro: cloud saves — save-data backup & sync — **→ Phase 12** · stretch with the Ludusavi save engine
- Pro: premium themes — **post-v1** · after Pro ships
- Pro: advanced achievements — showcases, stats exports — **post-v1** · after Pro ships
- Supporter badge / founder tier — cosmetic only — **post-v1** · after Pro ships
- Affiliate store links — Steam/Epic links on price rows — **post-v1** · needs legal/transparency review first
- Community tip jar — for guide authors — **post-v1** · after v1
