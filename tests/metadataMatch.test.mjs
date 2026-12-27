import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMetadataPick,
  artworkReviewRow,
  diffPreview,
  unlinkForm,
  unlinkRows,
  metadataReviewRows,
  replaceMetadataFields,
  sameMetadataValue,
} from "../src/shell/metadataMatch.mjs";

test("applyMetadataPick replaces metadata fields with the picked IGN game", () => {
  const form = {
    name: "Assassins Creed Black Flag Resynced",
    description: "old description",
    developer: "Old Dev",
    publisher: "Old Pub",
    releaseDate: "2020-01-01",
    genres: "Old Genre",
    tags: "Old Tag",
    version: "Build 1",
    dlc: "Old DLC",
    categories: "Store: 📦Folder Scan📦, Playable: Singleplayer",
    links: [
      "IGN | https://www.ign.com/games/old-slug",
      "Steam | https://store.steampowered.com/app/111/Old_Game_Title/",
      "Official site | https://example.com/game",
    ].join("\n"),
  };
  const ign = {
    name: "Assassin's Creed: Black Flag Resynced",
    description: "The iconic solo pirate adventure returns.",
    producers: ["Ubisoft Singapore"],
    publishers: ["Ubisoft"],
    releaseDate: "2026-07-09",
    genres: ["Action", "Adventure", "Remake"],
    url: "https://www.ign.com/games/assassins-creed-black-flag-resynced",
    steamAppId: "3751950",
  };
  const howto = {
    matched: true,
    appid: "3751950",
    genres: ["Action", "Adventure"],
    tags: ["Pirates", "Open World", "Multiplayer", "2D Fighter? no"],
    version: "Build 26885216",
    dlc: ["Aveline DLC", "Aveline DLC"],
  };
  const { form: next, changed, appid } = applyMetadataPick(form, ign, howto, { appid: "3751950" });
  assert.equal(next.name, "Assassin's Creed: Black Flag Resynced");
  assert.equal(next.description, "The iconic solo pirate adventure returns.");
  assert.equal(next.developer, "Ubisoft Singapore");
  assert.equal(next.publisher, "Ubisoft");
  assert.equal(next.releaseDate, "2026-07-09");
  assert.match(next.genres, /Action/);
  assert.match(next.tags, /Pirates/);
  assert.doesNotMatch(next.tags, /Multiplayer/, "mode labels are not tags");
  assert.match(next.genres, /Remake/, "IGN-only genre kept");
  assert.equal(next.version, "Build 26885216");
  assert.equal(next.dlc, "Aveline DLC");
  assert.equal(
    next.categories,
    "Store: 📦Folder Scan📦, Playable: 👤Singleplayer 🌍Open World🌍",
    "store stays; the Playable genre bucket follows the new genres/tags"
  );
  assert.match(next.links, /ign\.com\/games\/assassins-creed-black-flag-resynced/);
  assert.match(next.links, /store\.steampowered\.com\/app\/3751950/);
  assert.doesNotMatch(next.links, /ign\.com\/games\/old-slug/, "old IGN link replaced");
  assert.doesNotMatch(next.links, /store\.steampowered\.com\/app\/111/, "old Steam link with name slug replaced");
  assert.match(next.links, /example\.com\/game/, "unrelated links kept");
  assert.equal(appid, "3751950");
  assert.ok(changed.includes("name"));
  assert.ok(changed.includes("links"));
});

test("applyMetadataPick keeps existing fields when the picked metadata has no value", () => {
  const form = { name: "Game", description: "keep me", version: "Build 9", links: "" };
  const { form: next, changed } = applyMetadataPick(
    form,
    { name: "Game", description: "", url: "https://www.ign.com/games/game" },
    { matched: false, tags: [] },
    {}
  );
  assert.equal(next.description, "keep me");
  assert.equal(next.version, "Build 9");
  assert.match(next.links, /ign\.com\/games\/game/);
  assert.ok(!changed.includes("description"));
});

test("applyMetadataPick applies IGN genres without a how-to-play match, skips appid 480 and dedupes links", () => {
  const form = {
    name: "Indie Thing",
    genres: "Old",
    tags: "",
    links: [
      "IGN | https://www.ign.com/games/old-ign",
      "IGN wiki | https://www.ign.com/wikis/indie-thing",
      "Steam guide | https://steamcommunity.com/app/123/guides",
      "Design | https://design.com/game",
      "Query | https://example.com/?ref=ign.com",
      "Official site | https://example.com/game",
      "",
      "   ",
      "Official site | https://example.com/game",
    ].join("\n"),
  };
  const { form: next } = applyMetadataPick(
    form,
    {
      name: "Indie Thing",
      genres: ["Puzzle", "Action", "puzzle"],
      url: "https://www.ign.com/games/indie-thing",
    },
    { matched: false, tags: ["Not Applied"] },
    { appid: "480" }
  );
  assert.equal(next.genres, "Puzzle, Action");
  assert.equal(next.tags, "", "tags require a matched how-to-play");
  assert.doesNotMatch(next.links, /store\.steampowered\.com\/app\/480/, "placeholder app id is not linked");
  assert.doesNotMatch(next.links, /ign\.com\/games\/old-ign/);
  assert.match(next.links, /ign\.com\/wikis\/indie-thing/, "IGN wiki link survives");
  assert.match(next.links, /steamcommunity\.com\/app\/123\/guides/, "Steam guide link survives");
  assert.equal((next.links.match(/Official site \| https:\/\/example\.com\/game/g) || []).length, 1, "duplicate/blank links collapse");
  assert.match(next.links, /IGN \| https:\/\/www\.ign\.com\/games\/indie-thing/);
  assert.match(next.links, /design\.com\/game/, "lookalike IGN host is not an IGN link");
  assert.match(next.links, /example\.com\/\?ref=ign\.com/, "IGN in a query string does not mark a link");
});

test("applyMetadataPick keeps an existing Steam link when the pick has no replacement app id", () => {
  const form = {
    name: "Game",
    links: [
      "Steam | https://store.steampowered.com/app/123",
      "IGN | https://www.ign.com/games/old",
    ].join("\n"),
  };
  const { form: next } = applyMetadataPick(
    form,
    { name: "Game", url: "https://www.ign.com/games/new" },
    { matched: false },
    { appid: "" }
  );
  assert.match(next.links, /store\.steampowered\.com\/app\/123/, "existing Steam binding preserved");
  assert.match(next.links, /ign\.com\/games\/new/);
  assert.doesNotMatch(next.links, /ign\.com\/games\/old/);
});

test("applyMetadataPick ignores the Spacewar placeholder app id and never links IGN's steamAppId", () => {
  const { form: next, appid } = applyMetadataPick(
    { name: "Game", links: "" },
    { name: "Game", url: "https://www.ign.com/games/game", steamAppId: "456" },
    { matched: false },
    { appid: "480" }
  );
  assert.equal(appid, "", "only a caller-verified appid may be linked");
  assert.doesNotMatch(next.links || "", /store\.steampowered\.com/);
});

test("applyMetadataPick rejects unsafe or lookalike IGN urls and keeps the existing IGN page", () => {
  const form = { name: "Game", links: "IGN | https://www.ign.com/games/game" };
  for (const url of [
    "javascript:alert(1)",
    "https://www.ign.com.evil.test/games/game",
    "https://design.com/games/game",
    "https://www.ign.com/games/game\nIGN | https://evil.test",
  ]) {
    const { form: next } = applyMetadataPick(form, { name: "Game", url }, { matched: false }, { appid: "" });
    assert.match(next.links, /https:\/\/www\.ign\.com\/games\/game/, `old IGN link kept for ${JSON.stringify(url)}`);
    assert.doesNotMatch(next.links, /javascript:|evil\.test|design\.com/);
    if (url.includes("\n")) assert.equal(next.links, form.links, "a newline URL cannot inject a link line");
  }
});

test("metadataReviewRows lists only changed fields and replaceMetadataFields copies just the chosen ones", async () => {
  const current = {
    name: "Old Name",
    description: "My own words",
    developer: "My Dev",
    genres: "Puzzle",
    links: "",
  };
  const ign = {
    name: "Fetched Name",
    description: "Fetched description",
    producers: ["Fetched Dev"],
    genres: ["Action"],
    url: "https://www.ign.com/games/fetched",
    steamAppId: "123",
  };
  const picked = applyMetadataPick(current, ign, { matched: true, genres: ["Action"], version: "Build 2" }, { appid: "123" });
  const rows = metadataReviewRows(current, picked);
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]));
  assert.equal(byKey.name.current, "Old Name");
  assert.equal(byKey.name.fetched, "Fetched Name");
  assert.equal(byKey.description.current, "My own words");
  assert.equal(byKey.description.fetched, "Fetched description");
  assert.ok(byKey.links && byKey.links.fetched.includes("/app/123"));
  assert.ok(!byKey.publisher, "fields the fetched metadata does not provide are not offered");

  const onlyName = replaceMetadataFields(current, picked.form, rows, ["name"]);
  assert.equal(onlyName.form.name, "Fetched Name");
  assert.equal(onlyName.form.description, "My own words", "unticked manual description stays");
  assert.equal(onlyName.form.developer, "My Dev");
  assert.deepEqual(onlyName.applied, ["name"]);

  const both = replaceMetadataFields(current, picked.form, rows, ["description", "genres"]);
  assert.equal(both.form.description, "Fetched description");
  assert.equal(both.form.genres, picked.form.genres);
  assert.equal(both.form.name, "Old Name");
  assert.deepEqual(both.applied.sort(), ["description", "genres"]);

  const none = replaceMetadataFields(current, picked.form, rows, []);
  assert.deepEqual(none.form, current);
  assert.deepEqual(none.applied, []);
});

test("list metadata that only differs in order is not offered or applied as a change", () => {
  const current = {
    name: "Schedule I",
    genres: "Action, Early Access, Indie, Simulation, Strategy",
    tags: "Automation, Base-Building, Building, Crafting, Crime",
    links: "",
    dlc: "Pack A, Pack B",
  };
  const howto = {
    matched: true,
    genres: ["Action", "Indie", "Simulation", "Strategy", "Early Access"],
    tags: ["Crime", "Crafting", "Building", "Base-Building", "Automation"],
    dlc: ["Pack B", "Pack A"],
  };
  const picked = applyMetadataPick(current, {}, howto, { appid: "" });
  assert.deepEqual(picked.changed, [], "reordered lists are not changes");
  assert.deepEqual(metadataReviewRows(current, picked), []);
  assert.equal(picked.form.genres, current.genres, "existing order is kept");
  assert.ok(sameMetadataValue("genres", current.genres, picked.form.genres));
  assert.ok(!sameMetadataValue("genres", current.genres, "Action, Indie, Simulation, Strategy, Puzzle"));
  assert.ok(sameMetadataValue("dlc", "Pack A, Pack B", "Pack B, Pack A, Pack A"), "dlc compares as a deduped set");
  assert.ok(sameMetadataValue("links", "Steam | https://store.steampowered.com/app/1\nIGN | https://www.ign.com/games/x", "IGN | https://www.ign.com/games/x\nSteam | https://store.steampowered.com/app/1"), "link order does not matter");
  const replaced = replaceMetadataFields(current, picked.form, metadataReviewRows(current, picked), ["genres", "tags"]);
  assert.deepEqual(replaced.applied, []);
  assert.equal(replaced.form.genres, current.genres);
});

test("artworkReviewRow summarizes manually set and cleared artwork for the review step", async () => {
  assert.equal(artworkReviewRow({}), null);
  const row = artworkReviewRow({ cover: "set", background: "cleared" }, "Fetched from IGN");
  assert.equal(row.key, "artwork");
  assert.equal(row.label, "Artwork");
  assert.equal(row.manual, true);
  assert.deepEqual(row.artworkKinds, ["cover", "background"]);
  assert.match(row.current, /Custom cover/);
  assert.match(row.current, /Cleared background/);
  assert.equal(row.fetched, "Fetched from IGN");
});

test("epic catalog picks merge into metadata without needing an IGN page", () => {
  const form = {
    name: "fortnite",
    description: "",
    developer: "",
    publisher: "",
    releaseDate: "",
    genres: "",
    tags: "",
    links: "Epic Games | https://store.epicgames.com/en-US/p/old-fortnite",
    categories: "Playable: 👤Singleplayer 🎯Shooter🎯",
  };
  const epic = {
    matched: true,
    title: "Fortnite",
    description: "Drop in and play Battle Royale.",
    developer: "Epic Games",
    publisher: "Epic Games",
    releaseDate: "2017-07-21",
    tags: ["Action", "Battle Royale", "Shooter", "Windows", "Recommend this Game", "Multiplayer"],
    url: "https://store.epicgames.com/en-US/p/fortnite",
  };
  const result = applyMetadataPick(form, null, null, { epic });
  assert.equal(result.form.name, "Fortnite");
  assert.equal(result.form.description, "Drop in and play Battle Royale.");
  assert.equal(result.form.developer, "Epic Games");
  assert.equal(result.form.releaseDate, "2017-07-21");
  assert.equal(result.form.genres, "Action, Battle Royale, Shooter");
  assert.equal(result.form.tags, "");
  assert.match(result.form.links, /Epic Games \| https:\/\/store\.epicgames\.com\/en-US\/p\/fortnite/);
  assert.doesNotMatch(result.form.links, /old-fortnite/);
  const rows = metadataReviewRows(form, result);
  assert.ok(rows.some(row => row.key === "description"));
  assert.ok(rows.some(row => row.key === "links"));
});

test("epic store links reject bad hosts and whitespace/control characters", () => {
  const form = { name: "Game", links: "", description: "", developer: "", publisher: "", releaseDate: "", genres: "", tags: "" };
  for (const url of [
    "https://store.epicgames.com/en-US/p/fortnite\nevil | https://evil.test",
    "https://store.epicgames.com.evil.test/en-US/p/fortnite",
    "https://store.epicgames.com/en-US/p/fortnite x",
    "javascript:alert(1)",
  ]) {
    const result = applyMetadataPick(form, null, null, { epic: { matched: true, title: "Game", url } });
    assert.doesNotMatch(result.form.links || "", /evil\.test|fortnite x|javascript:/, `rejected ${JSON.stringify(url)}`);
    assert.ok(!(result.form.links || "").includes("store.epicgames.com.evil.test"));
  }
});

test("diffPreview clips a long HTML description for the review rows", () => {
  assert.equal(diffPreview("short text"), "short text");
  const html = `<p>${"word ".repeat(80)}</p>`;
  const clipped = diffPreview(html);
  assert.ok(clipped.length < html.length);
  assert.match(clipped, /… \(\d+ chars\)$/);
  assert.equal(diffPreview("  spaced   text\n"), "spaced text");
  assert.equal(diffPreview(undefined), "");
});

test("diffPreview leaves angle brackets in plain text alone", () => {
  assert.equal(diffPreview("1 < 2 and 3 > 2"), "1 < 2 and 3 > 2");
  assert.equal(diffPreview("<p>Hello</p>"), "Hello");
  assert.equal(diffPreview("a <strong>bold</strong> word."), "a bold word.", "inline tags leave no gap");
  assert.equal(diffPreview("<p>one</p><p>two</p>"), "one two", "block tags still separate");
});

test("unlinkRows lists only the fields the entry has a value for, flagging hand-edited ones", () => {
  const form = {
    name: "BombSquad",
    description: "<p>Wrong game blurb</p>",
    developer: "Wrong Dev",
    publisher: "",
    releaseDate: "2019-05-01",
    genres: "Action, Adventure",
    tags: "",
    version: "",
    dlc: "",
    links: "IGN | https://www.ign.com/games/wrong-game",
    notes: "mine",
    series: "Some series",
  };
  const rows = unlinkRows(form, { description: true });
  assert.deepEqual(
    rows.map(row => row.key),
    ["description", "developer", "releaseDate", "genres", "links"]
  );
  assert.equal(rows[0].manual, true);
  assert.equal(rows.filter(row => row.manual).length, 1);
  assert.equal(rows.find(row => row.key === "genres").value, "Action, Adventure");
  assert.equal(rows.find(row => row.key === "links").value, "IGN", "links preview reads as labels");
});

test("unlinkRows names every link in the preview", () => {
  const rows = unlinkRows({
    links: "IGN | https://www.ign.com/games/wrong-game\nSteam | https://store.steampowered.com/app/1234567/",
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, "IGN · Steam");
});

test("unlinkForm empties the chosen fields only", () => {
  const form = { name: "BombSquad", description: "x", developer: "y", genres: "Action", notes: "keep me", categories: "Playable: x" };
  const next = unlinkForm(form, ["description", "genres", "series"]);
  assert.equal(next.description, "");
  assert.equal(next.genres, "");
  assert.equal(next.developer, "y");
  assert.equal(next.notes, "keep me");
  assert.equal(next.categories, "Playable: x");
  assert.equal(next.name, "BombSquad");
  assert.equal(form.description, "x", "the input form is not mutated");
});
