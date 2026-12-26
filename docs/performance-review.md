# Performance, large-library & offline review (Phase 16, 2026-12-20)

Evidence: `docs/evidence/phase-16-perf.txt`, `p16-01-discover-offline.png`, `p16-02-library-5000.png`.
Environment: CachyOS, Ryzen 7 9700X, 32 GB RAM, NVMe. App = packaged `dist/linux-unpacked` build
(electron 40.10.6) driven over CDP; library = real SQLite repo (`msp-db` + `library`) with **5,000 games**.

## Results

| Check | Result |
|---|---|
| Seed 5,000 games (createGame + relations, one transaction each) | 17.1 s total (one-off import cost), DB 2.9 MB WAL |
| `listGames` default (limit 60) | **11.3 ms** avg (min 9.8 / max 33.2) |
| `listGames` limit 2000 | 10.2 ms avg |
| `listGames` search `"Dragon 4"` | **0.57 ms** avg |
| `listGames` search with no matches | 0.29 ms avg |
| `listGames` genre + status filter | 0.64 ms avg |
| `homeRows()` (hero, continue, recent, favourites, collections) | 5.6 ms avg |
| `lookups()` | 0.16 ms avg |
| `yearReview(2026)` | 1.9 ms avg |
| **App startup** — CDP reachable / shell rendered (.sidebar nav) | fresh HOME **343 / 524 ms** · 5,000-game HOME **312 / 498 ms** |
| Library page with 5,000 games | ready in **1.26 s**; count label `5000 games`; **5,000 cards in the DOM** |
| Library search "Dragon 4" via UI (debounce included) | **433 ms** → `94 games` |
| Home page after library | **42 ms** |
| Memory RSS after 5,000-game library render | **1.30 GB total** across 5 processes (289 + 56 + 56 + 305 + 598 MB); fresh HOME 0.89 GB |
| Offline discovery (service URL pointed at closed port) | error in **32 ms**: "Discovery service unavailable — the discovery service is unreachable. Nothing is shown rather than stale guesses — try again in a moment. Retry" |

## Bundle size (found & fixed this phase)

`app.asar` was **278 MB** (18,688 `node_modules` entries) because `build.files` forced `node_modules/**/*`
and 41 renderer-only packages (radix, react, lucide-react, recharts, framer-motion, firebase, hls.js,
i18next, …) sat in `dependencies` — they are already bundled by Vite into `build/assets/`. They are now
`devDependencies` (runtime requires are covered by the 11 remaining prod deps), and `node_modules/**/*` is
removed from `files`:

- `app.asar` **278 MB → 18.1 MB** (1,455 node_modules entries)
- prod deps **52 → 11**; packaged launch verified (library create/list/remove, updater card, settings)
- next tagged release will ship a much smaller AppImage/deb; updater delta download shrinks with it

## Notes / ceilings

- **Library renders every game at once** (no virtualization): 5,000 cards = 1.26 s and +0.4 GB renderer RSS.
  Fine at the real library size (~650 games; measured earlier phases), but a **virtualized/windowed grid is
  the follow-up** if member libraries grow past ~3–5k (note: `ponytail` — don't build it before it hurts).
- Startup stays ~0.5 s with or without a large library (DB open + first query are lazy per page).
- Offline behaviour: Discover degrades to the friendly error + Retry, cached detail/guides stay readable
  (localStorage `msp:meta:v1:` cache, Phase 7); Home deals/trending hide when unreachable.
- Error copy reviewed in the touched surfaces (Discover error/empty, library `form-error`, updater states).
