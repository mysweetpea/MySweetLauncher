import test from "node:test";
import assert from "node:assert/strict";
import {
  ABOUT_POLICY_VERSION,
  ENRICH_MARKS_KEY,
  aboutNeeded,
  ARTWORK_POLICY_VERSION,
  clearArtworkManual,
  ART_REFRESH_MAX_FAILS,
  appidForGame,
  emuWebCoverFits,
  emuWebCovers,
  fetchArtworkForKind,
  artUrlAllowed,
  buildEnrichment,
  epicGenreNames,
  epicNamespaceFor,
  epicTagNames,
  isEpicImported,
  EPIC_POLICY_VERSION,
  existingArtOk,
  findSteamMatch,
  isArtResultAllowed,
  markArtworkManual,
  needsEnrichment,
  pickBestIgnResult,
  pickSteamCandidate,
  rankArtResults,
  ENRICH_BATCH_LIMIT,
  runMetadataEnrichment,
  scoreArtResult,
  searchTitle,
  steamBackgroundCandidates,
  steamSweepNeeded,
  storeForGame,
  titleMatchScore,
  ART_CONSTRAINTS,
  ENRICH_RETRY_MS,
  WEB_ART_SEARCH_CAP,
} from "../src/shell/enrich.mjs";

test("searchTitle strips trademarks and edition noise", () => {
  assert.equal(searchTitle("Far Cry 4 Gold Edition"), "Far Cry 4");
  assert.equal(searchTitle("God of War Ragnarök™"), "God of War Ragnarök");
  assert.equal(searchTitle("Call of Duty: Modern Warfare 2 Remastered"), "Call of Duty: Modern Warfare 2");
});

test("title matching rejects partial comic/unrelated matches", () => {
  assert.equal(titleMatchScore("God of War", "God of War"), 100);
  assert.equal(titleMatchScore("God of War Ragnarok", "God of War: Ragnarok"), 100);
  assert.equal(titleMatchScore("Invincible VS", "Invincible"), 0, "comic 'Invincible' is not 'Invincible VS'");
  assert.equal(titleMatchScore("VOID-BREAKER Free Downoad", "VOID/BREAKER"), 85, "junk folder suffix is tolerated");
  assert.equal(titleMatchScore("Mortal Shell II", "Mortal Shell 2"), 100, "roman numeral matches arabic");
});

test("pickBestIgnResult prefers exact matches and PC platforms", () => {
  const results = [
    { slug: "god-of-war", name: "God of War", platforms: ["PlayStation 4"] },
    { slug: "god-of-war-ragnarok", name: "God of War: Ragnarok", altNames: ["God of War Ragnarok"], platforms: ["PC", "PlayStation 5"] },
    { slug: "invincible", name: "Invincible", platforms: ["Comics"] },
  ];
  assert.equal(pickBestIgnResult(results, "God of War").slug, "god-of-war");
  assert.equal(pickBestIgnResult(results, "God of War Ragnarok").slug, "god-of-war-ragnarok");
  assert.equal(pickBestIgnResult(results, "Invincible VS"), null, "comic result must not match the game");
  assert.equal(pickBestIgnResult(results, "Totally Different Game"), null);
});

test("storeForGame / appidForGame map importer sources", () => {
  assert.deepEqual(storeForGame({ source: "Steam", imported: { source: "steam" } }), { id: "steam", name: "" });
  assert.deepEqual(storeForGame({ source: "Folder scan", imported: { source: "folder" } }), { id: "other", name: "Folder Scan" });
  assert.deepEqual(storeForGame({ source: "Folder scan" }), { id: "other", name: "Folder Scan" });
  assert.deepEqual(storeForGame({ source: "My folder games" }), { id: "other", name: "" });
  assert.deepEqual(storeForGame({ source: "Epic Games", imported: { source: "epic" } }), { id: "epic", name: "" });
  assert.equal(appidForGame({ imported: { source: "steam", externalId: "291550" } }), "291550");
  assert.equal(appidForGame({ links: [{ url: "https://store.steampowered.com/app/2322010/God_of_War/" }] }), "2322010");
  assert.equal(appidForGame({ imported: { source: "folder", externalId: "/games/x" }, links: [] }), "");
});

test("needsEnrichment: new entries and renames only; a settled mark is never re-integrated", () => {
  const now = 1_000_000_000_000;
  const day = 24 * 60 * 60 * 1000;
  const game = { name: "Game", source: "Steam", imported: { source: "steam" }, description: "d", genres: [{ name: "Action" }], media: { cover: "c", background: "b" } };
  assert.equal(needsEnrichment(game, null, now), true, "new game needs a pass");
  assert.equal(needsEnrichment(game, { name: "Game", at: now - 1000 }, now), false, "fresh mark skips");
  assert.equal(needsEnrichment(game, { name: "Game", at: now - 400 * day }, now), false, "an old mark is left alone (no TTL refresh)");
  assert.equal(needsEnrichment(game, { name: "Old Name", at: now - 1000 }, now), true, "renamed game re-enriches");
  assert.equal(
    needsEnrichment(game, { name: "Game", at: now - 400 * day, none: true }, now),
    false,
    "a no-match mark is final"
  );
  assert.equal(
    needsEnrichment({ ...game, description: "", media: {} }, { name: "Game", at: now - 400 * day }, now),
    false,
    "an incomplete settled entry is not retried on a timer"
  );
  assert.equal(needsEnrichment({ ...game, imported: { source: "rom:ps1" } }, null, now), false, "ROM scan entries are skipped");
  assert.equal(needsEnrichment({ ...game, launchConfig: { runner: "emulator" } }, null, now), false, "emulator entries are skipped");
});

test("buildEnrichment fills empty metadata, builds categories, respects user edits", () => {
  const game = {
    name: "God of War Ragnarok",
    source: "Steam",
    imported: { source: "steam", externalId: "2322010" },
    description: "",
    developer: null,
    publisher: null,
    releaseDate: null,
    genres: [],
    tags: [],
    categories: [],
    links: [],
    media: {},
  };
  const ign = {
    name: "God of War: Ragnarok",
    description: "Kratos and Atreus journey",
    producers: ["Santa Monica Studio"],
    publishers: ["Sony Interactive Entertainment"],
    releaseDate: "2022-11-09",
    genres: ["Action", "Adventure"],
    url: "https://www.ign.com/games/god-of-war-ragnarok",
    image: "https://img/ign.jpg",
    features: ["New Game+"],
  };
  const howto = { matched: true, genres: ["Action", "Adventure"], tags: ["Story Rich", "Singleplayer", "Action"], mode: "singleplayer", sub: "", version: "Build 18979360" };
  const built = buildEnrichment(game, { ign, howto }, null);
  assert.equal(built.patch.description, "Kratos and Atreus journey");
  assert.equal(built.patch.developer, "Santa Monica Studio");
  assert.equal(built.patch.publisher, "Sony Interactive Entertainment");
  assert.equal(built.patch.releaseDate, "2022-11-09");
  assert.deepEqual(built.patch.genres, ["Action", "Adventure"]);
  assert.ok(built.patch.tags.includes("Story Rich"));
  assert.ok(!built.patch.tags.some(t => /singleplayer|action/i.test(t)), "mode words and genre names are removed from tags");
  assert.equal(built.patch.version, "Build 18979360");
  assert.deepEqual(built.patch.categories, ["Store: 🔵Steam🔵", built.patch.categories[1]]);
  assert.match(built.patch.categories[1], /^Playable:/);
  assert.equal(built.patch.links[0].url, ign.url);
  assert.equal(built.matched, true);

  const mark = { name: game.name, at: Date.now(), applied: built.applied };
  const again = buildEnrichment({ ...game, ...built.patch }, { ign, howto }, mark);
  assert.deepEqual(again.patch, {});

  const edited = { ...game, ...built.patch, description: "My own note" };
  const refreshed = buildEnrichment(edited, { ign: { ...ign, description: "New IGN text" }, howto }, mark);
  assert.ok(!("description" in refreshed.patch), "edited description is preserved");
});

test("artwork ranking rejects console/comic/concept art and prefers 16:9 official backgrounds", () => {
  const coverTitle = "Invincible VS";
  const coverResults = [
    { source: "steam", w: 1200, h: 1800, url: "https://cdn.cloudflare.steamstatic.com/steam/apps/2353060/library_600x900_2x.jpg", title: "Steam library cover 2x" },
    { source: "web", w: 960, h: 1440, url: "https://static0.gamerantimages.com/wordpress/wp-content/uploads/2025/06/invincible-vs-key.jpg", title: "Invincible VS Reveals Brand New Key Art" },
    { source: "web", w: 800, h: 1212, url: "https://images-wixmp-ed30a86b8c4ca887773594c2.wixmp.com/f/abc.jpg", title: "Invincible vs Conquest - color by mantoano on DeviantArt" },
    { source: "web", w: 867, h: 1116, url: "https://www.wog.ch/nas/cover_xl/p5/p5_invinciblevse.jpg", title: "Invincible VS -EN- [PlayStation 5]" },
    { source: "web", w: 683, h: 1000, url: "https://arcadedreams.se/img/media/m_arcade-dreams-invincible-vs.jpg", title: "Invincible VS" },
  ];
  const ranked = rankArtResults(coverResults, "cover", coverTitle);
  const webRanked = ranked.filter(r => r.source !== "steam");
  assert.equal(webRanked[0].url, coverResults[1].url, "key art beats console box / comic");
  assert.ok(!ranked.some(r => /wixmp|wog\.ch/.test(r.url)), "comic and PS5 results are filtered out");
  assert.ok(!isArtResultAllowed({ source: "web", w: 1200, h: 1536, url: "https://x.test/ps5-cover.jpg", title: "Mortal Shell II PS5" }, "cover", "Mortal Shell II"), "PS5-shaped cover rejected");
  assert.ok(!isArtResultAllowed({ source: "web", w: 1920, h: 1080, url: "https://static0.gamerantimages.com/concept-art.jpg", title: "Concept art" }, "background", "X"), "concept art rejected");

  const bgTitle = "007 First Light";
  const backgrounds = [
    { source: "steam", w: 3840, h: 1240, url: "https://cdn.cloudflare.steamstatic.com/steam/apps/3768760/library_hero_2x.jpg", title: "Steam library hero 2x" },
    { source: "ign", w: 3840, h: 2160, url: "https://assets-prd.ignimgs.com/2026/05/26/img-6883.jpeg", title: "IGN gallery" },
    { source: "web", w: 3840, h: 2160, url: "https://image.api.playstation.com/vulcan/ap/rnd/202604/1014/keyart.jpg", title: "007 First Light" },
  ];
  assert.ok(!isArtResultAllowed(backgrounds[0], "background", bgTitle), "3.1:1 Steam hero is not a 16:9 candidate");
  const bgRanked = rankArtResults(backgrounds, "background", bgTitle);
  assert.equal(bgRanked[0].url, backgrounds[2].url, "official 16:9 Sony key art wins over IGN gallery");
  assert.ok(scoreArtResult(bgRanked[0], "background", bgTitle) >= 88);
});

test("background art: wallpaper aggregators are rejected, official Steam art ranks first", () => {
  // the VALORANT agent "Deadlock" wallpaper that outranked Valve's own art for the game Deadlock
  const wrongGame = {
    source: "web", w: 3840, h: 2160,
    url: "https://4kwallpapers.com/images/wallpapers/deadlock-valorant-3840x2160-11948.png",
    title: "Deadlock Wallpaper 4K, Valorant agent, Sentinel",
  };
  const steamShot = {
    source: "steam", w: 1920, h: 1080,
    url: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1422450/fa25560cf85debe669f5d4acd76cf81b0943019b/ss_fa25560cf85debe669f5d4acd76cf81b0943019b.1920x1080.jpg",
    title: "Steam screenshot",
  };
  const pageBg = {
    source: "steam", w: 1438, h: 810,
    url: "https://cdn.cloudflare.steamstatic.com/steam/apps/730/page_bg_generated_v6b.jpg",
    title: "Steam page background",
  };
  assert.equal(isArtResultAllowed(wrongGame, "background", "Deadlock"), false, "wallpaper host rejected for backgrounds");
  assert.equal(artUrlAllowed("background", wrongGame.url), false);
  assert.equal(isArtResultAllowed(pageBg, "background", "Deadlock"), false, "Steam's generated page fill is not key art");
  assert.equal(artUrlAllowed("background", pageBg.url), false);
  assert.equal(
    existingArtOk("background", wrongGame.url, { width: 2560, height: 1440 }),
    false,
    "a saved wallpaper background is re-fetched"
  );
  const ranked = rankArtResults([wrongGame, pageBg, steamShot], "background", "Deadlock");
  assert.equal(ranked[0].url, steamShot.url, "official Steam screenshot beats the generated page_bg");
  assert.ok(ranked[0].score > scoreArtResult(pageBg, "background", "Deadlock"));
});

test("existing artwork validation uses real dimensions and source policy", () => {
  assert.equal(artUrlAllowed("cover", "https://cdn.cloudflare.steamstatic.com/steam/apps/2322010/library_600x900_2x.jpg"), true);
  assert.equal(artUrlAllowed("cover", "https://images-wixmp-ed30a86b8c4ca887773594c2.wixmp.com/x.jpg"), false);
  assert.equal(artUrlAllowed("cover", "https://www.wog.ch/cover_xl/p5/p5_game.jpg"), false);
  assert.equal(artUrlAllowed("cover", "https://images.squarespace-cdn.com/content/v1/abc/concept.jpg"), false);
  assert.equal(artUrlAllowed("background", "https://cdn.cloudflare.steamstatic.com/steam/apps/2424420/library_hero_2x.jpg"), true);
  assert.ok(existingArtOk("cover", "https://cdn.cloudflare.steamstatic.com/steam/apps/2322010/library_600x900_2x.jpg", { width: 1200, height: 1800 }), "2:3 high-res cover kept");
  assert.ok(!existingArtOk("cover", "https://example.test/c.jpg", { width: 1200, height: 1536 }), "4:5 console-shaped cover refreshed");
  assert.ok(existingArtOk("background", "https://cdn.cloudflare.steamstatic.com/steam/apps/2424420/library_hero_2x.jpg", { width: 2560, height: 827 }), "official 3.1:1 library hero kept");
  assert.ok(!existingArtOk("background", "https://cdn.cloudflare.steamstatic.com/steam/apps/730/page_bg_generated_v6b.jpg", { width: 1438, height: 810 }), "generated blue page fill refreshed");
  assert.ok(existingArtOk("background", "https://image.api.playstation.com/keyart.jpg", { width: 3840, height: 2160 }), "16:9 background kept");
  assert.equal(ART_CONSTRAINTS.cover.maxRatio < 0.73, true);
});

test("markArtworkManual protects owner picks from policy refresh", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set("msp:enrichMarks:v1", JSON.stringify({ g1: { applied: { art: { cover: "old", background: "oldbg" } } } }));
  markArtworkManual("g1", "cover");
  const after = JSON.parse(store.get("msp:enrichMarks:v1"));
  assert.equal(after.g1.applied.art.cover, undefined);
  assert.equal(after.g1.applied.art.background, "oldbg");
  delete globalThis.localStorage;
});

test("fetchArtworkForKind uses Steam official cover and 16:9 background first", async () => {
  const downloads = [];
  let serviceCalls = 0;
  const api = {
    artworkFromUrl: async (_id, _kind, url) => {
      downloads.push(url);
    },
  };
  const game = { id: "g1", name: "God of War Ragnarok", media: {} };
  const cover = await fetchArtworkForKind({
    api,
    services: { searchArtwork: async () => { serviceCalls += 1; return { results: [] }; } },
    game,
    kind: "cover",
    ign: null,
    appid: "2322010",
    title: "God of War Ragnarok",
  });
  assert.equal(cover, "https://cdn.cloudflare.steamstatic.com/steam/apps/2322010/library_600x900_2x.jpg");
  const background = await fetchArtworkForKind({
    api,
    services: { searchArtwork: async () => { serviceCalls += 1; return { results: [] }; } },
    game,
    kind: "background",
    ign: null,
    appid: "2322010",
    title: "God of War Ragnarok",
  });
  assert.equal(background, "https://cdn.cloudflare.steamstatic.com/steam/apps/2322010/library_hero_2x.jpg", "official library hero is preferred over the generated blue page fill");
  assert.equal(serviceCalls, 0, "automatic Steam art does not call the server art search");
  assert.ok(!downloads.some(url => /steamgriddb/i.test(url)), "no SteamGridDB fallback");
});

test("fetchArtworkForKind leaves non-Steam artwork to the manual picker", async () => {
  let downloads = 0;
  let serviceCalls = 0;
  const api = { artworkFromUrl: async () => { downloads += 1; } };
  const game = { id: "g1", name: "Super Mario Odyssey", media: {} };
  const url = await fetchArtworkForKind({
    api,
    services: { searchArtwork: async () => { serviceCalls += 1; return { results: [] }; } },
    game,
    kind: "cover",
    ign: null,
    appid: "",
    title: "Super Mario Odyssey",
  });
  assert.equal(url, "");
  assert.equal(downloads, 0);
  assert.equal(serviceCalls, 0);
  assert.equal(
    isArtResultAllowed(
      { source: "web", w: 600, h: 900, title: "High on Life - SteamGridDB", url: "https://cdn2.steamgriddb.com/grid/39fca9340fdfec91906b581505d87763.jpg" },
      "cover",
      "High On Life 2"
    ),
    false,
    "first game's cover must not satisfy the sequel (URL hash digits do not count)"
  );
});

test("appidForGame reads store and community Steam links", () => {
  assert.equal(appidForGame({ links: [{ url: "https://steamcommunity.com/app/367520" }] }), "367520");
});

test("pickSteamCandidate accepts one exact title hit and demotes anything less to review", () => {
  const exact = pickSteamCandidate(
    [
      { appid: 2322010, name: "God of War Ragnarök", platforms: { windows: true } },
      { appid: 1593500, name: "God of War", platforms: { windows: true } },
    ],
    "God of War Ragnarok"
  );
  assert.deepEqual(exact, { exact: { appid: "2322010", name: "God of War Ragnarök" }, review: null });
  const noisy = pickSteamCandidate([{ appid: 298110, name: "Far Cry 4" }], "Far Cry 4 Gold Edition");
  assert.equal(noisy.exact.appid, "298110", "edition words are ignored");
  const partial = pickSteamCandidate([{ appid: 111, name: "Invincible" }], "Invincible VS");
  assert.deepEqual(partial, { exact: null, review: null }, "a shorter title is not the same game");
  const two = pickSteamCandidate(
    [
      { appid: 10, name: "Doom" },
      { appid: 20, name: "DOOM" },
    ],
    "Doom"
  );
  assert.equal(two.exact, null, "two exact hits are ambiguous");
  assert.equal(two.review.appid, "10");
  const placeholder = pickSteamCandidate([{ appid: 480, name: "Spacewar" }], "Spacewar");
  assert.deepEqual(placeholder, { exact: null, review: null }, "appid 480 is never auto-linked");
});

test("steamSweepNeeded: one sweep per entry; linked, reviewed or not-on-Steam marks are final", () => {
  const now = 1_000_000_000_000;
  const game = { name: "Fortnite", source: "Epic Games", imported: { source: "epic", externalId: "f" } };
  assert.equal(steamSweepNeeded(game, null, now), true, "unmarked game is swept");
  assert.equal(steamSweepNeeded(game, { linkV: 1, at: now }, now), false, "already swept");
  assert.equal(
    steamSweepNeeded(game, { linkV: 1, review: { appid: "1", name: "X" }, at: now }, now),
    false,
    "a review mark is final (linking stays manual)"
  );
  assert.equal(
    steamSweepNeeded(game, { linkV: 1, review: { appid: "1", name: "X" }, at: now - 400 * 24 * 3600 * 1000 }, now),
    false,
    "review marks are not re-searched on a timer"
  );
  assert.equal(steamSweepNeeded(game, { linkV: 1, steamNone: now - 1000 }, now), false, "not-on-Steam is final");
  assert.equal(
    steamSweepNeeded(game, { linkV: 1, steamNone: now - 400 * 24 * 3600 * 1000 }, now),
    false,
    "not-on-Steam is not retried after a week"
  );
  assert.equal(steamSweepNeeded({ ...game, links: [{ url: "https://store.steampowered.com/app/1" }] }, null, now), false, "known appid skips");
  assert.equal(steamSweepNeeded({ ...game, launchConfig: { runner: "emulator" } }, null, now), false, "emulators skip");
  const known = { ...game, steam: { appid: "291550", source: "import" } };
  assert.equal(steamSweepNeeded(known, null, now), true, "a known appid backfills its link row once");
  assert.equal(steamSweepNeeded(known, { linkV: 1, at: now }, now), false, "backfill is one-time");
});

test("buildEnrichment writes the Steam link when the appid is known", () => {
  const game = { name: "Steam Game", imported: { source: "steam", externalId: "291550" }, description: "d", genres: ["Action"], tags: ["a"], version: "v", links: [], categories: ["Store: X", "Playable: Y"] };
  const built = buildEnrichment(game, { ign: null, howto: null }, null);
  assert.deepEqual(built.patch.links, [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/291550" }]);
  const has = buildEnrichment({ ...game, links: built.patch.links }, { ign: null, howto: null }, null);
  assert.ok(!has.patch.links, "existing Steam link is not duplicated");
  const fromHowto = buildEnrichment(
    { ...game, imported: null },
    { ign: null, howto: { matched: true, appid: 730, genres: ["Action"], tags: ["a"], version: "v" } },
    null
  );
  assert.equal(fromHowto.patch.links[0].url, "https://store.steampowered.com/app/730");
  const placeholder = buildEnrichment({ ...game, imported: { source: "steam", externalId: "480" } }, { ign: null, howto: null }, null);
  assert.ok(!placeholder.patch.links, "480 placeholder is not linked");
});

test("findSteamMatch verifies an exact hit against the Steam detail name", async () => {
  const services = {
    searchGames: async () => [{ appid: 1, name: "Same Name" }, { appid: 2, name: "Other Game" }],
    getGame: async appid => ({ data: { name: String(appid) === "1" ? "Same Name" : "Not It" } }),
  };
  const ok = await findSteamMatch({ game: { name: "Same Name" }, title: "Same Name", services });
  assert.equal(ok.exact.appid, "1");
  const mismatched = await findSteamMatch({
    game: { name: "Same Name" },
    title: "Same Name",
    services: { searchGames: async () => [{ appid: 3, name: "Same Name" }], getGame: async () => ({ data: { name: "Different Title" } }) },
  });
  assert.equal(mismatched.exact, null, "store name mismatch falls back to review");
  assert.equal(mismatched.review.appid, "3");
  const down = await findSteamMatch({ game: { name: "X" }, title: "X", services: { searchGames: async () => { throw new Error("offline"); } } });
  assert.equal(down, null, "network error is distinguishable from no match");
});

test("runMetadataEnrichment auto-links an exact Steam match and fills metadata", async () => {
  const updates = [];
  const game = {
    id: "g1",
    name: "Brawlhalla",
    source: "Folder scan",
    description: "",
    genres: [],
    tags: [],
    version: "",
    links: [],
    categories: [],
    media: { cover: "c", background: "b", icon: "i" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async (id, patch) => updates.push(patch),
  };
  const services = {
    searchGames: async () => [{ appid: 291550, name: "Brawlhalla", platforms: { windows: true } }],
    getGame: async () => ({ data: { name: "Brawlhalla" } }),
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: true, appid: 291550, genres: ["Action"], tags: ["2D Fighter"], version: "Build 1" }),
    searchArtwork: async () => ({ results: [] }),
  };
  const out = await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
  assert.equal(out.pending, 1);
  const patch = updates[0] || {};
  const links = patch.links || [];
  assert.ok(links.some(l => l.url === "https://store.steampowered.com/app/291550"), "Steam link written");
  assert.deepEqual(patch.genres, ["Action"]);
  assert.equal(patch.version, "Build 1");
});

test("missing Steam tags stay pending on a backoff and clear once tags arrive", async () => {
  const now = 2_000_000_000_000;
  const game = {
    id: "g-tags",
    name: "Tagless New Game",
    source: "Folder scan",
    imported: { source: "folder", externalId: "/games/tagless" },
    links: [{ label: "Steam", url: "https://store.steampowered.com/app/3751950/" }],
    description: "",
    genres: [{ name: "Action" }, { name: "Adventure" }],
    tags: [],
    version: "",
    categories: ["Playable: 👤Singleplayer"],
    media: { cover: "c", background: "b", icon: "i" },
  };
  assert.equal(needsEnrichment(game, { name: game.name, at: now - 1000 }, now), true, "legacy zero-tag mark is due");
  assert.equal(
    needsEnrichment(game, { name: game.name, at: now - 1000, metaRetryAt: now + 1000 }, now),
    false,
    "backoff blocks an early retry"
  );
  assert.equal(
    needsEnrichment(game, { name: game.name, at: now - 1000, metaRetryAt: now - 1 }, now),
    true,
    "due retry runs again"
  );
  assert.equal(
    needsEnrichment(game, { name: game.name, at: now - 1000, metaRetryAt: now - 1, manual: { fields: { tags: true } } }, now),
    false,
    "manual tags pin the entry"
  );

  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  try {
    const updates = [];
    const api = {
      list: async () => [game],
      get: async () => game,
      update: async (id, patch) => updates.push(patch),
    };
    const services = {
      searchGames: async () => [],
      getGame: async () => ({ data: { name: game.name } }),
      searchIgn: async () => [],
      getIgnGame: async () => ({ data: {} }),
      getHowToPlay: async () => ({ matched: true, appid: 3751950, genres: ["Action", "Adventure"], tags: [], version: "" }),
      searchArtwork: async () => ({ results: [] }),
    };
    await runMetadataEnrichment({ api, services, now, onChange: null });
    const mark = JSON.parse(store.get(ENRICH_MARKS_KEY))["g-tags"];
    assert.ok(mark.metaRetryAt > now, "empty tags schedule a retry");
    assert.equal(mark.metaTagsMissing, true);
    assert.deepEqual(updates[0].categories, [
      "Playable: 👤Singleplayer 🧭Action-Adventure🧭",
      "Store: 📦Folder Scan📦",
    ]);

    const due = JSON.parse(store.get(ENRICH_MARKS_KEY));
    due["g-tags"].metaRetryAt = now - 1;
    store.set(ENRICH_MARKS_KEY, JSON.stringify(due));
    updates.length = 0;
    services.getHowToPlay = async () => ({
      matched: true,
      appid: 3751950,
      genres: ["Action", "Adventure"],
      tags: ["Action-Adventure", "Open World", "Pirates", "Assassins", "Stealth"],
      version: "Build 1",
    });
    await runMetadataEnrichment({ api, services, now, onChange: null });
    const done = JSON.parse(store.get(ENRICH_MARKS_KEY))["g-tags"];
    assert.equal(done.metaRetryAt, undefined, "successful tags clear the retry");
    assert.equal(done.metaTagsMissing, undefined);
    assert.equal(done.metaTries, undefined);
  } finally {
    delete globalThis.localStorage;
  }
});

test("Steam tags filtered down to mode words keep the missing-tags retry pending", async () => {
  const now = 2_000_000_000_000;
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  try {
    const game = {
      id: "g-mode-tags",
      name: "Mode Tag Game",
      source: "Folder scan",
      imported: { source: "folder", externalId: "/games/mode" },
      links: [{ label: "Steam", url: "https://store.steampowered.com/app/500/" }],
      description: "",
      genres: [{ name: "Action" }, { name: "Adventure" }],
      tags: [],
      version: "",
      categories: [],
      media: { cover: "c", background: "b", icon: "i" },
    };
    const updates = [];
    const api = {
      list: async () => [game],
      get: async () => game,
      update: async (id, patch) => updates.push(patch),
    };
    const services = {
      searchGames: async () => [],
      getGame: async () => ({ data: { name: game.name } }),
      searchIgn: async () => [],
      getIgnGame: async () => ({ data: {} }),
      getHowToPlay: async () => ({
        matched: true,
        appid: 500,
        genres: ["Action", "Adventure"],
        tags: ["Singleplayer", "Action", "Adventure"],
        version: "Build 1",
      }),
      searchArtwork: async () => ({ results: [] }),
    };
    await runMetadataEnrichment({ api, services, now, onChange: null });
    const mark = JSON.parse(store.get(ENRICH_MARKS_KEY))["g-mode-tags"];
    assert.ok(!updates[0].tags || updates[0].tags.length === 0, "filtered tags not persisted");
    assert.ok(mark.metaRetryAt > now, "still retries when no stored tags were added");
    assert.equal(mark.metaTagsMissing, true);
  } finally {
    delete globalThis.localStorage;
  }
});

test("fetchArtworkForKind uses Steam IStoreBrowse assets first for new app ids", async () => {
  const downloads = [];
  const attempts = [];
  const assets = {
    cover: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash1/library_600x900_2x.jpg",
    coverFallback: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash1/library_600x900.jpg",
    backgroundRaw: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash2/page_bg_raw.jpg",
    backgroundGenerated: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash2/page_bg_v6.jpg",
    background: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash2/page_bg_raw.jpg",
    backgroundUltra: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash3/library_hero_2x.jpg",
    icon: "https://shared.akamai.steamstatic.com/steamcommunity/public/images/apps/3768760/abc.png",
  };
  const api = {
    artworkFromUrl: async (_id, _kind, url) => {
      attempts.push(url);
      if (/cdn\.cloudflare\.steamstatic\.com/.test(url)) throw new Error("404");
      downloads.push(url);
    },
    steamAssets: async () => assets,
  };
  const game = { id: "g1", name: "007 First Light", media: {} };
  const cover = await fetchArtworkForKind({
    api, services: {}, game, kind: "cover", ign: null, appid: "3768760", title: "007 First Light",
  });
  assert.equal(cover, assets.cover);
  const background = await fetchArtworkForKind({
    api, services: {}, game, kind: "background", ign: null, appid: "3768760", title: "007 First Light",
  });
  assert.equal(background, assets.background);
  const icon = await fetchArtworkForKind({
    api, services: {}, game, kind: "icon", ign: null, appid: "3768760", title: "007 First Light",
  });
  assert.equal(icon, assets.icon);
  assert.equal(downloads.length, 3, "cover, background and icon were actually downloaded");
  assert.ok(attempts.every(url => /store_item_assets|steamcommunity/.test(url)), "assets tried first");
});

test("fetchArtworkForKind falls back through assets, legacy CDN and the ultra background", async () => {
  const attempts = [];
  const api = {
    artworkFromUrl: async (_id, _kind, url) => {
      attempts.push(url);
      if (/\/bad\.jpg|\/bad-bg\.jpg/.test(url)) throw new Error("404");
    },
    steamAssets: async () => ({
      cover: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/bad.jpg",
      coverFallback: "",
      backgroundRaw: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/bad-bg.jpg",
      background: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/bad-bg.jpg",
      backgroundUltra: "",
      icon: "",
    }),
  };
  const game = { id: "g2", name: "Fallback Game", media: {} };
  const cover = await fetchArtworkForKind({
    api, services: {}, game, kind: "cover", ign: null, appid: "1", title: "Fallback Game",
  });
  assert.match(cover, /cdn\.cloudflare\.steamstatic\.com\/steam\/apps\/1\/library_600x900(?:_2x)?\.jpg$/);
  assert.ok(attempts.some(url => /library_600x900_2x\.jpg/.test(url)), "legacy CDN fallback is attempted");
  attempts.length = 0;
  const background = await fetchArtworkForKind({
    api, services: {}, game, kind: "background", ign: null, appid: "1", title: "Fallback Game",
  });
  assert.match(background, /library_hero_2x\.jpg$/, "official hero is tried after a failed raw background");

  attempts.length = 0;
  const ultraApi = {
    artworkFromUrl: async (_id, _kind, url) => {
      attempts.push(url);
      if (/page_bg_generated/.test(url)) throw new Error("404");
    },
    steamAssets: async () => ({ cover: "", backgroundRaw: "", backgroundGenerated: "", background: "", backgroundUltra: "" }),
  };
  const ultra = await fetchArtworkForKind({
    api: ultraApi, services: {}, game, kind: "background", ign: null, appid: "2", title: "Ultra Game",
  });
  assert.match(ultra, /library_hero_2x\.jpg$/);
  assert.ok(!attempts.some(url => /page_bg_generated/.test(url)), "the generated fill is never tried while a hero exists");
});

test("steamBackgroundCandidates orders raw art, official hero, then generated fill", () => {
  const assets = {
    backgroundRaw: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_raw.jpg?t=1",
    backgroundGenerated: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_generated_v6b.jpg?t=1",
    background: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_raw.jpg?t=1",
    backgroundUltra: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/library_hero_2x.jpg?t=1",
  };
  const candidates = steamBackgroundCandidates(assets, "3164500");
  assert.equal(candidates[0], assets.backgroundRaw);
  assert.ok(candidates.indexOf(assets.backgroundUltra) < candidates.indexOf(assets.backgroundGenerated));
  assert.equal(candidates.at(-1), "https://cdn.cloudflare.steamstatic.com/steam/apps/3164500/page_bg_generated_v6b.jpg");
  assert.equal(new Set(candidates).size, candidates.length, "candidate list is deduped");
});

test("generated Steam page fill is only a last-resort background", async () => {
  const attempts = [];
  const api = {
    artworkFromUrl: async (_id, _kind, url) => {
      attempts.push(url);
      if (!/page_bg_generated/.test(url)) throw new Error("404");
    },
    steamAssets: async () => ({
      cover: "",
      backgroundRaw: "",
      backgroundGenerated: "",
      background: "",
      backgroundUltra: "",
    }),
  };
  const url = await fetchArtworkForKind({
    api,
    services: {},
    game: { id: "g3", name: "Fallback Game", media: {} },
    kind: "background",
    ign: null,
    appid: "730",
    title: "Fallback Game",
  });
  assert.match(url, /page_bg_generated_v6b\.jpg$/);
  assert.ok(attempts.length >= 3, "raw/hero candidates were tried before the generated fill");
});



test("artwork policy bump refreshes existing Steam backgrounds with no applied-art mark (wizard default)", async () => {
  const now = Date.now();
  const raw = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_raw.jpg?t=1";
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set(
    "msp:enrichMarks:v1",
    JSON.stringify({
      "g-wizard": {
        name: "Schedule I",
        at: now,
        artV: ARTWORK_POLICY_VERSION - 1,
        applied: {},
      },
    })
  );
  const downloads = [];
  const game = {
    id: "g-wizard",
    name: "Schedule I",
    description: "desc",
    developer: "TVGS",
    publisher: "TVGS",
    releaseDate: "2025-03-24",
    genres: ["Action"],
    tags: ["Crime"],
    version: "v1",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/3164500" }],
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async () => {},
    artworkInfo: async (_id, kind) => ({ kind, width: 1438, height: 810 }),
    steamAssets: async () => ({
      backgroundRaw: raw,
      backgroundGenerated: "https://cdn.cloudflare.steamstatic.com/steam/apps/3164500/page_bg_generated_v6b.jpg",
    }),
    artworkFromUrl: async (_id, kind, url) => {
      downloads.push({ kind, url });
      return { kind, file: `${kind}.jpg` };
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
  } finally {
    delete globalThis.localStorage;
  }
  assert.ok(downloads.some(entry => entry.kind === "background" && entry.url === raw));
  assert.equal(JSON.parse(store.get("msp:enrichMarks:v1"))["g-wizard"].artV, ARTWORK_POLICY_VERSION);
});

test("policy-6 generated background fallback is kept without re-downloading", async () => {
  const now = Date.now();
  const generated = "https://cdn.cloudflare.steamstatic.com/steam/apps/730/page_bg_generated_v6b.jpg";
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set(
    "msp:enrichMarks:v1",
    JSON.stringify({ "g-keep": { name: "CS2", at: now, artV: ARTWORK_POLICY_VERSION, applied: { fields: {}, art: { background: generated } } } })
  );
  const downloads = [];
  const game = {
    id: "g-keep",
    name: "CS2",
    description: "desc",
    developer: "Valve",
    publisher: "Valve",
    releaseDate: "2012-08-21",
    genres: ["Action"],
    tags: ["FPS"],
    version: "v1",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/730" }],
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async () => {},
    artworkInfo: async (_id, kind) => ({ kind, width: 1438, height: 810 }),
    steamAssets: async () => ({ backgroundRaw: "", backgroundGenerated: generated, background: generated }),
    artworkFromUrl: async (_id, kind, url) => {
      downloads.push({ kind, url });
      return { kind, file: `${kind}.jpg` };
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
  } finally {
    delete globalThis.localStorage;
  }
  assert.ok(!downloads.some(entry => entry.kind === "background"), "policy-6 generated fallback is not re-downloaded");
  assert.equal(JSON.parse(store.get("msp:enrichMarks:v1"))["g-keep"].artV, ARTWORK_POLICY_VERSION);
});

test("failed background policy refresh keeps the old artV so the next pass retries", async () => {
  const now = Date.now();
  const generated = "https://cdn.cloudflare.steamstatic.com/steam/apps/3164500/page_bg_generated_v6b.jpg";
  const raw = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_raw.jpg?t=1";
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set(
    "msp:enrichMarks:v1",
    JSON.stringify({ "g-retry": { name: "Schedule I", at: now, artV: ARTWORK_POLICY_VERSION - 1, applied: { fields: {}, art: { background: generated } } } })
  );
  const game = {
    id: "g-retry",
    name: "Schedule I",
    description: "desc",
    developer: "TVGS",
    publisher: "TVGS",
    releaseDate: "2025-03-24",
    genres: ["Action"],
    tags: ["Crime"],
    version: "v1",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/3164500" }],
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const assets = {
    backgroundRaw: raw,
    backgroundGenerated: generated,
    background: raw,
    backgroundUltra: "",
    cover: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/cover.jpg",
    icon: "",
  };
  let online = false;
  const downloads = [];
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async () => {},
    artworkInfo: async (_id, kind) =>
      kind === "background"
        ? { kind, width: 1438, height: 810 }
        : kind === "cover"
          ? { kind, width: 600, height: 900 }
          : { kind, width: 512, height: 512 },
    steamAssets: async () => assets,
    artworkFromUrl: async (_id, kind, url) => {
      if (!online) throw new Error("offline");
      downloads.push({ kind, url });
      return { kind, file: `${kind}.jpg` };
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
    const afterFailure = JSON.parse(store.get("msp:enrichMarks:v1"))["g-retry"];
    assert.equal(afterFailure.artV, ARTWORK_POLICY_VERSION - 1, "failed refresh keeps the previous art policy for retry");
    online = true;
    await runMetadataEnrichment({ api, services, now: now + ENRICH_RETRY_MS + 1000, onChange: null });
    const afterRetry = JSON.parse(store.get("msp:enrichMarks:v1"))["g-retry"];
    assert.equal(afterRetry.artV, ARTWORK_POLICY_VERSION);
    assert.equal(afterRetry.applied.art.background, raw);
    assert.ok(downloads.some(entry => entry.kind === "background" && entry.url === raw));
  } finally {
    delete globalThis.localStorage;
  }
});

test("background refresh retries cap at ART_REFRESH_MAX_FAILS and then stop", async () => {
  const now = Date.now();
  const generated = "https://cdn.cloudflare.steamstatic.com/steam/apps/3164500/page_bg_generated_v6b.jpg";
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set(
    "msp:enrichMarks:v1",
    JSON.stringify({ "g-cap": { name: "Schedule I", at: now, artV: ARTWORK_POLICY_VERSION - 1, applied: { fields: {}, art: { background: generated } } } })
  );
  const game = {
    id: "g-cap",
    name: "Schedule I",
    description: "desc",
    developer: "TVGS",
    publisher: "TVGS",
    releaseDate: "2025-03-24",
    genres: ["Action"],
    tags: ["Crime"],
    version: "v1",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/3164500" }],
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const downloads = [];
  let passAttemptedBackground = false;
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async () => {},
    artworkInfo: async (_id, kind) =>
      kind === "background"
        ? { kind, width: 1438, height: 810 }
        : kind === "cover"
          ? { kind, width: 600, height: 900 }
          : { kind, width: 512, height: 512 },
    steamAssets: async () => ({ backgroundRaw: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_raw.jpg?t=1", backgroundGenerated: generated, background: generated }),
    artworkFromUrl: async (_id, kind, url) => {
      if (kind === "background") passAttemptedBackground = true;
      downloads.push({ kind, url });
      throw new Error("CDN 403");
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
  };
  try {
    let bgPasses = 0;
    for (let attempt = 0; attempt < ART_REFRESH_MAX_FAILS + 2; attempt++) {
      passAttemptedBackground = false;
      await runMetadataEnrichment({
        api,
        services,
        now: now + attempt * (ENRICH_RETRY_MS + 1000),
        onChange: null,
      });
      if (passAttemptedBackground) bgPasses++;
      const next = JSON.parse(store.get("msp:enrichMarks:v1"))["g-cap"];
      if (next.artV === ARTWORK_POLICY_VERSION) break;
    }
    assert.ok(bgPasses >= 1 && bgPasses <= ART_REFRESH_MAX_FAILS, `background attempts capped (${bgPasses} passes)`);
    const afterCap = JSON.parse(store.get("msp:enrichMarks:v1"))["g-cap"];
    assert.equal(afterCap.artV, ARTWORK_POLICY_VERSION, "policy advances after the retry cap");
    const before = downloads.length;
    await runMetadataEnrichment({ api, services, now: now + 10 * ENRICH_RETRY_MS, onChange: null });
    assert.equal(downloads.length, before, "no further background downloads after the cap");
  } finally {
    delete globalThis.localStorage;
  }
});

test("runMetadataEnrichment replaces an existing generated page_bg background with raw Steam art", async () => {
  const now = Date.now();
  const generated = "https://cdn.cloudflare.steamstatic.com/steam/apps/3164500/page_bg_generated_v6b.jpg";
  const raw = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/page_bg_raw.jpg?t=1";
  const assets = {
    backgroundRaw: raw,
    backgroundGenerated: generated,
    background: raw,
    backgroundUltra: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3164500/library_hero_2x.jpg?t=1",
  };
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set(
    "msp:enrichMarks:v1",
    JSON.stringify({
      "g-schedule": {
        name: "Schedule I",
        at: now,
        artV: ARTWORK_POLICY_VERSION - 1,
        applied: { fields: {}, art: { background: generated } },
      },
    })
  );
  const downloads = [];
  const updates = [];
  const game = {
    id: "g-schedule",
    name: "Schedule I",
    source: "Folder scan",
    description: "desc",
    developer: "TVGS",
    publisher: "TVGS",
    releaseDate: "2025-03-24",
    genres: ["Action"],
    tags: ["Crime"],
    version: "v1",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/3164500" }],
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async (id, patch, options) => updates.push({ id, patch, options }),
    artworkInfo: async (_id, kind) =>
      kind === "background"
        ? { kind, width: 1438, height: 810 }
        : kind === "cover"
          ? { kind, width: 600, height: 900 }
          : { kind, width: 512, height: 512 },
    steamAssets: async () => assets,
    artworkFromUrl: async (_id, kind, url) => {
      downloads.push({ kind, url });
      return { kind, file: `${kind}.jpg` };
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
    searchArtwork: async () => ({ results: [] }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
  } finally {
    delete globalThis.localStorage;
  }
  assert.ok(downloads.some(entry => entry.kind === "background" && entry.url === raw), "raw page background downloads");
  assert.ok(!downloads.some(entry => /page_bg_generated/.test(entry.url)), "generated fill is never downloaded");
  const mark = JSON.parse(store.get("msp:enrichMarks:v1"))["g-schedule"];
  assert.equal(mark.applied.art.background, raw);
  assert.equal(mark.artV, ARTWORK_POLICY_VERSION);
});

test("fetchArtworkForKind ignores the Spacewar placeholder app id entirely", async () => {
  let steamCalls = 0;
  let downloadCalls = 0;
  const api = {
    steamAssets: async () => {
      steamCalls += 1;
      return { cover: "https://example.com/should-not-use.jpg" };
    },
    artworkFromUrl: async () => {
      downloadCalls += 1;
      throw new Error("should not download");
    },
  };
  const out = await fetchArtworkForKind({ api, game: { id: "g" }, kind: "cover", appid: "480" });
  assert.equal(out, "");
  assert.equal(steamCalls, 0, "placeholder appid never calls steamAssets");
  assert.equal(downloadCalls, 0, "placeholder appid never tries legacy CDN paths");
});

test("manual DB markers protect fields, links, categories and cleared artwork from auto enrichment", () => {
  const game = {
    name: "Manual Game",
    source: "Steam",
    imported: { source: "steam", externalId: "2322010" },
    description: "",
    developer: null,
    publisher: null,
    releaseDate: null,
    genres: [],
    tags: [],
    categories: [],
    links: [],
    media: {},
    manual: {
      fields: { description: true, links: true, categories: true },
      art: { cover: "cleared" },
    },
  };
  const ign = {
    name: "Manual Game",
    description: "Auto description",
    producers: ["Auto Dev"],
    publishers: ["Auto Pub"],
    releaseDate: "2020-01-01",
    genres: ["Action"],
    tags: ["Story Rich"],
    platforms: ["PC"],
    slug: "manual-game",
    url: "https://www.ign.com/games/manual-game",
  };
  const built = buildEnrichment(game, { ign, howto: { matched: true, version: "v9" } }, null);
  assert.ok(!("description" in built.patch), "manually cleared description stays cleared");
  assert.ok(!("links" in built.patch), "manually edited links are left alone");
  assert.ok(!("categories" in built.patch), "manually edited categories are left alone");
  assert.equal(built.patch.developer, "Auto Dev", "unlocked fields still fill");
  assert.equal(
    needsEnrichment({ ...game, manual: { fields: { description: true, genres: true }, art: { cover: "cleared", background: "cleared" } } }, { name: "Manual Game", at: Date.now() - 400 * 24 * 3600 * 1000 }, Date.now()),
    false,
    "manual locks do not make a settled entry pending again"
  );
});

test("markArtworkManual records cleared artwork so auto cannot refill it", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  markArtworkManual("g2", "cover", "cleared");
  const after = JSON.parse(store.get("msp:enrichMarks:v1"));
  assert.equal(after.g2.manual.art.cover, "cleared");
  markArtworkManual("g2", "cover");
  const reset = JSON.parse(store.get("msp:enrichMarks:v1"));
  assert.equal(reset.g2.manual.art.cover, "set");
  delete globalThis.localStorage;
});

test("runMetadataEnrichment never writes manually locked links/categories/description or cleared art", async () => {
  const updates = [];
  const downloads = [];
  const game = {
    id: "g-manual",
    name: "Brawlhalla",
    source: "Folder scan",
    description: "",
    genres: [],
    tags: [],
    version: "",
    links: [],
    categories: [],
    media: { background: "b", icon: "i" },
    manual: {
      fields: { description: true, links: true, categories: true },
      art: { cover: "cleared" },
    },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async (id, patch, options) => updates.push({ id, patch, options }),
    artworkFromUrl: async (...args) => {
      downloads.push(args);
      return { kind: "cover", file: "x.jpg" };
    },
  };
  const services = {
    searchGames: async () => [{ appid: 291550, name: "Brawlhalla", platforms: { windows: true } }],
    getGame: async () => ({ data: { name: "Brawlhalla" } }),
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: true, appid: 291550, genres: ["Action"], tags: ["2D Fighter"], version: "Build 1" }),
    searchArtwork: async () => ({ results: [] }),
  };
  await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
  const patch = (updates[0] && updates[0].patch) || {};
  assert.equal(updates[0]?.options?.automatic, true, "the enrichment update is tagged automatic");
  assert.ok(!("links" in patch), "manual links block the Steam link write");
  assert.ok(!("description" in patch), "manual description stays empty");
  assert.ok(!("categories" in patch), "manual categories are not changed");
  assert.ok(patch.genres && patch.version, "unlocked metadata still fills");
  assert.equal(downloads.length, 0, "cleared artwork is not refetched");
});

test("runMetadataEnrichment never borrows a Steam appid from achievements auto-detection for metadata", async () => {
  const updates = [];
  const downloads = [];
  const howtoCalls = [];
  const game = {
    id: "g-plasma",
    name: "Plasma Burst",
    source: "Other",
    description: "",
    genres: [],
    tags: [],
    version: "",
    links: [],
    categories: [],
    media: {},
    steam: { appid: "3764200", source: "achievements" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async (id, patch, options) => updates.push({ id, patch, options }),
    artworkFromUrl: async (...args) => {
      downloads.push(args);
      return { kind: "cover", file: "re-cover.jpg" };
    },
    steamAssets: async () => {
      throw new Error("Steam assets for the detected appid must not be requested");
    },
  };
  const services = {
    searchGames: async () => [],
    getGame: async () => ({ data: { name: "Resident Evil Requiem" } }),
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async (name, appid) => {
      howtoCalls.push([name, appid]);
      return { matched: false, genres: [], tags: [], dlc: [] };
    },
    searchArtwork: async () => ({ results: [] }),
  };
  await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
  assert.ok(howtoCalls.every(([, appid]) => !appid), "the how-to-play lookup never asks for the detected appid");
  const patch = (updates[0] && updates[0].patch) || {};
  assert.ok(!("links" in patch), "no Steam link is written from an achievements-detected appid");
  assert.ok(!("genres" in patch) && !("version" in patch), "no metadata comes from the detected appid");
  assert.equal(downloads.length, 0, "no artwork is downloaded for the detected appid");
});

test("Epic catalog enriches imported Epic titles with official art, tags and store link", () => {
  assert.equal(isEpicImported({ imported: { source: "epic", externalId: "fn:4fe75bbc5a674f4f9b353b356d07d680:Fortnite" } }), true);
  assert.equal(isEpicImported({ imported: { source: "steam", externalId: "123" } }), false);
  assert.equal(
    epicNamespaceFor({ imported: { source: "epic", externalId: "fn:4fe75bbc5a674f4f9b353b356d07d680:Fortnite" } }),
    "fn"
  );
  const epic = {
    matched: true,
    title: "Fortnite",
    description: "Everything you love, all in Fortnite. Drop into Battle Royale with your squad.",
    developer: "Epic Games",
    publisher: "Epic Games",
    releaseDate: "2017-07-21",
    url: "https://store.epicgames.com/en-US/p/fortnite",
    tags: ["Action", "Battle Royale", "Shooter", "Windows", "Recommend this Game", "Free to Play", "Multiplayer", "Live Service"],
  };
  const ign = {
    name: "Fortnite",
    description: "A free-to-play battle royale game.",
    producers: ["Epic Games"],
    publishers: ["Epic Games"],
    releaseDate: "2017-07-25",
    genres: ["Action", "Battle Royale"],
    features: ["Online Multiplayer"],
  };
  const game = {
    id: "g-fortnite",
    name: "Fortnite",
    description: "",
    developer: "",
    publisher: "",
    releaseDate: "",
    genres: "",
    tags: "",
    links: "",
    categories: "Store: 🔵Epic Games🔵, Playable: 👤Singleplayer 🎯Shooter🎯",
    imported: { source: "epic", externalId: "fn:4fe75bbc5a674f4f9b353b356d07d680:Fortnite" },
  };
  const built = buildEnrichment(game, { ign, howto: null, epic }, { name: "Fortnite", at: Date.now() });
  assert.ok(built.matched);
  assert.match(built.patch.description, /Everything you love, all in Fortnite/);
  assert.equal(built.patch.developer, "Epic Games");
  assert.equal(built.patch.publisher, "Epic Games");
  assert.equal(built.patch.releaseDate, "2017-07-21");
  assert.deepEqual(built.patch.genres, ["Action", "Battle Royale", "Shooter", "Free-to-Play"]);
  assert.deepEqual(built.patch.tags, ["Live Service"]);
  assert.ok(!built.patch.tags.includes("Windows"));
  assert.ok(!built.patch.tags.includes("Recommend this Game"));
  assert.ok(built.patch.links.some(link => link.url === "https://store.epicgames.com/en-US/p/fortnite"));
  assert.ok(epicGenreNames(epic).includes("Shooter"));
  assert.ok(epicTagNames(epic).includes("Live Service"));
  assert.ok(!epicTagNames(epic).includes("Windows"));
  assert.equal(EPIC_POLICY_VERSION, 1);
});

test("Epic tall key art (3:4) fits the Epic cover constraint", () => {
  assert.ok(ART_CONSTRAINTS.epicCover.maxRatio >= 1200 / 1600);
  assert.ok(ART_CONSTRAINTS.epicCover.minRatio <= 1200 / 1600);
});

test("fetchArtworkForKind uses Epic official artwork for Epic-only titles", async () => {
  const calls = [];
  const api = {
    artworkFromUrl: async (_id, kind, url) => {
      calls.push(`${kind}:${url}`);
    },
  };
  const game = { id: "fortnite", name: "Fortnite", media: {}, imported: { source: "epic", externalId: "fn:x:Fortnite" } };
  const epic = {
    matched: true,
    artwork: {
      cover: "https://img/tall.jpg",
      background: "https://img/wide.jpg",
      icon: "https://img/logo.png",
      gallery: ["https://img/shot.jpg"],
    },
  };
  assert.equal(
    await fetchArtworkForKind({ api, game, kind: "cover", ign: { image: "https://ign/icon.png" }, appid: "", epic }),
    "https://img/tall.jpg"
  );
  assert.equal(
    await fetchArtworkForKind({ api, game, kind: "background", ign: { image: "https://ign/icon.png" }, appid: "", epic }),
    "https://img/wide.jpg"
  );
  assert.equal(
    await fetchArtworkForKind({ api, game, kind: "icon", ign: { image: "https://ign/icon.png" }, appid: "", epic }),
    "https://ign/icon.png",
    "existing IGN icon still wins over the Epic logo"
  );
  assert.equal(
    await fetchArtworkForKind({ api, game, kind: "icon", ign: null, appid: "", epic }),
    "https://img/logo.png",
    "Epic logo fills the icon when IGN has none"
  );
  assert.deepEqual(calls, [
    "cover:https://img/tall.jpg",
    "background:https://img/wide.jpg",
    "icon:https://ign/icon.png",
    "icon:https://img/logo.png",
  ]);
});

test("needsEnrichment retries Epic imports until the Epic catalog pass ran", () => {
  const now = Date.now();
  const game = {
    name: "Fortnite",
    description: "desc",
    developer: "Epic Games",
    genres: ["Action"],
    media: { cover: "c.jpg", background: "b.jpg", icon: "i.jpg" },
    categories: ["Playable: X"],
    imported: { source: "epic", externalId: "fn:x:Fortnite" },
  };
  const mark = { name: "Fortnite", at: now - 1000, artV: ARTWORK_POLICY_VERSION - 1 };
  assert.equal(needsEnrichment(game, mark, now), true, "legacy mark without epicV triggers the Epic pass");
  assert.equal(needsEnrichment(game, { ...mark, epicV: 1 }, now), false);
});

test("runMetadataEnrichment fills imported Epic titles from the Epic catalog and downloads its art", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  try {
    const updates = [];
    const art = [];
    const game = {
      id: "fortnite-1",
      name: "Fortnite",
      source: "Epic Games",
      description: "",
      developer: "",
      publisher: "",
      releaseDate: "",
      genres: [],
      tags: [],
      categories: [],
      links: [],
      media: {},
      imported: { source: "epic", externalId: "fn:4fe75bbc5a674f4f9b353b356d07d680:Fortnite" },
    };
    const api = {
      list: async () => [game],
      get: async () => game,
      update: async (id, patch) => updates.push(patch),
      artworkFromUrl: async (id, kind, url) => art.push({ kind, url }),
    };
    const services = {
      searchGames: async () => [],
      getGame: async () => null,
      searchIgn: async () => [],
      getIgnGame: async () => null,
      getHowToPlay: async () => ({ matched: false }),
      getEpicGame: async (name, namespace) => {
        assert.equal(name, "Fortnite");
        assert.equal(namespace, "fn");
        return {
          matched: true,
          title: "Fortnite",
          description: "Everything you love, all in Fortnite.",
          developer: "Epic Games",
          publisher: "Epic Games",
          releaseDate: "2017-07-21",
          url: "https://store.epicgames.com/en-US/p/fortnite",
          tags: ["Action", "Shooter", "Battle Royale", "Windows"],
          artwork: {
            cover: "https://img/tall.jpg",
            background: "https://img/wide.jpg",
            icon: "https://img/logo.png",
            gallery: [],
          },
        };
      },
    };
    const out = await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
    assert.equal(out.pending, 1);
    const patch = updates[0] || {};
    assert.equal(patch.description, "Everything you love, all in Fortnite.");
    assert.equal(patch.developer, "Epic Games");
    assert.equal(patch.releaseDate, "2017-07-21");
    assert.deepEqual(patch.genres, ["Action", "Shooter", "Battle Royale"]);
    assert.ok(patch.links.some(link => link.url === "https://store.epicgames.com/en-US/p/fortnite"));
    assert.deepEqual(
      art.map(entry => entry.kind).sort(),
      ["background", "cover", "icon"]
    );
    assert.ok(art.some(entry => entry.url === "https://img/tall.jpg"));
    const marks = JSON.parse(store.get("msp:enrichMarks:v1") || "{}");
    assert.equal(marks["fortnite-1"].epicV, 1);
  } finally {
    delete globalThis.localStorage;
  }
});

test("existingArtOk accepts Epic 3:4 key art but still rejects random tall covers", () => {
  const dimensions = { width: 1200, height: 1600 };
  assert.equal(existingArtOk("cover", "https://cdn1.epicgames.com/offer/fn/cover_1200x1600.jpg", dimensions), true);
  assert.equal(existingArtOk("cover", "https://cdn2.unrealengine.com/cover-2560x1440.jpg", dimensions), true);
  assert.equal(existingArtOk("cover", "https://random.example/cover.jpg", dimensions), false, "non-Epic 3:4 covers still use the 2:3 policy");
});

test("a valid Epic 1200x1600 saved cover settles the enrichment pass instead of looping", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  try {
    const now = Date.now();
    const gameId = "fortnite-loop";
    const epicCover = "https://cdn1.epicgames.com/offer/fn/FNBR_cover_1200x1600.jpg";
    const game = {
      id: gameId,
      name: "Fortnite",
      source: "Epic Games",
      description: "Desc",
      genres: ["Action"],
      media: { cover: "cover.jpg", background: "background.jpg", icon: "icon.jpg" },
      categories: ["Playable: X"],
      links: [{ kind: "store", label: "Epic Games", url: "https://store.epicgames.com/en-US/p/fortnite" }],
      imported: { source: "epic", externalId: "fn:x:Fortnite" },
    };
    store.set(
      "msp:enrichMarks:v1",
      JSON.stringify({
        [gameId]: {
          name: "Fortnite",
          at: now,
          artV: ARTWORK_POLICY_VERSION - 1,
          epicV: 1,
          linkV: 1,
          applied: { art: { cover: epicCover } },
        },
      })
    );
    let epicCalls = 0;
    let downloads = 0;
    const api = {
      list: async () => [game],
      get: async () => game,
      update: async () => { throw new Error("nothing should be written"); },
      artworkInfo: async (_id, kind) => (kind === "cover" ? { width: 1200, height: 1600 } : { width: 1600, height: 900 }),
      artworkFromUrl: async () => { downloads += 1; },
    };
    const services = {
      searchGames: async () => [],
      getGame: async () => null,
      searchIgn: async () => [],
      getIgnGame: async () => null,
      getHowToPlay: async () => ({ matched: false }),
      getEpicGame: async () => {
        epicCalls += 1;
        return { matched: true };
      },
    };
    const out = await runMetadataEnrichment({ api, services, now, onChange: null });
    assert.equal(out.pending, 0);
    assert.equal(epicCalls, 0, "the settled Epic cover does not trigger another catalog fetch");
    assert.equal(downloads, 0, "the settled Epic cover is not re-downloaded");
  } finally {
    delete globalThis.localStorage;
  }
});

test("clearArtworkManual releases localStorage artwork markers for the reset kinds only", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  store.set(
    "msp:enrichMarks:v1",
    JSON.stringify({
      g1: { name: "Game", at: 1, artV: ARTWORK_POLICY_VERSION, manual: { fields: { links: true }, art: { background: "set", cover: "cleared" } } },
    })
  );
  try {
    clearArtworkManual("g1", ["background"]);
    const after = JSON.parse(store.get("msp:enrichMarks:v1")).g1;
    assert.equal(after.manual.art.background, undefined);
    assert.equal(after.manual.art.cover, "cleared", "other kinds stay manual");
    assert.equal(after.manual.fields.links, true, "manual field flags are preserved");
    clearArtworkManual("g1", ["cover"]);
    const cleared = JSON.parse(store.get("msp:enrichMarks:v1")).g1;
    assert.equal(cleared.manual.art, undefined);
    assert.equal(cleared.manual.fields.links, true);
    const all = JSON.parse(store.get("msp:enrichMarks:v1"));
    all.g2 = { name: "Game 2", at: 1, artV: ARTWORK_POLICY_VERSION, manual: { art: { background: "set" } } };
    store.set("msp:enrichMarks:v1", JSON.stringify(all));
    clearArtworkManual("g2", ["background"]);
    assert.equal(JSON.parse(store.get("msp:enrichMarks:v1")).g2.manual, undefined, "empty manual object is removed");
    const all2 = JSON.parse(store.get("msp:enrichMarks:v1"));
    all2.g3 = { name: "Game 3", at: 1, artV: ARTWORK_POLICY_VERSION, manual: { art: { cover: "set", background: "cleared" } } };
    all2.g4 = { name: "Game 4", at: 1, artV: ARTWORK_POLICY_VERSION, manual: { art: { icon: "set" } } };
    store.set("msp:enrichMarks:v1", JSON.stringify(all2));
    clearArtworkManual("g4", []);
    assert.equal(JSON.parse(store.get("msp:enrichMarks:v1")).g4.manual.art.icon, "set", "empty kinds list clears nothing");
    clearArtworkManual("g3");
    assert.equal(JSON.parse(store.get("msp:enrichMarks:v1")).g3.manual, undefined, "omitted kinds clears every artwork marker");
    clearArtworkManual("g4", "icon");
    assert.equal(JSON.parse(store.get("msp:enrichMarks:v1")).g4.manual, undefined, "single kind string is accepted");
  } finally {
    delete globalThis.localStorage;
  }
});

test("fetchArtworkForKind pulls libretro box art for ROM entries", async () => {
  const downloads = [];
  const api = {
    artworkFromUrl: async (_id, kind, url, limits) => {
      downloads.push({ kind, url, limits });
    },
  };
  const game = {
    id: "rom-1",
    name: "Pokemon Emerald",
    source: "ROM scan",
    platform: { name: "Nintendo Game Boy Advance" },
    media: {},
    imported: { source: "rom:gba", externalId: "/roms/gb-gba/games/pokemon emerald/pokemon emerald.gba" },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => 'game (\n\tname "Pokemon - Emerald Version (USA, Europe)"\n)\n',
  });
  try {
    const url = await fetchArtworkForKind({
      api,
      services: {},
      game,
      kind: "cover",
      ign: null,
      appid: "",
      title: "Pokemon Emerald",
    });
    assert.equal(
      url,
      "https://raw.githubusercontent.com/libretro/libretro-thumbnails/master/Nintendo%20-%20Game%20Boy%20Advance/Named_Boxarts/Pokemon%20-%20Emerald%20Version%20(USA%2C%20Europe).png"
    );
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].kind, "cover");
    assert.equal(downloads[0].limits, ART_CONSTRAINTS.emuCover, "libretro box art uses the relaxed emulation limits");
    const background = await fetchArtworkForKind({
      api,
      services: {},
      game,
      kind: "background",
      ign: null,
      appid: "",
      title: "Pokemon Emerald",
    });
    assert.equal(background, "", "libretro snaps are 512px and never become a hero background");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("existingArtOk accepts small libretro box art and still rejects small Steam covers", () => {
  const libretro =
    "https://raw.githubusercontent.com/libretro/libretro-thumbnails/master/Sony%20-%20PlayStation/Named_Boxarts/Rayman%20(USA).png";
  assert.equal(existingArtOk("cover", libretro, { width: 520, height: 517 }), true);
  assert.equal(
    existingArtOk("cover", "https://cdn.cloudflare.steamstatic.com/steam/apps/1/library_600x900_2x.jpg", { width: 520, height: 517 }),
    false
  );
});

test("emuWebCoverUrls ranks a client-side web hit for a ROM box, console titles allowed", async () => {
  const results = [
    { url: "https://img.example/pokemon-wallpaper.jpg", title: "Pokemon X wallpaper 1920x1080", w: 1920, h: 1080 },
    { url: "https://img.example/pokemon-y-cover.jpg", title: "Pokemon Y Nintendo 3DS cover", w: 600, h: 850 },
    { url: "https://img.example/pokemon-x-3ds-cover.jpg", title: "Pokemon X Nintendo 3DS box art", w: 512, h: 458 },
  ];
  const { urls, searched } = await emuWebCovers({ searchWebArtwork: async () => ({ results }) }, "Pokemon X");
  assert.equal(searched, true);
  assert.deepEqual(urls, ["https://img.example/pokemon-x-3ds-cover.jpg"]);
});

test("fetchArtworkForKind falls back to the client-side web search for a ROM cover", async () => {
  const calls = [];
  const api = {
    artworkFromUrl: async (_id, _kind, url, limits) => {
      calls.push({ url, limits });
      if (url.includes("libretro-thumbnails")) throw new Error("404");
    },
  };
  const services = {
    searchWebArtwork: async () => ({
      results: [{ url: "https://img.example/pokemon-x-cover.jpg", title: "Pokemon X Nintendo 3DS box art", w: 600, h: 830 }],
    }),
  };
  const game = {
    id: "rom-2",
    name: "Pokemon X",
    source: "ROM scan",
    platform: { name: "Nintendo 3DS" },
    media: {},
    imported: { source: "rom:3ds", externalId: "/roms/3ds/games/pokemon x/pokemon x.3ds" },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 403, text: async () => "", json: async () => null });
  try {
    const url = await fetchArtworkForKind({ api, services, game, kind: "cover", ign: null, appid: "", title: "Pokemon X" });
    assert.equal(url, "https://img.example/pokemon-x-cover.jpg");
    assert.equal(calls.at(-1).limits, ART_CONSTRAINTS.webCover);
    const gated = await fetchArtworkForKind({
      api,
      services,
      game,
      kind: "cover",
      ign: null,
      appid: "",
      title: "Pokemon X",
      allowWeb: false,
    });
    assert.equal(gated, "", "a weekly-gated pass must not search the web again");
    assert.equal(calls.filter(c => c.url.includes("img.example")).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("existingArtOk accepts an emulation web-search cover and keeps PC cover rules", () => {
  const ds = "https://img.example/pokemon-x-3ds-cover.jpg";
  assert.equal(existingArtOk("cover", ds, { width: 512, height: 458 }, { emuCover: true }), true);
  assert.equal(existingArtOk("cover", ds, { width: 512, height: 458 }), false);
  const xbox = "https://img.example/xbox-360-cover.jpg";
  assert.equal(existingArtOk("cover", xbox, { width: 600, height: 830 }, { emuCover: true }), true);
  assert.equal(existingArtOk("cover", xbox, { width: 600, height: 830 }), false);
});

test("emuWebCoverFits only trusts titles that read like the box, not articles or listings", () => {
  const item = (title, w, h) => ({ title, w, h, url: "https://img.example/x.jpg" });
  assert.equal(emuWebCoverFits(item("Pokemon Alpha Sapphire (2014) - IGDB", 528, 704), "Pokemon Alpha Sapphire"), true);
  assert.equal(emuWebCoverFits(item("Pokemon X | DualShockers", 666, 999), "Pokemon X"), true);
  assert.equal(
    emuWebCoverFits(item("Pokemon Omega Ruby and Alpha Sapphire's Exclusive Pokemon Make Choosing Easier", 474, 711), "Pokemon Alpha Sapphire"),
    false,
    "an article that merely mentions the game is not box art"
  );
  assert.equal(
    emuWebCoverFits(item("3DS - Pokemon Alpha Sapphire (Pre Owned - No Book) - The Game Cave", 900, 900), "Pokemon Alpha Sapphire"),
    false,
    "a used-listing title is rejected"
  );
  assert.equal(
    emuWebCoverFits(item("Book Covers - Pokemon x Total Drama - Wattpad", 461, 720), "Pokemon X"),
    false,
    "fan art on Wattpad is rejected"
  );
  assert.equal(
    emuWebCoverFits(item("Pokemon Trading Card Game - box art", 800, 800), "Pokemon Trading Card Game"),
    true,
    "junk words that are part of the game's own title do not reject it"
  );
  assert.equal(
    emuWebCoverFits(item("Pokemon X screenshot - gameplay", 900, 600), "Pokemon X"),
    false,
    "screenshots are not covers"
  );
  assert.equal(
    emuWebCoverFits(
      { title: "Pokemon Trading Card Game - box art", w: 800, h: 800, url: "https://upload.wikimedia.org/pokemon_trading_card_game_box_art.jpg" },
      "Pokemon Trading Card Game"
    ),
    true,
    "underscore-separated URLs keep their title words stripped"
  );
  assert.equal(
    emuWebCoverFits({ title: "Pokemon X - box art", w: 800, h: 800, url: "https://img.example/pokemon_x_poster.jpg" }, "Pokemon X"),
    false,
    "a junk word glued into an underscore URL is still caught"
  );
  assert.equal(
    emuWebCoverFits({ title: "Pokemon X - box art", w: 800, h: 800, url: "https://img.example/pokemon-x-pre-owned.jpg" }, "Pokemon X"),
    false,
    "hyphenated junk survives the punctuation flattening"
  );
  assert.equal(
    emuWebCoverFits(item("Pokemon X cover or packaging material - MobyGames", 916, 800), "Pokemon X"),
    false,
    "packaging galleries mix in back covers"
  );
});

test("emuWebCovers drops PC hits that pass the loose search gate but not the download gate", async () => {
  const { urls, limits } = await emuWebCovers(
    {
      searchWebArtwork: async () => ({
        results: [
          { url: "https://img.example/small-cover.jpg", title: "Hades cover art", w: 520, h: 740 },
          { url: "https://img.example/big-cover.jpg", title: "Hades cover art", w: 620, h: 880 },
        ],
      }),
    },
    "Hades",
    { emu: false }
  );
  assert.deepEqual(urls, ["https://img.example/big-cover.jpg"]);
  assert.equal(limits, ART_CONSTRAINTS.cover);
});

test("emuWebCovers reports whether the client-side search actually ran", async () => {
  const failing = await emuWebCovers({ searchWebArtwork: async () => { throw new Error("offline"); } }, "Pokemon X");
  assert.deepEqual(failing, { urls: [], searched: false, limits: null });
  const absent = await emuWebCovers({}, "Pokemon X");
  assert.deepEqual(absent, { urls: [], searched: false, limits: null });
  const empty = await emuWebCovers({ searchWebArtwork: async () => ({ results: [] }) }, "Pokemon X");
  assert.equal(empty.searched, true);
  assert.deepEqual(empty.urls, []);
  assert.equal(empty.limits, ART_CONSTRAINTS.webCover);
});

test("emulation web fallback stamps webArtAt only when the image search actually ran", async () => {
  const now = Date.now();
  const rom = {
    id: "rom-w",
    name: "Pokemon X",
    source: "ROM scan",
    platform: { name: "Nintendo 3DS" },
    imported: { source: "rom:3ds", externalId: "/roms/3ds/games/pokemon x/pokemon x.3ds" },
    media: {},
    categories: [],
  };
  const api = {
    list: async () => [rom],
    get: async () => rom,
    update: async () => {},
    artworkFromUrl: async () => {
      throw new Error("404");
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 403, text: async () => "", json: async () => null });
  const cases = [
    [async () => { throw new Error("offline"); }, undefined],
    [async () => ({ results: [] }), now],
  ];
  try {
    for (const [searchWebArtwork, expected] of cases) {
      const store = new Map();
      globalThis.localStorage = {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
      };
      try {
        await runMetadataEnrichment({ api, services: { searchWebArtwork }, now, onChange: null });
        const mark = JSON.parse(store.get("msp:enrichMarks:v1") || "{}")["rom-w"];
        assert.equal(mark.webArtAt, expected);
      } finally {
        delete globalThis.localStorage;
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchArtworkForKind falls back to the web search for a non-Steam cover with PC geometry", async () => {
  const calls = [];
  const api = {
    artworkFromUrl: async (_id, _kind, url, limits) => {
      calls.push({ url, limits });
    },
  };
  const services = {
    searchWebArtwork: async () => ({
      results: [{ url: "https://img.example/hades-cover.jpg", title: "Hades cover art", w: 600, h: 900 }],
    }),
  };
  const game = { id: "g-web", name: "Hades", source: "Custom", media: {} };
  const url = await fetchArtworkForKind({ api, services, game, kind: "cover", ign: null, appid: "", title: "Hades" });
  assert.equal(url, "https://img.example/hades-cover.jpg");
  assert.equal(calls.at(-1).limits, ART_CONSTRAINTS.cover, "PC covers keep the 2:3 download gate");
});

test("the non-Steam web fallback rejects console-box results", async () => {
  const calls = [];
  const api = {
    artworkFromUrl: async (_id, _kind, url) => {
      calls.push(url);
    },
  };
  const services = {
    searchWebArtwork: async () => ({
      results: [{ url: "https://img.example/hades-switch-cover.jpg", title: "Hades Nintendo Switch cover art", w: 600, h: 900 }],
    }),
  };
  const game = { id: "g-web2", name: "Hades", media: {} };
  const url = await fetchArtworkForKind({ api, services, game, kind: "cover", ign: null, appid: "", title: "Hades" });
  assert.equal(url, "");
  assert.deepEqual(calls, []);
});

test("the artwork setting turns the automatic web search off", async () => {
  const now = Date.now();
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  let searches = 0;
  const game = { id: "g-off", name: "Hollow Knight", source: "Custom", media: {}, categories: [] };
  const api = { list: async () => [game], get: async () => game, update: async () => {} };
  const services = {
    searchWebArtwork: async () => {
      searches += 1;
      return { results: [] };
    },
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
    searchGames: async () => [],
  };
  globalThis.window = { electron: { getSettings: async () => ({ mspAutoWebArt: false }) } };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
    assert.equal(searches, 0, "setting off: no image search at all");
  } finally {
    delete globalThis.window;
    delete globalThis.localStorage;
  }
});

test("one enrichment run spends at most WEB_ART_SEARCH_CAP web searches", async () => {
  const now = Date.now();
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const games = Array.from({ length: 20 }, (_, i) => ({
    id: `g-cap-${i}`,
    name: `Cap Game ${i}`,
    source: "Custom",
    media: {},
    categories: [],
  }));
  const byId = new Map(games.map(g => [g.id, g]));
  let searches = 0;
  const api = { list: async () => games, get: async id => byId.get(id), update: async () => {} };
  const services = {
    searchWebArtwork: async () => {
      searches += 1;
      return { results: [] };
    },
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
    searchGames: async () => [],
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
  } finally {
    delete globalThis.localStorage;
  }
  assert.equal(searches, WEB_ART_SEARCH_CAP, "the per-run search budget holds");
});

test("aboutNeeded only asks Steam-appid games that lack the stored about HTML", () => {
  const steam = { id: "g1", name: "Deadlock", imported: { source: "steam", externalId: "1422450" }, media: {} };
  assert.equal(aboutNeeded(steam, null), true);
  assert.equal(aboutNeeded(steam, { aboutV: ABOUT_POLICY_VERSION }), false);
  assert.equal(aboutNeeded({ ...steam, manual: { fields: { description: true } } }, null), false);
  assert.equal(aboutNeeded({ ...steam, links: [] , imported: null }, null), false, "no appid, no about");
  assert.equal(aboutNeeded({ ...steam, imported: { source: "rom:ps1", externalId: "x" } }, null), false);
});

test("buildEnrichment stores the Steam about HTML as the description once", () => {
  const game = { id: "g2", name: "Deadlock", description: "Short Steam blurb.", media: {}, links: [], genres: [], tags: [] };
  const detail = { aboutHtml: "<p>Long <strong>about</strong> text with <img src=\"https://cdn.example/x.png\">.</p>" };
  const { patch } = buildEnrichment(game, { detail }, null);
  assert.equal(patch.description, detail.aboutHtml);
  // the policy is stamped: the about text no longer replaces an automation-written description
  const auto = { ...game, description: "IGN blurb" };
  const stamped = buildEnrichment(auto, { detail }, { aboutV: ABOUT_POLICY_VERSION, applied: { description: "IGN blurb" } });
  assert.equal(stamped.patch.description, undefined);
  // an owner-written description is never replaced, even before the policy is stamped
  const chosen = { ...game, description: "My own words", manual: { fields: { description: true } } };
  assert.equal(buildEnrichment(chosen, { detail }, null).patch.description, undefined);
  // a blank description can still be filled after the policy is stamped
  const blank = { ...game, description: "" };
  assert.equal(buildEnrichment(blank, { detail }, { aboutV: ABOUT_POLICY_VERSION }).patch.description, detail.aboutHtml);
});

test("buildEnrichment prefers the about HTML over the IGN blurb for Steam games", () => {
  const game = { id: "g3", name: "Deadlock", description: "", media: {}, links: [], genres: [], tags: [] };
  const ign = { description: "IGN blurb", genres: ["Shooter"] };
  const detail = { aboutHtml: "<p>Store about</p>" };
  const { patch } = buildEnrichment(game, { ign, detail }, null);
  assert.equal(patch.description, "<p>Store about</p>");
});

test("runMetadataEnrichment stores the Steam about HTML as the description", async () => {
  const now = Date.now();
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const game = {
    id: "g-about",
    name: "Deadlock",
    description: "Short Steam blurb.",
    source: "Steam",
    imported: { source: "steam", externalId: "1422450" },
    media: { cover: "cover.png", background: "background.png", icon: "icon.png" },
    genres: [{ id: 1, name: "Shooter" }],
    tags: [],
    categories: [],
    links: [],
  };
  // an up-to-date mark: the only reason this game is pending is the missing about HTML
  store.set(ENRICH_MARKS_KEY, JSON.stringify({ [game.id]: { name: game.name, at: now, artV: ARTWORK_POLICY_VERSION } }));
  const patches = [];
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async (_id, patch) => {
      patches.push(patch);
    },
  };
  let aboutFetched = 0;
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
    searchGames: async () => [],
    getGame: async () => {
      aboutFetched += 1;
      return { data: { aboutHtml: "<p>Store about text</p>" } };
    },
    searchWebArtwork: async () => ({ results: [] }),
    getEpicGame: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
    const marks = JSON.parse(store.get(ENRICH_MARKS_KEY));
    assert.equal(aboutFetched, 1, "the store detail is fetched once");
    assert.ok(
      patches.some(patch => patch.description === "<p>Store about text</p>"),
      "the about HTML is saved as the description"
    );
    assert.equal(marks[game.id].aboutV, ABOUT_POLICY_VERSION, "the about policy is marked done");
    // second pass: nothing left to do for the about step
    await runMetadataEnrichment({ api, services, now, onChange: null });
    assert.equal(aboutFetched, 1, "the about text is not fetched again");
  } finally {
    delete globalThis.localStorage;
  }
});

test("runMetadataEnrichment tries the store-detail fetch once per entry", async () => {
  const now = Date.now();
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const game = {
    id: "g-about-fail",
    name: "Offline Game",
    description: "Short blurb.",
    source: "Steam",
    imported: { source: "steam", externalId: "1422451" },
    media: { cover: "cover.png", background: "background.png", icon: "icon.png" },
    genres: [{ id: 1, name: "Shooter" }],
    tags: [],
    categories: [],
    links: [],
  };
  store.set(ENRICH_MARKS_KEY, JSON.stringify({ [game.id]: { name: game.name, at: now, artV: ARTWORK_POLICY_VERSION } }));
  const api = { list: async () => [game], get: async () => game, update: async () => {} };
  let attempts = 0;
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
    searchGames: async () => [],
    getGame: async () => {
      attempts += 1;
      throw new Error("network down");
    },
    searchWebArtwork: async () => ({ results: [] }),
    getEpicGame: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
    assert.equal(attempts, 1, "one attempt per pass");
    const marks = JSON.parse(store.get(ENRICH_MARKS_KEY));
    assert.equal(marks[game.id].aboutTriedAt, now, "the failed attempt is stamped");
    assert.equal(marks[game.id].aboutV, undefined, "the policy stays open (refresh metadata keeps using it)");
    // one attempt per entry: a later launch never re-asks the store for this game's about HTML
    await runMetadataEnrichment({ api, services, now: now + 60 * 1000, onChange: null });
    await runMetadataEnrichment({ api, services, now: now + ENRICH_RETRY_MS + 1000, onChange: null });
    await runMetadataEnrichment({ api, services, now: now + 400 * 24 * 3600 * 1000, onChange: null });
    assert.equal(attempts, 1, "a stamped aboutTriedAt is final");
  } finally {
    delete globalThis.localStorage;
  }
});

test("runMetadataEnrichment walks past the first batch and drains the whole library", async () => {
  const store = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  try {
    const total = ENRICH_BATCH_LIMIT + 70;
    const games = Array.from({ length: total }, (_, index) => ({
      id: `bulk-${index}`,
      name: `Bulk Game ${index}`,
      source: "Steam",
      description: "",
      genres: [],
      tags: [],
      version: "",
      links: [],
      categories: [],
      media: { cover: "c.jpg", background: "b.jpg", icon: "i.jpg" },
      imported: { source: "steam", externalId: String(900000 + index) },
    }));
    const searched = new Set();
    const api = {
      list: async () => games,
      get: async id => games.find(game => game.id === id),
      update: async () => {},
      artworkInfo: async (_id, kind) =>
        kind === "background"
          ? { kind, width: 1438, height: 810 }
          : kind === "cover"
            ? { kind, width: 600, height: 900 }
            : { kind, width: 512, height: 512 },
      artworkFromUrl: async () => {
        throw new Error("no network in this test");
      },
    };
    const services = {
      searchIgn: async title => {
        searched.add(title);
        return [];
      },
      getIgnGame: async () => ({ data: {} }),
      getHowToPlay: async () => ({ matched: false }),
      getGame: async () => ({ data: null }),
    };
    const first = await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
    assert.equal(first.pending, ENRICH_BATCH_LIMIT, "first pass processes one full batch");
    assert.equal(searched.size, ENRICH_BATCH_LIMIT);
    const second = await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
    assert.equal(second.pending, 70, "second pass picks up the games past the first batch");
    const third = await runMetadataEnrichment({ api, services, now: Date.now(), onChange: null });
    assert.equal(third.pending, 0, "the backlog drains");
    assert.equal(searched.size, total, "every game was looked at once");
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test("verifiedHowToPlay rejects an appid that resolves to a different Steam game and retries by name", async () => {
  const { verifiedHowToPlay, buildEnrichment } = await import("../src/shell/enrich.mjs");
  const calls = [];
  const services = {
    getHowToPlay: async (name, appid) => {
      calls.push([name, appid]);
      if (appid === "1934680") return { matched: true, appid: 1934680, name: "Age of Mythology: Retold" };
      return { matched: true, appid: 2198150, name: "Tiny Glade", genres: ["Casual"], tags: ["Building"] };
    },
  };
  const res = await verifiedHowToPlay(services, "Tiny Glade", "Tiny Glade", "1934680");
  assert.equal(res.rejected, true, "wrong appid is flagged");
  assert.equal(res.howto.name, "Tiny Glade");
  assert.equal(res.howto.appid, 2198150, "retry by name resolves the real appid");
  assert.deepEqual(calls.map(call => call[1]), ["1934680", undefined], "second lookup has no appid");
  const built = buildEnrichment(
    { name: "Tiny Glade", links: [], categories: [], genres: [], tags: [] },
    { ign: { name: "Tiny Glade", steamAppId: "1934680" }, howto: null },
    null
  );
  assert.ok(!(built.patch.links || []).some(l => l.url.includes("1934680")), "IGN's wrong appid is never linked");
});

test("steamNamesConflict flags wrong-game Steam names but keeps stylised correct titles", async () => {
  const { steamNamesConflict } = await import("../src/shell/enrich.mjs");
  assert.equal(steamNamesConflict("Tiny Glade", "Age of Mythology: Retold"), true);
  assert.equal(steamNamesConflict("The Farmer Was Replaced", "BOOK OF HOURS"), true);
  assert.equal(steamNamesConflict("Fraymakers", "Revita"), true);
  assert.equal(steamNamesConflict("Assassins Creed Syndicate", "Assassin's Creed® Syndicate"), false);
  assert.equal(steamNamesConflict("Call of Duty Modern Warfare 4", "Call of Duty® 4: Modern Warfare® (2007)"), false);
  assert.equal(steamNamesConflict("Grand Theft Auto V Enhanced", "Grand Theft Auto V Legacy"), false);
  assert.equal(steamNamesConflict("MiniRoyale", "Mini Royale"), false);
});

test("buildEnrichment re-derives an automatic Playable bucket from fresh vote-weighted metadata", async () => {
  const { buildEnrichment } = await import("../src/shell/enrich.mjs");
  const game = {
    name: "Resident Evil 4 Remake",
    categories: [
      { name: "Store: 📦Other📦" },
      { name: "Playable: 👤Singleplayer 🎬Story Rich🎬" },
    ],
    genres: [{ name: "Action" }],
    tags: [],
    links: [],
  };
  const howto = {
    matched: true,
    name: "Resident Evil 4",
    appid: "2050650",
    mode: "singleplayer",
    sub: "",
    genres: ["Action", "Adventure"],
    tags: ["Horror", "Action", "Survival Horror", "Third-Person Shooter", "Singleplayer", "Zombies", "Story Rich", "Survival", "Remake", "Dark", "Cinematic", "Gore", "VR", "Third Person", "Realistic", "Resource Management", "Adventure", "Action-Adventure", "Violent", "Psychological Horror"],
    tagVotes: {
      Horror: 760, Action: 711, "Survival Horror": 665, "Third-Person Shooter": 664, Singleplayer: 619, Zombies: 571,
      "Story Rich": 541, Survival: 423, Remake: 365, Dark: 358, Cinematic: 345, Gore: 319, VR: 318, "Third Person": 315,
      Realistic: 308, "Resource Management": 302, Adventure: 293, "Action-Adventure": 285, Violent: 283,
      "Psychological Horror": 269,
    },
  };
  const built = buildEnrichment(game, { howto }, null);
  assert.ok(
    (built.patch.categories || []).some(name => name === "Playable: 👤Singleplayer 👻Horror👻"),
    `stale Story Rich bucket should follow fresh tags (${JSON.stringify(built.patch.categories)})`
  );
  const manual = buildEnrichment(
    { ...game, manual: { fields: { categories: true } } },
    { howto },
    null
  );
  assert.equal(manual.patch.categories, undefined, "manual categories stay untouched");
  const noSteam = buildEnrichment(game, { ign: { name: "Resident Evil 4 Remake", genres: ["Action"] } }, null);
  assert.equal(noSteam.patch.categories, undefined, "without fresh Steam evidence the stored bucket is kept");
  const custom = buildEnrichment(
    { ...game, categories: [{ name: "Store: 📦Other📦" }, { name: "Playable: 👤Singleplayer 🎮Survival Horror🎮" }] },
    { howto },
    null
  );
  assert.equal(custom.patch.categories, undefined, "a typed custom bucket (even one sharing a word) stays untouched");
  const bucketless = buildEnrichment(
    { ...game, categories: [{ name: "Store: 📦Other📦" }, { name: "Playable: 👤Singleplayer" }] },
    { howto },
    null
  );
  assert.ok(
    (bucketless.patch.categories || []).some(name => name === "Playable: 👤Singleplayer 👻Horror👻"),
    "a bucket-less Playable row gains the derived bucket once fresh evidence arrives"
  );
});

test("auditSteamLinks repairs a wrong Steam link with the name-verified appid and drops wrong auto art", async () => {
  const { auditSteamLinks, ENRICH_MARKS_KEY } = await import("../src/shell/enrich.mjs");
  const store = {};
  try {
    globalThis.localStorage = {
      getItem: key => (key in store ? store[key] : null),
      setItem: (key, value) => {
        store[key] = String(value);
      },
      removeItem: key => {
        delete store[key];
      },
    };
    globalThis.localStorage.setItem(ENRICH_MARKS_KEY, "{}");
    const updates = [];
    const removed = [];
    const games = {
      a: {
        id: "a",
        name: "Tiny Glade",
        links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/1934680" }],
        media: { cover: "cover.jpg", icon: "icon.jpg" },
      },
      b: {
        id: "b",
        name: "Assassins Creed Syndicate",
        links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/368500" }],
        media: {},
      },
      c: {
        id: "c",
        name: "Unresolvable Entry",
        links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/999" }],
        media: {},
      },
    };
    const api = {
      list: async () => Object.values(games).map(game => ({ id: game.id, name: game.name })),
      get: async id => games[id],
      steamAppNames: async () => ({
        1934680: "Age of Mythology: Retold",
        368500: "Assassin's Creed® Syndicate",
        999: "Another Game",
      }),
      update: async (id, patch) => updates.push([id, patch]),
      removeArtwork: async (id, kind) => removed.push([id, kind]),
    };
    const services = {
      getHowToPlay: async name => {
        if (name === "Tiny Glade") {
          return { matched: true, appid: "2198150", name: "Tiny Glade" };
        }
        return { matched: false };
      },
    };
    const result = await auditSteamLinks({ api, services, now: 1000, force: true });
    assert.deepEqual(result.repaired, ["Tiny Glade"]);
    assert.ok(
      updates.some(
        ([id, patch]) =>
          id === "a" &&
          (patch.links || []).some(link => link.url.includes("/app/2198150")) &&
          !(patch.links || []).some(link => link.url.includes("/app/1934680"))
      ),
      "wrong link replaced by the verified appid"
    );
    assert.deepEqual(removed, [["a", "cover"], ["a", "icon"]], "auto art from the wrong app removed");
    assert.ok(!updates.some(([id]) => id === "b"), "stylised correct link untouched");
    assert.ok(!updates.some(([id]) => id === "c"), "unresolvable conflict left alone");
  } finally {
    delete globalThis.localStorage;
  }
});

test("buildEnrichment scores raw Steam tags even when a genre chip hides the same word", async () => {
  const { buildEnrichment } = await import("../src/shell/enrich.mjs");
  const game = { name: "Resident Evil 4 Remake", categories: [{ name: "Store: 📦Folder Scan📦" }], genres: [{ name: "Horror" }], tags: [], links: [] };
  const howto = {
    matched: true, name: "Resident Evil 4", appid: "2050650", mode: "singleplayer", sub: "",
    genres: ["Action", "Adventure"],
    tags: ["Horror", "Action", "Survival Horror", "Third-Person Shooter", "Singleplayer", "Story Rich", "Zombies", "Dark"],
    tagVotes: { Horror: 760, Action: 711, "Survival Horror": 665, "Third-Person Shooter": 664, Singleplayer: 619, "Story Rich": 541, Zombies: 571, Dark: 358 },
  };
  const built = buildEnrichment(game, { howto, ign: { name: "Resident Evil 4 Remake", genres: ["Horror"] } }, null);
  assert.ok(
    (built.patch.categories || []).includes("Playable: 👤Singleplayer 👻Horror👻"),
    `the hidden Horror tag still decides the bucket (${JSON.stringify(built.patch.categories)})`
  );
  assert.ok(!(built.patch.tags || []).some(tag => tag === "Horror"), "stored tags still drop genre duplicates");
});

test("buildEnrichment defaults an IGN-only match with thin genres to a genre-free Singleplayer row", async () => {
  const { buildEnrichment } = await import("../src/shell/enrich.mjs");
  const game = { name: "God of War III Remastered", categories: [{ name: "Store: 📦Folder Scan📦" }], genres: [], tags: [], links: [] };
  const built = buildEnrichment(game, { ign: { name: "God of War III Remastered", genres: ["Action"], features: [] } }, null);
  assert.ok(
    (built.patch.categories || []).includes("Playable: 👤Singleplayer"),
    `IGN-only thin genre metadata still produces a Singleplayer row without guessing a bucket (${JSON.stringify(built.patch.categories)})`
  );
  assert.ok(
    !(built.patch.categories || []).some(name => /Action-Adventure/.test(name)),
    "thin metadata must not manufacture an Action-Adventure card"
  );
});

test("buildEnrichment does not guess Singleplayer for a Steam howto with genres but no play-style mode", async () => {
  const { buildEnrichment } = await import("../src/shell/enrich.mjs");
  const game = { name: "Online Thing", categories: [{ name: "Store: 📦Folder Scan📦" }], genres: [], tags: [], links: [] };
  const built = buildEnrichment(
    game,
    { howto: { matched: true, name: "Online Thing", appid: "123", mode: "", sub: "", genres: ["Action"], tags: ["Action"], tagVotes: { Action: 10 } } },
    null
  );
  assert.ok(!(built.patch.categories || []).some(name => /^playable:/i.test(name)), "no guessed mode/category without play-style evidence");
  const epicAndIgn = buildEnrichment(
    game,
    {
      ign: { name: "Online Thing", genres: ["Action"], features: [] },
      epic: { matched: true, tags: ["Action"] },
    },
    null
  );
  assert.equal(epicAndIgn.mode, "", "Epic-backed IGN entry without mode evidence keeps mode unset");
  assert.ok(!(epicAndIgn.patch.categories || []).some(name => /^playable:/i.test(name)), "Epic/IGN entries without mode evidence are not guessed either");
});

test("a Steam-linked entry stays unset when the Steam lookup fails instead of defaulting Singleplayer", async () => {
  const { buildEnrichment } = await import("../src/shell/enrich.mjs");
  const game = {
    name: "Some Steam Game",
    categories: [{ name: "Store: 📦Folder Scan📦" }],
    genres: [],
    tags: [],
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/2050650" }],
  };
  const built = buildEnrichment(game, { ign: { name: "Some Steam Game", genres: ["Action"], features: [] } }, null);
  assert.equal(built.mode, "");
  assert.ok(!(built.patch.categories || []).some(name => /^playable:/i.test(name)));
});

test("buildEnrichment carries tagVotes on the patch when they changed", async () => {
  const { buildEnrichment } = await import("../src/shell/enrich.mjs");
  const game = { name: "Vote Game", categories: [{ name: "Store: 📦Folder Scan📦" }], genres: [], tags: [], links: [] };
  const votes = { Horror: 760, Action: 700 };
  const built = buildEnrichment(
    game,
    { howto: { matched: true, name: "Vote Game", appid: "123", mode: "singleplayer", sub: "", genres: ["Action"], tags: ["Horror", "Action"], tagVotes: votes } },
    null
  );
  assert.deepEqual(built.patch.tagVotes, votes);
  const same = buildEnrichment({ ...game, tagVotes: votes }, { howto: { matched: true, name: "Vote Game", appid: "123", mode: "singleplayer", sub: "", genres: ["Action"], tags: ["Horror", "Action"], tagVotes: votes } }, null);
  assert.equal(same.patch.tagVotes, undefined);
});

test("missing localStorage mark does not re-download an existing background on an already-arted game", async () => {
  const now = Date.now();
  const store = new Map(); // fresh profile / cleared localStorage: no enrichMarks at all
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const downloads = [];
  const game = {
    id: "g-fresh-marks",
    name: "Existing Art Game",
    description: "",
    developer: "",
    publisher: "",
    releaseDate: "",
    genres: [],
    tags: [],
    version: "",
    links: [], // no Steam link on pass 1 (unplannedSteamBackground path)
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async () => {},
    artworkInfo: async (_id, kind) => ({ kind, width: 1438, height: 810 }),
    steamAssets: async () => ({
      backgroundRaw: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/page_bg_raw.jpg?t=1",
      backgroundGenerated: "",
      background: "",
    }),
    artworkFromUrl: async (_id, kind, url) => {
      downloads.push({ kind, url });
      return { kind, file: `${kind}.jpg` };
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null });
    // Pass 2: a Steam link has since been attached; a fresh mark must not pin artV:0 and overwrite then either.
    game.links = [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/730" }];
    await runMetadataEnrichment({ api, services, now: now + 8 * 24 * 60 * 60 * 1000, onChange: null });
  } finally {
    delete globalThis.localStorage;
  }
  assert.deepEqual(downloads.filter(entry => entry.kind === "background"), [], "existing background is never re-downloaded just because localStorage marks are gone");
});

test("a policy-skipped artwork save stops remaining candidates and never records download failure state", async () => {
  // Unit: fetchArtworkForKind aborts all remaining candidates for the kind after the first skip.
  const iconUrls = [];
  const iconStats = {};
  const iconRes = await fetchArtworkForKind({
    api: {
      steamAssets: async () => ({ icon: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/clienticon.png" }),
      artworkFromUrl: async (_id, kind, url) => { iconUrls.push(url); return { kind, file: null, skipped: true }; },
    },
    game: { id: "g-icon-skip", name: "Icon Skip", manual: { art: {} } },
    kind: "icon",
    appid: "730",
    ign: { image: "https://assets-prd.ignimgs.com/icon.jpg" },
    epic: { artwork: { icon: "https://cdn1.unrealengine.com/icon.png" } },
    stats: iconStats,
  });
  assert.equal(iconRes, "", "skipped save returns empty result");
  assert.equal(iconUrls.length, 1, "icon fetch stops after first candidate instead of trying IGN, Steam, Epic in turn");
  assert.equal(iconStats.artSkippedManual, true, "stats flag reports the policy skip");

  // Integration: skipped background refresh preserves prior retry state and never counts a failure.
  const now = Date.now();
  const priorRetryAt = now - 3 * 60 * 60 * 1000; // outside retry backoff window but set
  const store = new Map([
    ["msp:enrichMarks:v1", JSON.stringify({
      "g-skip-bg": { name: "Skip Bg", at: now - 8 * 24 * 3600 * 1000, artV: ARTWORK_POLICY_VERSION - 1, applied: { art: {} }, artRetryAt: priorRetryAt, artRefreshFails: 2 },
    })],
  ]);
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const attempts = [];
  const game = {
    id: "g-skip-bg",
    name: "Skip Bg",
    description: "desc",
    links: [{ kind: "store", label: "Steam", url: "https://store.steampowered.com/app/730" }],
    categories: [],
    media: { background: "background.jpg", cover: "cover.jpg", icon: "icon.jpg" },
  };
  const api = {
    list: async () => [game],
    get: async () => game,
    update: async () => {},
    steamAssets: async () => ({ backgroundRaw: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/page_bg_raw.jpg?t=1", background: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/page_bg_generated_v6b.jpg?t=1" }),
    artworkFromUrl: async (_id, kind) => {
      attempts.push(kind);
      return { kind, file: null, skipped: true };
    },
  };
  const services = {
    searchIgn: async () => [],
    getIgnGame: async () => ({ data: {} }),
    getHowToPlay: async () => ({ matched: false }),
  };
  try {
    await runMetadataEnrichment({ api, services, now, onChange: null, webArtBudget: 5 });
  } finally {
    delete globalThis.localStorage;
  }
  const mark = JSON.parse(store.get("msp:enrichMarks:v1"))["g-skip-bg"];
  assert.deepEqual(attempts, ["background"], "queued background attempted once — no alternate background candidates tried after skip");
  assert.equal(mark.artRetryAt, priorRetryAt, "prior artRetryAt preserved, not overwritten or cleared");
  assert.equal(mark.artRefreshFails, 2, "prior artRefreshFails preserved");
  assert.equal(mark.artV, ARTWORK_POLICY_VERSION - 1, "artV neither pinned to 0 nor bumped by a policy skip");
  assert.equal(mark.artPending, undefined, "skipped background is not marked artPending");
});
