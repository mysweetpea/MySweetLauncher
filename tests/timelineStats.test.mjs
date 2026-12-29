import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDayEntries,
  buildTimelineDays,
  calendarMonth,
  dayKinds,
  dayTitle,
  eventDayKey,
  filterTimeline,
  gridPeriodKey,
  gridPeriodLabel,
  timelineGridGroups,
  timelineStores,
  timelineYears,
} from "../src/shell/timelineStats.mjs";

const game = (id, name) => ({ id, name, updatedAt: "2026-12-28T00:00:00.000Z", hasIcon: true, hasCover: true });
// Local-time helper: build ISO from local parts so the tests never depend on the machine timezone.
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

const G1 = game("g1", "Alpha");
const G2 = game("g2", "Beta");
const G3 = game("g3", "Gamma");
const G4 = game("g4", "Delta");
const G5 = game("g5", "Epsilon");

const session = (g, y, mo, d, h, seconds, stores = ["Steam"]) => ({ type: "session", ts: at(y, mo, d, h), game: g, stores, seconds });
const first = (g, y, mo, d, h, stores = ["Steam"]) => ({ type: "first_played", ts: at(y, mo, d, h), game: g, stores });
const added = (g, y, mo, d, h, stores = ["Steam"]) => ({ type: "game_added", ts: at(y, mo, d, h), game: g, stores });
const ach = (g, name, y, mo, d, h, stores = ["Steam"]) => ({
  type: "achievement",
  ts: at(y, mo, d, h),
  game: g,
  stores,
  name,
  apiName: name.toUpperCase().replace(/\s+/g, "_"),
  icon: "",
});

const events = [
  session(G1, 2026, 12, 28, 9, 600),
  session(G1, 2026, 12, 28, 11, 900),
  ach(G1, "First Blood", 2026, 12, 28, 9, ["Steam"]),
  session(G1, 2026, 12, 27, 20, 300),
  first(G1, 2026, 12, 27, 20),
  added(G1, 2026, 12, 20, 10),
  added(G2, 2026, 12, 26, 10, ["Steam", "Epic Games"]),
  added(G3, 2026, 12, 26, 10),
  added(G4, 2026, 12, 26, 11),
  ach(G2, "Beta Badge", 2026, 12, 26, 12, ["Steam", "Epic Games"]),
  added(G5, 2026, 12, 25, 10, []),
  ach(G3, "Old Timer", 2023, 8, 16, 15),
];

test("filterTimeline narrows by type, title, store, year and month", () => {
  assert.equal(filterTimeline(events, {}).length, events.length, "no filter keeps everything");
  const onlyAch = filterTimeline(events, { type: "achievement" });
  assert.ok(onlyAch.length === 3 && onlyAch.every(event => event.type === "achievement"));
  assert.deepEqual(filterTimeline(events, { q: "alp" }).map(event => event.game.id), ["g1", "g1", "g1", "g1", "g1", "g1"]);
  assert.deepEqual(filterTimeline(events, { q: "  BETA " }).map(event => event.type), ["game_added", "achievement"]);
  const epic = filterTimeline(events, { store: "Epic Games" });
  assert.deepEqual(epic.map(event => event.game.id), ["g2", "g2"]);
  assert.equal(filterTimeline(events, { store: "No store" }).length, 1, "games without a store match No store");
  assert.deepEqual(filterTimeline(events, { year: "2023" }).map(event => event.name), ["Old Timer"]);
  assert.equal(filterTimeline(events, { year: "2026", month: "12" }).length, 11, "December 2026 drops only the 2023 achievement");
  assert.equal(filterTimeline(events, { month: "8" }).length, 1, "a month without a year spans every year");
  assert.equal(filterTimeline(events, { type: "session", year: "2026", month: "12" }).length, 3);
});

test("timelineYears and timelineStores build the filter options", () => {
  assert.deepEqual(timelineYears(events, 2026), [2026, 2023]);
  assert.deepEqual(timelineYears([], 2026), [2026], "the current year is always offered");
  const stores = timelineStores(events);
  assert.equal(stores[0].label, "Steam");
  assert.equal(stores.find(item => item.label === "Epic Games").count, 2);
  assert.ok(stores.some(item => item.label === "No store" && item.count === 1));
});

test("buildDayEntries collapses sessions per game, groups several added games and keeps achievements separate", () => {
  const onDay = key => events.filter(event => eventDayKey(event.ts) === key);
  const day28 = buildDayEntries(onDay("2026-12-28"));
  // the two sessions fold into one row; the achievement stays its own row below it (earlier time)
  assert.equal(day28.length, 2);
  assert.equal(day28[0].kind, "session");
  assert.equal(day28[0].sessions, 2);
  assert.equal(day28[0].seconds, 1500);
  assert.equal(day28[1].kind, "achievement");
  assert.equal(day28[1].name, "First Blood");

  const day27 = buildDayEntries(onDay("2026-12-27"));
  assert.equal(day27.length, 1, "first played merges into that day's session row");
  assert.equal(day27[0].kind, "first_played");
  assert.equal(day27[0].firstPlayed, true);
  assert.equal(day27[0].seconds, 300);

  const day26 = buildDayEntries(onDay("2026-12-26"));
  const group = day26.find(entry => entry.kind === "added_group");
  assert.ok(group, "three games added the same day become one group row");
  assert.equal(group.count, 3);
  assert.deepEqual(group.games.map(item => item.id).sort(), ["g2", "g3", "g4"]);
  assert.ok(day26.some(entry => entry.kind === "achievement" && entry.name === "Beta Badge"));

  const day25 = buildDayEntries(onDay("2026-12-25"));
  assert.equal(day25.length, 1);
  assert.equal(day25[0].kind, "game_added", "a lone added game is a normal row, not a group");
  assert.equal(day25[0].added, true);
  assert.equal(day25[0].seconds, 0);
});

test("buildTimelineDays groups by local day, newest first", () => {
  const days = buildTimelineDays(events);
  assert.deepEqual(
    days.map(day => day.key),
    ["2026-12-28", "2026-12-27", "2026-12-26", "2026-12-25", "2026-12-20", "2023-08-16"]
  );
  assert.equal(buildTimelineDays([{ type: "session", ts: "not a date", game: G1, stores: [], seconds: 1 }]).length, 0);
});

test("calendarMonth lays out a Sun-first month with blank padding", () => {
  const weeks = calendarMonth(2026, 12); // Dec 1 2026 is a Tuesday
  assert.equal(weeks.length, 5);
  assert.equal(weeks[0][0], null);
  assert.equal(weeks[0][1], null);
  assert.equal(weeks[0][2].day, 1);
  assert.equal(weeks[0][2].key, "2026-12-01");
  const cells = weeks.flat().filter(Boolean);
  assert.equal(cells.length, 31);
  assert.equal(cells[30].key, "2026-12-31");
  assert.equal(weeks.every(week => week.length === 7), true);
  assert.deepEqual(dayKinds([{ kind: "added_group" }, { kind: "session" }, { kind: "session" }]), ["game_added", "session"]);
});

test("grid groups games per day, week and month; period keys are local and Monday-started", () => {
  assert.equal(gridPeriodKey(at(2026, 12, 28, 9), "day"), "2026-12-28");
  assert.equal(gridPeriodKey(at(2026, 12, 27, 9), "week"), "2026-12-21", "a Sunday belongs to the Monday-started week");
  assert.equal(gridPeriodKey(at(2026, 12, 28, 9), "month"), "2026-12");
  assert.equal(gridPeriodLabel("2026-12", "month"), "December 2026");

  const byDay = timelineGridGroups(events, "day");
  assert.equal(byDay[0].key, "2026-12-28");
  assert.equal(byDay[0].items.length, 1, "a game with several events that day is one tile");
  assert.equal(byDay[0].items[0].seconds, 1500);
  assert.equal(byDay[0].items[0].kind, "session");
  const day26 = byDay.find(group => group.key === "2026-12-26");
  assert.deepEqual(day26.items.map(item => item.game.id).sort(), ["g2", "g3", "g4"]);

  const byMonth = timelineGridGroups(events, "month");
  const dec = byMonth.find(group => group.key === "2026-12");
  assert.equal(dec.items.length, 5, "one tile per game for the month");
  const alpha = dec.items.find(item => item.game.id === "g1");
  assert.equal(alpha.seconds, 1800, "session time adds up across the month");
  assert.equal(alpha.kind, "first_played", "first-played wins the caption kind");
});

test("dayTitle marks today and yesterday", () => {
  const now = new Date(2026, 11, 29, 12);
  assert.match(dayTitle(new Date(2026, 11, 29), now), /^Today, .*29.*2026$/);
  assert.match(dayTitle(new Date(2026, 11, 28), now), /^Yesterday, /);
  assert.doesNotMatch(dayTitle(new Date(2026, 11, 20), now), /^(Today|Yesterday)/);
  assert.equal(dayTitle(new Date("garbage"), now), "");
});
