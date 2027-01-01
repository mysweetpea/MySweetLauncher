import test from "node:test";
import assert from "node:assert/strict";
import { displayName, filterAndSortAchievements, rarityLabelForPct, rarityMeta } from "../src/shell/achievementFilters.mjs";

const items = [
  { apiName: "A", name: "Alpha", rarity: 2, rarityLabel: "", unlockedAt: "2026-05-01T00:00:00Z", category: "Base", trophyType: "gold", points: 10 },
  { apiName: "B", name: "Beta", rarity: 40, rarityLabel: "", unlockedAt: null, category: "Story", trophyType: "bronze", points: 5, hidden: true },
  { apiName: "C", name: "Gamma", rarity: 10, rarityLabel: "", unlockedAt: "2026-05-03T00:00:00Z", category: "DLC", trophyType: "silver", points: 20, filtered: true },
  { apiName: "D", name: "Delta", rarity: null, rarityLabel: "Rare", unlockedAt: null, category: "Base", trophyType: "", points: 1 },
];

test("rarity tiers derive from percentage when no label exists", () => {
  assert.equal(rarityLabelForPct(2), "UltraRare");
  assert.equal(rarityLabelForPct(10), "Rare");
  assert.equal(rarityLabelForPct(25), "Uncommon");
  assert.equal(rarityLabelForPct(67), "Common");
  assert.equal(rarityLabelForPct(null), "");
  assert.deepEqual(rarityMeta(items[0]), { label: "Ultra Rare", pct: 2, tone: "ultra" });
  assert.deepEqual(rarityMeta(items[3]), { label: "Rare", pct: null, tone: "rare" });
});

test("rarity filter matches derived tiers and unrated", () => {
  const run = rarityFilter => filterAndSortAchievements(items, { rarityFilter, showFiltered: true }).pool.map(i => i.apiName);
  assert.deepEqual(run("ultra"), ["A"]);
  assert.deepEqual(run("rare"), ["C", "D"]);
  assert.deepEqual(run("common"), ["B"]);
  assert.deepEqual(run("unrated"), []);
});

test("trophy/category/status filters and text search combine", () => {
  const run = opts => filterAndSortAchievements(items, { showFiltered: true, ...opts }).pool.map(i => i.apiName);
  assert.deepEqual(run({ trophyFilter: "silver" }), ["C"]);
  assert.deepEqual(run({ trophyFilter: "none" }), ["D"]);
  assert.deepEqual(run({ categoryFilter: "Base" }), ["A", "D"]);
  assert.deepEqual(run({ filter: "unlocked" }), ["A", "C"]);
  assert.deepEqual(run({ filter: "locked" }), ["B", "D"]);
  assert.deepEqual(run({ query: "amm" }), ["C"]);
  assert.deepEqual(run({ showFiltered: false }), ["A", "B", "D"]);
});

test("name sort is global and uses the masked label for hidden locked rows", () => {
  const sorted = filterAndSortAchievements(items, { sortBy: "name", showFiltered: true });
  assert.equal(sorted.sorting, true);
  assert.deepEqual(sorted.pool.map(i => displayName(i)), ["Alpha", "Delta", "Gamma", "Hidden achievement"]);
  // "Hidden achievement" sorts under H (after Gamma), not under the real hidden name.
  assert.deepEqual(sorted.pool.map(i => i.apiName), ["A", "D", "C", "B"]);
});

test("rarity sort is global with unrated last and unlocked sort puts locked last", () => {
  assert.deepEqual(filterAndSortAchievements(items, { sortBy: "rarity", showFiltered: true }).pool.map(i => i.apiName), ["A", "C", "B", "D"]);
  assert.deepEqual(filterAndSortAchievements(items, { sortBy: "rarity-common", showFiltered: true }).pool.map(i => i.apiName), ["B", "C", "A", "D"]);
  assert.deepEqual(filterAndSortAchievements(items, { sortBy: "unlocked", showFiltered: true }).pool.map(i => i.apiName), ["C", "A", "D", "B"]);
  assert.deepEqual(filterAndSortAchievements(items, { sortBy: "points", showFiltered: true }).pool.map(i => i.apiName), ["C", "A", "B", "D"]);
});

test("custom sort keeps source order", () => {
  const result = filterAndSortAchievements(items, { sortBy: "custom", showFiltered: true });
  assert.equal(result.sorting, false);
  assert.deepEqual(result.pool.map(i => i.apiName), ["A", "B", "C", "D"]);
});

test("fieldglass hidden status filter returns only developer-hidden achievements", () => {
  const rows = [
    { apiName: "A", hidden: true, name: "Secret" },
    { apiName: "B", hidden: false, name: "Public" },
  ];
  const out = filterAndSortAchievements(rows, { filter: "hidden" });
  assert.equal(out.pool.length, 1);
  assert.equal(out.pool[0].apiName, "A");
});
