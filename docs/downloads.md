# Downloads & DRM-free install (Phase 8)

User-supplied link → playable game in the library, with Gopeed as the single download engine (D-04).
No bundled index, no source browsing, no crawler (D-05): the only way a download starts is a link the
owner pastes into Add a download.

## Engine supervision (`electron/modules/core/gopeed-ipc.js` + pure `gopeed.js`)

- **Locate**: `settings.mspGopeedBinary` (picked via **Locate binary…**) → `<XDG_DATA_HOME>/MySweetLauncher/bin/gopeed`
  → `gopeed` on PATH. When nothing is found the page shows honest setup instructions.
- **Install**: **Download Gopeed engine (~56 MB)** fetches the pinned `gopeed-web-v2.0.0-linux-amd64.zip`
  (v2.0.0, sha256 `53fab803…3371d`), verifies the hash before unzipping (`unzip -q`), installs
  `<data>/bin/gopeed` (0755). A checksum mismatch refuses to install.
- **Run**: the main process spawns the engine as a child on a random `127.0.0.1` port with a per-run
  API token + web password (`-A 127.0.0.1 -P <port> -d <storage> -T <token> -u msp -p <random>`),
  storage `<XDG_DATA_HOME>/MySweetLauncher/gopeed/`, downloads `<XDG_DATA_HOME>/MySweetLauncher/downloads/`.
  Health = `GET /api/v1/info` (15 s budget). First run writes `downloadDir` into the engine config
  (`PUT /api/v1/config` round-trip). `app.on("will-quit")` → SIGTERM (+SIGKILL after 3 s).
- **External engine override** for tests: env `MSP_GOPEED_URL` + `MSP_GOPEED_TOKEN` skips spawning.
- **Engine API used** (gopeed v2 REST, envelope `{code,msg,data}`, Bearer token):
  `GET /api/v1/info`, `GET /api/v1/tasks`, `GET /api/v1/tasks/{id}`, `POST /api/v1/resolve`
  (readable errors: `{code:1000, msg:"http request fail, code:404"}`), `POST /api/v1/tasks`
  (`{rid, opts}` after resolve, or `{req:{url,proxy}, opts}` for magnet/direct), `PUT …/{id}/pause|continue`,
  `DELETE …/{id}?force=true|false`, `GET/PUT /api/v1/config`, `GET/POST/DELETE /api/v1/extensions`.

## Extensions (owner's filehosters resolver)

- The owner's `gopeed-extension-filehosters` v2.0.2 is **vendored** at
  `extensions/gopeed-extension-filehosters/` (manifest.json + index.js + README, ~8 KB text).
- After the engine answers health, the supervisor calls `POST /api/v1/extensions {url: <vendored folder>, devMode: true}`
  when the engine's extension list lacks the identity or carries an older version (delete-then-install
  on version change). `Reinstall extension` forces the same. Gopeed registers extensions in its DB —
  dropping files into `storage/extensions/` alone does NOT load them.
- The Downloads page lists the installed resolver patterns (e.g. `*://filesyard.com/f/*`,
  `*://*/api/dl/*`) so the owner can see what a link will match.

## Add-download flow

1. Paste URL / hoster link / magnet / `.torrent` path → pick a proxy profile → **Resolve**
   (`POST /api/v1/resolve`; shows name, size and file list for multi-file torrents). Resolution errors
   are shown verbatim (404, DNS, proxy refused…). Magnet links skip resolving and go straight to the engine.
2. **Download** → `POST /api/v1/tasks` with `{rid}` (resolved) or `{req}` (magnet); `opts = {name, path:
   downloads/<name>, skipAutoCategorize: true, extra: {autoExtract: true, deleteAfterExtract: false}}`.
   Each download gets its own folder; gopeed auto-extracts zip/rar/7z next to the archive.
3. **Queue & history** (1.5 s poll): name, status pill (downloading / paused / done · extracted /
   failed), progress bar with % + bytes + speed, proxy used, per-task error text. Actions: Pause, Resume,
   Retry (failed), Cancel (active: pause + delete task with `force=true`, partial files removed),
   Remove from list (finished/failed, files kept), **Add to library** (done).
4. **Add to library** → `detect` reads the task folder: candidate exes/scripts/ELF/installers
   (`executableScan.findGameExecutable` for win32 + linux, `findInstaller`), proposed name
   (`cleanGameName`, e.g. `RealQuest.zip` → `RealQuest`), proposed runner (`proton` for .exe/installer,
   `native` for ELF/scripts). Confirm dialog lets you change name, executable, runner → `finish` creates
   the library game (`library.createGame`, `source: "download"`, `launchConfig {runner, executable,
   workingDir}`) → launchable via the existing Phase 4 launch core (native / Proton via umu-run).

## Proxy profiles

- Built-ins: **Direct — no proxy** (`{mode:"none"}`) and **Tor — local SOCKS5** (`socks5h://127.0.0.1:9050`).
- Custom profiles (settings `mspProxyProfiles`: `[{id, name, url}]`): any `socks5://`, `socks5h://`,
  `http://`, `https://` URL, optional `user:pass@`; default ports 1080/8080/443. `parseProxyUrl`
  validates scheme + host with readable errors.
- Per-job: the selected profile is attached to `req.proxy` (`{mode:"custom", scheme, host, usr, pwd}`)
  on resolve — the resolved resource keeps it, so a rid-created task still downloads through the proxy
  (verified: exit IP 81.171.74.62 via `http://127.0.0.1:8888` vs 208.70.222.136 direct).
- **Test** (per profile): a real engine probe — resolve + download `https://api.ipify.org` through that
  proxy into a temp dir, read the exit IP from the file, then delete the task + temp dir. Shows
  `exit IP x.x.x.x · N ms` or the error. Tor needs a running Tor SOCKS5 listener on 127.0.0.1:9050
  (Tor Browser or the `tor` daemon).
- **Privacy caveats** (also shown on the page): the proxy covers Gopeed engine traffic only — not the
  browser, not Proton launches, not the launcher's metadata lookups; a malicious proxy sees the URLs you
  download; Tor exit nodes see unencrypted HTTP; BitTorrent leaks your real IP unless the whole engine
  traffic goes through the proxy (per-task proxy covers trackers/peers too in gopeed).

## Policy posture (D-05)

- No catalogue, index, torrent search or source browser anywhere in the UI or code paths.
- Unknown hoster = the resolve step fails with gopeed's error and nothing is fabricated; magnet/direct
  still work if the link itself is downloadable.
- `grep -riE "torznab|privateSources|prowlarr|usenet|qbittorrent"` across active download code paths:
  only the disabled Ascendara modules remain (handlers not registered in `app.js`).

## Tests

- `tests/gopeed.test.cjs` (7) — proxy URL parsing/mapping, client envelope + error mapping, task payloads,
  task summaries, name cleanup, output detection (win exe / installer / Linux ELF / empty).
- `tests/e2e/downloads-smoke.mjs` (CI-safe, mock engine via `MSP_GOPEED_URL`) — engine status + extension
  patterns, resolve → download → done · extracted, detect → confirm → library entry (proton),
  proxy profile add/select/test (exit IP + proxy attached to the next resolve), pause → resume → cancel,
  readable resolve failure, no external links / source browsing.
- Real-engine evidence (local, gopeed v2.0.0 binary): `docs/evidence/phase-8-*` — see below.

## Evidence (2026-12-19)

- `docs/evidence/phase-8-evidence.txt` + screenshots `p8-01…p8-11` (app + real gopeed 2.0.0 spawned by
  the launcher; fixture home with the binary in `<data>/bin/gopeed`, local HTTP origin):
  - engine `running · v2.0.0`, vendored extension auto-installed (12 resolver patterns listed);
  - `RealQuest.zip` resolved (11.0 KB) → downloaded → **done · extracted** → disk tree shows
    `downloads/RealQuest.zip/RealQuest/RealQuest.exe` + `README.txt` (zip kept, `deleteAfterExtract` off);
  - detect → name `RealQuest`, exe `RealQuest.exe`, runner `proton`; confirm → library game
    (`source=download`, runner proton) → Library → Play → **Proton launch** (umu-run + GE-Proton 11-18,
    `playCount=1 playtimeSeconds=17`, session ran and settled on its own);
  - throttled 30 MB download: **paused** at 5% (1.5 MB partial file on disk) → **resumed** (8%) →
    **cancelled** (partial files deleted, force=true);
  - `missing.zip` → resolve error shown verbatim (`http request fail, code:404`);
  - proxy profile `http://127.0.0.1:8888` (gluetun VPN proxy) → Test → **exit IP 81.171.74.62 · 1103 ms**
    (direct egress on this machine is 208.70.222.136).
- `docs/evidence/phase-8-proxy-magnet.txt` (real engine standalone probe):
  - direct probe → ip 208.70.222.136;
  - **Tor SOCKS5** (`socks5h://127.0.0.1:9050`, local `tor` daemon; note: system `/etc/tor/torrc` on
    CachyOS sets `User tor` which fails as non-root — start with `tor -f <empty torrc> --SocksPort 9050`)
    → **exit IP 185.129.61.7** (different from direct — traffic went through Tor);
  - **magnet** (Big Buck Bunny infohash) → metadata resolved (276,445,467 bytes), download started
    (1.5 MB in, ~600 KB/s) → cancelled + removed with force.
