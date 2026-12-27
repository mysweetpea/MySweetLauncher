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
  // Hades-like: Story Rich is buried at #10, the roguelike/combat tags decide
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Indie", "RPG"],
      tags: ["Action Roguelike", "Rogue-lite", "Hack and Slash", "Indie", "Mythology", "Action", "Rogue-like",
        "Singleplayer", "Great Soundtrack", "Story Rich", "Dungeon Crawler", "RPG", "Replay Value", "Isometric", "Difficult", "Hand-drawn"],
    }).id,
    "hackslash"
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
  // deckbuilder tags
  assert.equal(smartGenreBucket({ genres: ["Strategy"], tags: ["Deckbuilding", "Roguelike Deckbuilder", "Card Game"] }).id, "deckbuilders");
  // story-rich adventure
  assert.equal(smartGenreBucket({ genres: ["Adventure"], tags: ["Story Rich", "Narrative", "Choices Matter", "Emotional"] }).id, "story");
  // nothing matches → null → mode-only category
  assert.equal(smartGenreBucket({ genres: [], tags: [] }), null);
  assert.equal(smartPlayableCategory({ mode: "singleplayer", genres: [], tags: [] }), "Playable: 👤Singleplayer");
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
    const close = { genres: ["Action"], tags: ["Souls-like", "Hack and Slash", "Action"] };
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
  // management games with a sports label stay in Strategy & Management
  assert.equal(
    smartGenreBucket({ genres: ["Strategy", "Simulation", "Sports"], tags: ["Management", "Sports", "Football", "Simulation"] }).id,
    "strategy"
  );
  // Hades-like: buried Story Rich and mid roguelike tags still lose to Hack and Slash
  assert.equal(
    smartGenreBucket({
      genres: ["Action", "Indie", "RPG"],
      tags: ["Action Roguelike", "Rogue-lite", "Hack and Slash", "Indie", "Mythology", "Action", "Rogue-like", "Singleplayer", "Great Soundtrack", "Story Rich"],
    }).id,
    "hackslash"
  );
  assert.equal(isBuiltinGenre("Music"), true);
  assert.equal(isBuiltinGenre("Visual Novel"), false);
  assert.equal(smartPlayableCategory({ mode: "singleplayer", genres: ["Music"], tags: [] }), "Playable: 👤Singleplayer 🎵Music🎵");
  assert.equal(autoPrimaryGenre({ genres: ["Music"], tags: [] }).label, "Music");
  assert.equal(autoPrimaryGenre({ genres: [], tags: [], customLabel: "Visual Novel" }).label, "Visual Novel");
});
