import { useEffect } from "react";
import { isEditableTarget, isMacPlatform } from "@/utils/dom";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./Layout.jsx";
import { InAppToasts } from "./InAppToasts.jsx";
import ChartTip from "./ChartTip.jsx";
import { SettingsPage, SocialPage, START_PAGES } from "./pages.jsx";
import FullscreenPage from "./Fullscreen.jsx";
import { PluginsPage } from "./Plugins.jsx";
import { useAppearanceEffect } from "./Themes.jsx";
import { useSetting } from "./useSetting.js";
import { DiscoverDetailPage, DiscoverPage, GuidesPage, WishlistPage } from "./discover.jsx";
import { DownloadsPage } from "./Downloads.jsx";
import { AchievementsPage } from "./Achievements.jsx";
import { LibraryDetailPage, LibraryPage } from "./library.jsx";
import PlayniteLibraryPage from "./PlayniteLibrary.jsx";
import PlaytimePage from "./Playtime.jsx";
import TimelinePage from "./Timeline.jsx";
import { DEFAULT_OVERLAY_HOTKEY, DEFAULT_PLAYTIME_HOTKEY, matchAccelerator, sameAccelerator } from "./hotkeys.mjs";

/** Index route → the section picked in Settings → General → Open on launch. */
function StartRedirect() {
  const [page, , loaded] = useSetting("mspStartPage", "library");
  if (!loaded) return null;
  const target = START_PAGES.some(([value]) => value === page) ? page : "library";
  return <Navigate to={`/${target}`} replace />;
}

export default function App() {
  useAppearanceEffect();
  // The OS-level shortcut lives in the main process; this handles the same chord while the
  // launcher window itself is focused (and gives automated/manual users a guaranteed route).
  // The chord and its on/off switch live in Settings → General → Overlay.
  const [overlayHotkey] = useSetting("mspOverlayHotkey", DEFAULT_OVERLAY_HOTKEY);
  const [overlayHotkeyEnabled] = useSetting("mspOverlayHotkeyEnabled", true);
  useEffect(() => {
    const onKey = event => {
      if (event.repeat || isEditableTarget(event.target)) return;
      if (event.getModifierState && event.getModifierState("AltGraph")) return;
      if (overlayHotkeyEnabled === false) return;
      const isMac = isMacPlatform(window.electron?.msp?.overlay?.platform);
      if (!matchAccelerator(overlayHotkey || DEFAULT_OVERLAY_HOTKEY, event, isMac)) return;
      event.preventDefault();
      Promise.resolve(window.electron?.msp?.overlay?.open?.()).then(result => {
        if (result && result.ok === false && result.error) {
          console.error("[overlay] open failed:", result.error);
        }
      }).catch(error => {
        console.error("[overlay] open failed:", error);
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayHotkey, overlayHotkeyEnabled]);
  // Same chord handling for the playtime pause shortcut while the launcher is focused (main owns
  // the OS-level shortcut; both paths call the same IPC and main dedupes a double fire).
  const [playtimeHotkey] = useSetting("mspPlaytimeHotkey", DEFAULT_PLAYTIME_HOTKEY);
  const [playtimeHotkeyEnabled] = useSetting("mspPlaytimeHotkeyEnabled", true);
  useEffect(() => {
    const onKey = event => {
      if (event.repeat || isEditableTarget(event.target)) return;
      if (event.getModifierState && event.getModifierState("AltGraph")) return;
      if (playtimeHotkeyEnabled === false) return;
      const current = playtimeHotkey || DEFAULT_PLAYTIME_HOTKEY;
      const isMac = isMacPlatform(window.electron?.msp?.overlay?.platform);
      // the overlay keeps the chord when both settings are the same chord (main refuses the duplicate)
      if (
        overlayHotkeyEnabled !== false &&
        sameAccelerator(current, overlayHotkey || DEFAULT_OVERLAY_HOTKEY, isMac)
      ) {
        return;
      }
      if (!matchAccelerator(current, event, isMac)) return;
      event.preventDefault();
      Promise.resolve(window.electron?.msp?.playtime?.toggle?.()).catch(error => {
        console.error("[playtime] toggle failed:", error);
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playtimeHotkey, playtimeHotkeyEnabled, overlayHotkey, overlayHotkeyEnabled]);
  return (
    <HashRouter>
      <Routes>
        <Route path="/fullscreen" element={<FullscreenPage />} />
        <Route path="/" element={<Layout />}>
          <Route index element={<StartRedirect />} />
          <Route path="library" element={<PlayniteLibraryPage section="games" />} />
          <Route path="library/emulation" element={<PlayniteLibraryPage section="emulation" />} />
          <Route path="library/recomp" element={<PlayniteLibraryPage section="recomp" />} />
          <Route path="library/layers" element={<PlayniteLibraryPage section="layers" />} />
          <Route path="library/classic" element={<LibraryPage />} />
          <Route path="library/:id" element={<LibraryDetailPage />} />
          <Route path="discover" element={<DiscoverPage />} />
          <Route path="discover/:appid" element={<DiscoverDetailPage />} />
          <Route path="guides" element={<GuidesPage />} />
          <Route path="downloads" element={<DownloadsPage />} />
          <Route path="emulation" element={<Navigate to="/library/emulation" replace />} />
          <Route path="achievements" element={<AchievementsPage />} />
          <Route path="playtime" element={<PlaytimePage />} />
          <Route path="timeline" element={<TimelinePage />} />
          <Route path="wishlist" element={<WishlistPage />} />
          {/* Themes moved into Settings → General → Appearance */}
          <Route path="themes" element={<Navigate to="/settings" replace />} />
          <Route path="plugins" element={<PluginsPage />} />
          <Route path="social" element={<SocialPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/library" replace />} />
        </Route>
      </Routes>
      {/* root-level so the in-launcher toast also works in /fullscreen (console) mode */}
      <InAppToasts />
      <ChartTip />
    </HashRouter>
  );
}
