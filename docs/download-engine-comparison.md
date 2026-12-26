# Download engine comparison — Gopeed vs Ascendara's download stack

**Date:** 2026-12-19 · **Phase:** 0 (blueprint) · **Feeds decision:** D-04
**Recon sources:** `Ascendara/ascendara` @ main (v12.4.2, Dec 2026) — `electron/modules/downloads/*`, `electron/modules/sources/*`, `binaries/AscendaraDownloader/*` · `GopeedLab/gopeed` @ main — `README.md`, `pkg/base/model.go`, `pkg/download/extract_*.go`, `cmd/gopeed/flags.go`.

## TL;DR

**Recommendation: Gopeed becomes the single download engine for v1.** Ascendara's bundled index/sources go regardless (policy D-05 — that is a catalogue, not an engine). Ascendara's own Rust downloader and its qBittorrent / usenet modules are not used in v1. Keep Ascendara's JS-level detection helpers (`executableScan.js`) and its `differential-update.js` for the game-update R&D later.

## What "Ascendara's download stack" actually is

Three separate layers that get lumped together:

### 1. Catalogue / sources — removed by policy (not an engine)

- `electron/modules/sources/` — `community-index.js`, `index-relay.js`, `local-refresh.js`, `torznab-core.js`, `torznab.js`
- `downloads/privateSources.js` + `privateSourceCore.js`
- Bundled official index (SteamRIP) + community sources + private sources + torznab. This is what **lists games to download**. Out per D-05 — nothing to do with engine quality.

### 2. Built-in download/install engine — `binaries/AscendaraDownloader` (Rust, v5.0.0)

CLI: `AscendaraDownloader <url> <game> <online> <dlc> <isVr> <updateFlow> <version> <size> <dir> [gameID] [--provider auto|direct|gofile] [--password PW] [--file-list]`; plus `--retry-extraction <job.json>`.
`url` may also be a magnet link or a `.torrent` URL.

- HTTP(S) via reqwest: Range/resume, parallel pieces, stall timeout, speed limiter, error-page sniffing (`http.rs`, 56 KB of code)
- Providers: direct, GoFile, generic file hosts (`providers.rs`)
- BitTorrent built in via librqbit (magnet / .torrent URL); internal by default
- Archives: zip, 7z, rar (`zip`, `sevenz-rust2`, `unrar-ng`); **streaming in-place extraction** (`hatchzip-core`, `inplace.rs`)
- Game-aware pipeline: download → extract → detect executable → write `.ascendara.json` → retry-extraction; resume/cancel state (`pipeline.rs`, `install.rs`)
- **No proxy support:** `proxy` / `socks` appear nowhere in its 13 source files → no Tor/VPN routing without changing Rust
- Hosters are Rust `providers`, not JS extensions

### 3. Optional external clients

- `downloads/qbittorrent*.js` — connect to a qBittorrent the user already runs; AscendaraDownloader then downloads through its WebUI instead of the built-in torrent client.
- `downloads/usenet-core.js` + `usenet.js` — **usenet hand-off, not an engine**: sends NZBs to the user's own SABnzbd or NZBGet through their APIs, polls the job, moves finished files in.

## What Gopeed is (GopeedLab/gopeed, GPL-3.0)

Go engine (`cmd/gopeed`: CLI + server with REST API and web UI) + Flutter UI + JS extension runtime.

- Protocols: HTTP/HTTPS, FTP/FTPS/FTPES, HLS (m3u8 merge), BitTorrent (DHT, uTP, web seeds, trackers, selective files, seeding limits), magnet, ed2k; multi-connection HTTP; concurrent tasks
- Tasks: pause/resume/retry, batch ops, categories, filters, recovery after restart
- **Per-task proxy:** `Request.Proxy` modes `follow | none | custom` (plus a global downloader proxy config); CLI `--proxy` accepts `http`, `https`, `socks5`, `socks5h`
- **Auto extraction built in:** `pkg/download/extract_{zip,rar,7z}.go`; per-task `ArchiveConfig { AutoExtract, DeleteAfterExtract }`
- Automation: REST API (`/api/v1/...`), CLI (`gopeed [flags] <url>`, `gopeed resolve`, `gopeed ext eval`), webhooks, post-download scripts, MCP endpoint
- JS extensions resolve URLs into downloads — the owner's `gopeed-extension-filehosters` v2.0.2 already does this for FilesYard + generic encoded `/api/dl` links
- No usenet; no game/install awareness; runs as a separate process (clean GPL boundary)

## Side by side

| Capability | Ascendara stack | Gopeed |
|---|---|---|
| Direct HTTP(S) | ✅ Range/resume, parallel pieces, speed cap | ✅ multi-connection, resume |
| BitTorrent / magnet | ✅ built-in librqbit (optional external qBittorrent) | ✅ full built-in client |
| FTP / HLS / ed2k | ❌ | ✅ |
| Hoster resolvers | Rust providers (GoFile + direct/file hosts); add = Rust change | JS extensions (any site); hot-updatable; owner's extension exists |
| **Tor / VPN proxy per download** | ❌ none in source | ✅ per-task `follow`/`none`/`custom` + global (http/https/socks5/socks5h) |
| Archive extraction | ✅ zip/7z/rar + streaming in-place | ✅ zip/rar/7z auto-extract (+ delete-after) |
| Game-aware install pipeline | ✅ detect exe, `.ascendara.json`, retry-extraction | ❌ — we build the thin extract → detect → register step, reusing Ascendara's JS scan helpers |
| Usenet | ⚠️ hand-off to user's SABnzbd/NZBGet | ❌ (idea for later; not in the brief) |
| Pause / resume | ✅ | ✅ |
| Automation surface | spawn binary with CLI args | REST API + CLI + webhooks + scripts |
| Licence | MIT (same repo) | GPL-3.0 (separate process — fine) |
| Maintenance | Ascendara team, active Dec 2026 | larger community, active Dec 2026 |

## Why Gopeed wins for MySweetLauncher

1. **Privacy requirement is non-negotiable** — the brief asks for Tor/VPN download options. Gopeed has per-task proxy built in; Ascendara's engine has zero proxy code.
2. **Resolver dynamism** — the "sailing" flow lives on keeping file-hoster resolvers current. Gopeed extensions are JS and hot-updatable; the owner already built one. Rust providers mean recompiling Ascendara's downloader for every new hoster.
3. **Protocol + automation coverage** — FTP/HLS/ed2k, REST API, webhooks, task recovery; no need to build queue management from scratch.
4. **Ascendara engine's edge is small here** — its game-aware install pipeline exists to install from the index we are removing. Our flow is user-link → download → extract → scan exe → create library entry. Gopeed auto-extracts; Ascendara's JS `executableScan` gives exe/installer detection; in-place streaming extraction is an optimisation we skip in v1 (disk cost: archive + extracted at once).
5. **Clean licence boundary** — separate Go binary; no GPL code inside the client.

## What we keep / drop from Ascendara

**Keep**
- `downloads/executableScan.js` — find game exe / installer heuristics
- `system/differential-update.js` — Phase 15 (game updates R&D)
- The **usenet hand-off design** (`usenet.js` / `usenet-core.js`: SABnzbd / NZBGet API) as an optional later idea in `docs/feature-ideas.md` — not v1
- `downloadManifest.js` / `gameUpdateBackup.js` — evaluate in Phase 8 if useful

**Drop from active flows (remove or gate in Phase 1)**
- `sources/*` + `downloads/privateSources*` (policy D-05)
- `downloads/qbittorrent*` + `downloads/usenet*` (v1)
- `binaries/AscendaraDownloader` (no longer invoked; source stays in the fork history, unused)
- Ascendara's download UI flow (replaced by our download manager UI in Phase 8)

## Things to verify in Phase 8

- Run gopeed headless from the AppImage: bundled binary, config/data dirs, auth token, port, clean shutdown
- Install/update extensions programmatically; pin the extension API version
- Gopeed auto-extract on nested / multi-part / password archives; fallback to bundled 7z when needed
- Confirm per-task proxy fields in the REST create-task payload (CLI has `--proxy`; model has `Request.Proxy` — check the API DTO)
- Tor profile: local Tor SOCKS5 (9050); custom VPN SOCKS5/HTTP profile; connection test UI
- GPL notice in `THIRD_PARTY_NOTICES`
