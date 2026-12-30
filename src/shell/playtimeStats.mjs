/** Pure data helpers for the Playtime page and the detail Activity tab (no React, no DOM). */

import { formatPlaytime } from "./playtimeFormat.mjs";

export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Session-length histogram buckets in minutes, matching playtimeOverview.sessionBuckets keys. */
export const SESSION_BUCKETS = [
  { key: "lt1m", label: "<1m" },
  { key: "m1to5", label: "1-5m" },
  { key: "m5to15", label: "5-15m" },
  { key: "m15to30", label: "15-30m" },
  { key: "m30to60", label: "30-60m" },
  { key: "h1to2", label: "1-2h" },
  { key: "h2plus", label: "2h+" },
];

/** Sum one numeric field per date key, skipping rows without a date (missing values count as 0). */
export function aggregateByDate(rows, field = "seconds") {
  const byDate = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.date) continue;
    const key = String(row.date);
    byDate.set(key, (byDate.get(key) || 0) + (Number(row[field]) || 0));
  }
  return byDate;
}

/** True when any Playtime filter (installation, store, genre, play style, name) would narrow the set. */
export function hasActiveFilters(filters) {
  if (!filters || typeof filters !== "object") return false;
  const text = value => String(value ?? "").trim();
  return Boolean(
    (filters.installed && filters.installed !== "all") ||
      text(filters.store) ||
      text(filters.genre) ||
      text(filters.style) ||
      text(filters.q)
  );
}

/** "1 session" / "3 sessions". */
export const sessionCountLabel = count => `${count} ${count === 1 ? "session" : "sessions"}`;

/** Tooltip sub-line for a chart mark: playtime plus session count ("No play" for an empty mark). */
export function playTip(seconds, sessions) {
  if (!(seconds > 0)) return "No play";
  return sessions > 0 ? `${formatPlaytime(seconds)} · ${sessionCountLabel(sessions)}` : formatPlaytime(seconds);
}

/** Local YYYY-MM-DD key — the same day buckets the main process records play_sessions under. */
export function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function startOfDay(value) {
  const date = value instanceof Date ? value : new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
}

export function dateFromKey(key) {
  const [y, m, d] = String(key || "").split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}

export function dayLabel(date) {
  return `${MONTHS_SHORT[date.getMonth()]} ${date.getDate()}`;
}

export function dayFullLabel(date) {
  return `${DAYS_SHORT[date.getDay()]}, ${dayLabel(date)}, ${date.getFullYear()}`;
}

/** Longest run of consecutive days with recorded playtime (local calendar days). */
export function longestStreak(daily) {
  const byDate = aggregateByDate(daily);
  const keys = [...byDate.entries()]
    .filter(([, seconds]) => seconds > 0)
    .map(([key]) => key)
    .sort();
  let best = 0;
  let run = 0;
  let previous = null;
  for (const key of keys) {
    const date = dateFromKey(key);
    if (previous && Math.round((date - previous) / 86400000) === 1) run += 1;
    else run = 1;
    if (run > best) best = run;
    previous = date;
  }
  return best;
}

/**
 * Calendar heatmap of the last `weeks` weeks (Sunday-first columns, like GitHub).
 * Intensity is scaled against the 90th percentile of active days so one outlier day does
 * not flatten every other cell (ported from the GameScrobbler heatmap idea).
 */
/**
 * Cells: { key, date, seconds, sessions, level (0-4), week, day (0=Sun), future }. Future
 * placeholders carry neither seconds nor sessions.
 */
export function heatmapWeeks(daily, { weeks = 53, now = new Date() } = {}) {
  const byDate = aggregateByDate(daily);
  const sessionsByDate = aggregateByDate(daily, "sessions");
  const today = startOfDay(now);
  const weekStart = addDays(today, -today.getDay());
  const start = addDays(weekStart, -(weeks - 1) * 7);
  const startKey = localDateKey(start);
  // Scale against the days actually rendered: an old high-playtime day outside the 53-week
  // window must not flatten every visible cell to level 1.
  const todayKey = localDateKey(today);
  const nonzero = [...byDate.entries()]
    .filter(([key, value]) => value > 0 && key >= startKey && key <= todayKey)
    .map(([, value]) => value)
    .sort((a, b) => a - b);
  const full = nonzero.length ? nonzero[Math.max(0, Math.ceil(nonzero.length * 0.9) - 1)] : 0;
  const cells = [];
  const months = [];
  let activeDays = 0;
  let best = null;
  let lastMonth = -1;
  for (let i = 0; i < weeks * 7; i += 1) {
    const date = addDays(start, i);
    const week = Math.floor(i / 7);
    if (date > today) {
      cells.push({ key: `future-${i}`, future: true, week, day: i % 7 });
      continue;
    }
    const key = localDateKey(date);
    const seconds = byDate.get(key) || 0;
    const sessions = sessionsByDate.get(key) || 0;
    let level = 0;
    if (seconds > 0) {
      activeDays += 1;
      const ratio = full > 0 ? seconds / full : 1;
      if (ratio >= 1) level = 4;
      else if (ratio >= 0.66) level = 3;
      else if (ratio >= 0.33) level = 2;
      else level = 1;
      if (!best || seconds > best.seconds) best = { key, seconds, label: dayLabel(date) };
    }
    cells.push({ key, date: key, seconds, sessions, level, week, day: i % 7, future: false });
    if (i % 7 === 0 && date.getDate() <= 7 && date.getMonth() !== lastMonth) {
      lastMonth = date.getMonth();
      months.push({ week, label: MONTHS_SHORT[date.getMonth()] });
    }
  }
  return { weeks, cells, months, activeDays, best };
}

/** Newest-first day groups for the session lists: { key, label, count, totalSeconds, items }. */
export function groupSessionsByDay(sessions) {
  const groups = [];
  const index = new Map();
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session) continue;
    const started = new Date(session.startedAt);
    const invalid = Number.isNaN(started.getTime());
    const key = invalid ? "" : localDateKey(started);
    let group = index.get(key);
    if (!group) {
      group = {
        key: key || "unknown",
        label: invalid ? "Unknown date" : `${dayLabel(started)}, ${started.getFullYear()}`,
        sortKey: invalid ? "" : key,
        count: 0,
        totalSeconds: 0,
        items: [],
      };
      index.set(key, group);
      groups.push(group);
    }
    group.items.push(session);
    group.count += 1;
    group.totalSeconds += Number(session.seconds) || 0;
  }
  groups.sort((a, b) => String(b.sortKey).localeCompare(String(a.sortKey)));
  return groups;
}

/**
 * How many rows of a day group an unexpanded session preview still hides. The preview slices to
 * a fixed row count, so its last visible day can report more sessions (from the daily roll-up)
 * than rows rendered; the card shows this number as an affordance to load the rest.
 */
export function hiddenSessionRows(group) {
  if (!group) return 0;
  const total = Number(group.count) || 0;
  const shown = Array.isArray(group.items) ? group.items.length : 0;
  return Math.max(0, total - shown);
}

/**
 * Round percentage shares (values summing to ~100) with the largest-remainder method so the
 * whole numbers still add up to 100. Values that do not sum to 100 are rounded as-is.
 */
export function wholeShares(values) {
  if (!values.length) return [];
  const floors = values.map(value => Math.floor(value));
  // Inputs that are not shares of one whole (e.g. all zeros, or a partial slice) are rounded
  // as-is instead of being inflated to reach 100.
  const sum = values.reduce((acc, value) => acc + value, 0);
  if (Math.abs(sum - 100) > 0.5) return values.map(value => Math.round(value));
  let spare = 100 - floors.reduce((acc, value) => acc + value, 0);
  const byRemainder = values
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRemainder.length && spare > 0; i += 1, spare -= 1) floors[byRemainder[i].index] += 1;
  return floors;
}

/** Bar width in percent of `total` (share of playtime) with a small visible floor. */
export function barWidth(seconds, total, min = 1) {
  const t = Number(total) || 0;
  const s = Number(seconds) || 0;
  if (t <= 0 || s <= 0) return min;
  return Math.max(min, Math.round((s / t) * 1000) / 10);
}

export function shareLabel(seconds, total) {
  const s = Number(seconds) || 0;
  const t = Number(total) || 0;
  if (s <= 0 || t <= 0) return "0%";
  const pct = (s / t) * 100;
  if (pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}
