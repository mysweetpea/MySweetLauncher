# Game Scrobbler (gs-playnite) audit vs MySweetLauncher — playtime + achievements

Date: 2026-12-24 · Owner request: deep, evidence-based comparison of
`github.com/game-scrobbler/gs-playnite` with our launcher's playtime and achievements.

**Name note.** The link labelled `justin-delano/PlayniteAchievements` points at
`game-scrobbler/gs-playnite` — **Game Scrobbler for Playnite** (GPL-3.0, 21★, v2.10.1,
2026-12-21). PlayniteAchievements (MIT, 121★) is a different project and was audited
separately; its capability map is `docs/porting/playniteachievements.md`.
This document covers **gs-playnite** only. GPL-3.0 means no code reuse — design
reference only.

**Evidence base**
- gs-playnite: shallow clone of `main` @ `752e436` (Release Please v2.10.1), 41 non-test
  C# files / 12,112 LOC, 38 test files / 11,842 LOC / 569 `[Fact]`/`[Theory]` tests;
  every `Services/`, `Api/`, `Models/`, `View/` file read, not just the README.
- MySweetLauncher: `main` @ `9695a1f0`.
- Real data: owner's pre-wipe library snapshot
  `~/.local/share/MySweetLauncher/pre-wipe-20261222/mysweetlauncher.db`; Playnite backup
  `/mnt/software/misc/playnite-backup-20261022` (Game Scrobbler hashes, Playnite
  Achievements cache, SuccessStory files).

---

## 1. What gs-playnite actually is

A **Playnite plugin that scrobbles to the GameScrobbler cloud service**. It is three
things, and none of them is a local achievement tracker:

| # | Job | Where | Notes |
|---|---|---|---|
| 1 | **Session scrobbling** (start/finish to `api.gamescrobbler.com`) | `Services/GsScrobblingService.cs` | hooks `OnGameStarting`/`OnGameStopped`/`OnApplicationStopped` (`GsPlugin.cs:266-439`); durable pending queue; concurrency per game; app-shutdown finishes |
| 2 | **Library + achievement sync** (full/diff, chunked v4, hash baseline) | `GsScrobblingService.cs:1021-1800`, `Api/GsApiClient.cs`, `Models/GsSyncHashIndex.cs`, `Services/GsHashUtils.cs` | slim v3 DTO; playtime/play_count/last_activity + metadata + achievement counts; compact SHA-256 per-game fingerprint index |
| 3 | **Desktop shell** | `GsPlugin.cs`, `View/*.xaml`, `GsPluginSettingsViewModel.cs` | sidebar + Extensions menu, settings/diagnostics, account linking (URI handler + manual token), server notifications, update check, embedded dashboard WebView for themes |

Achievements are **not stored or rendered** by the plugin. `GsPlayniteAchievementsHelper.cs`
reads Playnite Achievements' `achievement_cache.db`; `GsSuccessStoryHelper.cs` reads
SuccessStory JSON; `GsAchievementAggregator.cs` picks the first provider with data and
uploads name/description/unlocked/unlock-time/rarity per game. No achievement UI, no
notifications, no manual editing, no scoring, no screenshots, no filters.

The "analytics" in the README (Universe, Play Timeline, Dossier, Chat With Your Library,
For You, AI Roast, Stats 17 charts, Library, Social) live on **gamescrobbler.com**
(the embedded dashboard is a WebView of the website). Dossier / Chat / For You / AI Roast
are AI and are **dropped per owner** — not considered for parity below.

---

## 2. Feature comparison

### 2.1 Playtime / session tracking

| Capability | gs-playnite (evidence) | MySweetLauncher (evidence) | Verdict |
|---|---|---|---|
| Start/stop on launch | Playnite events `GsPlugin.cs:266-288` → `GsScrobblingService.cs:202-354` | Electron launch hooks `launch-ipc.js:128-345`; SQL in `launch.js:490-524` | ✅ parity |
| Concurrent games | `ActiveSessionsByGameId` map + per-game gate `GsData.cs:105,234-248`; `GsScrobblingService.cs:37-47,167-192` | `running` Map per gameId + per-session rows `launch-ipc.js:120`, `launch.js:492` | ✅ parity |
| Persist session before doing work | pending start queued to disk before the network await (`GsScrobblingService.cs:224-230`), finish persisted likewise (`302-326`) | SQLite row inserted before spawn (`launch-ipc.js:181`), transactional finish (`launch.js:503-517`) | ✅ local equivalent |
| Crash / restart recovery | pending queue flushed at startup, every 5 min, max 5 attempts, dropped counter (`GsApiClient.cs:321-447`, `GsPlugin.cs:345-377`) | heartbeat every 30 s (`launch-ipc.js:18,220-231`); `recoverOpenSessions()` on startup settles `ended_at IS NULL` using last heartbeat (`launch.js:527-550`, called `launch-ipc.js:476`) | ✅ local equivalent (≤30 s loss on crash) |
| **Quit while a game is running** | `OnApplicationStoppedAsync` finishes every active session at app stop (`GsScrobblingService.cs:369-436`) | **no quit hook** — `electron/app.js:645-663` before-quit does not touch launch sessions; child is detached and keeps playing while heartbeat stops; next start settles at the last heartbeat (`launch.js:527-550`) | ❌ **gap F1** |
| Short / queued start-finish pairing | finish persists its timestamp before awaiting a slow start; pairs by `session_id` or exact `started_at` (`GsScrobblingService.cs:260-345`, `GsData.cs:250-271`) | synchronous local DB — no pairing needed; 0 s sessions still finish cleanly | ✅ N/A locally |
| Launcher handoff (steam:// / xdg-open) | Playnite owns the process life-cycle | waits for first folder-process sighting, doesn't count launcher wait, ends when process disappears (`launch-ipc.js:167-200,300-335`) | ✅ ours is arguably better |
| Tracking modes | always on for allowed library plugins | folder / process / none per game (`RunFields.jsx`, `launch-ipc.js:159-200`) | ✅ ours |
| Playtime history (sessions) | server-side; Play Timeline on the site | `play_sessions` rows; detail `sessions` (10) + `activity` per day (`library.js:647-668`); Playtime page recent 20 (`library.js:1312-1330`) | ✅ local equivalent, shallower UI |
| Imported history | syncs whatever Playnite holds (`Playtime`/`PlayCount`/`LastActivity`) | Playnite backup map `playnite-backup.js:305-307`; Game Scrobbler hashes `playnite-extensions.js:699-737` (seconds, MAX upsert, idempotent) | ✅ parity |
| Imported totals vs charts | cloud has the real sessions | **totals (`games.playtime_seconds`) include imports; `yearReview` / `activity` / sparkline read `play_sessions` only** — see F2 | ❌ **gap F2** |
| Edit / correct playtime | not in the plugin (Playnite's own Edit Playtime) | only in the legacy Ascendara `GameScreen`/`StoreGameScreen` (`EditPlayTimeDialog.jsx`); the shell Playtime page and detail have no edit | ❌ **gap F4** |
| Device / platform label | optional synced `DeviceLabel` (`GsData.cs:93-98`, settings card) | n/a (no accounts yet) | future Phase 12 |

### 2.2 Library metadata

The v3 sync DTO carries: `playnite_id, game_id, plugin_id, source_name, game_name,
completion_status, is_installed, user_score, is_favorite, is_hidden, date_added, modified,
playtime_seconds, play_count, last_activity, achievement_count_unlocked/total`
(`GsScrobblingService.cs:444-478`) plus an integration-account identity block (Steam
`UserId` read from the Steam plugin config, `GsIntegrationAccountReader.cs`) — all of
these exist locally in our schema; sync transport is Phase 12 territory.

Allowed-source filtering (`GsAllowedPlugins.cs:20-62`) is a Playnite-cloud scope rule, not
a feature we need.

### 2.3 Achievements

| Capability | gs-playnite | MySweetLauncher | Verdict |
|---|---|---|---|
| Source of truth | reads PA SQLite (`Users.IsCurrentUser=1`, `UserGameProgress`, `AchievementDefinitions`, `UserAchievements`) + SuccessStory JSON (`GsPlayniteAchievementsHelper.cs`, `GsSuccessStoryHelper.cs`) | own watcher (Goldberg/GSE/EMPRESS/CODEX/RUNE/OnlineFix/Hoodlum + native), Steam schema + rarity scrape, Heroic GOG cache, RPCS3 trophies, PA cache import, manual add/edit (`achievements.js` 1,288 LOC, `achievements-ipc.js` 1,032, `consoleAchievements.js` 423) | ✅ ours is the tracker; GS is only a bridge |
| Provider arbitration | aggregator prefers live plugin over data-only leftovers; atomic counts; skips zero-total (`GsAchievementAggregator.cs:1-87`) | importer + watcher write into one table keyed `(game_id, api_name)`; origins preserved (`achievements.js upsertDefinitions/recordUnlocks`) | ✅ equivalent in practice |
| Rarity | `GlobalPercentUnlocked` uploaded (`GsPlayniteAchievementsHelper.cs`) | rarity column + label + tiers/filters (`achievements.js`, `achievementFilters.mjs`) | ✅ parity+ |
| Unavailable read ≠ empty | full sync aborts, diff defers, cleared only for removed games (`GsScrobblingService.cs:56-81,1695-1708`) | refresh 404/no-schema = empty success, network error retries after 12 h; `upsertDefinitions` never deletes, unlocks never cleared (`achievements-ipc.js:835-930`) | ✅ local equivalent (no destructive diff) |
| Sync toggle / provider status | "Sync achievement data" setting + provider status line (`GsPluginSettingsView.xaml`) | auto-fetch gate is env-only `MSP_DISABLE_AUTO_ACH=1` (`achievements-ipc.js:877-879`); `msp:achievements:meta` (incl. `excluded`) has no renderer caller | ⚠️ **gap F6** (small) |
| SuccessStory import | supported | not supported | skip — evidence: owner backup has 1,705 SS files but only 22 games with unlocks (232 items); 21/22 already covered by the PA cache (one game / 8 unlocks would be added) |
| Unlock UI, toasts, screenshots, completion, scores, filters, CSV, gallery | none of it | all of it (`Achievements.jsx` 1,611 LOC, docs/achievements.md) | ✅ ours far ahead |

### 2.4 Dashboard analytics — non-AI only

| Site feature | What it does | Local candidate |
|---|---|---|
| Play Timeline | sessions over time, most active periods, habits | **F3** mount the existing `yearReview` (backend `library.yearReview` at `library.js:915-950` computes total, games/days played, monthly histogram, top 5, achievements, games added; `src/shell/yearReview.jsx` 107 LOC) — **currently imported by no page** (grep: only its own file, preload + IPC) |
| Stats (17 charts) | genres, platforms, companies, franchises, release years, modes, playtime trends | **F8** cheap local subset on Playtime page: by month, by `Store:` category, by `Playable:` bucket, by platform (all data already in `games`, `play_sessions`, `game_categories`, `genres`) |
| Library (web) | collection, achievement rarity, sort by playtime, grid/table | our Achievements hub + Playtime ranking already cover the useful part; optional rarity sort |
| Universe | force-directed graph of games/genres/platforms | skip — visual toy, high effort, no launcher job |
| Social | friends, Discord, linked accounts | Phase 14 (deferred) |
| Public API + MCP | AI-agent access | skip |

### 2.5 Explicitly dropped (owner)

AI: Dossier, Chat With Your Library, For You recommendations, AI Roast. None of the
plugin's own code does AI — those are website features behind the embedded WebView.
Not considered for parity.

---

## 3. Findings (ordered)

**F1 — Session not finalised when the launcher quits mid-game (S, data loss).**
`electron/app.js:645-663` `before-quit` does no launch cleanup; `launch-ipc.js` has no
window-level hook; `recoverOpenSessions` settles at the last 30 s heartbeat. Quit while
playing → the time between the last heartbeat and app exit is lost, `ended_at` and
`last_played_at` are earlier than reality, and the "session end" is wrong in the history.
Game Scrobbler does the same job at app stop (`GsScrobblingService.cs:369-436`).
Fix: a `settleRunningSessions()` (finish every `running` entry at quit) wired to
`before-quit`, plus a unit test; same treatment for pending handoffs (no session → drop
the watcher). Optionally keep the heartbeat write in the same handler.

**F2 — Imported playtime is invisible to session-derived stats (S–M, honesty).**
`playtimeOverview` sums `games.playtime_seconds` (`library.js:1284-1312`);
`yearReview`, `game.activity` and the Overview sparkline sum `play_sessions`
(`library.js:915-950`, `647-668`, `gameDetail.mjs:187-220`). Real evidence: the pre-wipe
library had 10 games with 6,910,670 s (1,919.6 h) imported and **0 `play_sessions` rows**
— so Playtime says 1,919.6 h while the detail Activity tab shows 0 sessions / 0 longest /
0 last-7-days and YearReview reports no activity. Playnite and Game Scrobbler only store
totals (`Playtime`/`PlayCount`/`LastActivity`), so imported history has no dates and
cannot honestly become a timeline.
Fix (pick one, needs owner): derive untracked = `max(0, playtime_seconds −
SUM(sessions.seconds))` and (a) label the Playtime page/YearReview "sessions recorded by
MySweetLauncher" plus an "imported history" figure, and (b) in the Activity tab hide
"Longest session" when there are no sessions instead of showing 0. No schema change
needed for (a)/(b). A synthetic import session row would poison averages/longest — don't.

**F3 — YearReview exists but is dead code in the shell (S).**
`electron/modules/core/library.js:915-950`, `preload.js:43`, `library-ipc.js:618` and
`src/shell/yearReview.jsx` are all present; nothing imports `YearReview`
(`grep -rn YearReview src` → only the component). Mount it on the Playtime page — this is
the closest local equivalent of Game Scrobbler's Play Timeline and costs one import.
(Do F2's labelling with it so the numbers reconcile.)

**F4 — No way to correct playtime in the shell (S–M).**
Legacy `EditPlayTimeDialog` only exists on the old `GameScreen`/`StoreGameScreen`;
`GameForm`, the detail page and the Playtime page have no playtime field. The core
library accepts `playtimeSeconds` (`library.js:345-348`) and `play_sessions` is
writable. Add "Correct playtime…" on the detail / Playtime row: set the total, or add a
manual session (with date) — useful for imported-only games and for the F2 mismatch.
Playnite itself has Edit Playtime; GS has none (it inherits Playnite's).

**F5 — Lutris import selects but drops `playtime` (S).**
`library-import.js:314` selects `playtime, lastplayed`; the entry object (lines ~350-357)
maps `lastPlayed` only, and neither `mergeIntoGame` (`1153+`) nor the create path
(`1360-1375`) writes `playtimeSeconds`. Lutris `pga.db.playtime` is seconds — carry it
into `playtime_seconds` on create and `MAX()` on link, same as the Playnite/GS importer.

**F6 — Achievement auto-fetch is env-only; `excluded` has no UI (S).**
`achievements-ipc.js:877-879` returns false only for `MSP_DISABLE_AUTO_ACH=1`;
`msp:achievements:meta` is registered (`:976`) and gates `refresh`/`refreshStale`
(`detail.meta.excluded`), but no renderer calls it. Add a Settings "Auto-fetch Steam
achievements" toggle (kv) and an "Exclude from auto-fetch" switch in the per-game
Achievements detail (`ach-*` panel) — the backend already supports both. Gives the local
equivalent of GS's "Sync achievement data" setting.

**F7 — Session history is shallow (S, optional).**
Playtime page shows the latest 20 sessions; detail shows 10 (`library.js:649,1312`).
Fine until F3 is mounted; if a full history is wanted later, page `play_sessions` rather
than adding a new view.

**F8 — Playtime analytics depth (M, feature).**
Game Scrobbler's web Stats has 17 charts; our Playtime page has 4 stat cards + ranking +
recent sessions. Add, from existing tables: monthly trend (12 bars), time by `Store:`
category, time by `Playable:` bucket (genre), by platform, avg/longest session, active
days. Keep it one card section on `Playtime.jsx` + one `library.playtimeOverview`
extension. Do not build Universe/graph views.

**F9 — Data-health line (optional).**
GS settings surface pending/dropped scrobble diagnostics; the local analogue worth
having: "N sessions recorded · M games with imported totals (no session dates) · last
session <date>". One muted line on Playtime page; fold into F2.

---

## 4. What NOT to build

| Item | Why |
|---|---|
| SuccessStory import | 22 games with unlocks in the owner backup; 21 already covered by PA cache; 1 game / 8 unlocks net |
| Universe graph | Site-only, high effort, no launcher job |
| Cloud sync, account linking, device label, server notifications, telemetry, 7-language localization | GS is a cloud client; these are Phase 12 (accounts) scope. GS is a good *design* reference for it (below) |
| Copying gs-playnite code | GPL-3.0 — would force publishing our source; ideas only |
| AI analytics (Dossier/Chat/For You/AI Roast) | Owner: do not want |

---

## 5. What gs-playnite does better — steal the design, not the code

1. **Session lifecycle is treated as a journal.** Start and stop are persisted before any
   await; app stop writes finishes for every active session in one durable mutation
   (`GsScrobblingService.cs:224-230,302-326,413-415`). → F1.
2. **Unavailable ≠ empty.** A failed provider read never clears uploaded achievements;
   full sync aborts, diff defers (`GsScrobblingService.cs:56-81,1695-1708`). Our importer
   already never deletes; keep this invariant if a future cloud sync lands.
3. **Pending-work reconciliation.** Queue admission ID + local baseline are only advanced
   on server confirmation; stale baselines self-heal via an identity generation stored in
   both files (`GsData.cs:187-192`, `GsSyncHashIndex.cs`). This is the blueprint for
   Phase 12 library/achievement sync.
4. **Circuit breaker with permanent-rejection escape** (`GsCircuitBreaker.cs`): 5
   failures / 1 min cooldown, 3 retries/backoff, 4xx never trips the breaker.
5. **Crash-safe files** (`GsAtomicFile.cs`): temp-file recovery + 6-attempt retry on
   transient locks. Our SQLite covers us locally; relevant when a JSON settings store or
   Phase 12 sync snapshot is added.
6. **Diagnostics in settings**: last sync, provider status/version, pending/dropped
   counters. → F9-lite / F6.

---

## 6. Recommended order

1. **F1** — finish sessions at app quit + test (data correctness).
2. **F2 + F3 + F9 + F8** — one Playtime page pass: mount YearReview, show imported vs
   recorded honestly, add breakdowns (month / store / genre / platform), drop the 0-longest
   oddity.
3. **F4** — "Correct playtime" (set total + add session) in the shell.
4. **F5** — Lutris playtime import.
5. **F6** — achievement auto-fetch toggle + per-game exclude.
6. Later (Phase 12): use §5 as the sync design brief; do not port code.

---

## Appendix — measurements

- gs-playnite: v2.10.1, commit `752e436` (2026-12-21), GPL-3.0, 21★, pushed 2026-12-23.
  41 non-test C# files / 12,112 LOC; 38 test files / 11,842 LOC; 569 facts/theories.
  Largest files: `GsScrobblingService.cs` 1,851; `GsApiClient.cs` 1,610; `GsData.cs` 1,292.
- MySweetLauncher (playtime + achievements surface): `achievements.js` 1,288;
  `achievements-ipc.js` 1,032; `consoleAchievements.js` 423; `goldberg.js` 605 +
  `goldberg-ipc.js` 246; `playnite-extensions.js` 866; `playnite-backup.js` 648;
  `launch.js` 572; `launch-ipc.js` 496; `Achievements.jsx` 1,611; `Playtime.jsx` 135;
  `yearReview.jsx` 107. Unit tests in the 9 related files: 71.
- Pre-wipe DB (`pre-wipe-20261222/mysweetlauncher.db`): 79 games; 10 with playtime;
  `SUM(playtime_seconds)` 6,910,670 s = 1,919.6 h; `SUM(play_count)` 1,193;
  `play_sessions` 0 rows; achievements 2,820 definitions / 250 unlocked / 52 games.
- Live dev DB (2026-12-24): 10 games, 1,006 s, 2 sessions, 362 achievement definitions,
  0 unlocked — the small post-wipe test profile.
- Playnite backup: PA cache 1,263 games / 30,306 definitions / 1,164 unlocks (import
  evidence: `docs/evidence/phase-pnext-evidence.txt`). SuccessStory 1,705 JSON files,
  22 games with unlocks (232 items), 21 of 22 also present in the PA cache.
