# MySweetLauncher — Architecture

**Status:** Draft v0.1 (Phase 0, blueprint) · Created 2026-12-19
**Read alongside:** `mysweetlauncher.txt` (owner brief) · `PlayniteAchievements/playnite.txt` · `Phases/README.md` (execution plan) · `docs/` (playnite-backup-audit · download-engine-comparison · feature-ideas · dev-setup · upstream-sync) · Playnite backup design reference: `/mnt/software/misc/playnite-backup-20261022/`

---

## 1. Product

MySweetLauncher is a **Linux-first desktop game launcher**: a Playnite-depth game library and launcher that also does discovery (metadata + prices, never downloads), DRM-free installs only from links the user supplies, emulation, achievements and (later) social. Monetised as **open-core**: a generous free client plus a Pro subscription for hosted / convenience features.

**v1 pillars**

1. **Library & launch** — one library for everything; native, Proton, Wine runners; playtime, status, tags, art.
2. **Unity** — import existing libraries (Steam, Heroic/Epic/GOG, …) and ROM folders; the owner's Playnite backup is the reference data set.
3. **Discover** — search + rich game pages (ProtonDB, HowLongToBeat, controller support, languages, system requirements, install size, release/last-updated, achievements preview, prices on Steam/Epic/GOG, crack status) + guides. **Never a download catalogue.**
4. **DRM-free by user link** — Gopeed-based downloads from a URL / magnet / torrent the user supplies, with resolvers, extraction, auto-registration and optional Tor/VPN routing.
5. **Emulation** — proper emulator shelf: platform → emulator profiles, ROM scanning, launching, saves.
6. **Achievements** — local watcher that works without Steam (Goldberg/steam_emu, onlinefix, GOG, Ubisoft, …) with PlayniteAchievements-class metadata.
7. **Social (later)** — Fluxer-backed friends, presence, wishlists.
8. **Money** — free tier generous; Pro for cloud sync, premium themes and other convenience features.

## 2. Constraints (owner, locked)

- **Linux first** (CachyOS dev box); other platforms only after Linux is good.
- **Build on existing open-source foundations** — no from-scratch rewrite; upstream updates must stay mergeable.
- **Feature-by-feature** delivery; test each component as it is built.
- **No hosted or indexed piracy.** Discover shows metadata + prices only; DRM-free installs only from links the user supplies.
- **Projects are separate from the homelab.** Hosted pieces for this product go to the VPS (129.213.11.104), not the k3s cluster.
- **Owner runs state-changing commands on his PC himself** (Linux learning mode): agents do read-only recon and write files/scripts; commands are handed to him to run.

## 3. Foundations & licences (verified 2026-12-19 via GitHub API)

| Project | Licence | Role in MySweetLauncher | Code reuse |
|---|---|---|---|
| [Ascendara/ascendara](https://github.com/Ascendara/ascendara) | **MIT** (LICENSE file; `package.json` still carries a stale `CC-BY-NC-1.0` string — note it, treat LICENSE as authoritative) | **Application base**: Electron + React/Vite, Rust helpers, plugin system, compat/downloads/retro/library modules | **Fork**, keep MIT notices |
| [Ascendara/installer](https://github.com/Ascendara/installer) | MIT | Installer/updater reference | Reference |
| [JosefNemec/Playnite](https://github.com/JosefNemec/Playnite) | MIT | UX/feature spec; owner's Playnite backup is the design source of truth | Logic ports only (C#/WPF ≠ Electron) |
| [justin-delano/PlayniteAchievements](https://github.com/justin-delano/PlayniteAchievements) | MIT | Achievement metadata/progress features | Port to TypeScript |
| [hydralauncher/hydra](https://github.com/hydralauncher/hydra) | **Apache-2.0 + Commons Clause** | UX/feature reference (detail page, ProtonDB, download UX) | **No code** — Commons Clause forbids selling derivatives |
| [GopeedLab/gopeed](https://github.com/GopeedLab/gopeed) | GPL-3.0 | Download engine (REST API/CLI, JS extensions, proxies) | Separate process; publish any Gopeed-side changes |
| [fluxerapp/fluxer](https://github.com/fluxerapp/fluxer) | AGPL-3.0 | Social/chat backend | Separate, unmodified service |
| [elripalda/RecompLauncher](https://github.com/elripalda/RecompLauncher) | GPL-3.0 | Recomp-game launching | Probe; separate process / open layer only |

**House rules:** no Hydra code. MIT code keeps its copyright + licence text. GPL/AGPL projects stay separate processes or services (no linking into proprietary code) and their modifications get published. Get a real legal review before the paid launch.

## 4. System overview

```
┌─────────────────────── MySweetLauncher desktop app (Electron) ───────────────────────┐
│ Renderer — React + TypeScript + Vite                                                  │
│ Home · Library · Discover · Detail · Downloads · Emulation · Achievements ·           │
│ Wishlist · Plugins · Social · Settings · Themes                                       │
│                             typed IPC (preload bridge)                                │
│ Main process — Node/TS (Ascendara-derived modules + ours)                             │
│ library · launcher · importers · metadata · downloads · retro · achievements ·        │
│ plugins · cloud · updater                                                             │
│      │              │                │                │              │                │
│   SQLite       game handler      Gopeed engine   achievement      helpers (7z,        │
│   library      (Proton/Wine)     (local REST)    watcher          proton/wine)        │
└───────────────────────────────────────────────────────────────────────────────────────┘
        │ public HTTPS (cached JSON)                 │ account HTTPS (Pro)
        ▼                                            ▼
  Discovery service (FastAPI + Scrapling, VPS)  Accounts & billing (same repo/app, Postgres)
  metadata · ProtonDB · HLTB · prices ·         + Fluxer server (separate, social)
  crack status · guides
```

## 5. Components

### 5.1 Desktop app (Electron)

- **Base:** Ascendara repo (MIT): Electron main (`electron/app.js`, `electron/modules/*`), React renderer (`src/`), Rust helper binaries (`binaries/*`), plugins (`plugins/*`).
- **Ascendara modules worth keeping** (verified in repo 2026-12-19):
  - `compat` — proton, umu-database, wine-setup, protondb, vodka, highball, onlinefix-parser
  - `downloads` — pipeline, downloadManifest, executableScan, torrent/usenet cores, gameUpdateBackup
  - `library` — games, gameDirectories, launchExecutable, gameExitMonitor, launcher-import, hydra-import, ludusavi, leveldb-reader, hltb, installSize, launcher-discovery
  - `retro` — detect, platforms, scanner, saves
  - `store-accounts` — providers, sessions, vault
  - `system` — updates, differential-update, steamcmd, tools, dependency-installer, gpu-name
  - `app` — plugins, themes, translations, discord-rpc, protocol, window, ipc-handlers, preload-bridge, recovery
  - `core` — settings, security (IPC guard), encryption/secret-store, logger, local-api-proxy
- **Modules we add:** `library-core` (new SQLite schema + unified game model), `playnite-import` (LiteDB reader), `discover`, `metadata`, `gopeed`, `achievements-v2`, `social`, `cloud`.
- **Modules removed/gated for v1 (policy D-05 / D-04):** Ascendara's bundled download index and private sources (`sources/*`, `downloads/privateSources*`), its qBittorrent and usenet modules, and the `AscendaraDownloader` binary (left unused — see `docs/download-engine-comparison.md`).
- **Renderer pages:** Home, Library, Discover + detail, Downloads, Emulation, Achievements, Wishlist, Plugins, Social, Settings, Themes.
- **Language:** new code in TypeScript; inherited Ascendara renderer is JS/JSX — migrate only files we touch.

### 5.2 Local data layer

- **SQLite** (`better-sqlite3`) — library DB (path finalised Phase 1, default `~/.local/share/MySweetLauncher/library.db`), migrations in code.
- **Core entities** (schema owned by Phase 2): `games`, `platforms`, `genres`, `tags`, `features`, `series`, `companies`, `completion_status`, `age_ratings`, `regions`, `links`, `media` (cover/background/icon), `launch_config` (runner, exe, args, env, prefix), `play_sessions`, `download_jobs`, `achievements`, `achievement_unlocks`, `emulator_profiles`, `wishlist`, `settings`, `plugins`.
- **XDG layout:** config `~/.config/MySweetLauncher/`; cache/artwork `~/.local/share/MySweetLauncher/{cache,artwork}/`; logs `~/.local/state/MySweetLauncher/logs/`.
- **Export/restore:** JSON export of library + settings; Playnite backup importer (Phase 3).

### 5.3 Launch & runtime

- Runner kinds: `native`, `proton` (GE-Proton / CachyOS Proton), `wine`, `steam` (`steam://rungameid`), `emulator`, `command`.
- Per-game launch config: executable, args, working dir, env, runner, prefix; defaults per platform/source.
- Flow: validate paths → assemble env/command → spawn game handler → track process (`gameExitMonitor`) → write `play_sessions` → exit.
- Reuse: Ascendara `compat/*`, `AscendaraGameHandler`, `library/launchExecutable.js`, `library/gameExitMonitor.js`.

### 5.4 Downloads (Gopeed)

- **Gopeed is the single download engine for v1** (decision D-04; rationale in `docs/download-engine-comparison.md`): local Go binary driven through its **REST API/CLI** (download dir, auth, queue). Never linked into our code; GPL-3.0 stays with the binary; publish any Gopeed-side modifications.
- Capabilities we rely on: HTTP/HTTPS, FTP, HLS, BitTorrent/magnet, ed2k; multi-connection HTTP; **per-task proxy** (`follow` / `none` / `custom`, incl. `socks5`/`socks5h`) — the Tor/VPN lever; auto-extraction zip/rar/7z; task pause/resume/recovery; webhooks + post-download scripts.
- JS extensions = resolvers (owner's `gopeed-extension-filehosters` v2.0.2 at `~/projects/gopeed-extension-filehosters`: FilesYard, generic encoded `/api/dl` links; extend as needed).
- Flow: paste URL / magnet / `.torrent` → resolve (extension or direct) → queue → optional proxy (`none` / Tor SOCKS5 / custom SOCKS5/HTTP VPN) → download → extract → detect executable (reuse Ascendara JS `executableScan` heuristics) → create game row → launch.
- Not in v1: Ascendara's Rust downloader, qBittorrent module, usenet module (its SABnzbd/NZBGet hand-off design stays an idea in `docs/feature-ideas.md`).

### 5.5 Discovery, metadata & scraper service

- **Discovery service** (FastAPI, VPS; public endpoints, cached JSON, Scrapling for stealth scraping): holds provider keys we don't want in the client, aggregates IGDB / Steam store / SteamGridDB / PCGamingWiki / reviews, and scrapes ProtonDB, HowLongToBeat, price sources and crack-status sources. Cache tables + TTL per source; ETag/Cache-Control; client also caches locally for offline tolerance.
- Client-side direct calls only where an API is public and simple.
- **Detail page fields:** synopsis, genres, developer/publisher, release date, ratings, screenshots; ProtonDB tier; HLTB; controller support; languages; system requirements; install size; release + last-updated; achievements preview; prices (Steam/Epic/GOG); crack status; guides.
- **Wishlist** local (+ cloud sync later); price watch notifications later.
- **Guides:** curated safe-sailing content maintained by us; informational only, links supplied by user.

### 5.6 Achievements

- **Watcher** (local, no sign-in): adapters read achievement state for DRM-free games — Goldberg/steam_emu, onlinefix, GOG/Galaxy emu, Ubisoft/uplay emu, Epic (if available). Ascendara's `AscendaraAchievementWatcher` is the baseline/reference.
- **Metadata:** port of PlayniteAchievements (MIT): providers, icons, descriptions, rarity, guides, completion, cache. Its existing cache in the owner's backup (`ExtensionsData/e6aad2c9…/achievement_cache.db`, `game_custom_data.db`) is fixture/reference data.
- **UI:** toast overlay on unlock, per-game list + progress, global achievements hub, playtime.
- **Storage:** `achievements`, `achievement_unlocks`; game matching via exe/appid/save paths.

### 5.7 Emulation

- Emulator profile per platform: binary, args template, config dir, save dirs. Scan configured ROM roots read-only (owner's `/mnt/cloudstorage/roms/*`: ps1, ps3, xbox360, switch, 3ds, wii, gb-gba; more from user).
- Ascendara `retro/*` modules as baseline; Playnite backup platform list (incl. custom platforms) as reference.
- RecompLauncher probe (Phase 6): integrate recomp titles as emulator-profile-style entries or a separate provider.

### 5.8 Plugins

- Extend Ascendara's plugin mechanism (`plugins/*`, `plugin-manifest.js`) into a documented JS plugin API + in-app plugin browser.
- Playnite plugins are C#/.NET (WPF) and cannot load in Electron. Approach: audit the 45 extensions in the backup; port high-value ones natively (HLTB and ExtraMetadata fall out of Phases 3/7; SteamEmuUtility, LibraryManagement, GameActivity, ThemeModifier… candidates for Phase 11); run a technical spike on a headless .NET Playnite-SDK host — a memo decides whether a compatibility bridge is realistic; watch Playnite's own Linux plans.
- **Decided:** the Phase 11 memo is a NO-GO for the bridge (Playnite is WPF-only; v11 rewrite private). The 2026-12-20 feature triage marks the bridge idea DROPPED — revisit only if Playnite v11 ships a cross-platform SDK. High-value plugin features are ported natively instead (see `docs/porting/playniteachievements.md`).

### 5.9 Cloud services (private repo `MySweetLauncher-services`, created in Phase 7)

- One **FastAPI + PostgreSQL** app, Docker Compose on the VPS, nginx + certbot (same pattern as aiostreams / llm-proxy).
- Public: discovery/metadata/scraper endpoints (Phase 7).
- Account/Pro: accounts (sign-up/in, sessions), billing (Stripe or Paddle; webhooks → entitlement), entitlements + feature flags, cloud sync (wishlist / settings / library metadata), update manifest; opt-in telemetry only.
- Free tier: full library, importers, emulators, base achievements, base themes, link-based downloads, friends. Pro: cloud sync, premium themes, achievement extras, … (exact list defined in Phase 12).

### 5.10 Social (Fluxer)

- Self-hosted Fluxer (AGPL, unmodified, separate compose) on the VPS behind its own subdomain.
- Launcher integration via Fluxer API: account link, friends, presence (`now playing …`), opt-in view of library/wishlist, activity. Moderation/admin basics. Cosmetics/theme perks TBD.

### 5.11 Upstream sync

- **Ascendara:** `git remote add ascendara https://github.com/Ascendara/ascendara.git`; scheduled (≈monthly) merge on a branch → tests → merge. Keep our changes in new files/modules; touch upstream files minimally. Record synced commit in `docs/upstream-sync.md`.
- **PlayniteAchievements:** track releases + port deltas; `docs/porting/playniteachievements.md` maps C# modules → TS modules.
- **Gopeed:** pin release; update deliberately; keep extensions compatible. **Hydra:** ideas only. **Playnite:** watch for Linux release → re-evaluate bridge. **Playnite backup:** read-only fixture, never write.

### 5.12 Console & handheld mode (candidate)

Phase 19 candidate from the 2026-12-20 feature triage (docs/feature-ideas.md): controller-first fullscreen 10-foot UI, Steam Deck/handheld profile via gamescope, guided gamescope/HDR/FSR toggles on top of the Phase 4 launchConfig overrides. Unscheduled (after v1.0 unless pulled forward); sketch and draft exit criteria live in `Phases/README.md`.

## 6. Repositories & layout

- `mysweetpea/MySweetLauncher` — desktop app repo (this one), forked from Ascendara's git history. Public at launch (AGPL-3.0, D-11).
- `mysweetpea/MySweetLauncher-services` — private cloud repo (Phase 7/12): FastAPI app + deploy files.
- The project folder on disk holds briefs, this doc and `Phases/`.

```
MySweetLauncher/                      # repo root after Phase 0/1 fork
├── ARCHITECTURE.md
├── Phases/README.md
├── mysweetlauncher.txt  PlayniteAchievements/   # owner briefs (read-only)
├── electron/  src/  binaries/  plugins/  ...    # Ascendara base (MIT)
├── docs/            # audits, porting maps, upstream-sync runbook
└── tests/           # unit + Playwright electron e2e
```

## 7. Key flows

- **Launch:** card → `launch_config` → runner env/args → game handler → `play_session` → exit monitor → playtime saved.
- **Install by link:** URL/magnet → Gopeed resolve → download (optional proxy) → extract → detect exe → game row → launch.
- **Discover:** query → local cache → discovery service → detail enrich (cached TTL) → prices/status/guides → wishlist.

## 8. Decisions

| ID | Decision | Status |
|---|---|---|
| D-01 | Desktop stack: Electron + React + TypeScript + Vite (same family as Ascendara; Playnite is C#/WPF, Hydra's Rust is licence-blocked) | Proposed — owner sign-off in Phase 0 |
| D-02 | Start from Ascendara (MIT) as the application base — keep its git history + `ascendara` remote for merges | **Locked — owner approved 2026-12-19** |
| D-03 | Hydra = reference only; no code copied (Apache-2.0 + Commons Clause) | Locked |
| D-04 | Gopeed = the single download engine for v1 (separate local process + JS extensions + per-task proxy); Ascendara's index/sources, Rust downloader, qBittorrent and usenet modules are not used in v1 — `docs/download-engine-comparison.md` | **Locked — owner approved 2026-12-19** |
| D-05 | Discovery surfaces metadata + prices only; DRM-free installs only from user-supplied links; no bundled pirated catalogue | Locked (owner brief) |
| D-06 | Discovery scraping via a FastAPI + Scrapling service on the VPS with cache; not bundled in Electron | Proposed |
| D-07 | Playnite backup import reads LiteDB files (`library/games.db` etc.) + ExtraMetadata | Proposed |
| D-08 | Achievements: port PlayniteAchievements (MIT, C# → TS) + local watcher adapters | Proposed |
| D-09 | Cloud (private): FastAPI + PostgreSQL on the VPS, separate private repo | Proposed |
| D-10 | Social: self-hosted Fluxer (AGPL, separate service) | Proposed |
| D-11 | Open-core split: public client repo, private services repo; client licence **AGPL-3.0** (Ascendara MIT parts stay MIT with notices; new code AGPL) | **Locked — owner approved 2026-12-19** |
| D-12 | Linux packaging: AppImage first (then .deb); auto-update via electron-updater + GitHub releases | Proposed |
| D-13 | Upstream strategy: upstream git remote + scheduled merges; port maps for PlayniteAchievements | Proposed |

**D-11 note (locked):** AGPL-3.0 for the client repo, services stay private/proprietary. AGPL stops a competitor from taking the client, stripping the Pro gates and reselling it closed, or hosting a clone — while staying genuinely open source (contributions, trust, GitHub discoverability). MIT would leave the clone risk wide open (that is the cost of MIT). A source-available custom licence protects revenue but is not open source and loses the community/trust argument. Ascendara's MIT parts stay MIT with notices; new code is AGPL. Dual-licensing stays possible while the owner holds sole copyright (use a CLA for outside contributions). Legal review before the paid launch. **Implementation (Phase 1):** repo root `LICENSE` → AGPL-3.0; Ascendara's MIT text + copyright kept verbatim under `licenses/` and referenced in `THIRD_PARTY_NOTICES.md`.

## 9. Open questions

**Resolved 2026-12-19 (owner):**
- Q1 Ascendara licence — treat the `LICENSE` file (MIT) as authoritative; `package.json`'s `CC-BY-NC-1.0` string is stale. Keep the MIT notice in the fork.
- Q2 Client licence — **AGPL-3.0** (D-11 locked).
- Q5 Gopeed-only — **yes, Gopeed is the single download engine** (D-04 locked).

**Deferred to their phases:**
- Free vs Pro split — Phase 12 workshop.
- Account model (email+password vs OAuth) — Phase 12.
- Hosting for cloud services (existing VPS 129.213.11.104 vs elsewhere) — Phase 7/12.
- Branding — keep "MySweetLauncher" (default; revisit in Phase 1 if needed).
- Playnite import scope — full import recommended; confirm in Phase 3.
- No account required for free tier — recommended yes; confirm in Phase 12.

## 10. Non-goals for v1

- Windows/macOS/handheld builds (post-launch).
- Running Playnite C# plugins natively (bridge researched in Phase 11; port what matters).
- Hosting or indexing pirated games.
- Cloud game streaming.
- Cloud saves (lazy candidate for post-v1; Ascendara has ludusavi hooks if wanted later).
