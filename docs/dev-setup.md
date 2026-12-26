# MySweetLauncher — dev setup & repo bootstrap

**Date:** 2026-12-19 · **Phase:** 0 · **Machine:** owner's CachyOS PC (fish 4.9.3)
**Rule:** the owner runs these commands himself (Linux learning mode). One line at a time; paste the output back if something fails.

## Toolchain on this PC (measured 2026-12-19)

| Tool | This PC | Ascendara CI pins (`build.yml`) | Notes |
|---|---|---|---|
| Node | v26.15.1 | 22.14.0 | older than CI is usually fine; fallback is `mise` (installed at `/usr/sbin/mise`) to pin node 22 |
| npm | 12.2.3 | — | |
| pnpm | 12.15.0 | — | not used — repo has a yarn.lock |
| yarn | 1.22.22 (installed 2026-12-19) | 1.22.22 | `npm install -g yarn@1.22.22` → `~/.local/bin/yarn` (no sudo needed; npm prefix is `~/.local`) |
| Rust | 1.100.1 | 1.95.0 | fine (crates need ≥ 1.93) |
| Python | 3.14.9 | 3.12.10 | build scripts are Python; only used for `yarn dist-*` |
| git | 2.56.1 | — | SSH auth via `gh` (protocol ssh) |

## 1. One-time repo bootstrap (DONE 2026-12-19)

Goal: `main` = Ascendara's history + our project docs + the old MySweetLauncher README/PR-Agent workflow, pushed to `origin` with the `ascendara` upstream remote kept for merges.

```fish
cd /mnt/software/projects/MySweetLauncher
git init -b main
git remote add origin git@github.com:mysweetpea/MySweetLauncher.git
git remote add ascendara https://github.com/Ascendara/ascendara.git
git fetch origin
git fetch ascendara
git checkout -B main ascendara/main
git checkout origin/main -- README.md .github/workflows/pr-agent.yml
git add ARCHITECTURE.md Phases docs mysweetlauncher.txt PlayniteAchievements
git commit -m "chore: fork Ascendara base + MySweetLauncher project docs"
git push --force-with-lease -u origin main
```

Why each line (short):
- `git init -b main` — start a repo in the project folder without overwriting the briefs/docs.
- remotes — `origin` is ours; `ascendara` stays for future upstream merges (`docs/upstream-sync.md`).
- `checkout -B main ascendara/main` — main points at Ascendara's history; our untracked docs stay put.
- `checkout origin/main -- README.md …pr-agent.yml` — keep our README (not Ascendara's) and the PR-Agent workflow from the old repo.
- `git add …` — the project docs/briefs become tracked.
- `push --force-with-lease` — the old remote main held only the README + workflow (both kept); replaced by the Ascendara-based history.

Verify after the push:
```fish
git log --oneline -3
git remote -v
```
Expect: your commit on top of Ascendara's commits; `origin` = mysweetpea/MySweetLauncher (ssh), `ascendara` = Ascendara/ascendara.

## 2. Install deps and run

```fish
sudo pacman -S --needed yarn
```
```fish
cd /mnt/software/projects/MySweetLauncher
```
```fish
HUSKY=0 yarn install --frozen-lockfile
```
```fish
yarn start
```
`yarn start` runs Vite + Electron (`electron ./electron/app.js --no-sandbox`). Success = the Ascendara window opens on CachyOS. First launch will look like stock Ascendara (v12.4.2) — rebranding is Phase 1.

Other useful commands (all in the repo root):
```fish
yarn test          # node --test tests/*.test.cjs  (unit tests)
yarn test:e2e      # Playwright shell smoke — launches Electron; needs a display (use xvfb-run on CI)
yarn build         # vite build → build/
yarn lint          # eslint
yarn electron      # electron only (needs vite dev server running in another shell)
```

Dev runs isolate from the installed Ascendara automatically:
- port `46870` (Ascendara keeps `46859`), app id `MySweetLauncher`, protocol `mysweetlauncher://`
- config `~/.config/MySweetLauncher/` (override `XDG_CONFIG_HOME`), DB `~/.local/share/MySweetLauncher/mysweetlauncher.db` (override `XDG_DATA_HOME`)
- the e2e smoke points both XDG vars at temp dirs so it never touches your real profile.

## 2b. Build a local AppImage (Phase 1 smoke)

```fish
yarn build
cp build/index.html electron/index.html
mkdir -p electron/assets && cp -r build/assets/. electron/assets/
cp readme/logo/png/mysweetlauncher_512x.png electron/icon.png
yarn electron-builder --linux AppImage --config.extraMetadata.main=electron/app.js --publish never
```
→ `dist/MySweetLauncher-0.1.0.AppImage`. Afterwards clean the copied files:
```fish
rm -rf electron/index.html electron/assets electron/icon.png
```
Run it with isolated dirs to avoid touching your profile:
```fish
XDG_CONFIG_HOME=/tmp/msp-cfg XDG_DATA_HOME=/tmp/msp-data ./dist/MySweetLauncher-0.1.0.AppImage --no-sandbox
```

## 3. Rust helper binaries (needed from Phase 4 onward)

CI builds three crates: AscendaraDownloader, AscendaraGameHandler, AscendaraCrashReporter. Local build example:
```fish
cargo build --manifest-path binaries/AscendaraGameHandler/Cargo.toml
```
`AscendaraAchievementWatcher` is a Node package (`binaries/AscendaraAchievementWatcher/yarn.lock`).

## 4. CI notes

- Pushed code triggers Ascendara's `.github/workflows/build.yml` (source checks + Rust matrix) plus our `pr-agent.yml` (inert until `PR_AGENT_ENABLED=true` + `PR_AGENT_KEY` are set).
- Upstream workflows (`release.yml`, `promote-testing.yml`, `register.yml`, `release-notes.yml`) came along with the fork — review/replace in Phase 13 (release pipeline).
- `.gitignore` from Ascendara ignores `*.spec` — remember that when naming test files (use `.test.*`, not `.spec.*`).

## 5. Troubleshooting

- **`yarn install` fails on Node 26 / native build errors** → paste the error; fallback: `mise use node@22` in the project folder, then retry.
- **Husky install error** → always run install with `HUSKY=0` (same as CI).
- **Electron sandbox / Wayland issues** → `yarn start` already passes `--no-sandbox`; if the window is blank on Wayland try `ELECTRON_OZONE_PLATFORM_HINT=auto yarn start`.
- **`git push` rejected** → the remote moved: `git fetch origin` then retry with `--force-with-lease`.
