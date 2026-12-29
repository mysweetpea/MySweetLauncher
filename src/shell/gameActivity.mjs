/**
 * Pure helpers behind the Playtime → game activity drill-in (GameActivity.jsx): month buckets
 * from the recorded day rows, the day chart of one month, the 12-month strip and its sessions.
 */
import { MONTHS_SHORT, localDateKey } from "./playtimeStats.mjs";
import { MONTHS_LONG } from "./timelineStats.mjs";
import { niceChartScale } from "./gameDetail.mjs";

/** "2026-09-14" → "2026-09"; anything that is not a local date key → "". */
export const monthKeyOf = dateKey => {
  const key = String(dateKey || "");
  return /^\d{4}-\d{2}/.test(key) ? key.slice(0, 7) : "";
};

/** "2026-09" → "September 2026". */
export function monthTitle(key) {
  const [year, month] = String(key || "").split("-").map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return "";
  return `${MONTHS_LONG[month - 1]} ${year}`;
}

/** HH:MM in the user's locale; "" when the timestamp is unusable. */
export function clockTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** The session's end: stored ended_at, else start + seconds (a launch that was cut off). */
export function sessionEndIso(session) {
  if (!session || !session.startedAt) return "";
  if (session.endedAt) return session.endedAt;
  const start = new Date(session.startedAt).getTime();
  return Number.isFinite(start) ? new Date(start + (Number(session.seconds) || 0) * 1000).toISOString() : "";
}

/**
 * "Sep 12" (month + day; the drill-in header already names the year). Accepts an ISO timestamp
 * or a local date key — a key must be parsed as LOCAL midnight or it lands a day early west of
 * UTC (new Date("2026-12-28") is UTC).
 */
export function monthDay(value) {
  const raw = String(value || "");
  const key = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const date = key ? new Date(Number(key[1]), Number(key[2]) - 1, Number(key[3])) : new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Aggregate the recorded day rows into month buckets, oldest first. */
export function activityMonths(activity) {
  const map = new Map();
  for (const row of Array.isArray(activity) ? activity : []) {
    const key = monthKeyOf(row && row.date);
    if (!key) continue;
    const bucket = map.get(key) || { key, seconds: 0, sessions: 0 };
    bucket.seconds += Math.max(0, Number(row.seconds) || 0);
    bucket.sessions += Math.max(0, Number(row.sessions) || 0);
    map.set(key, bucket);
  }
  return [...map.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Months the stepper walks: those with recorded time, else every recorded month. */
export function playedMonths(activity) {
  const months = activityMonths(activity);
  const played = months.filter(month => month.seconds > 0);
  return played.length ? played : months;
}

/** The month the drill-in opens on: the latest month with recorded play ("" when none). */
export function defaultMonth(activity) {
  const months = playedMonths(activity);
  return months.length ? months[months.length - 1].key : "";
}

/** Every calendar day of one month (zero-filled), plus the totals and the y-scale for its chart. */
export function monthDays(activity, key, now = new Date()) {
  const [year, month] = String(key || "").split("-").map(Number);
  const empty = { days: [], totalSeconds: 0, sessions: 0, activeDays: 0, best: null, scale: niceChartScale(0) };
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return empty;
  const totals = new Map();
  for (const row of Array.isArray(activity) ? activity : []) {
    if (!row || monthKeyOf(row.date) !== key) continue;
    totals.set(row.date, { seconds: Math.max(0, Number(row.seconds) || 0), sessions: Math.max(0, Number(row.sessions) || 0) });
  }
  const length = new Date(year, month, 0).getDate();
  const todayKey = localDateKey(now);
  const days = [];
  let totalSeconds = 0;
  let sessions = 0;
  let activeDays = 0;
  let best = null;
  for (let day = 1; day <= length; day += 1) {
    const dayKey = localDateKey(new Date(year, month - 1, day));
    const cell = totals.get(dayKey) || { seconds: 0, sessions: 0 };
    totalSeconds += cell.seconds;
    sessions += cell.sessions;
    if (cell.seconds > 0 || cell.sessions > 0) activeDays += 1;
    if (cell.seconds > 0 && (!best || cell.seconds > best.seconds)) {
      best = { key: dayKey, day, seconds: cell.seconds, sessions: cell.sessions };
    }
    days.push({
      key: dayKey,
      day,
      label: String(day),
      seconds: cell.seconds,
      sessions: cell.sessions,
      isToday: dayKey === todayKey,
      isFuture: dayKey > todayKey,
    });
  }
  return { days, totalSeconds, sessions, activeDays, best, scale: niceChartScale(best ? best.seconds : 0) };
}

/** 12 consecutive months ending on the selected month (oldest → newest) for the strip chart. */
export function monthStrip(activity, endKey) {
  const [endYear, endMonth] = String(endKey || "").split("-").map(Number);
  if (!Number.isFinite(endYear) || !Number.isFinite(endMonth) || endMonth < 1 || endMonth > 12) return [];
  const totals = new Map(activityMonths(activity).map(month => [month.key, month]));
  const strip = [];
  for (let back = 11; back >= 0; back -= 1) {
    const date = new Date(endYear, endMonth - 1 - back, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const found = totals.get(key);
    strip.push({
      key,
      label: MONTHS_SHORT[date.getMonth()],
      fullLabel: `${MONTHS_LONG[date.getMonth()]} ${date.getFullYear()}`,
      seconds: found ? found.seconds : 0,
      sessions: found ? found.sessions : 0,
      current: key === endKey,
    });
  }
  return strip;
}

/** The sessions inside one month (sorted newest first) and the longest session found there. */
export function monthSessions(sessions, key) {
  const list = (Array.isArray(sessions) ? sessions : [])
    .filter(session => {
      const started = new Date(session && session.startedAt);
      return !Number.isNaN(started.getTime()) && localDateKey(started).startsWith(`${key}-`);
    })
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  let longest = null;
  for (const session of list) {
    const seconds = Number(session.seconds) || 0;
    if (seconds > 0 && (!longest || seconds > longest.seconds)) longest = { id: session.id, seconds, startedAt: session.startedAt };
  }
  return {
    list,
    longestSeconds: longest ? longest.seconds : 0,
    longestAt: longest ? longest.startedAt : "",
  };
}
