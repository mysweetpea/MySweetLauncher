# Licence & notice audit (Phase 16, 2026-12-20)

Verdict: **clean**. No copyleft-only code linked into the launcher; separate-process boundaries respected;
third-party notices present; no Hydra code.

## Project licence

- Root `LICENSE` = **AGPL-3.0** (D-11 open-core: client AGPL-3.0, services private).
- **Ascendara** (MIT, © 2026 tagoWorks) — the fork base; full MIT text kept at `licenses/Ascendara-MIT.txt`,
  notice in `THIRD_PARTY_NOTICES.md`. Upstream files we touched keep their original copyright headers.
- **Playnite** (MIT) — only referenced as a data source/design reference; text at `licenses/playnite.txt`.

## Runtime dependencies (production)

After the Phase 16 dependency cleanup there are **11 production dependencies** (electron-builder
prunes devDependencies from the app; verified: the asar no longer contains renderer-only packages):

`axios` MIT · `discord-rpc` MIT · `dotenv` BSD-2-Clause · `electron-dl` MIT · `electron-updater` MIT ·
`fs-extra` MIT · `jszip` **MIT OR GPL-3.0-or-later → we elect MIT** · `node-machine-id` MIT ·
`qrcode` MIT · `unzipper` MIT · `winreg` BSD-2-Clause

Transitive tree scan (`node_modules` 1,213 packages at audit time): licences are MIT / Apache-2.0 / BSD /
ISC / MPL-2.0-or-Apache-2.0; the only copyleft-offer package is `jszip` (dual MIT/GPL — MIT elected).
Dev-only tooling (Electron MIT, Vite MIT, React MIT, Tailwind MIT, Playwright Apache-2.0, etc.) is not
redistributed with the app; renderer libraries are bundled by Vite under their permissive licences
(radix MIT, lucide ISC, recharts MIT, framer-motion MIT, hls.js Apache-2.0, firebase Apache-2.0).

## Separate-process / boundary items

- **Gopeed** — GPL-3.0 download engine. Used as a **separate executable** (pinned release zip downloaded at
  runtime, driven over its HTTP API); never linked, vendored or embedded. The vendored Gopeed extension
  (`extensions/gopeed-extension-filehosters`, owner-authored, MIT/AGPL-compatible) is our own code.
- **AscendaraDownloader** (Rust helper) — includes **UnRAR** (`unrar-ng` 0.7.7) and **HatchZip**
  (`hatchzip-core` 0.1.11, MIT OR Apache-2.0); the required UnRAR licence paragraph and HatchZip notice
  are reproduced in `THIRD_PARTY_NOTICES.md` (inherited from Ascendara — keep them).
- **Ascendara binaries** (`binaries/` — AchievementWatcher, CrashReporter, Downloader, GameHandler,
  LanguageTranslation) ship with the fork under Ascendara's MIT terms.
- **Fluxer** (AGPL-3.0) — Phase 14 will integrate it as a **self-hosted separate service** (HTTP/API
  calls only, never code-linked); re-audit at that phase.
- **Hydra** (Apache-2.0 + Commons Clause) — **no Hydra code is used**. `electron/modules/library/hydra-import.js`
  is an upstream Ascendara **user-data importer** (reads a Hydra Launcher user's own LevelDB library to
  migrate their installed games); it copies no Hydra source. Confirmed by grep: the name appears only in
  that importer, settings copy and SteamGrid docs.
- **PlayniteAchievements** (MIT) — capability reference only; no C# code/assets shipped
  (`docs/porting/playniteachievements.md`). Playnite backup data is read-only at runtime.

## Notices in the repo

- `THIRD_PARTY_NOTICES.md` — MySweetLauncher licence, Ascendara MIT notice, UnRAR paragraph, HatchZip
  notice, runtime dependency summary (added this phase), Gopeed/GPL boundary note.
- `licenses/Ascendara-MIT.txt`, `licenses/playnite.txt`.
- `CHANGELOG.md`, `SECURITY.md` (upstream template — review at Phases 12/17 for the reporting contact).

## How to re-run this audit

```bash
node -e 'const p=require("./package.json");console.log(Object.keys(p.dependencies).length,"prod deps")'
node -e 'const p=require("./package.json");const {execSync}=require("child_process");for(const d of Object.keys(p.dependencies)){try{const j=require("./node_modules/"+d+"/package.json");console.log(d,j.version,j.license)}catch(e){}}'
# scan everything installed for copyleft licences
node -e 'const fs=require("fs"),path=require("path");let n=0,bad=[];(function walk(d,depth){if(depth>3)return;for(const e of fs.readdirSync(d,{withFileTypes:true})){if(!e.isDirectory())continue;const p=path.join(d,e.name);if(e.name==="node_modules"){continue}try{const j=JSON.parse(fs.readFileSync(path.join(p,"package.json")));n++;const l=JSON.stringify(j.license||j.licenses||"").toLowerCase();if(/gpl|sspl|eupl|osl/.test(l))bad.push([j.name,l])}catch{}walk(path.join(p,"node_modules"),depth+1)}})("node_modules",0);console.log(n,"scanned",bad)'
```
