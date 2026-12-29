import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gamepad2,
  History,
  LayoutGrid,
  List,
  Search,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import { cleanError } from "./GameForm.jsx";
import { GameIcon } from "./GameIcon.jsx";
import { artworkUrl } from "./smartCollections.mjs";
import { formatPlaytime } from "./playtimeFormat.mjs";
import { dateFromKey, localDateKey } from "./playtimeStats.mjs";
import Select from "./Select.jsx";
import {
  GRID_PREVIEW,
  MONTHS_LONG,
  TIMELINE_PAGE,
  buildTimelineDays,
  calendarMonth,
  dayKinds,
  dayTitle,
  eventDayKey,
  eventYear,
  filterTimeline,
  gridPeriodLabel,
  timelineGridGroups,
  timelineStores,
  timelineYears,
} from "./timelineStats.mjs";

const TYPES = [
  { id: "all", label: "All", icon: CalendarDays },
  { id: "session", label: "Sessions", icon: Clock },
  { id: "achievement", label: "Achievements", icon: Trophy },
  { id: "game_added", label: "Games added", icon: Gamepad2 },
  { id: "first_played", label: "First played", icon: Sparkles },
];

const VIEWS = [
  { id: "list", label: "List", icon: List },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "grid", label: "Grid", icon: LayoutGrid },
];

const GROUPS = [
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const KIND_LABEL = {
  session: "Sessions",
  achievement: "Achievements",
  game_added: "Games added",
  first_played: "First played",
};

const api = () => window.electron?.msp?.library;

const clockTime = iso => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
};

/** Sub line of a game row: time · stores · "N sessions" · "First played" · "Added to library". */
function gameEntrySub(entry) {
  const parts = [];
  const time = clockTime(entry.ts);
  if (time) parts.push(time);
  if (entry.stores && entry.stores.length) parts.push(entry.stores.join(", "));
  if (entry.sessions > 1) parts.push(`${entry.sessions} sessions`);
  if (entry.firstPlayed) parts.push("First played");
  if (entry.added && entry.kind !== "game_added") parts.push("Added to library");
  return parts.join(" · ");
}

/** Trailing value of a game row: the day's playtime, or what happened when there was no play. */
function gameEntryValue(entry) {
  if (entry.seconds > 0) return formatPlaytime(entry.seconds);
  if (entry.kind === "game_added") return "Added to library";
  if (entry.kind === "first_played") return "First played";
  return "";
}

function gridItemSub(item) {
  if (item.seconds > 0) return formatPlaytime(item.seconds);
  if (item.kind === "first_played") return "First played";
  if (item.kind === "achievement") return "Achievement";
  return "Added to library";
}

function AchievementRow({ entry }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [entry.icon]);
  const sub = [entry.game.name, clockTime(entry.ts), (entry.stores || []).join(", ")].filter(Boolean).join(" · ");
  return (
    <li className="tl-row" data-kind="achievement">
      <Link className="tl-row-link" to={`/library/${entry.game.id}`} data-testid="tl-row">
        <span className="tl-thumb" aria-hidden="true">
          {entry.icon && !failed ? (
            <img src={entry.icon} alt="" loading="lazy" onError={() => setFailed(true)} />
          ) : (
            <Trophy size={16} />
          )}
        </span>
        <span className="tl-main">
          <span className="tl-title">{entry.name || entry.game.name}</span>
          <span className="tl-sub">{sub}</span>
        </span>
        <span className="tl-value tl-value-kind">Achievement</span>
      </Link>
    </li>
  );
}

function GameRow({ entry }) {
  const sub = gameEntrySub(entry);
  const value = gameEntryValue(entry);
  return (
    <li className="tl-row" data-kind={entry.kind}>
      <Link className="tl-row-link" to={`/library/${entry.game.id}`} data-testid="tl-row">
        <GameIcon
          gameId={entry.game.id}
          name={entry.game.name}
          hasIcon={entry.game.hasIcon}
          updatedAt={entry.game.updatedAt}
          size="md"
        />
        <span className="tl-main">
          <span className="tl-title">{entry.game.name}</span>
          {sub ? <span className="tl-sub">{sub}</span> : null}
        </span>
        {value ? <span className="tl-value">{value}</span> : null}
      </Link>
    </li>
  );
}

function AddedGroupRow({ entry, open, onToggle }) {
  const names = entry.games.slice(0, 4).map(game => game.name).join(", ");
  return (
    <li className={"tl-row tl-row-group" + (open ? " is-open" : "")} data-kind="game_added">
      <button type="button" className="tl-row-link" data-testid="tl-added-group" aria-expanded={open} onClick={onToggle}>
        <span className="tl-thumb tl-thumb-kind" aria-hidden="true">
          <Gamepad2 size={16} />
        </span>
        <span className="tl-main">
          <span className="tl-title">{entry.count} games added</span>
          <span className="tl-sub">
            {names}
            {entry.count > 4 ? ", …" : ""}
          </span>
        </span>
        <ChevronDown size={15} className="tl-chev" aria-hidden="true" />
      </button>
      {open ? (
        <ul className="tl-added" data-testid="tl-added-list">
          {entry.games.map(game => (
            <li key={game.id}>
              <Link to={`/library/${game.id}`} title={game.name}>
                <GameIcon gameId={game.id} name={game.name} hasIcon={game.hasIcon} updatedAt={game.updatedAt} size="xs" />
                <span>{game.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function EntryRow({ entry, open, onToggle }) {
  if (entry.kind === "achievement") return <AchievementRow entry={entry} />;
  if (entry.kind === "added_group") return <AddedGroupRow entry={entry} open={open} onToggle={onToggle} />;
  return <GameRow entry={entry} />;
}

export default function TimelinePage() {
  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const todayKey = localDateKey(now);

  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [type, setType] = useState("all");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [store, setStore] = useState("");
  const [year, setYear] = useState(String(currentYear));
  const [month, setMonth] = useState("");
  const [view, setView] = useState("list");
  const [groupBy, setGroupBy] = useState("day");
  const [limit, setLimit] = useState(TIMELINE_PAGE);
  const [dayLimit, setDayLimit] = useState(TIMELINE_PAGE);
  const [selectedDay, setSelectedDay] = useState("");
  const [expanded, setExpanded] = useState(() => new Set());
  const yearTouched = useRef(false);
  const autoYear = useRef(null);

  useEffect(() => {
    let alive = true;
    api()
      ?.timeline?.()
      .then(result => {
        if (!alive) return;
        setData(result || { events: [] });
        setError("");
      })
      .catch(e => alive && setError(cleanError(e)));
    return () => {
      alive = false;
    };
  }, []);

  // The title box is debounced; the pills and dropdowns apply at once.
  useEffect(() => {
    if (q === qInput) return undefined;
    const timer = setTimeout(() => setQ(qInput), 220);
    return () => clearTimeout(timer);
  }, [qInput, q]);

  const events = useMemo(() => (data && data.events) || [], [data]);
  const years = useMemo(() => timelineYears(events, currentYear), [events, currentYear]);
  const stores = useMemo(() => timelineStores(events), [events]);

  // First load: when the current year has nothing yet, open on the newest year that does.
  // An empty library keeps the current year so the page lands on "Nothing has happened yet".
  useEffect(() => {
    if (!data || yearTouched.current || !events.length) return;
    if (events.some(event => eventYear(event.ts) === currentYear)) return;
    const newest = eventYear(events[0].ts);
    if (!newest) return;
    autoYear.current = String(newest); // our own pick, not a filter — keep "Clear filters" hidden
    setYear(String(newest));
  }, [data, events, currentYear]);

  // Any filter or view change starts the list (and the calendar's day panel) over.
  useEffect(() => {
    setLimit(TIMELINE_PAGE);
    setDayLimit(TIMELINE_PAGE);
    setSelectedDay("");
    setExpanded(new Set());
  }, [type, q, store, year, month, view, groupBy]);

  const filtered = useMemo(
    () => filterTimeline(events, { type, q, store, year, month }),
    [events, type, q, store, year, month]
  );
  const days = useMemo(() => buildTimelineDays(filtered), [filtered]);
  const dayMap = useMemo(() => new Map(days.map(day => [day.key, day.entries])), [days]);
  // Raw event counts per day (the summary's unit) so day headers and calendar cells add up to it.
  const dayCounts = useMemo(() => {
    const counts = new Map();
    for (const event of filtered) {
      const key = eventDayKey(event.ts);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [filtered]);

  // List: one flat row list, sliced to the current page, grouped back into day sections.
  const rows = useMemo(() => {
    const out = [];
    for (const day of days) for (const entry of day.entries) out.push({ dayKey: day.key, entry });
    return out;
  }, [days]);
  const listDays = useMemo(() => {
    const out = [];
    for (const item of rows.slice(0, limit)) {
      const last = out[out.length - 1];
      if (last && last.key === item.dayKey) last.entries.push(item.entry);
      else out.push({ key: item.dayKey, entries: [item.entry] });
    }
    return out;
  }, [rows, limit]);

  const calYear = year === "all" ? currentYear : Number(year) || currentYear;
  const calMonth = Number(month) || currentMonth;
  const weeks = useMemo(() => calendarMonth(calYear, calMonth), [calYear, calMonth]);
  const monthTotal = useMemo(
    () => weeks.flat().reduce((sum, cell) => sum + (cell ? dayCounts.get(cell.key) || 0 : 0), 0),
    [weeks, dayCounts]
  );

  const gridGroups = useMemo(
    () => (view === "grid" ? timelineGridGroups(filtered, groupBy) : []),
    [view, filtered, groupBy]
  );

  // In the calendar the month is navigation, not a filter, so it never lights up "Clear filters".
  const filtersActive =
    view === "calendar"
      ? type !== "all" || Boolean(q || store)
      : type !== "all" || Boolean(q || store || month) || (year !== String(currentYear) && year !== autoYear.current);
  const scopeLabel =
    [month ? MONTHS_LONG[Number(month) - 1] : "", year !== "all" ? year : ""].filter(Boolean).join(" ") || "All years";
  // Mirrors stepMonth's guard: once the calendar sits on a month after the current one, Next
  // would do nothing, so it is disabled rather than left clickable.
  const nextDisabled = calYear > currentYear || (calYear === currentYear && calMonth >= currentMonth);

  const pickView = next => {
    setView(next);
    if (next === "calendar") {
      if (year === "all") {
        yearTouched.current = true;
        setYear(String(currentYear));
      }
      if (!month) setMonth(String(currentMonth));
    }
  };

  const pickYear = value => {
    yearTouched.current = true;
    setYear(value);
  };

  const stepMonth = delta => {
    const target = new Date(calYear, calMonth - 1 + delta, 1);
    const ahead =
      target.getFullYear() > currentYear || (target.getFullYear() === currentYear && target.getMonth() + 1 > currentMonth);
    if (ahead) return;
    yearTouched.current = true;
    setYear(String(target.getFullYear()));
    setMonth(String(target.getMonth() + 1));
  };

  const clearFilters = () => {
    yearTouched.current = true;
    setType("all");
    setQInput("");
    setQ("");
    setStore("");
    setYear(String(currentYear));
    setMonth("");
  };

  const toggleExpanded = key =>
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const selectDay = key => {
    setSelectedDay(key);
    setDayLimit(TIMELINE_PAGE);
  };

  let content = null;
  if (view === "calendar") {
    content = (
      <section className="tl-cal" data-testid="tl-calendar">
        <div className="tl-cal-bar">
          <button type="button" className="tl-step" aria-label="Previous month" data-testid="tl-cal-prev" onClick={() => stepMonth(-1)}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <h2 className="tl-cal-title" data-testid="tl-cal-title">
            {MONTHS_LONG[calMonth - 1]} {calYear}
          </h2>
          <button
            type="button"
            className="tl-step"
            aria-label="Next month"
            data-testid="tl-cal-next"
            onClick={() => stepMonth(1)}
            disabled={nextDisabled}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          <span className="tl-cal-total" data-testid="tl-cal-total">
            {monthTotal.toLocaleString()} {monthTotal === 1 ? "event" : "events"}
          </span>
        </div>
        <div className="tl-cal-grid">
          {WEEKDAYS.map(day => (
            <span key={day} className="tl-cal-wd" aria-hidden="true">
              {day}
            </span>
          ))}
          {weeks.flat().map((cell, index) => {
            if (!cell) return <span key={`pad-${index}`} className="tl-cal-cell is-blank" aria-hidden="true" />;
            const entries = dayMap.get(cell.key) || [];
            const count = dayCounts.get(cell.key) || 0;
            const kinds = dayKinds(entries);
            return (
              <button
                key={cell.key}
                type="button"
                className={
                  "tl-cal-cell" +
                  (count ? " has-events" : "") +
                  (selectedDay === cell.key ? " on" : "") +
                  (cell.key === todayKey ? " is-today" : "")
                }
                data-testid={count ? `tl-cal-day-${cell.key}` : undefined}
                disabled={!count}
                aria-label={`${cell.key}, ${count} ${count === 1 ? "event" : "events"}`}
                data-tip={count ? dayTitle(dateFromKey(cell.key), now) : undefined}
                data-tip-sub={count ? `${count} ${count === 1 ? "event" : "events"} · ${kinds.map(kind => KIND_LABEL[kind] || kind).join(", ")}` : undefined}
                onClick={() => selectDay(cell.key)}
              >
                <span className="tl-cal-day">{cell.day}</span>
                {count ? <span className="tl-cal-count">{count}</span> : null}
                <span className="tl-cal-dots" aria-hidden="true">
                  {kinds.map(kind => (
                    <i key={kind} className="tl-cal-dot" data-kind={kind} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="tl-cal-legend" aria-hidden="true">
          {["session", "achievement", "game_added", "first_played"].map(kind => (
            <span key={kind}>
              <i className="tl-cal-dot" data-kind={kind} />
              {KIND_LABEL[kind]}
            </span>
          ))}
        </div>
        {monthTotal === 0 ? (
          <p className="tl-empty-line" data-testid="tl-cal-empty">
            No events in this period
          </p>
        ) : null}
        {selectedDay ? (
          <div className="tl-daypanel" data-testid="tl-day-panel">
            <div className="tl-daypanel-head">
              <h3 className="tl-daypanel-title">{dayTitle(dateFromKey(selectedDay), now)}</h3>
              <button type="button" className="tl-close" aria-label="Close" data-testid="tl-day-close" onClick={() => setSelectedDay("")}>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <ul className="tl-rows">
              {(dayMap.get(selectedDay) || []).slice(0, dayLimit).map(entry => (
                <EntryRow
                  key={entry.key}
                  entry={entry}
                  open={expanded.has(entry.key)}
                  onToggle={() => toggleExpanded(entry.key)}
                />
              ))}
            </ul>
            {(dayMap.get(selectedDay) || []).length > dayLimit ? (
              <button type="button" className="tl-more" onClick={() => setDayLimit(n => n + TIMELINE_PAGE)}>
                Show older
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  } else if (!filtered.length) {
    content = (
      <div className="card tl-empty" data-testid="tl-empty">
        <h2 className="card-title">
          <History size={15} aria-hidden="true" /> No events to show
        </h2>
        <p className="muted-text">
          {filtersActive
            ? "No events match these filters. Try another month or clear the search."
            : "Nothing has happened yet. Sessions, achievements and added games appear here."}
        </p>
      </div>
    );
  } else if (view === "grid") {
    content = (
      <div className="tl-grid" data-testid="tl-grid">
        {gridGroups.map(group => {
          const expandedKey = `grid:${group.key}`;
          const openAll = expanded.has(expandedKey);
          const shown = openAll ? group.items : group.items.slice(0, GRID_PREVIEW);
          return (
            <section className="tl-gsec" key={group.key}>
              <header className="tl-ghead">
                <h2 className="tl-gtitle">{gridPeriodLabel(group.key, groupBy, now)}</h2>
                <span className="tl-gcount">
                  {group.items.length} {group.items.length === 1 ? "game" : "games"}
                </span>
              </header>
              <div className="tl-tiles">
                {shown.map((item, index) => {
                  const lead = index === 0 && group.key === gridGroups[0].key;
                  return (
                  <Link key={item.key} className="tl-tile" to={`/library/${item.game.id}`} data-testid="tl-tile">
                    <span className="tl-tile-art">
                      {item.game.hasCover ? (
                        <img
                          src={artworkUrl(item.game, "cover")}
                          alt=""
                          loading={lead ? "eager" : "lazy"}
                          fetchPriority={lead ? "high" : undefined}
                        />
                      ) : (
                        <span className="tl-tile-letter">{item.game.name.slice(0, 1)}</span>
                      )}
                    </span>
                    <span className="tl-tile-name">{item.game.name}</span>
                    <span className="tl-tile-sub">{gridItemSub(item)}</span>
                  </Link>
                  );
                })}
              </div>
              {!openAll && group.items.length > GRID_PREVIEW ? (
                <button
                  type="button"
                  className="tl-more tl-more-sm"
                  data-testid="tl-group-more"
                  onClick={() => toggleExpanded(expandedKey)}
                >
                  +{group.items.length - GRID_PREVIEW} more
                </button>
              ) : null}
            </section>
          );
        })}
      </div>
    );
  } else {
    content = (
      <>
        {listDays.map(day => {
          const count = dayCounts.get(day.key) || 0;
          return (
            <section className="tl-day" key={day.key} data-testid="tl-day">
              <header className="tl-day-head">
                <h2 className="tl-day-title">{dayTitle(dateFromKey(day.key), now)}</h2>
                <span className="tl-day-count">
                  {count} {count === 1 ? "event" : "events"}
                </span>
              </header>
              <ul className="tl-rows">
                {day.entries.map(entry => (
                  <EntryRow
                    key={entry.key}
                    entry={entry}
                    open={expanded.has(entry.key)}
                    onToggle={() => toggleExpanded(entry.key)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
        {rows.length > limit ? (
          <div className="tl-morewrap">
            <button type="button" className="tl-more" data-testid="tl-more" onClick={() => setLimit(n => n + TIMELINE_PAGE)}>
              Show older · {rows.length - limit} more
            </button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <article className="page page-wide tl-page" data-testid="timeline-page">
      <div className="lib-head">
        <div>
          <h1 className="page-title">Timeline</h1>
        </div>
      </div>
      <p className="page-lede">What happened when: sessions, achievements, games added and first plays.</p>

      {error ? <p className="form-error">{error}</p> : null}
      {!data && !error ? <p className="page-lede">Loading…</p> : null}

      {data ? (
        <>
          <div className="tl-bar" data-testid="tl-bar">
            <div className="tl-types" role="group" aria-label="Event type">
              {TYPES.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={"tl-type" + (type === id ? " on" : "")}
                  data-testid={`tl-type-${id}`}
                  aria-pressed={type === id}
                  onClick={() => setType(id)}
                >
                  <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <div className="tl-right">
              <div className="tl-views" role="group" aria-label="View">
                {VIEWS.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={"tl-view" + (view === id ? " on" : "")}
                    data-testid={`tl-view-${id}`}
                    aria-pressed={view === id}
                    onClick={() => pickView(id)}
                  >
                    <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <Select
                data-testid="tl-store"
                className="tl-select"
                value={store}
                aria-label="Store"
                onChange={event => setStore(event.target.value)}
              >
                <option value="">All stores</option>
                {stores.map(item => (
                  <option key={item.label} value={item.label}>{`${item.label} (${item.count})`}</option>
                ))}
              </Select>
            </div>
          </div>

          <div className="tl-controls" data-testid="tl-controls">
            <label className="tl-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                data-testid="tl-search"
                value={qInput}
                placeholder="Search by game title"
                aria-label="Search by game title"
                onChange={event => setQInput(event.target.value)}
              />
            </label>
            <Select
              data-testid="tl-month"
              className="tl-select"
              value={month}
              aria-label="Jump to month"
              onChange={event => setMonth(event.target.value)}
            >
              <option value="">Jump to month</option>
              {MONTHS_LONG.map((label, index) => (
                <option key={label} value={String(index + 1)}>
                  {label}
                </option>
              ))}
            </Select>
            <Select
              data-testid="tl-year"
              className="tl-select tl-select-year"
              value={year}
              aria-label="Year"
              onChange={event => pickYear(event.target.value)}
            >
              {years.map(item => (
                <option key={item} value={String(item)}>
                  {String(item)}
                </option>
              ))}
              <option value="all">All years</option>
            </Select>
            {view === "grid" ? (
              <div className="tl-groups" role="group" aria-label="Group by">
                <span className="tl-groups-label">Group by</span>
                {GROUPS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={"tl-groupbtn" + (groupBy === id ? " on" : "")}
                    data-testid={`tl-group-${id}`}
                    aria-pressed={groupBy === id}
                    onClick={() => setGroupBy(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            {filtersActive ? (
              <button type="button" className="tl-clear" data-testid="tl-clear" onClick={clearFilters}>
                Clear filters
              </button>
            ) : null}
          </div>

          <p className="tl-summary" data-testid="tl-summary">
            {filtered.length.toLocaleString()} {filtered.length === 1 ? "event" : "events"} · {scopeLabel}
          </p>

          {content}
        </>
      ) : null}
    </article>
  );
}
