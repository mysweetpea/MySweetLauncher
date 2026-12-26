# RecompLauncher probe — verdict memo (Phase 6)

Probed 2026-12-19 on the owner's machine (recomplauncher.appimage 0.90.0-beta.70 installed at
`/mnt/software/appimages/recomplauncher.appimage`, state in `~/.local/share/com.recomplauncher.app`).

## What it is

- **RecompLauncher** — "PC recomps, all in one place". Open source (GPL-3.0), repo
  `elripalda/RecompLauncher` (6.5k stars, 1,437 commits, active Dec 2026). Tauri app: Rust 48% + JS 43%.
  Published at recomplauncher.com; Linux builds = AppImage (+ Arch package, Nix flake).
- **Catalog**: 2,499 recomp projects in the cached `pc-catalog.json` (metadata from recomplauncher.com:
  about/developer/genres/platforms/rating, screenshots, per-game requirements, player reports, Coming
  Soon list, request-a-recomp).
- **Install model**: one-click install/update **straight from the developer's GitHub release**, and
  "every download is checked against GitHub's checksum" — i.e. the release asset `digest`
  (`sha256:…`) that GitHub returns from the releases API. RecompLauncher never hosts game files.
- **Easy Setup**: the release can ship a `recomplauncher.json` manifest (schema
  `https://recomplauncher.com/schema/recomplauncher.json`, `format: 1`) describing exactly what the
  user must supply and how the title starts. See the manifest below.
- Other features: multiple versions side by side, save backups before update + cloud saves, Big
  Picture mode, CRT/screen effects, plugins, play reports.

## What the recomp actually is (verified)

A "recomp" is a **static-recompilation PC port**: the original game's x86-64 code executed on a small
custom runtime, console system libraries re-implemented, Vulkan renderer (often a shadPS4 GPU core
fork). **No game files are distributed** — the user brings their own decrypted copy of the game, and
the port's Easy Setup/launcher points the runtime at that folder.

## The owner's local state (probe input)

`~/.local/share/com.recomplauncher.app/library.json` (format 4): 2,506 `seen_apps`, 307 scanned ROMs
(`/mnt/cloudstorage/roms/...`), `library_dir: /mnt/games/decomp`, 39 settings, `installed: {}` (all
uninstalled at probe time), `removed_play_history: tlou-remastered-pc — 1,954 s over 7 sessions`
(Nov 6–12 2026, under the Windows build via GE-Proton). Logs show the launcher repeatedly backing off
from `recomplauncher.com` / `git.notrexed.dev` ("site resting") — catalog hosting is fragile.

## One recomp flow — tested end to end

Project: `ravencaio/tlou-remastered-pc` (GPL-2.0, 441★) — The Last of Us Remastered (PS4,
CUSA00552 + update 1.11) native port. Owner already has the PS4 dump at
`/mnt/games/decomp/games/The Last of Us Remastered/{CUSA00552,CUSA00552-patch}`.

1. Release **v0.6.6** assets: `TLOU-Remastered-linux.zip` (54 MB, digest
   `sha256:a26d69f93dabcfbe550d6acc06da5383f57569b812cd7a9a38e5bc6bb3c46a01`) and a Windows zip
   (174 MB). Downloaded the linux zip; `sha256sum` matched GitHub's digest.
2. Extracted: `TLOU-Game` / `TLOU-Launcher` shell launchers, `gow3_pc/out/gow3-probe` +
   bundled libs (SDL3, FFmpeg, libZy*), bundled Python, `licenses/`, and **`recomplauncher.json`**.
3. Launched exactly as the manifest says: `./TLOU-Game --game=<CUSA00552 folder>` with
   `TLOU_UPDATE=<CUSA00552-patch folder>` in the env, `--seconds 25`.
   → Vulkan 60 FPS window, Naughty Dog splash; at 25 s the probe's own time limit killed the game
   (`timed_out: true`, `exit_code: -9`, `elapsed_seconds: 25.181` in `analysis/tlou/launcher-run.log`
   — the game does not exit by itself), no leftover processes
   (`docs/evidence/phase-6-recomp-tlou.png`, log `phase-6-recomp-tlou.log`).
4. First run writes `analysis/tlou-user` (saves/settings/shader cache) and `analysis/tlou/boot.log`.

`recomplauncher.json` (the Easy-Setup contract), trimmed to the interesting keys:

```json
{
  "format": 1, "name": "The Last of Us Remastered", "repo": "ravencaio/tlou-remastered-pc",
  "inputs": [
    { "id": "game", "formats": [{"type": "folder"}],
      "check": { "file": "eboot.bin", "ids": ["CUSA00552"] } },
    { "id": "update", "role": "update", "optional": true, "formats": [{"type": "folder"}] }
  ],
  "start": { "program": ["TLOU Game.exe", "TLOU-Game"], "args": ["--game={input:game}"],
             "env": { "TLOU_UPDATE": "{input:update}" } },
  "saves": ["{data}/tlou-user/savedata", "{data}/tlou-user/trophy", "{data}/tlou-user/tlou.ini"],
  "folders": { "saves": [...], "logs": [...], "cache": [...] },
  "actions": [{ "id": "clear-shaders", "clear": "cache/CUSA00552" }],
  "settings": [{ "id": "output_res", "choices": [...] }]
}
```

It is a clean, small contract: **inputs** (folder/file checks against a marker file + id), **start**
(program name per platform, args + env templating with `{input:x}` / `{data}`), **saves/folders**,
**actions**, **settings**. That maps almost 1:1 onto our `launch_configs` row plus a couple of extra
fields (manifest-driven runner).

## Verdict

- **Do not depend on RecompLauncher as a runtime or service.** (The plan's licence rule allows it as a separate process; the flow below shows we do not need it.) It is a separate Tauri app (GPL-3.0);
  its catalog site is flaky from this network ("site resting" retries in `launcher-trail.log`), and
  its install flow is nothing we cannot do with our own stack.
- **Do not vendor its code.** Wrong shape for an Electron/React client (Tauri app, 48% Rust) even
  though GPL-3.0 is compatible with our AGPL-3.0 client.
- **Absorb the model later (Phase 8 downloads / Phase 18 exploration):** a "Recomp" source can be a
  small importer that (a) reads a folder containing `recomplauncher.json` and turns it into a
  launch config — pick `start.program` by platform (the Linux builds are native: no Proton needed on
  this machine), substitute `{input:*}` args/env from user-chosen folders validated by
  `check.file`+`check.ids`, expose `saves`/`folders`/`actions` in the detail page; and (b) optionally
  install from the developer's GitHub release using the release asset digest for verification
  (Gopeed does the download). The catalog JSON (2,499 apps) is the only thing worth asking them
  about — a public API/export would save us building metadata.
- For now: **recomp titles are just games in our library** — a native runner entry pointing at the
  extracted `TLOU-Game` launcher is enough (the Linux build needs no Proton). This memo records the
  contract so Phase 8/18 can implement the importer without re-probing.
