import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, Bell, Check, ChevronDown, CircleHelp, Download, ExternalLink, Eye, EyeOff, Gamepad2, Image as ImageIcon, LayoutGrid, List, Lock, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, Trophy, Upload, X } from "lucide-react";
import { shotSrc } from "./shotSrc.mjs";
import Select from "./Select.jsx";
import SteamMatchDialog from "./SteamMatch.jsx";
import { GameIcon } from "./GameIcon.jsx";
import { mergeSteamLinks } from "./steamMatch.mjs";
import { displayName, filterAndSortAchievements, rarityLabelForPct, rarityMeta, rarityPct, rarityTitle, RARITY_FILTER_OPTIONS, matchesRarity } from "./achievementFilters.mjs";
import { progressTone } from "./statColors.mjs";
import { BandHead, SectionNav, useSectionNav } from "./SectionNav.jsx";

const api = () => window.electron?.msp?.achievements;

function filteredCountValue(state) {
  if (!state || !Array.isArray(state.items)) return 0;
  let n = 0;
  for (const item of state.items) if (item && item.filtered) n += 1;
  return n;
}

/** Stable empty list so memos keyed on `games` keep their identity while a page has no rows. */
const EMPTY_GAMES = [];

const errText = error => String((error && error.message) || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

const thousands = n => Number(n || 0).toLocaleString("en-US");

/** Rarity breakdown reads from commonest to rarest. */
const RARITY_ORDER = ["common", "uncommon", "rare", "ultra", "unknown"];
const rarityKey = label => {
  const key = String(label || "").toLowerCase();
  if (key.includes("ultra")) return "ultra";
  if (key.includes("uncommon")) return "uncommon";
  if (key.includes("rare")) return "rare";
  if (key.includes("common")) return "common";
  return "unknown";
};

function formatDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return String(value);
  }
}

function formatHours(seconds) {
  const s = Number(seconds) || 0;
  if (s <= 0) return "";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toLocaleString("en-US", { maximumFractionDigits: 1 })}h`;
}

const NOTIFY_FORM_DEFAULTS = {
  screenshots: true,
  sound: true,
  volume: 0.7,
  durationMs: 6200,
  maxStack: 4,
  corner: "bottom-right",
  completionToast: true,
  autoComplete: true,
  shotDelaySec: 0,
};

// ------------------------------------------------------------ hub helpers

const STATUS_FILTERS = [
  ["all", "All"],
  ["completed", "Completed"],
  ["progress", "In progress"],
  ["notstarted", "Not started"],
  ["nodata", "No info"],
];

const HUB_SORTS = [
  ["recent", "Recent"],
  ["progress", "Progress"],
  ["unlocked", "Unlocked"],
  ["name", "Name"],
];

/** One predicate per hub status chip; the chip counts read the same function. */
function matchesHubFilter(game, filter) {
  if (filter === "completed") return Boolean(game.completed);
  if (filter === "progress") return Boolean(game.total > 0 && game.unlocked > 0 && !game.completed);
  if (filter === "notstarted") return Boolean(game.total > 0 && !game.unlocked && !game.completed);
  if (filter === "nodata") return !game.total;
  return true;
}

const matchesHubQuery = (game, query) =>
  !query || `${game.name || ""} ${game.appid || ""} ${game.emulator || ""} ${game.emulatorLabel || ""}`.toLowerCase().includes(query);

const gameNameCompare = (a, b) => String(a.name || "").localeCompare(String(b.name || ""));

/** progress = share done first, unlocked = most unlocked first, recent = newest unlock first. */
function sortHubGames(list, sort) {
  const sorted = [...list];
  if (sort === "name") return sorted.sort(gameNameCompare);
  if (sort === "progress" || sort === "unlocked") {
    return sorted.sort((a, b) => {
      const pa = a.total > 0 ? a.unlocked / a.total : -1;
      const pb = b.total > 0 ? b.unlocked / b.total : -1;
      if (sort === "progress") {
        if (pa !== pb) return pb - pa;
        if (a.unlocked !== b.unlocked) return b.unlocked - a.unlocked;
      } else {
        if (a.unlocked !== b.unlocked) return b.unlocked - a.unlocked;
        if (pa !== pb) return pb - pa;
      }
      return gameNameCompare(a, b);
    });
  }
  // recent is purely "newest unlock first" — the old completed-first tiebreak pushed a game
  // unlocked today below anything marked complete. Games without a date sort last.
  return sorted.sort((a, b) => {
    const al = a.lastUnlockedAt || "";
    const bl = b.lastUnlockedAt || "";
    if (al !== bl) return al < bl ? 1 : -1;
    return gameNameCompare(a, b);
  });
}

/** One tracked game in the hub list. Memoised so a 4s poll that changes nothing repaints nothing. */
const HubGameRow = memo(function HubGameRow({ game }) {
  const share = game.total > 0 ? Math.min(1, game.unlocked / game.total) : 0;
  const emuLabel = game.emulatorLabel || game.emulator || "";
  // Single source for the meta line: array of parts, rendered with plain-space separators so
  // textContent / screen readers get " · ".join-style spacing without visual dots (flex gap lays it out).
  const metaParts = [
    { key: "appid", content: <span className="ach-game-appid">{game.appid ? `appid ${game.appid}` : "no appid"}</span> },
    emuLabel ? { key: "emu", content: <span className="ach-game-emu">{emuLabel}</span> } : null,
    game.playtimeSeconds ? { key: "played", content: <span>{`${formatHours(game.playtimeSeconds)} played`}</span> } : null,
    game.lastUnlockedAt ? { key: "last", content: <span>{`last unlock ${formatDate(game.lastUnlockedAt)}`}</span> } : null,
  ].filter(Boolean);
  return (
    <li
      className={"ach-game-row" + (game.completed ? " is-complete" : "") + (game.total > 0 ? "" : " is-nodata")}
      data-testid="ach-game-row"
    >
      <GameIcon gameId={game.gameId} name={game.name} hasIcon={game.icon} updatedAt={game.updatedAt} size="md" />
      <Link className="ach-game-main" to={`/library/${game.gameId}`} data-testid="ach-game-link">
        <span className="ach-game-name">
          <span className="ach-game-title">{game.name}</span>
          {game.completed && (
            <span className={`ach-badge ach-badge-${game.badge || "completed"}`} data-testid="ach-game-badge">
              {game.badge === "platinum" ? "Platinum" : "Completed"}
            </span>
          )}
        </span>
        <span className="ach-game-meta muted-text">
          {metaParts.map(({ key, content }, index) => (
            <Fragment key={key}>
              {index > 0 ? " " : null}
              {content}
            </Fragment>
          ))}
        </span>
      </Link>
      <span className="ach-game-progress" data-testid="ach-game-progress">
        {game.total > 0 ? (
          <>
            <span className="ach-bar" aria-hidden="true">
              <span className="ach-bar-fill" style={{ transform: `scaleX(${share})` }} />
            </span>
            <span className="ach-game-count" data-testid="ach-game-count">
              {game.unlocked} / {game.total}
            </span>
          </>
        ) : (
          <span className="muted-text ach-game-count" data-testid="ach-game-count">
            {game.watched ? "watched · no info yet" : "—"}
          </span>
        )}
      </span>
    </li>
  );
});

/** Achievements hub page. */
export function AchievementsPage() {
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshNote, setRefreshNote] = useState("");
  const [error, setError] = useState("");
  const [hubQuery, setHubQuery] = useState("");
  const [hubSort, setHubSort] = useState("recent");
  const [hubFilter, setHubFilter] = useState("all");
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [notifyForm, setNotifyForm] = useState(NOTIFY_FORM_DEFAULTS);
  const [notifySaving, setNotifySaving] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [gallery, setGallery] = useState({ loading: false, items: [] });
  const [galleryPreview, setGalleryPreview] = useState(null);
  const [galleryBad, setGalleryBad] = useState({});

  const lastLoadRef = useRef("");
  const loadErrRef = useRef("");
  const load = useCallback(async () => {
    try {
      const next = await api().state();
      if (loadErrRef.current) {
        const stale = loadErrRef.current;
        loadErrRef.current = "";
        setError(prev => (prev === stale ? "" : prev));
      }
      // The 4s poll mostly returns the same snapshot: skip the state update so the 800-row list
      // repaints nothing, and a transient failure never wipes the list that is already on screen.
      const key = JSON.stringify(next);
      if (key === lastLoadRef.current) {
        setState(prev => (prev.loading ? { loading: false, ...next } : prev));
        return;
      }
      lastLoadRef.current = key;
      setState({ loading: false, ...next });
    } catch (e) {
      const message = errText(e);
      loadErrRef.current = message;
      setState(prev => (prev.loading ? { loading: false, games: [], summary: { games: 0, total: 0, unlocked: 0 } } : prev));
      setError(message);
    }
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(load, 4000);
    return () => clearInterval(poll);
  }, [load]);

  const rescan = async () => {
    setBusy(true);
    setError("");
    try {
      await api().rescan();
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const refreshAll = async () => {
    setRefreshingAll(true);
    setError("");
    setRefreshNote("");
    try {
      const result = await api().refreshAll();
      setRefreshNote(`Refreshed ${result.refreshed} game${result.refreshed === 1 ? "" : "s"}${result.failed.length ? ` · ${result.failed.length} failed` : ""}`);
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setRefreshingAll(false);
    }
  };

  const summary = state.summary || { games: 0, total: 0, unlocked: 0 };
  const stats = state.stats || null;
  const games = state.games || EMPTY_GAMES;
  const shotsOn = state.settings ? state.settings.screenshots !== false : true;

  const toggleShots = async () => {
    try {
      await api().setScreenshots(!shotsOn);
      await load();
    } catch (e) {
      setError(errText(e));
    }
  };

  const autoRefreshForcedOff = Boolean(state.autoRefreshDisabled);
  const autoRefreshOn = autoRefreshForcedOff ? false : state.settings ? state.settings.autoRefresh !== false : true;

  const toggleAutoRefresh = async () => {
    if (autoRefreshForcedOff) return; // disabled buttons do not click; guards programmatic calls
    try {
      await api().setSettings({ autoRefresh: !autoRefreshOn });
      await load();
    } catch (e) {
      setError(errText(e));
    }
  };

  const openNotify = () => {
    const notify = { ...(state.settings || {}) };
    delete notify.autoRefresh;
    setNotifyForm({ ...NOTIFY_FORM_DEFAULTS, ...notify });
    setNotifyOpen(true);
  };

  const saveNotify = async () => {
    setNotifySaving(true);
    setError("");
    try {
      const settings = await api().setSettings(notifyForm);
      setState(prev => ({ ...prev, settings: { ...NOTIFY_FORM_DEFAULTS, ...settings } }));
      setNotifyOpen(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setNotifySaving(false);
    }
  };

  const testToast = async () => {
    try {
      await api().testToast();
    } catch (e) {
      setError(errText(e));
    }
  };

  const openGallery = async () => {
    setGalleryOpen(true);
    setGalleryBad({});
    setGalleryPreview(null);
    setGallery({ loading: true, items: [] });
    try {
      const items = await api().shots();
      setGallery({ loading: false, items: Array.isArray(items) ? items : [] });
    } catch (e) {
      setGallery({ loading: false, items: [] });
      setError(errText(e));
    }
  };

  useEffect(() => {
    if (!notifyOpen && !galleryOpen) return undefined;
    const onKey = event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (galleryPreview) setGalleryPreview(null);
      else {
        setNotifyOpen(false);
        setGalleryOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [notifyOpen, galleryOpen, galleryPreview]);

  const hubQueryText = hubQuery.trim().toLowerCase();
  const filteredGames = sortHubGames(
    games.filter(game => matchesHubQuery(game, hubQueryText) && matchesHubFilter(game, hubFilter)),
    hubSort
  );
  // Chip counts follow the search box (not the status chip): a search that matches nothing reads
  // 0 everywhere instead of showing a stale 60 next to "0 of 816 games".
  const statusCounts = useMemo(() => {
    const pool = games.filter(game => matchesHubQuery(game, hubQueryText));
    const counts = {};
    for (const [value] of STATUS_FILTERS) {
      counts[value] = value === "all" ? pool.length : pool.filter(game => matchesHubFilter(game, value)).length;
    }
    return counts;
  }, [games, hubQueryText]);
  const recentUnlocks = state.recent || [];
  const scores = stats && stats.scores ? stats.scores : null;
  const trackedPct = summary.total > 0 ? (summary.unlocked / summary.total) * 100 : 0;
  const rarityRows = stats && stats.rarity
    ? [...stats.rarity].sort((a, b) => RARITY_ORDER.indexOf(rarityKey(a.label)) - RARITY_ORDER.indexOf(rarityKey(b.label)))
    : [];
  const scoreRows = [];
  if (scores && scores.collectionPossible > 0) {
    scoreRows.push({ id: "collection", label: "Collection", earned: scores.collection, possible: scores.collectionPossible, testid: "ach-scores-collection" });
  }
  if (scores && scores.prestigePossible > 0) {
    scoreRows.push({ id: "prestige", label: "Prestige", earned: scores.prestige, possible: scores.prestigePossible, testid: "ach-scores-prestige" });
  }

  // Bands only exist when they have something to say — the jump strip follows.
  const sections = useMemo(() => {
    const list = [["summary", "Summary"]];
    if (recentUnlocks.length > 0) list.push(["recent", "Recent"]);
    if (stats) list.push(["breakdown", "Breakdown"]);
    if (games.length > 0) list.push(["games", "Games"]);
    return list;
  }, [recentUnlocks.length, stats, games.length]);
  const hasSections = !state.loading && games.length > 0;
  const panelRef = useRef(null);
  const { section, jumpTo } = useSectionNav({ sections, idPrefix: "ach-sec-", enabled: hasSections, rootRef: panelRef });

  // Clearing from the empty state returns to the Games band: the collapsed page may have clamped
  // the scroll somewhere above it, and the list is about to grow back under the reader.
  const clearHubFilters = (returnToGames = false) => {
    setHubQuery("");
    setHubFilter("all");
    if (returnToGames) requestAnimationFrame(() => requestAnimationFrame(() => jumpTo("games")));
  };
  const hubFiltered = Boolean(hubQuery.trim()) || hubFilter !== "all";

  return (
    <article className="page page-wide ach-page" data-testid="achievements-page">
      <div className="ach-head">
        <h1 className="page-title">Achievements</h1>
        <p className="page-lede">
          Local tracking and Playnite imports in one place, with Steam achievement info fetched on request and no API key needed.
        </p>
      </div>

      {error && (
        <div className="dl-error dl-error-block" data-testid="ach-error">
          {error}
        </div>
      )}

      {state.loading && (
        <div className="ach-skel" data-testid="ach-hub-loading" role="status" aria-label="Loading achievements">
          <span className="ach-skel-hero" />
          <span className="ach-skel-row" />
          <span className="ach-skel-row" />
          <span className="ach-skel-row" />
        </div>
      )}

      {!state.loading && games.length === 0 && (
        <div className="card disc-state" data-testid="ach-empty">
          <span className="disc-state-ico">
            <Trophy size={21} aria-hidden="true" />
          </span>
          <h2 className="card-title">No tracked games yet</h2>
          <p className="muted-text">
            Add your DRM-free games to the library with their executable path, import your Playnite Achievements data, or add
            achievements manually from any game's Achievements tab.
          </p>
        </div>
      )}

      {hasSections && (
        <div className="ach-panel" ref={panelRef}>
          <SectionNav sections={sections} active={section} onJump={jumpTo} label="Achievements sections" testid="ach-secnav" />

          <section className="card ach-hero" id="ach-sec-summary" data-testid="ach-summary">
            <div className="ach-hero-lead">
              <span className="ach-hero-label">Achievements unlocked</span>
              <div className="ach-hero-number">
                <strong className="ach-hero-total" data-testid="ach-summary-unlocked">
                  {thousands(summary.unlocked)}
                </strong>
                {summary.total > 0 && <span className="ach-hero-of">of {thousands(summary.total)} tracked</span>}
                {summary.total > 0 && <span className="ach-hero-pct-big">{trackedPct.toFixed(1)}%</span>}
              </div>
              <div
                className="ach-hero-bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(trackedPct)}
                aria-label="Share of tracked achievements unlocked"
              >
                <i style={{ transform: `scaleX(${Math.min(1, trackedPct / 100)})` }} />
              </div>
              <p className="ach-hero-legend">
                <b>{trackedPct.toFixed(1)}%</b> unlocked
                <span className="ach-dotsep" aria-hidden="true">·</span>
                {thousands(summary.games)} {summary.games === 1 ? "game" : "games"}
              </p>
            </div>
            <div className="ach-hero-facts">
              {stats && (
                <div className="ach-fact">
                  <span className="ach-fact-label">Completed games</span>
                  <strong className="ach-fact-value" data-testid="ach-scores-completed">
                    {thousands(stats.completedGames)}
                  </strong>
                  <span className="ach-fact-sub">
                    {summary.games > 0 ? `${((stats.completedGames / summary.games) * 100).toFixed(0)}% of tracked games` : "no games yet"}
                  </span>
                </div>
              )}
              {stats && (
                <div className="ach-fact">
                  <span className="ach-fact-label">Games with unlocks</span>
                  <strong className="ach-fact-value" data-testid="ach-summary-games-played">
                    {thousands(stats.gamesPlayed)}
                  </strong>
                  <span className="ach-fact-sub">
                    {summary.games > 0 ? `${((stats.gamesPlayed / summary.games) * 100).toFixed(0)}% of tracked games` : "no games yet"}
                  </span>
                </div>
              )}
              {stats && stats.pointsTotal > 0 && (
                <div className="ach-fact">
                  <span className="ach-fact-label">Points</span>
                  <strong className="ach-fact-value" data-testid="ach-summary-points">
                    {thousands(stats.pointsEarned)}
                    <small> / {thousands(stats.pointsTotal)}</small>
                  </strong>
                  <span className="ach-fact-sub">{((stats.pointsEarned / stats.pointsTotal) * 100).toFixed(1)}% earned</span>
                </div>
              )}
              {stats && stats.capstonesTotal > 0 && (
                <div className="ach-fact">
                  <span className="ach-fact-label">Capstones</span>
                  <strong className="ach-fact-value" data-testid="ach-summary-capstones">
                    {thousands(stats.capstonesUnlocked)}
                    <small> / {thousands(stats.capstonesTotal)}</small>
                  </strong>
                  <span className="ach-fact-sub">final achievements</span>
                </div>
              )}
            </div>
            <div className="ach-track">
              <div className="ach-track-group">
                <span
                  className={"ach-watcher-pill" + (state.watcher?.running ? " is-on" : "")}
                  data-testid="ach-watcher"
                  title="Checks your running games for new unlocks"
                >
                  <i aria-hidden="true" /> Watcher {state.watcher?.running ? "running" : "stopped"}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={shotsOn}
                  className={"ach-flag ach-flag-sm" + (shotsOn ? " on" : "")}
                  data-testid="ach-shots-toggle"
                  title="Capture the screen when an achievement unlocks"
                  onClick={toggleShots}
                >
                  <span className="ach-flag-dot" aria-hidden="true" /> Unlock screenshots
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoRefreshOn}
                  className={"ach-flag ach-flag-sm" + (autoRefreshOn ? " on" : "")}
                  data-testid="ach-autorefresh-toggle"
                  disabled={autoRefreshForcedOff}
                  aria-label={autoRefreshForcedOff ? "Auto-fetch (disabled by MSP_DISABLE_AUTO_ACH)" : "Auto-fetch"}
                  title={
                    autoRefreshForcedOff
                      ? "Auto-fetch is disabled by MSP_DISABLE_AUTO_ACH"
                      : "Fetch missing Steam achievement info in the background"
                  }
                  onClick={toggleAutoRefresh}
                >
                  <span className="ach-flag-dot" aria-hidden="true" /> Auto-fetch
                </button>
              </div>
              <div className="ach-track-group ach-track-actions">
                <button type="button" className="btn btn-sm" data-testid="ach-notify-open" onClick={openNotify}>
                  <Bell size={13} aria-hidden="true" /> Notifications
                </button>
                <button type="button" className="btn btn-sm" data-testid="ach-gallery-open" onClick={openGallery}>
                  <ImageIcon size={13} aria-hidden="true" /> Screenshots
                </button>
                <button type="button" className="btn btn-sm" data-testid="ach-rescan" disabled={busy} onClick={rescan}>
                  {busy ? "Scanning…" : "Rescan now"}
                </button>
                <button type="button" className="btn btn-sm btn-primary" data-testid="ach-refresh-all" disabled={refreshingAll} onClick={refreshAll}>
                  {refreshingAll ? "Refreshing…" : "Refresh all"}
                </button>
              </div>
            </div>
          </section>

          {refreshNote && (
            <p className="ach-note" data-testid="ach-refresh-note">
              {refreshNote}
            </p>
          )}

          {recentUnlocks.length > 0 && (
            <section className="ach-sec" id="ach-sec-recent" data-testid="ach-recent">
              <BandHead title="Recent unlocks" desc="The newest achievements across every tracked game." meta={`${recentUnlocks.length} latest`} />
              <div className="ach-recent-list">
                  {recentUnlocks.map((item, index) => {
                    const rarity = rarityMeta({ rarity: item.rarity, rarityLabel: item.rarityLabel });
                    const showRarityBadge = rarity.tone === "rare" || rarity.tone === "ultra";
                    return (
                      <Link
                        className="ach-recent-item"
                        key={`${item.gameId}:${item.apiName}`}
                        to={`/library/${item.gameId}`}
                        data-testid="ach-recent-item"
                        data-tone={rarity.label ? rarity.tone : undefined}
                        title={rarity.label ? rarityTitle(rarity) : undefined}
                        style={{ "--i": Math.min(index, 9) }}
                      >
                        {item.icon ? <img src={item.icon} alt="" loading="lazy" /> : <span className="ach-recent-fallback" aria-hidden="true">★</span>}
                        <span className="ach-recent-text">
                          <span className="ach-recent-title-row">
                            <strong title={item.name}>{item.name}</strong>
                            {showRarityBadge ? <span className="ach-recent-tone" data-tone={rarity.tone}>{rarity.label}</span> : null}
                          </span>
                          <span className="muted-text ach-recent-meta" title={`${item.gameName} · ${formatDate(item.unlockedAt)}`}>
                            <span className="ach-recent-game">{item.gameName}</span>{" "}
                            <span className="ach-recent-date">{formatDate(item.unlockedAt)}</span>
                          </span>
                        </span>
                      </Link>
                    );
                  })}
              </div>
            </section>
          )}

          {stats && (
            <section className="ach-sec" id="ach-sec-breakdown" data-testid="ach-breakdown">
              <BandHead title="Breakdown" desc="Rarity tiers and the scores they add up to." />
              <div className="card ach-break-card">
                <section className="ach-break-col ach-rarity-card" data-testid="ach-rarity">
                  <div className="pt-card-head">
                    <h3 className="card-title">Rarity</h3>
                    <span className="pt-card-sub">unlocked of tracked, per tier</span>
                  </div>
                  {rarityRows.length > 0 ? (
                    <ul className="ach-rarity-list">
                      {rarityRows.map(rarity => {
                        const share = rarity.total > 0 ? Math.min(1, rarity.unlocked / rarity.total) : 0;
                        return (
                          <li className="ach-rarity-row" key={rarity.label} data-testid="ach-rarity-item" data-tone={rarityKey(rarity.label)}>
                            <span className="ach-rarity-label">{String(rarity.label).replace(/([a-z])([A-Z])/g, "$1 $2")}</span>
                            <span className="ach-rarity-bar" aria-hidden="true">
                              <i style={{ transform: `scaleX(${share})` }} />
                            </span>
                            <span className="ach-rarity-pct">{(share * 100).toFixed(1)}%</span>
                            <span className="ach-rarity-count">
                              {thousands(rarity.unlocked)} / {thousands(rarity.total)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="muted-text pt-empty-line">No rarity tiers yet.</p>
                  )}
                </section>
                <section className="ach-break-col ach-scores" data-testid="ach-scores">
                  <div className="pt-card-head">
                    <h3 className="card-title">Scores</h3>
                    <span className="pt-card-sub">weighted by rarity</span>
                  </div>
                  {scoreRows.length > 0 ? (
                    <ul className="ach-score-list">
                      {scoreRows.map(row => {
                        const share = row.possible > 0 ? Math.min(1, row.earned / row.possible) : 0;
                        return (
                          <li className="ach-score-item" key={row.id}>
                            <div className="ach-score-head">
                              <span className="ach-score-label">{row.label}</span>
                              <span className="ach-score-value" data-testid={row.testid}>
                                {thousands(row.earned)}
                                <small> / {thousands(row.possible)}</small>
                              </span>
                            </div>
                            <div className="ach-score-track" aria-hidden="true">
                              <i style={{ transform: `scaleX(${share})` }} />
                            </div>
                            <div className="ach-score-foot">
                              <span className="ach-score-pct">{(share * 100).toFixed(1)}% earned</span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="muted-text pt-empty-line">Scores appear once achievements carry rarity.</p>
                  )}
                </section>
              </div>
            </section>
          )}

          <section className="ach-sec" id="ach-sec-games" data-testid="ach-games">
            <BandHead title="Games" desc="Every tracked game and how far you've got in it." />
            <div className="ach-hub-tools" data-testid="ach-hub-tools">
              <label className="ach-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  placeholder="Search games"
                  aria-label="Search tracked games"
                  data-testid="ach-hub-search"
                  value={hubQuery}
                  onChange={event => setHubQuery(event.target.value)}
                />
              </label>
              <div className="ach-chips" role="group" aria-label="Show games" data-testid="ach-hub-filter">
                {STATUS_FILTERS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={"ach-chip" + (hubFilter === value ? " on" : "")}
                    aria-pressed={hubFilter === value}
                    data-testid={`ach-hub-filter-${value}`}
                    onClick={() => setHubFilter(value)}
                  >
                    {label} <span className="ach-chip-n">{thousands(statusCounts[value] || 0)}</span>
                  </button>
                ))}
              </div>
              <label className="ach-hub-select">
                <span className="muted-text">Sort</span>
                <Select data-testid="ach-hub-sort" value={hubSort} onChange={event => setHubSort(event.target.value)}>
                  {HUB_SORTS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
              <span className="ach-hub-count muted-text" data-testid="ach-hub-count">
                {filteredGames.length} of {games.length} game{games.length === 1 ? "" : "s"}
              </span>
              {hubFiltered && filteredGames.length > 0 && (
                <button type="button" className="ach-clear" data-testid="ach-hub-clear" onClick={() => clearHubFilters()}>
                  Clear
                </button>
              )}
            </div>
            <ul className="ach-game-list" data-testid="ach-game-list">
              {filteredGames.map(game => (
                <HubGameRow key={game.gameId} game={game} />
              ))}
            </ul>
            {filteredGames.length === 0 && (
              <div className="ach-empty-block" data-testid="ach-hub-empty">
                <p className="muted-text">No tracked games match these filters.</p>
                <button type="button" className="btn btn-sm" data-testid="ach-hub-empty-clear" onClick={() => clearHubFilters(true)}>
                  Clear filters
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {notifyOpen && createPortal(
        <div
          className="modal-backdrop ach-notify-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) setNotifyOpen(false);
          }}
        >
          <div className="modal ach-modal ach-notify-modal" role="dialog" aria-modal="true" aria-labelledby="ach-notify-title" data-testid="ach-notify-modal">
            <header className="modal-head">
              <h2 id="ach-notify-title">Achievement notifications</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setNotifyOpen(false)}>
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            <div className="ach-form-body">
              <h3 className="ach-nm-sec">Alerts</h3>
              <div className="ach-form-flags">
                <button type="button" role="switch" aria-checked={notifyForm.sound} className={"ach-flag" + (notifyForm.sound ? " on" : "")} data-testid="ach-set-sound" onClick={() => setNotifyForm(v => ({ ...v, sound: !v.sound }))}>
                  <span className="ach-flag-dot" aria-hidden="true" /> Chime on unlock
                </button>
                <button type="button" role="switch" aria-checked={notifyForm.screenshots} className={"ach-flag" + (notifyForm.screenshots ? " on" : "")} data-testid="ach-set-screenshots" onClick={() => setNotifyForm(v => ({ ...v, screenshots: !v.screenshots }))}>
                  <span className="ach-flag-dot" aria-hidden="true" /> Unlock screenshots
                </button>
                <button type="button" role="switch" aria-checked={notifyForm.completionToast} className={"ach-flag" + (notifyForm.completionToast ? " on" : "")} data-testid="ach-set-completion" onClick={() => setNotifyForm(v => ({ ...v, completionToast: !v.completionToast }))}>
                  <span className="ach-flag-dot" aria-hidden="true" /> Game completed toast
                </button>
                <button type="button" role="switch" aria-checked={notifyForm.autoComplete} className={"ach-flag" + (notifyForm.autoComplete ? " on" : "")} data-testid="ach-set-autocomplete" onClick={() => setNotifyForm(v => ({ ...v, autoComplete: !v.autoComplete }))}>
                  <span className="ach-flag-dot" aria-hidden="true" /> Mark completed in library
                </button>
              </div>
              <h3 className="ach-nm-sec">Toast timing and position</h3>
              <div className="ach-form-trio">
                <label className="field">
                  <span>Duration (seconds)</span>
                  <input type="number" min="2" max="20" step="0.5" data-testid="ach-set-duration" value={Math.round((notifyForm.durationMs / 1000) * 10) / 10} onChange={event => setNotifyForm(v => ({ ...v, durationMs: Math.max(2000, Math.min(20000, Number(event.target.value) * 1000 || 6200)) }))} />
                </label>
                <label className="field">
                  <span>Max stacked</span>
                  <input type="number" min="1" max="5" step="1" data-testid="ach-set-stack" value={notifyForm.maxStack} onChange={event => setNotifyForm(v => ({ ...v, maxStack: Math.max(1, Math.min(5, Number(event.target.value) || 4)) }))} />
                </label>
                <label className="field">
                  <span>Screenshot delay (s)</span>
                  <input type="number" min="0" max="15" step="0.5" data-testid="ach-set-shot-delay" value={notifyForm.shotDelaySec} onChange={event => setNotifyForm(v => ({ ...v, shotDelaySec: Math.max(0, Math.min(15, Number(event.target.value) || 0)) }))} />
                </label>
              </div>
              <div className="ach-nm-bottom">
                <label className="field field-wide">
                  <span className="ach-vol-head">
                    <span>Volume</span>
                    <b>{Math.round((Number(notifyForm.volume) || 0) * 100)}%</b>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    data-testid="ach-set-volume"
                    value={notifyForm.volume}
                    onChange={event => setNotifyForm(v => ({ ...v, volume: Number(event.target.value) }))}
                  />
                </label>
                <label className="field">
                  <span>Position</span>
                  <Select data-testid="ach-set-corner" value={notifyForm.corner} onChange={event => setNotifyForm(v => ({ ...v, corner: event.target.value }))}>
                    <option value="bottom-right">Bottom right</option>
                    <option value="bottom-left">Bottom left</option>
                    <option value="bottom-center">Bottom center</option>
                    <option value="top-right">Top right</option>
                    <option value="top-left">Top left</option>
                  </Select>
                </label>
              </div>
            </div>
            <footer className="modal-foot">
              <button type="button" className="btn" data-testid="ach-test-toast" onClick={testToast}>
                Test toast
              </button>
              <span className="ach-foot-spacer" />
              <button type="button" className="btn" onClick={() => setNotifyOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" data-testid="ach-set-save" disabled={notifySaving} onClick={saveNotify}>
                {notifySaving ? "Saving…" : "Save"}
              </button>
            </footer>
          </div>
        </div>,
        document.body
      )}

      {galleryOpen && createPortal(
        <div
          className="modal-backdrop ach-gallery-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setGalleryOpen(false);
              setGalleryPreview(null);
            }
          }}
        >
          <div className="modal ach-modal ach-gallery-modal" role="dialog" aria-modal="true" aria-labelledby="ach-gallery-title" data-testid="ach-gallery">
            <header className="modal-head">
              <h2 id="ach-gallery-title">Unlock screenshots</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => { setGalleryOpen(false); setGalleryPreview(null); }}>
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            <div className="ach-gallery-body">
              {gallery.loading && <p className="muted-text">Loading screenshots…</p>}
              {!gallery.loading && gallery.items.length === 0 && (
                <p className="muted-text">No unlock screenshots yet. Turn on Unlock screenshots and unlock an achievement while playing.</p>
              )}
              <div className="ach-gallery-grid">
                {gallery.items.map(item => {
                  const key = `${item.gameId}:${item.apiName}:${item.unlockedAt}`;
                  const failed = !item.screenshot || Boolean(galleryBad[key]);
                  return (
                    <button
                      type="button"
                      className="ach-gallery-item"
                      key={key}
                      data-testid="ach-gallery-item"
                      aria-disabled={failed || undefined}
                      onClick={() => {
                        if (!failed) setGalleryPreview(item);
                      }}
                    >
                      <span className="ach-gallery-thumb" aria-hidden="true">
                        {failed ? (
                          <Trophy size={24} strokeWidth={1.6} />
                        ) : (
                          <img
                            src={shotSrc(item.screenshot)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={() => setGalleryBad(prev => (prev[key] ? prev : { ...prev, [key]: true }))}
                          />
                        )}
                      </span>
                      <span className="ach-gallery-cap">
                        <strong>{item.name}</strong>
                        <small>{item.gameName} · {formatDate(item.unlockedAt)}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          {galleryPreview && (
            <figure
              className="ach-shot-frame ach-gallery-preview"
              role="dialog"
              aria-modal="true"
              aria-label={`Unlock screenshot: ${galleryPreview.name}`}
              data-testid="ach-gallery-preview"
              onMouseDown={event => event.stopPropagation()}
            >
              <LightboxShot key={galleryPreview.screenshot} path={galleryPreview.screenshot} />
              <figcaption className="ach-shot-cap">
                {galleryPreview.icon ? <img className="ach-shot-ach" src={galleryPreview.icon} alt="" /> : null}
                <div className="ach-shot-cap-text">
                  <strong>{galleryPreview.name}</strong>
                  <span>{galleryPreview.gameName} · {formatDate(galleryPreview.unlockedAt)}</span>
                </div>
                <button type="button" className="icon-btn ach-shot-close" aria-label="Close preview" onClick={() => setGalleryPreview(null)}>
                  ×
                </button>
              </figcaption>
            </figure>
          )}
        </div>,
        document.body
      )}
    </article>
  );
}

// ------------------------------------------------------------ manual edit modal

const TROPHY_TYPES = ["bronze", "silver", "gold", "platinum"];
const RARITY_LABELS = ["Common", "Uncommon", "Rare", "UltraRare"];
const CATEGORY_TYPES = ["Base", "DLC", "Singleplayer", "Stackable", "Missable"];

function modalForm(item) {
  return {
    apiName: item?.apiName || "",
    name: item?.name || "",
    description: item?.description || "",
    category: item?.category && item.category.toLowerCase() !== "default" ? item.category : "",
    categoryType: item?.categoryType && !["base", "default"].includes(item.categoryType.toLowerCase()) ? item.categoryType : "",
    trophyType: item?.trophyType || "",
    rarityLabel: item?.rarityLabel || "",
    rarity: item?.rarity ?? "",
    points: item?.points ?? "",
    progressNum: item?.progressNum ?? 0,
    progressDenom: item?.progressDenom ?? 0,
    progressMax: item?.progressMax ?? 0,
    notes: item?.notes || "",
    iconLocked: item?.iconLocked || "",
    iconUnlocked: item?.iconUnlocked || "",
    hidden: Boolean(item?.hidden),
    isCapstone: Boolean(item?.isCapstone),
    filtered: Boolean(item?.filtered),
    unlocked: Boolean(item?.unlockedAt),
  };
}

function AchievementModal({ initial, saving, error, onSave, onClose }) {
  const editing = Boolean(initial);
  const [form, setForm] = useState(() => modalForm(initial));
  let footHint = "Added to this game only";
  if (!form.name.trim()) footHint = "Enter a name to save";
  else if (editing) footHint = "Applies to this game only";
  const [tierTouched, setTierTouched] = useState(false);
  const nameRef = useRef(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const set = (key, value) => setForm(prev => ({ ...prev, [key]: value }));
  const flag = key => setForm(prev => ({ ...prev, [key]: !prev[key] }));
  const submit = event => {
    event.preventDefault();
    if (!form.name.trim()) return;
    const payload = { ...form };
    if (!editing) delete payload.apiName;
    onSave(payload);
  };

  return (
    <div
      className="modal-backdrop ach-modal-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal ach-modal" role="dialog" aria-modal="true" aria-labelledby="ach-modal-title" data-testid="ach-modal">
        <header className="modal-head">
          <h2 id="ach-modal-title">{editing ? "Edit achievement" : "Add achievement"}</h2>
          <button type="button" className="icon-btn ach-modal-close" aria-label="Close" data-testid="achf-close" onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        <form className="ach-form" onSubmit={submit}>
          <div className="ach-form-body">
            <label className="field field-wide">
              <span>Name <span className="ach-field-opt">(required)</span></span>
              <input ref={nameRef} data-testid="achf-name" maxLength={200} spellCheck={false} value={form.name} onChange={event => set("name", event.target.value)} />
            </label>
            <label className="field field-wide">
              <span>Description</span>
              <textarea rows={2} maxLength={600} data-testid="achf-description" value={form.description} onChange={event => set("description", event.target.value)} />
            </label>
            <label className="field field-wide">
              <span>Notes <span className="ach-field-opt">(only visible to you)</span></span>
              <textarea rows={2} maxLength={600} data-testid="achf-notes" placeholder="Personal notes" value={form.notes} onChange={event => set("notes", event.target.value)} />
            </label>
            <h3 className="ach-form-sec">Classification</h3>
            <label className="field">
              <span>Category</span>
              <input list="ach-category-list" data-testid="achf-category" maxLength={80} spellCheck={false} placeholder="e.g. Base" value={form.category} onChange={event => set("category", event.target.value)} />
            </label>
            <label className="field">
              <span>Category type <span className="ach-field-opt">(optional)</span></span>
              <input list="ach-category-type-list" data-testid="achf-category-type" maxLength={40} spellCheck={false} placeholder="e.g. DLC" value={form.categoryType} onChange={event => set("categoryType", event.target.value)} />
            </label>
            <datalist id="ach-category-list">
              {[...new Set([...(initial?._categories || []), ...CATEGORY_TYPES])].map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <datalist id="ach-category-type-list">
              {CATEGORY_TYPES.map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label className="field">
              <span>Trophy</span>
              <Select data-testid="achf-trophy" value={form.trophyType} onChange={event => set("trophyType", event.target.value)}>
                <option value="">None</option>
                {TROPHY_TYPES.map(t => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </label>
            <label className="field">
              <span>Rarity tier</span>
              <Select
                data-testid="achf-rarity-label"
                value={form.rarityLabel}
                onChange={event => {
                  setTierTouched(true);
                  set("rarityLabel", event.target.value);
                }}
              >
                <option value="">None</option>
                {RARITY_LABELS.map(label => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="field">
              <span>Rarity %</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                max="100"
                step="0.1"
                data-testid="achf-rarity"
                value={form.rarity}
                onChange={event => {
                  const raw = event.target.value;
                  const num = raw === "" ? null : Number(raw);
                  setForm(prev => {
                    const next = { ...prev, rarity: raw };
                    // Only overwrite the tier when it is empty or still the auto-derived value from
                    // the previous percentage, so a manual tier selection survives edits.
                    const previousAuto = prev.rarity === "" ? "" : rarityLabelForPct(Number(prev.rarity));
                    const autoTier = !tierTouched && (!prev.rarityLabel || prev.rarityLabel === previousAuto);
                    if (autoTier) {
                      if (num === null) next.rarityLabel = "";
                      else if (Number.isFinite(num)) next.rarityLabel = rarityLabelForPct(num);
                    }
                    return next;
                  });
                }}
              />
            </label>
            <label className="field">
              <span>Points</span>
              <input type="number" inputMode="numeric" min="0" step="1" data-testid="achf-points" value={form.points} onChange={event => set("points", event.target.value)} />
            </label>
            <h3 className="ach-form-sec">Progress</h3>
            <div className="ach-form-trio">
              <label className="field">
                <span>Current progress</span>
                <input type="number" inputMode="numeric" min="0" step="1" data-testid="achf-progress-num" value={form.progressNum} onChange={event => set("progressNum", event.target.value)} />
              </label>
              <label className="field">
                <span>Total steps</span>
                <input type="number" inputMode="numeric" min="0" step="1" data-testid="achf-progress-denom" value={form.progressDenom} onChange={event => set("progressDenom", event.target.value)} />
              </label>
              <label className="field">
                <span>Maximum value</span>
                <input type="number" inputMode="numeric" min="0" step="1" data-testid="achf-progress-max" value={form.progressMax} onChange={event => set("progressMax", event.target.value)} />
              </label>
            </div>
            <h3 className="ach-form-sec">Artwork and visibility</h3>
            <label className="field">
              <span>Locked icon URL</span>
              <input data-testid="achf-icon-locked" maxLength={500} spellCheck={false} value={form.iconLocked} onChange={event => set("iconLocked", event.target.value)} />
            </label>
            <label className="field">
              <span>Unlocked icon URL</span>
              <input data-testid="achf-icon-unlocked" maxLength={500} spellCheck={false} value={form.iconUnlocked} onChange={event => set("iconUnlocked", event.target.value)} />
            </label>
            <div className="ach-form-flags">
              <button type="button" role="switch" aria-checked={form.unlocked} className={"ach-flag" + (form.unlocked ? " on" : "")} data-testid="achf-unlocked" onClick={() => flag("unlocked")}>
                <span className="ach-flag-dot" aria-hidden="true" /> Unlocked
              </button>
              <button type="button" role="switch" aria-checked={form.hidden} className={"ach-flag" + (form.hidden ? " on" : "")} data-testid="achf-hidden" onClick={() => flag("hidden")}>
                <span className="ach-flag-dot" aria-hidden="true" /> Hidden until unlocked
              </button>
              <button type="button" role="switch" aria-checked={form.isCapstone} className={"ach-flag" + (form.isCapstone ? " on" : "")} data-testid="achf-capstone" onClick={() => flag("isCapstone")}>
                <span className="ach-flag-dot" aria-hidden="true" /> Capstone
              </button>
              <button type="button" role="switch" aria-checked={form.filtered} className={"ach-flag" + (form.filtered ? " on" : "")} data-testid="achf-filtered" onClick={() => flag("filtered")}>
                <span className="ach-flag-dot" aria-hidden="true" /> Hide from list
              </button>
            </div>
          </div>
          {error && (
            <p className="dl-error" data-testid="ach-modal-error">
              {error}
            </p>
          )}
          <footer className="modal-foot ach-modal-foot">
            <span className="ach-modal-foot-hint">{footHint}</span>
            <span className="ach-modal-foot-btns">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" data-testid="achf-save" disabled={saving || !form.name.trim()}>
                {saving ? "Saving…" : editing ? "Save changes" : "Add achievement"}
              </button>
            </span>
          </footer>
        </form>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ per-game block

/** Per-game achievements block for the library detail page. */
function menuPlacement(rect, width, height) {
  const x = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
  const below = window.innerHeight - rect.bottom >= height + 12;
  const y = below ? rect.bottom + 6 : Math.max(8, rect.top - height - 6);
  return { x, y };
}

/** Full-size screenshot in a lightbox; shows a clean placeholder when the file is missing or unreadable. */
function LightboxShot({ path }) {
  const [failed, setFailed] = useState(false);
  if (failed || !path) {
    return (
      <div className="ach-preview-fallback" role="img" aria-label="Screenshot unavailable">
        <Trophy size={32} aria-hidden="true" />
      </div>
    );
  }
  return <img className="ach-shot-img" src={shotSrc(path)} alt="" onError={() => setFailed(true)} />;
}


/** The emulator tracking card rendered below the detail achievement checklist. */
function emulatorCardFor(sectionEl) {
  if (!sectionEl || !sectionEl.closest) return null;
  const surface = sectionEl.closest(".ach-tab-surface") || sectionEl.parentElement;
  return surface ? surface.querySelector('[data-testid="goldberg-card"]') : null;
}

const gameDetailCache = new Map(); // gameId -> detail (bounded to 40 recent games) so reopening paints instantly

function achCachePut(gameId, detail) {
  gameDetailCache.delete(gameId); // refresh recency on update
  gameDetailCache.set(gameId, detail);
  while (gameDetailCache.size > 40) gameDetailCache.delete(gameDetailCache.keys().next().value);
}

export function GameAchievements({ gameId, onChange, onLinked, variant = "default", progressSlot = null }) {
  const isFg = variant === "fieldglass";
  const [state, setState] = useState(() => {
    const hit = gameDetailCache.get(gameId);
    return hit ? { loading: false, ...hit } : { loading: true };
  });
  const lastJsonRef = useRef(gameDetailCache.get(gameId) ? JSON.stringify(gameDetailCache.get(gameId)) : "");
  const gameIdRef = useRef(gameId);
  gameIdRef.current = gameId;
  const requestSeqRef = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const unlockedCountRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [appidInput, setAppidInput] = useState("");
  const [steamOpen, setSteamOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [rarityFilter, setRarityFilter] = useState("all");
  const [trophyFilter, setTrophyFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sortBy, setSortBy] = useState("custom");
  const [csvNote, setCsvNote] = useState("");
  const [showFiltered, setShowFiltered] = useState(false);
  const [collapsed, setCollapsed] = useState({});
  const [modal, setModal] = useState(null); // { item: null | achievement, saving, error }
  const [menu, setMenu] = useState(null); // { item, x, y }
  const [manageOpen, setManageOpen] = useState(false);
  const [hasEmuCard, setHasEmuCard] = useState(false);
  const [managePos, setManagePos] = useState({ x: 0, y: 0 });
  const manageBtnRef = useRef(null);
  const manageMenuRef = useRef(null);
  const rowMenuRef = useRef(null);
  const rowMenuTriggerRef = useRef(null);
  const sectionRootRef = useRef(null);
  const searchInputRef = useRef(null);
  const focusReqRef = useRef(0);
  const menuOpenedAtRef = useRef(0);
  const filtersRef = useRef(null);
  const [segInd, setSegInd] = useState({ x: 0, w: 0, ready: false });
  const [badShots, setBadShots] = useState({});
  const [badIcons, setBadIcons] = useState(() => new Set());
  const [fgView, setFgView] = useState("grid");
  const [fgRevealed, setFgRevealed] = useState(() => new Set());
  useEffect(() => {
    setBadIcons(new Set());
    setFgView("grid");
    setFgRevealed(new Set());
  }, [gameId]);
  const [shot, setShot] = useState(null); // achievement whose unlock screenshot is open

  const load = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const forGame = gameId;
    try {
      const detail = await api().game(forGame);
      if (gameIdRef.current !== forGame || seq !== requestSeqRef.current) return;
      achCachePut(forGame, detail);
      const unlocked = detail.counts ? Number(detail.counts.unlocked) || 0 : 0;
      const externalUnlock = unlockedCountRef.current !== null && unlockedCountRef.current !== unlocked;
      unlockedCountRef.current = unlocked;
      const json = JSON.stringify(detail);
      if (lastJsonRef.current !== json) {
        lastJsonRef.current = json;
        setError("");
        setState({ loading: false, ...detail });
      }
      // Sync parent badge / Overview counts when the poll observes unlocks made while playing
      if (externalUnlock && onChangeRef.current) onChangeRef.current();
    } catch (e) {
      if (gameIdRef.current !== forGame || seq !== requestSeqRef.current) return;
      lastJsonRef.current = ""; // ensure the next successful poll always repaints
      unlockedCountRef.current = null;
      setState(prev => (prev && Array.isArray(prev.items) && prev.items.length ? prev : { loading: false, items: [], counts: { total: 0, unlocked: 0 } }));
      setError(errText(e));
    }
  }, [gameId]);

  const loadGameRef = useRef(gameId);
  useEffect(() => {
    if (loadGameRef.current !== gameId) {
      loadGameRef.current = gameId;
      const hit = gameDetailCache.get(gameId);
      lastJsonRef.current = hit ? JSON.stringify(hit) : "";
      unlockedCountRef.current = null;
      setState(hit ? { loading: false, ...hit } : { loading: true });
    }
    load();
    const poll = setInterval(load, 4000);
    return () => {
      clearInterval(poll);
      requestSeqRef.current += 1; // invalidate any in-flight request on game switch / unmount
    };
  }, [load, gameId]);

  // a new game starts with a clean list state (search, filters, collapsed groups)
  useEffect(() => {
    setQuery("");
    setFilter("all");
    setRarityFilter("all");
    setTrophyFilter("all");
    setCategoryFilter("all");
    setSortBy("custom");
    setManageOpen(false);
    setBadShots({});
    setCsvNote("");
    setShowFiltered(false);
    setCollapsed({});
    focusReqRef.current += 1;
  }, [gameId]);

  // close the row menu on outside press / Escape / Tab / scroll / resize, keeping focus sane
  useEffect(() => {
    if (!menu) return undefined;
    // return focus to the row's More button whenever focus is currently inside the portalled menu
    const close = () => {
      const menuNode = rowMenuRef.current;
      if (menuNode && menuNode.contains(document.activeElement) && rowMenuTriggerRef.current) {
        rowMenuTriggerRef.current.focus({ preventScroll: true });
      }
      setMenu(null);
    };
    const onPointer = event => {
      if (event.target.closest?.(".ach-menu")) return;
      setMenu(null); // outside click focuses the clicked target itself — don't pull focus back
    };
    const onKey = event => {
      const menuNode = rowMenuRef.current;
      if (!menuNode) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === "Tab") {
        close();
        return; // close() already focused trigger, so native Tab continues from the row's More button
      }
      const focusInMenu = menuNode.contains(document.activeElement) || document.activeElement === rowMenuTriggerRef.current;
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && focusInMenu) {
        const opts = Array.from(menuNode.querySelectorAll("button:not(:disabled)"));
        if (!opts.length) return;
        event.preventDefault();
        event.stopPropagation();
        const idx = opts.indexOf(document.activeElement);
        let next = 0;
        if (event.key === "ArrowDown") next = (idx + 1) % opts.length;
        else next = idx <= 0 ? opts.length - 1 : idx - 1;
        opts[next].focus();
      }
    };
    const raf = requestAnimationFrame(() => {
      const first = rowMenuRef.current?.querySelector("button:not(:disabled)");
      if (first) first.focus();
    });
    const onScroll = event => {
      const menuNode = rowMenuRef.current;
      if (menuNode && event.target instanceof Node && menuNode.contains(event.target)) return;
      if (performance.now() - menuOpenedAtRef.current < 200) return;
      setMenu(null); // scroll/resize close must not scroll page back to the trigger
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    const onResize = () => setMenu(null);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menu]);

  const segTotal = (state.counts && state.counts.total) || 0;
  const segUnlocked = (state.counts && state.counts.unlocked) || 0;
  const segExtra = filteredCountValue(state);

  useEffect(() => {
    if (!manageOpen) return undefined;
    const onPointer = event => {
      const menuNode = manageMenuRef.current;
      if (menuNode && menuNode.contains(event.target)) return;
      if (manageBtnRef.current && manageBtnRef.current.contains(event.target)) return;
      setManageOpen(false);
    };
    const onKey = event => {
      const menuEl = manageMenuRef.current;
      if (!menuEl) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        setManageOpen(false);
        if (manageBtnRef.current) manageBtnRef.current.focus();
        return;
      }
      if (event.key === "Tab") {
        if (manageBtnRef.current) manageBtnRef.current.focus();
        setManageOpen(false);
        return;
      }
      const focusInMenu = menuEl.contains(document.activeElement) || document.activeElement === manageBtnRef.current;
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && focusInMenu) {
        const opts = Array.from(menuEl.querySelectorAll("button:not(:disabled)"));
        if (!opts.length) return;
        event.preventDefault();
        event.stopPropagation();
        const idx = opts.indexOf(document.activeElement);
        let next = 0;
        if (event.key === "ArrowDown") next = (idx + 1) % opts.length;
        else next = idx <= 0 ? opts.length - 1 : idx - 1;
        opts[next].focus();
      }
    };
    const onScroll = event => {
      if (event.type === "scroll" && performance.now() - menuOpenedAtRef.current < 200) return;
      const menuNode = manageMenuRef.current;
      if (menuNode && event.target instanceof Node && menuNode.contains(event.target)) return;
      setManageOpen(false);
    };
    const raf = requestAnimationFrame(() => {
      const first = manageMenuRef.current?.querySelector("button:not(:disabled)");
      if (first) first.focus();
    });
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [manageOpen]);

  // Track whether the async-loaded emulator card exists without reading DOM during render
  useEffect(() => {
    const root = sectionRootRef.current;
    const scope = root ? root.closest(".ach-tab-surface") || root.parentElement : null;
    if (!root || !scope) return undefined;
    const sync = () => setHasEmuCard(Boolean(emulatorCardFor(root)));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(scope, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [gameId, state.loading]);

  const showEmuJump = manageOpen && hasEmuCard;

  // after the menu mounts, measure its real size so above/below placement fits its actual item count
  useLayoutEffect(() => {
    if (!manageOpen || !manageMenuRef.current || !manageBtnRef.current) return;
    const menuEl = manageMenuRef.current;
    const next = menuPlacement(manageBtnRef.current.getBoundingClientRect(), menuEl.offsetWidth || 228, menuEl.offsetHeight || 120);
    setManagePos(prev => (Math.abs(prev.x - next.x) > 0.5 || Math.abs(prev.y - next.y) > 0.5 ? next : prev));
  }, [manageOpen, showEmuJump]);

  useLayoutEffect(() => {
    if (state.loading) return undefined;
    const root = filtersRef.current;
    if (!root) return undefined;
    let active = true;
    const measure = () => {
      const btn = root.querySelector(".gda-seg-main.on");
      if (!active || !btn) return;
      setSegInd(prev => (prev.ready && prev.x === btn.offsetLeft && prev.w === btn.offsetWidth ? prev : { x: btn.offsetLeft, w: btn.offsetWidth, ready: true }));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(root);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure).catch(() => {});
    window.addEventListener("resize", measure);
    return () => {
      active = false;
      if (ro) ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [filter, showFiltered, segExtra, state.loading, segTotal, segUnlocked]);

  // Escape closes the edit modal / screenshot lightbox without tripping the library handlers behind it
  useEffect(() => {
    if (!modal && !shot) return undefined;
    const onKey = event => {
      if (event.key !== "Escape") return;
      if (modal && modal.saving) return;
      event.stopPropagation();
      setModal(null);
      setShot(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [modal, shot]);

  const applyDetail = useCallback(
    detail => {
      achCachePut(gameId, detail);
      lastJsonRef.current = JSON.stringify(detail);
      unlockedCountRef.current = detail.counts ? Number(detail.counts.unlocked) || 0 : 0;
      setState({ loading: false, ...detail });
      if (onChange) onChange();
    },
    [gameId, onChange]
  );

  const run = useCallback(
    async fn => {
      setBusy(true);
      setError("");
      try {
        const detail = await fn();
        if (detail) applyDetail(detail);
      } catch (e) {
        setError(errText(e));
      } finally {
        setBusy(false);
      }
    },
    [applyDetail]
  );

  const refreshInfo = appid => run(() => api().refresh({ gameId, appid }));

  // Steam-store search pick: add the Steam link (so trailers/screenshots/HLTB resolve too) and
  // link the achievements app id.
  const linkSteamMatch = async item => {
    const appid = String((item && item.appid) || "").trim();
    setSteamOpen(false);
    if (!appid) return;
    await run(async () => {
      try {
        const lib = window.electron?.msp?.library;
        const game = lib && typeof lib.get === "function" ? await lib.get(gameId) : null;
        if (game) {
          await lib.update(gameId, { links: mergeSteamLinks(game.links, appid) });
          onLinked?.();
        }
      } catch (error) {
        // the achievements link below still works when the library link cannot be written
      }
      return api().refresh({ gameId, appid });
    });
  };

  const saveModal = async payload => {
    setModal(prev => ({ ...prev, saving: true, error: "" }));
    try {
      const detail = await api().save({ gameId, achievement: payload });
      applyDetail(detail);
      setModal(null);
    } catch (e) {
      setModal(prev => ({ ...prev, saving: false, error: errText(e) }));
    }
  };

  const toggleUnlock = item => run(() => api().unlock({ gameId, apiName: item.apiName, unlocked: !item.unlockedAt }));
  const toggleFiltered = item => run(() => api().save({ gameId, achievement: { apiName: item.apiName, filtered: !item.filtered } }));
  const removeItem = item => run(() => api().remove({ gameId, apiName: item.apiName }));
  const toggleExcluded = () => run(() => api().meta({ gameId, excluded: !(state.meta && state.meta.excluded) }));

  const exportCsv = async () => {
    setError("");
    setCsvNote("");
    try {
      const res = await api().exportCsv(gameId);
      if (res && !res.canceled) setCsvNote(`Exported ${res.rows} achievement${res.rows === 1 ? "" : "s"} to CSV.`);
    } catch (e) {
      setError(errText(e));
    }
  };

  const importCsv = async () => {
    setError("");
    setCsvNote("");
    setBusy(true);
    try {
      const res = await api().importCsv(gameId);
      if (res && !res.canceled) {
        if (res.detail) applyDetail(res.detail);
        setCsvNote(`Imported ${res.imported} row${res.imported === 1 ? "" : "s"} (${res.created} new, ${res.updated} updated).`);
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const move = (item, direction) => {
    const order = (state.items || []).map(i => i.apiName);
    const index = order.indexOf(item.apiName);
    const swap = index + direction;
    if (index === -1 || swap < 0 || swap >= order.length) return;
    [order[index], order[swap]] = [order[swap], order[index]];
    return run(() => api().reorder({ gameId, order }));
  };

  const openRowMenu = (event, item) => {
    focusReqRef.current += 1;
    rowMenuTriggerRef.current = event.currentTarget;
    menuOpenedAtRef.current = performance.now();
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 208;
    const height = item.origin === "manual" ? 200 : 166;
    const { x, y } = menuPlacement(rect, width, height);
    setMenu({ item, x, y });
  };

  if (state.loading) {
    return (
      <div className="ach-detail ach-loading" data-testid="ach-loading" aria-busy="true">
        <span className="muted-text">Loading achievements…</span>
      </div>
    );
  }

  const items = state.items || [];
  const counts = state.counts || { total: 0, unlocked: 0 };
  const percent = counts.total ? Math.round((counts.unlocked / counts.total) * 100) : 0;
  const filteredCount = items.filter(item => item.filtered).length;
  // Trophy tiers are a PlayStation concept; Steam/Xbox/emulator achievements rarely carry one.
  // Only offer the filter when this game actually has trophy types, or "Bronze/Silver/…" would
  // be a guaranteed empty list.
  const hasTrophyTypes = items.some(item => Boolean(item.trophyType));
  const { pool, categoryNames, sorting } = filterAndSortAchievements(items, {
    filter,
    query,
    rarityFilter,
    trophyFilter: hasTrophyTypes ? trophyFilter : "all",
    categoryFilter,
    sortBy,
    showFiltered,
  });
  const remaining = Math.max(0, counts.total - counts.unlocked);
  const lockedItems = items.filter(item => !item.unlockedAt && !item.filtered && !item.hidden);
  const ratedLocked = lockedItems.filter(item => {
    const pct = rarityPct(item);
    return pct !== null && pct > 0;
  });
  let nextUp = null;
  if (lockedItems.length) {
    const lockedPool = ratedLocked.length ? ratedLocked : lockedItems;
    nextUp = lockedPool.reduce((best, item) => ((rarityPct(item) ?? -1) > (rarityPct(best) ?? -1) ? item : best), lockedPool[0]);
  }
  const latestUnlocked = items.reduce(
    (best, item) => (item.unlockedAt && (!best || new Date(item.unlockedAt).getTime() > new Date(best.unlockedAt).getTime()) ? item : best),
    null
  );

  let heroSub = "";
  if (counts.total > 0) {
    if (remaining === 0) heroSub = "All achievements unlocked";
    else if (nextUp) {
      const upPct = rarityPct(nextUp);
      heroSub = `Next up: ${displayName(nextUp)}${upPct !== null && upPct > 0 ? ` · ${upPct.toFixed(1)}% of players` : ""}`;
    } else heroSub = `${percent}% complete`;
  }

  // category groups, base first
  const groups = [];
  const groupMap = new Map();
  for (const item of pool) {
    const isBase = !item.category || item.category.toLowerCase() === "default";
    const key = isBase ? "__base" : item.category;
    if (!groupMap.has(key)) {
      const group = {
        key,
        label: isBase ? "Base" : item.category,
        type: item.categoryType && !["base", "default"].includes(item.categoryType.toLowerCase()) ? item.categoryType : "",
        items: [],
      };
      groupMap.set(key, group);
      groups.push(group);
    }
    groupMap.get(key).items.push(item);
  }
  groups.sort((a, b) => (a.key === "__base" ? -1 : b.key === "__base" ? 1 : a.label.localeCompare(b.label)));
  const showGroupHeaders = groups.length > 1 || groups.some(group => group.type);

  const hasActiveFilters =
    filter !== "all" ||
    query.trim() !== "" ||
    rarityFilter !== "all" ||
    (hasTrophyTypes && trophyFilter !== "all") ||
    categoryFilter !== "all" ||
    sortBy !== "custom" ||
    showFiltered;
  const resetFilters = () => {
    setFilter("all");
    setQuery("");
    setRarityFilter("all");
    setTrophyFilter("all");
    setCategoryFilter("all");
    setSortBy("custom");
    setShowFiltered(false);
  };
  const closeManageMenuAndRefocus = () => {
    if (manageBtnRef.current) manageBtnRef.current.focus({ preventScroll: true });
    setManageOpen(false);
  };
  const runRowMenuAction = async actionFn => {
    const req = ++focusReqRef.current;
    const trigger = rowMenuTriggerRef.current;
    // capture adjacent row menu buttons before the row can unmount (focus stays right where the row was)
    const siblingBtns = [];
    if (trigger && sectionRootRef.current) {
      const allBtns = Array.from(sectionRootRef.current.querySelectorAll(".ach-menu-btn"));
      const pos = allBtns.indexOf(trigger);
      if (pos >= 0) {
        if (allBtns[pos + 1]) siblingBtns.push(allBtns[pos + 1]);
        if (allBtns[pos - 1]) siblingBtns.push(allBtns[pos - 1]);
      }
    }
    const pickTarget = () => {
      if (trigger && trigger.isConnected) return trigger;
      for (const btn of siblingBtns) {
        if (btn && btn.isConnected) return btn;
      }
      const root = sectionRootRef.current;
      const live = root ? Array.from(root.querySelectorAll(".ach-menu-btn")) : [];
      if (live.length) return live[0];
      return searchInputRef.current || root;
    };
    if (trigger) trigger.focus({ preventScroll: true });
    setMenu(null);
    await actionFn();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Hold focus on the surviving button briefly so a late commit cannot drop it to <body>; cancel on any user input.
    let cancelled = false;
    const cancelOnInput = () => {
      cancelled = true;
    };
    window.addEventListener("pointerdown", cancelOnInput, true);
    window.addEventListener("keydown", cancelOnInput, true);
    try {
      const retainUntil = performance.now() + 500;
      while (!cancelled && performance.now() < retainUntil) {
        if (focusReqRef.current !== req) return;
        if (document.querySelector('.ach-menu, .modal-backdrop, [role="dialog"]')) return;
        const active = document.activeElement;
        const target = pickTarget();
        if (!target) return;
        if (active && active !== document.body && active !== document.documentElement && active !== trigger && active !== target) return;
        if (active !== target) target.focus({ preventScroll: true });
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    } finally {
      window.removeEventListener("pointerdown", cancelOnInput, true);
      window.removeEventListener("keydown", cancelOnInput, true);
    }
  };

  const manageToggle = () => {
    menuOpenedAtRef.current = performance.now();
    if (manageOpen) {
      setManageOpen(false);
      return;
    }
    focusReqRef.current += 1;
    const rect = manageBtnRef.current ? manageBtnRef.current.getBoundingClientRect() : null;
    if (rect) {
      const itemCount = (state.appid ? 2 : 0) + (state.retro ? 0 : 1) + 2;
      setManagePos(menuPlacement(rect, 228, 18 + itemCount * 32));
    }
    setManageOpen(true);
  };

  let countLineEl;
  if (counts.total > 0) {
    countLineEl = (
      <span className="ach-detail-count" data-testid="ach-count">
        {counts.unlocked} / {counts.total} unlocked · {percent}%
      </span>
    );
  } else if (state.appid) {
    countLineEl = (
      <span className="muted-text" data-testid="ach-count">
        appid {state.appid} ({state.emulatorLabel || state.emulator || "matched"}): no achievement info loaded yet
      </span>
    );
  } else {
    countLineEl = (
      <span className="muted-text" data-testid="ach-count">
        No emulator/Steam appid detected for this game.
      </span>
    );
  }

  const actionButtonsEl = (
    <div className="ach-detail-actions gda-actions">
      {state.appid && (
        <button
          type="button"
          className="btn btn-sm gda-refresh-btn"
          data-testid="ach-refresh"
          disabled={busy || Boolean(state.meta && state.meta.excluded)}
          onClick={() => {
                setBadShots({});
                setBadIcons(new Set());
                refreshInfo();
              }}
        >
          <RefreshCw size={14} aria-hidden="true" className={busy ? "gda-spin" : undefined} />{" "}
          {busy ? "Fetching…" : counts.total > 0 ? "Refresh info" : "Fetch achievement info"}
        </button>
      )}
      <button type="button" className="btn btn-sm" data-testid="ach-add" onClick={() => setModal({ item: null, saving: false, error: "" })}>
        <Plus size={14} aria-hidden="true" /> Add achievement
      </button>
      <button
        type="button"
        ref={manageBtnRef}
        className="btn btn-sm gda-manage-btn"
        data-testid="ach-manage-btn"
        aria-haspopup="menu"
        aria-expanded={manageOpen}
        onClick={manageToggle}
      >
        Manage <ChevronDown size={13} aria-hidden="true" className="gda-caret" />
      </button>
    </div>
  );

  const appidFormEl = !state.appid && !state.retro ? (
    <div className="ach-appid-form gda-appid-form">
      <input
        type="text"
        inputMode="numeric"
        placeholder="Steam appid"
        aria-label="Link Steam appid"
        data-testid="ach-appid-input"
        value={appidInput}
        onChange={event => setAppidInput(event.target.value.replace(/[^0-9]/g, ""))}
      />
      <button type="button" className="btn btn-sm" data-testid="ach-link-appid" disabled={busy || !appidInput} onClick={() => refreshInfo(appidInput)}>
        Link appid
      </button>
      <button type="button" className="btn btn-sm" data-testid="ach-find-steam" disabled={busy} onClick={() => setSteamOpen(true)}>
        Find on Steam
      </button>
    </div>
  ) : null;

  const renderRow = item => {
    const unlocked = Boolean(item.unlockedAt);
    const masked = item.hidden && !unlocked;
    const rarity = rarityMeta(item);
    const iconCandidates = unlocked ? [item.iconUnlocked, item.iconLocked] : [item.iconLocked, item.iconUnlocked];
    const rowIcon = iconCandidates.find(src => src && !badIcons.has(src)) || "";
    const showProgress = item.progressDenom > 1 || (item.progressDenom > 0 && item.progressNum > 0);
    const progressPct = item.progressDenom > 0 ? Math.min(100, Math.round((Math.min(item.progressNum, item.progressDenom) / item.progressDenom) * 100)) : 0;
    return (
      <li
        className={`ach-row${unlocked ? " ach-row-unlocked" : ""}`}
        key={item.apiName}
        data-testid="ach-row"
        data-api-name={item.apiName}
        data-unlocked={unlocked ? "1" : "0"}
      >
        {rowIcon ? (
          <img
            className="ach-icon"
            src={rowIcon}
            alt=""
            loading="lazy"
            onError={() =>
              setBadIcons(prev => {
                if (prev.has(rowIcon)) return prev;
                const next = new Set(prev);
                next.add(rowIcon);
                return next;
              })
            }
          />
        ) : (
          <span className="ach-icon ach-icon-placeholder" aria-hidden="true">
            <Trophy size={22} strokeWidth={1.6} />
          </span>
        )}
        <div className="ach-row-body">
          <div className="ach-row-name" data-testid="ach-row-name">
            {displayName(item)}
            {item.trophyType ? (
              <span className="ach-chip" data-testid="ach-trophy">
                {item.trophyType}
              </span>
            ) : null}
            {item.category && item.category.toLowerCase() !== "default" ? (
              <span className="ach-chip" data-testid="ach-category">
                {item.category}
              </span>
            ) : null}
            {item.isCapstone ? (
              <span className="ach-chip ach-chip-capstone" data-testid="ach-capstone">
                Capstone
              </span>
            ) : null}
            {item.points !== null && item.points !== undefined ? (
              <span className="ach-chip ach-chip-quiet" data-testid="ach-points-chip">
                {item.points} pts
              </span>
            ) : null}
          </div>
          <div className="ach-row-desc muted-text" title={masked || !item.description ? undefined : item.description}>{masked ? "Unlock to reveal what this is." : item.description || ""}</div>
          {showProgress && (
            <div className="ach-row-progress" data-testid="ach-progress">
              <span className="ach-bar" role="progressbar" aria-valuemin={0} aria-valuemax={item.progressDenom} aria-valuenow={Math.min(item.progressNum, item.progressDenom)}>
                <span className="ach-bar-fill" style={{ transform: `scaleX(${Math.min(1, progressPct / 100)})` }} />
              </span>
              <span className="ach-row-progress-text">
                {item.progressNum} / {item.progressDenom}
              </span>
            </div>
          )}
          {item.notes && (
            <div className="ach-row-notes" data-testid="ach-row-notes">
              {item.notes}
            </div>
          )}
        </div>
        <div className="ach-row-side">
          {item.screenshot && !badShots[item.screenshot] && (
            <button
              type="button"
              className="ach-shot-btn"
              data-testid="ach-shot"
              aria-label="View unlock screenshot"
              title="View unlock screenshot"
              onClick={() => setShot(item)}
            >
              <img
                src={shotSrc(item.screenshot)}
                alt=""
                loading="lazy"
                onError={() => setBadShots(prev => (prev[item.screenshot] ? prev : { ...prev, [item.screenshot]: true }))}
              />
            </button>
          )}
          {rarity.label || rarity.pct !== null ? (
            <span
              className={`ach-rarity-chip tone-${rarity.tone}`}
              data-testid="ach-row-rarity"
              title={rarityTitle(rarity)}
            >
              {rarity.label ? <span className="ach-rarity-name">{rarity.label}</span> : null}
              {rarity.pct !== null ? <b className="ach-rarity-pct">{rarity.pct.toFixed(1)}%</b> : null}
            </span>
          ) : null}
          <span className={`ach-row-state${unlocked ? " ach-state-on" : ""}`} data-testid="ach-row-state">
            {unlocked ? (
              `Unlocked · ${formatDate(item.unlockedAt)}`
            ) : (
              <>
                <Lock size={11} aria-hidden="true" /> Locked
              </>
            )}
          </span>
        </div>
        <div className="ach-row-actions">
          <button
            type="button"
            className={"ach-iconbtn ach-toggle-btn" + (unlocked ? " is-on" : "")}
            aria-label={unlocked ? "Mark locked" : "Mark unlocked"}
            title={unlocked ? "Mark locked" : "Mark unlocked"}
            data-testid="ach-toggle"
            disabled={busy}
            onClick={() => toggleUnlock(item)}
          >
            <Check size={14} strokeWidth={2.4} aria-hidden="true" />
            {!unlocked ? <span className="ach-toggle-label">Mark unlocked</span> : null}
          </button>
          <button
            type="button"
            className="ach-iconbtn ach-menu-btn"
            aria-label="More actions"
            title="More actions"
            data-testid="ach-menu-btn"
            onClick={event => openRowMenu(event, item)}
          >
            <MoreHorizontal size={15} aria-hidden="true" />
          </button>
        </div>
      </li>
    );
  };

  const renderFgTile = item => {
    const unlocked = Boolean(item.unlockedAt);
    const isRevealed = fgRevealed.has(item.apiName);
    const masked = item.hidden && !unlocked && !isRevealed;
    const rarity = rarityMeta(item);
    const toneClass = { common: "t-common", uncommon: "t-uncommon", rare: "t-rare", ultra: "t-ultra" }[rarity.tone] || "t-common";
    const rowIcon = masked ? "" : (unlocked ? [item.iconUnlocked, item.iconLocked] : [item.iconLocked, item.iconUnlocked]).find(
      src => src && !badIcons.has(src)
    ) || "";
    const upPct = rarityPct(item);
    const title = masked ? "Hidden achievement" : item.name || item.apiName;
    const desc = masked ? "Spoiler hidden by the developer until earned" : item.description || "No description provided.";
    const showProg = !unlocked && item.progressDenom > 0;
    return (
      <article
        key={item.apiName}
        className={"ach-tile" + (unlocked ? " is-unlocked" : "")}
        data-testid="ach-row"
        data-api-name={item.apiName}
        data-unlocked={unlocked ? "1" : "0"}
      >
        <div className="ach-top">
          {rowIcon ? (
            <img
              className="ach-icon"
              src={rowIcon}
              alt=""
              loading="lazy"
              onError={() => setBadIcons(prev => new Set(prev).add(rowIcon))}
            />
          ) : (
            <div className="ach-icon ach-hidden-ph" aria-hidden="true">
              {masked ? <CircleHelp size={22} strokeWidth={1.8} /> : <Trophy size={22} strokeWidth={1.6} />}
            </div>
          )}
          <div className="ach-badges">
            <span className={"tier-chip " + toneClass} title={rarityTitle(rarity)}>{rarity.label || "Unrated"}</span>
            {upPct !== null && <span className={"ach-pct tier-pct-" + rarity.tone}>{upPct.toFixed(1)}%</span>}
          </div>
        </div>
        <h3 className="ach-name" data-testid="ach-row-name" title={!masked && item.name !== item.apiName ? item.apiName : undefined}>{title}</h3>
        <p className="ach-desc">{desc}</p>
        {showProg && (
          <div className="fg-ach-prog" title={`Progress ${item.progressNum} of ${item.progressDenom}`}>
            <span className="fg-ach-prog-track"><i style={{ transform: `scaleX(${Math.min(1, item.progressNum / item.progressDenom)})` }} /></span>
            <span className="fg-ach-prog-n">{item.progressNum}/{item.progressDenom}</span>
          </div>
        )}
        <div className="ach-foot">
          {unlocked ? (
            <span className="ach-unl-label" data-testid="ach-row-state">
              Unlocked{item.unlockedAt ? ` ${formatDate(item.unlockedAt)}` : ""}
            </span>
          ) : (
            <button
              type="button"
              className="ach-mark ach-toggle-btn"
              data-testid="ach-toggle"
              disabled={busy}
              onClick={() => toggleUnlock(item)}
            >
              Mark unlocked
            </button>
          )}
          <div className="fg-tile-acts">
            {masked && (
              <button
                type="button"
                className="mini-reveal"
                data-testid="ach-reveal"
                onClick={() => setFgRevealed(prev => new Set(prev).add(item.apiName))}
              >
                Reveal
              </button>
            )}
            {!masked && item.hidden && !unlocked && <span className="mini-tag">Hidden</span>}
            <button
              type="button"
              className="fg-menu-btn ach-menu-btn"
              data-testid="ach-menu-btn"
              aria-label={`More actions for ${title}`}
              title="More actions"
              onClick={event => openRowMenu(event, item)}
            >
              <MoreHorizontal size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </article>
    );
  };

  const fgTierPills = [
    { value: "all", label: "All tiers", n: items.length },
    { value: "common", label: "Common", n: items.filter(it => matchesRarity(it, "common")).length },
    { value: "uncommon", label: "Uncommon", n: items.filter(it => matchesRarity(it, "uncommon")).length },
    { value: "rare", label: "Rare", n: items.filter(it => matchesRarity(it, "rare")).length },
    { value: "ultra", label: "Ultra Rare", n: items.filter(it => matchesRarity(it, "ultra")).length },
  ];
  const unratedCount = items.filter(it => matchesRarity(it, "unrated")).length;

  const fgPct = counts.total ? (counts.unlocked / counts.total) * 100 : 0;
  const fgTone = progressTone(fgPct);
  const fgSummaryEl = (
    <>
      <section className="ach-summary gda-summary" data-testid="ach-section-summary" aria-label="Achievement progress">
        <div className="ach-sum-l">
          <span className="snap-k"><Trophy size={13} aria-hidden="true" /> Progress</span>
          <div className="ach-sum-mid">
            <div className="fg-count-stack">
              <div className="snap-v">
                <span className={"stat-" + fgTone}>{counts.unlocked}</span>
                <small>/ {counts.total}</small>
              </div>
              <span className="fg-appid-line" data-testid="ach-count">{state.appid ? `appid ${state.appid}` : "No Steam appid"}</span>
            </div>
            <span className={"ach-pct-big stat-" + fgTone}>{counts.total ? fgPct.toFixed(1) : "0.0"}%</span>
          </div>
          <div className={"t-progress ach-bar-wide bar-" + fgTone} role="progressbar" aria-label="Achievement progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fgPct)}>
            <div
              className="t-progress-fill"
              style={{ "--value": counts.total ? Math.min(1, counts.unlocked / counts.total) : 0 }}
            />
          </div>
          <div className="snap-sub">
            <span><b>{remaining}</b> remaining</span>
            <span>{items.filter(it => it.hidden).length} hidden achievements</span>
            {state.completion?.completed && (
              <span className={`ach-badge ach-badge-${state.completion.badge || "completed"}`} data-testid="ach-completed-badge">
                {state.completion.badge === "prestige" ? "Prestige" : state.completion.badge === "100" ? "100%" : "Completed"}
              </span>
            )}
          </div>
        </div>
        <div className="ach-sum-r">
          <div className="ach-sum-col">
            {nextUp ? (
              <div className="ach-sum-item" data-testid="ach-next-achievement">
                {(() => {
                  const nextIcon = [nextUp.iconLocked, nextUp.iconUnlocked].find(src => src && !badIcons.has(src)) || "";
                  return nextIcon ? (
                    <img className="ach-next-img" src={nextIcon} alt="" onError={() => setBadIcons(prev => new Set(prev).add(nextIcon))} />
                  ) : (
                    <div className="ach-next-img ach-hidden-ph" aria-hidden="true"><Trophy size={22} /></div>
                  );
                })()}
                <div className="ach-next-meta">
                  <div className="next-k">Closest next achievement</div>
                  <strong>{displayName(nextUp)}</strong>
                  <span className="muted">
                    {nextUp.description || "No description"}{Number.isFinite(rarityPct(nextUp)) ? ` (${rarityPct(nextUp).toFixed(1)}% of players)` : ""}
                  </span>
                </div>
              </div>
            ) : (
              <div className="ach-sum-item">
                <div className="ach-next-meta">
                  <div className="next-k">{counts.total && remaining === 0 ? "All achievements unlocked" : "Next achievement"}</div>
                  <span className="muted">{counts.total && remaining === 0 ? "Every listed achievement is earned." : "No remaining unlocked-track candidates right now."}</span>
                </div>
              </div>
            )}
            <div className="ach-sum-item" data-testid="ach-latest-unlocked">
              {latestUnlocked ? (
                <>
                  {(() => {
                    const lastIcon = [latestUnlocked.iconUnlocked, latestUnlocked.iconLocked].find(src => src && !badIcons.has(src)) || "";
                    return lastIcon ? (
                      <img className="ach-next-img" src={lastIcon} alt="" onError={() => setBadIcons(prev => new Set(prev).add(lastIcon))} />
                    ) : (
                      <div className="ach-next-img ach-hidden-ph" aria-hidden="true"><Trophy size={22} /></div>
                    );
                  })()}
                  <div className="ach-next-meta">
                    <div className="next-k">Latest achievement unlocked</div>
                    <strong>{displayName(latestUnlocked)}</strong>
                    <span className="muted">
                      Unlocked {formatDate(latestUnlocked.unlockedAt)}{Number.isFinite(rarityPct(latestUnlocked)) ? ` · ${rarityPct(latestUnlocked).toFixed(1)}% of players` : ""}
                    </span>
                  </div>
                </>
              ) : (
                <div className="ach-next-meta">
                  <div className="next-k">Latest achievement unlocked</div>
                  <span className="muted">No achievements unlocked yet.</span>
                </div>
              )}
            </div>
          </div>
        </div>
        {progressSlot && <div className="fg-ach-emulator-row" data-testid="fg-ach-emulator">{progressSlot}</div>}
      </section>
      <div className="fg-ach-actions">
        <div className="fg-ach-action-btns">{actionButtonsEl}</div>
        {appidFormEl}
      </div>
    </>
  );

  const fgToolbarEl = (
    <div className="fg-ach-toolbar">
      <div className="ach-tiers-row" role="group" aria-label="Filter by rarity">
        <span className="filter-group-k">Rarity</span>
        {fgTierPills.map(pill => (
          <button
            key={pill.value}
            type="button"
            className={"rar-pill" + (rarityFilter === pill.value ? " on" : "")}
            aria-pressed={rarityFilter === pill.value}
            data-testid={`ach-rar-${pill.value}`}
            onClick={() => setRarityFilter(pill.value)}
          >
            {pill.label}{pill.value !== "all" ? <> <b>{pill.n}</b></> : null}
          </button>
        ))}
        {unratedCount > 0 && (
          <button
            type="button"
            className={"rar-pill" + (rarityFilter === "unrated" ? " on" : "")}
            aria-pressed={rarityFilter === "unrated"}
            data-testid="ach-rar-unrated"
            onClick={() => setRarityFilter("unrated")}
          >
            Unrated <b>{unratedCount}</b>
          </button>
        )}
      </div>
      <div className="toolbar">
        <div className="toolbar-l">
          <span className="filter-group-k">Status</span>
          <div className="fg-status-seg" ref={filtersRef} role="group" aria-label="Filter achievements by status">
            <span className="ach-filter-ind" aria-hidden="true" style={{ transform: `translate3d(${segInd.x}px, 0, 0)`, width: segInd.w || undefined, opacity: segInd.ready ? 1 : 0 }} />
            {[
              ["all", "All", counts.total],
              ["unlocked", "Unlocked", counts.unlocked],
              ["locked", "Locked", remaining],
            ].map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                className={"gda-seg-main fg-filter" + (filter === id ? " on" : "")}
                aria-pressed={filter === id}
                data-testid={`ach-filter-${id}`}
                onClick={() => setFilter(id)}
              >
                {label} <b>{n}</b>
              </button>
            ))}
          </div>
          <button
            type="button"
            className={"seg-btn hidden-toggle fg-hidden-toggle" + (filter === "hidden" ? " on" : "")}
            aria-pressed={filter === "hidden"}
            title="Show only hidden achievements"
            data-testid="ach-filter-hidden"
            onClick={() => setFilter(filter === "hidden" ? "all" : "hidden")}
          >
            Hidden only <b>{items.filter(it => it.hidden).length}</b>
          </button>
          {hasActiveFilters && (
            <button type="button" className="gda-filter-reset fg-reset-btn" data-testid="ach-filter-reset" onClick={resetFilters}>
              Reset
            </button>
          )}
          {filteredCount > 0 && (
            <button type="button" className={"rar-pill" + (showFiltered ? " on" : "")} aria-pressed={showFiltered} data-testid="ach-filter-filtered" onClick={() => setShowFiltered(v => !v)}>
              {showFiltered ? "Hide filtered" : `Show filtered (${filteredCount})`}
            </button>
          )}
        </div>
        <div className="toolbar-r">
          <div className={"search-box" + (query ? " has-val" : "")}>
            <Search size={15} strokeWidth={1.8} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              placeholder="Search achievements"
              aria-label="Search achievements"
              value={query}
              data-testid="ach-search"
              onChange={event => setQuery(event.target.value)}
            />
            {query && (
              <button type="button" className="search-clear" data-testid="ach-search-clear" aria-label="Clear search" onClick={() => setQuery("")}>
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="fg-sel">
            <Select data-testid="ach-sort" aria-label="Sort achievements" value={sortBy} onChange={event => setSortBy(event.target.value)}>
              <option value="custom">Custom order</option>
              <option value="unlocked">Unlocked date</option>
              <option value="rarity">Rarest first</option>
              <option value="rarity-common">Most common first</option>
              <option value="name">Name</option>
              <option value="points">Points</option>
            </Select>
          </div>
          {hasTrophyTypes && (
            <div className="fg-sel fg-sel-narrow">
              <Select data-testid="ach-filter-trophy" aria-label="Filter by trophy" value={trophyFilter} onChange={event => setTrophyFilter(event.target.value)}>
                <option value="all">All</option>
                {TROPHY_TYPES.map(t => (
                  <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>
                ))}
                <option value="none">None</option>
              </Select>
            </div>
          )}
          <div className="seg fg-view-seg" role="group" aria-label="Layout">
            <button
              type="button"
              className={"seg-btn" + (fgView === "grid" ? " on" : "")}
              aria-label="Grid view"
              aria-pressed={fgView === "grid"}
              data-testid="ach-view-grid"
              onClick={() => setFgView("grid")}
            >
              <LayoutGrid size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={"seg-btn" + (fgView === "list" ? " on" : "")}
              aria-label="List view"
              aria-pressed={fgView === "list"}
              data-testid="ach-view-list"
              onClick={() => setFgView("list")}
            >
              <List size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div ref={sectionRootRef} className={isFg ? "ach-detail fg-tabs" : "ach-detail"} data-testid="ach-section" tabIndex={-1}>
      {error && (
        <p className="dl-error" data-testid="ach-detail-error">
          {error}
        </p>
      )}
      {csvNote && (
        <p className="muted-text ach-csv-note" data-testid="ach-csv-note">
          {csvNote}
        </p>
      )}
{!isFg && (
      <div className="ach-detail-head gda-summary">
        {counts.total > 0 ? (
          <div className="gda-summary-body">
            <div className="gda-summary-top">
              <div className="ach-hero-stat gda-hero-stat">
                <span className="ach-hero-pct" aria-hidden="true">
                  {percent}
                  <small>%</small>
                </span>
                <div className="ach-hero-meta">
                  {countLineEl}
                  <span className="ach-hero-sub">{heroSub}</span>
                  {state.completion?.completed && (
                    <span className={`ach-badge ach-badge-${state.completion.badge || "completed"}`} data-testid="ach-completed-badge">
                      {state.completion.badge === "platinum" ? "Platinum" : "Completed"}
                    </span>
                  )}
                </div>
              </div>
              {actionButtonsEl}
            </div>
            <div
              className="ach-bar ach-bar-wide"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={counts.total}
              aria-valuenow={counts.unlocked}
              aria-label={`${counts.unlocked} of ${counts.total} achievements unlocked`}
            >
              <span className="ach-bar-fill" style={{ transform: `scaleX(${Math.min(1, percent / 100)})` }} />
            </div>
            {appidFormEl}
          </div>
        ) : (
          <div className="gda-summary-body">
            <div className="gda-summary-top">
              <div className="gda-empty-count">{countLineEl}</div>
              {actionButtonsEl}
            </div>
            {appidFormEl}
          </div>
        )}
      </div>
      )}
      {isFg && fgSummaryEl}
{!isFg && (
        <>
      {counts.total > 0 && (
        <div className="gda-toolbar-card">
          <div className="ach-filters" data-testid="ach-filters" ref={filtersRef} role="group" aria-label="Filter by unlock status">
              <span
                className="ach-filter-ind"
                aria-hidden="true"
                style={segInd.ready ? { transform: `translate3d(${segInd.x}px, 0, 0)`, width: `${segInd.w}px` } : { opacity: 0 }}
              />
              <button type="button" className={"ach-filter gda-seg-main" + (filter === "all" ? " on" : "")} aria-pressed={filter === "all"} data-testid="ach-filter-all" onClick={() => setFilter("all")}>
                All <b>{counts.total}</b>
              </button>
              <button type="button" className={"ach-filter gda-seg-main" + (filter === "unlocked" ? " on" : "")} aria-pressed={filter === "unlocked"} data-testid="ach-filter-unlocked" onClick={() => setFilter("unlocked")}>
                Unlocked <b>{counts.unlocked}</b>
              </button>
              <button type="button" className={"ach-filter gda-seg-main" + (filter === "locked" ? " on" : "")} aria-pressed={filter === "locked"} data-testid="ach-filter-locked" onClick={() => setFilter("locked")}>
                Locked <b>{remaining}</b>
              </button>
            </div>
          {pool.length !== counts.total ? (
            <span className="ach-toolbar-note" data-testid="ach-toolbar-note">
              Showing {pool.length} of {counts.total}
            </span>
          ) : null}
          {filteredCount > 0 && (
            <button type="button" className={"ach-filter ach-filter-chip" + (showFiltered ? " on" : "")} aria-pressed={showFiltered} data-testid="ach-filter-filtered" onClick={() => setShowFiltered(v => !v)}>
              {showFiltered ? "Hide filtered" : `Show filtered (${filteredCount})`}
            </button>
          )}
          {hasActiveFilters ? (
            <button type="button" className="gda-filter-reset" data-testid="ach-filter-reset" onClick={resetFilters}>
              <X size={12} aria-hidden="true" /> Reset
            </button>
          ) : null}
          <div className="ach-toolbar-filters gda-toolbar-sub" data-testid="ach-toolbar-filters">
            <label className="ach-hub-select">
              <span className="muted-text">Rarity</span>
              <Select data-testid="ach-filter-rarity" aria-label="Filter by rarity" value={rarityFilter} onChange={event => setRarityFilter(event.target.value)}>
                {RARITY_FILTER_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </label>
            {hasTrophyTypes && (
              <label className="ach-hub-select">
                <span className="muted-text">Trophy</span>
                <Select data-testid="ach-filter-trophy" aria-label="Filter by trophy" value={trophyFilter} onChange={event => setTrophyFilter(event.target.value)}>
                  <option value="all">All</option>
                  {TROPHY_TYPES.map(t => (
                    <option key={t} value={t}>
                      {t[0].toUpperCase() + t.slice(1)}
                    </option>
                  ))}
                  <option value="none">None</option>
                </Select>
              </label>
            )}
            {categoryNames.length > 0 && (
              <label className="ach-hub-select">
                <span className="muted-text">Category</span>
                <Select data-testid="ach-filter-category" aria-label="Filter by category" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}>
                  <option value="all">All</option>
                  {categoryNames.map(name => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className="ach-hub-select gda-sort-select">
              <span className="muted-text">Sort</span>
              <Select data-testid="ach-sort" aria-label="Sort achievements" value={sortBy} onChange={event => setSortBy(event.target.value)}>
                <option value="custom">Custom order</option>
                <option value="unlocked">Unlocked date</option>
                <option value="rarity">Rarest first</option>
                <option value="rarity-common">Most common first</option>
                <option value="name">Name</option>
                <option value="points">Points</option>
              </Select>
            </label>
          </div>
          <div className="ach-search gda-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search achievements"
              aria-label="Search achievements"
              ref={searchInputRef}
              data-testid="ach-search"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            {query ? (
              <button type="button" className="gda-search-clear" data-testid="ach-search-clear" aria-label="Clear search" title="Clear search" onClick={() => setQuery("")}>
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      )}
        </>
      )}
      {isFg && fgToolbarEl}
      {counts.total > 0 && pool.length === 0 && (
        <div className="ach-empty-block" data-testid="ach-empty-filter">
          <p className="muted-text">No achievements match these filters.</p>
          <button type="button" className="btn btn-sm" data-testid="ach-empty-reset" onClick={resetFilters}>
            Clear filters
          </button>
        </div>
      )}
      {counts.total === 0 && (
        <div className="ach-empty-block" data-testid="ach-empty-block">
          <span className="ach-empty-icon" aria-hidden="true"><Trophy size={22} strokeWidth={1.6} /></span>
          <p className="muted-text">
            No achievements tracked yet. Add achievements manually, or fetch the Steam list for this game
            {state.appid ? "" : " (link an appid first)"}.
          </p>
        </div>
      )}
      {!isFg ? (
        <>
          {sorting ? (
        pool.length > 0 && (
          <section className="ach-group" data-testid="ach-group">
            <ul className="ach-list" data-testid="ach-list">
              {pool.map(renderRow)}
            </ul>
          </section>
        )
      ) : (
        groups.map(group => {
        const isCollapsed = Boolean(collapsed[group.key]);
        const groupUnlocked = group.items.filter(item => item.unlockedAt).length;
        return (
          <section className="ach-group" key={group.key} data-testid="ach-group">
            {showGroupHeaders && (
              <button
                type="button"
                className="ach-group-head"
                aria-expanded={!isCollapsed}
                data-testid="ach-group-head"
                onClick={() => setCollapsed(prev => ({ ...prev, [group.key]: !prev[group.key] }))}
              >
                <ChevronDown size={15} aria-hidden="true" className={"gda-group-chev" + (isCollapsed ? " is-collapsed" : "")} />
                <span className="ach-group-name">{group.label}</span>
                {group.type ? <span className="ach-chip">{group.type}</span> : null}
                <span className="ach-group-count">
                  {groupUnlocked} / {group.items.length}
                </span>
              </button>
            )}
            {!isCollapsed && (
              <ul className="ach-list" data-testid="ach-list">
                {group.items.map(renderRow)}
              </ul>
            )}
          </section>
        );
      })
      )}
        </>
      ) : (
        <>
          {state.error && <p className="fg-note muted">{state.error}</p>}
          <div className={"fg-ach-grid" + (fgView === "list" ? " list-view" : "")}>{pool.map(renderFgTile)}</div>
        </>
      )}
      {manageOpen &&
        createPortal(
          <div
            ref={manageMenuRef}
            className="ach-menu gd-menu ach-manage-menu"
            role="menu"
            aria-label="Achievement actions"
            data-testid="ach-manage-menu"
            style={{ left: managePos.x, top: managePos.y }}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== manageBtnRef.current) setManageOpen(false);
            }}
          >
            {state.appid && (
              <button
                type="button"
                role="menuitem"
                data-testid="ach-change-steam"
                disabled={busy}
                onClick={() => {
                  closeManageMenuAndRefocus();
                  setSteamOpen(true);
                }}
              >
                <Search size={14} aria-hidden="true" /> Change Steam match
              </button>
            )}
            {state.appid && (
              <button
                type="button"
                role="menuitem"
                data-testid="ach-view-steam"
                onClick={() => {
                  closeManageMenuAndRefocus();
                  window.electron?.msp?.openExternal?.(`https://steamcommunity.com/stats/${state.appid}/achievements`);
                }}
              >
                <ExternalLink size={14} aria-hidden="true" /> View on Steam
              </button>
            )}
            {!state.retro && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={Boolean(state.meta && state.meta.excluded)}
                data-testid="ach-exclude"
                disabled={busy}
                onClick={() => {
                  closeManageMenuAndRefocus();
                  toggleExcluded();
                }}
              >
                {state.meta && state.meta.excluded ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
                {state.meta && state.meta.excluded ? "Include in refresh" : "Exclude from refresh"}
              </button>
            )}
            <div className="gda-menu-sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              data-testid="ach-export-csv"
              disabled={busy || counts.total === 0}
              onClick={() => {
                closeManageMenuAndRefocus();
                exportCsv();
              }}
            >
              <Download size={14} aria-hidden="true" /> Export CSV
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="ach-import-csv"
              disabled={busy}
              onClick={() => {
                closeManageMenuAndRefocus();
                importCsv();
              }}
            >
              <Upload size={14} aria-hidden="true" /> Import CSV
            </button>
            {showEmuJump && (
              <>
                <div className="gda-menu-sep" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="ach-emulator-jump"
                  onClick={() => {
                    const target = emulatorCardFor(sectionRootRef.current);
                    setManageOpen(false);
                    requestAnimationFrame(() => {
                      if (!target || !target.isConnected) return;
                      target.setAttribute("tabindex", "-1");
                      target.scrollIntoView({ block: "start" });
                      target.focus({ preventScroll: true });
                    });
                  }}
                >
                  <Gamepad2 size={14} aria-hidden="true" /> Emulator tracking
                </button>
              </>
            )}
          </div>,
          document.body
        )}
      {modal &&
        createPortal(
          <AchievementModal
            initial={modal.item ? { ...modal.item, _categories: categoryNames } : null}
            saving={modal.saving}
            error={modal.error}
            onSave={saveModal}
            onClose={() => setModal(null)}
          />,
          document.body
        )}
      {shot &&
        createPortal(
          <div
            className="modal-backdrop ach-shot-backdrop"
            onMouseDown={event => {
              if (event.target === event.currentTarget) setShot(null);
            }}
          >
            <figure className="ach-shot-frame" data-testid="ach-shot-frame" role="dialog" aria-modal="true" aria-label={`Unlock screenshot: ${shot.name}`}>
              <LightboxShot key={shot.screenshot} path={shot.screenshot} />
              <figcaption className="ach-shot-cap">
                {shot.iconUnlocked || shot.iconLocked ? (
                  <img className="ach-shot-ach" src={shot.unlockedAt ? shot.iconUnlocked || shot.iconLocked : shot.iconLocked || shot.iconUnlocked} alt="" />
                ) : null}
                <div className="ach-shot-cap-text">
                  <strong>{shot.name}</strong>
                  <span>Unlocked {formatDate(shot.unlockedAt)}</span>
                </div>
                <button type="button" className="icon-btn ach-shot-close" aria-label="Close screenshot" onClick={() => setShot(null)}>
                  <X size={17} aria-hidden="true" />
                </button>
              </figcaption>
            </figure>
          </div>,
          document.body
        )}
      {menu &&
        createPortal(
          <div
            ref={rowMenuRef}
            className="ach-menu gd-menu"
            role="menu"
            aria-label="Achievement actions"
            style={{ left: menu.x, top: menu.y, width: 208 }}
            data-testid="ach-menu"
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== rowMenuTriggerRef.current) setMenu(null);
            }}
          >
            <button
              type="button"
              role="menuitem"
              data-testid="ach-edit"
              onClick={() => {
                const target = menu.item;
                setMenu(null);
                setModal({ item: target, saving: false, error: "" });
              }}
            >
              <Pencil size={14} aria-hidden="true" /> Edit achievement
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={items.findIndex(i => i.apiName === menu.item.apiName) <= 0}
              onClick={() => runRowMenuAction(() => move(menu.item, -1))}
            >
              <ArrowUp size={13} aria-hidden="true" /> Move up
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={items.findIndex(i => i.apiName === menu.item.apiName) >= items.length - 1}
              onClick={() => runRowMenuAction(() => move(menu.item, 1))}
            >
              <ArrowDown size={13} aria-hidden="true" /> Move down
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runRowMenuAction(() => toggleFiltered(menu.item))}
            >
              {menu.item.filtered ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />} {menu.item.filtered ? "Show in list" : "Hide from list"}
            </button>
            {menu.item.origin === "manual" && (
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => runRowMenuAction(() => removeItem(menu.item))}
              >
                <Trash2 size={13} aria-hidden="true" /> Delete
              </button>
            )}
          </div>,
          document.body
        )}
      {steamOpen && (
        <SteamMatchDialog
          open
          initialQuery={state.name || ""}
          linkedAppId={state.appid || ""}
          onClose={() => setSteamOpen(false)}
          onPick={linkSteamMatch}
        />
      )}
    </div>
  );
}
