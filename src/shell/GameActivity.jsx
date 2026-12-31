import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Pencil,
  Play,
} from "lucide-react";
import { cleanError } from "./GameForm.jsx";
import { GameIcon } from "./GameIcon.jsx";
import { formatPlaytime } from "./playtimeFormat.mjs";
import PlaytimeDialog from "./PlaytimeDialog.jsx";
import {
  dateFromKey,
  dayFullLabel,
  playTip,
  sessionCountLabel,
} from "./playtimeStats.mjs";
import {
  clockTime,
  defaultMonth,
  monthDay,
  monthDays,
  monthSessions,
  monthStrip,
  monthTitle,
  playedMonths,
  sessionEndIso,
} from "./gameActivity.mjs";
import { MONTHS_LONG } from "./timelineStats.mjs";

const fmtDayYear = dateKey => {
  const date = dateFromKey(dateKey);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

/**
 * One game's activity, opened from the Playtime tab: a month stepper over the months that have
 * recorded play, the month's day chart, its facts, the session log and a 12-month strip.
 */
export default function GameActivity({ gameId, onBack, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [month, setMonth] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    setData(null);
    setMonth("");
    setError("");
  }, [gameId]);

  useEffect(() => {
    let alive = true;
    window.electron?.msp?.library
      ?.gameActivity?.(gameId)
      .then(result => {
        if (!alive) return;
        setData(result || null);
        setError(result ? "" : "That game is no longer in your library.");
        if (result) {
          const keys = playedMonths(result.activity);
          const fallback = defaultMonth(result.activity);
          setMonth(prev => (keys.some(item => item.key === prev) ? prev : fallback));
        }
      })
      .catch(failure => alive && setError(cleanError(failure)));
    return () => {
      alive = false;
    };
  }, [gameId, refresh]);

  const game = data && data.game;
  const activity = useMemo(() => (data && data.activity) || [], [data]);
  const sessions = useMemo(() => (data && data.sessions) || [], [data]);
  const played = useMemo(() => playedMonths(activity), [activity]);
  const playableMonths = useMemo(() => new Set(played.map(item => item.key)), [played]);
  const current = played.some(item => item.key === month)
    ? month
    : played.length
      ? played[played.length - 1].key
      : "";
  const curMonth = Number(current.split("-")[1]) || 0;
  const chart = useMemo(() => monthDays(activity, current), [activity, current]);
  const strip = useMemo(() => monthStrip(activity, current), [activity, current]);
  const monthSess = useMemo(() => monthSessions(sessions, current), [sessions, current]);
  const index = played.findIndex(item => item.key === current);
  const prevKey = index > 0 ? played[index - 1].key : "";
  const nextKey = index >= 0 && index < played.length - 1 ? played[index + 1].key : "";
  const stripPeak = Math.max(...strip.map(item => item.seconds), 0);
  const maxSessionSeconds = Math.max(
    ...monthSess.list.map(item => Number(item.seconds) || 0),
    1
  );
  const lastSession = monthSess.list[0] || null;

  const totalSeconds = game ? Number(game.playtimeSeconds) || 0 : 0;
  const trackedSeconds = activity.reduce(
    (sum, row) => sum + (Number(row.seconds) || 0),
    0
  );
  const totalSessions = activity.reduce(
    (sum, row) => sum + (Number(row.sessions) || 0),
    0
  );
  const imported = Math.max(0, totalSeconds - trackedSeconds);
  const firstDate = activity.length ? activity[0].date : "";

  let headSub = "No recorded sessions yet";
  if (totalSessions > 0) {
    const parts = [
      `${formatPlaytime(totalSeconds)} all time`,
      `${sessionCountLabel(totalSessions)} tracked`,
    ];
    if (firstDate) parts.push(`since ${fmtDayYear(firstDate)}`);
    headSub = parts.join(" · ");
  } else if (totalSeconds > 0) {
    headSub = `${formatPlaytime(totalSeconds)} imported, no session dates`;
  }

  const backButton = (
    <button type="button" className="ga-back" data-testid="ga-back" onClick={onBack}>
      <ChevronLeft size={16} aria-hidden="true" /> Playtime
    </button>
  );

  return (
    <div className="ga pt-panel" data-testid="pt-game-activity">
      <div className="ga-top">{backButton}</div>

      {error && <p className="form-error">{error}</p>}
      {!data && !error && <p className="page-lede">Loading…</p>}

      {data && game && (
        <>
          <header className="ga-head" data-testid="ga-head">
            <GameIcon
              gameId={game.id}
              name={game.name}
              hasIcon={game.hasIcon}
              updatedAt={game.updatedAt}
              size="md"
            />
            <div className="ga-head-text">
              <h2 className="ga-name" data-testid="ga-name" title={game.name}>
                {game.name}
              </h2>
              <p className="ga-sub" data-testid="ga-sub">
                {headSub}
              </p>
            </div>
            <div className="ga-actions">
              <button
                type="button"
                className="btn btn-sm"
                data-testid="ga-edit-playtime"
                onClick={() => setEditOpen(true)}
              >
                <Pencil size={12} aria-hidden="true" /> Correct playtime
              </button>
              <Link
                className="ga-open"
                to={`/library/${game.id}`}
                data-testid="ga-open-game"
              >
                Open game page <ChevronRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </header>

          {imported > 0 && (
            <p className="pt-coverage ga-imported" data-testid="ga-imported">
              <span title="Imported playtime carries no session dates, so the charts cannot plot it">
                <Database size={12} aria-hidden="true" /> {formatPlaytime(imported)}{" "}
                imported · no session dates, so the charts skip it
              </span>
            </p>
          )}

          {played.length === 0 ? (
            <div className="card ga-empty" data-testid="ga-empty">
              <h3 className="card-title">
                <Clock size={15} aria-hidden="true" /> No sessions recorded yet
              </h3>
              <p className="muted-text">
                {totalSeconds > 0
                  ? "This playtime came from an import with no session dates, so there is no day-by-day history to chart. Sessions appear here once you launch the game from MySweetLauncher."
                  : "Launch this game from the launcher and its sessions appear here, day by day."}
              </p>
            </div>
          ) : (
            <>
              <div
                className={"ga-period" + (played.length > 1 ? " has-steps" : "")}
                data-testid="ga-period"
              >
                {played.length > 1 && (
                  <button
                    type="button"
                    className="tl-step"
                    data-testid="ga-prev"
                    aria-label="Previous month with play"
                    disabled={!prevKey}
                    onClick={() => prevKey && setMonth(prevKey)}
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                )}
                <div className="ga-period-label">
                  <strong data-testid="ga-month">{monthTitle(current)}</strong>
                  <span data-testid="ga-month-total">
                    {formatPlaytime(chart.totalSeconds)} ·{" "}
                    {sessionCountLabel(chart.sessions)}
                  </span>
                </div>
                {played.length === 1 && (
                  <span className="ga-only-month">Only month with recorded play</span>
                )}
                {played.length > 1 && (
                  <button
                    type="button"
                    className="tl-step"
                    data-testid="ga-next"
                    aria-label="Next month with play"
                    disabled={!nextKey}
                    onClick={() => nextKey && setMonth(nextKey)}
                  >
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )}
              </div>

              <section className="card ga-card ga-chart" data-testid="ga-day-chart">
                <div className="pt-card-head">
                  <h3 className="card-title">
                    <Activity size={15} aria-hidden="true" /> Playtime by day
                  </h3>
                  <span className="pt-card-sub">
                    {chart.best
                      ? `Best day this month · ${monthDay(chart.best.key)} · ${formatPlaytime(chart.best.seconds)}`
                      : "No play this month"}
                  </span>
                </div>
                <div className="ga-plot">
                  <div className="ga-y" aria-hidden="true">
                    <span>{formatPlaytime(chart.scale.maxSeconds)}</span>
                    <span>{formatPlaytime(chart.scale.midSeconds)}</span>
                    <span>0</span>
                  </div>
                  <div className="ga-main">
                    <div className="ga-grid" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </div>
                    <div
                      className="ga-bars"
                      style={{ "--ga-cols": chart.days.length || 1 }}
                      role="img"
                      aria-label={`Playtime by day in ${monthTitle(current)}: ${formatPlaytime(chart.totalSeconds)} over ${chart.activeDays} ${chart.activeDays === 1 ? "day" : "days"}`}
                    >
                      {chart.days.map(day => {
                        const pct =
                          chart.scale.maxSeconds > 0
                            ? Math.min(100, (day.seconds / chart.scale.maxSeconds) * 100)
                            : 0;
                        return (
                          <div
                            key={day.key}
                            className={
                              "ga-col" +
                              (day.seconds > 0 ? "" : " is-zero") +
                              (day.isToday ? " is-today" : "")
                            }
                            data-tip={dayFullLabel(dateFromKey(day.key))}
                            data-tip-sub={playTip(day.seconds, day.sessions)}
                            data-date={day.key}
                          >
                            <span
                              className="ga-bar"
                              style={{
                                height:
                                  pct > 0 ? `${Math.max(3, Math.round(pct))}%` : "0%",
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div
                      className="ga-x"
                      style={{ "--ga-cols": chart.days.length || 1 }}
                      aria-hidden="true"
                    >
                      {chart.days.map(day => (
                        <span key={day.key}>
                          {day.day === 1 || day.day % 5 === 0 ? day.label : ""}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <div className="ga-facts" data-testid="ga-facts">
                <div className="pt-fact">
                  <span className="pt-fact-label">Days played</span>
                  <strong className="pt-fact-value" data-testid="ga-active-days">
                    {chart.activeDays}
                  </strong>
                  <span className="pt-fact-sub">in {MONTHS_LONG[curMonth - 1]}</span>
                </div>
                <div className="pt-fact">
                  <span className="pt-fact-label">Average session</span>
                  <strong className="pt-fact-value" data-testid="ga-average">
                    {chart.sessions > 0
                      ? formatPlaytime(Math.round(chart.totalSeconds / chart.sessions))
                      : "—"}
                  </strong>
                  <span className="pt-fact-sub">per session this month</span>
                </div>
                <div className="pt-fact">
                  <span className="pt-fact-label">Longest session</span>
                  <strong className="pt-fact-value" data-testid="ga-longest">
                    {monthSess.longestSeconds > 0
                      ? formatPlaytime(monthSess.longestSeconds)
                      : "—"}
                  </strong>
                  <span className="pt-fact-sub">
                    {monthSess.longestAt
                      ? `on ${monthDay(monthSess.longestAt)}`
                      : "none this month"}
                  </span>
                </div>
                <div className="pt-fact">
                  <span className="pt-fact-label">Last session</span>
                  <strong className="pt-fact-value is-date" data-testid="ga-last">
                    {lastSession ? monthDay(lastSession.startedAt) : "—"}
                  </strong>
                  <span className="pt-fact-sub">
                    {lastSession
                      ? `${clockTime(lastSession.startedAt)} · ${formatPlaytime(lastSession.seconds)}`
                      : "no session this month"}
                  </span>
                </div>
                <div className="pt-fact">
                  <span className="pt-fact-label">Sessions tracked</span>
                  <strong className="pt-fact-value" data-testid="ga-total-sessions">
                    {totalSessions}
                  </strong>
                  <span className="pt-fact-sub">
                    {firstDate
                      ? `since ${fmtDayYear(firstDate)}`
                      : "no recorded sessions"}
                  </span>
                </div>
              </div>

              <div className={"ga-two" + (played.length > 1 ? "" : " is-single")}>
                <section className="card ga-card" data-testid="ga-sessions">
                  <div className="pt-card-head">
                    <h3 className="card-title">
                      <Play size={15} aria-hidden="true" /> Sessions in{" "}
                      {MONTHS_LONG[curMonth - 1]}
                    </h3>
                    <span className="pt-card-sub">
                      {sessionCountLabel(chart.sessions)} ·{" "}
                      {formatPlaytime(chart.totalSeconds)}
                    </span>
                  </div>
                  {monthSess.list.length === 0 ? (
                    <p className="muted-text pt-empty-line">
                      No session log kept for this month.
                    </p>
                  ) : (
                    <ul className="ga-sess-list">
                      {monthSess.list.map(session => {
                        const seconds = Number(session.seconds) || 0;
                        return (
                          <li
                            key={session.id}
                            className="ga-sess"
                            data-testid="ga-session"
                          >
                            <span className="ga-sess-date">
                              {monthDay(session.startedAt)}
                            </span>
                            <span className="ga-sess-time">
                              {clockTime(session.startedAt)} to{" "}
                              {clockTime(sessionEndIso(session))}
                            </span>
                            <span className="ga-sess-bar" aria-hidden="true">
                              <i
                                style={{
                                  width: `${Math.max(4, Math.round((seconds / maxSessionSeconds) * 100))}%`,
                                }}
                              />
                            </span>
                            <strong className="ga-sess-len">
                              {seconds > 0 ? formatPlaytime(seconds) : "0m"}
                            </strong>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {monthSess.list.length > 0 && monthSess.list.length < chart.sessions ? (
                    <p className="ga-note">
                      Showing the {monthSess.list.length} most recent of{" "}
                      {sessionCountLabel(chart.sessions)} this month.
                    </p>
                  ) : null}
                </section>

                {played.length > 1 && (
                  <section className="card ga-card" data-testid="ga-month-strip">
                    <div className="pt-card-head">
                      <h3 className="card-title">
                        <CalendarDays size={15} aria-hidden="true" /> By month
                      </h3>
                      <span className="pt-card-sub">
                        12 months to {monthTitle(current)}
                      </span>
                    </div>
                    <div className="ga-strip">
                      {strip.map(item => {
                        const pct =
                          stripPeak > 0
                            ? Math.min(100, (item.seconds / stripPeak) * 100)
                            : 0;
                        const hasPlay = playableMonths.has(item.key);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            className={
                              "ga-month" +
                              (item.current ? " is-current" : "") +
                              (hasPlay ? "" : " is-empty")
                            }
                            data-testid={`ga-strip-${item.key}`}
                            disabled={!hasPlay}
                            aria-label={`${item.fullLabel}: ${hasPlay ? formatPlaytime(item.seconds) : "no play"}`}
                            data-tip={item.fullLabel}
                            data-tip-sub={
                              hasPlay
                                ? playTip(item.seconds, item.sessions)
                                : "No play recorded"
                            }
                            onClick={() => hasPlay && setMonth(item.key)}
                          >
                            <span className="ga-mtrack" aria-hidden="true">
                              <i
                                style={{
                                  height: hasPlay
                                    ? `${Math.max(4, Math.round(pct))}%`
                                    : undefined,
                                }}
                              />
                            </span>
                            <span className="ga-mlabel" aria-hidden="true">
                              {item.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>
            </>
          )}

          {editOpen && (
            <PlaytimeDialog
              game={{
                id: game.id,
                name: game.name,
                playtimeSeconds: totalSeconds,
                playCount: game.playCount,
              }}
              onClose={() => setEditOpen(false)}
              onSaved={async () => {
                setEditOpen(false);
                setRefresh(value => value + 1);
                onChanged?.();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
