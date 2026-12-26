# Game updates — feasibility memo & prototype (Phase 15)

Question: can MySweetLauncher update a DRM-free game **without redownloading the whole thing**?

Short answer: **partly.** Update *packs* exist and are small (often 0.5–4 GB on a 30–100 GB
install), but the DRM-free sources the library is built from mostly publish **full builds
only**, the sources that do publish patch packs ship them as Windows installers or as
extract-overwrite folders behind unreliable links, and nothing in this ecosystem carries
file hashes. A safe update path is therefore: **opt-in, user-supplied patch archives,
extract-and-overwrite only, with backup + verification + rollback, and a one-click
fallback to reinstalling the full release.**

Research probes were run on 2026-12-19 (GameBounty, SteamRIP, FitGirl, ElAmigos, MaGamers
update index, scene update packs).

---

## 1. What the sources actually ship — go / no-go

| Source type | What exists | Incremental? | Verdict |
|---|---|---|---|
| **GameBounty** (gamebounty.world/.st/.site) | Pre-installed builds, one build per page ("Build 27382578 · Updated 2 days ago · 57.8GB"), a "Recently updated" index (8,664 games tracking the latest Steam build), mirrors via `/api/dl/<slug>/<base64url>` (FilesYard, DropDrive, VikingFile, FileDitch…). Probed 007 First Light: 4 download links, all the same full 57.8 GB build. | No — full re-upload per build | **Version metadata: GO** (page exposes Build + Updated date). **Incremental: NO-GO** — fallback is full re-download / reinstall. |
| **SteamRIP** | Pre-installed Steam copies + `Read_Me_Instructions.txt`. No update section on pages. | No | **NO-GO** incremental; full re-download only. |
| **FitGirl** | Full repacks; an updated game is a new full repack. No "update only" packs. | No | **NO-GO** incremental; full reinstall fallback. |
| **ElAmigos** | Publishes separate update & DLC packages, cumulative from a stated base ("update 1.5.10708 (08.07.2025) & crack") — installer EXEs tied to ElAmigos' own release lineage. | Packs exist, installer format | **Metadata: GO. Auto-apply: NO-GO** (installer under Wine + lineage mismatch risk). Recognised as `installer` → plan = reinstall. |
| **Scene updates** (RUNE / TENOKE / CODEX / PLAZA / P2P, indexed by MaGamers) | Per-game **"Game Update History"** (version → version, dates, build ids) and **"Download update only"** entries with sizes + instructions. Formats observed: (a) **extract-overwrite** ("Extract. Play!" — HZD Remastered Update v1.5.89 222 MB; Palworld v0.1.5.1→v0.2.0.6 1.53 GB; STALKER 2 v1.2.0 hotfix 15.47 GB); (b) **RUNE `setup.exe` + crack** (KCD2 v1.5.5 1.2 GB; HZD v1.4.63.0 2.7 GB; TLOU2 Remastered v1.6.10721.105 1.8 GB); (c) **TENOKE `Update\PATCH.exe`** (Kingdom Rush 5 v5.00.40 1.0 GB); (d) **xdelta** binary-delta packs (STALKER 2 XDelta 1.8.1.1→1.9, 4.01 GB). | Yes — the only real incremental source | **GO only for user-supplied extract-overwrite archives.** Installer / xdelta packs → plan = reinstall (not auto-run in this prototype). |
| **AnkerGames** | Pre-installed library site (JS app; API answered 403 to a bare request), launcher keeps prefixes under `AnkerGames/Games/Prefixes`. | No evidence of patch packs | **NO-GO** incremental. |
| **Native stores (context)** | Steam auto-updates owned games; GOG has offline installers + chunked updates; Epic uses manifest/chunk updates. | Yes, but DRM-bound | Out of scope for DRM-free copies (D-05); GOG is the only realistic DRM-free incremental lane if the library ever imports GOG installs. |

### Link reality (why nothing was auto-integrated)

- Most "Download update only" links on the MaGamers index go through
  `magamers.com/index.php?do=go&url=…` → `dl1.gamedownloadurl.store/get-url.php` /
  `gamedownloadurl.lol/get-url.php`, which return an **iframe ad-gate page** — there is no
  direct file URL without walking ad frames. Not something the launcher should automate or
  depend on.
- The one direct host probed, `fikper.com` (HZD update v1.4.63.0), now 302-redirects to an
  unrelated parked forum. Dead.
- Some older scene updates are mirrored as torrents on `itorrents.org` and a few sit on
  `gofile.io` / `krakenfiles.com`. Viable only when a user hands over the link.
- **Mismatch reality:** an update pack always expects a specific base build. A SteamRIP /
  GameBounty copy of the same game version is usually the same Steam file set, but there is
  no guarantee — a wrong-base overwrite is exactly what the backup + rollback exists for.
- **No hashes anywhere.** `filemap.ascendara.json` records sizes only, so verification is
  size-based (see limits).

---

## 2. Design (what was prototyped)

Pure-Node core module `electron/modules/core/game-updates.js` (+ CLI `scripts/game-update.cjs`):

1. **Installed-version detection** — reads `<Name>.ascendara.json` (`game`, `version`,
   `executable`, `size`) and `filemap.ascendara.json` (rel path → `{size}`) from the game
   dir. Version formats in the real library are mixed (`1.5.6`, `1.0.42.0`, `20951841`,
   `2.0.3 4`, `7.00.36`) → `compareVersions()` is numeric-aware, `v`-prefix tolerant and
   trims trailing zeros.
2. **Update planning** — `planUpdate(state, target)`:
   - target ≤ installed → `up-to-date`;
   - `extract-overwrite` → `update`;
   - `installer` (setup.exe / PATCH.exe), `xdelta`, `full-only`, unknown installed version → `reinstall`.
3. **Apply** — `applyPatchDir(gameDir, patchDir, {targetVersion, dryRun})`:
   - patch folder = changed files in place + optional `_deleted.txt` (one rel path per line);
   - dry-run lists changed / added / deleted without touching anything;
   - **backup**: every file about to be overwritten or deleted is copied to
     `<gameDir>/.msp-update-backups/<id>/` with a `manifest.json`;
   - copy patch files over, remove deleted files, update `filemap.ascendara.json` entries
     (merge — untouched entries stay), stamp `version` in `<Name>.ascendara.json`, append a
     record to `updates.ascendara.json`;
   - verify touched files by size; on any error restore the backup and rethrow.
4. **Rollback** — `rollbackUpdate(gameDir, [id])` restores files, manifest entries and the
   version stamp from the backup and marks the history record.
5. **Verification** — `verifyFiles(gameDir, expectedSizes)` over the manifest (the CLI
   `verify` command checks all entries).

Acquisition stays where the rest of the app already is: link from the user → Gopeed
download → extractor (7z/rar) → staging dir → the same apply. The prototype stops at the
staging dir (`scripts/game-update.cjs apply <gameDir> <extractedPatchDir> <version>`).

### Plan matrix in practice (read-only run on the real library)

```
BattleBlock Theater (1.4)            -> 1.5-demo  extract-overwrite : update
Kingdom Come Deliverance II (1.5.6)  -> 1.5.7     extract-overwrite : update
Horizon Zero Dawn Remastered (1.0.42.0) -> 1.5.89 installer        : reinstall
Horizon Zero Dawn Remastered (1.0.42.0) -> 1.5.89 xdelta           : reinstall
007 First Light (1.3.0)              -> 1.4.1     full-only        : reinstall
```

---

## 3. Prototype evidence

`docs/evidence/phase-15-evidence.txt` — run on a **copy** of the real BattleBlock Theater
install (v1.4, 1.85 GB, 1,738 tracked files in `filemap.ascendara.json`):

- update pack (zip): 2 changed files (`Game/BBT.exe`, `Game/GameData/Sounds/editor_01.wma`),
  1 added (`UpdateContent.bin`), 1 deleted (`hub_2_campaign.wma`) → 1,221,467 bytes =
  **0.06 % of the 1.85 GB install**; pack zipped, unpacked with 7z like a downloaded archive;
- dry-run → apply → `verified=true`, version `1.4 → 1.5-demo`, history entry, full
  manifest verify 1,738 files / 0 missing / 0 mismatches;
- rollback → all 3 original files sha256-identical, added file removed, version back to
  `1.4`, manifest verify clean; re-apply → updated again;
- **caveat (stated in the evidence file):** no public incremental pack for any installed
  title was reachable that day (ad-gated / dead hosts, see §1), so the pack's *content* is
  synthetic real-file bytes on a real install — the detection, manifest merge, backup,
  apply, verify, rollback and accounting are the real mechanism. A live run against a real
  game update needs one user-supplied patch archive (any extract-overwrite pack).

Unit tests: `tests/game-updates.test.cjs` (5 tests — compare, plan matrix, apply, rollback,
foreign-folder refusal). CLI: `node scripts/game-update.cjs status|plan|apply|verify|rollback|history`.

---

## 4. Limits and risks

- **No cryptographic authenticity.** Manifest has sizes only; a malicious or wrong-base pack
  passes size checks. Size verify catches truncation, not tampering. Mitigation: backup +
  rollback (always on), opt-in only, user-supplied links only (D-05). A hash manifest could
  be added later (e.g. sha256 in `filemap.ascendara.json` going forward).
- **Base-build mismatch** → game may still launch but misbehave; rollback restores pre-update
  state. Plan never auto-applies installer/xdelta packs.
- **Scene updates carry cracks/emulators** — same trust level as the original download; not
  scanned by us.
- **Link rot & ad-gates** — update index links are not stable or automatable; the launcher
  must never scrape/walk ad gates. Metadata (version history) may be shown with attribution;
  the file itself is always user-supplied.
- **Installer / xdelta packs** need a Wine prefix or the xdelta tool + exact base build —
  deliberately out of the prototype; plan routes them to reinstall.
- **Version strings are inconsistent** (`1.4`, `1.0.42.0`, `20951841`, `2.0.3 4`) — a
  normalised compare exists, but build-id releases can't be ordered semantically; they fall
  back to numeric compare and a `full-only` plan is the safe default.
- **Disk**: backups hold the replaced files until deleted (per-update folder under
  `.msp-update-backups/`, never inside `filemap`; excluded from walks).

## 5. Next steps if promoted (not built here)

- IPC (`msp:updates:*`) + Library detail "Update available" badge and an Apply/Rollback card;
- hand the user's patch link to the existing download engine, then call `applyPatchDir` on
  the extracted staging folder;
- optional update-index metadata provider (version history per title) in `MySweetLauncher-services`;
- hash manifest for new installs; auto-prune backups older than N updates;
- GOG lane is the only true DRM-free incremental channel worth supporting properly later.
