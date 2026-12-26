import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { formatPlaytime } from "./playtimeFormat.mjs";
import { GameIcon } from "./GameIcon.jsx";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const hours = seconds => {
  const s = Number(seconds) || 0;
  return s > 0 ? formatPlaytime(s) : "0";
};

/**
 * Year in Review — recap of playtime, top games, monthly activity, achievements and
 * library growth for a calendar year (ported idea from Playnite.YearInReview).
 */
export function YearReview() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [data, setData] = useState(null);

  useEffect(() => {
    let cancelled = false;
    window.electron?.msp?.library
      ?.yearReview?.(year)
      .then(result => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [year]);

  const maxMonth = data && data.monthly ? Math.max(1, ...data.monthly) : 1;
  const maxTop = data && data.top ? Math.max(...data.top.map(item => item.seconds), 1) : 1;

  return (
    <div className="card year-review" data-testid="year-review">
      <div className="yr-head">
        <h2 className="card-title">Year in review: {year}</h2>
        <div className="yr-years">
          <button type="button" className="btn btn-sm yr-nav" data-testid="yr-prev" onClick={() => setYear(year - 1)}>
            <ChevronLeft size={13} aria-hidden="true" /> {year - 1}
          </button>
          {year !== currentYear && (
            <button type="button" className="btn btn-sm" data-testid="yr-current" onClick={() => setYear(currentYear)}>
              {currentYear}
            </button>
          )}
        </div>
      </div>
      {!data ? (
        <p className="muted-text">Loading…</p>
      ) : !data.hasData ? (
        <>
          <p className="muted-text" data-testid="yr-empty">
            Nothing recorded in sessions for {year} yet.
          </p>
          {data.importedSeconds > 0 && (
            <p className="muted-text yr-imported" data-testid="yr-imported">
              Imported history (all time): {hours(data.importedSeconds)} has no session dates.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="yr-stats" data-testid="yr-stats">
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-hours">{hours(data.totalSeconds)}</div>
              <div className="yr-label">playtime</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-games">{data.gamesPlayed}</div>
              <div className="yr-label">{data.gamesPlayed === 1 ? "game played" : "games played"}</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value">{data.daysPlayed}</div>
              <div className="yr-label">active days</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-ach">{data.achievementsUnlocked}</div>
              <div className="yr-label">achievements unlocked</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-added">{data.gamesAdded}</div>
              <div className="yr-label">games added</div>
            </div>
          </div>
          <div className="yr-months" data-testid="yr-months">
            {data.monthly.map((seconds, index) => (
              <div className="yr-month" key={MONTHS[index]} title={`${MONTHS[index]}: ${hours(seconds)}`}>
                <div className="yr-bar-wrap">
                  <span
                    className={"yr-bar" + (seconds > 0 ? "" : " is-empty")}
                    style={{ height: `${Math.round((seconds / maxMonth) * 100)}%` }}
                  />
                </div>
                <span className="yr-month-label">{MONTHS[index]}</span>
              </div>
            ))}
          </div>
          {data.top.length > 0 && (
            <>
              <div className="yr-top-label">Top games</div>
              <ol className="yr-top" data-testid="yr-top">
                {data.top.map(item => (
                  <li key={item.id} className="yr-top-item">
                    <GameIcon gameId={item.id} name={item.name} hasIcon={item.icon} updatedAt={item.updatedAt} />
                    <span className="yr-top-name">{item.name}</span>
                    <span className="yr-top-bar" aria-hidden="true">
                      <i style={{ width: `${Math.max(6, Math.round((item.seconds / maxTop) * 100))}%` }} />
                    </span>
                    <span className="yr-top-time muted-text">{hours(item.seconds)}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          {data.importedSeconds > 0 && (
            <p className="muted-text yr-imported" data-testid="yr-imported">
              Imported history ({hours(data.importedSeconds)}) has no session dates — not counted above.
            </p>
          )}
        </>
      )}
    </div>
  );
}
