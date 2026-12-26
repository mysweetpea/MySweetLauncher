# MySweetLauncher — Upstream sync runbook

**Status:** live since Phase 16 (2026-12-20) — first merge completed cleanly; keep this file current as divergences grow.
**History reset (2026-12-26):** the repo moved to a fresh repository (`mysweetpea/MySweetLauncher`, one initial commit, no upstream ancestry) so the contributors panel shows only `mysweetpea`. Upstream syncs now apply the upstream diff as ONE patch per sync (`git apply --3way`) and commit it as our own commit — `git merge ascendara/*` is no longer used (there is no merge-base). The old history lives in the renamed private repo `mysweetpea/MySweetLauncher-legacy` (delete whenever).
**Base import:** Ascendara `main` @ `857a7f8377499a9adc1ff10ccb839fd54ddd8dbb` (2026-12-19, v12.4.2)
**Last sync:** Ascendara `development` @ `5dae8a46` (tags `12.5.0` + `testing`, merged 2026-12-26 `b712896b`) — 55 commits, 3 trivial conflicts

## Automation (added 2026-12-26)

- `upstream.json` — `base` (last merged upstream SHA), `lastSync`, `used` (every upstream file our runtime loads, generated from the require graph of `electron/app.js` + `electron/preload.js`, including modules loaded by a helper called with a path literal).
- `scripts/upstream-sync.mjs` — `manifest` (regenerate `used`), `check [ref]` (pending commits + used-file changes + auto-safe verdict; writes `target`/`ahead`/`auto_safe` to `$GITHUB_OUTPUT`), `digest [ref]` (PR body), `merge <ref>` (new branch `upstream-sync/<ref>`, merge, resolve the known conflicts: README ours · `package.json` ours + drop extraResources whose upstream folder is gone · `core/config.js` theirs + our `appVersion` line; then bump `base`/`lastSync`).
- `.github/workflows/upstream-sync.yml` — Mondays 06:17 UTC + manual dispatch: fetch upstream, target = newest `X.Y.Z` tag ahead of `base`, merge on a branch, run unit tests + renderer build, open a PR (digest body). Auto-merges only when **no `used` file changed and `package.json` stays semantically the same in `dependencies`, `devDependencies`, `scripts`, `build`** (version-only bumps are fine; we keep ours on conflict, so real package changes always need eyes) and tests+build are green; otherwise the PR waits for review.
- `tests/danglingRequires.test.mjs` — every relative require/import in `electron/` + `src/shell/` must resolve; catches upstream deleting a module we still load (e.g. `compat/vodka.js`).
- Target is the **newest tag**, not `ascendara/main` (their `main` lags releases — it was still 12.4.2 when 12.5.0 shipped). `development` is watched for the digest only.

## Port ledger (12.5.0 → MySweetLauncher, 2026-12-26)

| Upstream change | Verdict | Where it landed |
| --- | --- | --- |
| Steam local playtime + achievement unlocks (`electron/modules/library/steam-stats.js`) | **Ported + 3 fixes** (keyless, localconfig + appcache/stats) | `electron/modules/core/steam-local.js` (sync reader reusing upstream's binary parser; `steamRoots()` shared) → `scanSteam` and the store-accounts owned import attach `playtimeSeconds` / `lastPlayed` / `steamAchievements`; `achievements.mergeSteamLocal` writes definitions + unlocks (`unlock_source: steam-local`). Fixes over upstream: (1) account pick falls back to the newest `timestamp` when `loginusers.vdf` has no `mostrecent` (two saved accounts) and then to the newest `localconfig.vdf`; (2) real schemas type achievement stats as the string `ACHIEVEMENTS`, not `type_int 4` — both accepted; (3) unlocks merge for the whole owned Steam list, not only installed games |
| Linux native executable detection | **Ported** | `library-import.js`: `EXE_EXT` covers `.x86/.amd64/.arm64/.aarch64/.bin`; extensionless ELF magic sniff (`isGameExecutable`) in folder scan + executable validation |
| Session history / "usual session" stats | Skipped — our `play_sessions` + Playtime page already cover it |
| Filter by source | Skipped — hub/store/genre/search cover it |
| Taste engine / For You / cloud sync / reports | Skipped — out of scope (no Ascend cloud, home removed) |
| Vodka removal | Taken by the merge (upstream deleted it; we never wired it) |
| Translator removal | Taken by the merge (config.js theirs + our appVersion line) |

## Remotes

| Remote | URL | Purpose |
|---|---|---|
| `origin` | `git@github.com:mysweetpea/MySweetLauncher.git` | our repo |
| `ascendara` | `https://github.com/Ascendara/ascendara.git` | upstream (MIT) — fetch/merge only, never push |

## Policy

- Keep our changes in **new files/modules**; touch upstream files surgically so merges stay readable.
- Do not reformat upstream files.
- Every sync runs the tests (`yarn test`, `yarn build`) and a manual smoke (launch app, import smoke list) before merging to `main`.
- Record each sync in the log below (date, upstream SHA, what conflicted, what was decided).
- Upstream is MIT: keep its `LICENSE`/copyright text (we distribute under AGPL-3.0 with MIT parts preserved — see ARCHITECTURE D-11).

## Sync procedure (≈ monthly, or before starting a phase)

```fish
git fetch ascendara --tags --force
node scripts/upstream-sync.mjs check        # target + ahead + auto-safe
node scripts/upstream-sync.mjs merge <ref>  # branch upstream-sync/<ref>: applies `git diff base target` with `git apply --3way`, resolves README/package.json/core/config.js, bumps upstream.json, ONE commit
# if it exits 2: resolve the listed conflicts by hand, `git add -A`, commit
HUSKY=0 yarn install --frozen-lockfile   # only if yarn.lock changed
yarn test
yarn build
# manual smoke: launch app, open library/detail, one launch, quit
git push -u origin upstream-sync-<ref>     # open a PR (the weekly workflow does this)
```

## Files we intentionally diverge from upstream (maintain this list)

| Path | Why | Merge rule |
|---|---|---|
| `README.md` | MySweetLauncher README, not Ascendara's | keep ours |
| `LICENSE` | repo root becomes AGPL-3.0 (Phase 1); Ascendara MIT text preserved under `licenses/` + THIRD_PARTY_NOTICES | keep ours, keep MIT notice |
| `package.json` (name/product/version) | rebrand (Phase 1) | keep ours, take upstream deps/scripts |
| `.github/workflows/*` | upstream Ascendara workflows removed; replaced by `msp-ci.yml` | keep ours; do not restore upstream workflows |
| `src/index.html`, `src/main.jsx`, `src/shell/*` | new MySweetLauncher renderer shell (old Ascendara renderer stays unused in `src/`) | keep ours |
| `electron/app.js` | app name, msp init, source-handler gating, disabled Ascendara network checks | re-apply around upstream changes |
| `electron/modules/core/settings.js` | `mspSidebarCollapsed` default | keep ours |
| `electron/modules/app/{protocol,window}.js`, `core/{local-server-security,security}.js`, `app.js` | rebrand + local port `46870` (was 46859) | keep ours (must stay consistent) |
| `electron/modules/sources/*`, `downloads/privateSources*`, `downloads/qbittorrent*`, `downloads/usenet*`, `binaries/AscendaraDownloader` usage | removed/gated by D-04/D-05 | leave removed/gated; if upstream changes them and we still want removal, re-apply |
| `LICENSE`, `licenses/`, `THIRD_PARTY_NOTICES.md` | AGPL-3.0 root + Ascendara MIT text preserved | keep ours |
| `electron/preload.js`, `electron/modules/core/{msp,msp-db,library,library-ipc,playnite-backup,playnite-ipc,launch,launch-ipc,library-import,import-ipc,emulation,emulation-ipc}.js`, `src/shell/` (incl. `discoverApi.mjs`, `discover.jsx`, `Downloads.jsx`), `extensions/gopeed-extension-filehosters/`, `tests/fixtures/` | `msp:` IPC surface, SQLite schema/repo, shell UI, Playnite backup importer, launch core, library importers, emulation shelf, discover pages, downloads (gopeed engine supervisor + vendored extension) | keep ours |
| `electron/modules/library/litedb-reader.js` | reused upstream LiteDB v4 reader (Phase 3 depends on it) | keep current — don't drop |
| `electron/modules/library/launcher-discovery.js` | reused `parseVdf` + `NON_GAME_EXECUTABLE` / `HELPER` / `SUPPORT_TITLE` regexes (Phase 5 imports them; the exports line is ours) | keep current — don't drop the exports |
| `electron/modules/retro/scanner.js` | reused per-console ROM discovery (`scan`, `parseSfo`, `cleanTitle`) for the emulation shelf (Phase 6 imports `scan`/`parseSfo`; pure, no Electron imports — keep it that way) | keep current |
| `electron/modules/core/settings.js` | `mspSidebarCollapsed` + `mspLibraryView` defaults | keep ours |

*(grow this table as Phase 1+ edits upstream files)*

## Pinned external pieces (not merged via git)

- **Gopeed** — pinned release, updated deliberately (Phase 8); extensions: `~/projects/gopeed-extension-filehosters`.
- **Fluxer** — self-hosted, pinned (Phase 14).
- **PlayniteAchievements** — Phase 9 shipped an own watcher + keyless Steam schema provider instead of a C# port; capability map in `docs/porting/playniteachievements.md`.
- **Playnite** — watch for a Linux release; re-evaluate plugin bridge then (Phase 11).

## Upstream branch model (observed 2026-12-20)

- `main` = release branch: bumped at release time (`chore: bump version to 12.4.2` @ `857a7f83`).
  At sync time `main` had **no commits** since our base import — merging it is a no-op.
- `development` (also tagged `testing`) = the branch that actually moves between releases
  (`git ls-remote ascendara 'refs/heads/*'` → `development`, `main`, a snyk-fix branch).
  On 2026-12-20 it was **6 commits ahead of main**: `feat(library): filter by source`,
  `feat(search): offer adding a magnet or link when nothing matches`,
  `fix(linux): scan imported games' install folder for wine dll overrides`,
  `fix(replay): ignore reduced motion`, `fix(replay): pace canvases by frame time`,
  `fix(replay): stop ambient loops flickering`.
- Sync rule: merge the newest of `ascendara/main`; when `development` is ahead and the owner
  wants it, merge `development` too (it is upstream's pre-release line — CI + tests gate it).

## Sync log

| Date | Upstream SHA | Notes |
|---|---|---|
| 2026-12-19 | `857a7f83` | base import from Ascendara `main` (v12.4.2) |
| 2026-12-20 | `f566622d` | **first sync.** `git merge ascendara/main` → already up to date. `git merge ascendara/development` → **clean, 0 conflicts**: 9 files, +182 −28 (`electron/modules/library/games.js`, `electron/replay/{replay.js,replay.css}`, `src/pages/{Library,Search}.jsx`, `src/components/AddDownloadDialog.jsx`, `src/lib/libraryCollection.js`, `src/translations/en.json`, new `tests/libraryCollection.test.cjs`). All upstream edits landed in Ascendara's legacy renderer/back-end files that we keep untouched; **none touched `src/shell/*`, `electron/modules/core/{msp*,library,achievements,launch,emulation,updater,game-updates}*`, `preload.js`, `package.json` publish config** — our divergence surface stayed clear. `yarn test` 561 / 560 pass / 1 skip; `yarn build` ok; shell + library e2e smokes PASS. Committed `f7703356`, fast-forwarded `main`, pushed. |
| 2026-12-26 | `5dae8a46` | **12.5.0 + post-release**: 55 commits (`857a7f83..5dae8a46`). 3 conflicts: `README.md` (ours) · `electron/modules/core/config.js` (theirs — translator/Python removal — + our `appVersion` from `package.json`) · `package.json` (ours; dropped the deleted `AscendaraLanguageTranslation` extraResource). Upstream deletions applied clean (`compat/vodka.js`, translator, `plugins/console-saves`, `curated-games.json`) with no dangling references. `node --test` 990 pass / 0 fail / 1 skip. Committed `b712896b`. |

## Conflict zones to expect next time

None hit yet. Upstream's active areas (from this sync and recent history): `electron/modules/library/games.js`
(their old DB layer — we don't call it), `electron/replay/*`, `src/pages/*` + `src/components/*` (their old
renderer — unused by our shell), `src/translations/en.json`, `electron/modules/linux*` (wine dll scan).
Our modified-upstream files from the table above (`electron/app.js`, `preload.js`, `settings.js`,
`core/security.js`, `local-server-security.js`) were not touched upstream this round; if they are,
resolve per the merge rules column (keep ours, re-apply upstream change around it).

## Commands actually run for this sync

```bash
git fetch ascendara '+refs/heads/*:refs/remotes/ascendara/*' --tags
git switch -c upstream-sync-20261220
git merge --no-edit ascendara/main            # Already up to date.
git merge --no-commit ascendara/development   # Automatic merge went well; 0 conflicts
yarn test && yarn build                       # 561 tests, build ok
node tests/e2e/shell-smoke.mjs && node tests/e2e/library-smoke.mjs   # PASS
git commit -m "merge: upstream ascendara/development (testing) 857a7f83..f566622d — first clean sync"
git switch main && git merge --ff-only upstream-sync-20261220 && git push origin main
```
