import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BookMarked,
  Bookmark,
  Clock,
  Compass,
  Download,
  Library,
  LoaderCircle,
  Maximize2,
  Puzzle,
  Settings2,
  Trophy,
  Users,
} from "lucide-react";
import { useSetting } from "./useSetting.js";
import {
  GAME_LAUNCHERS,
  LAUNCHERS_SETTING_KEY,
  LIBRARY_CHANGED_EVENT,
  normalizeLaunchers,
  setLibraryNotice,
  syncGameLaunchers,
  trackBackgroundWork,
} from "./launchers.mjs";
import { autoRefreshStoreAccounts } from "./storeAccounts.mjs";
import { ENRICH_BATCH_LIMIT, auditSteamLinks, runMetadataEnrichment } from "./enrich.mjs";
import { subscribeIntegration } from "./integration.mjs";
import { PluginRuntime } from "./Plugins.jsx";
import Onboarding from "./Onboarding.jsx";

// Primary destinations keep their labels; the rest are compact icon tabs.
// Emulation, recomps and translation layers live inside Library now (Library sections).
const PRIMARY = [
  { to: "/library", label: "Library", icon: Library },
  { to: "/discover", label: "Discover", icon: Compass },
  { to: "/downloads", label: "Downloads", icon: Download },
  { to: "/achievements", label: "Achievements", icon: Trophy },
  { to: "/playtime", label: "Playtime", icon: Clock },
];

const SECONDARY = [
  { to: "/guides", label: "Guides", icon: BookMarked },
  { to: "/wishlist", label: "Wishlist", icon: Bookmark },
  { to: "/plugins", label: "Plugins", icon: Puzzle },
  { to: "/social", label: "Social", icon: Users },
  { to: "/settings", label: "Settings", icon: Settings2 },
];

function IntegrationProgress({ state }) {
  const task = state && state.primary;
  if (!state || !state.active || !task) return null;
  const total = Number(task.total) || 0;
  const done = total > 0 ? Math.max(0, Math.min(total, Number(task.done) || 0)) : 0;
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
  const count = total > 0 ? `${done} / ${total}` : "";
  return (
    <div
      className={"msp-integrate" + (total > 0 ? "" : " is-busy")}
      role="status"
      aria-live="polite"
      data-testid="integration-progress"
    >
      <div className="msp-integrate-top">
        <span className="msp-integrate-label">
          <LoaderCircle className="gd-spin msp-integrate-spin" size={13} aria-hidden="true" />
          {task.label || "Integrating games"}
        </span>
        <span className="msp-integrate-count">{count}{total > 0 ? ` · ${pct}%` : ""}</span>
      </div>
      <div
        className="msp-integrate-track"
        role="progressbar"
        aria-label={task.label || "Integrating games"}
        aria-valuemin={0}
        aria-valuemax={total || undefined}
        aria-valuenow={total > 0 ? done : undefined}
        aria-valuetext={task.detail || undefined}
      >
        <div
          className="msp-integrate-fill"
          style={total > 0 ? { width: `${pct}%` } : undefined}
        />
      </div>
      {task.detail ? <p className="msp-integrate-detail">{task.detail}</p> : null}
    </div>
  );
}

/** Every scrollable route container back to the top (Layout's .content, the Library's .hub-scroll). */
function resetScroll() {
  document.querySelectorAll(".content, .hub-scroll").forEach(el => {
    el.scrollTop = 0;
  });
  window.scrollTo?.(0, 0);
}

export default function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [navEpoch, setNavEpoch] = useState(0);
  const [info, setInfo] = useState(null);

  // A new route starts at the top: the scroller keeps its offset across route swaps, so without
  // this a page opened from a scrolled one (Playtime → Achievements) landed mid-way down. Layout
  // effect so the reset lands before the new route paints at the old offset.
  const lastPathRef = useRef(location.pathname);
  useLayoutEffect(() => {
    if (lastPathRef.current === location.pathname) return;
    lastPathRef.current = location.pathname;
    resetScroll();
  }, [location.pathname]);

  const [onboardingDone, setOnboardingDone] = useSetting("mspOnboardingDone", false);
  const [showWizard, setShowWizard] = useState(false);
  const [integration, setIntegration] = useState({ active: false, tasks: [], primary: null });

  useEffect(() => subscribeIntegration(setIntegration), []);

  // Playnite-style background enrichment: fill metadata + artwork for imported/scan games and
  // refresh stale entries on every launch (and shortly after any new import).
  useEffect(() => {
    let cancelled = false;
    let runTimer = null;
    let notifyTimer = null;
    const notify = () => {
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        if (!cancelled) {
          // Tag our own refresh so Layout's LIBRARY_CHANGED_EVENT listener does not schedule
          // another enrichment pass for a change this pass just made (self-sustaining loop).
          window.dispatchEvent(new CustomEvent(LIBRARY_CHANGED_EVENT, { detail: { source: "metadata-enrich" } }));
        }
      }, 900);
    };
    let chain = 0; // passes run back-to-back after a full batch (large library backlog)
    const kick = (delay, more = false) => {
      clearTimeout(runTimer);
      runTimer = setTimeout(async () => {
        if (cancelled) return;
        if (window.electron?.msp?.flags?.autoEnrich === false) return; // e2e: no background metadata fetch
        try {
          const result = await runMetadataEnrichment({ onChange: notify });
          if (result?.busy) {
            kick(1500, more); // another pass (e.g. startup launcher import) just finished — recheck
            return;
          }
          if (result?.updated) notify();
          chain = more ? chain + 1 : 0;
          // a full batch means more is waiting — keep going until the backlog drains
          if (
            !result?.stopped &&
            Number(result?.failed || 0) === 0 &&
            chain < 40 &&
            (Number(result?.pending || 0) >= ENRICH_BATCH_LIMIT || Number(result?.webLimited || 0) > 0)
          ) {
            kick(1000, true);
          }
        } catch (error) {
          console.warn("metadata enrichment failed:", error);
        }
      }, delay);
    };
    const onChanged = event => {
      if (event && event.detail && event.detail.source === "metadata-enrich") return;
      kick(2500);
    };
    window.addEventListener(LIBRARY_CHANGED_EVENT, onChanged);
    // Background (weekly) self-heal for Steam links that point at another game. Runs beside the
    // normal enrichment pass so startup timing is unchanged; a repair clears the game's mark and
    // schedules an immediate enrichment pass to refill metadata, category and artwork.
    if (window.electron?.msp?.flags?.autoEnrich !== false) {
      auditSteamLinks()
        .then(audit => {
          if (cancelled || !audit || !audit.repaired || !audit.repaired.length) return;
          notify();
          kick(500);
        })
        .catch(error => console.warn("steam link audit failed:", error));
    }
    kick(3000);
    return () => {
      cancelled = true;
      clearTimeout(runTimer);
      clearTimeout(notifyTimer);
      window.removeEventListener(LIBRARY_CHANGED_EVENT, onChanged);
    };
  }, []);

  useEffect(() => {
    window.electron?.msp
      ?.info?.()
      .then(data => {
        setInfo(data);
        if (data?.showOnboarding && !onboardingDone) setShowWizard(true);
      })
      .catch(() => {});
    // Scan enabled official launchers on every app start — and again whenever the saved
    // launcher toggles change (onboarding finish, Settings card) so new library entries land immediately.
    let disposed = false;
    let lastLaunchersKey = null;
    const surfaceProblems = (prefix, problems) => {
      const list = (Array.isArray(problems) ? problems : []).filter(Boolean);
      if (list.length && !disposed) setLibraryNotice(`${prefix} — ${list.join("; ")}`);
    };
    const surfaceLauncherErrors = result => {
      const problems = Object.entries(result || {})
        .filter(([, value]) => value && value.error)
        .map(([id, value]) => `${id}: ${value.error}`);
      surfaceProblems("Launcher import issue", problems);
    };
    const applyLaunchers = launchers => {
      const key = JSON.stringify(launchers);
      if (key === lastLaunchersKey) return;
      lastLaunchersKey = key;
      if (!GAME_LAUNCHERS.some(({ id }) => launchers[id])) return;
      // Tracked so a manual Refresh clicked during startup reports busy instead of racing it.
      trackBackgroundWork(syncGameLaunchers(launchers))
        .then(surfaceLauncherErrors)
        .catch(error => {
          if (!disposed) setLibraryNotice(`Launcher import failed — ${(error && error.message) || String(error)}`);
        });
    };
    window.electron
      ?.getSettings?.()
      .then(settings => {
        if (disposed) return;
        applyLaunchers(normalizeLaunchers(settings && settings[LAUNCHERS_SETTING_KEY]));
        // Connected store accounts: re-fold the vault's owned library on every start (local, no
        // network) so a deleted entry that the account still owns comes back — Playnite re-imports
        // on library update the same way. Once a day this also re-fetches the account itself.
        // one startup pass: refresh connected accounts when today's refresh has not run yet,
        // otherwise just fold the cached vault (restores deleted owned entries); both fold once
        const startupStoreWork = autoRefreshStoreAccounts(settings)
          .then(result => {
            if (disposed) return;
            const errors = Array.isArray(result && result.errors) ? result.errors : [];
            const warnings = Array.isArray(result && result.warnings) ? result.warnings : [];
            const parts = [];
            if (errors.length) parts.push(`failed — ${errors.join("; ")}`);
            if (warnings.length) parts.push(`warnings — ${warnings.join("; ")}`);
            if (parts.length) setLibraryNotice(`Store accounts sync: ${parts.join(" · ")}`);
          })
          .catch(error => {
            if (!disposed) setLibraryNotice(`Store accounts sync failed — ${(error && error.message) || String(error)}`);
          });
        trackBackgroundWork(startupStoreWork);
      })
      .catch(error => {
        if (!disposed) setLibraryNotice(`Settings could not be loaded — ${(error && error.message) || String(error)}`);
      });
    const unsubscribeSettings = window.electron?.onSettingsChanged?.((_event, settings) => {
      if (disposed || !settings) return;
      applyLaunchers(normalizeLaunchers(settings[LAUNCHERS_SETTING_KEY]));
    });
    return () => {
      disposed = true;
      if (typeof unsubscribeSettings === "function") unsubscribeSettings();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clicking the tab you are already on re-enters it from scratch: the route remounts (hub root,
  // cleared search, closed detail, top of page) instead of the click being a no-op.
  const revisit = (event, to) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const here = (location.pathname.replace(/\/+$/, "") || "/").toLowerCase();
    const there = (String(to).replace(/\/+$/, "") || "/").toLowerCase();
    if (here !== there) return;
    event.preventDefault();
    setNavEpoch(n => n + 1);
    if (typeof window !== "undefined") window.requestAnimationFrame(resetScroll);
  };

  return (
    <div className="shell topbar-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="topbar">
        <div className="brand">
          <img className="brand-icon" src="./icon.png" alt="" />
          <div className="brand-text">
            <span className="brand-name">MySweetLauncher</span>
            <span className="brand-version">v{info?.version ?? "0.1.0"}</span>
          </div>
        </div>
        <nav className="nav" aria-label="Main">
          {PRIMARY.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              title={label}
              data-nav-path={to}
              onClick={event => revisit(event, to)}
              className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}
            >
              <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
          <span className="nav-sep" aria-hidden="true" />
          {SECONDARY.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              title={label}
              aria-label={label}
              data-nav-path={to}
              onClick={event => revisit(event, to)}
              className={({ isActive }) => "nav-item nav-icon" + (isActive ? " active" : "")}
            >
              <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
            </NavLink>
          ))}
        </nav>
        <button
          type="button"
          className="topbar-console"
          data-testid="open-fullscreen"
          title="Console mode (fullscreen, keyboard/gamepad)"
          aria-label="Console mode"
          onClick={() => navigate("/fullscreen")}
        >
          <Maximize2 size={17} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </header>
      <main className="content" id="main-content" tabIndex={-1}>
        <div className="route-frame" key={navEpoch}>
          <Outlet />
        </div>
      </main>
      <PluginRuntime />
      <IntegrationProgress state={integration} />
      {showWizard && (
        <Onboarding
          onDone={() => {
            setShowWizard(false);
            setOnboardingDone(true);
          }}
        />
      )}
    </div>
  );
}
