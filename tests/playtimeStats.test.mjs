import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateByDate,
  dayFullLabel,
  heatmapWeeks,
  longestStreak,
  groupSessionsByDay,
  hasActiveFilters,
  hiddenSessionRows,
  playTip,
  sessionCountLabel,
  wholeShares,
  shareLabel,
  barWidth,
} from "../src/shell/playtimeStats.mjs";

test("heatmapWeeks maps active days onto the last 53 weeks", () => {
  const now = new Date(2026, 11, 29, 12); // Tue Dec 29 2026
  const heat = heatmapWeeks(
    [
      { date: "2026-12-26", seconds: 1151 },
      { date: "2026-12-27", seconds: 390 },
      { date: "2026-12-28", seconds: 962 },
      { date: "2026-12-29", seconds: 1923 },
    ],
    { now }
  );
  assert.equal(heat.cells.length, 53 * 7);
  assert.equal(heat.activeDays, 4);
  assert.equal(heat.best.key, "2026-12-29");
  assert.equal(heat.best.label, "Dec 29");
  // the last column is the current week: Sunday Dec 27 .. Saturday Jan 2 (4 future cells)
  const current = heat.cells.slice(52 * 7);
  assert.equal(current[0].key, "2026-12-27");
  assert.equal(current[1].key, "2026-12-28");
  assert.equal(current[2].key, "2026-12-29");
  assert.ok(current[3].future, "days after today are blank placeholders");
  assert.ok(heat.cells.some(cell => cell.key === "2026-12-29" && cell.level === 4));
  assert.ok(heat.months.length >= 12, "a label for every month of the year");
  assert.equal(heat.cells.find(cell => cell.key === "2026-12-29").sessions, 0, "rows without a sessions field count as 0");
  const withSessions = heatmapWeeks([{ date: "2026-12-29", seconds: 600, sessions: 4 }], { now });
  assert.equal(withSessions.cells.find(cell => cell.key === "2026-12-29").sessions, 4, "heatmap cells carry session counts");
  assert.equal(dayFullLabel(new Date(2026, 11, 29)), "Tue, Dec 29, 2026", "full day label rendered in the heatmap tooltip");
  assert.ok(heat.months.every((month, i) => i === 0 || month.week > heat.months[i - 1].week));
  assert.equal(heatmapWeeks([], { now }).activeDays, 0);
  assert.equal(heatmapWeeks([], { now }).best, null);
});

test("heatmapWeeks scales against in-window days only", () => {
  const now = new Date(2026, 11, 29, 12);
  const heat = heatmapWeeks(
    [
      { date: "2025-01-15", seconds: 1000000 }, // long before the 53-week window
      { date: "2025-02-20", seconds: 2000000 },
      { date: "2026-12-28", seconds: 100 },
      { date: "2026-12-29", seconds: 200 },
    ],
    { now }
  );
  assert.equal(heat.activeDays, 2, "only in-window days are rendered");
  const best = heat.cells.find(cell => cell.key === "2026-12-29");
  assert.equal(best.level, 4, "the old outlier days must not flatten the visible scale");
});

test("longestStreak counts consecutive active days only", () => {
  assert.equal(longestStreak([]), 0);
  assert.equal(longestStreak([{ date: "2026-12-26", seconds: 60 }, { date: "2026-12-27", seconds: 0 }]), 1);
  assert.equal(
    longestStreak([
      { date: "2026-12-26", seconds: 60 },
      { date: "2026-12-27", seconds: 60 },
      { date: "2026-12-28", seconds: 60 },
      { date: "2026-12-30", seconds: 60 },
    ]),
    3
  );
});

test("groupSessionsByDay groups newest first and totals each day", () => {
  const groups = groupSessionsByDay([
    { id: 3, startedAt: new Date(2026, 11, 28, 21, 7).toISOString(), seconds: 780 },
    { id: 2, startedAt: new Date(2026, 11, 28, 20, 32).toISOString(), seconds: 1140 },
    { id: 1, startedAt: new Date(2026, 11, 27, 17, 58).toISOString(), seconds: 420 },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, "2026-12-28");
  assert.equal(groups[0].label, "Dec 28, 2026");
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].totalSeconds, 1920);
  assert.equal(groups[1].key, "2026-12-27");
  assert.equal(groups[1].items[0].id, 1);
  assert.deepEqual(groupSessionsByDay([]), []);
});

test("wholeShares adds shares up to 100 and leaves non-share inputs rounded as-is", () => {
  assert.deepEqual(wholeShares([33.4, 33.4, 33.2]), [34, 33, 33]);
  assert.deepEqual(wholeShares([0, 0]), [0, 0], "all-zero shares must not inflate to 1%");
  assert.deepEqual(wholeShares([50, 49]), [50, 49], "partial slices are not stretched to 100");
  assert.deepEqual(wholeShares([]), []);
  assert.equal(shareLabel(0, 100), "0%");
  assert.equal(shareLabel(1, 1000), "<1%");
  assert.equal(shareLabel(5900, 10000), "59%");
  assert.equal(barWidth(5900, 10000, 1.2), 59);
  assert.equal(barWidth(1, 10000, 1.2), 1.2, "tiny shares keep the visible floor");
  assert.equal(barWidth(500, 0, 1.2), 1.2, "zero total never divides by zero");
});

test("groupSessionsByDay keeps sessions without a valid date in an unknown group sorted last", () => {
  const groups = groupSessionsByDay([
    { id: 1, startedAt: new Date(2026, 11, 28, 12).toISOString(), seconds: 60 },
    { id: 2, seconds: 120 },
    null,
    { id: 3, startedAt: "not-a-date", seconds: 60 },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, "2026-12-28");
  assert.equal(groups[1].key, "unknown");
  assert.equal(groups[1].label, "Unknown date");
  assert.equal(groups[1].count, 2);
  assert.equal(groups[1].totalSeconds, 180);
});

test("aggregateByDate sums any numeric field and tooltip helpers read consistently", () => {
  const rows = [
    { date: "2026-12-29", seconds: 600, sessions: 3 },
    null,
    { date: null, seconds: 50, sessions: 1 },
    { date: "2026-12-29", seconds: 300, sessions: 2 },
    { date: "2026-12-28", seconds: 120, sessions: "1" },
  ];
  assert.deepEqual([...aggregateByDate(rows).entries()], [["2026-12-29", 900], ["2026-12-28", 120]]);
  assert.deepEqual([...aggregateByDate(rows, "sessions").entries()], [["2026-12-29", 5], ["2026-12-28", 1]]);
  assert.equal(sessionCountLabel(1), "1 session");
  assert.equal(sessionCountLabel(4), "4 sessions");
  assert.equal(playTip(0, 0), "No play");
  assert.equal(playTip(1200, 0), "20m", "a day without session rows shows playtime only");
  assert.equal(playTip(1200, 2), "20m · 2 sessions");
});

test("hasActiveFilters ignores blank values and treats a partial filters object as active", () => {
  assert.equal(hasActiveFilters(undefined), false);
  assert.equal(hasActiveFilters(null), false);
  assert.equal(hasActiveFilters({ installed: "all", store: "", genre: "", style: "", q: "" }), false);
  assert.equal(hasActiveFilters({ store: "   ", q: " " }), false, "whitespace-only filters do not count");
  assert.equal(hasActiveFilters({ store: "Steam" }), true);
  assert.equal(hasActiveFilters({ installed: "missing" }), true);
  assert.equal(hasActiveFilters({ q: "osu" }), true);
});

test("hiddenSessionRows counts the rows of a day group the preview did not render", () => {
  const [day] = groupSessionsByDay([
    { id: "s1", startedAt: "2026-12-30T10:00:00", seconds: 60 },
    { id: "s2", startedAt: "2026-12-30T11:00:00", seconds: 60 },
  ]);
  assert.equal(hiddenSessionRows(day), 0, "a complete day hides nothing");
  assert.equal(hiddenSessionRows({ ...day, count: 22 }), 20, "the daily roll-up count minus the shown rows");
  assert.equal(hiddenSessionRows({ count: 4, items: undefined }), 4, "a group without items counts all rows as hidden");
  assert.equal(hiddenSessionRows(null), 0);
});
