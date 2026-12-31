import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Activity,
  Clock,
  Gamepad2,
  History,
  Pencil,
  Play,
  Search,
  Timer,
  Trophy,
  X,
} from "lucide-react";
import { cleanError } from "./GameForm.jsx";
import { formatPlaytime } from "./playtimeFormat.mjs";
import PlaytimeDialog from "./PlaytimeDialog.jsx";
import { GameIcon } from "./GameIcon.jsx";
import GameActivity from "./GameActivity.jsx";
import { BandHead, SectionNav, useSectionNav } from "./SectionNav.jsx";
import { TimelinePanel } from "./Timeline.jsx";
import { YearReview } from "./yearReview.jsx";
import {
  SESSION_BUCKETS,
  barWidth,
  dateFromKey,
  dayFullLabel,
  groupSessionsByDay,
  hasActiveFilters,
  hiddenSessionRows,
  heatmapWeeks,
  longestStreak,
  playTip,
  sessionCountLabel,
  shareLabel,
  wholeShares,
} from "./playtimeStats.mjs";
import Select from "./Select.jsx";

const api = () => window.electron?.msp?.library;
const GAMES_PREVIEW = 10;
const SESSIONS_PREVIEW = 10;
const EMPTY_FILTERS = { installed: "all", store: "", genre: "", style: "", q: "" };
const INSTALLED_FILTERS = [
  ["all", "All"],
  ["installed", "Installed"],
  ["missing", "Not installed"],
];
/** The Timeline tab's query value; App.jsx redirects the retired /timeline route here. */
export const TIMELINE_TAB = "timeline";
export const TIMELINE_URL = `/playtime?tab=${TIMELINE_TAB}`;
const TABS = [
  ["overview", "Overview"],
  [TIMELINE_TAB, "Timeline"],
];
const BREAKDOWNS = [
  ["store", "Store"],
  ["genre", "Genre"],
  ["style", "Play style"],
];
const BREAKDOWN_INFO = {
  store: {
    one: "store",
    many: "stores",
    empty: "Played games have no store categories.",
  },
  genre: {
    one: "genre",
    many: "genres",
    empty: "Played games have no Playable categories.",
  },
  style: {
    one: "play style",
    many: "play styles",
    empty: "Played games have no Playable categories.",
  },
};
/** The overview's sections, in page order — the sticky jump bar and the scroll-spy read this. */
const SECTIONS = [
  ["summary", "Summary"],
  ["activity", "Activity"],
  ["breakdown", "Breakdown"],
  ["games", "Games"],
  ["year", "Year in review"],
];
/**
 * Wording for the sessions card. The main process caps the expanded list (sessionAllCap), so
 * every label has to say "latest N" instead of "all" when the cap bites. Null-safe: the card
 * computes these before data arrives.
 */
function sessionsCardCopy(data, showAll) {
  const total = Number(data && data.sessionCount) || 0;
  const cap = Number(data && data.sessionAllCap) || 0;
  const capped = cap > 0 && total > cap;
  let title = "Recent sessions";
  if (showAll) title = capped ? `Latest ${cap} sessions` : "All sessions";
  let toggle = `Show all ${total}`;
  if (showAll) toggle = "Show recent";
  else if (capped) toggle = `Show latest ${cap}`;
  const expand = capped ? `see the latest ${cap} sessions` : `show all ${total} sessions`;
  const cappedNote = capped ? ` (list capped at the latest ${cap} sessions)` : "";
  return { title, toggle, expand, cappedNote };
}

/** Launches per played game: "<0.1" for a trickle, two decimals under one, one decimal above. */
const launchRateText = rate => {
  if (rate <= 0) return "0";
  if (rate < 0.1) return "<0.1";
  if (rate < 1) return rate.toFixed(2);
  return rate.toFixed(1);
};

const shortDate = iso => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
};

const timeOf = iso => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
};

const sessionEnd = session => {
  if (session.endedAt) return session.endedAt;
  const start = new Date(session.startedAt).getTime();
  return Number.isFinite(start)
    ? new Date(start + (Number(session.seconds) || 0) * 1000).toISOString()
    : session.startedAt;
};

/** Removable pills for whatever is narrowing the overview — the ✕ removes just that filter. */
function activeChips(filters) {
  const chips = [];
  if (filters.installed === "installed")
    chips.push({ id: "installed", text: "Installed" });
  if (filters.installed === "missing")
    chips.push({ id: "installed", text: "Not installed" });
  if (filters.store) chips.push({ id: "store", text: `Store: ${filters.store}` });
  if (filters.genre) chips.push({ id: "genre", text: `Genre: ${filters.genre}` });
  if (filters.style) chips.push({ id: "style", text: `Play style: ${filters.style}` });
  if (filters.q) chips.push({ id: "q", text: `Name: “${filters.q}”` });
  return chips;
}

/**
 * Sliding-pill segmented control: a 1px-wide pill scaled on x behind the active button (the
 * slide is a transform, never an animated width). Drives the Overview | Timeline switch and the
 * breakdown dimension.
 */
function TabBar({
  tab,
  onChange,
  items = TABS,
  label = "Playtime views",
  testidPrefix = "pt-tab",
  compact = false,
}) {
  const barRef = useRef(null);
  const pillRef = useRef(null);
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const pill = pillRef.current;
    if (!bar || !pill) return undefined;
    const place = () => {
      const active = bar.querySelector('[aria-pressed="true"]');
      if (!active) return;
      pill.style.transform = `translateX(${active.offsetLeft}px) scaleX(${active.offsetWidth})`;
    };
    place();
    const frame = requestAnimationFrame(() => setReady(true));
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [tab, items]);

  return (
    <div
      className={"pt-tabs" + (compact ? " is-compact" : "") + (ready ? " is-ready" : "")}
      ref={barRef}
      role="group"
      aria-label={label}
    >
      <span className="pt-tab-pill" ref={pillRef} aria-hidden="true" />
      {items.map(([id, itemLabel]) => (
        <button
          key={id}
          type="button"
          className={"pt-tab" + (tab === id ? " on" : "")}
          data-testid={`${testidPrefix}-${id}`}
          aria-pressed={tab === id}
          onClick={() => onChange(id)}
        >
          {itemLabel}
        </button>
      ))}
    </div>
  );
}

/** Empty card: "no match" when filters hide every game, "no playtime yet" on a fresh library. */
function PlaytimeEmpty({ filtered, onClear }) {
  if (filtered) {
    return (
      <div className="card pt-empty" data-testid="pt-filter-empty">
        <h2 className="card-title">
          <Search size={15} aria-hidden="true" /> No games match these filters
        </h2>
        <p className="muted-text">
          Try another store, genre or name, or clear the filters to see everything.
        </p>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          data-testid="pt-filter-empty-clear"
          onClick={onClear}
        >
          Clear filters
        </button>
      </div>
    );
  }
  return (
    <div className="card pt-empty" data-testid="pt-empty">
      <h2 className="card-title">
        <Clock size={15} aria-hidden="true" /> No playtime yet
      </h2>
      <p className="muted-text">
        Play a game from your library and it shows up here. Playtime comes from launches
        and imported play sessions.
      </p>
      <Link className="btn btn-sm btn-primary" to="/library">
        <Gamepad2 size={14} aria-hidden="true" /> Open library
      </Link>
    </div>
  );
}

const BREAKDOWN_TOP = 12;
/** Rows in descending size order; anything past the first twelve folds into an "Other" bucket. */
function breakdownList(rows) {
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  const top = rows.slice(0, BREAKDOWN_TOP);
  const rest = rows.slice(BREAKDOWN_TOP).reduce((sum, row) => sum + row.seconds, 0);
  const list = rest > 0 ? [...top, { label: "Other", seconds: rest }] : [...top];
  return { total, list: list.sort((a, b) => b.seconds - a.seconds) };
}

function BreakdownList({ breakdown, empty, testid }) {
  const { total, list } = breakdown;
  if (list.length === 0) return <p className="muted-text pt-empty-line">{empty}</p>;
  const shares = wholeShares(
    list.map(row => (total > 0 ? (row.seconds / total) * 100 : 0))
  );
  return (
    <ul className="pt-break" data-testid={testid}>
      {list.map((row, index) => {
        const share =
          total > 0 && (row.seconds / total) * 100 < 1 ? "<1%" : `${shares[index]}%`;
        return (
          <li
            key={row.label}
            title={`${row.label} · ${formatPlaytime(row.seconds)} · ${share}`}
          >
            <div className="pt-break-top">
              <span className="pt-break-label">{row.label}</span>
              <span className="pt-break-time">
                {formatPlaytime(row.seconds)}
                <em>{share}</em>
              </span>
            </div>
            <span className="pt-break-bar" aria-hidden="true">
              <i style={{ width: `${barWidth(row.seconds, total, 1.5)}%` }} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function HeatmapCard({ daily, importedSeconds }) {
  const heat = heatmapWeeks(daily);
  const head = (
    <div className="pt-card-head">
      <h3 className="card-title">
        <Activity size={15} aria-hidden="true" /> Playtime calendar
      </h3>
      <span className="pt-card-sub">Recorded · last 12 months</span>
    </div>
  );
  if (!heat.activeDays) {
    let emptyText = "No sessions in the last 12 months.";
    if (daily.length === 0)
      emptyText =
        "No sessions recorded yet. Playtime appears here after you launch a game.";
    return (
      <div className="card pt-card pt-heat-card" data-testid="pt-heatmap">
        {head}
        <p className="muted-text pt-empty-line">{emptyText}</p>
        {importedSeconds > 0 && (
          <p className="pt-heat-note">
            {formatPlaytime(importedSeconds)} of imported playtime has no dates, not
            plotted here.
          </p>
        )}
      </div>
    );
  }
  const label = `Play activity over the last 12 months: ${heat.activeDays} active ${heat.activeDays === 1 ? "day" : "days"}, best day ${heat.best.label} with ${formatPlaytime(heat.best.seconds)}`;
  return (
    <div className="card pt-card pt-heat-card" data-testid="pt-heatmap">
      {head}
      <div className="pt-heat-scroll">
        <div className="pt-heat">
          <div className="pt-heat-months" aria-hidden="true">
            {heat.months.map(month => (
              <span
                key={`${month.week}-${month.label}`}
                style={{ gridColumnStart: month.week + 1 }}
              >
                {month.label}
              </span>
            ))}
          </div>
          <div className="pt-heat-body">
            <div className="pt-heat-days" aria-hidden="true">
              <span />
              <span>Mon</span>
              <span />
              <span>Wed</span>
              <span />
              <span>Fri</span>
              <span />
            </div>
            <div className="pt-heat-grid" role="img" aria-label={label}>
              {heat.cells.map(cell =>
                cell.future ? (
                  <span
                    key={cell.key}
                    className="pt-heat-cell is-future"
                    aria-hidden="true"
                  />
                ) : (
                  <span
                    key={cell.key}
                    className={`pt-heat-cell l${cell.level}`}
                    data-date={cell.key}
                    data-seconds={cell.seconds}
                    data-tip={dayFullLabel(dateFromKey(cell.key))}
                    data-tip-sub={playTip(cell.seconds, cell.sessions)}
                  />
                )
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="pt-heat-foot">
        <span className="pt-heat-best">
          Best day <b>{heat.best.label}</b> · {formatPlaytime(heat.best.seconds)}
        </span>
        <span className="pt-heat-legend" aria-hidden="true">
          Less
          {[0, 1, 2, 3, 4].map(level => (
            <i key={level} className={`pt-heat-cell l${level}`} />
          ))}
          More
        </span>
      </div>
      {importedSeconds > 0 && (
        <p className="pt-heat-note">
          {formatPlaytime(importedSeconds)} of imported playtime has no dates, not plotted
          here.
        </p>
      )}
    </div>
  );
}

function SessionsCard({ data }) {
  const stats = data.sessionStats || {
    count: 0,
    avgSeconds: 0,
    longestSeconds: 0,
    activeDays: 0,
  };
  const total = stats.count || 0;
  const streak = longestStreak(data.daily || []);
  const buckets = SESSION_BUCKETS.map(bucket => {
    const found = (data.sessionBuckets || []).find(row => row.key === bucket.key);
    return { ...bucket, count: found ? found.count : 0 };
  });
  const maxCount = Math.max(...buckets.map(bucket => bucket.count), 1);
  return (
    <div className="card pt-card pt-sess-card" data-testid="pt-session-stats">
      <div className="pt-card-head">
        <h3 className="card-title">
          <Timer size={15} aria-hidden="true" /> Sessions
        </h3>
        <span className="pt-card-sub">
          {total > 0
            ? `${formatPlaytime(data.trackedSeconds)} recorded`
            : "None recorded"}
        </span>
      </div>
      {total === 0 ? (
        <p className="muted-text pt-empty-line" data-testid="pt-no-sessions">
          No sessions recorded yet. Playtime above includes imported totals.
        </p>
      ) : (
        <>
          <div className="pt-sfacts">
            <div className="pt-sfact">
              <span className="pt-sfact-label">Average session</span>
              <strong>{formatPlaytime(stats.avgSeconds)}</strong>
            </div>
            <div className="pt-sfact">
              <span className="pt-sfact-label">Longest session</span>
              <strong>{formatPlaytime(stats.longestSeconds)}</strong>
            </div>
            <div className="pt-sfact">
              <span className="pt-sfact-label">Longest streak</span>
              <strong>
                {streak} {streak === 1 ? "day" : "days"}
              </strong>
            </div>
            <div className="pt-sfact">
              <span className="pt-sfact-label">Active days</span>
              <strong>{stats.activeDays}</strong>
            </div>
          </div>
          <div className="pt-hist" data-testid="pt-session-lengths">
            <div className="pt-hist-title">Session lengths</div>
            <div
              className="pt-hist-bars"
              role="img"
              aria-label={`Session lengths: ${buckets.map(bucket => `${bucket.label} ${bucket.count}`).join(", ")}`}
            >
              {buckets.map(bucket => (
                <div
                  key={bucket.key}
                  className={"pt-hist-col" + (bucket.count === 0 ? " is-zero" : "")}
                  data-tip={bucket.label}
                  data-tip-sub={sessionCountLabel(bucket.count)}
                >
                  <span className="pt-hist-count">{bucket.count}</span>
                  <span
                    className="pt-hist-bar"
                    style={{
                      height:
                        bucket.count > 0
                          ? `${Math.max(8, Math.round((bucket.count / maxCount) * 100))}%`
                          : "0%",
                    }}
                  />
                  <span className="pt-hist-label">{bucket.label}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Playtime: two tabs over the same recorded history — Overview (totals, activity, breakdowns, the
 * most-played table, latest sessions, year recap) and Timeline (every session, achievement, added
 * game and first play). Totals come from games.playtime_seconds (imported history included);
 * charts read play_sessions only.
 */
export default function PlaytimePage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === TIMELINE_TAB ? TIMELINE_TAB : "overview";
  const gameId = params.get("game") || "";
  const editParams = mutate =>
    setParams(
      prev => {
        const nextParams = new URLSearchParams(prev);
        mutate(nextParams);
        return nextParams;
      },
      { replace: true }
    );
  const setTab = next =>
    editParams(nextParams => {
      nextParams.delete("game");
      if (next === TIMELINE_TAB) nextParams.set("tab", TIMELINE_TAB);
      else nextParams.delete("tab");
    });
  const pageRef = useRef(null);
  const overviewScrollRef = useRef(0);
  const openGame = id => {
    const scroller = pageRef.current?.closest(".content");
    if (scroller) overviewScrollRef.current = scroller.scrollTop;
    editParams(nextParams => {
      nextParams.set("game", id);
      nextParams.delete("tab");
    });
  };
  const closeGame = () => editParams(nextParams => nextParams.delete("game"));

  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [showAllGames, setShowAllGames] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [qInput, setQInput] = useState("");
  const [dim, setDim] = useState("store");
  const panelRef = useRef(null);

  // The overview, the game drill-in and the Timeline share one scroll container. Opening a game
  // starts it at the top and coming back restores the overview's spot; switching tabs resets.
  const lastViewRef = useRef({ gameId: "", tab: "overview" });
  useLayoutEffect(() => {
    const scroller = pageRef.current?.closest(".content");
    if (!scroller) return;
    const prev = lastViewRef.current;
    if (prev.tab !== tab) scroller.scrollTop = 0;
    else if (gameId && !prev.gameId) scroller.scrollTop = 0;
    else if (!gameId && prev.gameId) scroller.scrollTop = overviewScrollRef.current;
    lastViewRef.current = { gameId, tab };
  }, [gameId, tab]);

  // Collapsing an expanded list clamps the page to its new height — land the reader back on the
  // toggle they just pressed instead of somewhere past the end of the page.
  const wasExpandedRef = useRef({ games: false, sessions: false });
  useEffect(() => {
    const root = panelRef.current;
    if (root && wasExpandedRef.current.games && !showAllGames) {
      root
        .querySelector('[data-testid="pt-games-toggle"]')
        ?.scrollIntoView({ block: "center" });
    }
    wasExpandedRef.current.games = showAllGames;
  }, [showAllGames]);
  useEffect(() => {
    const root = panelRef.current;
    if (root && wasExpandedRef.current.sessions && !showAll) {
      root
        .querySelector('[data-testid="pt-sessions-toggle"]')
        ?.scrollIntoView({ block: "center" });
    }
    wasExpandedRef.current.sessions = showAll;
  }, [showAll]);

  // The name box is debounced; the selects apply at once.
  useEffect(() => {
    if (filters.q === qInput) return undefined;
    const timer = setTimeout(
      () => setFilters(prev => (prev.q === qInput ? prev : { ...prev, q: qInput })),
      220
    );
    return () => clearTimeout(timer);
  }, [qInput, filters.q]);

  useEffect(() => {
    let alive = true;
    api()
      ?.playtime?.({ all: showAll, filters })
      .then(result => {
        if (!alive) return;
        setData(result);
        setError("");
      })
      .catch(e => alive && setError(cleanError(e)));
    return () => {
      alive = false;
    };
  }, [showAll, refresh, filters]);

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setQInput("");
  };
  const removeChip = id => {
    if (id === "q") setQInput("");
    setFilters(prev => ({ ...prev, [id]: id === "installed" ? "all" : "" }));
  };
  const filtersActive = hasActiveFilters(filters);

  // launch-only rows (play_count > 0, zero seconds) are not "played" — the ranking keeps games
  // with recorded playtime so rows and the "N games with playtime" header agree
  const listedGames = (data && data.games) || [];
  const games = listedGames.filter(game => Number(game.seconds) > 0);
  const sessions = (data && data.sessions) || [];
  const top = games[0] || null;
  const imported = data ? Number(data.importedSeconds) || 0 : 0;
  const recorded = data ? Math.max(0, (Number(data.totalSeconds) || 0) - imported) : 0;
  const playedTotal = data ? (data.facets?.total ?? data.playedGames) : 0;
  const hasPlayed = playedTotal > 0;
  let sessionsSub = "None recorded yet";
  if (data && data.sessionCount > 0) {
    sessionsSub = `${data.sessionsGames} ${data.sessionsGames === 1 ? "game" : "games"} with sessions`;
  }
  const perGame =
    data && data.playedGames > 0 ? Number(data.launches) / data.playedGames : null;
  const perGameText =
    perGame === null
      ? "No launches recorded"
      : `${launchRateText(perGame)} per played game`;
  const averageText =
    data && data.playedGames > 0
      ? `${formatPlaytime(Math.round((Number(data.totalSeconds) || 0) / data.playedGames))} average`
      : "No games with playtime yet";
  const summaryText = `Showing ${data ? data.playedGames : 0} of ${playedTotal} played games${
    data && data.totalSeconds > 0 ? ` · ${formatPlaytime(data.totalSeconds)}` : ""
  }`;
  const chips = activeChips(filters);
  const shownGames = showAllGames ? games : games.slice(0, GAMES_PREVIEW);
  // The preview trims to a fixed row count so the card stays roughly level with Most played;
  // "Show all" loads the full session list from the main process.
  const shownSessions = showAll ? sessions : sessions.slice(0, SESSIONS_PREVIEW);
  // Day headers read the main-process daily roll-up so a day split by the 8-row preview (or by
  // the 20-row session page) still reports its true count and total.
  const dayTotals = new Map(
    (data && data.daily ? data.daily : []).map(row => [row.date, row])
  );
  const sessionGroups = groupSessionsByDay(shownSessions).map(group => {
    const day = dayTotals.get(group.key);
    if (!day) return group;
    return {
      ...group,
      count: Number(day.sessions) || group.count,
      totalSeconds: Number(day.seconds) || group.totalSeconds,
    };
  });
  const maxSessionSeconds = Math.max(
    ...shownSessions.map(session => Number(session.seconds) || 0),
    1
  );
  const canExpandSessions = sessions.length > SESSIONS_PREVIEW;
  const sessionsCopy = sessionsCardCopy(data, showAll);

  // The switchable breakdown card reads one dimension at a time.
  const dimRows =
    {
      store: (data && data.stores) || [],
      genre: (data && data.genres) || [],
      style: (data && data.styles) || [],
    }[dim] || [];
  const dimInfo = BREAKDOWN_INFO[dim] || BREAKDOWN_INFO.store;
  const dimBreakdown = breakdownList(dimRows);
  const dimCategories = dimRows.length;
  const breakMeta =
    dimBreakdown.total > 0
      ? `${formatPlaytime(dimBreakdown.total)} across ${dimCategories} ${dimCategories === 1 ? dimInfo.one : dimInfo.many}`
      : "";

  // Sticky section jump bar: the scroll-spy and jump landings live in useSectionNav (shared with
  // Achievements). The strip only exists once the overview has sections to jump to.
  const hasSections = Boolean(data) && listedGames.length > 0;
  const { section, jumpTo } = useSectionNav({
    sections: SECTIONS,
    idPrefix: "pt-sec-",
    enabled: hasSections && tab === "overview" && !gameId,
    rootRef: panelRef,
  });

  return (
    <article className="page page-wide pt-page" data-testid="playtime-page" ref={pageRef}>
      <div className="pt-head">
        <div className="pt-head-text">
          <h1 className="page-title">Playtime</h1>
          <p className="page-lede">How long you play, what you play and when.</p>
        </div>
        <TabBar tab={tab} onChange={setTab} />
      </div>

      {tab === TIMELINE_TAB ? (
        <TimelinePanel />
      ) : gameId ? (
        <GameActivity
          gameId={gameId}
          onBack={closeGame}
          onChanged={() => setRefresh(value => value + 1)}
        />
      ) : (
        <div className="pt-panel" data-testid="pt-overview" ref={panelRef}>
          {error && <p className="form-error">{error}</p>}
          {!data && !error && <p className="page-lede">Loading…</p>}

          {data && (
            <>
              {listedGames.length === 0 ? (
                <PlaytimeEmpty filtered={filtersActive} onClear={clearFilters} />
              ) : (
                <>
                  <SectionNav
                    sections={SECTIONS}
                    active={section}
                    onJump={jumpTo}
                    label="Playtime sections"
                    testid="pt-secnav"
                  />

                  <section
                    className="card pt-summary"
                    id="pt-sec-summary"
                    data-testid="pt-stats"
                  >
                    <div className="pt-summary-lead">
                      <div className="pt-summary-eyebrow">
                        <span className="pt-fact-label">Total playtime</span>
                        {filtersActive && <span className="pt-filter-tag">Filtered</span>}
                      </div>
                      <strong className="pt-summary-total" data-testid="pt-total">
                        {formatPlaytime(data.totalSeconds)}
                      </strong>
                      <div className="pt-split" aria-hidden="true">
                        <span
                          className="pt-split-rec"
                          style={{ flexGrow: recorded, minWidth: recorded > 0 ? 6 : 0 }}
                        />
                        <span
                          className="pt-split-imp"
                          style={{ flexGrow: imported, minWidth: imported > 0 ? 6 : 0 }}
                        />
                      </div>
                      <p className="pt-split-legend">
                        <span className="pt-legend-rec" data-testid="pt-recorded">
                          <i aria-hidden="true" />{" "}
                          {recorded > 0
                            ? `${formatPlaytime(recorded)} recorded`
                            : "Nothing recorded yet"}
                        </span>
                        {imported > 0 && (
                          <span
                            className="pt-legend-imp"
                            data-testid="pt-imported"
                            title="Imported playtime carries no session dates"
                          >
                            <i aria-hidden="true" /> {formatPlaytime(imported)} imported
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="pt-summary-facts">
                      <div className="pt-fact">
                        <span className="pt-fact-label">Games played</span>
                        <strong className="pt-fact-value" data-testid="pt-played">
                          {data.playedGames}
                        </strong>
                        <span className="pt-fact-sub">{averageText}</span>
                      </div>
                      <div className="pt-fact">
                        <span
                          className="pt-fact-label"
                          title="Times games were opened — imported counts included"
                        >
                          Launches
                        </span>
                        <strong className="pt-fact-value" data-testid="pt-launches">
                          {data.launches}
                        </strong>
                        <span className="pt-fact-sub">{perGameText}</span>
                      </div>
                      <div className="pt-fact">
                        <span
                          className="pt-fact-label"
                          title="Sessions timed by MySweetLauncher — imported totals have no session dates"
                        >
                          Sessions recorded
                        </span>
                        <strong className="pt-fact-value" data-testid="pt-session-count">
                          {data.sessionCount}
                        </strong>
                        <span className="pt-fact-sub">{sessionsSub}</span>
                      </div>
                      <div className="pt-fact pt-fact-top">
                        <span className="pt-fact-label">Most played</span>
                        <button
                          type="button"
                          className="pt-topline pt-topline-btn"
                          disabled={!top}
                          title={top ? `Open ${top.name} activity` : undefined}
                          data-testid="pt-top-open"
                          onClick={() => top && openGame(top.id)}
                        >
                          {top ? (
                            <GameIcon
                              gameId={top.id}
                              name={top.name}
                              hasIcon={top.icon}
                              updatedAt={top.updatedAt}
                            />
                          ) : null}
                          <strong className="pt-topline-name" data-testid="pt-top">
                            {top ? top.name : "None yet"}
                          </strong>
                        </button>
                        <span className="pt-fact-sub">
                          {top
                            ? `${formatPlaytime(top.seconds)} · ${shareLabel(top.seconds, Number(data.totalSeconds) || 0)}`
                            : "Not enough playtime yet"}
                        </span>
                      </div>
                    </div>
                    {data.lastSessionAt && (
                      <p className="pt-summary-foot" data-testid="pt-last-session">
                        <History size={12} aria-hidden="true" /> Last recorded session:{" "}
                        {shortDate(data.lastSessionAt)}
                      </p>
                    )}
                  </section>

                  <section
                    className="pt-sec"
                    id="pt-sec-activity"
                    data-testid="pt-activity"
                  >
                    <BandHead
                      title="Activity"
                      desc="Recorded play per day and how your sessions run."
                    />
                    <div className="pt-activity-row">
                      <HeatmapCard daily={data.daily || []} importedSeconds={imported} />
                      <SessionsCard data={data} />
                    </div>
                  </section>

                  <section
                    className="pt-sec"
                    id="pt-sec-breakdown"
                    data-testid="pt-analytics"
                  >
                    <BandHead
                      title="Breakdown"
                      desc="Where your playtime went — by store, genre or play style."
                    />
                    <div className="card pt-break-card" data-testid="pt-breakdown">
                      <div className="pt-break-head">
                        <TabBar
                          tab={dim}
                          onChange={setDim}
                          items={BREAKDOWNS}
                          label="Breakdown dimension"
                          testidPrefix="pt-break"
                          compact
                        />
                        {breakMeta ? (
                          <span className="pt-card-sub" data-testid="pt-break-meta">
                            {breakMeta}
                          </span>
                        ) : null}
                      </div>
                      <BreakdownList
                        breakdown={dimBreakdown}
                        empty={dimInfo.empty}
                        testid={`pt-by-${dim}`}
                      />
                    </div>
                  </section>

                  <section className="pt-sec" id="pt-sec-games">
                    <BandHead
                      title="Games"
                      desc="The games you play most, and your latest recorded sessions."
                      meta={`${games.length} ${games.length === 1 ? "game" : "games"} with playtime`}
                    />
                    <div className="pt-games-filters">
                      {hasPlayed && (
                        <>
                          <div className="pt-filters" data-testid="pt-filters">
                            <label className="pt-fsearch">
                              <Search size={14} aria-hidden="true" />
                              <input
                                type="search"
                                data-testid="pt-filter-q"
                                value={qInput}
                                placeholder="Filter by name"
                                aria-label="Filter games by name"
                                onChange={event => setQInput(event.target.value)}
                              />
                            </label>
                            <div
                              className="pt-fseg"
                              role="group"
                              aria-label="Installation"
                            >
                              {INSTALLED_FILTERS.map(([value, label]) => (
                                <button
                                  key={value}
                                  type="button"
                                  className={
                                    "pt-fseg-btn" +
                                    (filters.installed === value ? " on" : "")
                                  }
                                  data-testid={`pt-filter-installed-${value}`}
                                  aria-pressed={filters.installed === value}
                                  onClick={() =>
                                    setFilters(prev => ({ ...prev, installed: value }))
                                  }
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            <Select
                              data-testid="pt-filter-store"
                              className="pt-fselect"
                              value={filters.store}
                              aria-label="Store"
                              onChange={event =>
                                setFilters(prev => ({
                                  ...prev,
                                  store: event.target.value,
                                }))
                              }
                            >
                              <option value="">All stores</option>
                              {(data.facets?.stores || []).map(item => (
                                <option
                                  key={item.label}
                                  value={item.label}
                                >{`${item.label} (${item.count})`}</option>
                              ))}
                            </Select>
                            <Select
                              data-testid="pt-filter-genre"
                              className="pt-fselect"
                              value={filters.genre}
                              aria-label="Genre"
                              onChange={event =>
                                setFilters(prev => ({
                                  ...prev,
                                  genre: event.target.value,
                                }))
                              }
                            >
                              <option value="">All genres</option>
                              {(data.facets?.genres || []).map(item => (
                                <option
                                  key={item.label}
                                  value={item.label}
                                >{`${item.label} (${item.count})`}</option>
                              ))}
                            </Select>
                            <Select
                              data-testid="pt-filter-style"
                              className="pt-fselect"
                              value={filters.style}
                              aria-label="Play style"
                              onChange={event =>
                                setFilters(prev => ({
                                  ...prev,
                                  style: event.target.value,
                                }))
                              }
                            >
                              <option value="">All play styles</option>
                              {(data.facets?.styles || []).map(item => (
                                <option
                                  key={item.label}
                                  value={item.label}
                                >{`${item.label} (${item.count})`}</option>
                              ))}
                            </Select>
                          </div>
                          {filtersActive && (
                            <div className="pt-filterline">
                              <div className="pt-chips" data-testid="pt-filter-chips">
                                {chips.map(chip => (
                                  <button
                                    key={chip.id}
                                    type="button"
                                    className="pt-chip"
                                    data-testid={`pt-chip-${chip.id}`}
                                    aria-label={`Remove filter: ${chip.text}`}
                                    onClick={() => removeChip(chip.id)}
                                  >
                                    <span>{chip.text}</span>
                                    <X size={11} aria-hidden="true" />
                                  </button>
                                ))}
                              </div>
                              <div className="pt-filter-right">
                                <p
                                  className="pt-filter-summary"
                                  data-testid="pt-filter-summary"
                                >
                                  {summaryText}
                                </p>
                                <button
                                  type="button"
                                  className="pt-fclear"
                                  data-testid="pt-filter-clear"
                                  onClick={clearFilters}
                                >
                                  Clear filters
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                    <div
                      className={
                        "pt-two-col" +
                        (sessions.length > 0 ? "" : " is-single") +
                        (showAllGames && !showAll ? " is-sticky-sess" : "")
                      }
                    >
                      <section className="card pt-ranked" data-testid="pt-games">
                        <div className="pt-card-head">
                          <h3 className="card-title">
                            <Trophy size={15} aria-hidden="true" /> Most played
                          </h3>
                        </div>
                        {shownGames.length === 0 && (
                          <p className="muted-text pt-empty-line">
                            No games with recorded playtime.
                          </p>
                        )}
                        {shownGames.length > 0 && (
                          <div className="pt-rowhead" aria-hidden="true">
                            <span />
                            <span />
                            <span>Game</span>
                            <span>Playtime</span>
                            <span>Share</span>
                            <span>Last played</span>
                            <span />
                          </div>
                        )}
                        <ul className="pt-list">
                          {shownGames.map((game, index) => (
                            <li
                              key={game.id}
                              className="pt-row is-clickable"
                              data-testid={`pt-row-${index}`}
                              onClick={() => openGame(game.id)}
                            >
                              <span className="pt-rank">{index + 1}</span>
                              <GameIcon
                                gameId={game.id}
                                name={game.name}
                                hasIcon={game.icon}
                                updatedAt={game.updatedAt}
                              />
                              <div className="pt-title-cell">
                                <button
                                  type="button"
                                  className="pt-name pt-name-btn"
                                  title={`Open ${game.name} activity`}
                                  onClick={event => {
                                    event.stopPropagation();
                                    openGame(game.id);
                                  }}
                                >
                                  {game.name}
                                </button>
                                <span className="pt-bar" aria-hidden="true">
                                  <i
                                    style={{
                                      width: `${barWidth(game.seconds, data.totalSeconds, 1.2)}%`,
                                    }}
                                  />
                                </span>
                              </div>
                              <span
                                className="pt-hours"
                                data-testid={`pt-hours-${index}`}
                              >
                                {formatPlaytime(game.seconds)}
                              </span>
                              <span className="pt-share">
                                {shareLabel(game.seconds, data.totalSeconds)}
                              </span>
                              <span className="pt-last">
                                {shortDate(game.lastPlayedAt)}
                              </span>
                              <button
                                type="button"
                                className="pt-edit"
                                data-testid={`pt-edit-${index}`}
                                aria-label={`Correct playtime for ${game.name}`}
                                title="Correct playtime"
                                onClick={event => {
                                  event.stopPropagation();
                                  setEditing({
                                    id: game.id,
                                    name: game.name,
                                    playtimeSeconds: game.seconds,
                                    playCount: game.playCount,
                                  });
                                }}
                              >
                                <Pencil size={12} aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                        {games.length > GAMES_PREVIEW && (
                          <button
                            type="button"
                            className="pt-more"
                            data-testid="pt-games-toggle"
                            onClick={() => setShowAllGames(value => !value)}
                          >
                            {showAllGames
                              ? `Show top ${GAMES_PREVIEW}`
                              : `Show all ${games.length} games`}
                          </button>
                        )}
                      </section>

                      {sessions.length > 0 && (
                        <section className="card pt-sessions" data-testid="pt-sessions">
                          <div className="pt-card-head">
                            <h3 className="card-title">
                              <Play size={15} aria-hidden="true" /> {sessionsCopy.title}
                            </h3>
                            {canExpandSessions && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                data-testid="pt-sessions-toggle"
                                onClick={() => setShowAll(value => !value)}
                              >
                                {sessionsCopy.toggle}
                              </button>
                            )}
                          </div>
                          <div className="pt-sess-groups">
                            {sessionGroups.map(group => {
                              const hiddenRows = hiddenSessionRows(group);
                              return (
                                <div
                                  className="pt-sess-group"
                                  key={group.key}
                                  data-testid="pt-sess-group"
                                >
                                  <div className="pt-sess-head">
                                    <span className="pt-sess-day">{group.label}</span>
                                    <span className="pt-sess-total">
                                      {group.count}{" "}
                                      {group.count === 1 ? "session" : "sessions"} ·{" "}
                                      {group.totalSeconds > 0
                                        ? formatPlaytime(group.totalSeconds)
                                        : "0m"}
                                    </span>
                                  </div>
                                  <ul className="pt-list pt-session-list">
                                    {group.items.map(session => (
                                      <li
                                        key={session.id}
                                        className="pt-session is-clickable"
                                        data-testid="pt-session-row"
                                        onClick={() => openGame(session.gameId)}
                                      >
                                        <span
                                          className="pt-session-time"
                                          data-tip={`${timeOf(session.startedAt)} – ${timeOf(sessionEnd(session))}`}
                                          data-tip-sub={shortDate(session.startedAt)}
                                        >
                                          {timeOf(session.startedAt)}
                                        </span>
                                        <GameIcon
                                          gameId={session.gameId}
                                          name={session.name}
                                          hasIcon={session.icon}
                                          updatedAt={session.updatedAt}
                                        />
                                        <button
                                          type="button"
                                          className="pt-name pt-name-btn"
                                          title={`Open ${session.name} activity`}
                                          onClick={event => {
                                            event.stopPropagation();
                                            openGame(session.gameId);
                                          }}
                                        >
                                          {session.name}
                                        </button>
                                        <span
                                          className="pt-session-bar"
                                          aria-hidden="true"
                                        >
                                          <i
                                            style={{
                                              width:
                                                Number(session.seconds) > 0
                                                  ? `${Math.max(5, Math.round(((Number(session.seconds) || 0) / maxSessionSeconds) * 100))}%`
                                                  : "0%",
                                            }}
                                          />
                                        </span>
                                        <span className="pt-hours">
                                          {Number(session.seconds) > 0
                                            ? formatPlaytime(session.seconds)
                                            : "0m"}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                  {hiddenRows > 0 &&
                                    (showAll ? (
                                      <p className="pt-sess-more">
                                        +{hiddenRows} more on this day
                                        {sessionsCopy.cappedNote}
                                      </p>
                                    ) : (
                                      <button
                                        type="button"
                                        className="pt-sess-more"
                                        data-testid="pt-sess-more"
                                        onClick={() => setShowAll(true)}
                                      >
                                        +{hiddenRows} more on this day,{" "}
                                        {sessionsCopy.expand}
                                      </button>
                                    ))}
                                </div>
                              );
                            })}
                          </div>
                          <div className="pt-sess-foot">
                            <button
                              type="button"
                              className="pt-sess-link"
                              data-testid="pt-sessions-timeline"
                              onClick={() => setTab(TIMELINE_TAB)}
                            >
                              <History size={13} aria-hidden="true" /> Open the timeline
                            </button>
                          </div>
                        </section>
                      )}
                    </div>
                  </section>

                  <section className="pt-sec" id="pt-sec-year" data-testid="pt-year">
                    <BandHead title="Year in review" />
                    <YearReview key={refresh} filters={filters} />
                  </section>
                </>
              )}
            </>
          )}

          {editing && (
            <PlaytimeDialog
              game={editing}
              onClose={() => setEditing(null)}
              onSaved={async () => {
                setEditing(null);
                setRefresh(value => value + 1);
              }}
            />
          )}
        </div>
      )}
    </article>
  );
}
