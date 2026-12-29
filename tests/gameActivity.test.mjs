import test from "node:test";
import assert from "node:assert/strict";
import {
  activityMonths,
  defaultMonth,
  monthDay,
  monthDays,
  monthKeyOf,
  monthSessions,
  monthStrip,
  monthTitle,
  playedMonths,
  sessionEndIso,
} from "../src/shell/gameActivity.mjs";

// Local-time helper: ISO strings built from local parts, the same clock the day buckets use.
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

const activity = [
  { date: "2025-10-04", seconds: 600, sessions: 1 },
  { date: "2026-03-10", seconds: 1800, sessions: 2 },
  { date: "2026-09-12", seconds: 4620, sessions: 3 },
  { date: "2026-09-14", seconds: 2400, sessions: 1 },
];

test("month keys and titles", () => {
  assert.equal(monthKeyOf("2026-09-14"), "2026-09");
  assert.equal(monthKeyOf("nope"), "");
  assert.equal(monthKeyOf(""), "");
  assert.equal(monthTitle("2026-09"), "September 2026");
  assert.equal(monthTitle("bad"), "");
  assert.equal(monthDay(at(2026, 9, 12)), "Sep 12");
  assert.equal(monthDay("2026-09-12"), "Sep 12", "a date key is read as local midnight, never UTC");
  assert.equal(monthDay("2026-12-28"), "Dec 28");
});

test("activityMonths sums day rows into month buckets, oldest first", () => {
  const months = activityMonths(activity);
  assert.deepEqual(months, [
    { key: "2025-10", seconds: 600, sessions: 1 },
    { key: "2026-03", seconds: 1800, sessions: 2 },
    { key: "2026-09", seconds: 7020, sessions: 4 },
  ]);
  assert.deepEqual(activityMonths(null), []);
  assert.deepEqual(activityMonths([{ date: "x", seconds: 5 }]), []);
});

test("playedMonths skips idle months; defaultMonth opens on the latest played month", () => {
  const withIdle = [...activity, { date: "2026-08-03", seconds: 0, sessions: 2 }];
  assert.deepEqual(
    playedMonths(withIdle).map(month => month.key),
    ["2025-10", "2026-03", "2026-09"],
    "an idle month with only zero-second rows is not a stepper stop"
  );
  assert.equal(defaultMonth(withIdle), "2026-09");
  assert.equal(defaultMonth([{ date: "2026-01-03", seconds: 0, sessions: 1 }]), "2026-01", "only idle months: fall back to them");
  assert.equal(defaultMonth([]), "");
});

test("monthDays fills every calendar day of the month and totals it", () => {
  const now = new Date(2026, 8, 15, 12); // Sep 15 2026
  const { days, totalSeconds, sessions, activeDays, best, scale } = monthDays(activity, "2026-09", now);
  assert.equal(days.length, 30, "September has 30 days");
  assert.equal(days[0].key, "2026-09-01");
  assert.equal(days[29].key, "2026-09-30");
  assert.equal(totalSeconds, 4620 + 2400);
  assert.equal(sessions, 4);
  assert.equal(activeDays, 2);
  assert.equal(best.key, "2026-09-12");
  assert.equal(best.seconds, 4620);
  assert.ok(scale.maxSeconds >= 4620 && scale.midSeconds <= scale.maxSeconds, "scale covers the peak day");
  assert.equal(days[14].isToday, true, "Sep 15 is today");
  assert.equal(days[15].isFuture, true);
  assert.equal(days[11].seconds, 4620);
  assert.equal(days[13].seconds, 2400);

  const empty = monthDays(activity, "2026-07", now);
  assert.equal(empty.days.length, 31);
  assert.equal(empty.totalSeconds, 0);
  assert.equal(empty.best, null);
  assert.deepEqual(monthDays(activity, "bogus", now).days, []);
});

test("monthStrip is 12 months ending on the selected month", () => {
  const strip = monthStrip(activity, "2026-09");
  assert.equal(strip.length, 12);
  assert.equal(strip[0].key, "2025-10");
  assert.equal(strip[0].label, "Oct");
  assert.equal(strip[0].seconds, 600);
  assert.equal(strip[11].key, "2026-09");
  assert.equal(strip[11].current, true);
  assert.equal(strip[11].seconds, 7020);
  assert.equal(strip.filter(item => item.current).length, 1);
  assert.equal(strip.find(item => item.key === "2026-03").seconds, 1800);
  assert.equal(strip.find(item => item.key === "2026-07").seconds, 0);
  assert.deepEqual(monthStrip(activity, ""), []);
});

test("monthSessions filters a month, newest first, and finds its longest session", () => {
  // the longest session is NOT the newest one, so ordering and "longest" cannot be confused
  const newest = { id: 5, startedAt: at(2026, 9, 16, 6, 18), endedAt: "", seconds: 3120 };
  const longest = { id: 4, startedAt: at(2026, 9, 15, 18, 40), endedAt: "", seconds: 4000 };
  const earlier = { id: 3, startedAt: at(2026, 9, 15, 16, 13), endedAt: "", seconds: 540 };
  const nextMonth = { id: 2, startedAt: at(2026, 10, 1, 9, 0), endedAt: "", seconds: 60 };
  // deliberately out of order: monthSessions owns the newest-first contract
  const sessions = [earlier, nextMonth, longest, newest];
  const { list, longestSeconds, longestAt } = monthSessions(sessions, "2026-09");
  assert.deepEqual(list.map(session => session.id), [5, 4, 3]);
  assert.equal(longestSeconds, 4000);
  assert.equal(longestAt, longest.startedAt);
  assert.deepEqual(monthSessions(sessions, "2026-01").list, []);
  assert.equal(monthSessions(sessions, "2026-01").longestSeconds, 0);
});

test("session end falls back to start + seconds when ended_at is missing", () => {
  assert.equal(sessionEndIso(null), "", "a missing session is empty, not an epoch date");
  const start = at(2026, 9, 15, 18, 40);
  const end = sessionEndIso({ startedAt: start, endedAt: "", seconds: 2700 });
  assert.equal(new Date(end).getTime() - new Date(start).getTime(), 2700 * 1000);
  assert.equal(sessionEndIso({ startedAt: start, endedAt: at(2026, 9, 15, 19, 25), seconds: 2700 }), at(2026, 9, 15, 19, 25));
});
