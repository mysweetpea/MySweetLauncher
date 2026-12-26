import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, Gamepad2, Pencil, Play, Trophy } from "lucide-react";
import { cleanError } from "./GameForm.jsx";
import { formatPlaytime } from "./playtimeFormat.mjs";
import PlaytimeDialog from "./PlaytimeDialog.jsx";
import { GameIcon } from "./GameIcon.jsx";
import { YearReview } from "./yearReview.jsx";

const api = () => window.electron?.msp?.library;

const shortDate = iso => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
};

/** Round shares to whole percentages that always add up to 100 (largest-remainder method). */
function wholeShares(values) {
  if (!values.length) return [];
  const floors = values.map(value => Math.floor(value));
  let spare = 100 - floors.reduce((sum, value) => sum + value, 0);
  const byRemainder = values
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRemainder.length && spare > 0; i += 1, spare -= 1) floors[byRemainder[i].index] += 1;
  return floors;
}

function BreakdownCard({ title, rows, empty, testid }) {
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  const top = rows.slice(0, 6);
  const rest = rows.slice(6).reduce((sum, row) => sum + row.seconds, 0);
  const list = rest > 0 ? [...top, { label: "Other", seconds: rest }] : top;
  const max = Math.max(...list.map(row => row.seconds), 1);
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
          {list.map((row, index) => (
            <li key={row.label}>
              <span className="pt-break-label" title={row.label}>{row.label}</span>
              <span className="pt-break-bar" aria-hidden="true">
                <i style={{ width: `${Math.max(3, Math.round(Math.sqrt(row.seconds / max) * 100))}%` }} />
              </span>
              <span className="pt-break-time">
                {formatPlaytime(row.seconds)}
                <em>{total > 0 && (row.seconds / total) * 100 < 1 ? "<1%" : `${shares[index]}%`}</em>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Playtime dashboard: totals across the library, the most-played games ranked with bars,
 * session analytics, a year recap and the recorded sessions. Totals come from
 * games.playtime_seconds (imported history included); charts read play_sessions only.
 */
export default function PlaytimePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    let alive = true;
    api()
      ?.playtime?.({ all: showAll })
      .then(result => {
        if (!alive) return;
        setData(result);
        setError("");
      })
      .catch(e => alive && setError(cleanError(e)));
    return () => {
      alive = false;
    };
  }, [showAll, refresh]);

  const games = (data && data.games) || [];
  const sessions = (data && data.sessions) || [];
  const stats = (data && data.sessionStats) || { count: 0, avgSeconds: 0, longestSeconds: 0, activeDays: 0 };
  const max = games.reduce((m, g) => Math.max(m, g.seconds), 1);
  const top = games[0] || null;
  const imported = data ? Number(data.importedSeconds) || 0 : 0;
  const recorded = data ? Math.max(0, (Number(data.totalSeconds) || 0) - imported) : 0;
  const perGame = data && data.playedGames > 0 ? Number(data.launches) / data.playedGames : null;
  const perGameText = perGame === null ? "No launches recorded" : `${perGame > 0 && perGame < 0.1 ? "<0.1" : perGame.toFixed(1)} per played game`;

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
          <div className="pt-stats" data-testid="pt-stats">
            <div className="pt-stat card">
              <span className="pt-stat-label">Total playtime</span>
              <strong data-testid="pt-total">{formatPlaytime(data.totalSeconds)}</strong>
              <span className="pt-stat-sub">
                {formatPlaytime(recorded)} recorded
                {imported > 0 ? ` · ${formatPlaytime(imported)} imported` : ""}
              </span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-label">Games played</span>
              <strong data-testid="pt-played">{data.playedGames}</strong>
              <span className="pt-stat-sub">
                {data.playedGames > 0
                  ? `${formatPlaytime(Math.round((Number(data.totalSeconds) || 0) / data.playedGames))} average`
                  : "No games with playtime yet"}
              </span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-label">Launches</span>
              <strong data-testid="pt-launches">{data.launches}</strong>
              <span className="pt-stat-sub">{perGameText}</span>
            </div>
            <div className="pt-stat card">
              <span className="pt-stat-label">Most played</span>
              <strong data-testid="pt-top" title={top ? top.name : undefined}>{top ? top.name : "None yet"}</strong>
              <span className="pt-stat-sub">
                {top
                  ? `${formatPlaytime(top.seconds)} · ${Math.round((top.seconds / Math.max(1, Number(data.totalSeconds) || 0)) * 100)}% of total`
                  : "Not enough playtime yet"}
              </span>
            </div>
          </div>

          {(data.sessionCount > 0 || imported > 0) && (
            <p className="pt-coverage" data-testid="pt-coverage">
              <span data-testid="pt-session-count">
                {data.sessionCount} session{data.sessionCount === 1 ? "" : "s"} recorded
              </span>
              {imported > 0 && (
                <span data-testid="pt-imported">
                  {formatPlaytime(imported)} imported with no session dates
                </span>
              )}
              {data.lastSessionAt && (
                <span data-testid="pt-last-session">Last recorded session: {shortDate(data.lastSessionAt)}</span>
              )}
            </p>
          )}

          {games.length === 0 ? (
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
              <YearReview key={refresh} />

              <section className="pt-analytics" data-testid="pt-analytics">
                <div className="card pt-card" data-testid="pt-session-stats">
                  <h2 className="card-title">Recorded sessions</h2>
                  {stats.count === 0 ? (
                    <p className="muted-text pt-empty-line" data-testid="pt-no-sessions">
                      No sessions recorded yet. Playtime above includes imported totals.
                    </p>
                  ) : (
                    <dl className="pt-facts">
                      <div>
                        <dt>Average session</dt>
                        <dd>{formatPlaytime(stats.avgSeconds)}</dd>
                      </div>
                      <div>
                        <dt>Longest session</dt>
                        <dd>{formatPlaytime(stats.longestSeconds)}</dd>
                      </div>
                      <div>
                        <dt>Active days</dt>
                        <dd>{stats.activeDays}</dd>
                      </div>
                      <div>
                        <dt>Sessions</dt>
                        <dd>{stats.count}</dd>
                      </div>
                    </dl>
                  )}
                </div>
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
                  <h2 className="card-title">
                    <Trophy size={15} aria-hidden="true" /> Most played
                  </h2>
                  <ul className="pt-list">
                    {games.map((game, index) => (
                      <li key={game.id} className="pt-row" data-testid={`pt-row-${index}`}>
                        <span className="pt-rank">{index + 1}</span>
                        <GameIcon gameId={game.id} name={game.name} hasIcon={game.icon} updatedAt={game.updatedAt} />
                        <Link className="pt-name" to={`/library/${game.id}`}>
                          {game.name}
                        </Link>
                        <span className="pt-bar" aria-hidden="true">
                          {/* sqrt keeps the long tail comparable when one game dominates the total */}
                          <i style={{ width: `${Math.max(4, Math.round(Math.sqrt(game.seconds / max) * 100))}%` }} />
                        </span>
                        <span className="pt-hours" data-testid={`pt-hours-${index}`}>{formatPlaytime(game.seconds)}</span>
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
                      {(data.sessionLimit || 0) > 0 && data.sessionCount > data.sessionLimit && (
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
                    <ul className="pt-list pt-session-list">
                      {sessions.map(session => (
                        <li key={session.id} className="pt-session" data-testid="pt-session-row">
                          <span className="pt-session-date">{shortDate(session.startedAt)}</span>
                          <GameIcon
                            gameId={session.gameId}
                            name={session.name}
                            hasIcon={session.icon}
                            updatedAt={session.updatedAt}
                          />
                          <Link className="pt-name" to={`/library/${session.gameId}`}>{session.name}</Link>
                          <span className="pt-hours">{formatPlaytime(session.seconds)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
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
