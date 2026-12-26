import test from "node:test";
import assert from "node:assert/strict";
import { matchSeries, seriesKey } from "../src/shell/seriesKeys.mjs";

test("seriesKey folds case, accents and punctuation", () => {
  assert.equal(seriesKey("Assassin’s Creed"), seriesKey("assassins creed"));
  assert.equal(seriesKey("Pokémon"), seriesKey("pokemon"));
  assert.equal(seriesKey("  The  Witcher "), "the witcher");
  assert.equal(seriesKey(""), "");
});

test("matchSeries snaps typed text to the existing series row", () => {
  const options = [
    { id: 1, name: "Assassin’s Creed", games: 6 },
    { id: 2, name: "Pokemon", games: 2 },
  ];
  assert.equal(matchSeries(options, "assassins creed").name, "Assassin’s Creed");
  assert.equal(matchSeries(options, "Pokémon").name, "Pokemon");
  assert.equal(matchSeries(options, "Halo"), null);
  assert.equal(matchSeries(options, "   "), null);
});

test("seriesKey keeps non-Latin letters", () => {
  assert.equal(seriesKey("Ведьмак"), seriesKey("ведьмак"));
  assert.notEqual(seriesKey("Ведьмак"), "");
  assert.notEqual(seriesKey("ウィッチャー"), "");
  assert.notEqual(seriesKey("Ведьмак 3"), seriesKey("Ведьмак 2"));
  const options = [{ id: 1, name: "Ведьмак 3", games: 1 }];
  assert.equal(matchSeries(options, "ведьмак 3").name, "Ведьмак 3");
});

test("seriesKey keeps combining marks and prefers the most-used spelling twin", () => {
  assert.notEqual(seriesKey("العربية"), "");
  assert.ok(!seriesKey("العربية").includes(" "), "vowel marks stay inside the word");
  const options = [
    { name: "Assassin’s Creed", games: 1 },
    { name: "Assassin's Creed", games: 6 },
  ];
  assert.equal(matchSeries(options, "assassins creed").name, "Assassin's Creed");
});
