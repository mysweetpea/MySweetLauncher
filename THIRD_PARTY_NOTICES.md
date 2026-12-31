# Third-Party Notices


## MySweetLauncher

MySweetLauncher is licensed under AGPL-3.0-only (see `LICENSE`). It is built on
Ascendara (https://github.com/Ascendara/ascendara), licensed under the MIT License —
copyright (c) 2026 tagoWorks. The full Ascendara MIT licence text is kept at
`licenses/Ascendara-MIT.txt`.

## UnRAR

AscendaraDownloader includes UnRAR source code through the Rust dependencies `unrar-ng 0.7.7` and `unrar-ng-sys 0.7.7`. The following paragraph is reproduced from the UnRAR license as required by its distribution terms:

UnRAR source code may be used in any software to handle
RAR archives without limitations free of charge, but cannot be
used to develop RAR (WinRAR) compatible archiver and to
re-create RAR compression algorithm, which is proprietary.
Distribution of modified UnRAR source code in separate form
or as a part of other software is permitted, provided that
full text of this paragraph, starting from "UnRAR source code"
words, is included in license, or in documentation if license
is not available, and in source code comments of resulting package.

## HatchZip

AscendaraDownloader uses `hatchzip-core 0.1.11` (https://github.com/xevrion/hatchzip) for in-place extraction, licensed under MIT OR Apache-2.0. Copyright (c) 2026 Yash Bavadiya.

## Runtime dependencies (production, MySweetLauncher)

After the Phase 16 cleanup the packaged app ships these production npm dependencies (devDependencies and
renderer libraries bundled by Vite are not redistributed as separate packages):

- axios — MIT
- discord-rpc — MIT
- dotenv — BSD-2-Clause
- electron-dl — MIT
- electron-updater — MIT
- fs-extra — MIT
- jszip — MIT OR GPL-3.0-or-later (this project uses it under the MIT option)
- node-machine-id — MIT
- qrcode — MIT
- unzipper — MIT
- winreg — BSD-2-Clause

Bundled renderer libraries: React (MIT), Radix UI (MIT), lucide-react (ISC), recharts (MIT), framer-motion
(MIT), hls.js (Apache-2.0), firebase (Apache-2.0), i18next (MIT), zustand (MIT), sonner (MIT).
The full audit, separate-process boundaries (Gopeed GPL-3.0 is driven as an external executable, never
linked) and the "no Hydra code" confirmation are in `docs/licence-audit.md`.


## Goldberg Steam Emulator (experimental steamclient build)

`binaries/goldberg/` bundles the Goldberg Steam Emulator `steamclient` build
(loader based on Rat431's ColdClientLoader, GSE fork) used by the optional
"Steam emulator (Goldberg)" feature. Its README, CHANGELOG, LICENSE (LGPL-3.0)
and Version.txt from the upstream package (`Detanup01/gbe_fork`) are kept in the
same folder. Licence texts: LGPL-3.0 (`LICENSE`) and the incorporated GPL-3.0
(`LICENSE.GPL3`, required alongside LGPL by LGPL-3.0 section 4(b)). Both folders
also carry `LICENSE` and `LICENSE.GPL3`. `binaries/goldberg/steam-api/`
additionally holds the upstream regular `steam_api.dll` and `steam_api64.dll`
from the same GSE fork release (`release-2026_09_27`, LGPL-3.0) plus a
`steam_interfaces.txt` interface list generated with upstream's
`generate_interfaces` patterns, for Steamless builds that ship without a
`steam_api(64).dll` for the loader to hook.
