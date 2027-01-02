/**
 * Collections hub: hub derivation, smart-collection rules, and the smart-collections repository.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

import { SMART_MODES, SMART_RULES, artworkUrl, byPlaytime, collectionByKey, deriveHub, filterGames, formatBytes, matchSmartRule, newSmartRule, normalizeSmartMatch, normalizeSmartRules, smartGames, smartPool, smartRuleJoin, smartRuleJoinLabel, smartRuleOptions, smartRuleText, smartRulesComplete, smartRulesText } from "../src/shell/smartCollections.mjs";

import { completionPeriod, periodLabel, statusPeriod, validCompletionYear } from "../src/shell/statuses.mjs";

const require = createRequire(import.meta.url);
const { openDatabase, runMigrations } = require("../electron/modules/core/msp-db.js");
const library = require("../electron/modules/core/library.js");

const game = (id, name, extra = {}) => ({
  id,
  name,
  source: "Steam",
  cover: true,
  background: true,
  updatedAt: "t",
  playtimeSeconds: 0,
  lastPlayedAt: null,
  createdAt: daysAgo(10),
  favorite: false,
  sizeBytes: 10e9,
  installed: true,
  ...extra,
});

const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();

function sampleExplorer() {
  const a = game("a", "Alpha", { playtimeSeconds: 36000, lastPlayedAt: daysAgo(2) });
  const b = game("b", "Bravo", { playtimeSeconds: 7200, sizeBytes: 120e9, installed: false });
  const c = game("c", "Charlie", { favorite: true, sizeBytes: 3e9 });
  const d = game("d", "Delta", { playtimeSeconds: 60, source: "Other" });
  const e = game("e", "Echo", { sizeBytes: null, installed: false, cover: false, background: false });
  const f = game("f", "Foxtrot", { source: "" }); // sits in a mode-only category → no genre
  return {
    total: 6,
    games: { a, b, c, d, e, f },
    data: {
      total: 6,
      categories: [
        { id: 1, prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "⚔️", text: "Combat" }], games: [a, b], count: 2 },
        { id: 2, prefix: "Playable", parts: [{ icon: "👥", text: "Multiplayer" }, { icon: "⚔️", text: "Combat" }], games: [b, c], count: 2 },
        { id: 3, prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "🎬", text: "Story Rich" }], games: [a], count: 1 },
        { id: 4, prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }], games: [f], count: 1 },
        { id: 5, prefix: "Playable", parts: [{ icon: "🤝", text: "Local" }, { icon: "🛋️", text: "Co-op" }, { icon: "🎬", text: "Story Rich" }], games: [c, d], count: 2 },
        { id: 9, prefix: "Playable", parts: [{ icon: "👥", text: "Multiplayer" }, { icon: "🐉", text: "Casual" }, { icon: "⚔️", text: "Combat" }], games: [b, c], count: 2 },
        { id: 6, prefix: "Store", parts: [{ icon: "🔵", text: "Steam" }], games: [a, b, c], count: 3 },
        { id: 7, prefix: "Store", parts: [{ icon: "📦", text: "Other" }], games: [d, e], count: 2 },
        { id: 8, prefix: "Completed", parts: [{ icon: "🏆", text: "(2025 | Q2)" }], games: [a], count: 1 },
        { id: "uncategorised", prefix: "", parts: [{ icon: "", text: "Uncategorised" }], games: [e], count: 1 },
      ],
    },
  };
}

test("deriveHub builds play-style, store and uncategorised collections with facets", () => {
  const { data, games } = sampleExplorer();
  const hub = deriveHub(data);

  assert.equal(hub.games.length, 6);
  // collections are installed-only: Bravo and Echo are owned but not installed
  assert.deepEqual(
    hub.playstyle.map(c => [c.title, c.games.length]),
    [
      ["Story Rich", 3],
      ["Combat", 1],
      ["Uncategorised", 1],
    ]
  );
  // Combat = the singleplayer Combat category only: multiplayer games carry no genre bucket
  assert.deepEqual(collectionByKey(hub, "genre:Combat").games.map(g => g.name), ["Alpha"]);
  // "Casual" is a Multiplayer sub-label, not a genre: no Casual bucket, and no game gained it as a genre
  assert.ok(!hub.playstyle.some(c => c.title === "Casual"));
  assert.ok(!hub.games.some(g => g.genres.includes("Casual")));
  assert.ok(hub.games.find(g => g.id === "c").modes.includes("Multiplayer"));
  // collection entries carry the facets too (tiles show their genres under the cover)
  assert.deepEqual(collectionByKey(hub, "genre:Combat").games[0].genres.sort(), ["Combat", "Story Rich"]);
  assert.deepEqual(collectionByKey(hub, "store:Steam").games[0].stores, ["Steam"]);
  // Local + Co-op collapse into one mode; games with no genre (mode-only or loose) land in Uncategorised
  assert.deepEqual(hub.uncategorised.games.map(g => g.name).sort(), ["Foxtrot"]);
  const alpha = hub.games.find(g => g.id === "a");
  assert.deepEqual(alpha.genres.sort(), ["Combat", "Story Rich"]);
  assert.deepEqual(alpha.modes, ["Singleplayer"]);
  assert.deepEqual(alpha.stores, ["Steam"]);
  const delta = hub.games.find(g => g.id === "d");
  assert.deepEqual(delta.modes, ["Local co-op"]);
  assert.deepEqual(delta.genres, ["Story Rich"]);
  const foxtrot = hub.games.find(g => g.id === "f");
  assert.deepEqual(foxtrot.modes, ["Singleplayer"]);
  assert.deepEqual(foxtrot.genres, []);
  const echo = hub.games.find(g => g.id === "e");
  assert.deepEqual(echo.genres, []);
  assert.deepEqual(echo.stores, ["Other"]);
  assert.deepEqual(hub.stores.map(c => [c.title, c.games.length]), [["Steam", 3], ["Other", 2]]);
  assert.equal(hub.totalBytes, 10e9 + 3e9 + 10e9 + 10e9, "bytes count installed games only");
  assert.deepEqual(hub.genreTitles, ["Story Rich", "Combat"]);
  // Play style rows: Singleplayer, Casual Multiplayer, Multiplayer (bare), Local Co-op — in that order
  assert.deepEqual(
    hub.modes.map(c => [c.title, c.games.map(g => g.name)]),
    [
      ["Singleplayer", ["Alpha", "Foxtrot"]],
      ["Casual Multiplayer", ["Charlie"]],
      ["Multiplayer", ["Charlie"]],
      ["Local Co-op", ["Delta", "Charlie"]],
    ]
  );
  assert.deepEqual(hub.modeTitles, ["Singleplayer", "Casual Multiplayer", "Multiplayer", "Local Co-op"]);
  assert.equal(collectionByKey(hub, "mode:local").games.length, 2);
  assert.equal(collectionByKey(hub, "mode:singleplayer").icon, "👤");
  // Home rows: Multiplayer (casual / bare cards, no genre), Singleplayer and Local (genre cards scoped
  // to the play style; games without a genre fall back to an Uncategorised card inside their row)
  assert.deepEqual(
    hub.rows.multiplayer.map(c => [c.key, c.title, c.games.map(g => g.name)]),
    [
      ["mode:multiplayer:casual", "Casual Multiplayer", ["Charlie"]],
      ["mode:multiplayer", "Multiplayer", ["Charlie"]],
    ]
  );
  assert.deepEqual(
    hub.rows.singleplayer.map(c => [c.key, c.title, c.games.map(g => g.name)]),
    [
      ["genre:singleplayer:Combat", "Combat", ["Alpha"]],
      ["genre:singleplayer:Story Rich", "Story Rich", ["Alpha"]],
      ["uncat:singleplayer", "Uncategorised", ["Foxtrot"]],
    ]
  );
  assert.deepEqual(
    hub.rows.local.map(c => [c.key, c.title, c.games.map(g => g.name)]),
    [["genre:local:Story Rich", "Story Rich", ["Delta", "Charlie"]]]
  );
  assert.equal(collectionByKey(hub, "genre:local:Story Rich").games.length, 2);
  assert.equal(collectionByKey(hub, "uncat:singleplayer").games[0].name, "Foxtrot");
  assert.equal(games.a.name, "Alpha");
  // categories that are not Playable/Store (Completed, …) add no hub collection
  assert.ok(!hub.playstyle.some(c => c.title.includes("2025")));
});

test("genre-less play-style games stay in their own row: uncat:singleplayer and uncat:local", () => {
  const a = game("a", "Solo Only", { playtimeSeconds: 0 });
  const b = game("b", "Couch Only", { playtimeSeconds: 0 });
  const data = {
    total: 2,
    categories: [
      { prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }], games: [a] },
      { prefix: "Playable", parts: [{ icon: "👥", text: "Multiplayer" }, { icon: "🐉", text: "Casual" }], games: [a] },
      { prefix: "Playable", parts: [{ icon: "🤝", text: "Local" }, { icon: "🛋️", text: "Co-op" }], games: [b] },
    ],
  };
  const hub = deriveHub(data);
  assert.deepEqual(hub.rows.singleplayer.map(c => [c.key, c.games.map(g => g.name)]), [["uncat:singleplayer", ["Solo Only"]]]);
  assert.deepEqual(hub.rows.local.map(c => [c.key, c.games.map(g => g.name)]), [["uncat:local", ["Couch Only"]]]);
  assert.deepEqual(hub.rows.multiplayer.map(c => [c.key, c.games.map(g => g.name)]), [["mode:multiplayer:casual", ["Solo Only"]]]);
  assert.deepEqual(hub.uncategorised.games.map(g => g.name).sort(), ["Couch Only"], "a genre-less local game is still globally uncategorised");
});

test("owned-not-installed games stay out of collections but count in their Store", () => {
  const { data } = sampleExplorer();
  const hub = deriveHub(data);
  assert.equal(hub.games.length, 6, "search and store views still see every owned game");
  assert.equal(hub.installedGames.length, 4);
  assert.deepEqual(hub.all.games.map(g => g.name).sort(), ["Alpha", "Charlie", "Delta", "Foxtrot"]);
  assert.deepEqual(
    hub.stores.map(c => [c.title, c.installedCount, c.games.length]),
    [
      ["Steam", 2, 3],
      ["Other", 1, 2],
    ]
  );
  assert.deepEqual(collectionByKey(hub, "store:Steam").games.map(g => g.name).sort(), ["Alpha", "Bravo", "Charlie"]);
  assert.ok(!hub.playstyle.some(c => c.games.some(g => g.id === "b")), "uninstalled game in no collection");
  assert.ok(!smartGames(hub.installedGames, [{ t: "notinstalled" }]).length, "smart pools are installed-only");
});

test("a collection whose only games are owned-not-installed disappears, its Store stays", () => {
  const only = game("o", "Owned Only", { installed: false });
  const data = {
    total: 1,
    categories: [
      { prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "💀", text: "Souls-like" }], games: [only] },
      { prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }], games: [only] },
      { prefix: "Store", parts: [{ icon: "🔵", text: "Steam" }], games: [only] },
    ],
  };
  const hub = deriveHub(data);
  assert.deepEqual(hub.playstyle, [], "Souls-like bucket dropped when only owned-uninstalled games");
  assert.deepEqual(hub.modes, [], "Singleplayer row dropped when only owned-uninstalled games");
  assert.deepEqual(hub.rows.singleplayer, []);
  assert.deepEqual(hub.all.games, []);
  assert.deepEqual(hub.uncategorised.games, []);
  assert.deepEqual(hub.stores.map(c => [c.title, c.installedCount, c.games.length]), [["Steam", 0, 1]]);
  assert.equal(hub.games.length, 1, "search still sees it");
});

test("deriveHub handles an empty library", () => {
  const hub = deriveHub(null);
  assert.equal(hub.games.length, 0);
  assert.deepEqual(hub.playstyle, []);
  assert.deepEqual(hub.stores, []);
  assert.equal(hub.totalBytes, 0);
});

test("matchSmartRule covers every rule type", () => {
  const { data } = sampleExplorer();
  const hub = deriveHub(data);
  const byId = Object.fromEntries(hub.games.map(g => [g.id, g]));
  const a = byId.a, b = byId.b, c = byId.c, e = byId.e;

  assert.equal(matchSmartRule(a, { t: "installed" }), true);
  assert.equal(matchSmartRule(b, { t: "installed" }), false);
  assert.equal(matchSmartRule(b, { t: "notinstalled" }), true);
  assert.equal(matchSmartRule(a, { t: "played", n: 7 }), true);
  assert.equal(matchSmartRule(b, { t: "played", n: 7 }), false);
  assert.equal(matchSmartRule(b, { t: "never" }), true);
  assert.equal(matchSmartRule(a, { t: "never" }), false);
  assert.equal(matchSmartRule(c, { t: "favorite" }), true);
  assert.equal(matchSmartRule(a, { t: "playedover", n: 5 }), true);
  assert.equal(matchSmartRule(b, { t: "playedover", n: 5 }), false);
  assert.equal(matchSmartRule(a, { t: "playedover", n: 10 }), false, "over means strictly more");
  assert.equal(matchSmartRule(a, { t: "added", n: 30 }), true);
  assert.equal(matchSmartRule(a, { t: "added", n: 0 }), false);
  assert.equal(matchSmartRule(c, { t: "smaller", n: 20 }), true);
  assert.equal(matchSmartRule(b, { t: "smaller", n: 20 }), false);
  assert.equal(matchSmartRule(b, { t: "larger", n: 100 }), true);
  assert.equal(matchSmartRule(c, { t: "smaller", n: 3 }), false, "smaller means strictly less");
  assert.equal(matchSmartRule(game("x", "Exact", { sizeBytes: 20e9 }), { t: "larger", n: 20 }), false);
  assert.equal(matchSmartRule(e, { t: "larger", n: 0 }), false, "unknown size never matches a size rule");
  assert.equal(matchSmartRule(a, { t: "genre", v: "Combat" }), true);
  assert.equal(matchSmartRule(e, { t: "genre", v: "Uncategorised" }), true);
  assert.equal(matchSmartRule(a, { t: "genre", v: "Uncategorised" }), false);
  assert.equal(matchSmartRule(a, { t: "store", v: "Steam" }), true);
  assert.equal(matchSmartRule(e, { t: "store", v: "Steam" }), false);
  assert.equal(matchSmartRule(c, { t: "mode", v: "Local co-op" }), true);
  assert.equal(matchSmartRule(a, { t: "mode", v: "Local co-op" }), false);
  assert.equal(matchSmartRule(a, { t: "name", v: "LPH" }), true);
  assert.equal(matchSmartRule(b, { t: "name", v: "LPH" }), false);
  assert.equal(matchSmartRule(a, { t: "nope" }), false);
});

test("smartGames ANDs rules, sorts by play time then name, and ignores empty rule sets", () => {
  const { data } = sampleExplorer();
  const hub = deriveHub(data);

  assert.deepEqual(smartGames(hub.games, []), []);
  assert.deepEqual(smartGames(hub.games, null), []);
  assert.deepEqual(smartGames(hub.games, [{ t: "name", v: "" }]), [], "incomplete rule sets match nothing");
  assert.deepEqual(smartGames(hub.games, [{ t: "played", n: -5 }]), [], "negative numbers are incomplete");
  assert.deepEqual(
    smartGames(hub.games, [{ t: "genre", v: "Combat" }, { t: "never" }]).map(g => g.name),
    ["Bravo"]
  );
  assert.deepEqual(
    smartGames(hub.games, [{ t: "larger", n: 100 }]).map(g => g.name),
    ["Bravo"]
  );
  assert.deepEqual(
    smartGames(hub.games, [{ t: "installed" }]).map(g => g.name),
    ["Alpha", "Delta", "Charlie", "Foxtrot"]
  );
});

test("smartGames supports OR (any rule) and defaults to AND (all rules)", () => {
  const x = game("x", "Alpha", { genres: ["Combat"], installed: true });
  const y = game("y", "Bravo", { genres: ["Story Rich"], installed: false });
  const z = game("z", "Charlie", { genres: ["Combat"], installed: false });
  const rules = [{ t: "genre", v: "Combat" }, { t: "installed" }];
  assert.deepEqual(smartGames([x, y, z], rules).map(g => g.name), ["Alpha"], "default AND needs both rules");
  assert.deepEqual(smartGames([x, y, z], rules, { match: "all" }).map(g => g.name), ["Alpha"]);
  assert.deepEqual(smartGames([x, y, z], rules, { match: "any" }).map(g => g.name), ["Alpha", "Charlie"], "OR matches either rule");
  assert.deepEqual(smartGames([x, y, z], [{ t: "installed" }], { match: "any" }).map(g => g.name), ["Alpha"], "single rule OR equals AND");
  assert.deepEqual(smartGames([x, y, z], [{ t: "name", v: "" }], { match: "any" }), [], "incomplete rule sets still match nothing");
  assert.equal(normalizeSmartMatch("any"), "any");
  assert.equal(normalizeSmartMatch("weird"), "all");
  assert.equal(smartRulesText(rules, { match: "all" }), "In genre Combat AND Installed on this PC");
  assert.equal(smartRulesText(rules, { match: "any" }), "In genre Combat OR Installed on this PC");
});

test("rule helpers: defaults, labels, completeness, pick options", () => {
  const { data } = sampleExplorer();
  const hub = deriveHub(data);

  assert.deepEqual(newSmartRule("played"), { t: "played", n: 30 });
  assert.deepEqual(newSmartRule("genre", { genre: "Story Rich" }), { t: "genre", v: "Story Rich" });
  assert.deepEqual(newSmartRule("name"), { t: "name", v: "" });
  assert.equal(smartRuleText({ t: "played", n: 30 }), "Played in the last 30 days");
  assert.equal(smartRuleText({ t: "played", n: 1 }), "Played in the last 1 day");
  assert.equal(smartRuleText({ t: "playedover", n: 10 }), "Play time over 10 hours");
  assert.equal(smartRuleText({ t: "larger", n: 100 }), "Larger than 100 GB");
  assert.equal(smartRuleText({ t: "genre", v: "Combat" }), "In genre Combat");
  assert.equal(smartRuleText({ t: "name", v: "halo" }), "Name contains “halo”");
  assert.equal(smartRulesComplete([{ t: "played", n: 30 }, { t: "never" }]), true);
  assert.equal(smartRulesComplete([{ t: "played", n: "" }]), false);
  assert.equal(smartRulesComplete([{ t: "name", v: "  " }]), false);
  assert.equal(smartRulesComplete([{ t: "genre", v: "" }]), false);
  assert.deepEqual(smartRuleOptions({ t: "genre" }, hub), ["Story Rich", "Combat", "Uncategorised"]);
  assert.deepEqual(smartRuleOptions({ t: "mode" }, hub), SMART_MODES);
  assert.deepEqual(smartRuleOptions({ t: "store" }, hub), ["Steam", "Other"]);
  assert.equal(formatBytes(1.7e12), "1.7 TB");
  assert.equal(formatBytes(360e9), "360 GB");
  assert.equal(formatBytes(56e6), "56 MB");
  assert.equal(formatBytes(0), "");
  assert.equal(smartRuleText({ t: "played" }), "Played in the last 30 days", "missing n falls back to the default");
  assert.deepEqual(
    filterGames(hub.games, "alp").map(g => g.name),
    ["Alpha"]
  );
  assert.deepEqual(
    filterGames(hub.games, "other").map(g => g.name),
    ["Delta"],
    "source is searchable too"
  );
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover"), "msp-artwork://art/abc/cover?v=t%201");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 640), "msp-artwork://art/abc/cover?v=t%201&w=640");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 0.4), "msp-artwork://art/abc/cover?v=t%201");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 32), "msp-artwork://art/abc/cover?v=t%201");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 63.6), "msp-artwork://art/abc/cover?v=t%201&w=64");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 3840), "msp-artwork://art/abc/cover?v=t%201&w=3840");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 3840.4), "msp-artwork://art/abc/cover?v=t%201&w=3840");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 3841), "msp-artwork://art/abc/cover?v=t%201");
  assert.equal(artworkUrl({ id: "abc", updatedAt: "t 1" }, "cover", 5000), "msp-artwork://art/abc/cover?v=t%201");
  assert.equal(artworkUrl({ id: "abc" }, "cover", "bad"), "msp-artwork://art/abc/cover?v=");
  assert.deepEqual([...hub.games].sort(byPlaytime).map(g => g.name).slice(0, 3), ["Alpha", "Bravo", "Delta"]);
});

test("smart collections repository: none are auto-created, create, validate, update, delete", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-smart-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  assert.deepEqual(library.listSmartCollections(db), [], "a fresh database starts with no smart collections");

  const created = library.saveSmartCollection(db, { name: " Backlog ", rules: [{ t: "never" }, { t: "bogus" }, { t: "larger", n: 50 }] });
  assert.match(created.id, /^smart-[0-9a-f]{8}$/);
  assert.equal(created.name, "Backlog");
  assert.deepEqual(created.rules, [{ t: "never" }, { t: "larger", n: 50, join: "and" }]);

  assert.throws(() => library.saveSmartCollection(db, { name: "", rules: [{ t: "never" }] }), /Name is required/);
  assert.throws(() => library.saveSmartCollection(db, { name: "X", rules: [] }), /at least one rule/);
  assert.throws(() => library.saveSmartCollection(db, { name: "X", rules: [{ t: "genre" }] }), /Rule value is required/);
  assert.throws(() => library.saveSmartCollection(db, { name: "X", rules: [{ t: "larger" }] }), /Rule value is invalid/);
  assert.throws(
    () => library.saveSmartCollection(db, { name: "X", rules: Array.from({ length: 21 }, () => ({ t: "never" })) }),
    /Too many rules/
  );
  assert.throws(() => library.saveSmartCollection(db, { id: "missing", name: "X", rules: [{ t: "never" }] }), /not found/);

  const updated = library.saveSmartCollection(db, { id: created.id, name: "Backlog 2", rules: [{ t: "never" }, { t: "playedover", n: 5 }] });
  assert.equal(updated.name, "Backlog 2");
  assert.deepEqual(updated.rules, [{ t: "never" }, { t: "playedover", n: 5, join: "and" }]);
  assert.equal(library.listSmartCollections(db).length, 1);

  assert.deepEqual(library.deleteSmartCollection(db, created.id), { ok: true });
  assert.deepEqual(library.deleteSmartCollection(db, created.id), { ok: false });
  assert.equal(library.listSmartCollections(db).length, 0);
});

test("explorer() carries play time, dates, favorite, size and installed flag; measureInstallSizes fills sizes", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-hub-explorer-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const installDir = path.join(dir, "game-files");
  fs.mkdirSync(installDir, { recursive: true });
  fs.writeFileSync(path.join(installDir, "data.bin"), Buffer.alloc(64 * 1024));

  const a = library.createGame(db, {
    name: "Installed One",
    genres: ["Shooter"],
    tags: ["FPS"],
    tagVotes: { FPS: 100 },
  });
  library.updateGame(db, a.id, { playtimeSeconds: 3600, lastPlayedAt: daysAgo(1), favorite: true, installDir });
  const b = library.createGame(db, { name: "Loose One" });
  // installed follows the module's missing convention: any external entry marked uninstalled → false
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO external_entries (game_id, source, external_id, install_path, installed, first_seen_at, last_seen_at) VALUES (?, 'folder', 'loose-entry', '', 0, ?, ?)"
  ).run(b.id, now, now);

  const out = library.explorer(db);
  const ag = out.categories.flatMap(c => c.games).find(g => g.id === a.id);
  assert.equal(ag.playtimeSeconds, 3600);
  assert.equal(ag.favorite, true);
  assert.equal(ag.installed, true);
  assert.ok(ag.lastPlayedAt);
  assert.ok(ag.createdAt);
  assert.equal(ag.sizeBytes, null, "no size recorded yet");
  assert.deepEqual(ag.storedGenres, ["Shooter"]);
  assert.deepEqual(ag.tags, ["FPS"]);
  assert.deepEqual(ag.tagVotes, { FPS: 100 });
  const bg = out.categories.flatMap(c => c.games).find(g => g.id === b.id);
  assert.equal(bg.installed, false);
  assert.equal(bg.favorite, false);
  assert.equal(bg.tagVotes, null);

  if (process.platform === "win32") return; // no du on Windows; sizes stay unset there
  const measured = await library.measureInstallSizes(db);
  assert.ok(measured >= 1, "du measured the install folder");
  const after = library.explorer(db).categories.flatMap(c => c.games).find(g => g.id === a.id);
  assert.ok(after.sizeBytes >= 64 * 1024, "install size cached on the game row");
  assert.equal(await library.measureInstallSizes(db), 0, "second run finds nothing left to measure");
});

test("migration v16 removes untouched smart-collection seeds and keeps user-owned or edited ones", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-v16-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const insert = db.prepare(
    "INSERT INTO smart_collections (id, name, rules, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  );
  const stamp = "2026-12-20T00:00:00.000Z";
  insert.run("smart-played-lately", "Played lately", JSON.stringify([{ t: "played", n: 30 }]), stamp, stamp);
  insert.run("smart-heavyweights", "Heavyweights", JSON.stringify([{ t: "larger", n: 100 }]), stamp, stamp);
  // the shooter seed, retargeted by v13 and then edited by the user: kept
  insert.run(
    "smart-untouched-combat",
    "Untouched shooter",
    JSON.stringify([{ t: "genre", v: "Shooter" }, { t: "never" }]),
    stamp,
    stamp
  );
  db.prepare("UPDATE smart_collections SET name = ?, rules = ?, updated_at = ? WHERE id = ?").run(
    "Mine",
    JSON.stringify([{ t: "never" }]),
    "2026-12-21T00:00:00.000Z",
    "smart-untouched-combat"
  );
  insert.run("smart-abcd1234", "Backlog", JSON.stringify([{ t: "never" }]), stamp, stamp);

  db.exec("PRAGMA user_version = 15");
  runMigrations(db);

  const migrated = library.listSmartCollections(db);
  assert.deepEqual(migrated.map(row => row.id).sort(), ["smart-abcd1234", "smart-untouched-combat"]);
  assert.ok(migrated.every(row => row.match === "all"), "legacy rows migrate to AND");
});

test("migration v22 adds match_mode to an existing v21 smart_collections table with all rows AND", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-v22-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  db.exec("ALTER TABLE smart_collections DROP COLUMN match_mode;");
  db.exec("PRAGMA user_version = 21;");
  const stamp = "2026-12-20T00:00:00.000Z";
  db.prepare(
    "INSERT INTO smart_collections (id, name, rules, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).run("smart-legacy", "Legacy", JSON.stringify([{ t: "installed" }]), stamp, stamp);
  runMigrations(db);
  const cols = db.prepare("PRAGMA table_info(smart_collections)").all().map(c => c.name);
  assert.ok(cols.includes("match_mode"), "v22 added match_mode");
  const rows = library.listSmartCollections(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].match, "all");
});

test("per-rule AND/OR connectors evaluate top to bottom and override the legacy match fallback", () => {
  const x = game("x", "Alpha", { genres: ["Combat"], installed: true });
  const y = game("y", "Bravo", { genres: ["Combat"], favorite: true, installed: false });
  const z = game("z", "Charlie", { genres: ["Story Rich"], favorite: true, installed: true });
  const mixed = [{ t: "genre", v: "Combat" }, { t: "installed", join: "or" }, { t: "favorite", join: "and" }];
  assert.equal(smartRuleJoin(mixed[0], 0, "all"), "");
  assert.equal(smartRuleJoin(mixed[1], 1, "all"), "or", "explicit join overrides fallback");
  assert.equal(smartRuleJoin({ t: "installed" }, 1, "any"), "or", "legacy rule uses match fallback");
  assert.equal(smartRuleJoin({ t: "installed" }, 1, "all"), "and");
  assert.equal(smartRuleJoin({ t: "installed", join: " OR " }, 1, "all"), "or", "join value is normalized like the backend");
  assert.equal(smartRuleJoinLabel(mixed[1], 1, "all"), "OR");
  assert.equal(smartRuleJoinLabel(mixed[0], 0, "all"), "");
  // (Combat OR installed) AND favorite -> Bravo, Charlie (an AND-first precedence would add Alpha).
  assert.deepEqual(smartGames([x, y, z], mixed, { match: "all" }).map(g => g.name), ["Bravo", "Charlie"]);
  assert.equal(smartRulesText(mixed, { match: "all" }), "(In genre Combat OR Installed on this PC) AND Is a favorite");
  const longMixed = [
    { t: "installed" },
    { t: "never", join: "or" },
    { t: "favorite", join: "or" },
    { t: "playedover", n: 10, join: "and" },
  ];
  assert.equal(
    smartRulesText(longMixed, { match: "all" }),
    "((Installed on this PC OR Never played) OR Is a favorite) AND Play time over 10 hours",
    "left-associative grouping without a redundant outer wrap"
  );
  assert.equal(normalizeSmartRules([{ t: "installed" }], "any").match, "any", "single rule keeps the match mode");
  const explicitOr = [{ t: "genre", v: "Combat" }, { t: "installed", join: "or" }, { t: "favorite", join: "or" }];
  assert.deepEqual(smartGames([x, y, z], explicitOr, { match: "all" }).map(g => g.name), ["Alpha", "Bravo", "Charlie"]);
  assert.deepEqual(normalizeSmartRules([{ t: "genre", v: "Combat" }, { t: "installed" }], "any"), {
    rules: [{ t: "genre", v: "Combat" }, { t: "installed", join: "or" }],
    match: "any",
  });
  assert.deepEqual(normalizeSmartRules(mixed, "any").match, "all", "mixed connectors resolve match to all");
  const junk = normalizeSmartRules([{ t: "bogus" }, null, { t: "genre", v: "Combat", join: "or" }, { t: "installed" }], "any");
  assert.equal(junk.rules.length, 2, "invalid rule entries are dropped");
  assert.equal(junk.rules[0].join, undefined);
  assert.equal(junk.rules[1].join, "or", "missing join falls back to match");
  assert.deepEqual(normalizeSmartRules(junk.rules, junk.match), junk, "normalization is idempotent");
  const stripped = normalizeSmartRules([{ t: "genre", v: "Combat", join: "or" }, { t: "installed", join: "or" }]);
  assert.equal(stripped.rules[0].join, undefined);
  assert.equal(stripped.match, "any");
});

test("smart collections persist AND/OR match mode, defaulting to all", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-smart-match-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const anySaved = library.saveSmartCollection(db, {
    name: "Steam or Sony",
    rules: [{ t: "store", v: "Steam" }, { t: "company", v: "Sony" }],
    match: "any",
  });
  assert.equal(anySaved.match, "any");
  assert.equal(library.listSmartCollections(db)[0].match, "any");
  const allSaved = library.saveSmartCollection(db, {
    name: "All rules",
    rules: [{ t: "installed" }, { t: "never" }],
  });
  assert.equal(allSaved.match, "all", "omitted match defaults to AND");
  const kept = library.saveSmartCollection(db, { id: anySaved.id, name: "Steam or Sony renamed", rules: anySaved.rules });
  assert.equal(kept.match, "any", "omitting match on update keeps OR");
  assert.equal(anySaved.rules[1].join, "or", "legacy any mode materializes OR connectors");
  const updated = library.saveSmartCollection(db, {
    id: anySaved.id,
    name: "Steam or Sony",
    rules: [{ t: "store", v: "Steam" }, { t: "company", v: "Sony" }],
    match: "all",
  });
  assert.equal(updated.match, "all");
  assert.equal(updated.rules[1].join, "and");
  assert.equal(library.listSmartCollections(db).find(row => row.id === anySaved.id).match, "all");
  assert.throws(() => library.saveSmartCollection(db, { name: "Bad", rules: [{ t: "installed" }], match: "ANY" }));
  const joined = library.saveSmartCollection(db, {
    name: "Mixed",
    rules: [{ t: "genre", v: "Combat" }, { t: "installed", join: "or" }, { t: "favorite", join: "and" }],
    match: "all",
  });
  assert.equal(joined.rules[0].join, undefined);
  assert.equal(joined.rules[1].join, "or");
  const firstJoin = library.saveSmartCollection(db, {
    name: "First join stripped",
    rules: [{ t: "genre", v: "Combat", join: "or" }, { t: "installed", join: "or" }],
    match: "any",
  });
  assert.equal(firstJoin.rules[0].join, undefined);
  const derivedOr = library.saveSmartCollection(db, {
    name: "Derived OR",
    rules: [{ t: "genre", v: "Combat" }, { t: "installed", join: "or" }, { t: "favorite", join: "or" }],
    match: "all",
  });
  assert.equal(derivedOr.match, "any", "all-OR joins mirror match_mode even if match omitted/wrong");
  const ignoredFirst = library.saveSmartCollection(db, {
    name: "Ignored first join",
    rules: [{ t: "genre", v: "Combat", join: "xor" }, { t: "installed" }],
  });
  assert.equal(ignoredFirst.rules[0].join, undefined, "first rule join is ignored, even if invalid");
  const droppedFirst = library.saveSmartCollection(db, {
    name: "Dropped first rule",
    rules: [{ t: "bogus" }, { t: "genre", v: "Combat", join: "xor" }],
  });
  assert.equal(droppedFirst.rules[0].join, undefined, "promoted first rule join is ignored, even if invalid");
  const droppedFirstWithThird = library.saveSmartCollection(db, {
    name: "Dropped first valid join",
    rules: [{ t: "bogus" }, { t: "genre", v: "Combat", join: "or" }, { t: "installed", join: "or" }],
  });
  assert.equal(droppedFirstWithThird.rules[0].join, undefined);
  assert.equal(droppedFirstWithThird.rules[1].join, "or");
  assert.equal(joined.rules[2].join, "and");
  assert.throws(() =>
    library.saveSmartCollection(db, { name: "Bad join", rules: [{ t: "genre", v: "Combat" }, { t: "installed", join: "xor" }] })
  );
});

test("company rule: publisher/developer contains (case-insensitive, either field)", t => {
  const gow = { name: "God of War", developerName: "Santa Monica Studio", publisherName: "Sony Interactive Entertainment" };
  assert.equal(matchSmartRule(gow, { t: "company", v: "santa monica" }), true, "developer, case-insensitive");
  assert.equal(matchSmartRule(gow, { t: "company", v: "SONY" }), true, "publisher, case-insensitive");
  assert.equal(matchSmartRule(gow, { t: "company", v: "ubisoft" }), false);
  assert.equal(matchSmartRule(gow, { t: "company", v: "  " }), false, "blank needle matches nothing");
  assert.equal(matchSmartRule({ name: "X" }, { t: "company", v: "sony" }), false, "missing fields never match");
  assert.equal(smartRuleText({ t: "company", v: "Santa Monica" }), "Publisher/developer contains “Santa Monica”");
  assert.equal(smartRulesComplete([{ t: "company", v: "" }]), false);
  assert.equal(smartRulesComplete([{ t: "company", v: "Sony" }]), true);
  assert.deepEqual(newSmartRule("company"), { t: "company", v: "" });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-smart-company-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const saved = library.saveSmartCollection(db, { name: "Sony games", rules: [{ t: "company", v: " Sony " }] });
  assert.deepEqual(saved.rules, [{ t: "company", v: "Sony" }]);

  // explorer() rows carry the company names as flat strings (categories and the loose bucket alike) and feed the rule
  const studio = library.createGame(db, {
    name: "Studio Game",
    developer: "Housemarque",
    publisher: "Sony Interactive Entertainment",
    categories: ["Playable: 👤Singleplayer 🎯Shooter🎯"],
  });
  const loose = library.createGame(db, { name: "Loose Studio", developer: "Valve", publisher: "Valve" });
  const out = library.explorer(db);
  const all = out.categories.flatMap(cat => cat.games);
  const catGame = all.find(game => game.id === studio.id);
  assert.equal(catGame.developerName, "Housemarque");
  assert.equal(catGame.publisherName, "Sony Interactive Entertainment");
  const looseGame = all.find(game => game.id === loose.id);
  assert.equal(looseGame.developerName, "Valve");
  assert.equal(looseGame.publisherName, "Valve");
  const unique = [...new Map(all.map(game => [game.id, game])).values()];
  assert.deepEqual(smartGames(unique, [{ t: "company", v: "housemarque" }]).map(game => game.name), ["Studio Game"]);
});

test("measureInstallSizes({ force: true }) re-measures updated folders and zeroes uninstalled ones", async t => {
  if (process.platform === "win32") return t.skip("no du on Windows");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-hub-force-size-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const installDir = path.join(dir, "game-files");
  fs.mkdirSync(installDir, { recursive: true });
  fs.writeFileSync(path.join(installDir, "data.bin"), crypto.randomBytes(64 * 1024));
  const game = library.createGame(db, { name: "Growing Game", installDir });
  assert.ok((await library.measureInstallSizes(db, { force: true })) >= 1);
  const first = library.explorer(db).categories.flatMap(category => category.games).find(item => item.id === game.id).sizeBytes;
  assert.ok(first >= 64 * 1024);
  assert.equal(await library.measureInstallSizes(db, { force: true }), 0, "unchanged size is not rewritten");

  fs.writeFileSync(path.join(installDir, "update.bin"), crypto.randomBytes(256 * 1024));
  assert.ok((await library.measureInstallSizes(db, { force: true })) >= 1, "a game update changes the cached size");
  const second = library.explorer(db).categories.flatMap(category => category.games).find(item => item.id === game.id).sizeBytes;
  assert.ok(second >= first + 256 * 1024 - 4096, `size grew (${first} → ${second})`);

  fs.rmSync(installDir, { recursive: true, force: true });
  assert.ok((await library.measureInstallSizes(db, { force: true })) >= 1, "an uninstalled folder is recorded as 0");
  const gone = library.explorer(db).categories.flatMap(category => category.games).find(item => item.id === game.id);
  assert.equal(gone.sizeBytes, 0);
});


test("status + completed rules and the Completed hub row", () => {
  const games = [
    game("a", "Alpha", { status: "Completed", completedYear: 2026, completedQuarter: 4, playtimeSeconds: 100 }),
    game("b", "Bravo", { status: "Completed", completedYear: 2025, completedQuarter: 1 }),
    game("c", "Charlie", { status: "Abandoned" }),
    game("d", "Delta", { status: "Completed", completedYear: 2026, completedQuarter: 4, installed: false }),
    game("e", "Echo", { status: "Completed" }),
    game("f", "Foxtrot", { status: " abandoned ", playtimeSeconds: 50 }),
    game("g", "Golf", { status: "Abandoned", installed: false }),
    game("h", "Hotel", { status: "Completed", completedYear: 2012, completedQuarter: 3 }),
  ];
  assert.ok(SMART_RULES.some(rule => rule.id === "status"));
  assert.ok(SMART_RULES.some(rule => rule.id === "completed"));

  assert.equal(completionPeriod(games[0]), "2026 Q4");
  assert.equal(completionPeriod(games[2]), "");
  assert.equal(matchSmartRule(games[0], { t: "status", v: "Completed" }), true);
  assert.equal(matchSmartRule(games[2], { t: "status", v: "Completed" }), false);
  assert.equal(matchSmartRule(games[5], { t: "status", v: "Abandoned" }), true, "status compare is trimmed + case-insensitive");
  assert.equal(matchSmartRule(games[0], { t: "completed", v: "2026 Q4" }), true);
  assert.equal(matchSmartRule(games[1], { t: "completed", v: "2026 Q4" }), false);
  assert.equal(
    matchSmartRule({ status: "Abandoned", completedYear: 2026, completedQuarter: 4 }, { t: "completed", v: "2026 Q4" }),
    false,
    "the Completed in rule needs status Completed (same as the hub row)"
  );
  assert.equal(smartRuleText({ t: "status", v: "Playing" }), "Status is Playing");
  assert.equal(smartRuleText({ t: "completed", v: "2026 Q4" }), "Completed in 2026 Q4");
  assert.equal(smartRulesComplete([{ t: "status", v: "Completed" }, { t: "completed", v: "2026 Q4" }]), true);
  assert.equal(smartRulesComplete([{ t: "completed", v: "" }]), false);

  const data = {
    categories: [{ id: 1, prefix: "Playable", parts: [{ icon: "", text: "Singleplayer" }], games }],
  };
  const hub = deriveHub(data);
  assert.deepEqual(
    hub.rows.completed.map(item => item.title),
    ["2026 · Q4", "2025 · Q1", "2012 · Q3"],
    "any year/quarter works, newest first"
  );
  assert.deepEqual(
    hub.rows.completed[0].games.map(item => item.name),
    ["Alpha", "Delta"],
    "status rows keep completed games whose install is gone (Delta installed: false)"
  );
  assert.equal(hub.rows.completed[2].games[0].name, "Hotel", "a custom year bucket appears like any other");
  assert.equal(collectionByKey(hub, "completed:2026:4").title, "2026 · Q4");
  assert.equal(collectionByKey(hub, "completed:2012:3").title, "2012 · Q3");
  // the Abandoned row exists when any library game carries the status, installed or not
  assert.deepEqual(hub.rows.abandoned.map(item => item.title), ["Abandoned"]);
  assert.deepEqual(
    hub.rows.abandoned[0].games.map(item => item.name),
    ["Foxtrot", "Charlie", "Golf"],
    "not-installed abandoned games stay; most playtime first"
  );
  // every other collection remains installed-only (Delta / Golf stay out of All games)
  assert.equal(hub.all.games.some(item => item.name === "Delta" || item.name === "Golf"), false);
  assert.equal(collectionByKey(hub, "abandoned").title, "Abandoned");
  const quietHub = deriveHub({ categories: [{ id: 1, prefix: "Playable", parts: [{ icon: "", text: "Singleplayer" }], games: [game("x", "Xray")] }] });
  assert.deepEqual(quietHub.rows.abandoned, [], "no abandoned games → no Abandoned row");
  assert.ok(hub.completedPeriods.includes("2026 Q4"));
  assert.ok(hub.completedPeriods.includes("2025 Q1"));
  const periods = smartRuleOptions({ t: "completed", v: "" }, hub);
  assert.ok(periods.includes("2026 Q4"));
  const statuses = smartRuleOptions({ t: "status", v: "" }, hub);
  assert.ok(statuses.includes("Completed") && statuses.includes("Abandoned") && !statuses.includes("Beaten"));
  const picked = smartGames(hub.installedGames, [{ t: "status", v: "Completed" }, { t: "completed", v: "2026 Q4", join: "and" }]);
  assert.deepEqual(picked.map(item => item.name), ["Alpha"]);
  // status/completed smart rules mirror the rows: they evaluate every library entry (installed or not)
  const abandonedPool = smartPool(hub, [{ t: "status", v: "Abandoned" }]);
  assert.ok(abandonedPool.some(item => item.name === "Golf"), "status chains include not-installed games");
  const abandonedSmart = smartGames(abandonedPool, [{ t: "status", v: "Abandoned" }]);
  assert.deepEqual(abandonedSmart.map(item => item.name), ["Foxtrot", "Charlie", "Golf"]);
  const customYearSmart = smartGames(smartPool(hub, [{ t: "completed", v: "2012 Q3" }]), [{ t: "completed", v: "2012 Q3" }]);
  assert.deepEqual(customYearSmart.map(item => item.name), ["Hotel"]);
  const otherPool = smartPool(hub, [{ t: "favorite", v: "1" }]);
  assert.equal(otherPool.some(item => item.name === "Delta"), false, "non-status chains stay installed-only");
});

test("collection hub: tile caption meta helpers", () => {
  assert.equal(periodLabel(2026, 4), "2026 Q4");
  assert.equal(completionPeriod({ completedYear: 2025, completedQuarter: 2 }), "2025 Q2");
  assert.equal(completionPeriod({ completedYear: null, completedQuarter: 2 }), "");
  assert.equal(completionPeriod({}), "");
  assert.equal(statusPeriod({ status: "Completed", completedYear: 2026, completedQuarter: 1 }), "2026 Q1");
  assert.equal(statusPeriod({ status: " completed ", completedYear: 2026, completedQuarter: 1 }), "2026 Q1", "case/space-insensitive");
  assert.equal(statusPeriod({ status: { name: "Completed" }, completedYear: 2024, completedQuarter: 3 }), "2024 Q3", "detail { name } shape");
  assert.equal(statusPeriod({ status: "Abandoned", completedYear: 2026, completedQuarter: 1 }), "", "non-Completed has no period");
  assert.equal(statusPeriod({ status: "Completed" }), "", "Completed without a quarter has no period");
  assert.equal(statusPeriod(null), "");
  assert.equal(validCompletionYear(2012), true);
  assert.equal(validCompletionYear("1999"), true);
  assert.equal(validCompletionYear(1899), false);
  assert.equal(validCompletionYear(2101), false);
  assert.equal(validCompletionYear("20x2"), false);
});

test("multiplayer rows are Casual/Competitive only — any genre/Signature part is ignored", async () => {
  const { deriveHub, collectionByKey } = await import("../src/shell/smartCollections.mjs");
  const a = game("a", "Tarkov-ish");
  const b = game("b", "Arena-ish");
  const data = {
    total: 2,
    games: { a, b },
    categories: [
      { id: 1, prefix: "Playable", parts: [{ icon: "👥", text: "Multiplayer" }, { icon: "🐦", text: "Competitive" }, { icon: "🎯", text: "Extraction Shooter" }], games: [a], count: 1 },
      { id: 2, prefix: "Playable", parts: [{ icon: "👥", text: "Multiplayer" }, { icon: "🐉", text: "Casual" }, { icon: "⚔️", text: "Combat" }], games: [b], count: 1 },
    ],
  };
  const hub = deriveHub(data);
  assert.deepEqual(hub.rows.multiplayer.map(c => c.title), ["Casual Multiplayer", "Competitive Multiplayer"]);
  assert.ok(!hub.rows.multiplayer.some(c => c.title === "Extraction Shooter" || c.title === "Combat"));
  assert.equal(hub.games.find(g => g.id === "a").genres.length, 0, "multiplayer never gains a genre facet");
  assert.equal(hub.games.find(g => g.id === "b").genres.length, 0);
});

test("smart collection rules: stored genre, tag, and derived Signature", async () => {
  const { deriveHub, matchSmartRule, smartRuleOptions, smartRuleText } = await import("../src/shell/smartCollections.mjs");
  const bomb = { ...game("b", "BombSquad"), storedGenres: ["Cartoony", "Ragdoll", "Physics", "Explosives"], tags: ["Party"] };
  const border = { ...game("c", "Borderlands 4"), storedGenres: ["Action", "Shooter"], tags: ["Looter Shooter", "FPS", "Open World"] };
  const data = {
    total: 2,
    games: { b: bomb, c: border },
    categories: [
      { id: 1, prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "🎯", text: "Shooter" }], games: [border], count: 1 },
      { id: 2, prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "🎯", text: "Shooter" }], games: [bomb], count: 1 },
    ],
  };
  const hub = deriveHub(data);
  assert.equal(hub.games.find(g => g.id === "b").signature, "Party Brawler");
  assert.equal(hub.games.find(g => g.id === "c").signature, "Looter Shooter");
  assert.ok(hub.tagTitles.includes("Looter Shooter"));
  assert.ok(hub.storedGenreTitles.includes("Cartoony"));
  assert.equal(matchSmartRule(hub.games.find(g => g.id === "b"), { t: "storedgenre", v: "Cartoony" }), true);
  assert.equal(matchSmartRule(hub.games.find(g => g.id === "b"), { t: "tag", v: "Party" }), true);
  assert.equal(matchSmartRule(hub.games.find(g => g.id === "c"), { t: "tag", v: "Party" }), false);
  assert.equal(matchSmartRule(hub.games.find(g => g.id === "c"), { t: "storedgenre", v: "Action" }), true);
  assert.equal(matchSmartRule(hub.games.find(g => g.id === "b"), { t: "signature", v: "Looter Shooter" }), false);
  assert.equal(smartRuleText({ t: "tag", v: "Cartoony" }), "Has tag Cartoony");
  assert.equal(smartRuleText({ t: "storedgenre", v: "Action" }), "In stored genre Action");
  assert.equal(smartRuleText({ t: "signature", v: "Looter Shooter" }), "Signature is Looter Shooter");
  assert.ok(smartRuleOptions({ t: "tag" }, hub).includes("Looter Shooter"));
  assert.ok(smartRuleOptions({ t: "signature" }, hub).includes("Physics Brawler"));
});


test("Signature rule uses stored tagVotes when present (no flat-weight false positives)", async () => {
  const { deriveHub, matchSmartRule } = await import("../src/shell/smartCollections.mjs");
  const low = { ...game("l", "Low Vote Souls"), storedGenres: ["Action"], tags: ["FPS", "Souls-like"], tagVotes: { FPS: 5000, "Souls-like": 10 } };
  const noVotes = { ...game("n", "No Vote Souls"), storedGenres: ["Action"], tags: ["FPS", "Souls-like"] };
  const hub = deriveHub({
    total: 2,
    games: { l: low, n: noVotes },
    categories: [{ id: 1, prefix: "Playable", parts: [{ icon: "👤", text: "Singleplayer" }, { icon: "🎯", text: "Shooter" }], games: [low, noVotes], count: 2 }],
  });
  assert.equal(hub.games.find(g => g.id === "l").signature, "");
  assert.equal(matchSmartRule(hub.games.find(g => g.id === "l"), { t: "signature", v: "Souls-like" }), false);
  assert.equal(hub.games.find(g => g.id === "n").signature, "Souls-like");
});
