import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, Clock, Database, Gamepad2, History, Pencil, Play, Rocket, Search, Timer, Trophy } from "lucide-react";
import { cleanError } from "./GameForm.jsx";
import { formatPlaytime } from "./playtimeFormat.mjs";
import PlaytimeDialog from "./PlaytimeDialog.jsx";
import { GameIcon } from "./GameIcon.jsx";
import { YearReview } from "./yearReview.jsx";
import {
  SESSION_BUCKETS,
  barWidth,
  dateFromKey,
  dayFullLabel,
  groupSessionsByDay,
  heatmapWeeks,
  longestStreak,
  shareLabel,
  wholeShares,
} from "./playtimeStats.mjs";
import Select from "./Select.jsx";

const api = () => window.electron?.msp?.library;
const GAMES_PREVIEW = 10;
const SESSIONS_PREVIEW = 8;
const EMPTY_FILTERS = { installed: "all", store: "", genre: "", style: "", q: "" };
const INSTALLED_FILTERS = [
  ["all", "All"],
  ["installed", "Installed"],
  ["missing", "Not installed"],
];

const shortDate = iso => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
};

const timeOf = iso => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
};

const sessionEnd = session => {
  if (session.endedAt) return session.endedAt;
  const start = new Date(session.startedAt).getTime();
  return Number.isFinite(start) ? new Date(start + (Number(session.seconds) || 0) * 1000).toISOString() : session.startedAt;
};

const sessionCountLabel = count => `${count} ${count === 1 ? "session" : "sessions"}`;

/** Tooltip sub-line for a chart mark: playtime plus session count. */
const playTip = (seconds, sessions) => {
  if (!(seconds > 0)) return "No play";
  return sessions > 0 ? `${formatPlaytime(seconds)} · ${sessionCountLabel(sessions)}` : formatPlaytime(seconds);
};

function BreakdownCard({ title, rows, empty, testid }) {
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  const top = rows.slice(0, 6);
  const rest = rows.slice(6).reduce((sum, row) => sum + row.seconds, 0);
  const list = rest > 0 ? [...top, { label: "Other", seconds: rest }] : top;
  const shares = wholeShares(list.map(row => (total > 0 ? (row.seconds / total) * 100 : 0)));
  return (
    <div className="card pt-card" data-testid={testid}>
      <div className="pt-card-head">
        <h2 className="card-title">{title}</h2>
        {list.length > 0 ? <span className="pt-card-sub">{formatPlaytime(total)}</span> : null}
      </div>
      {list.length === 0 ? (
        <p className="muted-text pt-empty-line">{empty}</p>
      ) : (
        <ul className="pt-break">
          {list.map((row, index) => {
            const share = total > 0 && (row.seconds / total) * 100 < 1 ? "<1%" : `${shares[index]}%`;
            return (
              <li key={row.label} title={`${row.label} · ${formatPlaytime(row.seconds)} · ${share}`}>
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
      )}
    </div>
  );
}

function HeatmapCard({ daily, importedSeconds }) {
  const heat = heatmapWeeks(daily);
  const head = (
    <div className="pt-card-head">
      <h2 className="card-title">
        <Activity size={15} aria-hidden="true" /> Activity
      </h2>
      <span className="pt-card-sub">Last 12 months</span>
    </div>
  );
  if (!heat.activeDays) {
    let emptyText = "No sessions in the last 12 months.";
    if (daily.length === 0) emptyText = "No sessions recorded yet. Playtime appears here after you launch a game.";
    return (
      <div className="card pt-card pt-heat-card" data-testid="pt-heatmap">
        {head}
        <p className="muted-text pt-empty-line">{emptyText}</p>
        {importedSeconds > 0 && (
          <p className="pt-heat-note">{formatPlaytime(importedSeconds)} of imported playtime has no dates, not plotted here.</p>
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
              <span key={`${month.week}-${month.label}`} style={{ gridColumnStart: month.week + 1 }}>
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
                  <span key={cell.key} className="pt-heat-cell is-future" aria-hidden="true" />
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
          {formatPlaytime(importedSeconds)} of imported playtime has no dates, not plotted here.
        </p>
      )}
    </div>
  );
}

function SessionsCard({ data }) {
  const stats = data.sessionStats || { count: 0, avgSeconds: 0, longestSeconds: 0, activeDays: 0 };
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
        <h2 className="card-title">
          <Timer size={15} aria-hidden="true" /> Sessions
        </h2>
        <span className="pt-card-sub">{total > 0 ? `${formatPlaytime(data.trackedSeconds)} recorded` : "None recorded"}</span>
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
                    style={{ height: bucket.count > 0 ? `${Math.max(8, Math.round((bucket.count / maxCount) * 100))}%` : "0%" }}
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
 * Playtime dashboard: totals across the library, the activity calendar, session analytics,
 * breakdowns, the most-played ranking, the recorded sessions and the year recap. Totals come
 * from games.playtime_seconds (imported history included); charts read play_sessions only.
 */
export default function PlaytimePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [showAllGames, setShowAllGames] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [qInput, setQInput] = useState("");

  // The name box is debounced; the selects apply at once.
  useEffect(() => {
    if (filters.q === qInput) return undefined;
    const timer = setTimeout(() => setFilters(prev => (prev.q === qInput ? prev : { ...prev, q: qInput })), 220);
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
  const filtersActive = Boolean(
    filters.installed !== "all" || filters.store || filters.genre || filters.style || filters.q
  );

  // launch-only rows (play_count > 0, zero seconds) are not "played" — the ranking keeps games
  // with recorded playtime so rows and the "N games with playtime" header agree
  const listedGames = (data && data.games) || [];
  const games = listedGames.filter(game => Number(game.seconds) > 0);
  const sessions = (data && data.sessions) || [];
  const top = games[0] || null;
  const imported = data ? Number(data.importedSeconds) || 0 : 0;
  const recorded = data ? Math.max(0, (Number(data.totalSeconds) || 0) - imported) : 0;
  let totalSub = "Nothing played yet";
  if (data && data.totalSeconds > 0) {
    totalSub = `${formatPlaytime(recorded)} recorded`;
    if (imported > 0) totalSub += ` · ${formatPlaytime(imported)} imported`;
  }
  let sessionsSub = "None recorded yet";
  if (data && data.sessionCount > 0) {
    sessionsSub = `${data.sessionsGames} ${data.sessionsGames === 1 ? "game" : "games"} with sessions`;
  }
  const perGame = data && data.playedGames > 0 ? Number(data.launches) / data.playedGames : null;
  const perGameText = perGame === null ? "No launches recorded" : `${perGame > 0 && perGame < 0.1 ? "<0.1" : perGame.toFixed(1)} per played game`;
  const shownGames = showAllGames ? games : games.slice(0, GAMES_PREVIEW);
  // The preview trims to a fixed row count so the card stays roughly level with Most played;
  // "Show all" loads the full session list from the main process.
  const shownSessions = showAll ? sessions : sessions.slice(0, SESSIONS_PREVIEW);
  // Day headers read the main-process daily roll-up so a day split by the 8-row preview (or by
  // the 20-row session page) still reports its true count and total.
  const dayTotals = new Map((data && data.daily ? data.daily : []).map(row => [row.date, row]));
  const sessionGroups = groupSessionsByDay(shownSessions).map(group => {
    const day = dayTotals.get(group.key);
    if (!day) return group;
    return { ...group, count: Number(day.sessions) || group.count, totalSeconds: Number(day.seconds) || group.totalSeconds };
  });
  const maxSessionSeconds = Math.max(...shownSessions.map(session => Number(session.seconds) || 0), 1);
  const canExpandSessions = sessions.length > SESSIONS_PREVIEW;

  return (
    <article className="page page-wide pt-page" data-testid="playtime-page">
      <div className="lib-head">
        <div>
          <div className="page-eyebrow">Stats</div>
          <h1 className="page-title">Playtime</h1>
        </div>
      </div>
      <p className="page-lede">How long you’ve played: totals, the most-played games and the latest sessions.</p>

      {error && <p className="form-error">{error}</p>}

      {!data && !error && <p className="page-lede">Loading…</p>}

      {data && (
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
            <div className="pt-fseg" role="group" aria-label="Installation">
              {INSTALLED_FILTERS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={"pt-fseg-btn" + (filters.installed === value ? " on" : "")}
                  data-testid={`pt-filter-installed-${value}`}
                  aria-pressed={filters.installed === value}
                  onClick={() => setFilters(prev => ({ ...prev, installed: value }))}
                >
                  {label}
                </button>
              ))}
            </div>
            <Select
              data-testid="pt-filter-store"
              className="pt-fselect"
              value={filters.store}
              onChange={event => setFilters(prev => ({ ...prev, store: event.target.value }))}
            >
              <option value="">All stores</option>
              {(data.facets?.stores || []).map(item => (
                <option key={item.label} value={item.label}>{`${item.label} (${item.count})`}</option>
              ))}
            </Select>
            <Select
              data-testid="pt-filter-genre"
              className="pt-fselect"
              value={filters.genre}
              onChange={event => setFilters(prev => ({ ...prev, genre: event.target.value }))}
            >
              <option value="">All genres</option>
              {(data.facets?.genres || []).map(item => (
                <option key={item.label} value={item.label}>{`${item.label} (${item.count})`}</option>
              ))}
            </Select>
            <Select
              data-testid="pt-filter-style"
              className="pt-fselect"
              value={filters.style}
              onChange={event => setFilters(prev => ({ ...prev, style: event.target.value }))}
            >
              <option value="">All play styles</option>
              {(data.facets?.styles || []).map(item => (
                <option key={item.label} value={item.label}>{`${item.label} (${item.count})`}</option>
              ))}
            </Select>
            {filtersActive && (
              <button type="button" className="pt-fclear" data-testid="pt-filter-clear" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
          {filtersActive && (
            <p className="pt-filter-summary" data-testid="pt-filter-summary">
              Showing {data.playedGames} of {data.facets?.total ?? data.playedGames} played games · {formatPlaytime(data.totalSeconds)}
            </p>
          )}
          <div className="pt-stats" data-testid="pt-stats">
            <div className="pt-stat card">
              <span className="pt-stat-top">
                <span className="pt-stat-label">Total playtime</span>
                <Clock size={14} aria-hidden="true" className="pt-stat-ico" />
              </span>
              <strong data-testid="pt-total">{formatPlaytime(data.totalSeconds)}</strong>
              <span className="pt-stat-sub">{totalSub}</span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-top">
                <span className="pt-stat-label">Games played</span>
                <Gamepad2 size={14} aria-hidden="true" className="pt-stat-ico" />
              </span>
              <strong data-testid="pt-played">{data.playedGames}</strong>
              <span className="pt-stat-sub">
                {data.playedGames > 0
                  ? `${formatPlaytime(Math.round((Number(data.totalSeconds) || 0) / data.playedGames))} average`
                  : "No games with playtime yet"}
              </span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-top">
                <span className="pt-stat-label">Launches</span>
                <Rocket size={14} aria-hidden="true" className="pt-stat-ico" />
              </span>
              <strong data-testid="pt-launches">{data.launches}</strong>
              <span className="pt-stat-sub">{perGameText}</span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-top">
                <span className="pt-stat-label">Sessions recorded</span>
                <Timer size={14} aria-hidden="true" className="pt-stat-ico" />
              </span>
              <strong data-testid="pt-session-count">{data.sessionCount}</strong>
              <span className="pt-stat-sub">{sessionsSub}</span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-top">
                <span className="pt-stat-label">Most played</span>
                <Trophy size={14} aria-hidden="true" className="pt-stat-ico" />
              </span>
              <span className="pt-topline">
                {top ? <GameIcon gameId={top.id} name={top.name} hasIcon={top.icon} updatedAt={top.updatedAt} /> : null}
                <strong data-testid="pt-top" title={top ? top.name : undefined}>
                  {top ? top.name : "None yet"}
                </strong>
              </span>
              <span className="pt-stat-sub">
                {top
                  ? `${formatPlaytime(top.seconds)} · ${shareLabel(top.seconds, Number(data.totalSeconds) || 0)} of total`
                  : "Not enough playtime yet"}
              </span>
            </div>
          </div>

          {(imported > 0 || data.lastSessionAt) && (
            <p className="pt-coverage" data-testid="pt-coverage">
              {imported > 0 && (
                <span data-testid="pt-imported">
                  <Database size={12} aria-hidden="true" /> {formatPlaytime(imported)} imported with no session dates
                </span>
              )}
              {data.lastSessionAt && (
                <span data-testid="pt-last-session">
                  <History size={12} aria-hidden="true" /> Last recorded session: {shortDate(data.lastSessionAt)}
                </span>
              )}
            </p>
          )}

          {listedGames.length === 0 && filtersActive ? (
            <div className="card pt-empty" data-testid="pt-filter-empty">
              <h2 className="card-title">
                <Search size={15} aria-hidden="true" /> No games match these filters
              </h2>
              <p className="muted-text">Try another store, genre or name, or clear the filters to see everything.</p>
              <button type="button" className="btn btn-sm btn-primary" data-testid="pt-filter-empty-clear" onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          ) : listedGames.length === 0 ? (
            <div className="card pt-empty" data-testid="pt-empty">
              <h2 className="card-title">
                <Clock size={15} aria-hidden="true" /> No playtime yet
              </h2>
              <p className="muted-text">
                Play a game from your library and it shows up here. Playtime comes from launches and imported
                play sessions.
              </p>
              <Link className="btn btn-sm btn-primary" to="/library">
                <Gamepad2 size={14} aria-hidden="true" /> Open library
              </Link>
            </div>
          ) : (
            <>
              <section className="pt-activity-row" data-testid="pt-activity">
                <HeatmapCard daily={data.daily || []} importedSeconds={imported} />
                <SessionsCard data={data} />
              </section>

              <section className="pt-analytics pt-breakdowns" data-testid="pt-analytics">
                <BreakdownCard
                  title="By store"
                  rows={data.stores || []}
                  empty="Played games have no store categories."
                  testid="pt-by-store"
                />
                <BreakdownCard
                  title="By genre"
                  rows={data.genres || []}
                  empty="Played games have no Playable categories."
                  testid="pt-by-genre"
                />
                <BreakdownCard
                  title="By play style"
                  rows={data.styles || []}
                  empty="Played games have no Playable categories."
                  testid="pt-by-style"
                />
              </section>

              <div className={"pt-two-col" + (sessions.length > 0 ? "" : " is-single")}>
                <section className="card pt-ranked" data-testid="pt-games">
                  <div className="pt-card-head">
                    <h2 className="card-title">
                      <Trophy size={15} aria-hidden="true" /> Most played
                    </h2>
                    <span className="pt-card-sub">
                      {games.length} {games.length === 1 ? "game" : "games"} with playtime
                    </span>
                  </div>
                  {shownGames.length === 0 && (
                    <p className="muted-text pt-empty-line">No games with recorded playtime.</p>
                  )}
                  <ul className="pt-list">
                    {shownGames.map((game, index) => (
                      <li key={game.id} className="pt-row" data-testid={`pt-row-${index}`}>
                        <span className="pt-rank">{index + 1}</span>
                        <GameIcon gameId={game.id} name={game.name} hasIcon={game.icon} updatedAt={game.updatedAt} />
                        <Link className="pt-name" title={game.name} to={`/library/${game.id}`}>
                          {game.name}
                        </Link>
                        <span className="pt-bar" aria-hidden="true">
                          {/* bar length is the share of total playtime, matching the share label */}
                          <i style={{ width: `${barWidth(game.seconds, data.totalSeconds, 1.2)}%` }} />
                        </span>
                        <span className="pt-hours" data-testid={`pt-hours-${index}`}>{formatPlaytime(game.seconds)}</span>
                        <span className="pt-share">{shareLabel(game.seconds, data.totalSeconds)}</span>
                        <span className="pt-last">{shortDate(game.lastPlayedAt)}</span>
                        <button
                          type="button"
                          className="pt-edit"
                          data-testid={`pt-edit-${index}`}
                          aria-label={`Correct playtime for ${game.name}`}
                          title="Correct playtime"
                          onClick={() =>
                            setEditing({
                              id: game.id,
                              name: game.name,
                              playtimeSeconds: game.seconds,
                              playCount: game.playCount,
                            })
                          }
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
                      {showAllGames ? `Show top ${GAMES_PREVIEW}` : `Show all ${games.length} games`}
                    </button>
                  )}
                </section>

                {sessions.length > 0 && (
                  <section className="card pt-sessions" data-testid="pt-sessions">
                    <div className="pt-card-head">
                      <h2 className="card-title">
                        <Play size={15} aria-hidden="true" />{" "}
                        {showAll
                          ? data.sessionAllCap && data.sessionCount > data.sessionAllCap
                            ? `Latest ${data.sessionAllCap} sessions`
                            : "All sessions"
                          : "Recent sessions"}
                      </h2>
                      {canExpandSessions && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="pt-sessions-toggle"
                          onClick={() => setShowAll(value => !value)}
                        >
                          {showAll ? "Show recent" : `Show all ${data.sessionCount}`}
                        </button>
                      )}
                    </div>
                    <div className="pt-sess-groups">
                      {sessionGroups.map(group => (
                        <div className="pt-sess-group" key={group.key} data-testid="pt-sess-group">
                          <div className="pt-sess-head">
                            <span className="pt-sess-day">{group.label}</span>
                            <span className="pt-sess-total">
                              {group.count} {group.count === 1 ? "session" : "sessions"} · {group.totalSeconds > 0 ? formatPlaytime(group.totalSeconds) : "0m"}
                            </span>
                          </div>
                          <ul className="pt-list pt-session-list">
                            {group.items.map(session => (
                              <li key={session.id} className="pt-session" data-testid="pt-session-row">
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
                                <Link className="pt-name" title={session.name} to={`/library/${session.gameId}`}>
                                  {session.name}
                                </Link>
                                <span className="pt-session-bar" aria-hidden="true">
                                  <i
                                    style={{
                                      width: `${Math.max(5, Math.round(((Number(session.seconds) || 0) / maxSessionSeconds) * 100))}%`,
                                    }}
                                  />
                                </span>
                                <span className="pt-hours">{Number(session.seconds) > 0 ? formatPlaytime(session.seconds) : "0m"}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>

              <YearReview key={refresh} filters={filters} />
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
        </>
      )}
    </article>
  );
}
