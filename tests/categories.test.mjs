/**
 * Dynamic category vocabulary: wizard-built category strings must parse back to the same
 * semantic labels the Playnite explorer uses, and state categories round-trip.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseCategoryLabel } = require("../electron/modules/core/library.js");
const {
  STORES,
  MODES,
  GENRES,
  buildGameCategories,
  completedCategory,
  stateCategory,
  parseStateFromCategories,
  withStateCategory,
  suggestFromMetadata,
  ABANDONED_CATEGORY,
} = await import("../src/shell/categories.mjs");

test("buildGameCategories: store + singleplayer + genre parse to explorer labels", () => {
  const cats = buildGameCategories({ store: "steam", mode: "singleplayer", genres: ["fighting"] });
  assert.deepEqual(cats, ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer 🥊Fighting🥊"]);
  assert.deepEqual(parseCategoryLabel(cats[0]), { prefix: "Store", parts: [{ icon: "🔵", text: "Steam" }] });
  assert.deepEqual(parseCategoryLabel(cats[1]), {
    prefix: "Playable",
    parts: [
      { icon: "👤", text: "Singleplayer" },
      { icon: "🥊", text: "Fighting" },
    ],
  });
});

test("buildGameCategories: multiplayer sub-mode drops the genre, local co-op keeps it", () => {
  const multi = buildGameCategories({ mode: "multiplayer", sub: "competitive", genres: ["fighting", "story"] });
  assert.deepEqual(multi, ["Playable: 👥Multiplayer 🐦Competitive🐦"], "multiplayer games are casual/competitive only");
  assert.deepEqual(parseCategoryLabel(multi[0]).parts.map(p => p.text), ["Multiplayer", "Competitive"]);
  const local = buildGameCategories({ mode: "local", sub: "coop", genres: ["puzzle"] });
  assert.deepEqual(local, ["Playable: 🤝Local 🛋️Co-op🛋️ 🧩Puzzle🧩"], "local keeps its genre bucket");
  assert.deepEqual(parseCategoryLabel(local[0]).parts.map(p => p.text), ["Local", "Co-op", "Puzzle"]);
  assert.deepEqual(buildGameCategories({}), []);
});

test("completed / abandoned state round-trips through the edit helpers", () => {
  const done = completedCategory(2025, "Q3");
  assert.equal(done, "Completed: 🏆(2025 | Q3)🏆");
  assert.deepEqual(parseStateFromCategories(["Playable: 👤Singleplayer", done]), {
    state: "completed",
    year: 2025,
    quarter: "Q3",
  });
  assert.deepEqual(parseStateFromCategories([ABANDONED_CATEGORY]), { state: "abandoned", year: new Date().getFullYear(), quarter: "Q1" });
  assert.equal(parseStateFromCategories([]).state, "playable");
  assert.equal(stateCategory({ state: "completed", year: 2026, quarter: "Q2" }), "Completed: 🏆(2026 | Q2)🏆");
  assert.equal(stateCategory({ state: "abandoned" }), ABANDONED_CATEGORY);
  assert.equal(stateCategory({ state: "playable" }), "");
  const replaced = withStateCategory(["Store: 🔵Steam🔵", "Playable: 👤Singleplayer", "Completed: 🏆(2024 | Q1)🏆"], {
    state: "completed",
    year: 2026,
    quarter: "Q2",
  });
  assert.deepEqual(replaced, ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer", "Completed: 🏆(2026 | Q2)🏆"]);
  assert.deepEqual(withStateCategory(replaced, { state: "playable" }), ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer"]);
});

test("suggestFromMetadata maps Steam metadata to wizard suggestions", () => {
  const action = suggestFromMetadata({ genres: ["Action", "Role-playing (RPG)"], features: ["Multiplayer", "Co-op"] });
  assert.ok(action.genres.includes("actionadventure"));
  // a real shooter/fighting tag picks its own family instead of the broad Action hint
  assert.deepEqual(suggestFromMetadata({ genres: ["Action", "Shooter"] }).genres, ["shooter"]);
  assert.deepEqual(suggestFromMetadata({ genres: ["Action", "Fighting"] }).genres, ["fighting"]);
  const strategy = suggestFromMetadata({ genres: ["Strategy", "Simulation"], features: ["Single-player"] });
  assert.ok(strategy.genres.includes("strategy"));
  assert.equal(strategy.mode, "singleplayer");
  const couch = suggestFromMetadata({ tags: ["Local Co-op", "Split Screen"] });
  assert.equal(couch.mode, "local");
  assert.equal(couch.sub, "coop");
  assert.deepEqual(suggestFromMetadata(null), { genres: [], mode: "", sub: "" });
  assert.ok(STORES.length >= 8 && MODES.length === 3 && GENRES.length >= 10);
});


test("genreIcon + playableCategories accept arbitrary genre names with a fallback icon", async () => {
  const { genreIcon, playableCategories } = await import("../src/shell/categories.mjs");
  assert.equal(genreIcon("Fighting"), "🥊");
  assert.equal(genreIcon("fighting"), "🥊");
  assert.equal(genreIcon("hackslash"), "⚔️");
  assert.equal(genreIcon("Action"), "🎮");
  assert.deepEqual(playableCategories({ mode: "singleplayer", genres: ["Action", "Adventure"] }), [
    "Playable: 👤Singleplayer 🎮Action🎮",
    "Playable: 👤Singleplayer 🗺️Adventure🗺️",
  ]);
  // de-duplicates case-insensitively and accepts vocab ids + names mixed
  assert.deepEqual(playableCategories({ mode: "singleplayer", genres: ["fighting", "Fighting"] }), [
    "Playable: 👤Singleplayer 🥊Fighting🥊",
  ]);
  // a multiplayer sub-mode never carries a genre bucket
  assert.deepEqual(playableCategories({ mode: "multiplayer", sub: "competitive", genres: ["fighting", "Fighting"] }), [
    "Playable: 👥Multiplayer 🐦Competitive🐦",
  ]);
});


test("smartGenreBucket picks the best single genre bucket from metadata", async () => {
  const { smartGenreBucket, smartPlayableCategory, buildSmartCategories } = await import("../src/shell/categories.mjs");
  // God of War-like metadata: Story Rich in the top tags beats the broad Action/Adventure/RPG labels
  const gow = smartGenreBucket({
    genres: ["Action", "Adventure", "RPG"],
    tags: ["Action", "Singleplayer", "Story Rich", "Adventure", "Mythology", "Combat"],
  });
  assert.equal(gow.id, "story");
  // Ragnarök-like: Story Rich at #7 plus Cinematic/Emotional still wins over Action/RPG/Hack and Slash
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Adventure", "RPG"],
      tags: ["Action", "Adventure", "Action-Adventure", "RPG", "Hack and Slash", "Mythology", "Story Rich",
        "Cinematic", "Action RPG", "Third Person", "Singleplayer", "3D", "Open World", "Atmospheric", "Fantasy", "Emotional"],
    }).id,
    "story"
  );
  // The Last of Us-like: Story Rich #1 beats Horror/Zombies/Survival tags
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Adventure"],
      tags: ["Story Rich", "Post-apocalyptic", "Zombies", "Horror", "Action-Adventure", "Singleplayer", "Shooter",
        "Third-Person Shooter", "Survival", "Third Person", "Cinematic", "Survival Horror", "Emotional", "Adventure", "Action", "Atmospheric"],
    }).id,
    "story"
  );
  // Hades-like: Story Rich is buried at #10, the roguelike tags decide
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Indie", "RPG"],
      tags: ["Action Roguelike", "Rogue-lite", "Hack and Slash", "Indie", "Mythology", "Action", "Rogue-like",
        "Singleplayer", "Great Soundtrack", "Story Rich", "Dungeon Crawler", "RPG", "Replay Value", "Isometric", "Difficult", "Hand-drawn"],
    }).id,
    "roguelike"
  );
  // Souls-like keeps its genre even with a mid-ranked Story Rich tag
  assert.equal(
    smartGenreBucket({
      genres: ["Action"],
      tags: ["Souls-like", "Dark Fantasy", "Difficult", "RPG", "Atmospheric", "Lore-Rich", "Third Person", "Exploration",
        "Story Rich", "Action RPG", "Co-op", "Great Soundtrack", "Adventure", "Action", "Multiplayer", "PvP"],
    }).id,
    "soulslike"
  );
  // bias learned from a manual override nudges a close call
  const close = { genres: ["Action"], tags: ["Combat", "Action", "Story Rich"] };
  const before = smartGenreBucket(close);
  const after = smartGenreBucket({ ...close, bias: { "story|story rich": 6 } });
  assert.ok(after.scores.story > before.scores.story);
  // Resident Evil 7-like metadata → Horror
  const re7 = smartGenreBucket({
    genres: ["Action", "Adventure"],
    tags: ["Horror", "Survival Horror", "First-Person", "Singleplayer", "VR", "Gore", "Zombies", "Atmospheric"],
  });
  assert.equal(re7.id, "horror");
  // platformer tags beat Action genre
  const celeste = smartGenreBucket({ genres: ["Action", "Adventure"], tags: ["Precision Platformer", "Platformer", "Pixel Graphics"] });
  assert.equal(celeste.id, "platformers");
  // Roguelike Deckbuilder is promoted to a broad bucket (needs BOTH roguelike and deckbuilding)
  assert.equal(smartGenreBucket({ genres: ["Strategy"], tags: ["Deckbuilding", "Roguelike Deckbuilder", "Card Game"] }).id, "roguelikedeckbuilder");
  assert.equal(smartGenreBucket({ genres: ["Strategy"], tags: ["Roguelike", "Deckbuilder", "Strategy"] }).id, "roguelikedeckbuilder");
  assert.equal(smartGenreBucket({ genres: ["Roguelike"], tags: ["Deckbuilder"] }).id, "roguelikedeckbuilder");
  assert.equal(smartGenreBucket({ genres: ["Action"], tags: ["Roguelike", "Action Roguelike", "Permadeath"] }).id, "roguelike");
  // story-rich adventure
  assert.equal(smartGenreBucket({ genres: ["Adventure"], tags: ["Story Rich", "Narrative", "Choices Matter", "Emotional"] }).id, "story");
  // nothing matches → null → mode-only category
  assert.equal(smartGenreBucket({ genres: [], tags: [] }), null);
  assert.equal(smartPlayableCategory({ mode: "singleplayer", genres: [], tags: [] }), "Playable: 👤Singleplayer");
  // Tagless Action+Adventure gets a provisional broad bucket; lone Action keeps the thin-metadata guard.
  assert.equal(
    smartPlayableCategory({ mode: "singleplayer", genres: ["Action", "Adventure"], tags: [] }),
    "Playable: 👤Singleplayer 🧭Action-Adventure🧭"
  );
  assert.equal(smartPlayableCategory({ mode: "singleplayer", genres: ["Action"], tags: [] }), "Playable: 👤Singleplayer");
  // multiplayer: casual or competitive only — genres and an override bucket are ignored
  assert.equal(
    smartPlayableCategory({ mode: "multiplayer", sub: "casual", genres: ["Action"], tags: ["Story Rich"], bucketId: "story" }),
    "Playable: 👥Multiplayer 🐉Casual🐉"
  );
  // ONE playable category + store; override bucket wins
  const cats = buildSmartCategories({ store: "steam", mode: "singleplayer", genres: ["Action", "Shooter"], tags: ["FPS", "Shooter"] });
  assert.deepEqual(cats, ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer 🎯Shooter🎯"]);
  assert.deepEqual(
    buildSmartCategories({ store: "steam", mode: "singleplayer", genres: ["Action"], tags: ["FPS"], bucketId: "story" }),
    ["Store: 🔵Steam🔵", "Playable: 👤Singleplayer 🎬Story Rich🎬"]
  );
});


test("edit-form category helpers round-trip Playable and Store categories", async () => {
  const { parsePlayableCategory, withPlayableCategory, toggleStoreCategory, storeLabelFromCategory, smartPlayableCategory } = await import("../src/shell/categories.mjs");
  assert.deepEqual(parsePlayableCategory("Playable: 👤Singleplayer 🎯Shooter🎯"), {
    mode: "singleplayer",
    sub: "",
    bucket: "shooter",
    bucketLabel: "Shooter",
  });
  assert.deepEqual(parsePlayableCategory("Playable: 👥Multiplayer 🐦Competitive🐦"), {
    mode: "multiplayer",
    sub: "competitive",
    bucket: "",
    bucketLabel: "",
  });
  assert.equal(parsePlayableCategory("Playable: 👤Singleplayer 🎮Explosives / Combat🎮").bucketLabel, "Explosives / Combat");
  assert.deepEqual(parsePlayableCategory("Playable: 🤝Local 🛋️Co-op🛋️"), {
    mode: "local",
    sub: "coop",
    bucket: "",
    bucketLabel: "",
  });
  // a user-typed genre (not one of the GENRES buckets) survives the round trip as bucketLabel
  assert.deepEqual(parsePlayableCategory("Playable: 👤Singleplayer 🎮Visual Novel🎮"), {
    mode: "singleplayer",
    sub: "",
    bucket: "",
    bucketLabel: "Visual Novel",
  });
  // custom genre becomes the Playable genre part (hub gives it its own genre collection)
  assert.equal(
    smartPlayableCategory({ mode: "singleplayer", genres: ["Visual Novel"], genreLabel: "Visual Novel" }),
    "Playable: 👤Singleplayer 🎮Visual Novel🎮"
  );
  assert.deepEqual(parseCategoryLabel("Playable: 👤Singleplayer 🎮Visual Novel🎮"), {
    prefix: "Playable",
    parts: [
      { icon: "👤", text: "Singleplayer" },
      { icon: "🎮", text: "Visual Novel" },
    ],
  });
  assert.equal(
    smartPlayableCategory({ mode: "singleplayer", genres: [], tags: ["Puzzle"], genreLabel: "Visual Novel" }),
    "Playable: 👤Singleplayer 🎮Visual Novel🎮",
    "the user-typed genre wins over the auto bucket"
  );
  assert.equal(
    smartPlayableCategory({ mode: "multiplayer", sub: "casual", genreLabel: "Visual Novel" }),
    "Playable: 👥Multiplayer 🐉Casual🐉",
    "multiplayer carries no genre"
  );
  assert.equal(
    smartPlayableCategory({ mode: "singleplayer", genres: [], tags: [], genreLabel: "" }),
    "Playable: 👤Singleplayer"
  );
  assert.equal(parsePlayableCategory("Store: 🔵Steam🔵"), null);
  assert.deepEqual(
    withPlayableCategory(["Store: 🔵Steam🔵", "Playable: 👤Singleplayer"], smartPlayableCategory({ mode: "multiplayer", sub: "casual" })),
    ["Store: 🔵Steam🔵", "Playable: 👥Multiplayer 🐉Casual🐉"]
  );
  assert.deepEqual(withPlayableCategory(["Playable: 👤Singleplayer"], ""), []);
  assert.deepEqual(toggleStoreCategory(["Playable: 👤Singleplayer"], "Store: 🔵Steam🔵"), ["Playable: 👤Singleplayer", "Store: 🔵Steam🔵"]);
  assert.deepEqual(
    toggleStoreCategory(["Store: 🔵Steam🔵", "Playable: 👤Singleplayer"], "Store: 🔵Steam🔵"),
    ["Playable: 👤Singleplayer"]
  );
  assert.equal(storeLabelFromCategory("Store: 📦Folder Scan📦"), "Folder Scan");
  assert.deepEqual(toggleStoreCategory(["Store: Steam"], "Store: 🔵Steam🔵"), [], "legacy emoji-less variant toggles off");
});

test("storeCategory accepts a custom 'Where did you get it' name for Other", async () => {
  const { storeCategory, buildSmartCategories } = await import("../src/shell/categories.mjs");
  assert.equal(storeCategory("other", "itch.io"), "Store: 📦itch.io📦");
  assert.equal(storeCategory("other"), "Store: 📦Other📦");
  assert.equal(storeCategory("steam", "ignored"), "Store: 🔵Steam🔵");
  assert.deepEqual(
    buildSmartCategories({ store: "other", storeName: "GameBounty", mode: "singleplayer", genres: ["Action"], tags: ["FPS"] }),
    ["Store: 📦GameBounty📦", "Playable: 👤Singleplayer 🎯Shooter🎯"]
  );
});

test("suggestFromMetadata weighs local / multiplayer / single-player signals instead of priority", async () => {
  // IGN lists Single-player next to Online Versus Multiplayer — versus wins, competitive sub-mode
  const brawlhalla = suggestFromMetadata({
    genres: ["Fighting"],
    features: ["Offline Versus Multiplayer", "Online Versus Multiplayer", "Cross-Platform Play"],
  });
  assert.equal(brawlhalla.mode, "multiplayer");
  assert.equal(brawlhalla.sub, "competitive");
  // a solo game with a co-op mode stays singleplayer
  const solo = suggestFromMetadata({ genres: ["Action"], features: ["Single-player", "Online Co-op"] });
  assert.equal(solo.mode, "singleplayer");
});

test("suggestFromMetadata tie-break: Single-player + Multiplayer stays singleplayer, local phrases only are local", () => {
  // both listed with no other word → singleplayer (same conservative tie as the Steam path)
  const both = suggestFromMetadata({ features: ["Single-player", "Multiplayer"] });
  assert.equal(both.mode, "singleplayer");
  // a clear multiplayer feature (online versus / multiplayer + co-op) outweighs the single vote
  const online = suggestFromMetadata({ features: ["Single-player", "Multiplayer", "Co-op"] });
  assert.equal(online.mode, "multiplayer");
  assert.equal(online.sub, "casual");
  // a solo game that merely has a co-op mode keeps singleplayer (co-op outweighs less than Multiplayer)
  assert.equal(suggestFromMetadata({ features: ["Single-player", "Online Co-op"] }).mode, "singleplayer");
  // local phrases are stripped before the multiplayer test: "Offline Versus Multiplayer" is local only
  const offline = suggestFromMetadata({ features: ["Offline Versus Multiplayer"] });
  assert.equal(offline.mode, "local");
  assert.equal(offline.sub, "coop");
  // a local game with online play tips to multiplayer
  const bothWays = suggestFromMetadata({ features: ["Local Co-op", "Online Versus Multiplayer"] });
  assert.equal(bothWays.mode, "multiplayer");
  assert.equal(bothWays.sub, "competitive");
});

test("smartGenreBucket weighs SteamSpy tag votes when the service sends tagVotes", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  // Brawlhalla's real SteamSpy tags + vote counts → Fighting, margin reported
  const votes = {
    "Free to Play": 4231, Multiplayer: 3083, Fighting: 2941, "2D Fighter": 2259, "2D Platformer": 2151, Casual: 2056,
    "Local Multiplayer": 2037, Platformer: 2019, Controller: 2012, "Co-op": 2012, "Local Co-Op": 1967, Action: 1966,
    "Online Co-Op": 1955, Fantasy: 1926, "4 Player Local": 1918, "e-sports": 1857,
  };
  const tags = Object.keys(votes);
  const brawler = smartGenreBucket({ genres: ["Action", "Indie", "Free To Play"], tags, tagVotes: votes });
  assert.equal(brawler.id, "fighting");
  assert.ok(brawler.margin > 0 && brawler.margin <= 1, "margin is the pick's lead over the runner-up");
  assert.ok(GENRES.some(g => g.label === brawler.runnerUp));
  // without votes the same input still lands on Fighting (rank curve fallback)
  assert.equal(smartGenreBucket({ genres: ["Action", "Indie", "Free To Play"], tags }).id, "fighting");
  // votes must actually change the weighting: a small tail tag does not beat a strong one
  const skewed = smartGenreBucket({
    genres: [],
    tags: ["Puzzle", "Story Rich"],
    tagVotes: { Puzzle: 100, "Story Rich": 10000 },
  });
  assert.equal(skewed.id, "story");
});

test("learning helpers: override round-trip, deduped counters, bad titles stay safe", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  try {
    const cats = await import("../src/shell/categories.mjs");
    cats.saveBucketOverride("God of War", "story");
    assert.equal(cats.readBucketOverride("  god   of WAR "), "story");
    assert.equal(cats.readBucketOverride("toString"), "");
    cats.saveBucketOverride("God of War", "");
    assert.equal(cats.readBucketOverride("God of War"), "");
    cats.saveBucketOverride("__proto__", "story"); // ignored, no prototype pollution
    assert.equal(cats.readBucketOverride("__proto__"), "");

    cats.recordBucketChoice({ genres: ["Action"], tags: ["Action", "Action"], bucket: "story" });
    const learn = cats.readBucketLearning();
    assert.equal(learn["story|action"], 1, "genre+tag duplicates count once");
    for (let i = 0; i < 10; i += 1) cats.recordBucketChoice({ tags: ["Action"], bucket: "story" });
    assert.equal(cats.readBucketLearning()["story|action"], 6, "counter capped at the scoring clamp");

    // a strong learned bias can flip a close call (Souls-like vs Hack & Slash)
    const close = { genres: ["Action"], tags: ["Souls-like", "Hack and Slash", "Character Action", "Action"] };
    const before = cats.smartGenreBucket(close);
    assert.equal(before.id, "soulslike");
    const after = cats.smartGenreBucket({ ...close, bias: { "hackslash|hack and slash": 6 } });
    assert.equal(after.id, "hackslash");
  } finally {
    delete globalThis.localStorage;
  }
});

test("buildSmartCategories accepts several stores, one Store: category each", async () => {
  const cats = await import("../src/shell/categories.mjs");
  const out = cats.buildSmartCategories({
    stores: [{ id: "steam" }, { id: "gog" }, { id: "other", name: "itch.io" }],
    mode: "singleplayer",
    genres: ["Action", "Adventure"],
    tags: ["Combat", "Action"],
  });
  const stores = out.filter(c => c.startsWith("Store:"));
  assert.equal(stores.length, 3);
  assert.ok(stores.some(c => c.includes("Steam")));
  assert.ok(stores.some(c => c.includes("GOG")));
  assert.ok(stores.some(c => c.includes("itch.io")));
  assert.ok(out.some(c => c.startsWith("Playable:")));
  // duplicate store ids collapse into one Store: category
  const deduped = cats.buildSmartCategories({ stores: [{ id: "steam" }, { id: "steam" }], mode: "singleplayer" });
  assert.equal(deduped.filter(c => c.startsWith("Store:")).length, 1);
  // legacy single-store call still works, including when an empty stores array is passed
  const legacy = cats.buildSmartCategories({ store: "steam", mode: "singleplayer", tags: ["Combat", "Action"] });
  assert.equal(legacy.filter(c => c.startsWith("Store:")).length, 1);
  const fallback = cats.buildSmartCategories({ stores: [], store: "steam", mode: "singleplayer" });
  assert.equal(fallback.filter(c => c.startsWith("Store:")).length, 1);
});

test("new built-in buckets: Music, Sports, Party, Roguelike", async () => {
  const { smartGenreBucket, smartPlayableCategory, isBuiltinGenre, autoPrimaryGenre } = await import("../src/shell/categories.mjs");
  assert.equal(smartGenreBucket({ genres: ["Music"], tags: ["Music"] }).id, "music");
  assert.equal(smartGenreBucket({ genres: ["Party"], tags: [] }).id, "party");
  assert.equal(smartGenreBucket({ genres: ["Sports"], tags: ["Football", "Soccer"] }).id, "sports");
  assert.equal(smartGenreBucket({ genres: ["Action", "Roguelike"], tags: ["Roguelike", "Roguelite"] }).id, "roguelike");
  // management/sports sims split into Simulation
  assert.equal(
    smartGenreBucket({ genres: ["Strategy", "Simulation", "Sports"], tags: ["Management", "Sports", "Football", "Simulation"] }).id,
    "simulation"
  );
  // Hades-like roguelite goes to Roguelike, not Hack & Slash
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Indie", "RPG"],
      tags: ["Action Roguelike", "Rogue-lite", "Hack and Slash", "Indie", "Mythology", "Action", "Rogue-like", "Singleplayer", "Great Soundtrack", "Story Rich"],
    }).id,
    "roguelike"
  );
  assert.equal(isBuiltinGenre("Music"), true);
  assert.equal(isBuiltinGenre("Visual Novel"), false);
  assert.equal(smartPlayableCategory({ mode: "singleplayer", genres: ["Music"], tags: [] }), "Playable: 👤Singleplayer 🎵Music🎵");
  assert.equal(autoPrimaryGenre({ genres: ["Music"], tags: [] }).label, "Music");
  assert.equal(autoPrimaryGenre({ genres: [], tags: [], customLabel: "Visual Novel" }).label, "Visual Novel");
});

test("audit-driven bucket tuning: Souls-like, horror, stealth, Sandbox, fishing", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  // Phantom Blade Zero-like: with SteamSpy votes the Souls-like tag keeps the game out of Hack & Slash
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "RPG"],
      tags: ["Action RPG", "Wuxia", "Martial Arts", "Action", "Hack and Slash", "Singleplayer", "Souls-like", "Combat"],
      tagVotes: { "Action RPG": 629, Wuxia: 602, "Martial Arts": 559, Action: 520, "Hack and Slash": 384, Singleplayer: 349, "Souls-like": 322, Combat: 302 },
    }).id,
    "soulslike"
  );
  // ROUTINE-like: buried Story Rich loses to the horror tags
  assert.equal(
    smartGenreBucket({
      genres: ["Adventure", "Indie", "Action"],
      tags: ["Singleplayer", "Sci-fi", "Psychological Horror", "Atmospheric", "Cinematic", "Dark", "Adventure", "Horror", "Story Rich"],
    }).id,
    "horror"
  );
  // Dishonored 2-like: Stealth keeps a comfortable margin over buried Story Rich
  const stealth = smartGenreBucket({
    genres: ["Adventure", "Action"],
    tags: ["Stealth", "First-Person", "Action", "Assassins", "Singleplayer", "Steampunk", "Story Rich", "Atmospheric"],
    tagVotes: {
      Stealth: 1432, "First-Person": 1055, Action: 975, Assassins: 948, Singleplayer: 886, Steampunk: 866,
      "Story Rich": 770, Atmospheric: 752, "Female Protagonist": 642, Magic: 636, Parkour: 611, Supernatural: 558,
      "Open World": 482, "Immersive Sim": 463, Adventure: 452, Exploration: 399, Gore: 371, "Great Soundtrack": 358,
      Heist: 300, "Dystopian ": 296,
    },
  });
  assert.equal(stealth.id, "stealth");
  assert.ok(stealth.margin > 0.1, `stealth margin should be comfortable (${stealth.margin})`);
  // Tiny Glade-like: cozy building sandbox lands in Sandbox, not Strategy & Management
  assert.equal(
    smartGenreBucket({
      genres: ["Casual", "Indie", "Simulation"],
      tags: ["Building", "Relaxing", "Design & Illustration", "Sandbox", "Cozy", "Casual", "Cute", "Medieval", "Indie", "Procedural Generation"],
    }).id,
    "sandbox"
  );
  // Happy Wheels-like store tags: Sandbox + Level Editor beat the broad Racing genre
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Casual", "Indie", "Racing"],
      tags: ["Gore", "Physics", "Sandbox", "Level Editor", "Dark Humor", "Indie", "Violent", "2D", "Action", "Funny"],
      tagVotes: { Gore: 149, Physics: 127, Sandbox: 124, "Level Editor": 118, "Dark Humor": 111, Indie: 110, Action: 80 },
    }).id,
    "sandbox"
  );
  // Angler-like: fishing is Simulation; a horror fishing game (DREDGE) stays Horror
  assert.equal(
    smartGenreBucket({
      genres: ["Adventure", "Simulation", "Casual", "Sports", "Hunting", "Fishing"],
      tags: ["Fishing", "Multiplayer", "Simulation", "Nature", "Open World"],
      tagVotes: { Fishing: 327, Multiplayer: 308, Simulation: 307, Nature: 305, "Open World": 304 },
    }).id,
    "simulation"
  );
  const dredge = smartGenreBucket({
    genres: ["Adventure", "Horror", "Hunting", "Fishing"],
    tags: ["Exploration", "Fishing", "Lovecraftian", "Open World", "Adventure", "Inventory Management", "Mystery", "Atmospheric", "Psychological Horror", "Singleplayer"],
    tagVotes: { Exploration: 787, Fishing: 686, Lovecraftian: 599, "Open World": 569, Adventure: 558, "Inventory Management": 512, Mystery: 510, Atmospheric: 457, "Psychological Horror": 447, Singleplayer: 436 },
  });
  assert.equal(dredge.id, "horror", "fishing tags must not steal a horror fishing game from Horror");
});


test("live library feedback: fishing/God Game → Simulation, #1 Stealth anchor", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  // How to Fish: Fishing moved from Sports to Simulation (Strong-shooter damping exempted).
  const fish = smartGenreBucket({
    genres: ["Indie", "Action", "Simulation", "Casual", "Fishing"],
    tags: ["Multiplayer", "Online Co-Op", "Co-op", "Indie", "Fishing", "Shooter", "First-Person", "Physics", "Adventure", "FPS", "Nature", "Action"],
    tagVotes: { Multiplayer: 476, "Online Co-Op": 412, "Co-op": 345, Indie: 324, Fishing: 322, Shooter: 281, "First-Person": 263, Physics: 251, Adventure: 232, FPS: 212, Nature: 192, Action: 189 },
  });
  assert.equal(fish.id, "simulation");
  assert.ok(fish.margin > 0.2, `fishing should win comfortably (${fish.margin})`);
  // SPORE-like: God Game tag anchors Simulation over Open World.
  const spore = smartGenreBucket({
    genres: ["Adventure", "Action", "Simulation", "Strategy", "Casual", "RPG"],
    tags: ["God Game", "Open World", "Sandbox", "Colony Sim", "Simulation", "Exploration", "Space", "Casual", "Science", "Cute", "Funny", "Aliens"],
    tagVotes: { "God Game": 1581, "Open World": 1539, Sandbox: 1506, "Colony Sim": 1471, Simulation: 1465, Exploration: 1459, Space: 1444, Casual: 1370, Science: 1369, Cute: 1364, Funny: 1347, Aliens: 1023 },
  });
  assert.equal(spore.id, "simulation");
  // MGS Snake Eater-like: #1 Stealth anchors Stealth over generic Action + Adventure.
  const mgs = smartGenreBucket({
    genres: ["Adventure", "Action"],
    tags: ["Stealth", "Action", "Story Rich", "Cinematic", "Cold War", "Remake", "Military", "Singleplayer", "Third-Person Shooter", "Action-Adventure", "Tactical", "Survival"],
    tagVotes: { Stealth: 312, Action: 273, "Story Rich": 253, Cinematic: 249, "Cold War": 238, Remake: 212, Military: 209, Singleplayer: 207, "Third-Person Shooter": 193, "Action-Adventure": 190, Tactical: 181, Survival: 161 },
  });
  assert.equal(mgs.id, "stealth");
  // Action-Adventure with Stealth buried at #5 does not flip to Stealth.
  const buriedStealth = smartGenreBucket({
    genres: ["Adventure", "Action"],
    tags: ["Action-Adventure", "Espionage", "Third-Person Shooter", "Singleplayer", "Stealth", "Story Rich", "Cinematic", "Combat", "Shooter", "Exploration"],
  });
  assert.equal(buriedStealth.id, "actionadventure");
  // Buried fishing tag (#10) must not drag an Open World game into Simulation.
  const buriedFishing = smartGenreBucket({
    genres: ["Adventure", "Action"],
    tags: ["Open World", "Action", "Adventure", "Exploration", "Sandbox", "Survival", "Crafting", "Third Person", "Atmospheric", "Fishing"],
  });
  assert.equal(buriedFishing.id, "openworld");
  // Buried fishing + strong shooter: the strong-shooter Simulation damping still applies.
  const buriedFishingShooter = smartGenreBucket({
    genres: ["Action", "Simulation"],
    tags: ["Shooter", "FPS", "First-Person", "Action", "Adventure", "Multiplayer", "Fishing"],
  });
  assert.notEqual(buriedFishingShooter.id, "simulation");
});

test("Signature catalog is precision-only; automatic cards are broad GENRES buckets", async () => {
  const { SIGNATURES, matchSignature, smartGenreBucket, smartPlayableCategory, autoPrimaryGenre, isSignatureLabel } = await import("../src/shell/categories.mjs");
  assert.ok(SIGNATURES.length >= 8);
  for (const sig of SIGNATURES) {
    const words = sig.label.trim().split(/\s+/).length;
    assert.ok(words >= 1 && words <= 2, `${sig.label} must be 1-2 words`);
  }
  // Signature matcher stays for smart-collection rules / manual overrides
  assert.equal(matchSignature({ genres: ["Cartoony", "Ragdoll", "Physics", "Explosives"], tags: [] }).label, "Physics Brawler");
  assert.equal(matchSignature({ genres: ["Cartoony", "Ragdoll", "Physics", "Explosives", "Party"], tags: [] }).label, "Party Brawler");
  assert.equal(matchSignature({ genres: [], tags: ["Extraction", "Shooter", "PvP"] }).label, "Extraction Shooter");
  assert.equal(matchSignature({ genres: ["Strategy"], tags: ["Roguelike", "Deckbuilder", "Strategy"] }).label, "Roguelike Deckbuilder");
  assert.equal(isSignatureLabel("Extraction Shooter"), true);
  // Automatic cards stay broad: Looter/Tactical Shooter fold back into Shooter
  assert.equal(smartGenreBucket({ genres: ["Action", "Shooter"], tags: ["Looter Shooter", "FPS", "Open World"] }).id, "shooter");
  assert.equal(smartGenreBucket({ genres: ["Action", "Shooter"], tags: ["Tactical Shooter", "FPS", "Military"] }).id, "shooter");
  assert.equal(smartGenreBucket({ genres: [], tags: ["Extraction", "Shooter", "PvP"] }).id, "shooter");
  assert.equal(smartGenreBucket({ genres: ["Tower Defense"], tags: [] }).id, "towerdefense");
  assert.equal(smartGenreBucket({ genres: [], tags: ["Metroidvania"] }).id, "metroidvania");
  assert.equal(smartGenreBucket({ genres: ["Strategy"], tags: ["Roguelike", "Deckbuilder", "Strategy"] }).id, "roguelikedeckbuilder");
  assert.equal(smartPlayableCategory({ mode: "singleplayer", genres: ["Tower Defense"], tags: [] }), "Playable: 👤Singleplayer 🏰Tower Defense🏰");
  const fallback = smartGenreBucket({ genres: [], tags: ["Racing", "Driving"] });
  assert.equal(fallback.id, "racing");
  assert.ok(!fallback.signature);
  assert.equal(autoPrimaryGenre({ genres: ["Music"], tags: [] }).label, "Music");
  assert.match(smartPlayableCategory({ mode: "singleplayer", genreLabel: "Physics Brawler" }), /Physics Brawler/);
  assert.equal(
    smartPlayableCategory({ mode: "multiplayer", sub: "competitive", genres: [], tags: ["Extraction Shooter", "FPS", "PvP"] }),
    "Playable: 👥Multiplayer 🐦Competitive🐦"
  );
  assert.equal(
    smartPlayableCategory({ mode: "multiplayer", sub: "casual", genres: ["Action"], tags: ["Story Rich"], bucketId: "story" }),
    "Playable: 👥Multiplayer 🐉Casual🐉"
  );
});

test("hardening: thin metadata guard, puzzle-platformer combo, closeCall signal", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  // Thin metadata: one generic genre must not confidently bucket (Battlefield-6-like)
  assert.equal(smartGenreBucket({ genres: ["Action"], tags: [] }), null);
  assert.equal(smartGenreBucket({ genres: ["Adventure"], tags: [] }), null);
  assert.equal(smartGenreBucket({ genres: ["Music"], tags: [] }).id, "music");
  // Puzzle-platformer leans Puzzle when Puzzle is a top tag + platformer evidence (Portal 2-like)
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Adventure"],
      tags: ["Puzzle", "Puzzle-Platformer"],
    }).id,
    "puzzle"
  );
  const result = smartGenreBucket({ genres: [], tags: ["Racing", "Driving"] });
  assert.equal(result.closeCall, false);
  assert.ok(result.margin > 0.15);
  // Close call: the raw-score runner-up had the stronger single-tag signal and wins the tie-break.
  const tie = smartGenreBucket({
    genres: ["Action", "Adventure"],
    tags: ["Adventure", "Action", "Local Co-Op", "Multiplayer", "Sci-fi", "Fantasy", "Space",
      "Co-op", "Classic", "Platformer", "Controller", "Singleplayer", "Great Soundtrack",
      "Local Multiplayer", "Action-Adventure"],
    tagVotes: { Adventure: 72, Action: 63, "Local Co-Op": 41, Multiplayer: 40, "Sci-fi": 39,
      Fantasy: 29, Space: 28, "Co-op": 25, Classic: 24, Platformer: 22, Controller: 21, Singleplayer: 18,
      "Great Soundtrack": 14, "Local Multiplayer": 10, "Action-Adventure": 5 },
  });
  assert.equal(tie.closeCall, true);
  assert.equal(tie.id, "platformers");
  assert.ok(tie.scores.actionadventure > tie.score, "tie-break winner has lower raw score but stronger top tag");
  // A genre-derived top signal counts too: Party genre (8) beats a lower-raw Strategy pile because
  // its single genre evidence is stronger; the strategy pile only wins by summing weak tags.
  const genreTie = smartGenreBucket({
    genres: ["Party"],
    tags: ["Board Game", "Tactical"],
    // Multiplayer pads the vote total (1000) so each 75-vote tag stays at strength ~1.28 and the
    // Strategy pile only edges Party 8.33 vs 8; without padding the shares cap at 2.4 and it is no
    // longer a close call.
    tagVotes: { "Board Game": 75, Tactical: 75, Multiplayer: 850 },
  });
  assert.equal(genreTie.closeCall, true);
  assert.equal(genreTie.id, "party");
  assert.ok(genreTie.scores.strategy > genreTie.score, "strategy had the higher raw score before tie-break");
});

test("hardening round 2: tail-tag noise, puzzle-platformer guard, top-3 puzzle signal", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  // A #20 joke Souls-like tag on a cooking game must not define the card (top-15 tags only).
  const cook = smartGenreBucket({
    genres: ["Casual", "Simulation", "Free To Play"],
    tags: ["Multiplayer", "Free to Play", "Co-op", "Cooking", "Simulation", "Funny", "Online Co-Op",
      "Casual", "First-Person", "3D", "VR", "Singleplayer", "Physics", "Sandbox", "Indie", "Stylized",
      "Psychological Horror", "PvE", "PvP", "Souls-like"],
  });
  assert.equal(cook.id, "party");
  // Puzzle-Platformer without a top-5 plain Puzzle tag does not flip a platformer.
  const chained = smartGenreBucket({
    genres: ["Adventure", "Casual", "Indie", "Simulation"],
    tags: ["Co-op", "Adventure", "Platformer", "Casual", "Multiplayer", "Online Co-Op",
      "Puzzle-Platformer", "Funny", "3D Platformer", "Simulation"],
  });
  assert.equal(chained.id, "platformers");
  // A top-3 plain Puzzle tag is a strong primary signal even without platformer evidence.
  const portalRtx = smartGenreBucket({
    genres: ["Action"],
    tags: ["Action", "Puzzle", "First-Person", "Singleplayer", "Beautiful", "Sci-fi", "Story Rich",
      "Realistic", "Mod", "Free to Play"],
  });
  assert.equal(portalRtx.id, "puzzle");
  // A mid/tail Puzzle tag alone (Stray-like) must not beat the Adventure/genre signal.
  const stray = smartGenreBucket({
    genres: ["Adventure", "Indie"],
    tags: ["Cats", "Adventure", "Atmospheric", "Singleplayer", "Cyberpunk", "Exploration", "Cute",
      "Robots", "Puzzle", "Beautiful", "Third Person", "Horror", "Indie", "Sci-fi", "Dystopian"],
  });
  assert.notEqual(stray.id, "puzzle");
});

test("hardening round 3: horror support gate, escape-room puzzle, tail-kept party tag", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  // Getting Over It-like joke horror tags have no atmosphere anchor → Platformer.
  const jokeHorror = smartGenreBucket({
    genres: ["Action"],
    tags: ["Psychological Horror", "Difficult", "Singleplayer", "Physics", "Philosophical", "Horror",
      "Funny", "Platformer", "Indie", "Dark Humor", "Casual", "Survival Horror", "Replay Value",
      "Adventure", "Comedy"],
  });
  assert.equal(jokeHorror.id, "platformers");
  // A genuine horror game with no atmosphere/anchor tags still scores Horror via its core tags.
  const genuine = smartGenreBucket({ genres: [], tags: ["Survival Horror", "Horror", "Action", "Singleplayer", "Indie"] });
  assert.equal(genuine.id, "horror");
  // Horror-family genre labels count as support too (e.g. Survival Horror genre + Horror/Psych tags).
  const genreHorror = smartGenreBucket({ genres: ["Survival Horror"], tags: ["Horror", "Psychological Horror", "Singleplayer"] });
  assert.equal(genreHorror.id, "horror");
  // Escape-room game with Horror tags still lands Puzzle.
  const escapeRoom = smartGenreBucket({
    genres: ["Adventure", "Casual", "Free To Play"],
    tags: ["Multiplayer", "Free to Play", "Horror", "Puzzle", "Investigation", "Adventure", "Logic",
      "Escape Room", "First-Person", "Psychological Horror", "Detective", "Casual", "Atmospheric",
      "Exploration", "Crime"],
  });
  assert.equal(escapeRoom.id, "puzzle");
  // Red Matter-like: a buried Horror tag does not suppress the top-3 Puzzle signal.
  const redMatter = smartGenreBucket({
    genres: ["Adventure", "Indie"],
    tags: ["VR", "Puzzle", "Adventure", "Sci-fi", "Exploration", "Mystery", "Atmospheric", "Story Rich",
      "Cold War", "Great Soundtrack", "Horror", "Singleplayer", "Indie", "Casual", "Walking Simulator"],
  });
  assert.equal(redMatter.id, "puzzle");
  // Among Us 3D-like: a tail Minigames tag past the top-15 cap keeps the game in Party.
  const amongUs = smartGenreBucket({
    genres: ["Casual"],
    tags: ["3D", "Casual", "Strategy", "First-Person", "Cartoon", "Funny", "Cartoony", "Colorful",
      "Horror", "Psychological", "Space", "Sci-fi", "Multiplayer", "Survival", "PvP", "Conversation",
      "Co-op", "Online Co-Op", "VR", "Minigames"],
  });
  assert.equal(amongUs.id, "party");
});

test("user-adjudicated edge cases: social hubs, MOBA/tabletop/UNO, LEGO, puzzle-platformer tags", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const b = props => smartGenreBucket(props).id;
  assert.equal(b({
    genres: ["Adventure", "Casual", "Massively Multiplayer", "Simulation", "Sports", "Free To Play"],
    tags: ["VR", "Free to Play", "Multiplayer", "Anime", "Memes", "Funny", "Massively Multiplayer",
      "First-Person", "Open World", "Early Access", "Simulation", "Casual", "Adventure", "Sandbox"],
  }), "sandbox", "VRChat-like VR hub is Sandbox, not Open World");
  assert.equal(b({
    genres: ["Action", "Casual"],
    tags: ["VR", "Multiplayer", "Psychological Horror", "First-Person", "Parkour", "Funny", "Horror",
      "3D", "3D Platformer", "Action", "Nature", "PvP", "Physics", "Casual"],
  }), "party", "Gorilla Tag-like VR playground is Party, not Platformers");
  assert.equal(b({
    genres: ["Action", "Casual", "Free To Play", "Indie", "Racing"],
    tags: ["Psychological Horror", "Multiplayer", "Free to Play", "Battle Royale", "PvP", "Action",
      "First-Person", "Parkour", "3D", "FPS", "Platformer", "Combat", "Physics", "Arcade"],
  }), "party", "Crab Game-like arcade battle royale is Party, not Shooter");
  assert.equal(b({
    genres: ["Casual"],
    tags: ["Card Game", "Multiplayer", "Tabletop", "Board Game", "Casual", "Family Friendly", "Funny",
      "Strategy", "Co-op", "Online Co-Op", "Singleplayer", "Classic", "Local Multiplayer", "Replay Value"],
  }), "party", "UNO-like fixed-deck card game is Party, not Deckbuilders");
  assert.equal(b({
    genres: ["Casual", "Indie", "RPG", "Simulation", "Strategy"],
    tags: ["Tabletop", "Board Game", "Multiplayer", "Simulation", "Sandbox", "Card Game", "VR",
      "Trading Card Game", "Moddable", "Physics", "Online Co-Op", "Strategy", "3D", "Casual"],
  }), "sandbox", "Tabletop Simulator-like engine is Sandbox, not Strategy");
  assert.equal(b({
    genres: ["Action", "Adventure", "Casual", "Indie", "Massively Multiplayer", "Racing", "RPG", "Simulation", "Strategy", "Free To Play"],
    tags: ["Open World", "Free to Play", "Multiplayer", "Singleplayer", "Action RPG", "Souls-like",
      "Character Customization", "Action-Adventure", "Adventure", "Martial Arts", "Fantasy", "Story Rich",
      "Atmospheric", "MMORPG"],
  }), "openworld", "Where Winds Meet-like open-world Action RPG is Open World, not Souls-like");
  assert.equal(b({
    genres: ["Action", "Adventure", "Casual", "Indie", "Massively Multiplayer", "RPG", "Simulation", "Strategy", "Free To Play"],
    tags: ["Free to Play", "MOBA", "Multiplayer", "Action", "Third Person", "Mythology", "Strategy",
      "MMORPG", "Team-Based", "Nostalgia", "Competitive", "Anime", "PvP", "Co-op"],
  }), "moba", "SMITE-like third-person MOBA gets its own MOBA bucket");
  assert.equal(b({
    genres: ["Action", "Adventure", "Free To Play", "Indie"],
    tags: ["Free to Play", "Action", "FPS", "Adventure", "Indie", "Singleplayer", "Multiplayer",
      "First-Person", "Gore", "Horror", "Violent", "Walking Simulator", "Shooter", "Funny"],
  }), "adventure", "Devolverland Expo-like walking simulator is Adventure, not Shooter");
  assert.equal(b({
    genres: ["Adventure"],
    tags: ["Adventure", "Action", "Local Co-Op", "Family Friendly", "Comedy", "Funny", "Co-op",
      "Classic", "Platformer", "Controller", "Singleplayer", "Multiplayer", "Open World", "Split Screen"],
  }), "actionadventure", "LEGO-style family co-op comedy adventure is Action-Adventure");
  assert.equal(b({
    genres: ["Action", "Adventure", "Casual"],
    tags: ["3D Platformer", "Adventure", "Remake", "Multiplayer", "Action", "Family Friendly", "Cartoon",
      "Casual", "Funny", "Underwater", "Singleplayer", "Co-op", "Colorful", "Comedy", "Open World"],
  }), "platformers", "SpongeBob-like family co-op platformer without Local Co-Op stays Platformers");
  assert.equal(b({
    genres: ["Action", "Adventure", "Indie"],
    tags: ["2.5D", "Puzzle Platformer", "Atmospheric", "Dark", "Horror", "Indie", "Story Rich",
      "Singleplayer", "Cinematic", "Adventure", "Multiple Endings", "Puzzle", "2D Platformer", "Platformer"],
    tagVotes: { "2.5D": 1273, "Puzzle Platformer": 1176, Atmospheric: 1167, Dark: 1147, Horror: 1126,
      Indie: 1125, "Story Rich": 1124, Singleplayer: 1115, Cinematic: 1106, Adventure: 1089,
      "Multiple Endings": 1059, Puzzle: 1055, "2D Platformer": 1052, Platformer: 1044 },
  }), "platformers", "INSIDE-like dialogue-free Puzzle Platformer is Platformers, not Story Rich");
});

test("regressions: Portal 2 puzzle tie-break, Jedi Survivor souls-like, Super Auto Pets auto-battler", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const id = props => smartGenreBucket(props).id;
  assert.equal(id({
    genres: ["Action", "Adventure"],
    tags: ["Singleplayer", "Platformer", "Puzzle", "First-Person", "Dark Humor", "Story Rich",
      "Puzzle-Platformer", "Funny", "Female Protagonist", "3D Platformer", "Co-op", "Action-Adventure",
      "Action", "FPS", "Physics", "Sci-fi"],
  }), "puzzle", "Portal 2-style top-3 Puzzle + Puzzle-Platformer stays Puzzle");
  assert.equal(id({
    genres: ["Action", "Adventure"],
    tags: ["Action", "Singleplayer", "Open World", "Souls-like", "Third Person", "Adventure", "Sci-fi",
      "Action-Adventure", "Story Rich", "Space", "Swordplay", "Exploration", "Parkour", "Combat", "RPG"],
  }), "soulslike", "Jedi Survivor-style open-world ARPG keeps Souls-like without MMORPG evidence");
  assert.equal(id({
    genres: ["Strategy", "Free To Play"],
    tags: ["Auto Battler", "Free to Play", "Strategy", "Multiplayer", "Cute", "PvP",
      "Asynchronous Multiplayer", "2D", "Casual", "Card Battler", "Colorful", "Family Friendly",
      "Card Game", "Minimalist", "Combat", "Rogue-like", "Dogs", "Turn-Based", "Horses", "Deckbuilding"],
  }), "strategy", "Super Auto Pets-style auto-battler stays Strategy, not Roguelike Deckbuilder");
});
