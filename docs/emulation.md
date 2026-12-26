# Emulation shelf (Phase 6)

`electron/modules/core/emulation.js` (pure) · `emulation-ipc.js` (`msp:emulation:*`) ·
`src/shell/Emulation.jsx` (Emulation page) · schema **v4** `emulator_profiles` · launch runner
`emulator` in `launch.js`.

## Console catalogue and ROM scanning

ROM roots are scanned **read-only**. Each subfolder of a root is treated as a console folder:

| folder aliases | platform (library name) | emulator | default args |
|---|---|---|---|
| `ps1`, `psx`, `playstation` | Sony PlayStation | DuckStation | `-batch {rom}` |
| `ps2` | Sony PlayStation 2 | PCSX2 | `-batch {rom}` |
| `ps3` | Sony PlayStation 3 | RPCS3 | `--no-gui {rom}` |
| `psp` | Sony PSP | PPSSPP | `{rom}` |
| `gc`, `gamecube`, `ngc` | Nintendo GameCube | Dolphin | `-b -e {rom}` |
| `wii` | Nintendo Wii | Dolphin | `-b -e {rom}` |
| `gb` / `gbc` / `gba` (or a mixed `gb-gba` folder) | Game Boy (Color) / Game Boy Advance | mGBA | `-f {rom}` |
| `ds`, `nds` | Nintendo DS | melonDS | `-f {rom}` |
| `3ds`, `n3ds` | Nintendo 3DS | Azahar | `{rom}` |
| `switch`, `ns`, `nsw` | Nintendo Switch | Ryujinx | `{rom}` |
| `xbox360`, `x360` | Microsoft Xbox 360 | Xenia Canary | `{rom}` |

Platform names are Playnite's, so ROM games share platforms (and merge with) imported library games.
A console folder uses its `games/` subfolder when present, else the folder itself (the owner's `wii/`
and `ds/` keep ROMs directly under subfolders).

Per-console discovery reuses the fork's retro scanner (`electron/modules/retro/scanner.js`):
EBOOT.BIN + PARAM.SFO titles for PS3 disc dumps, CUE grouping for PS1, extension/disc-header checks
for the rest. Two additions on top:

- **Switch**: files inside `DLC/`, `Update/`, `update/`, `patch/` subfolders are skipped — only the
  base-game NSP/XCI is imported (`switch/games/Pokemon Scarlet/.../DLC/*.nsp` was 110 of 120 hits).
- **Xbox 360**: Xenia content layout `xbox360/0000000000000000/<TitleID>/<content type>/<file>`.
  Only game content types (`00000002`, `000C0000`, `000D0000`, `00004000`, `00007000`) count, and
  only when a file ≥ 20 MB exists (or a `default.xex` folder dump). `000B0000` title updates and
  `00000001` saves are skipped. Titles come from `generate-games.py` (`TitleID`→`Title` map, 2,722
  entries) when present next to the platform folder, else `Xbox 360 <TITLEID>`.

PS3 folders that only hold a `.pkg` (not installed in RPCS3) are skipped with a warning that says
how many and what to do ("install them in RPCS3 first").

Title cleanup (`cleanRomName`): extension, `™®©`, `[…]` tags, metadata `(…)` groups (region,
language, Rev, Demo, Channel, sizes, disc), `_`→space, release dots, trailing scene tags
(`… USA NDS-LGC`, `… EUR NDS-SweeTnDs`, `… 2 NDS-frieNDS`), and title-casing of all-lowercase names.

## Import + merge

ROM entries go through the same `library-import.importEntries()` path as Phase 5:
`source = "rom:<console>"`, `external_id = ROM file path`, `executable = ROM file path`,
`platform = console name`, `launchConfig = { runner: "emulator", executable: "", args: "" }`.

- Existing link (same source + path) → updated in place; rescan is idempotent.
- Else linked by path / exact name / **console-scoped fuzzy slug** (`Pokémon Diamond` ↔
  `Pokemon Diamond USA NDS-LGC`, `Pokémon FireRed` ↔ `Pokemon - FireRed Version`): diacritics and
  punctuation removed, containment either way, but a numeric-only tail never matches
  (`…Version 2` ≠ `…Version`).
- Else new game with source `ROM scan` and the console platform.
- Vanished ROM files are flagged `installed = 0` (Missing badge on cards + detail banner) and
  restored on the next scan. A scanned console folder marks its source even when it now finds 0
  games, so removing the last game of a console still flags it.

## Emulator profiles (schema v4)

```sql
emulator_profiles(platform PRIMARY KEY, name, executable, args_template, config_dir, save_dirs JSON, updated_at)
```

One profile per console. **Detect emulators** searches `~/.local/bin`, `/usr/local/bin`, `/usr/sbin`,
`/usr/bin`, `/bin`, `~/Applications`, `~/AppImages`, `~/Downloads`, `/mnt/software/appimages` for
known binary names (DuckStation, PCSX2, RPCS3, PPSSPP, Dolphin, mGBA, melonDS, Azahar, Ryujinx,
Xenia Canary) and saves profiles for consoles whose emulator was found — keeping a user-set binary.
Profiles can be edited by hand (name, binary, args template, config folder, save folders) from the
Emulation page.

**Launch resolution** (at Play time, `launch.js` `emulator` runner): the ROM path + console come from
the game's `rom:*` external entry and the profile from `emulator_profiles`, so changing the binary or
template applies to every game of that console immediately. Per-game override = the game's Launch
options (executable and/or args win over the profile).

Args template placeholders: `{rom}`, `{romdir}`, `{config}`. Errors are honest and actionable:

- no ROM recorded → "No ROM file is recorded for this game — scan the ROM folder on the Emulation page"
- ROM gone → "ROM file is missing: … — re-scan the ROM folder on the Emulation page"
- no binary → "No emulator is set up for <console> — install <emulator> or set its binary on the Emulation page, then press Play again"
- bad binary → "Emulator not found: <path> — fix the binary path on the Emulation page (<console>)"

Saves: each profile lists save folders (defaults: DuckStation `~/.config/duckstation/memcards`,
RPCS3 `…/dev_hdd0/home/00000001/savedata`, Ryujinx `…/bis/user/save`, Azahar
`~/.local/share/azahar-emu/nand`, Dolphin `…/Wii` + `…/GC`, Xenia `~/.local/share/Xenia/content`;
mGBA/melonDS keep saves next to the ROM so they fall back to the ROM folder). **Saves** button on a
row opens the first existing folder. No sync/backup yet.

## Evidence (owner's machine, 2026-12-19)

- **Real scan + import** (`docs/evidence/phase-6-rom-scan.txt`, 49 ms scan): 66 ROM games across 9
  consoles — 3DS 4, DS 12, GBC 2, GBA 3, PS1 2, PS3 8 (+7 pkg-only skipped with warning), Switch 10,
  Wii 3, Xbox 360 22. 47 linked to existing Playnite-imported games (name/fuzzy), 19 new
  (Mario Party DS, Super Mario 64 DS, Pokemon Yellow GBC, Blaze Black ROM hack, 15 Xbox 360 titles,
  1 unknown TitleID) → library 1,806 → 1,825 games. Rescan: 66 existing, 0 new.
- **Profiles**: auto-detect found 8 emulators (`duckstation-qt`, `rpcs3.appimage_0.appimage`,
  `dolphin-emu`, `mgba-qt`, `melonDS`, `azahar`, `ryujinx`, `xenia_canary.appimage`) and saved 11
  console profiles (Game Boy ×3 share mGBA, Wii+GameCube share Dolphin).
- **Real launches** (isolated profile, `docs/evidence/phase-6-evidence.txt` + desktop shots
  `phase-6-running-{ps1,wii,nds,gbc}.png`): Rayman via DuckStation (13 s), Spore Hero via Dolphin
  (14 s), Pokemon Diamond via melonDS (15 s), Pokemon Crystal via mGBA (10 s) — all recorded play
  time + play count in the DB, 0 leftover emulator processes, 0 console errors.
- **Missing emulator**: clearing the 3DS profile binary and pressing Play on Stub 3DS shows
  "No emulator is set up for Nintendo 3DS … Emulation page" (`tests/e2e/emulation-smoke.mjs`).
- Tests: `tests/emulation.test.cjs` (13) + `tests/e2e/emulation-smoke.mjs` (8-console fixture scan,
  autodetect, stub emulator launch with args template, missing-emulator error, missing ROM flag +
  restore).

## Known limits (ponytail: deliberate)

- Xbox 360 launching is wired (Xenia Canary profile, content file or `default.xex` path) but was not
  launched in the evidence run — Xenia is GUI-only and GoD content launch was left unverified.
  PS3 EBOOT launch likewise relies on RPCS3's CLI (`--no-gui <EBOOT.BIN>`), covered by the same
  runner path but not part of the recorded sessions.
- Recomp ports are **not** part of this shelf: see `docs/recomp-launcher-probe.md` (probe verdict:
  later importer reading `recomplauncher.json`; Linux builds launch natively).
- Save sync/backup and per-game emulator overrides beyond the launch dialog are out of scope here.
