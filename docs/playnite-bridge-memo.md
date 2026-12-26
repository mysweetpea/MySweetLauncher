# Playnite bridge memo — can a headless .NET Playnite SDK host load Playnite plugins on Linux?

**Date:** 2026-12-19 · **Verdict: NO-GO for loading Playnite plugins; keep the data-level bridge
(already shipped).**

## Question

Playnite plugins are .NET class libraries (`*.dll` in `Extensions/`) that implement the
Playnite SDK, mostly `GenericPlugin` with `Initialize(IPlayniteAPI)` / `OnApplicationStarted`.
Could MySweetLauncher ship a small headless .NET host on Linux that loads those DLLs and exposes
them (library sources, metadata, achievements, tools)?

## Evidence

1. **Playnite is Windows-only by construction.** The repository (JosefNemec/Playnite, MIT,
   14.8k stars, last commit 2026-12-12) is 97.7 % C# and tagged `wpf`; the desktop, fullscreen and
   theme layers are WPF (XAML). The .NET runtime has no WPF on Linux — `PresentationFramework`,
   `WindowsBase`, `System.Windows.*` do not exist there, so any plugin touching UI types
   (`UserControl`, `Window`, `FrameworkElement`, `Theme` resources) cannot even load.
2. **Playnite is being rewritten for v11 in private.** The README roadmap says: *"Playnite is
   currently being rewritten from scratch for next major version release 11. The work is being
   done in private repository until beta release… There is no list of planned changes and new
   features for version 11."* Any host built against the v10 SDK would target an API that is
   about to change; no Linux direction has been announced either way.
3. **The SDK surface is the app, not a library.** `IPlayniteAPI` hands plugins the whole shell:
   `Dialogs`, `MainMenu`, `Notifications`, `WebViews`, `Window`, `Resources`, `Paths`,
   `ApplicationInfo`, database controllers (`GameDatabase` with its event stream),
   `PlaynitePaths`. A headless host would have to re-implement dozens of services and stub every
   UI collection (`MainMenu.Items`, `GameMenu.Items`, `SidebarItems`, …). Even the "pure data"
   plugins we care about (Playnite Achievements, HowLongToBeat, SystemChecker) are WPF user
   controls plus a `Plugin.Database`/`PlayniteApi.Database` event subscription; their data files
   are what mattered and are already imported.
4. **What was actually wanted from the plugins is already bridged at the data layer.** Phase 3
   imports the backup (`library/games.db`, lookups, media, play history); the Phase-9 add-on
   imports `ExtensionsData/` (Playnite Achievements cache incl. icons, HLTB stats, SystemChecker
   profile + requirements, Goldberg payload) and ports the useful behaviour natively (hover
   details, MindGame, Year in Review, Steam extras, install verification, related games).
   21 of the owner's 45 installed plugins are covered that way.

## Options weighed

| option | effort | verdict |
|---|---|---|
| A. Headless .NET host on Linux loading real plugin DLLs | XL and open-ended (reimplement PlayniteAPI + a WPF shim; plugins still fail on UI types; v10 API is being replaced) | **reject** |
| B. Mono/Wine + real Playnite on Linux | out of scope (Wine GUI app, no headless mode; not a launcher feature) | **reject** |
| C. Data-level bridge (import the extension data, reimplement valuable plugin behaviour natively) | done in Phases 3, 9 + plugin batch | **chosen — shipped** |
| D. Revisit if Playnite v11 ships a cross-platform / headless SDK | unknown timeline (private rewrite) | watch only |

## Recommendation

No-go. Keep C. Re-check the Playnite v11 announcement when it lands (v11 beta / public repo): if
it introduces a cross-platform core or plugin host, re-evaluate option D; until then the data
importers + native ports are the bridge, and plugin ideas from Playnite are ported as native
features (see `docs/playnite-plugin-integrations.md` and the shortlist in `docs/plugins.md`).
