# Plugins — JS plugin API, host, registry & Playnite port shortlist (Phase 11)

MySweetLauncher's plugin surface is Ascendara's plugin system (manifest validation, permission
checks, install/registry/uninstall in the main process) plus a renderer **plugin host** written
for this shell (`src/shell/pluginHost.mjs`, UI in `src/shell/Plugins.jsx`).

## Plugin folder

```
<userData>/plugins/<id>/manifest.json     required (id = folder name, [a-z0-9-], max 64)
<userData>/plugins/<id>/index.js          main script (manifest.main, default index.js)
<userData>/plugins/<id>/style.css         optional stylesheet (manifest.style)
<userData>/plugins/plugins.json           state: enabled, sources, settings (managed by the app)
<userData>/plugin-data/<id>/              private data dir (ascendara.files.*)
```

Installing from the plugin list pins every file by SHA-256 (`plugins/index.json`, built by
`node scripts/build-plugin-index.cjs`); installing from a folder shows the manifest, files and
permissions for confirmation first.

## manifest.json

| field | notes |
|---|---|
| `name`, `author`, `version` | required; version like `1.0.0` |
| `description`, `details`, `changelog`, `license`, `homepage` (https) | optional text |
| `affects` | list of short lines describing what the plugin changes |
| `minAppVersion` | `x.y.z`; incompatible when the app is older |
| `apiVersion` | integer, default 1; bump breaks older shells |
| `permissions` | subset of `downloads`, `processes`, `manageDownloads` (see below) |
| `main`, `style` | relative paths inside the plugin folder (≤ 2 MB each) |
| `settings` | list of setting controls (max 30) shown on the Plugins page |

Setting entries: `{ key, type, label, description?, default?, placeholder?, min?, max?, options? }`
with `type` = `boolean` | `text` | `number` | `select`. Values are validated/coerced in the main
process (`mergeSettings` in `electron/modules/app/plugins.js`) and stored in `plugins.json` →
`settings.<id>`.

## Script contract

```js
module.exports = {
  start(ascendara) {
    // runs when the plugin loads (app start, or after enable/disable/install — every change reloads all plugins)
    ascendara.addStyle("...");                       // returns remove()
    ascendara.settings.onChange(values => { ... });  // fires on every settings change
    ascendara.onCleanup(() => { ... });
  },
};
```

Everything runs in the renderer (full page access, like Ascendara's plugins — plugins are
trusted local code; the manifest is the review surface). A crash inside `start()` or an event
handler is recorded as a plugin error and never takes the app down; a missing/broken script is
reported on the Plugins page.

## The `ascendara` API

| member | what it does |
|---|---|
| `id`, `name`, `version`, `appVersion`, `platform`, `permissions`, `dataPath` | identity |
| `log(...args)` | console log prefixed `[plugin:<id>]` |
| `toast(text)` | app toast (bottom-right, 5 s) |
| `addStyle(css)` → `remove()` | injects a `<style data-plugin="<id>">` (UI style slot); removed on unload |
| `settings.get(key)` / `settings.all()` / `settings.onChange(cb)` | stored values merged with schema defaults |
| `storage.get(key, fallback)` / `set(key, value)` / `remove(key)` | JSON values in `localStorage` keyed `msp:plugin:<id>:<key>` |
| `files.read/write/exists/list/remove(relative)` | plugin's own `plugin-data/<id>/` folder (async, path-checked) |
| `games.onLaunch(cb)` → `unsubscribe` | fires when a game starts; cb gets `{ id, game, name, executable, isCustom:false, platform, steamAppId? }` |
| `games.onExit(cb)` → `unsubscribe` | fires when a game stops (playtime already recorded) |
| `games.executable(game)` / `directory(game)` / `appId(game)` / `saveFolders(game)` / `pickSaveFolder(game)` / `clearSaveFolder(game)` | Ascendara-compatible helpers (`directory` relies on Ascendara's game-folder settings and returns `null` for MySweetLauncher library paths) |
| `achievements.onUnlock(cb)` | cb gets `{ gameId, gameName, apiName, name, description, icon, unlockedAt, unlockTime }` from the achievements watcher |
| `gameScreen.addAction({ label, when?(game), onClick(game) })` → `remove()` | button on the library game detail page (UI slot); `when` filters which games show it |
| `onCleanup(fn)` | runs on unload/reload/disable |
| `onEvent(cb)` | main-process events for this plugin: `{ type: "download-progress", downloadId, received, total }`, `{ type: "process-exit", pid, code }` |
| `download(url, relative, downloadId?)` | **permission `downloads`** — https only, into plugin-data, ≤ 4 GB |
| `extract(archive, destination)` | **permission `downloads`** — zip/tar/7z via the bundled tools |
| `run(file, args, options)` / `exec(file, args, options)` / `kill(pid)` / `openPath(target)` | **permission `processes`** |
| `openFolder(target)` / `pickFile(options)` | file dialogs |

Permission enforcement lives in the main process (`plugins-call`): calling a method whose
permission is not in the manifest throws `Add "<permission>" to the plugin's permissions to use …`.

## UI slots

1. **Game screen actions** — `ascendara.gameScreen.addAction({...})` renders `.btn` buttons in the
   detail header (`data-testid="plugin-action"`).
2. **Styles** — `ascendara.addStyle(css)` and the manifest `style` file; nav links carry
   `data-nav-path="/route"` so CSS can target them (used by the shipped plugin).
3. **Toasts** — `ascendara.toast(text)`.

## Registry

- **Local checkout** (running from source): reads the repo's `plugins/` folder; the Plugins page
  can switch between *Local checkout* and *GitHub*.
- **GitHub**: `MSP_PLUGIN_REGISTRY` env override, default
  `https://raw.githubusercontent.com/mysweetpea/MySweetLauncher/main/plugins` (private repo —
  the packaged app will show "Could not load the plugin list" until it is public or a registry
  host is set).
- `plugins/index.json` holds the schema-1 list with per-file `sha256` + `size`; rebuild after any
  plugin change with `node scripts/build-plugin-index.cjs` (a unit test fails when it is stale).
- `--safe-mode` on the command line starts with every plugin off.

## Shipped plugin: `plugins/nav-hide/` — "Hide Navigation Items" 1.0.0

Settings: one boolean per nav route that may be hidden (discover, guides, downloads, emulation,
achievements, wishlist, themes, social; Home, Library and Settings are never hidable). Uses
`addStyle` + `settings.onChange`; toggling it off removes the style. Verified end-to-end in
`tests/e2e/plugin-system-smoke.mjs`.

## Ascendara plugin compatibility (the 14 sample plugins in `plugins/`)

Manifests, settings, storage, styles, toasts and the `files`/`games`/`download`/`exec` bridge calls
work as on Ascendara. What differs: Ascendara-only settings (`gameDirectories`, Ludusavi save
paths) and its route names. So `compact-mode` (root font size — our CSS is mostly px, so it
barely scales), `hide-nav-items` (targets `/search`, `/downloads`… selectors), `dxvk`,
`console-saves`, `close-apps-while-gaming` (Windows PowerShell), `ds4windows` etc. list as
incompatible (they need `minAppVersion 12.3.2`) and even if installed would mostly no-op. Our
own registry keeps them for reference; the shipped plugin targets MySweetLauncher.

## Playnite port shortlist (audit → effort)

From the 45-plugin backup survey (`docs/playnite-plugin-integrations.md` covers the 21 already
delivered in the Phase-9 add-on). Remaining candidates, scheduled after Phase 12:

| candidate | effort | basis |
|---|---|---|
| SteamEmuUtility **Goldberg launch wiring** (payload already imported to `<data>/goldberg/`) | M | new `goldberg` launch runner: ColdClientLoader.ini + steam_appid.txt staging per game prefix (depends on Phase 4 runners) |
| LibraryManagement **cleanup tools** (remove missing entries, duplicates, bulk edit) | M | needs a plugin/library page slot beyond gameScreen actions + library IPC helpers |
| GameActivity **per-game session stats** | S | Phase 9's `play_sessions` + `yearReview` already hold the data; expose as plugin or built-in stats row |
| ThemeModifier | — | absorbed by Phase 10 themes (accent/density/theme tokens) — skip |
| BackgroundChanger (52 MB of images in the backup) | S–M | art assets + theme background setting; low value vs home hero |
| SuccessStory | — | duplicates Phase 9 local achievement watcher — skip |
| CheckDlc / Reports | M | need DLC/crack sources we do not have; Reports overlaps Year in Review |

## Tests & evidence

- `tests/pluginHost.test.mjs` — module eval, game shaping, full host lifecycle with fake
  bridge/doc (load, style, toast, storage namespacing, settings change, launch/exit/unlock hooks,
  reload cleanup, broken-plugin errors).
- `tests/e2e/plugin-system-smoke.mjs` — fixture plugin with toast/style/storage/gameScreen action,
  settings persistence across reload, registry listing (15 entries, Ascendara ones incompatible),
  installing the shipped nav-hide plugin, hiding Discover live, disable → restore, uninstall →
  restore.
- `docs/evidence/phase-11-evidence.txt` + `p11-*.png` — Plugins page with the registry and the
  installed nav-hide plugin on the real library copy, Discover hidden in the navigation bar,
  demo plugin toast + game screen button.
