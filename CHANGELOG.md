# Changelog

All notable changes to MySweetLauncher. Versions follow `vMAJOR.MINOR.PATCH` tags;
GitHub releases carry the generated notes for each tag.

## 0.1.0 — 2026-12-19

First tagged build (Linux, private release). Phases 0–11 of the execution plan:

- Fork of Ascendara (MIT), AGPL-3.0, new React shell (`src/shell`) with Home, Library, Discover, Guides,
  Downloads, Emulation, Achievements, Wishlist, Themes, Plugins, Social, Settings.
- SQLite library (node:sqlite, schema v5) — 1,825 games imported from the Playnite backup, Steam/Heroic
  importers, Playnite extensions data importer (achievements, HLTB, SystemChecker, Goldberg payload).
- Launch core: native / Proton (umu-run) / Wine runners, playtime sessions, crash recovery.
- Discovery service client (prices, ProtonDB, HLTB, guides, Steam extras, featured deals/trending).
- Downloads via Gopeed + file-hoster extension, detect → library → launch.
- Achievements: local emulator watcher + keyless Steam schema, hub, toasts.
- Home page, three themes (Obsidian, Mythic, Aniki ReMake), accent/density, theme export/import.
- Plugin system: plugin host, Plugins page, plugin registry, shipped `nav-hide` plugin.
- Release pipeline: electron-builder AppImage + .deb, GitHub release workflow, electron-updater
  with an App updates card in Settings.

## 0.1.1 — 2026-12-19

- First auto-update verification build: an installed 0.1.0 AppImage finds, downloads and installs 0.1.1
  through the in-app updater (`Settings → App updates`).
