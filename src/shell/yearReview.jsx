import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatPlaytime } from "./playtimeFormat.mjs";
import { GameIcon } from "./GameIcon.jsx";
import { MONTHS_SHORT, hasActiveFilters } from "./playtimeStats.mjs";

const hours = seconds => {
  const s = Number(seconds) || 0;
  return s > 0 ? formatPlaytime(s) : "0";
};

/**
 * Year in Review — recap of playtime, top games, monthly activity, achievements and
 * library growth for a calendar year (ported idea from Playnite.YearInReview).
 */
export function YearReview({ filters }) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [data, setData] = useState(null);
  const filtersActive = hasActiveFilters(filters);

  useEffect(() => {
    let cancelled = false;
    // A year switch shows "Loading…"; a filter refetch keeps the figures already on screen so the
    // card does not collapse on every keystroke.
    setData(prev => (prev && prev.year === year ? prev : null));
    window.electron?.msp?.library
      ?.yearReview?.(year, { filters })
      .then(result => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [year, filters]);

  const monthly = data && Array.isArray(data.monthly) ? data.monthly : [];
  const maxMonth = Math.max(1, ...monthly);
  const bestMonth = monthly.reduce(
    (best, seconds, index) => (seconds > (monthly[best] || 0) ? index : best),
    0
  );
  const maxTop =
    data && data.top ? Math.max(...data.top.map(item => item.seconds), 1) : 1;
  const count = value => Number(value || 0).toLocaleString();
  // Empty years let the chart caption ("No recorded playtime this year") do the talking — one
  // message per state instead of the same line in the head and under the chart.
  const subtitle = data && data.totalSeconds > 0 ? "Recorded sessions" : "";

  return (
    <div className="card year-review" data-testid="year-review">
      <div className="yr-head">
        <div className="yr-years">
          <button
            type="button"
            className="yr-step"
            data-testid="yr-prev"
            aria-label={`Show ${year - 1}`}
            title={`Show ${year - 1}`}
            disabled={year <= 1970}
            onClick={() => setYear(Math.max(1970, year - 1))}
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <span className="yr-year" data-testid="yr-year">
            {year}
          </span>
          <button
            type="button"
            className="yr-step"
            data-testid="yr-next"
            aria-label={`Show ${year + 1}`}
            title={`Show ${year + 1}`}
            disabled={year >= currentYear}
            onClick={() => setYear(year + 1)}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
          {year !== currentYear && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="yr-current"
              onClick={() => setYear(currentYear)}
            >
              This year
            </button>
          )}
        </div>
        {subtitle ? (
          <span className="yr-subtitle" data-testid="yr-subtitle">
            {subtitle}
          </span>
        ) : null}
      </div>
      {!data ? (
        <p className="muted-text">Loading…</p>
      ) : !data.hasData ? (
        <>
          <p className="muted-text" data-testid="yr-empty">
            {filtersActive
              ? `No sessions in ${year} match these filters.`
              : `Nothing recorded in sessions for ${year} yet.`}
          </p>
          {data.importedSeconds > 0 && (
            <p className="muted-text yr-imported" data-testid="yr-imported">
              Imported history (all time): {hours(data.importedSeconds)} has no session
              dates.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="yr-stats" data-testid="yr-stats">
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-hours">
                {hours(data.totalSeconds)}
              </div>
              <div className="yr-label">playtime</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-games">
                {count(data.gamesPlayed)}
              </div>
              <div className="yr-label">
                {data.gamesPlayed === 1 ? "game played" : "games played"}
              </div>
            </div>
            <div className="yr-stat">
              <div className="yr-value">{count(data.daysPlayed)}</div>
              <div className="yr-label">active days</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-ach">
                {count(data.achievementsUnlocked)}
              </div>
              <div className="yr-label">achievements unlocked</div>
            </div>
            <div className="yr-stat">
              <div className="yr-value" data-testid="yr-added">
                {count(data.gamesAdded)}
              </div>
              <div className="yr-label">games added</div>
            </div>
          </div>
          <div className="yr-months" data-testid="yr-months">
            {MONTHS_SHORT.map((month, index) => {
              const seconds = monthly[index] || 0;
              return (
                <div
                  className={
                    "yr-month" + (index === bestMonth && seconds > 0 ? " is-best" : "")
                  }
                  key={month}
                  data-tip={`${month} ${year}`}
                  data-tip-sub={seconds > 0 ? `${hours(seconds)} played` : "No play"}
                >
                  <div className="yr-bar-wrap">
                    <span
                      className={"yr-bar" + (seconds > 0 ? "" : " is-empty")}
                      style={{
                        height:
                          seconds > 0
                            ? `${Math.max(4, Math.round((seconds / maxMonth) * 100))}%`
                            : "0%",
                      }}
                    />
                  </div>
                  <span className="yr-month-label">{month}</span>
                </div>
              );
            })}
          </div>
          <p className="yr-months-note" data-testid="yr-month-note">
            {monthly[bestMonth] > 0
              ? `Busiest month: ${MONTHS_SHORT[bestMonth]} · ${hours(monthly[bestMonth])}`
              : "No recorded playtime this year"}
          </p>
          {data.top.length > 0 && (
            <>
              <div className="yr-top-label">Top games</div>
              <ol className="yr-top" data-testid="yr-top">
                {data.top.map(item => (
                  <li
                    key={item.id}
                    className="yr-top-item"
                    data-tip={item.name}
                    data-tip-sub={`${hours(item.seconds)} played`}
                  >
                    <GameIcon
                      gameId={item.id}
                      name={item.name}
                      hasIcon={item.icon}
                      updatedAt={item.updatedAt}
                    />
                    <span className="yr-top-name">{item.name}</span>
                    <span className="yr-top-bar" aria-hidden="true">
                      <i
                        style={{
                          width: `${Math.max(6, Math.round((item.seconds / maxTop) * 100))}%`,
                        }}
                      />
                    </span>
                    <span className="yr-top-time muted-text">{hours(item.seconds)}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          {data.importedSeconds > 0 && (
            <p className="muted-text yr-imported" data-testid="yr-imported">
              Imported history ({hours(data.importedSeconds)}) has no session dates, not
              counted above.
            </p>
          )}
        </>
      )}
    </div>
  );
}
