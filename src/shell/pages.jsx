import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Info as InfoIcon,
  LoaderCircle,
  RefreshCw,
  Rocket,
  SlidersHorizontal,
} from "lucide-react";
import { isMacPlatform } from "@/utils/dom";
import { useSetting } from "./useSetting.js";
import { LAUNCHERS_SETTING_KEY, normalizeLaunchers, syncGameLaunchers } from "./launchers.mjs";
import {
  STORE_ACCOUNT_ROWS,
  STORE_AUTO_REFRESH_KEY,
  STORE_IMPORT_OPTIONS_KEY,
  cancelStoreAccount,
  connectStoreAccount,
  disconnectStoreAccount,
  normalizeImportOptions,
  refreshStoreAccount,
  storeAccountsState,
  summarizeImport,
} from "./storeAccounts.mjs";
import { StoreLogo } from "./wizardIcons.jsx";
import { DEFAULT_OVERLAY_HOTKEY, acceleratorFromEvent, formatAccelerator } from "./hotkeys.mjs";
import { SystemProfileCard } from "./playniteExtras.jsx";
import { UpdatesCard } from "./Updates.jsx";
import { AppearanceSection } from "./Themes.jsx";
import Select from "./Select.jsx";
import { COLLECTION_CYCLE_DEFAULT_SEC } from "./artCycle.mjs";

/** Sections the launcher can open on start — shared with App's index redirect. */
export const START_PAGES = [
  ["library", "Library"],
  ["discover", "Discover"],
  ["downloads", "Downloads"],
  ["achievements", "Achievements"],
  ["playtime", "Playtime"],
];

const SETTINGS_CATEGORIES = [
  {
    id: "general",
    label: "General",
    blurb: "Appearance, motion, artwork, overlay and startup.",
    icon: SlidersHorizontal,
  },
  { id: "launcher", label: "Launcher", blurb: "Stores, launch behaviour and startup.", icon: Rocket },
  { id: "updates", label: "Updates", blurb: "Keeping MySweetLauncher current.", icon: RefreshCw },
  { id: "about", label: "About", blurb: "This install and this PC.", icon: InfoIcon },
];

function Page({ phase, title, lede, children }) {
  return (
    <article className="page">
      <div className="page-eyebrow">{phase}</div>
      <h1 className="page-title">{title}</h1>
      {lede && <p className="page-lede">{lede}</p>}
      {children}
    </article>
  );
}

function Placeholder({ phase, title, lede, items }) {
  return (
    <Page phase={phase} title={title} lede={lede}>
      <div className="card">
        <h2 className="card-title">Planned scope</h2>
        <ul className="card-list">
          {items.map(([head, body]) => (
            <li key={head}>
              <strong>{head}</strong> — {body}
            </li>
          ))}
        </ul>
      </div>
    </Page>
  );
}

function useInfo() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    window.electron?.msp
      ?.info?.()
      .then(setInfo)
      .catch(() => {});
  }, []);
  return info;
}

export function SocialPage() {
  return (
    <Placeholder
      phase="Phase 14"
      title="Social"
      lede="Friends, presence and wishlists — powered by self-hosted Fluxer."
      items={[
        ["Friends", "presence, now playing, activity."],
        ["Sharing", "opt-in wishlist and library view."],
      ]}
    />
  );
}

/** Per-store "import installed games from this PC" toggle — the old Official game launchers card
 *  folded into the store's row so there is one place per store (account = owned list, checkbox =
 *  games already installed on this PC). State + the settings write live in StoreAccountsCard. */
function LauncherImportToggle({ store, label, on, busy, disabled, note, onToggle }) {
  return (
    <span className="sa-install-toggle-wrap">
      <label className="sa-install-toggle" title={`Import ${label} games already installed on this PC — folder scans skip them`}>
        <input
          type="checkbox"
          role="switch"
          className="sa-switch"
          aria-checked={Boolean(on)}
          data-testid={`set-launcher-${store}`}
          checked={Boolean(on)}
          disabled={disabled}
          onChange={onToggle}
        />
        <span className="sa-install-label">
          {busy ? "Importing installed games…" : "Import installed games from this PC"}
        </span>
        {busy && <LoaderCircle size={13} className="gd-spin sa-install-spin" aria-hidden="true" />}
      </label>
      {note && (
        <span className="hint" data-testid={`launchers-note-${store}`}>
          {note}
        </span>
      )}
    </span>
  );
}

function formatSynced(iso) {
  if (!iso) return "never";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "never";
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

// Tooltip for the circled ? beside the card title (hover + keyboard focus).
const SECURE_STORAGE_HELP = (
  <>
    Store sign-ins are encrypted with your system keyring (GNOME Keyring or KDE Wallet) before they
    are saved, so the launcher needs that keyring running and unlocked. To fix: make sure
    gnome-keyring (or KDE Wallet) starts with your session and is unlocked at login, then restart
    the launcher. On Hyprland, add{" "}
    <code>exec-once = gnome-keyring-daemon --start --components=secrets</code> to your Hyprland
    config.
  </>
);

function HelpTip({ children, testId }) {
  return (
    <span className="sa-help">
      <button type="button" className="sa-help-btn" aria-label="What is secure storage?" data-testid={testId}>
        ?
      </button>
      <span role="tooltip" className="sa-help-tooltip">
        {children}
      </span>
    </span>
  );
}

function storeStatusText(account, label, working) {
  const connected = Boolean(account && account.connected);
  if (working) return connected ? "Refreshing your owned library…" : "Waiting for sign-in…";
  if (!connected) return "Sign in to pull your owned games, playtime and wishlist.";
  const owned = Array.isArray(account.games) ? account.games.length : 0;
  const wishlisted = Array.isArray(account.wishlist) ? account.wishlist.length : 0;
  let text = `${account.displayName || label} · ${owned} owned`;
  if (wishlisted) text += ` · ${wishlisted} wishlisted`;
  return `${text} · synced ${formatSynced(account.lastSync)}`;
}

/**
 * Store accounts — sign in to Steam / Epic / GOG to pull the full owned library (installed and
 * not). Owned games land in their Store collection; collections stay installed-only.
 */
function StoreAccountsCard() {
  const [state, setState] = useState({ loading: true, available: true, secureStorage: true, accounts: [] });
  const [autoRefresh, setAutoRefresh] = useSetting(STORE_AUTO_REFRESH_KEY, true);
  const [importOptions, setImportOptions] = useSetting(STORE_IMPORT_OPTIONS_KEY, {
    games: true,
    playtime: true,
    wishlist: true,
  });
  const [launcherSetting, setLauncherSetting, launchersLoaded] = useSetting(LAUNCHERS_SETTING_KEY, null);
  const launchers = normalizeLaunchers(launcherSetting);
  const [launcherBusy, setLauncherBusy] = useState("");
  const [launcherNote, setLauncherNote] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [noteBad, setNoteBad] = useState(false);
  const aliveRef = useRef(true);

  // Import the store's installed games from this PC (the old Official game launchers toggle)
  const toggleLauncher = async store => {
    if (!launchersLoaded || launcherBusy) return;
    const next = { ...launchers, [store]: !launchers[store] };
    setLauncherSetting(next);
    setLauncherNote(null);
    if (!next[store]) return;
    setLauncherBusy(store);
    try {
      const result = await syncGameLaunchers({ [store]: true });
      if (!aliveRef.current) return;
      const outcome = (result && result[store]) || {};
      let text = "Nothing new to import.";
      if (outcome.error) {
        text = String(outcome.error);
      } else {
        const added = Number(outcome.imported || 0) + Number(outcome.linked || 0);
        if (added > 0) text = `${added} game${added === 1 ? "" : "s"} imported.`;
      }
      setLauncherNote({ store, text });
    } catch (error) {
      if (aliveRef.current) setLauncherNote({ store, text: (error && error.message) || String(error) });
    } finally {
      if (aliveRef.current) setLauncherBusy("");
    }
  };

  const load = async () => {
    const next = await storeAccountsState();
    if (aliveRef.current) setState({ loading: false, ...next });
    return next;
  };

  useEffect(() => {
    aliveRef.current = true;
    load();
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const options = normalizeImportOptions(importOptions);

  const act = async (store, kind) => {
    // Cancel runs alongside the in-flight operation — before the busy guard or it can never fire
    if (kind === "cancel") {
      try {
        await cancelStoreAccount(store);
        if (aliveRef.current) {
          setNoteBad(false);
          setNote("Cancelled.");
        }
      } catch (error) {
        if (aliveRef.current) {
          setNoteBad(true);
          setNote((error && error.message) || String(error));
        }
      }
      return;
    }
    if (busy) return;
    setBusy(kind === "all" ? "all" : store);
    setNoteBad(false);
    let startNote = "Refreshing your owned library…";
    if (kind === "connect") startNote = "Complete sign-in in the store window…";
    else if (kind === "disconnect") startNote = "";
    setNote(startNote);
    try {
      if (kind === "connect") {
        setNote(summarizeImport(await connectStoreAccount(store)));
      } else if (kind === "refresh") {
        setNote(summarizeImport(await refreshStoreAccount(store)));
      } else if (kind === "disconnect") {
        await disconnectStoreAccount(store);
        setNote("Disconnected. Games already in your library stay there.");
      } else if (kind === "all") {
        const current = await storeAccountsState();
        const connected = (current.accounts || []).filter(account => account.connected);
        if (!connected.length) {
          setNote("Connect a store account first.");
        } else {
          const total = { imported: 0, linked: 0, playtimeChanged: 0, wishlistAdded: 0, errors: [] };
          let refreshed = 0;
          for (const account of connected) {
            try {
              const summary = await refreshStoreAccount(account.store);
              refreshed++;
              if (!summary) continue;
              total.imported += Number(summary.imported) || 0;
              total.linked += Number(summary.linked) || 0;
              total.playtimeChanged += Number(summary.playtimeChanged) || 0;
              total.wishlistAdded += Number(summary.wishlistAdded) || 0;
              if (Array.isArray(summary.errors)) total.errors.push(...summary.errors);
            } catch (error) {
              total.errors.push(`${account.store}: ${(error && error.message) || error}`);
            }
          }
          setNote(`Refreshed ${refreshed} account${refreshed === 1 ? "" : "s"}. ${summarizeImport(total)}`);
        }
      }
    } catch (error) {
      setNoteBad(true);
      setNote((error && error.message) || String(error));
    } finally {
      if (aliveRef.current) {
        setBusy("");
        load();
      }
    }
  };

  return (
    <div className="card launchers-card sa-card" data-testid="store-accounts-card">
      <div className="sa-head">
        <div>
          <h2 className="card-title sa-title">
            Stores
            <HelpTip testId="store-keyring-help">{SECURE_STORAGE_HELP}</HelpTip>
          </h2>
          <p className="card-lede">
            Sign in to pull every game you own — installed or not — into its Store. Turn on{" "}
            <em>Import installed games from this&nbsp;PC</em> to also bring in the games already on
            disk from that store’s launcher.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          data-testid="store-accounts-refresh-all"
          disabled={Boolean(busy) || state.loading || !state.available}
          onClick={() => act("", "all")}
        >
          {busy === "all" ? "Refreshing…" : "Refresh all"}
        </button>
      </div>

      {state.available && state.secureStorage === false && (
        <p className="sa-alert" data-testid="store-accounts-keyring">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            Secure storage is unavailable. Make sure your system keyring is running and unlocked, then restart the
            launcher to connect accounts.
          </span>
        </p>
      )}
      {state.error && (
        <p className="hint is-bad" data-testid="store-accounts-error">
          {state.error}
        </p>
      )}

      {STORE_ACCOUNT_ROWS.map(({ store, label }) => {
        const account = (state.accounts || []).find(item => item.store === store) || { store, connected: false };
        const connected = Boolean(account.connected);
        const working = busy === store || Boolean(account.busy);
        return (
          <div className="sa-row" key={store} data-testid={`store-account-${store}`}>
            <span className="sa-mark" aria-hidden="true">
              <StoreLogo id={store} size={22} />
            </span>
            <span className="sa-body">
              <span className="sa-name">
                <strong>{label}</strong>
                {connected && <span className="sa-chip">Connected</span>}
              </span>
              <span className="hint" data-testid={`store-account-${store}-status`}>
                {storeStatusText(account, label, working)}
              </span>
              {account.error && (
                <span className="hint is-bad" data-testid={`store-account-${store}-error`}>
                  {account.error}
                </span>
              )}
              <LauncherImportToggle
                store={store}
                label={label}
                on={launchers[store]}
                busy={launcherBusy === store}
                disabled={!launchersLoaded || Boolean(launcherBusy)}
                note={launcherNote && launcherNote.store === store ? launcherNote.text : ""}
                onToggle={() => toggleLauncher(store)}
              />
            </span>
            <span className="sa-actions">
              {connected ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid={`store-account-refresh-${store}`}
                    disabled={Boolean(busy)}
                    onClick={() => act(store, "refresh")}
                  >
                    Refresh
                  </button>
                  {working && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid={`store-account-cancel-${store}`}
                      onClick={() => act(store, "cancel")}
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid={`store-account-disconnect-${store}`}
                    disabled={Boolean(busy)}
                    onClick={() => act(store, "disconnect")}
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-testid={`store-account-connect-${store}`}
                  disabled={Boolean(busy) || state.loading || !state.available || state.secureStorage === false}
                  onClick={() => act(store, "connect")}
                >
                  {working ? "Signing in…" : "Connect"}
                </button>
              )}
            </span>
          </div>
        );
      })}

      <div className="sa-opts">
        <span className="sa-opts-label">Import</span>
        <label>
          <input
            type="checkbox"
            className="sa-check"
            data-testid="store-import-games"
            checked={options.games}
            disabled={Boolean(busy)}
            onChange={event => setImportOptions({ ...options, games: event.target.checked })}
          />
          Owned games
        </label>
        <label title={options.games ? undefined : "Turn on Owned games to import playtime"}>
          <input
            type="checkbox"
            className="sa-check"
            data-testid="store-import-playtime"
            checked={options.games && options.playtime}
            disabled={Boolean(busy) || !options.games}
            onChange={event => setImportOptions({ ...options, playtime: event.target.checked })}
          />
          Steam playtime
        </label>
        <label>
          <input
            type="checkbox"
            className="sa-check"
            data-testid="store-import-wishlist"
            checked={options.wishlist}
            disabled={Boolean(busy)}
            onChange={event => setImportOptions({ ...options, wishlist: event.target.checked })}
          />
          Steam wishlist
        </label>
      </div>
      <label className="sa-toggle">
        <input
          type="checkbox"
          role="switch"
          className="sa-switch"
          aria-checked={autoRefresh !== false}
          data-testid="store-auto-refresh"
          checked={autoRefresh !== false}
          onChange={event => setAutoRefresh(event.target.checked)}
        />
        <span>Refresh connected accounts once a day when the launcher starts</span>
      </label>
      {note && (
        <p className={"hint sa-note" + (noteBad ? " is-bad" : "")} data-testid="store-accounts-note">
          {note}
        </p>
      )}
    </div>
  );
}

function LaunchBehaviourCard() {
  const [afterLaunch, setAfterLaunch] = useSetting("mspAfterLaunch", "none");
  const [afterClose, setAfterClose] = useSetting("mspAfterClose", "restore");
  const [openOnStartup, setOpenOnStartup] = useSetting("openOnStartup", false);
  const [startMinimized, setStartMinimized] = useSetting("startMinimized", false);
  return (
    <div className="card" data-testid="launch-behaviour-card">
      <h2 className="card-title">Launch behaviour</h2>
      <label className="row set-row">
        <span>
          <strong>When a game starts</strong>
          <span className="hint">What the launcher window does while you play.</span>
        </span>
        <Select
          data-testid="set-after-launch"
          value={afterLaunch}
          onChange={event => setAfterLaunch(event.target.value)}
        >
          <option value="none">Stay open</option>
          <option value="minimize">Minimize</option>
          <option value="hide">Hide to tray</option>
        </Select>
      </label>
      <label className="row set-row">
        <span>
          <strong>When a game closes</strong>
          <span className="hint">Bring the launcher back automatically.</span>
        </span>
        <Select
          data-testid="set-after-close"
          value={afterClose}
          onChange={event => setAfterClose(event.target.value)}
        >
          <option value="restore">Restore the window</option>
          <option value="none">Do nothing</option>
        </Select>
      </label>
      <label className="row">
        <input
          type="checkbox"
          data-testid="set-open-on-startup"
          checked={Boolean(openOnStartup)}
          onChange={event => setOpenOnStartup(event.target.checked)}
        />
        <span>
          <strong>Start MySweetLauncher when I sign in</strong>
          <span className="hint">Registered as a login item with your desktop session.</span>
        </span>
      </label>
      <label className="row">
        <input
          type="checkbox"
          data-testid="set-start-minimized"
          checked={Boolean(startMinimized)}
          disabled={!openOnStartup}
          onChange={event => setStartMinimized(event.target.checked)}
        />
        <span>
          <strong>Start minimized</strong>
          <span className="hint">Only applies when it starts with the session.</span>
        </span>
      </label>
    </div>
  );
}

function MotionCard() {
  const [reduceEffects, setReduceEffects] = useSetting("mspReduceEffects", false);
  return (
    <section className="card" data-testid="motion-card">
      <h2 className="card-title">Motion</h2>
      <label className="row">
        <input
          type="checkbox"
          data-testid="set-reduce-motion"
          checked={Boolean(reduceEffects)}
          onChange={event => setReduceEffects(event.target.checked)}
        />
        <span>
          <strong>Reduce effects</strong>
          <span className="hint">Turns off hover lifts, fades and page animations. Your system’s reduce-motion setting is always respected.</span>
        </span>
      </label>
    </section>
  );
}

const COLLECTION_CYCLE_PRESETS = [
  [15, "15 seconds"],
  [30, "30 seconds"],
  [60, "1 minute"],
  [120, "2 minutes"],
  [150, "2.5 minutes"],
  [300, "5 minutes"],
];

function CollectionArtCard() {
  const [cycleOn, setCycleOn] = useSetting("mspCollectionCycle", true);
  const [seconds, setSeconds] = useSetting("mspCollectionCycleSec", COLLECTION_CYCLE_DEFAULT_SEC);
  const enabled = cycleOn !== false;
  const current = Number(seconds) || COLLECTION_CYCLE_DEFAULT_SEC;
  const presets = COLLECTION_CYCLE_PRESETS.some(([value]) => value === current)
    ? COLLECTION_CYCLE_PRESETS
    : [...COLLECTION_CYCLE_PRESETS, [current, `${current} seconds`]];
  return (
    <section className="card" data-testid="collection-art-card">
      <h2 className="card-title">Collection artwork</h2>
      <label className="row">
        <input
          type="checkbox"
          data-testid="set-collection-cycle"
          checked={enabled}
          onChange={event => setCycleOn(event.target.checked)}
        />
        <span>
          <strong>Cycle collection artwork</strong>
          <span className="hint">
            Collection cards and the collection header rotate through their games. Turn off to keep the first game’s
            artwork still.
          </span>
        </span>
      </label>
      <label className={"row set-row" + (enabled ? "" : " is-off")}>
        <span>
          <strong>Change every</strong>
          <span className="hint">How long each artwork stays before moving to the next game.</span>
        </span>
        <Select
          data-testid="set-collection-cycle-sec"
          value={String(current)}
          disabled={!enabled}
          onChange={event => setSeconds(Number(event.target.value))}
        >
          {presets.map(([value, label]) => (
            <option key={value} value={String(value)}>
              {label}
            </option>
          ))}
        </Select>
      </label>
    </section>
  );
}

function ArtworkCard() {
  const [autoWebArt, setAutoWebArt] = useSetting("mspAutoWebArt", true);
  return (
    <section className="card" data-testid="artwork-card">
      <h2 className="card-title">Library artwork</h2>
      <label className="row">
        <input
          type="checkbox"
          data-testid="set-auto-web-art"
          checked={autoWebArt !== false}
          onChange={event => setAutoWebArt(event.target.checked)}
        />
        <span>
          <strong>Fetch missing covers from web image search</strong>
          <span className="hint">
            When no official source has a cover, searches from this PC and takes the best match. Only runs for entries
            still missing a cover, and retries a miss after a week.
          </span>
        </span>
      </label>
    </section>
  );
}

function OverlayCard() {
  const [enabled, setEnabled] = useSetting("mspOverlayHotkeyEnabled", true);
  const [hotkey, setHotkey] = useSetting("mspOverlayHotkey", DEFAULT_OVERLAY_HOTKEY);
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState("");
  const [state, setState] = useState(null); // main's registration result: { accelerator, enabled, ok, error }
  const isMac = isMacPlatform(window.electron?.msp?.overlay?.platform);
  const current = hotkey || DEFAULT_OVERLAY_HOTKEY;
  // what main actually armed (a hand-edited unsafe value falls back to the default there)
  const shown = state && state.accelerator ? state.accelerator : current;
  const off = enabled === false;

  useEffect(() => {
    let alive = true;
    const read = () =>
      Promise.resolve(window.electron?.msp?.overlay?.hotkeyState?.())
        .then(result => {
          if (alive && result && typeof result === "object") setState(result);
        })
        .catch(() => {});
    read();
    const unsubscribe = window.electron?.onSettingsChanged?.((_event, settings) => {
      if (settings && ("mspOverlayHotkey" in settings || "mspOverlayHotkeyEnabled" in settings)) read();
    });
    return () => {
      alive = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [current, enabled]);

  // recording ends when the switch is turned off or the user clicks elsewhere
  useEffect(() => {
    if (off) setRecording(false);
  }, [off]);
  useEffect(() => {
    if (!recording) return undefined;
    const onDown = event => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest(".set-hotkey-group")) return;
      setRecording(false);
      setNote("");
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [recording]);

  // while recording, the next key combo (with a modifier or a function key) becomes the shortcut
  useEffect(() => {
    if (!recording) return undefined;
    const onKey = event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      if (event.key === "Escape" && bare) {
        setRecording(false);
        setNote("");
        return;
      }
      const accelerator = acceleratorFromEvent(event, isMac);
      if (!accelerator) {
        setNote(
          isMac
            ? "Press a modifier (Cmd, Option or Shift) together with a key, or a function key."
            : "Press a modifier (Ctrl, Alt or Shift) together with a key, or a function key."
        );
        return;
      }
      setHotkey(accelerator);
      setRecording(false);
      setNote("");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, isMac, setHotkey]);

  const armed = Boolean(!off && state && state.enabled && state.accelerator === current);
  const registrationError = armed && state.ok === false ? state.error || "That shortcut could not be registered." : "";
  const tone = registrationError || note ? " is-bad" : "";
  // positive status only names what main really armed for the chord the user picked
  let status = "";
  if (armed && !recording && state.ok !== false) {
    status = state.backend === "hyprland" ? "Active in Hyprland, works in fullscreen games" : "Active";
  }

  return (
    <section className="card" data-testid="overlay-card">
      <h2 className="card-title">Overlay</h2>
      <label className="row">
        <input
          type="checkbox"
          data-testid="set-overlay-hotkey-enabled"
          checked={!off}
          onChange={event => setEnabled(event.target.checked)}
        />
        <span>
          <strong>Enable the overlay shortcut</strong>
          <span className="hint">
            A global shortcut that opens the launcher overlay menu from any game. The tray menu also opens it.
          </span>
        </span>
      </label>
      <div className="row set-row">
        <span>
          <strong>Shortcut</strong>
          <span className="hint">Click, then press the keys you want. Escape cancels.</span>
        </span>
        <span className="set-hotkey-group">
          <button
            type="button"
            className={"set-hotkey-btn" + (recording ? " recording" : "")}
            data-testid="set-overlay-hotkey"
            aria-pressed={recording}
            disabled={off}
            onClick={() => {
              setNote("");
              setRecording(value => !value);
            }}
          >
            {recording ? (
              "Press keys…"
            ) : (
              <span className="set-hotkey-keys">
                {formatAccelerator(shown, isMac)
                  .split(isMac ? /\s+/ : /\+/)
                  .filter(Boolean)
                  .map((key, index) => (
                    <span key={`${key}-${index}`}>
                      {index > 0 && !isMac ? <span className="set-hotkey-plus" aria-hidden="true">+</span> : null}
                      <kbd>{key}</kbd>
                    </span>
                  ))}
              </span>
            )}
          </button>
          {!off && shown !== DEFAULT_OVERLAY_HOTKEY && !recording ? (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="set-overlay-hotkey-reset"
              onClick={() => {
                setNote("");
                setHotkey(DEFAULT_OVERLAY_HOTKEY);
              }}
            >
              Reset
            </button>
          ) : null}
        </span>
      </div>
      {registrationError || note ? (
        <p className={"set-hotkey-note" + tone} role="status">
          {registrationError || note}
        </p>
      ) : status ? (
        <p className="set-hotkey-status" data-testid="set-overlay-hotkey-status" role="status">
          <span className="set-hotkey-dot" aria-hidden="true" />
          <span>{status}</span>
        </p>
      ) : null}
    </section>
  );
}

function StartPageCard() {
  const [startPage, setStartPage] = useSetting("mspStartPage", "library");
  const valid = START_PAGES.some(([value]) => value === startPage) ? startPage : "library";
  return (
    <section className="card" data-testid="application-card">
      <h2 className="card-title">Application</h2>
      <label className="row set-row">
        <span>
          <strong>Startup page</strong>
          <span className="hint">The section that opens when MySweetLauncher starts.</span>
        </span>
        <Select data-testid="set-start-page" value={valid} onChange={event => setStartPage(event.target.value)}>
          {START_PAGES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </label>
    </section>
  );
}

function CopyPath({ value, id, label }) {
  const [state, setState] = useState("");
  useEffect(() => {
    if (!state) return undefined;
    const timer = setTimeout(() => setState(""), state === "copied" ? 1400 : 2400);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    if (!value) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  const title = state === "failed" ? "Couldn't copy — select the path and copy it manually" : `Copy ${label.toLowerCase()}`;
  const StateIcon = { failed: AlertTriangle, copied: Check }[state] || Copy;
  return (
    <button
      type="button"
      className={"kv-copy" + (state === "failed" ? " is-failed" : "")}
      aria-label={state === "failed" ? `Couldn't copy ${label} path` : `Copy ${label} path`}
      data-testid={`this-install-copy-${id}`}
      title={title}
      onClick={copy}
    >
      <StateIcon size={14} aria-hidden="true" />
    </button>
  );
}

function ThisInstallCard({ info }) {
  return (
    <section className="card" data-testid="this-install-card">
      <h2 className="card-title">This install</h2>
      <dl className="kv">
        <dt>Version</dt>
        <dd>{info?.version ?? "…"}</dd>
        <dt>Database schema</dt>
        <dd>v{info?.schemaVersion ?? "…"}</dd>
        <dt>Database</dt>
        <dd className="mono kv-path">
          <span>{info?.dbPath ?? "…"}</span>
          <CopyPath id="db" label="Database" value={info?.dbPath} />
        </dd>
        <dt>Data dir</dt>
        <dd className="mono kv-path">
          <span>{info?.dataDir ?? "…"}</span>
          <CopyPath id="data" label="Data dir" value={info?.dataDir} />
        </dd>
        <dt>User data</dt>
        <dd className="mono kv-path">
          <span>{info?.userDataDir ?? "…"}</span>
          <CopyPath id="userdata" label="User data" value={info?.userDataDir} />
        </dd>
      </dl>
    </section>
  );
}

const BACKUP_KIND_LABELS = {
  snapshot: "Daily snapshot",
  "pre-migration": "Before database upgrade",
  "pre-restore": "Before an earlier restore",
};

function formatBackupSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function BackupsCard() {
  const [state, setState] = useState({ dir: "", items: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const backups = window.electron?.msp?.backups;
    if (!backups || typeof backups.list !== "function") {
      setError("Database backups are unavailable in this window");
      setLoaded(true);
      return undefined;
    }
    Promise.resolve(backups.list())
      .then(data => {
        if (cancelled) return;
        setState(data && Array.isArray(data.items) ? data : { dir: "", items: [] });
        setLoaded(true);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err.message || String(err));
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const restore = async name => {
    const ok = window.confirm(
      `Restore the launcher database from ${name}?\n\nThis replaces your current library with that snapshot. The launcher restarts after restoring, and a safety snapshot of the current database is saved first.`
    );
    if (!ok) return;
    setBusy(name);
    setError("");
    try {
      const backups = window.electron?.msp?.backups;
      if (!backups || typeof backups.restore !== "function") {
        throw new Error("Database backups are unavailable in this window");
      }
      await backups.restore(name);
    } catch (err) {
      setError(err.message || String(err));
      setBusy("");
    }
  };
  return (
    <section className="card" data-testid="backups-card">
      <h2 className="card-title">Database backups</h2>
      <p className="card-lede">
        Automatic snapshots of your library, taken daily and before every database upgrade. Restoring restarts the
        launcher.
      </p>
      {state.dir && (
        <p className="hint backups-dir" data-testid="backups-dir">
          Stored in <span className="mono">{state.dir}</span>
        </p>
      )}
      {error && <div className="form-error" data-testid="backups-error">{error}</div>}
      {loaded && !error && !state.items.length && (
        <p className="hint" data-testid="backups-empty">No snapshots yet — one is written the next time the launcher starts.</p>
      )}
      {state.items.length > 0 && (
        <ul className="backup-list" data-testid="backups-list">
          {state.items.map(item => (
            <li key={item.name} className="backup-row" data-testid={`backup-${item.kind}-${item.name}`}>
              <span className="backup-main">
                <span className="backup-kind">{BACKUP_KIND_LABELS[item.kind] || "Snapshot"}</span>
                <span className="mono backup-name">{item.name}</span>
                <span className="backup-meta">
                  {new Date(item.mtime).toLocaleString()} · {formatBackupSize(item.size)}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                data-testid={`backup-restore-${item.name}`}
                aria-label={`Restore ${BACKUP_KIND_LABELS[item.kind] || "Snapshot"} ${new Date(item.mtime).toLocaleString()}`}
                disabled={Boolean(busy)}
                onClick={() => restore(item.name)}
              >
                {busy === item.name ? "Restoring…" : "Restore"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SettingsPage() {
  const info = useInfo();
  const [category, setCategory] = useState(() => {
    try {
      return sessionStorage.getItem("mspSettingsCategory") || "general";
    } catch {
      return "general";
    }
  });
  const openCategory = id => {
    setCategory(id);
    try {
      sessionStorage.setItem("mspSettingsCategory", id);
    } catch {
      // Remembering the category is only a convenience
    }
  };
  const active = SETTINGS_CATEGORIES.find(item => item.id === category) || SETTINGS_CATEGORIES[0];

  return (
    <article className="page page-wide set-page" data-testid="settings-page">
      <h1 className="page-title">Settings</h1>
      <div className="set-layout">
        <nav className="set-rail" aria-label="Settings categories">
          {SETTINGS_CATEGORIES.map(item => {
            const Icon = item.icon;
            const on = item.id === active.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`set-tab-${item.id}`}
                aria-current={on ? "page" : undefined}
                className={"set-tab" + (on ? " active" : "")}
                onClick={() => openCategory(item.id)}
              >
                <Icon size={16} strokeWidth={1.9} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="set-body">
          <header className="set-head">
            <h2 className="set-title">{active.label}</h2>
            <p className="set-blurb">{active.blurb}</p>
          </header>

          {active.id === "general" && (
            <div className="set-sections">
              <section className="card" data-testid="appearance-card">
                <h2 className="card-title">Appearance</h2>
                <p className="card-lede">Themes, custom colours and density — applied live, kept across restarts.</p>
                <AppearanceSection />
              </section>
              <MotionCard />
              <CollectionArtCard />
              <ArtworkCard />
              <OverlayCard />
              <StartPageCard />
            </div>
          )}

          {active.id === "launcher" && (
            <div className="set-sections">
              <StoreAccountsCard />
              <LaunchBehaviourCard />
            </div>
          )}

          {active.id === "updates" && (
            <div className="set-sections">
              <UpdatesCard />
            </div>
          )}

          {active.id === "about" && (
            <div className="set-sections">
              <SystemProfileCard />
              <ThisInstallCard info={info} />
              <BackupsCard />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
