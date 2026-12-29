/**
 * Pure Timeline helpers: event filtering, day grouping, calendar cells and grid grouping
 * (no React, no DOM — tests import this directly).
 */
import { localDateKey, startOfDay } from "./playtimeStats.mjs";

/** Facet label for events whose game carries no Store: category. */
export const NO_STORE = "No store";

/** Rows a List page shows before "Show older". */
export const TIMELINE_PAGE = 60;

/** Tiles a Grid group shows before "+N more". */
export const GRID_PREVIEW = 12;

export const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Store labels an event belongs to; games with no Store: category count as "No store". */
const storeLabels = event => (event.stores && event.stores.length ? event.stores : [NO_STORE]);

const validDate = ts => {
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Local YYYY-MM-DD of an event timestamp ("" when the timestamp is unusable). */
export function eventDayKey(ts) {
  const date = validDate(ts);
  return date ? localDateKey(date) : "";
}

export function eventYear(ts) {
  const date = validDate(ts);
  return date ? date.getFullYear() : 0;
}

export function eventMonth(ts) {
  const date = validDate(ts);
  return date ? date.getMonth() + 1 : 0;
}

/** Years that have events (newest first), always including `currentYear`. */
export function timelineYears(events, currentYear) {
  const years = new Set();
  for (const event of events || []) {
    const year = eventYear(event.ts);
    if (year) years.add(year);
  }
  if (currentYear) years.add(currentYear);
  return [...years].sort((a, b) => b - a);
}

/** Store facet options with event counts; games without a Store: category count as "No store". */
export function timelineStores(events) {
  const counts = new Map();
  for (const event of events || []) {
    for (const label of storeLabels(event)) counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([label, count]) => ({ label, count }));
}

/** Apply the Timeline filters. `year` is a string ("all" = every year); `month` is "" or 1..12. */
export function filterTimeline(events, { type = "all", q = "", store = "", year = "all", month = "" } = {}) {
  const needle = String(q || "").trim().toLowerCase();
  const wantedMonth = month ? Number(month) || 0 : 0;
  const wantedYear = year ? String(year) : "all";
  return (events || []).filter(event => {
    if (type !== "all" && event.type !== type) return false;
    if (wantedMonth && eventMonth(event.ts) !== wantedMonth) return false;
    if (wantedYear !== "all" && String(eventYear(event.ts)) !== wantedYear) return false;
    if (store && !storeLabels(event).includes(store)) return false;
    if (needle && !String(event.game?.name || "").toLowerCase().includes(needle)) return false;
    return true;
  });
}

/** Row kind of a game's day: a first play wins, then recorded sessions, else a bare add. */
function gameRowKind(group) {
  if (group.first) return "first_played";
  if (group.sessions.length) return "session";
  return "game_added";
}

/** Tile caption kind of a game in a grid period. */
function gridItemKind(item) {
  if (item.first) return "first_played";
  if (item.seconds > 0) return "session";
  if (item.achievement) return "achievement";
  return "game_added";
}

/** One game row for a game's events on one day (sessions summed, first-play and added flags kept). */
function gameRow(group) {
  const seconds = group.sessions.reduce((sum, session) => sum + (Number(session.seconds) || 0), 0);
  return {
    key: `g:${group.game.id}:${group.ts}`,
    kind: gameRowKind(group),
    ts: group.ts,
    game: group.game,
    stores: group.stores,
    seconds,
    sessions: group.sessions.length,
    firstPlayed: group.first,
    added: group.added,
  };
}

/**
 * Collapse one day's events into Timeline rows: one row per game played or first-played that
 * day, one "N games added" group when several games were only added, one row per achievement.
 */
export function buildDayEntries(events) {
  const achievements = [];
  const byGame = new Map();
  for (const event of events || []) {
    if (!event || !event.game) continue;
    if (event.type === "achievement") {
      achievements.push({
        key: `a:${event.game.id}:${event.apiName || ""}:${event.ts}`,
        kind: "achievement",
        ts: event.ts,
        game: event.game,
        stores: event.stores || [],
        name: event.name || "",
        apiName: event.apiName || "",
        icon: event.icon || "",
      });
      continue;
    }
    if (event.type !== "session" && event.type !== "first_played" && event.type !== "game_added") continue;
    let group = byGame.get(event.game.id);
    if (!group) {
      group = { game: event.game, stores: event.stores || [], sessions: [], first: false, added: false, ts: event.ts };
      byGame.set(event.game.id, group);
    }
    if (event.type === "session") group.sessions.push(event);
    else if (event.type === "first_played") group.first = true;
    else group.added = true;
    if (Date.parse(event.ts) > Date.parse(group.ts)) group.ts = event.ts;
  }
  const entries = [];
  const addedOnly = [];
  for (const group of byGame.values()) {
    if (group.added && !group.sessions.length && !group.first) addedOnly.push(group);
    else entries.push(gameRow(group));
  }
  if (addedOnly.length > 1) {
    addedOnly.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
    entries.push({
      key: `added:${addedOnly[0].ts}`,
      kind: "added_group",
      ts: addedOnly[0].ts,
      count: addedOnly.length,
      games: addedOnly.map(group => group.game),
    });
  } else {
    for (const group of addedOnly) entries.push(gameRow(group));
  }
  entries.push(...achievements);
  entries.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  return entries;
}

/** Local days with their Timeline rows, newest day first. */
export function buildTimelineDays(events) {
  const byDay = new Map();
  for (const event of events || []) {
    const key = eventDayKey(event?.ts);
    if (!key) continue;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(event);
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, dayEvents]) => ({ key, entries: buildDayEntries(dayEvents) }));
}

/** "Today, Tuesday, December 29, 2026" / "Yesterday, …" / "Tuesday, December 16, 2026". */
export function dayTitle(date, now = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) return "";
  const days = Math.round((startOfDay(now) - startOfDay(target)) / 86400000);
  const long = target.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  if (days === 0) return `Today, ${long}`;
  if (days === 1) return `Yesterday, ${long}`;
  return long;
}

/** Weeks of a month (Sun-first) for the Calendar view; null cells pad before the 1st and after the last day. */
export function calendarMonth(year, month) {
  const first = new Date(year, month - 1, 1);
  const total = new Date(year, month, 0).getDate();
  const cells = [];
  for (let i = 0; i < first.getDay(); i += 1) cells.push(null);
  for (let day = 1; day <= total; day += 1) cells.push({ key: localDateKey(new Date(year, month - 1, day)), day });
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The Calendar dot kinds present in one day's rows ("added_group" folds into "game_added"). */
export function dayKinds(entries) {
  const kinds = new Set();
  for (const entry of entries || []) kinds.add(entry.kind === "added_group" ? "game_added" : entry.kind);
  return [...kinds];
}

/** Period key of a timestamp: "YYYY-MM-DD" for day/week (weeks start Monday), "YYYY-MM" for month. */
export function gridPeriodKey(ts, groupBy = "day") {
  const date = validDate(ts);
  if (!date) return "";
  if (groupBy === "month") return localDateKey(date).slice(0, 7);
  if (groupBy === "week") {
    const day = startOfDay(date);
    day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
    return localDateKey(day);
  }
  return localDateKey(date);
}

/** Heading for a Grid period key. */
export function gridPeriodLabel(key, groupBy = "day", now = new Date()) {
  if (!key) return "";
  if (groupBy === "month") {
    const [year, month] = key.split("-").map(Number);
    return `${MONTHS_LONG[(month || 1) - 1]} ${year}`;
  }
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  if (groupBy === "week") {
    return `Week of ${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
  }
  return dayTitle(date, now);
}

/**
 * Games for the Grid view: one tile per game per period, newest period first. Several events for
 * the same game in one period collapse into one tile (session time adds up).
 */
export function timelineGridGroups(events, groupBy = "day") {
  const groups = new Map();
  for (const event of events || []) {
    if (!event || !event.game) continue;
    const period = gridPeriodKey(event.ts, groupBy);
    if (!period) continue;
    let periodItems = groups.get(period);
    if (!periodItems) {
      periodItems = new Map();
      groups.set(period, periodItems);
    }
    let item = periodItems.get(event.game.id);
    if (!item) {
      item = {
        key: `${period}:${event.game.id}`,
        game: event.game,
        stores: event.stores || [],
        ts: event.ts,
        seconds: 0,
        first: false,
        added: false,
        achievement: false,
      };
      periodItems.set(event.game.id, item);
    }
    if (event.type === "session") item.seconds += Number(event.seconds) || 0;
    else if (event.type === "first_played") item.first = true;
    else if (event.type === "game_added") item.added = true;
    else if (event.type === "achievement") item.achievement = true;
    if (Date.parse(event.ts) > Date.parse(item.ts)) item.ts = event.ts;
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, periodItems]) => ({
      key,
      items: [...periodItems.values()].map(item => ({ ...item, kind: gridItemKind(item) })),
    }));
}
