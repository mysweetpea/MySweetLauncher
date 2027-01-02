# Discover, metadata & the MySweetLauncher-services deployment (Phase 7)

Phase 7 adds the discovery surface: a private service (`MySweetLauncher-services`, FastAPI) deployed on
the VPS and the client pages that consume it — **Discover** (search + detail), **Guides**, **Wishlist**.
Metadata and prices only: no download links anywhere (policy check in tests + e2e).

## Service (repo `mysweetpea/MySweetLauncher-services`, private)

`app.py` (routes, cache wiring) · `providers.py` (upstream fetchers) · `cache.py` (SQLite TTL cache) ·
`guides.json` (curated guides) · `Dockerfile` + `docker-compose.yml` + `deploy/nginx-launcher.conf`.

| Endpoint | Data |
|---|---|
| `GET /health` | liveness |
| `GET /api/search?q=` | Steam store search (`appid, name, image, metascore, platforms, price`) |
| `GET /api/game/{appid}` | merged detail — all §5.5 fields + `prices {steam, gog, epic}` + `proton` + `hltb` + `crack` + `sources` + `fetchedAt` |
| `GET /api/game/{appid}/prices` · `/proton` · `/hltb` · `/crack` | per-source endpoints |
| `GET /api/guides` · `/api/guides/{id}` | guides from `guides.json` |

- **Cache**: one SQLite table (`data/cache.db`), per-source TTLs (search 12 h, Steam 2 h, ProtonDB 24 h,
  HLTB 7 d, GOG/Epic prices 1 h, crack 6 h, guides 1 h); "not found" negative-cached 10 min.
  Every response: `ETag` + `Cache-Control: public, max-age=…` + `X-Cache: HIT|PARTIAL|MISS`;
  `If-None-Match` → 304. Logs: `cache HIT steam:367520`, `GET /api/game/367520 -> 200 cache=HIT`.
- **Providers (all keyless)**: Steam storesearch/appdetails · ProtonDB summary JSON ·
  HowLongToBeat via `howlongtobeatpy` (query variants: raw → ™ stripped → base title before " - "/":";
  match exact → query-exact → prefix both ways) · GOG catalogue API (exact-title, `productType=game`) ·
  Epic GraphQL (`searchStoreQuery`, public launcher client credentials — same as legendary/Heroic) ·
  crack status is **pluggable** (`CRACKSTATUS_SOURCE_URL` with `{appid}`), off by default.
- **Honest missing**: a store not carrying the title → `null` + `sources.<store>: "not-listed"`;
  upstream failure → `null` + `"unavailable"`; `installSize`/`lastUpdated` are `null` (Steam's public API
  does not publish them); crack status reports `available:false` + reason unless a source is configured.
  Crack-status sources checked 2026-12-19: crackstatus.net is a generic news portal now, CrackWatcher's
  API needs sign-in, isitcracked.com is a Supabase SPA — none keyless — documented in the service README.
- **Guides**: 5 curated safe-sailing guides (owner review pending; `guides.json` carries
  `ownerReview: "draft — …"`). Links only to an informational allowlist (ProtonDB, PCGamingWiki, GOG);
  a test asserts no `magnet:`/`.torrent`/`.exe`/`.zip`/`.rar`/`download` in any guide link or body URL.
- **Tests**: `pytest` (11) — cache hit/miss/ETag 304, detail merge, honest missing, provider error
  degradation, 404s, crack pluggable source, guides policy, cache expiry. `howlongtobeatpy` + `curl_cffi`
  + FastAPI/uvicorn pinned in `requirements.txt`.

### Deployment (VPS, aarch64)

- `/opt/launcher-services` — runtime files; `docker compose up -d --build`; container `launcher-services`
  listens on `127.0.0.1:8710`; cache volume `./data:/data`.
- nginx site `launcher.mysweetpea.cc` (`/etc/nginx/sites-available/launcher`) proxies to 127.0.0.1:8710
  with an ACME webroot location; `certbot --nginx --redirect` issued the cert (expires 2027-03-19,
  auto-renew). HTTPS redirect is active; `curl https://launcher.mysweetpea.cc/health` → 200.
- DNS: `A launcher.mysweetpea.cc → 129.213.11.104`, proxy OFF (DNS only) — added 2026-12-19 via the
  Cloudflare MCP connection (`mcp__cloudflare__execute`), record id 5b53477b3a77c194bde9606867597a35.
- Update flow: tar-copy → `docker compose up -d --build`.
- VPS access: `kubectl -n holmes exec -i deploy/vps-shell -- ssh -i /ssh/id ubuntu@100.82.13.16 '…'`
  (pipe scripts via stdin — nested quotes break otherwise).

## Client

- `src/shell/discoverApi.mjs` — fetch + localStorage cache (`msp:meta:v1:<key>`, `{at, data}`) backed by a per-storage-instance memory cache.
  Base URL `https://launcher.mysweetpea.cc`, overridable via `localStorage["msp:servicesUrl"]` (dev/tests).
  `getGame` (6 h fresh), `getExtras` (2 min fresh), `getFeatured` (5 min) and `getSoundtrack`/`getTrainers` (24 h) use **stale-while-revalidate (SWR)**:
  fresh cache returns immediately with zero network calls; stale cache (< 7 d old) returns immediately and revalidates once in the background
  (concurrent calls share one request via `INFLIGHT`; 1 min backoff after failures; `subscribeCache(key, fn)` listeners notified via `cacheWrite`).
  Pass `{ fresh: true }` to force a network fetch — on failure it still falls back to cached data (`cached: true`, `error` text); with no cache it throws.
  `peekCache(key)` seeds React state synchronously on first render; `prefetchGameDetail(appid)` warms both endpoints on tile pointerdown.
- `src/shell/discover.jsx`:
  - **DiscoverPage** — search box + suggestion chips; results list (image, name, metascore, platforms,
    Steam price); "Add to wishlist" per row; explicit error state when the service is down
    ("Discovery service unavailable … Nothing is shown rather than stale guesses") and empty state.
  - **DiscoverDetailPage** (`#/discover/:appid`) — hero (header image, title, release/dev/publisher
    line with duplicated dev==publisher collapsed, Steam price pill, wishlist toggle), About (short
    description + long synopsis clamped with Show more), At a glance (ProtonDB tier pill + score +
    reports, HLTB main/+extras/completionist, Metacritic + Steam recommendation count, controller
    support, achievements total, install size, release date, last updated, languages), Prices
    (Steam/Epic/GOG rows with discount + base strikethrough, "Not listed"/"Unavailable"), screenshots,
    system requirements (min/recommended), crack status, sources + fetched time. No anchors at all on
    this page. Cached banner when offline.
  - **GuidesPage** (`#/guides`, sidebar item) — guide cards with expand body + allowlisted links
    (`target="_blank"` opens the system browser via the app's existing window-open handler);
    cached banner when offline; honest error only when nothing cached.
  - **WishlistPage** (`#/wishlist`) — wishlist from settings `mspWishlist` (local storage, persists
    across restarts); cards link to detail; remove; empty state.
- Nav gained **Guides**; sidebar footer "Phase 7 · discover".

## Evidence (2026-12-19)

- `docs/evidence/phase-7-real-searches.txt` — real service, real data: 5 searches → 5 details
  (searched Hades → opened Hades II 1145350, Hollow Knight 367520, Baldur's Gate 3 1086940, Disco Elysium Final Cut 632470, The Last of Us Part I 1888930) — run through the public https://launcher.mysweetpea.cc default after DNS + certbot with every
  field populated or honestly missing (HTLB missing now resolved for Disco/TLOU via query variants;
  install size/last updated null; crack unavailable; per-store not-listed).
- `docs/evidence/phase-7-vps-evidence.txt` — same against the deployed VPS container (port 8710),
  including cache HIT on the second detail call and the live-store price cross-check:
  **Hollow Knight, Disco Elysium, Baldur's Gate 3 — Steam / GOG / Epic all match live** (9/9 checks,
  including "not listed" on both sides).
- `docs/evidence/phase-7-cache-logs.txt` — `docker logs launcher-services` lines showing
  `cache HIT steam:367520` … and `GET /api/game/367520 -> 200 cache=HIT`.
- Screenshots: `phase-7-discover-results.png`, `phase-7-detail-hades-ii.png`, `phase-7-detail-hollow-knight.png`,
  `phase-7-wishlist.png`, `phase-7-guides.png`.
- Offline-from-cache + wishlist persistence + no-links policy: `tests/e2e/discover-smoke.mjs`
  (mock service: search→detail fields, prices, crack, wishlist add/remove across reload, guides expand,
  service down → cached detail banner + honest search error + cached guides, zero external links on
  Discover/detail).
- Client bundle grep: no Epic client id/secret, no `api_key`/`client_secret` string in `build/assets/*.js`.
- Unit: `tests/discoverApi.test.cjs` (5) — URL override, search encoding/errors, cache fallback,
  guides fallback, cache clearing. Suite: 525 tests (524 pass, 1 skip).

## Known limits

- **Artwork architecture (2026-12-24):** automatic art is Steam-official only (cover `library_600x900_2x`, background ordered raw page background → official `library_hero_2x`/`library_hero` → `page_bg_generated_v6b` only as last resort; IGN square icon when metadata has it); non-Steam art is manual-picker only. No IGDB, no SteamGridDB, no BYOK, no server-side art search in the shell. The manual picker searches DuckDuckGo Images client-side via `msp:artwork:webSearch` (`electron/modules/core/artwork-web.js`). `/api/art/search` remains a legacy helper endpoint.
- **Crack status** is a wired endpoint with no keyless source (see above) — reports unavailable honestly.
- **IGDB / SteamGridDB / PCGamingWiki keys**: not provisioned; Steam store data + ProtonDB + HLTB +
  store catalogues cover the §5.5 fields. A future provider slot can add IGDB when keys exist.
- **Wishlist** is local only (cloud sync is Phase 12). **Guides** await owner review before release.
- Service has no auth (public read-only, cached) — same posture as the phase plan; rate limiting / API
  keys come with accounts in Phase 12.
