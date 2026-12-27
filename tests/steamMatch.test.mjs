import test from "node:test";
import assert from "node:assert/strict";
import {
  applySteamEnrichment,
  formPatchFromMeta,
  isoDateFromSteam,
  linksToText,
  mergeSteamLinks,
  mergeSteamMatch,
  steamAppIdFromLinks,
  normalizeSteamAppid,
  steamStoreUrl,
} from "../src/shell/steamMatch.mjs";

test("steamAppIdFromLinks reads store and community links", () => {
  assert.equal(steamAppIdFromLinks([{ url: "https://store.steampowered.com/app/291550/Brawlhalla/" }]), "291550");
  assert.equal(steamAppIdFromLinks([{ url: "https://steamcommunity.com/app/440" }]), "440");
  assert.equal(steamAppIdFromLinks(["https://example.com/apps/123"]), "");
  assert.equal(steamAppIdFromLinks([]), "");
  assert.equal(steamAppIdFromLinks(null), "");
  assert.equal(steamStoreUrl(" 291550 "), "https://store.steampowered.com/app/291550");
});

test("isoDateFromSteam turns Steam's English dates into input dates", () => {
  assert.equal(isoDateFromSteam("Nov 3, 2015"), "2015-11-03");
  assert.equal(isoDateFromSteam("24 Feb, 2017"), "2017-02-24");
  assert.equal(isoDateFromSteam("2025"), "");
  assert.equal(isoDateFromSteam("Q3 2025"), "");
  assert.equal(isoDateFromSteam("Nov 2025"), "");
  assert.equal(isoDateFromSteam("To be announced"), "");
  assert.equal(isoDateFromSteam(""), "");
  assert.equal(isoDateFromSteam(null), "");
});

test("mergeSteamMatch links the app and fills only empty fields", () => {
  const form = {
    links: "Community | https://steamcommunity.com/app/291550",
    releaseDate: "",
    developer: "",
    publisher: "",
    description: "",
    genres: "",
    name: "Brawlhalla",
  };
  const detail = {
    name: "Brawlhalla",
    releaseDate: "Nov 3, 2015",
    developers: ["Blue Mammoth Games"],
    publishers: ["Ubisoft"],
    shortDescription: "A free platform fighter.",
    genres: ["Action", "Fighting"],
  };
  const { form: next, filled } = mergeSteamMatch(form, detail, "291550");
  assert.equal(next.links, "Steam | https://store.steampowered.com/app/291550");
  assert.equal(next.releaseDate, "2015-11-03");
  assert.equal(next.developer, "Blue Mammoth Games");
  assert.equal(next.publisher, "Ubisoft");
  assert.equal(next.description, "A free platform fighter.");
  assert.equal(next.genres, "Action, Fighting");
  assert.deepEqual(filled.slice().sort(), ["description", "developer", "genres", "publisher", "releaseDate"]);

  // values the user already filled stay untouched
  const kept = mergeSteamMatch({ links: "", developer: "My Dev", releaseDate: "2020-01-01", publisher: "", description: "", genres: "" }, detail, "291550");
  assert.equal(kept.form.developer, "My Dev");
  assert.equal(kept.form.releaseDate, "2020-01-01");
  assert.ok(!kept.filled.includes("developer"));
  assert.equal(kept.form.links, "Steam | https://store.steampowered.com/app/291550");

  // changing an existing Steam link replaces its id; no detail is fine
  const changed = mergeSteamMatch({ links: "Steam | https://store.steampowered.com/app/111" }, null, "291550");
  assert.equal(changed.form.links, "Steam | https://store.steampowered.com/app/291550");
  assert.deepEqual(changed.filled, []);
});

test("mergeSteamLinks re-points a Steam link and normalises its label", () => {
  const links = [{ kind: "community", label: "Community Hub", url: "https://steamcommunity.com/app/111" }, { label: "Site", url: "https://example.com" }];
  const next = mergeSteamLinks(links, "291550");
  assert.deepEqual(next[0], { kind: "store", label: "Steam", url: "https://store.steampowered.com/app/291550" });
  assert.deepEqual(next[1], links[1]);
  assert.equal(next.length, 2);
  const added = mergeSteamLinks([{ label: "Site", url: "https://example.com" }], "291550");
  assert.deepEqual(added[1], { kind: "store", label: "Steam", url: "https://store.steampowered.com/app/291550" });
});

test("formPatchFromMeta maps an enrichment patch onto form values", () => {
  const patch = {
    description: "An arena brawler.",
    developer: "Blue Mammoth Games",
    publisher: "Ubisoft",
    releaseDate: "2015-11-03",
    version: "Build 27349014",
    genres: ["Action", "Fighting"],
    tags: ["2D Fighter", "Multiplayer"],
    categories: ["Store: Steam", "Playable: Combat"],
    links: [{ label: "IGN", url: "https://www.ign.com/games/brawlhalla" }, { url: "https://example.com" }],
  };
  const out = formPatchFromMeta(patch, { matched: true, dlc: ["Mega Bundle", " Mega Bundle "] });
  const unmatched = formPatchFromMeta({}, { matched: false, dlc: ["Should not apply"] });
  assert.equal(out.description, "An arena brawler.");
  assert.equal(out.genres, "Action, Fighting");
  assert.equal(out.tags, "2D Fighter, Multiplayer");
  assert.equal(out.categories, "Store: Steam, Playable: Combat");
  assert.equal(out.links, "IGN | https://www.ign.com/games/brawlhalla\nhttps://example.com");
  assert.equal(out.dlc, "Mega Bundle");
  assert.deepEqual(unmatched, {});
  assert.deepEqual(formPatchFromMeta({}, null), {});
});

test("applySteamEnrichment fills empty fields, keeps user values and counts what changed", () => {
  const form = { description: "", developer: "Team Cherry", genres: "", links: "Community | https://steamcommunity.com/app/1", tags: "", categories: "Playable: Combat" };
  const patchForm = {
    description: "An arena brawler.",
    developer: "Blue Mammoth Games",
    genres: "Action, Fighting",
    tags: "2D Fighter",
    links: "Community | https://steamcommunity.com/app/1\nIGN | https://www.ign.com/games/x",
    categories: "Playable: Combat, Store: Steam",
  };
  const { form: next, filled } = applySteamEnrichment(form, patchForm, null, "291550");
  assert.equal(next.developer, "Team Cherry", "existing value kept");
  assert.equal(next.description, "An arena brawler.");
  assert.equal(next.genres, "Action, Fighting");
  assert.equal(next.tags, "2D Fighter");
  assert.match(next.links, /IGN \| https:\/\/www\.ign\.com\/games\/x/);
  assert.match(next.links, /Steam \| https:\/\/store\.steampowered\.com\/app\/291550/);
  assert.equal(next.categories, "Playable: Combat, Store: Steam");
  assert.ok(!filled.includes("developer"));
  assert.ok(filled.includes("description") && filled.includes("links") && filled.includes("categories"));
  assert.equal(linksToText([{ label: "IGN", url: "https://ign.com" }, { url: "https://x.dev" }]), "IGN | https://ign.com\nhttps://x.dev");
});

test("normalizeSteamAppid strips leading zeros and rejects the Spacewar placeholder", () => {
  assert.equal(normalizeSteamAppid("0000298110"), "298110");
  assert.equal(normalizeSteamAppid(" 291550 "), "291550");
  assert.equal(normalizeSteamAppid("480"), "");
  assert.equal(normalizeSteamAppid("0480"), "");
});
