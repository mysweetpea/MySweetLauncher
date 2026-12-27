/**
 * Dynamic category vocabulary for the Playnite-style library.
 *
 * Categories are still the owner's Playnite-style strings ("Playable: 👤Singleplayer 🥊Fighting"),
 * but the wizard and edit form build them from structured choices (store / play mode / genres /
 * state), and library.explorer() merges categories that parse to the same label so legacy padded
 * names and newly built names land on one row.
 */

/** Stable data-testid slug shared by editor chips and their e2e selectors. */
export const chipSlug = label => String(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const STORES = [
  { id: "steam", label: "Steam", icon: "🔵" },
  { id: "epic", label: "Epic Games", icon: "🔵" },
  { id: "gog", label: "GOG", icon: "🔵" },
  { id: "xbox", label: "Xbox", icon: "🔵" },
  { id: "playstation", label: "PlayStation", icon: "🎮" },
  { id: "nintendo", label: "Nintendo", icon: "🎮" },
  { id: "ea", label: "EA", icon: "🔵" },
  { id: "ubisoft", label: "Ubisoft", icon: "🔵" },
  { id: "riot", label: "Riot Games", icon: "🔵" },
  { id: "other", label: "Other", icon: "📦" },
];

/** Common Steam-style user tags offered when adding a custom game (no metadata to pull from). */
export const TAG_SUGGESTIONS = [
  "Action", "Adventure", "RPG", "Horror", "Survival Horror", "First-Person", "Story Rich", "Open World",
  "Combat", "Platformer", "Puzzle", "Roguelike", "Strategy", "Simulation", "Racing", "Sports", "Shooter",
  "Stealth", "Sandbox", "Multiplayer", "Singleplayer", "Co-op", "Indie", "Atmospheric",
];

export const MODES = [
  { id: "singleplayer", label: "Singleplayer", icon: "👤", blurb: "One player, story or campaign." },
  {
    id: "multiplayer",
    label: "Multiplayer",
    icon: "👥",
    blurb: "Play with other people online.",
    subs: [
      { id: "casual", label: "Casual", icon: "🐉" },
      { id: "competitive", label: "Competitive", icon: "🐦" },
    ],
  },
  {
    id: "local",
    label: "Local",
    icon: "🤝",
    blurb: "Same screen with friends.",
    subs: [{ id: "coop", label: "Co-op", icon: "🛋️" }],
  },
];

export const GENRES = [
  { id: "shooter", label: "Shooter", icon: "🎯" },
  { id: "fighting", label: "Fighting", icon: "🥊" },
  { id: "soulslike", label: "Souls-like", icon: "💀" },
  { id: "hackslash", label: "Hack & Slash", icon: "⚔️" },
  { id: "actionadventure", label: "Action-Adventure", icon: "🧭" },
  { id: "rpg", label: "RPG", icon: "🧙" },
  { id: "story", label: "Story Rich", icon: "🎬" },
  { id: "strategy", label: "Strategy", icon: "♟️" },
  { id: "simulation", label: "Simulation", icon: "🧪" },
  { id: "openworld", label: "Open World", icon: "🌍" },
  { id: "platformers", label: "Platformers", icon: "🍄" },
  { id: "deckbuilders", label: "Deckbuilders", icon: "🃏" },
  { id: "puzzle", label: "Puzzle", icon: "🧩" },
  { id: "horror", label: "Horror", icon: "👻" },
  { id: "survival", label: "Survival", icon: "🏕️" },
  { id: "stealth", label: "Stealth", icon: "🥷" },
  { id: "adventure", label: "Adventure", icon: "🗺️" },
  { id: "racing", label: "Driving & Racing", icon: "🏎️" },
  { id: "pokemon", label: "Pokemon", icon: "🌀" },
  { id: "music", label: "Music", icon: "🎵" },
  { id: "sports", label: "Sports", icon: "⚽" },
  { id: "party", label: "Party", icon: "🎉" },
  { id: "roguelike", label: "Roguelike", icon: "🎲" },
  { id: "sandbox", label: "Sandbox", icon: "🧱" },
  { id: "towerdefense", label: "Tower Defense", icon: "🏰" },
  { id: "roguelikedeckbuilder", label: "Roguelike Deckbuilder", icon: "🃏" },
  { id: "metroidvania", label: "Metroidvania", icon: "🍄" },
  { id: "moba", label: "MOBA", icon: "🏟️" },
  { id: "adult", label: "Adult", icon: "🔞" },
  { id: "software", label: "Software & Tools", icon: "🛠️" },
];

const byId = (list, id) => list.find(item => item.id === id) || null;

export function storeCategory(storeId, customName = "") {
  const store = byId(STORES, storeId);
  if (!store) return "";
  const custom = storeId === "other" ? String(customName || "").trim() : "";
  const label = custom || store.label;
  if (store.icon === "📦") return `Store: 📦${label}📦`;
  if (store.icon === "🎮") return `Store: 🎮${label}🎮`;
  if (store.icon === "🏴‍☠️") return `Store: 🏴‍☠️${label}🏴‍☠️`;
  return `Store: 🔵${label}🔵`;
}

/** Icon for a genre label: the curated vocabulary's icon when known, a neutral gamepad otherwise. */
export function genreIcon(label) {
  const key = String(label || "").trim().toLowerCase();
  const def = GENRES.find(g => g.id === key || g.label.toLowerCase() === key) ||
    SIGNATURES.find(sig => sig.id === key || sig.label.toLowerCase() === key);
  return def ? def.icon : "🎮";
}

/** Is this label (or id) one of the built-in GENRES buckets? */
export function isBuiltinGenre(label) {
  const key = String(label || "").trim().toLowerCase();
  return Boolean(key) && GENRES.some(g => g.id === key || g.label.toLowerCase() === key);
}

/** Is this label (or id) a curated Signature (e.g. "Extraction Shooter")? */
export function isSignatureLabel(label) {
  const key = String(label || "").trim().toLowerCase();
  return Boolean(key) && SIGNATURES.some(sig => sig.id === key || sig.label.toLowerCase() === key);
}

/** Built-in broad bucket OR curated Signature — a label the algorithm owns and may re-derive. */
export function isKnownGenreLabel(label) {
  return isBuiltinGenre(label) || isSignatureLabel(label);
}

/**
 * The primary genre label the automatic picker resolves for a game: an explicit custom genre
 * (typed by the user) wins, otherwise the best-scoring built-in bucket, otherwise "".
 */
export function autoPrimaryGenre({ genres = [], tags = [], tagVotes = null, customLabel = "", bias = null, adultOnly = false } = {}) {
  const custom = String(customLabel || "").trim();
  if (custom) return { id: `custom:${custom}`, label: custom, icon: genreIcon(custom), custom: true };
  const bucket = smartGenreBucket({ genres, tags, tagVotes, bias, adultOnly });
  return bucket ? { id: bucket.id, label: bucket.label, icon: bucket.icon, custom: false, bucket } : null;
}

/**
 * Playable categories for a mode + genre NAMES (Steam genres, IGN genres or vocab ids/labels).
 * "Playable: 👤Singleplayer ⚔️Combat⚔️" — unknown genre names get the neutral 🎮 icon.
 */
export function playableCategories({ mode, sub, genres } = {}) {
  const m = byId(MODES, mode);
  if (!m) return [];
  const subDef = sub && m.subs ? m.subs.find(s => s.id === sub) : null;
  let base = `Playable: ${m.icon}${m.label}`;
  if (subDef) base += ` ${subDef.icon}${subDef.label}${subDef.icon}`;
  // Multiplayer is a play style, not a genre: a multiplayer game is Casual or Competitive and
  // carries no genre bucket — genres only classify singleplayer and local games.
  if (m.id === "multiplayer") return [base];
  const names = [];
  const seen = new Set();
  for (const entry of genres || []) {
    const label = byId(GENRES, entry)?.label || String(entry || "").trim();
    const key = label.toLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    names.push({ label, icon: genreIcon(label) });
  }
  if (!names.length) return [base];
  return names.map(g => `${base} ${g.icon}${g.label}${g.icon}`);
}

export function completedCategory(year, quarter) {
  const y = Number(year) || new Date().getFullYear();
  const q = ["Q1", "Q2", "Q3", "Q4"].includes(quarter) ? quarter : "Q1";
  return `Completed: 🏆(${y} | ${q})🏆`;
}

export const ABANDONED_CATEGORY = "Abandoned: 🗑️Incomplete Games🗑️";

/** Category string for a completion state; playable adds nothing (Playable: rows already exist). */
export function stateCategory({ state, year, quarter } = {}) {
  if (state === "completed") return completedCategory(year, quarter);
  if (state === "abandoned") return ABANDONED_CATEGORY;
  return "";
}

const STATE_PREFIX = /^\s*(Completed|Abandoned)\s*:/i;
const COMPLETED_RE = /\((\d{4})\s*\|\s*(Q[1-4])\)/i;

/** Read the completion state back out of a game's category names (for the edit form). */
export function parseStateFromCategories(categoryNames) {
  const names = Array.isArray(categoryNames) ? categoryNames : [];
  for (const raw of names) {
    const match = COMPLETED_RE.exec(String(raw));
    if (match) return { state: "completed", year: Number(match[1]), quarter: match[2].toUpperCase() };
  }
  if (names.some(name => /^\s*Abandoned\s*:/i.test(String(name)))) {
    return { state: "abandoned", year: new Date().getFullYear(), quarter: "Q1" };
  }
  return { state: "playable", year: new Date().getFullYear(), quarter: "Q1" };
}

/** Drop the Completed/Abandoned categories and append the one matching the chosen state. */
export function withStateCategory(categoryNames, state) {
  const kept = (Array.isArray(categoryNames) ? categoryNames : []).filter(name => !STATE_PREFIX.test(String(name)));
  const stateCat = stateCategory(state);
  return stateCat ? [...kept, stateCat] : kept;
}

const HACK_SLASH_RE = /hack\W*(?:and|&|n)?\W*slash|character action|spectacle fighter|musou/i;
const GENRE_HINTS = [
  [/shoot|\bfps\b|battle royale/i, "shooter"],
  [/fight|brawl|beat.?em|martial arts/i, "fighting"],
  [/souls/i, "soulslike"],
  [HACK_SLASH_RE, "hackslash"],
  [/strateg|tactical|management|simulat|4x|turn-based/i, "strategy"],
  [/adventure|point.?and.?click/i, "adventure"],
  [/platform/i, "platformers"],
  [/puzzle/i, "puzzle"],
  [/horror/i, "horror"],
  [/surviv/i, "survival"],
  [/racing|driving/i, "racing"],
  [/deck.?build|deckbuilding|card.?battl|card game/i, "deckbuilders"],
  [/open.?world/i, "openworld"],
  [/stealth/i, "stealth"],
  [/story|visual novel|narrative/i, "story"],
  [/pokemon|pokémon/i, "pokemon"],
  [/music|rhythm/i, "music"],
  [/sports|hunting|skateboarding|snowboarding/i, "sports"],
  [/fishing/i, "simulation"],
  [/party|mini.?games?/i, "party"],
  [/roguelike|roguelite|rogue-lite/i, "roguelike"],
  [/sandbox|building|design & illustration/i, "sandbox"],
];

/**
 * Suggest play modes + genres from discovery metadata (Steam genres/tags/features or IGN
 * genres/features). Suggestions pre-tick the wizard's checkboxes; the user decides.
 *
 * Mode is evidence, not priority: IGN lists "Single-player" next to "Online Versus Multiplayer" on
 * multiplayer games, so each signal adds a vote — local (split screen / local co-op / offline versus),
 * multiplayer (online versus / multiplayer / co-op) and singleplayer — and the heaviest wins.
 * A versus/PvP/competitive signal marks multiplayer as the competitive sub-mode.
 */
export function suggestFromMetadata(meta) {
  const meta2 = meta && typeof meta === "object" ? meta : {};
  const names = value => (Array.isArray(value) ? value : []).map(item => (typeof item === "string" ? item : (item && item.name) || ""));
  const genresIn = names(meta2.genres);
  const tagsIn = names(meta2.tags);
  const featuresIn = names(meta2.features);
  const categoriesIn = names(meta2.categories);
  const text = [...genresIn, ...tagsIn, ...featuresIn, ...categoriesIn].join(" | ");
  const genres = [];
  for (const [re, id] of GENRE_HINTS) {
    if (re.test(text) && !genres.includes(id)) genres.push(id);
  }
  // A bare "Action"/"RPG" label only suggests Action-Adventure when no specific action family matched
  // (shooter / fighting / souls-like / hack & slash) — Brawlhalla should not tick Action-Adventure.
  const family = genres.some(id => id === "shooter" || id === "fighting" || id === "soulslike" || id === "hackslash");
  if (!family && /action|role-playing|\brpg\b/i.test(text)) genres.push("actionadventure");
  let single = 0;
  let local = 0;
  let multi = 0;
  let competitive = false;
  if (/single.?player|single-player/i.test(text)) single += 1.5;
  const localRe = /local co-?op|local multiplayer|offline (?:versus )?multiplayer|offline versus|shared\/split screen|split screen|couch|party game/i;
  const isLocal = localRe.test(text);
  if (isLocal) local += 1.5;
  // local phrases also contain "co-op"/"multiplayer" — strip them before testing the multiplayer vote
  const multiText = isLocal ? text.replace(new RegExp(localRe.source, "gi"), " ") : text;
  // primary multiplayer evidence outweighs a co-op mention (a solo game with a co-op mode lists both)
  if (/online versus|online multi|multiplayer/i.test(multiText)) multi += 1.5;
  if (/online co-?op|co-?op|cooperative/i.test(multiText)) multi += 1.0;
  if (/versus|pvp|competitive|ranked|e-?sports|battle royale/i.test(text)) {
    competitive = true;
    multi += 0.5;
  }
  // Tie-break (documented): local wins ties (a split-screen game is local first), then singleplayer —
  // "Single-player + Multiplayer" with nothing else stays singleplayer, matching the Steam path where
  // a Single-player category only loses to a clear crowd-tag majority. The mode card is one click to flip.
  let mode = "";
  let sub = "";
  if (local > 0 && local >= multi && local >= single) {
    mode = "local";
    sub = "coop";
  } else if (multi > 0 && multi > single) {
    mode = "multiplayer";
    sub = competitive ? "competitive" : "casual";
  } else if (single > 0) {
    mode = "singleplayer";
  }
  return { genres, mode, sub };
}

/* ------------------------------------------------------------------ smart category algorithm (v2)
 * Each game lands in ONE Playable: category — the play mode plus the single best-matching
 * genre bucket, chosen by scoring curated buckets against the game's metadata.
 *
 * Why curated weights: Steam user tags are the strongest genre signal a game has (players tag
 * "Story Rich", "Souls-like", "Metroidvania"…), while Steam/IGN genre labels are broad containers
 * ("Action", "Adventure", "RPG") that would otherwise swamp them. So each known tag carries an
 * explicit weight per bucket, genre labels count little, and unknown tags still fall back to the
 * regex rules at a low weight (so new Steam tags keep working). Rank — SteamSpy popularity order —
 * scales evidence (#1 tag ×1.25, tail ×0.35), so a low-ranked "Story Rich" can't beat a game's real
 * identity (Hades) while a #1–#3 "Story Rich" does (God of War, The Last of Us).
 *
 * Dynamic: `bias` (bucket|token → count) lets the wizard feed back the user's own overrides, so
 * the scoring adapts to their taste over time.
 */
const BUCKET_TAGS = {
  story: {
    "story rich": 7, narrative: 7, "visual novel": 8, "interactive movie": 12, "interactive fiction": 12,
    "choices matter": 5, "multiple endings": 3, "choose your own adventure": 8, emotional: 2.5, cinematic: 2.5,
    "lore-rich": 2, drama: 5, "text-based": 8, "dating sim": 3, fmv: 6, episodic: 4, "walking simulator": 4,
  },
  shooter: {
    fps: 10, shooter: 7, sniper: 6, "first-person shooter": 10, "third-person shooter": 5, "looter shooter": 6,
    "hero shooter": 7, "arena shooter": 7, "horde shooter": 6, "boomer shooter": 8, "battle royale": 4,
    "extraction shooter": 14, extraction: 5, "shoot 'em up": 3, "twin stick shooter": 5, "top-down shooter": 7, "2d shooter": 6,
    "bullet hell": 1.5, military: 2, war: 1, "first-person": 1.5, action: 0.8,
  },
  fighting: {
    fighting: 11, "2d fighter": 11, "3d fighter": 11, "platform fighter": 11, "versus fighting": 10, "arena fighter": 10,
    brawler: 7, "beat 'em up": 6, "martial arts": 4, "spectacle fighter": 7, action: 1,
  },
  soulslike: { "souls-like": 15, soulslike: 15, "action rpg": 4 },
  hackslash: {
    "hack and slash": 10, "hack & slash": 10, "character action": 10, musou: 9, "action roguelike": 5,
    "action rpg": 2, combat: 3, action: 1.5,
  },
  actionadventure: { "action-adventure": 9, "action adventure": 9, action: 1.5 },
  rpg: {
    rpg: 6, "action rpg": 10, "strategy rpg": 9, jrpg: 10, crpg: 10, "role-playing": 8,
    "party-based rpg": 9, "turn-based rpg": 9, "dungeon crawler": 3,
  },
  strategy: {
    strategy: 2.5, "turn-based strategy": 8, "grand strategy": 9, "4x": 8, "real time strategy": 8, rts: 8,
    "auto battler": 6, "turn-based tactics": 6, tactical: 2.5, "board game": 4, "tower defense": 3,
  },
  simulation: {
    simulation: 7, "life sim": 12, "farming sim": 12, cooking: 12, management: 8,
    "resource management": 8, "city builder": 8, "colony sim": 8, automation: 6, "base-building": 4,
    building: 6, "medical sim": 12, "sports management": 8, idle: 12, clicker: 12, incremental: 12,
    physics: 2, "immersive sim": 3, cleaning: 10, "automobile sim": 12,
    fishing: 5, "god game": 10,
  },
  adult: {
    hentai: 10, nsfw: 22, "sexual content": 6, adult: 16, eroge: 18, nudity: 3, mature: 1,
  },
  software: {
    utilities: 20, software: 20, wallpaper: 20, "game development": 15, "video production": 15,
    "animation & modeling": 15, "photo editing": 15, "web publishing": 10, mod: 20,
  },
  moba: { moba: 25, "multiplayer online battle arena": 25 },
  openworld: { "open world": 8, sandbox: 3, mmorpg: 6 },
  platformers: {
    "precision platformer": 10, platformer: 10, "2d platformer": 10, "3d platformer": 10,
    "puzzle-platformer": 6, "puzzle platformer": 5,
  },
  deckbuilders: {
    deckbuilding: 18, "card battler": 12, "deck builder": 20, deckbuilder: 20,
    "trading card game": 16, tcg: 12,
  },
  puzzle: { puzzle: 6, "puzzle-platformer": 6, "puzzle platformer": 6, "escape room": 12, mystery: 5, logic: 3, "match 3": 6, trivia: 5, brain: 3, "word game": 6, "hidden object": 12, solitaire: 12, jigsaw: 12, physics: 2 },
  horror: { horror: 8, "survival horror": 8, "psychological horror": 8, zombies: 3, jumpscare: 5, lovecraftian: 4 },
  survival: {
    survival: 10, crafting: 5, "open world survival craft": 10, "base building": 4,
    hunger: 4, "survival sim": 6, zombies: 4, "post-apocalyptic": 4,
  },
  stealth: { stealth: 10, spy: 4, thief: 4 },
  adventure: { "point-and-click": 8, "point & click": 8, adventure: 2.5, "walking simulator": 6, exploration: 2 },
  racing: { racing: 9, driving: 6, motorsport: 8, automobile: 6, rally: 8, formula: 6, "racing sim": 8 },
  pokemon: { "creature collection": 8, "monster taming": 8, "creature collector": 8, pokemon: 12 },
  music: { music: 7, rhythm: 8, "rhythm game": 12, "music game": 12, musical: 5, karaoke: 8 },
  sports: {
    sports: 9, "sports game": 11, esports: 4, football: 6, "football (soccer)": 8, soccer: 6,
    basketball: 8, baseball: 8, hockey: 8, golf: 8, tennis: 8, "american football": 8,
    boxing: 6, wrestling: 6, skateboarding: 6, snowboarding: 6, volleyball: 6, cycling: 6, bikes: 6,
    bmx: 5, bowling: 4, skiing: 5, hunting: 3,
  },
  party: {
    "party game": 18, party: 12, minigames: 12, "mini games": 12, "social deduction": 8, saboteur: 5,
    "card game": 8,
  },
  sandbox: { sandbox: 8, building: 7, "design & illustration": 9, "level editor": 5 },
  roguelike: {
    roguelike: 8, roguelite: 8, "rogue-lite": 8, "rogue-like": 8, "action roguelike": 7,
    "traditional roguelike": 12, "mystery dungeon": 8,
    "roguelike deckbuilder": 2, permadeath: 4, "dungeon crawler": 3,
  },
  towerdefense: { "tower defense": 20, "tower defence": 20, "wave defense": 10 },
  roguelikedeckbuilder: {
    "roguelike deckbuilder": 20, "roguelite deckbuilder": 20, "rogue-like deckbuilder": 20,
    "roguelike deck-building": 20, "roguelike deck building": 20,
  },
  metroidvania: { metroidvania: 14, "metroidvania-like": 14, "metroidvania like": 14 },
};
const BUCKET_GENRES = {
  shooter: { shooter: 9 },
  fighting: { fighting: 10 },
  soulslike: { soulslike: 12, "souls-like": 12 },
  hackslash: { "hack and slash": 10 },
  actionadventure: { action: 1.2, adventure: 1.2, "action-adventure": 3 },
  rpg: { rpg: 8, "role-playing": 8 },
  strategy: { strategy: 5, "board game": 4 },
  simulation: { simulation: 3, fishing: 4 },
  adult: {},
  software: {
    utilities: 20, software: 15, "animation & modeling": 15, "video production": 15, "web publishing": 12,
    "photo editing": 12,
  },
  moba: {},
  openworld: {},
  platformers: { platformer: 6, platform: 6 },
  puzzle: { puzzle: 7 },
  horror: { horror: 7 },
  survival: { survival: 4 },
  stealth: { stealth: 7 },
  adventure: { adventure: 1.6, "point-and-click": 8 },
  racing: { racing: 9, driving: 6 },
  deckbuilders: { "card game": 4 },
  pokemon: { pokemon: 12 },
  music: { music: 8, rhythm: 8 },
  sports: {
    sports: 6, football: 6, soccer: 6, basketball: 6, baseball: 6, hockey: 6, golf: 6, tennis: 6,
    boxing: 5, wrestling: 5, skateboarding: 4, snowboarding: 4, hunting: 4,
  },
  party: { party: 8, minigames: 9, "mini games": 9, "social deduction": 6, saboteur: 4 },
  sandbox: { sandbox: 8 },
  roguelike: { roguelike: 6, roguelite: 6, "rogue-lite": 6, "rogue-like": 6, "action roguelike": 3, "roguelike deckbuilder": 2 },
  towerdefense: { "tower defense": 8, "tower defence": 8 },
  roguelikedeckbuilder: { "roguelike deckbuilder": 10, "roguelite deckbuilder": 10 },
  metroidvania: { metroidvania: 8 },
};

/** Fallback regexes for tags/genres that are not in the curated tables (new Steam tags keep working). */
const BUCKET_RULES = {
  shooter: [/shoot/i, /\bfps\b/i, /battle royale/i],
  fighting: [/fight/i, /brawl/i, /beat.?em/i, /martial arts/i],
  soulslike: [/souls/i],
  hackslash: [HACK_SLASH_RE],
  actionadventure: [/action.?adventure/i, /action/i],
  rpg: [/\brpg\b/i, /role.?playing/i],
  story: [/story rich/i, /narrative/i, /choices matter/i, /visual novel/i, /interactive fiction/i, /walking sim/i, /drama/i],
  strategy: [/strateg/i, /tactical/i, /turn.?based/i, /\b4x\b/i, /auto.?battler/i, /board game/i],
  simulation: [/simulat/i, /management/i, /city builder/i, /colony sim/i, /life sim/i, /farming sim/i, /cooking/i, /\bidle\b/i, /clicker/i, /incremental/i],
  adult: [/hentai/i, /\bnsfw\b/i, /sexual content/i, /\beroge\b/i],
  software: [/utilit/i, /software/i, /wallpaper/i, /game development/i, /video production/i, /animation & modeling/i, /photo editing/i, /web publishing/i, /\bmod\b/i],
  moba: [/\bmoba\b/i, /multiplayer online battle arena/i],
  openworld: [/open.?world/i, /sandbox/i],
  platformers: [/platform/i, /metroidvania/i],
  deckbuilders: [/deck.?build/i, /card game/i, /card.?battl/i],
  puzzle: [/puzzle/i, /\blogic\b/i, /brain/i, /match.?3/i, /trivia/i],
  horror: [/horror/i, /zombie/i, /creepy/i, /jumpscare/i],
  survival: [/survival/i, /crafting/i, /hunger/i],
  stealth: [/stealth/i, /assassin/i, /\bspy\b/i, /thief/i],
  adventure: [/adventure/i, /point.?and.?click/i],
  racing: [/racing/i, /driving/i, /motorsport/i, /automobile/i, /\brally\b/i, /formula/i],
  pokemon: [/pokemon|pokémon/i, /creature.?collection/i, /monster.?taming/i, /creature.?collect/i],
  music: [/^music$/i, /music\s*(?:game|based)/i, /\brhythm\b/i, /karaoke/i],
  sports: [
    /^sports?$/i,
    /sports?\s*game/i,
    /\b(football|soccer|basketball|baseball|hockey|golf|tennis|boxing|wrestling|skateboarding|snowboarding)\b/i,
  ],
  party: [/^party$/i, /party\s*game/i, /mini[- ]?games?/i, /social deduction/i, /saboteur/i],
  roguelike: [/roguelike/i, /roguelite/i, /rogue[- ]?lite/i, /rogue[- ]?like/i, /permadeath/i],
  sandbox: [/sandbox/i, /design & illustration/i],
  towerdefense: [/tower.?defen[cs]e/i],
  roguelikedeckbuilder: [/rogue.?li(?:ke|te).{0,12}deck.?build/i],
  metroidvania: [/metroidvania/i],
};
const normToken = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const KNOWN_TAGS = new Set(Object.values(BUCKET_TAGS).flatMap(map => Object.keys(map)));
const KNOWN_GENRES = new Set(Object.values(BUCKET_GENRES).flatMap(map => Object.keys(map)));

/** Rank scale: the #1 Steam tag counts 1.25×, a mid tag ~0.8×, the tail 0.35×. */
const rankFactor = (index, count) => Math.max(0.35, 1.25 - (0.9 * index) / Math.max(count - 1, 1));

// Tag-position gates (0-based indexes into the top-N tag list) for noisy / combo signals.
const TAG_CAP = 20;
// Specific tags that stay meaningful even when Steam's ordering pushes them past the cap.
const TAIL_KEEP_TAGS = new Set([
  "minigames", "mini games", "social deduction", "party game", "escape room",
  "tower defense", "metroidvania", "roguelike deckbuilder",
  "roguelike", "rogue-like", "roguelite", "rogue-lite",
  "deckbuilding", "deck building", "deckbuilder", "deck builder", "card battler",
]);
const SOULS_TAIL_FROM = 7; // inclusive: from the 8th tag on, Souls-like is tail (trusted as top-7)
const PUZZLE_TAIL_FROM = 8; // inclusive: from the 9th tag on, plain Puzzle is tail (scores as top-8)
const PUZZLE_TOP = 3; // top-3 plain Puzzle gets a primary-signal bonus
const PUZZLE_COMBO_MAX_IDX = 4; // plain Puzzle in top 4 + platformer evidence → combo
const PUZZLE_COMBO_BONUS = 6;
const SURVIVAL_TAIL_FROM = 9; // inclusive: from the 10th tag on, plain Survival is tail
const SPORTS_TAIL_FROM = 8; // inclusive: from the 9th tag on, plain Sports is tail
const PLATFORMER_TAIL_FROM = 10; // inclusive: from the 11th tag on, 3D Platformer is too noisy
// Joke "psychological horror" tags need one real atmosphere/theme anchor to count.
const HORROR_SUPPORT = new Set([
  "atmospheric", "dark", "gore", "zombies", "lovecraftian", "jumpscare", "thriller", "suspense", "cinematic",
  "post-apocalyptic", "escape room", "investigation",
]);
const CLOSE_TIEBREAK_MARGIN = 0.1; // only swap very close calls; wider closeCall flag stays 0.15
const PUZZLE_TOP_BONUS = 8;

function biasBoost(bias, bucketId, token) {
  if (!bias) return 0;
  const raw = Number(bias[`${bucketId}|${token}`]) || 0;
  return Math.min(Math.max(raw, 0), 6) * 1.5;
}

/**
 * Evidence strength of one tag: when the service sends SteamSpy vote counts (`tagVotes`), the tag's
 * share of all votes (5% of votes = x0.85, capped 2.4 / 0.35) — a crowd-agreed tag outweighs a
 * tail tag by popularity, not just by position. Without votes it falls back to the rank curve.
 */
function tagStrength(token, index, count, votes) {
  if (!votes) return rankFactor(index, count);
  const mine = votes.get(token);
  if (!mine) return rankFactor(index, count); // not in the vote map (custom / older tag): position curve
  return Math.min(2.4, Math.max(0.35, (mine / votes.total) * 17));
}

/* ---- Signatures: curated 1-2 word subgenres derived from facet combinations ------------- */
// Precision layer only: used by smart-collection "Signature is" rules and explicit user overrides;
// automatic Library cards are the broad GENRES buckets above.
const FACET_TERMS = {
  extraction: ["extraction", "extraction shooter", "loot extraction", "pvpve", "tarkov", "tarkov like", "escape from tarkov", "extraction based"],
  shooter: ["shooter", "fps", "first person shooter", "third person shooter", "tps", "top down shooter", "twin stick shooter", "arena shooter", "gunplay", "shoot em up", "extraction shooter", "hero shooter", "looter shooter", "tactical shooter"],
  tactical: ["tactical", "tactics", "tactical shooter", "tactical fps", "turn based tactical", "tactical rpg"],
  hero: ["hero", "heroes", "hero shooter", "superhero", "superheroes", "hero based"],
  loot: ["loot", "looter", "looter shooter", "loot based", "loot driven", "looting"],
  roguelike: ["roguelike", "roguelite", "rogue lite", "rogue like", "action roguelike", "action rogue-like", "roguelike deckbuilder", "rogue-like deckbuilder", "roguelite deckbuilder", "permadeath", "dungeon crawler"],
  deckbuilder: ["deckbuilder", "deck builder", "deckbuilding", "deck building", "deck build", "card battler", "card game", "card based", "roguelike deckbuilder", "roguelike deck building", "roguelite deckbuilder"],
  physics: ["physics", "ragdoll", "ragdoll physics", "destruction", "gravity"],
  brawler: ["brawler", "brawling", "beat em up", "beat em ups", "melee", "explosives", "explosive", "explosion", "explosions", "fighting", "2d fighter", "3d fighter", "arena fighter"],
  party: ["party", "party game", "party games", "minigame", "minigames", "mini games", "social deduction"],
  horror: ["horror", "survival horror", "psychological horror", "zombies", "zombie", "creepy", "jumpscare"],
  survival: ["survival", "crafting", "open world survival craft", "base building", "hunger", "survival sim"],
  story: ["story rich", "narrative", "choices matter", "emotional", "story", "drama"],
  action: ["action", "hack and slash", "hack n slash", "action adventure"],
  rpg: ["rpg", "role playing", "role playing game", "jrpg", "crpg", "action rpg"],
  soulslike: ["souls like", "soulslike", "souls", "soulsborne"],
  metroidvania: ["metroidvania", "metroidvania like"],
  battleroyale: ["battle royale", "battle royale game"],
  towerdefense: ["tower defense", "tower defence"],
};

/** Curated Signature cards. Labels are 1-2 words, canonical, and never raw input concatenations. */
export const SIGNATURES = [
  { id: "extraction-shooter", label: "Extraction Shooter", icon: "🎯", priority: 100, requires: ["extraction", "shooter"], boosts: ["tactical", "loot", "survival"], avoid: ["deckbuilder", "turn based", "card game", "visual novel"] },
  { id: "battle-royale", label: "Battle Royale", icon: "🎯", priority: 97, requires: ["battleroyale"], avoid: ["deckbuilder", "visual novel"] },
  { id: "roguelike-deckbuilder", label: "Roguelike Deckbuilder", icon: "🃏", priority: 96, requires: ["roguelike", "deckbuilder"], avoid: ["visual novel"] },
  { id: "soulslike", label: "Souls-like", icon: "💀", priority: 95, requires: ["soulslike"] },
  { id: "hero-shooter", label: "Hero Shooter", icon: "🦸", priority: 94, requires: ["hero", "shooter"], boosts: ["tactical"], avoid: ["extraction", "deckbuilder"] },
  { id: "looter-shooter", label: "Looter Shooter", icon: "🎯", priority: 92, requires: ["loot", "shooter"], boosts: ["rpg"], avoid: ["extraction", "deckbuilder"] },
  { id: "metroidvania", label: "Metroidvania", icon: "🍄", priority: 91, requires: ["metroidvania"] },
  { id: "tactical-shooter", label: "Tactical Shooter", icon: "🎯", priority: 84, requires: ["tactical", "shooter"], avoid: ["extraction", "deckbuilder"] },
  { id: "party-brawler", label: "Party Brawler", icon: "🎉", priority: 76, requires: ["party", "brawler"], mins: { brawler: 2 } },
  { id: "physics-brawler", label: "Physics Brawler", icon: "🥊", priority: 74, requires: ["physics", "brawler"] },
  { id: "tower-defense", label: "Tower Defense", icon: "🏰", priority: 60, requires: ["towerdefense"] },
];

const stemWord = word => {
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.endsWith("ss") || w.endsWith("ics") || w.endsWith("us")) return w;
  if (w.endsWith("ing") && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith("ed") && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith("es") && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith("s")) w = w.slice(0, -1);
  return w;
};

const tokenizeLabel = value => {
  const text = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return text ? text.split(/\s+/).map(stemWord) : [];
};

const FACETS = Object.fromEntries(
  Object.entries(FACET_TERMS).map(([name, terms]) => [name, terms.map(tokenizeLabel).filter(tokens => tokens.length)])
);

const phraseInTokens = (tokens, phrase) => {
  if (!phrase.length || phrase.length > tokens.length) return false;
  for (let i = 0; i <= tokens.length - phrase.length; i += 1) {
    let ok = true;
    for (let j = 0; j < phrase.length; j += 1) {
      if (tokens[i + j] !== phrase[j]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
};

function signatureSources(genres, tags, tagVotes) {
  let votes = null;
  if (tagVotes && typeof tagVotes === "object") {
    const byToken = new Map();
    let total = 0;
    for (const [name, value] of Object.entries(tagVotes)) {
      const count = Number(value) || 0;
      if (count <= 0) continue;
      const key = tokenizeLabel(name).join(" ");
      if (!key) continue;
      byToken.set(key, count);
      total += count;
    }
    if (total > 0) votes = { total, get: key => byToken.get(key) || 0 };
  }
  const sources = [];
  for (const raw of genres || []) {
    const tokens = tokenizeLabel(raw);
    if (tokens.length) sources.push({ raw: String(raw), tokens, weight: 5 });
  }
  const tagList = (tags || []).map(normToken).filter(Boolean);
  tagList.forEach((raw, index) => {
    const tokens = tokenizeLabel(raw);
    if (!tokens.length) return;
    const key = tokens.join(" ");
    // Signature evidence is order-independent: vote share when the service sent tagVotes, else a
    // flat weight (stored tags come back alphabetical from getGame, so position is meaningless).
    const strength = votes && votes.get(key) ? Math.min(2.4, Math.max(0.35, (votes.get(key) / votes.total) * 17)) : 1;
    sources.push({ raw, tokens, weight: 5 * strength });
  });
  return sources;
}

const facetScore = (sources, facet) => {
  const terms = FACETS[facet] || [];
  let score = 0;
  for (const source of sources) {
    if (terms.some(term => term.length === source.tokens.length && term.every((word, index) => word === source.tokens[index]))) {
      score += source.weight;
    }
  }
  return score;
};

/**
 * Match curated Signature subgenres from the facets present in genres + tags.
 * Priority picks the most specific concept when several match (e.g. Extraction beats Tactical);
 * scores/boosts order close calls. Returns null when nothing confidently matches.
 */
export function matchSignature({ genres = [], tags = [], tagVotes = null } = {}) {
  const sources = signatureSources(genres, tags, tagVotes);
  if (!sources.length) return null;
  const MIN_FACET = 4;
  const candidates = [];
  SIGNATURES.forEach((sig, order) => {
    if ((sig.avoid || []).some(term => {
      const phrase = tokenizeLabel(term);
      return phrase.length && sources.some(source => phraseInTokens(source.tokens, phrase));
    })) return;
    let total = 0;
    const facets = {};
    for (const facet of sig.requires || []) {
      const score = facetScore(sources, facet);
      facets[facet] = Math.round(score * 100) / 100;
      if (score < ((sig.mins && sig.mins[facet]) || MIN_FACET)) return;
      total += score;
    }
    let boost = 0;
    for (const facet of sig.boosts || []) boost += Math.min(facetScore(sources, facet), 10) * 0.35;
    candidates.push({ sig, total: total + boost, order, facets });
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.sig.priority - a.sig.priority || b.total - a.total || a.order - b.order);
  const best = candidates[0];
  const score = Math.round(best.total * 100) / 100;
  return {
    id: best.sig.id,
    label: best.sig.label,
    icon: best.sig.icon,
    score,
    scores: best.facets || {},
    runnerUp: "",
    margin: 1,
    signature: true,
  };
}

/**
 * Pick the single best genre bucket for a game from its metadata.
 * returns { id, label, icon, score, scores, runnerUp, margin } or null when nothing matches.
 * `margin` (0..1) is how far the runner-up is from the pick — small margins are genuine close calls.
 */
export function smartGenreBucket({ genres = [], tags = [], tagVotes = null, bias = null, adultOnly = false } = {}) {
  // Automatic Library cards stay broad (GENRES only). Curated Signatures are derived separately
  // by matchSignature() for smart collections and explicit user overrides.
  const scores = {};
  const topEvidence = {};
  const TOP_EVIDENCE_IGNORE = new Set(["action", "adventure"]);
  for (const bucket of GENRES) {
    scores[bucket.id] = 0;
    topEvidence[bucket.id] = 0;
  }

  // SteamSpy vote counts (name -> votes) → normalised share lookup when present
  let votes = null;
  if (tagVotes && typeof tagVotes === "object") {
    const byToken = new Map();
    let total = 0;
    for (const [name, value] of Object.entries(tagVotes)) {
      const count = Number(value) || 0;
      if (count <= 0) continue;
      byToken.set(normToken(name), count);
      total += count;
    }
    if (total > 0) votes = { total, get: token => byToken.get(token) || 0 };
  }

  // genre labels (Steam / IGN): curated low weights, regex fallback for unknown ones.
  // Apps that check 6-10 store genres (shovelware, launcher bundles) get their genre-label
  // contribution diluted so a spam-checked Racing/Sports label cannot outvote real tags.
  const genreList = (genres || []).map(normToken).filter(Boolean);
  const genreCount = genreList.length;
  const genreScale = genreCount <= 3 ? 1 : Math.max(0.2, 3 / genreCount);
  for (const raw of genres || []) {
    const token = normToken(raw);
    if (!token) continue;
    for (const bucket of GENRES) {
      const genreMap = BUCKET_GENRES[bucket.id] || {};
      const curated = Object.hasOwn(genreMap, token) ? genreMap[token] : undefined;
      let contribution = 0;
      if (curated !== undefined) {
        contribution = curated * genreScale;
      } else if (!KNOWN_GENRES.has(token) && (BUCKET_RULES[bucket.id] || []).some(rule => rule.test(token))) {
        contribution = 1.0 * genreScale;
      }
      contribution += biasBoost(bias, bucket.id, token);
      if (contribution > 0) {
        scores[bucket.id] += contribution;
        if (!TOP_EVIDENCE_IGNORE.has(token) && contribution > topEvidence[bucket.id]) topEvidence[bucket.id] = contribution;
      }
    }
  }

  // Steam user tags: curated weights × popularity strength, regex fallback at low weight for unknown tags
  // Only the top 15 user tags carry signal; Steam's tail is noisy (joke tags like a #20
  // "Souls-like" on a cooking game must not define a card). A few unambiguous tags are kept
  // even when Steam sorts them lower (e.g. Among Us 3D has Minigames at #20).
  const allTags = (tags || []).map(normToken).filter(Boolean);
  const tagList = [...allTags.slice(0, TAG_CAP), ...allTags.slice(TAG_CAP).filter(token => TAIL_KEEP_TAGS.has(token))];
  const tagIndex = token => tagList.indexOf(token);
  const vrIdx = tagIndex("vr");
  const vrMultiplayer = vrIdx >= 0 && vrIdx < 5 && tagList.includes("multiplayer");
  const socialHub = vrMultiplayer && !tagList.includes("fps") && !tagList.includes("shooter") &&
    ["sandbox", "parkour", "social deduction", "minigames"].some(token => tagList.includes(token));
  const arcadeRoyale = tagList.includes("battle royale") && !tagList.includes("shooter") &&
    ["arcade", "parkour", "party game", "minigames"].some(token => tagList.includes(token));
  const familyCoopAdventure = (tagList.includes("family friendly") || tagList.includes("superhero")) && tagList.includes("adventure") &&
    tagList.includes("local co-op") &&
    (tagList.includes("comedy") || tagList.includes("funny")) &&
    !tagList.includes("crime");
  const walkingSim = tagList.includes("walking simulator") || tagList.includes("walking sim");
  const openWorldTop3 = tagIndex("open world") >= 0 && tagIndex("open world") < 3;
  const mmorpgWorld = tagList.includes("mmorpg") || genreList.some(token => /mmo|massively multiplayer/.test(token));
  const horrorSupported =
    tagList.some(token => HORROR_SUPPORT.has(token)) ||
    (tagIndex("horror") >= 0 && tagIndex("horror") < 5) ||
    genreList.some(token => /horror/i.test(token));
  tagList.forEach((token, index) => {
    // Ranks 16-20 are read with a gentle 0.8× tail decay (Hotline Miami's Top-Down Shooter sits at #15).
    const factor = tagStrength(token, index, tagList.length, votes) * (index >= 15 && !TAIL_KEEP_TAGS.has(token) ? 0.8 : 1);
    for (const bucket of GENRES) {
      const tagMap = BUCKET_TAGS[bucket.id] || {};
      const curated = Object.hasOwn(tagMap, token) ? tagMap[token] : undefined;
      let contribution = 0;
      const noisyTail =
        (bucket.id === "soulslike" && /^souls-?like$/.test(token) &&
          (index >= SOULS_TAIL_FROM || (openWorldTop3 && mmorpgWorld && index >= 3))) ||
        (bucket.id === "shooter" && walkingSim && !genreList.includes("shooter")) ||
        (bucket.id === "puzzle" && token === "puzzle" && index >= PUZZLE_TAIL_FROM) ||
        (bucket.id === "survival" && token === "survival" && index >= SURVIVAL_TAIL_FROM) ||
        (bucket.id === "sports" && token === "sports" && index >= SPORTS_TAIL_FROM) ||
        (bucket.id === "platformers" && token === "3d platformer" && index >= PLATFORMER_TAIL_FROM) ||
        (bucket.id === "horror" && (token === "horror" || token === "psychological horror") && !horrorSupported);
      if (!noisyTail) {
        if (curated !== undefined) {
          contribution = curated * factor;
        } else if (!KNOWN_TAGS.has(token) && (BUCKET_RULES[bucket.id] || []).some(rule => rule.test(token))) {
          contribution = 1.0 * factor;
        }
      }
      // Learned bias is user feedback, not metadata noise: it still applies in the tail.
      contribution += biasBoost(bias, bucket.id, token) * factor;
      if (contribution > 0) {
        scores[bucket.id] += contribution;
        if (!TOP_EVIDENCE_IGNORE.has(token) && contribution > topEvidence[bucket.id]) topEvidence[bucket.id] = contribution;
      }
    }
  });
  // Combo/rule boosts change scores, not single-tag evidence: topEvidence is only for genuine
  // individual tag/genre signals so a generic Action/Adventure combo cannot win a tie-break.
  const boostBucket = (id, points) => {
    scores[id] += points;
    // Combo boosts are not single-tag evidence for Action-Adventure (its generic Action/Adventure
    // combos must not win tie-breaks against specific tags like Shooter/Sniper). Other rules keep
    // their evidence nudge for close-call tie-breaks (e.g. prestige Story Rich, strategyCore).
    if (id !== "actionadventure") topEvidence[id] = Math.max(topEvidence[id], points);
  };
  // Roguelike Deckbuilder requires BOTH roguelike and deckbuilding evidence (genre or tag).
  const comboList = [...genreList, ...tagList];
  const hasRogue = comboList.some(token => /^(roguelike|roguelite|rogue-lite|rogue-like)$/.test(token) || /rogueli[kt]e? deck.?build/.test(token));
  const hasDeck = comboList.some(token => /deck.?build/.test(token) || token === "card battler");
  const autoBattler = tagList.includes("auto battler");
  const explicitRD = comboList.some(token => /rogue.?li(?:ke|te).{0,12}deck.?build/i.test(token));
  if (hasRogue && hasDeck && !(autoBattler && !explicitRD)) boostBucket("roguelikedeckbuilder", 20);
  // A top-3 plain Puzzle tag is a strong primary signal (Portal with RTX / Bridge Constructor).
  // Horror-tagged games (Little Nightmares, INSIDE) keep their puzzle mechanics as secondary.
  const horrorIdx = tagList.indexOf("horror");
  const hasCoreHorror = horrorIdx >= 0 && horrorIdx < 6;
  const plainPuzzleIdx = tagList.findIndex(token => token === "puzzle");
  if (!hasCoreHorror && plainPuzzleIdx >= 0 && plainPuzzleIdx < PUZZLE_TOP) {
    boostBucket("puzzle", PUZZLE_TOP_BONUS);
    topEvidence.puzzle = Math.max(topEvidence.puzzle, 30);
  }
  // Puzzle-platformers lean Puzzle only when plain Puzzle is a top-6 tag AND strong platformer
  // evidence exists (Portal 2 / It Takes Two); Puzzle-Platformer alone on a platformer (Chained
  // Together) must not flip it.
  const hasPlatformStrong = tagList.some(token => /platform/.test(token));
  if (!hasCoreHorror && plainPuzzleIdx >= 0 && plainPuzzleIdx < PUZZLE_COMBO_MAX_IDX && hasPlatformStrong) {
    boostBucket("puzzle", PUZZLE_COMBO_BONUS);
    if (plainPuzzleIdx < PUZZLE_TOP) {
      topEvidence.puzzle = Math.max(topEvidence.puzzle, PUZZLE_TOP_BONUS + PUZZLE_COMBO_BONUS);
    }
  }
  // Social VR hubs: rooms/instances, not a seamless open world. Sandbox when sandbox evidence exists,
  // otherwise Party (Gorilla Tag-style movement playgrounds).
  if (socialHub) boostBucket(tagList.includes("sandbox") ? "sandbox" : "party", 15);
  // Tabletop Simulator-style engines: a board-game sandbox, not the Strategy bucket.
  if (tagList.includes("tabletop") && tagList.includes("sandbox")) boostBucket("sandbox", 15);
  // Battle-royale minigame collections without any Shooter tag are Party, not Shooter.
  if (arcadeRoyale) boostBucket("party", 15);
  // Family co-op comedy adventures (LEGO-style) fold into Action-Adventure instead of Open World.
  if (familyCoopAdventure) boostBucket("actionadventure", 20);
  // First-person melee games (Vermintide 1) are Hack & Slash, not Shooters.
  if (tagList.includes("hack and slash") && (tagList.includes("first-person") || tagList.includes("fps")) && !tagList.includes("shooter")) {
    boostBucket("hackslash", 8);
  }
  // Roguelike is the core loop for roguelites; keep it above Hack & Slash / RPG noise.
  const topRoguelike = tagList.some(token => /^(action )?rogueli[kt]e$|^rogue-(lite|like)$/.test(token) || token === "roguelike") &&
    tagList.findIndex(token => /^(action )?rogueli[kt]e$|^rogue-(lite|like)$/.test(token) || token === "roguelike") < 5;
  if (topRoguelike) boostBucket("roguelike", 5);
  // Social deduction wins over its horror/comedy paint (Unfortunate Spacemen, Among Us).
  if (tagList.includes("social deduction") && (!tagList.includes("pve") || tagList.includes("pvp"))) {
    const horrorTop = ["survival horror", "psychological horror", "horror"].some(token => {
      const idx = tagIndex(token);
      return idx >= 0 && idx < 5;
    });
    const investigationTop5 = tagIndex("investigation") >= 0 && tagIndex("investigation") < 5;
    // Pure horror social-deduction gets only a small Party nudge; investigation/murder-mystery
    // social deduction (The Ship-like, Unfortunate Spacemen) keeps the full Party boost.
    boostBucket("party", horrorTop && !investigationTop5 ? 8 : 20);
  }
  // Co-op kitchen games are Party, not Strategy/Simulation.
  if (tagList.includes("cooking") &&
    ["multiplayer", "co-op", "local co-op", "online co-op", "4 player local", "party game", "local multiplayer"].some(token => {
      const idx = tagIndex(token);
      return idx >= 0 && idx < 8;
    })) {
    boostBucket("party", 12);
    scores.simulation *= 0.4;
    scores.roguelike *= 0.35;
  }
  // Comedy simulation multiplayer (Who's Your Daddy, Comedy Night) is Party, not Strategy.
  const simIdx = tagList.indexOf("simulation");
  if ((tagList.includes("comedy") || tagList.includes("funny")) && !tagList.includes("pve") &&
    ["party game", "minigames", "mini games", "social deduction", "pvp", "4 player local", "local multiplayer", "split screen", "board game"].some(token => {
      const idx = tagIndex(token);
      return idx >= 0 && idx < 8;
    }) &&
    (genreList.includes("simulation") || (simIdx >= 0 && simIdx < 5) || tagList.includes("life sim") || tagList.includes("immersive sim")) &&
    !tagList.some(token => /platform/.test(token)) && !tagList.includes("fps") && !tagList.includes("shooter") && !socialHub) {
    boostBucket("party", 30);
  }
  // Physics/comedy puzzle games (Bad Rats Show) are Puzzle, not Strategy.
  if (tagList.includes("puzzle") && !tagList.includes("medical sim") &&
    (tagList.includes("physics") || (tagList.includes("memes") && tagIndex("memes") < 5)) &&
    (tagList.includes("comedy") || tagList.includes("funny") || tagList.includes("memes"))) {
    boostBucket("puzzle", 18);
  }
  // Explicit NSFW combos: mainstream games can carry Sexual Content/Nudity tags without being Adult.
  const explicitAdultTokens = ["hentai", "nsfw", "eroge", "adult"];
  const explicitAdultTop = explicitAdultTokens.some(token => tagIndex(token) >= 0 && tagIndex(token) < 8);
  const adultSignal = explicitAdultTokens.some(token => tagList.includes(token));
  const sexualTop = tagIndex("sexual content") >= 0 && tagIndex("sexual content") < 8;
  const nudityTop = tagIndex("nudity") >= 0 && tagIndex("nudity") < 8;
  const adultContext = adultSignal || (tagIndex("anime") >= 0 && tagIndex("anime") < 5) ||
    (tagIndex("visual novel") >= 0 && tagIndex("visual novel") < 5) ||
    (tagIndex("dating sim") >= 0 && tagIndex("dating sim") < 5) ||
    tagList.includes("simulation") || genreList.includes("simulation");
  const explicitAdultSignal = explicitAdultTop ||
    (adultSignal && tagIndex("dating sim") >= 0 && tagIndex("dating sim") < 5);
  const adultCombo = (sexualTop && nudityTop && adultContext) ||
    (explicitAdultSignal && (tagList.includes("nudity") || tagList.includes("visual novel") || tagList.includes("dating sim")));
  if (adultCombo) boostBucket("adult", 20);
  // ponytail: damps metadata + learned Adult bias together; separate bias accumulation if Adult learning ever needs full weight.
  else scores.adult *= 0.35;

  // Physics sandbox comedy (Goat Simulator) is Sandbox, not Open World.
  if (tagList.includes("sandbox") && (genreList.includes("simulation") || (simIdx >= 0 && simIdx < 5)) &&
    (tagList.includes("physics") || tagList.includes("destruction")) && (tagList.includes("funny") || tagList.includes("comedy")) &&
    !tagList.includes("puzzle") && !tagList.includes("cooking") && scores.adult < 15) {
    boostBucket("sandbox", 35);
  }
  // Sniper Elite / Zombie Army third-person sniper shooters stay Shooter across the franchise.
  if (tagList.includes("sniper") && (tagList.includes("shooter") || tagList.includes("third-person shooter"))) {
    boostBucket("shooter", 8);
  }
  // Football/soccer titles (Rocket League, EA SPORTS FC) stay Sports over Racing/Simulation.
  if (["football (soccer)", "football soccer", "soccer", "football"].some(token => {
    const idx = tagIndex(token);
    return idx >= 0 && idx < 8;
  }) && (tagList.includes("sports") || genreList.includes("sports")) &&
    !tagList.includes("management") && !tagList.includes("sports management")) {
    boostBucket("sports", 8);
  }
  // Football Manager-style management sims stay Simulation even with a Football (Soccer) sport tag;
  // NBA 2K-style management+simulation tags keep full Sports weight (no football/soccer tag).
  if (tagList.includes("management") && tagList.includes("simulation") &&
    ["football (soccer)", "football", "soccer", "sports management"].some(token => tagList.includes(token))) {
    scores.sports *= 0.5;
  }
  // Puzzle-first games with a generic Simulation label (jigsaws, pixel puzzles) stay Puzzle.
  // Physics/medical comedy sims (Surgeon Simulator) and horror puzzle games keep their own bucket.
  const puzzleNotSim = tagList.includes("puzzle") && !horrorSupported &&
    !tagList.includes("physics") && !tagList.includes("medical sim");
  if (puzzleNotSim) {
    scores.simulation *= 0.5;
    if (genreList.includes("simulation") || tagList.includes("simulation")) boostBucket("puzzle", 8);
  }
  // Open-world zombie/parkour games (Dying Light series) stay Open World.
  if (tagIndex("open world") >= 0 && tagIndex("open world") < 5 && tagList.includes("zombies") &&
    (tagList.includes("parkour") || tagList.includes("survival"))) {
    boostBucket("openworld", 4);
  }
  if (tagList.includes("mmorpg") && tagList.includes("lovecraftian")) boostBucket("horror", 6);
  // MMORPG tags keep RPG/Adventure over a stray Simulation label (MapleStory 2).
  if (tagList.includes("mmorpg") && scores.rpg > 0) scores.simulation *= 0.5;
  // Survival tag buried below the top 5 on a puzzle/arcade zombie game (OMG Zombies!) is noise.
  if (tagList.includes("puzzle") && tagIndex("survival") >= 5) scores.survival *= 0.5;
  // MMORPG narrative games (Secret World Legends) do not let a tail Story Rich tag override Horror/RPG.
  if (tagIndex("mmorpg") >= 0 && tagIndex("mmorpg") < 5 && (tagIndex("story rich") < 0 || tagIndex("story rich") >= 5)) {
    scores.story *= 0.5;
  }
  // Open-world games keep their world bucket over a secondary shooter/action label.
  if (tagIndex("open world") >= 0 && tagIndex("open world") < 5) boostBucket("openworld", 6);
  // Fishing games stay Simulation over the Sports bucket unless horror is present (DREDGE).
  // Rank-gated: a buried secondary fishing tag must not drag Open World/Survival games over.
  const fishingRanked = tagIndex("fishing") >= 0 && tagIndex("fishing") < 5;
  const fishingGame = fishingRanked && !horrorSupported;
  if (fishingGame) boostBucket("simulation", 25);
  // Action-adventure third-person games (G-Force, Control, Tomb Raider, Uncharted) belong with Action-Adventure.
  if (tagList.includes("action") && tagList.includes("adventure") && tagList.includes("third-person shooter") &&
    !(tagIndex("open world") >= 0 && tagIndex("open world") < 5) &&
    !tagList.includes("sports") && !genreList.includes("sports")) {
    boostBucket("actionadventure", 12);
  }
  // Zombie survival-horror TPS games (Resident Evil 6) stay Horror rather than plain Action-Adventure.
  if (tagList.includes("zombies") && tagIndex("horror") >= 0 && tagIndex("horror") < 5) {
    scores.actionadventure *= 0.75;
  }
  // Psychological-horror-first hidden-object/anomaly games (Paragnosia) stay Horror over Puzzle/Simulation.
  if (tagIndex("psychological horror") === 0 && horrorSupported) {
    scores.puzzle *= 0.4;
    scores.simulation *= 0.7;
  }
  // Arcade/online racers with Racing in the top 3 tags keep Driving & Racing over Simulation.
  if (tagIndex("racing") >= 0 && tagIndex("racing") < 3 &&
    !["survival horror", "psychological horror", "horror"].some(token => {
      const idx = tagIndex(token);
      return idx >= 0 && idx < 5;
    })) {
    scores.simulation *= 0.6;
    boostBucket("racing", 4);
  }
  // Puzzle-platformers with a top-3 Puzzle-Platformer tag lean Platformers (LIMBO/INSIDE stay together).
  const ppIdx = Math.min(
    tagIndex("puzzle-platformer") >= 0 ? tagIndex("puzzle-platformer") : 99,
    tagIndex("puzzle platformer") >= 0 ? tagIndex("puzzle platformer") : 99,
  );
  if (!hasCoreHorror && ppIdx < 3) {
    boostBucket("platformers", 10);
    topEvidence.platformers = Math.max(topEvidence.platformers, 35);
  }
  // It Takes Two-style 3D puzzle-platformers (mid-list Puzzle) lean Platformers, not Puzzle.
  if (!hasCoreHorror && plainPuzzleIdx >= PUZZLE_TOP && tagList.includes("3d platformer") && (ppIdx < 99)) {
    boostBucket("platformers", 10);
  }
  // Story Rich is an attribute: a secondary Story Rich tag loses to a strong third-person shooter.
  const storyIdx = tagIndex("story rich");
  if (storyIdx > 0 && (tagList.includes("third-person shooter") || tagList.includes("fps") || tagList.includes("shooter"))) {
    scores.story *= 0.5;
  }
  // Keep the user's prestige-narrative exceptions (TLOU; God of War / Ragnarok) in Story Rich.
  if (storyIdx === 0 && (tagList.includes("cinematic") || tagList.includes("emotional"))) boostBucket("story", 14);
  if (storyIdx >= 0 && storyIdx < 7 && tagList.includes("mythology") && tagList.includes("story rich") &&
    (tagList.includes("action rpg") || tagList.includes("hack and slash") || genreList.includes("rpg"))) {
    boostBucket("story", 14);
  }
  // Souls-like is an action-RPG variant; keep its dedicated card over the RPG bucket.
  if (tagList.includes("souls-like") || tagList.includes("soulslike")) scores.rpg *= 0.5;
  // Generic RPG tag on FPS/shooter titles (The Ship) is noisy; real action-RPG tags stay trusted.
  if (tagList.includes("rpg") && (tagList.includes("fps") || tagList.includes("shooter")) &&
    !tagList.some(token => ["action rpg", "jrpg", "crpg", "strategy rpg", "role-playing"].includes(token))) {
    scores.rpg *= 0.5;
  }
  // Mirror's Edge-style first-person parkour platformers stay Platformers across the series.
  if (tagList.includes("parkour") && tagList.includes("3d platformer") &&
    (tagList.includes("platformer") || tagList.includes("2d platformer"))) {
    boostBucket("platformers", 4);
  }
  // Dungeon Defenders-style tower defense action RPGs keep Tower Defense.
  if ((tagList.includes("tower defense") || tagList.includes("tower defence")) &&
    !tagList.includes("open world survival craft") && !tagList.includes("crafting")) {
    boostBucket("towerdefense", 8);
  }
  // Duck Game-style local arena party platformers are Party.
  if (tagList.includes("4 player local") && tagList.includes("fast-paced") && tagList.includes("shooter") &&
    (tagList.includes("funny") || tagList.includes("comedy"))) {
    boostBucket("party", 20);
  }
  // Arcade racers stay Driving & Racing over generic Simulation.
  if ((tagList.includes("racing") || tagList.includes("driving") || tagList.includes("automobile sim")) &&
    !(tagIndex("open world") >= 0 && tagIndex("open world") < 5)) {
    boostBucket("racing", 5);
  }
  // Open-world stealth games consistently keep Open World (Arkham / Assassin's Creed).
  if (tagList.includes("open world") && tagList.includes("stealth")) boostBucket("openworld", 10);
  // A #1 Stealth tag is the game's defining identity (Dishonored 2, MGS Snake Eater); anchor it
  // above the generic Action + Adventure stack without touching games where Stealth is buried.
  if (tagIndex("stealth") === 0) boostBucket("stealth", 10);
  // The Ship-style first-person multiplayer stealth stays Stealth across Single Player/Tutorial.
  if (tagList.includes("stealth") && tagList.includes("first-person") && tagList.includes("fps") && tagList.includes("multiplayer")) {
    boostBucket("stealth", 10);
  }
  // Strategy core tags (Grand Strategy / 4X / RTS / Real-Time Tactics) outweigh Steam's Simulation genre.
  const strategyCore = !tagList.includes("fps") && !tagList.includes("shooter") && (
    tagList.includes("grand strategy") || tagList.includes("4x") ||
    tagList.includes("real time strategy") || tagList.includes("rts") || tagList.includes("real time tactics") ||
    (tagIndex("strategy") >= 0 && tagIndex("strategy") < 5 &&
      ["tactical", "real-time", "turn-based strategy", "turn-based tactics"].some(token => tagList.includes(token))));
  if (strategyCore) {
    boostBucket("strategy", 8);
    topEvidence.strategy = Math.max(topEvidence.strategy, 25);
  }
  // Little Nightmares Enhanced-style psychological horror stays Horror over its platformer mechanics.
  if (tagList.includes("psychological horror") && tagList.includes("horror") && horrorSupported &&
    tagList.some(token => /platform/.test(token))) boostBucket("horror", 6);
  // Aperture Desk Job-style short cinematic controller demos are Story Rich, not Shooters.
  if (tagList.includes("story rich") && tagList.includes("cinematic") && tagList.includes("controller") &&
    (tagList.includes("funny") || tagList.includes("comedy"))) {
    boostBucket("story", 12);
  }
  // Strong shooter evidence keeps Shooters (Warframe, Borderlands) out of RPG and Simulation.
  const strongShooter = tagList.some(token => /^(fps|shooter|looter shooter|third-person shooter|hero shooter|extraction shooter|first-person shooter)$/.test(token));
  if (strongShooter) {
    const openWorldTop5 = tagIndex("open world") >= 0 && tagIndex("open world") < 5;
    if (!openWorldTop5) scores.rpg *= 0.35;
    // Fishing games carry Shooter tags as a mechanic (How to Fish) — keep their Simulation anchor.
    if (!fishingGame) scores.simulation *= 0.5;
  }
  // Creature-collector RPGs (Pokemon-likes) are a distinct subgenre; Survival Palworld stays Survival.
  const creatureIdx = ["creature collector", "creature collection", "monster taming", "pokemon"].reduce(
    (best, token) => Math.min(best, tagIndex(token) >= 0 ? tagIndex(token) : 99), 99);
  const creatureTurnBased = ["turn-based combat", "turn-based tactics", "turn-based", "jrpg", "party-based rpg", "turn-based strategy"].some(token => {
    const idx = tagIndex(token);
    return idx >= 0 && idx < 8;
  });
  // Gate the 2.25x creature anchor on a top-5 Creature Collector tag so low-rank tags on cozy
  // idlers/desktop companions/ranching sims (Cast n Chill, Spirit City, Slime Rancher 2) stay put.
  if (creatureIdx < 5) scores.pokemon *= 2.25;
  if (creatureIdx < 5 && creatureTurnBased) boostBucket("pokemon", 26);
  // Non-roguelike card/TCG deckbuilders (Magic Arena, Yu-Gi-Oh, Library of Ruina, Midnight Suns,
  // SteamWorld Quest): Card Game + deck tag combo; Card Game no longer siphons into Party.
  const cardGameTag = tagList.includes("card game");
  const deckTagTop = [...Object.keys(BUCKET_TAGS.deckbuilders), "deck building", "deck-building"].some(token => {
    const idx = tagIndex(token);
    return idx >= 0 && idx < 8;
  });
  if (cardGameTag && deckTagTop) {
    scores.party *= 0.4;
    if (!hasRogue) boostBucket("deckbuilders", 14);
  }
  // Roguelike deckbuilders (literal or tag combo) always outrank the broad Deckbuilders bucket
  // and Strategy; auto-battlers (Super Auto Pets) stay Strategy.
  if (hasRogue && hasDeck) scores.deckbuilders *= 0.5;
  if (cardGameTag && hasRogue && !(autoBattler && !explicitRD)) {
    boostBucket("roguelikedeckbuilder", 8);
    scores.strategy *= 0.8;
  }
  // Sandbox tabletop engines with a stray TCG tag (Tabletop Simulator) stay Sandbox.
  if (tagList.includes("tabletop") && tagList.includes("sandbox")) scores.deckbuilders *= 0.2;
  if (adultOnly) boostBucket("adult", 50);
  // Deep-ranked Open World tag on a small linear game (Stray) is exploration noise, not a world bucket.
  if (tagIndex("open world") >= 5 && !(tagIndex("action") >= 0 && tagIndex("action") < 5) && !tagList.includes("sandbox")) {
    scores.openworld *= 0.4;
  }
  // Final guard: genre-stuffed apps (7+ store genres) with a stray Racing tag but no real driving tags never win Racing.
  if (genreCount >= 7 && tagList.includes("racing") &&
    !["driving", "automobile sim", "racing sim", "motorsport", "combat racing"].some(token => tagIndex(token) >= 0 && tagIndex(token) < 5)) {
    scores.racing *= 0.25;
  }

  // Minimalist arcade one-button games (Orbt XL, Timberman, Shower With Your Dad) have no
  // dedicated bucket; when nothing scores meaningfully, give them a low Action-Adventure fallback.
  const ARCADE_FALLBACK_SCORE = 12.5;
  const ARCADE_FALLBACK_GATE = 10;
  const puzzleTop5 = tagIndex("puzzle") >= 0 && tagIndex("puzzle") < 5;
  if (tagList.includes("arcade") && !puzzleTop5) {
    const currentTop = Math.max(...Object.values(scores));
    if (currentTop < ARCADE_FALLBACK_GATE) {
      // Score-only fallback: Action-Adventure top-tag evidence stays 0 on purpose.
      // Gate keeps real arcade shooters (Bit Blaster XL, Shooter 11.81) untouched.
      scores.actionadventure = Math.max(scores.actionadventure, ARCADE_FALLBACK_SCORE);
    }
  }

  let best = null;
  let runnerUp = null;
  const MIN_BUCKET_SCORE = 3.5;
  for (const bucket of GENRES) {
    const score = scores[bucket.id];
    if (score <= 0) continue;
    if (!best || score > best.raw) {
      if (best) runnerUp = best;
      best = { ...bucket, raw: score };
    } else if (!runnerUp || score > runnerUp.raw) {
      runnerUp = { ...bucket, raw: score };
    }
  }
  if (!best || best.raw < MIN_BUCKET_SCORE) return null;
  // Close calls: when the top two are within 15%, prefer the one with the stronger single-tag
  // signal (a specific tag) over one that only wins by piling generic tags.
  let closeCall = false;
  if (runnerUp) {
    const rawMargin = 1 - runnerUp.raw / best.raw;
    closeCall = rawMargin <= 0.15;
    if (rawMargin <= CLOSE_TIEBREAK_MARGIN && (topEvidence[runnerUp.id] || 0) > (topEvidence[best.id] || 0)) {
      const swapped = best;
      best = runnerUp;
      runnerUp = swapped;
    }
  }
  const rounded = Object.fromEntries(Object.entries(scores).map(([id, value]) => [id, Math.round(value * 100) / 100]));
  const margin = runnerUp
    ? Math.round((Math.abs(best.raw - runnerUp.raw) / Math.max(best.raw, runnerUp.raw)) * 100) / 100
    : 1;
  return {
    id: best.id,
    label: best.label,
    icon: best.icon,
    score: Math.round(best.raw * 100) / 100,
    scores: rounded,
    runnerUp: runnerUp ? runnerUp.label : "",
    margin,
    closeCall,
  };
}

/* ---- learning: store the user's manual bucket choices so future picks adapt ------------- */

const LEARNING_KEY = "msp:bucketLearning:v1";
const OVERRIDES_KEY = "msp:bucketOverrides:v1";

function readJson(key, fallback) {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return fallback;
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked / quota — learning simply stays off
  }
}

/** bucket|token → count map learned from manual overrides. */
export function readBucketLearning() {
  return readJson(LEARNING_KEY, {});
}

/** Remember that the user moved a game (with these genres/tags) to `bucket`. */
export function recordBucketChoice({ genres = [], tags = [], bucket } = {}) {
  if (!bucket) return;
  const learn = readBucketLearning();
  const tokens = new Set([...(genres || []), ...(tags || [])].map(normToken).filter(Boolean));
  for (const token of tokens) {
    const key = `${bucket}|${token}`;
    if (key.includes("__proto__")) continue;
    learn[key] = Math.min((Number(learn[key]) || 0) + 1, 6);
  }
  writeJson(LEARNING_KEY, learn);
}

/** Manual bucket override remembered per game title (wizard "Primary genre category"). */
export function readBucketOverride(title) {
  const map = readJson(OVERRIDES_KEY, {});
  const key = normToken(title);
  return Object.hasOwn(map, key) ? String(map[key] || "") : "";
}

export function saveBucketOverride(title, bucket) {
  const key = normToken(title);
  if (!key || key === "__proto__" || key === "constructor" || key === "prototype") return;
  const map = readJson(OVERRIDES_KEY, {});
  if (bucket) map[key] = bucket;
  else delete map[key];
  writeJson(OVERRIDES_KEY, map);
}

// Provisional bucket for tagless Steam entries: only clean multi-genre pairs, so a lone
// "Action" genre still stays uncategorised (thin-metadata guard) while "Action + Adventure"
// gets a sensible broad bucket until Steam tags arrive and enrichment re-scores it.
const TAGLESS_GENRE_FALLBACKS = [
  { genres: ["action", "adventure"], bucket: "actionadventure" },
];
function taglessGenreFallback(genres = []) {
  const have = new Set((Array.isArray(genres) ? genres : []).map(normToken).filter(Boolean));
  if (!have.size) return null;
  for (const rule of TAGLESS_GENRE_FALLBACKS) {
    if (rule.genres.every(g => have.has(g))) return byId(GENRES, rule.bucket) || null;
  }
  return null;
}

/**
 * The ONE Playable: category (mode + smart genre bucket, or bucketId override).
 * `genreLabel` carries a user-typed genre that is not one of the GENRES buckets (manual entry) —
 * it becomes the genre part with the neutral icon, so the hub gets its own genre collection.
 */
export function smartPlayableCategory({ mode, sub, genres, tags, tagVotes = null, bucketId, genreLabel = "", bias = null, adultOnly = false } = {}) {
  const m = byId(MODES, mode);
  if (!m) return null;
  const subDef = sub && m.subs ? m.subs.find(s => s.id === sub) : null;
  let base = `Playable: ${m.icon}${m.label}`;
  if (subDef) base += ` ${subDef.icon}${subDef.label}${subDef.icon}`;
  // Multiplayer is a play style only: Casual or Competitive, never a genre/Signature card.
  if (m.id === "multiplayer") return base;
  const custom = String(genreLabel || "").trim();
  if (custom) return `${base} ${genreIcon(custom)}${custom}${genreIcon(custom)}`;
  let bucket = (bucketId && (byId(GENRES, bucketId) || byId(SIGNATURES, bucketId))) ||
    smartGenreBucket({ genres, tags, tagVotes, bias, adultOnly });
  if (!bucket && !(Array.isArray(tags) && tags.length)) bucket = taglessGenreFallback(genres);
  if (!bucket) return base;
  return `${base} ${bucket.icon}${bucket.label}${bucket.icon}`;
}

const PLAYABLE_PREFIX = /^\s*Playable\s*:/i;

/** Read mode / sub-mode / genre bucket back out of a Playable: category (for the edit form). */
export function parsePlayableCategory(name) {
  const text = String(name || "");
  if (!PLAYABLE_PREFIX.test(text)) return null;
  const lower = text.toLowerCase();
  const mode = MODES.find(entry => lower.includes(entry.label.toLowerCase()));
  if (!mode) return null;
  const sub = mode.subs ? mode.subs.find(entry => lower.includes(entry.label.toLowerCase())) : null;
  let bucket = null;
  let bucketLabel = "";
  if (mode.id !== "multiplayer") {
    const body = lower.slice(text.indexOf(":") + 1);
    // strip the mode / sub-mode words from the genre part so a custom genre survives intact
    let rest = text.slice(text.indexOf(":") + 1);
    const stripToken = token => {
      if (!token) return;
      const safe = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      rest = rest.replace(new RegExp(safe, "gi"), " ");
    };
    stripToken(mode.label);
    if (sub) stripToken(sub.label);
    bucketLabel = rest.replace(/[^\p{L}\p{N} &'/-]+/gu, " ").replace(/\s+/g, " ").trim();
    if (bucketLabel) {
      bucket = GENRES.find(entry => entry.label.toLowerCase() === bucketLabel.toLowerCase()) ||
        SIGNATURES.find(entry => entry.label.toLowerCase() === bucketLabel.toLowerCase()) || null;
      if (bucket) bucketLabel = bucket.label;
      else {
        bucket = GENRES.find(entry => body.includes(entry.label.toLowerCase())) ||
          SIGNATURES.find(entry => body.includes(entry.label.toLowerCase())) || null;
      }
    } else {
      bucket = GENRES.find(entry => body.includes(entry.label.toLowerCase())) ||
        SIGNATURES.find(entry => body.includes(entry.label.toLowerCase())) || null;
    }
  }
  return { mode: mode.id, sub: sub ? sub.id : "", bucket: bucket ? bucket.id : "", bucketLabel };
}

/** Replace every Playable: category with one new string (pass "" to drop them). */
export function withPlayableCategory(categoryNames, playable) {
  const kept = (Array.isArray(categoryNames) ? categoryNames : []).filter(name => !PLAYABLE_PREFIX.test(String(name)));
  return playable ? [...kept, playable] : kept;
}

const STORE_PREFIX = /^\s*Store\s*:/i;

/** Is this category a Store: row? */
export function isStoreCategory(name) {
  return STORE_PREFIX.test(String(name || ""));
}

/** Label text inside a Store: category ("Store: 🔵Steam🔵" → "Steam"). */
export function storeLabelFromCategory(name) {
  return (
    String(name)
      .replace(/^\s*Store\s*:\s*/i, "")
      .replace(/[^\p{L}\p{N} &'()./+-]/gu, "")
      .trim() || "Store"
  );
}

/** Toggle one Store: category by its string; every same-label variant counts (older imports wrote
 *  "Store: Steam" with no emoji icons). */
export function toggleStoreCategory(categoryNames, category) {
  const list = Array.isArray(categoryNames) ? [...categoryNames] : [];
  const wanted = String(category || "").trim();
  if (!wanted) return list;
  const label = storeLabelFromCategory(wanted).toLowerCase();
  const sameStore = name => isStoreCategory(name) && storeLabelFromCategory(name).toLowerCase() === label;
  if (list.some(sameStore)) return list.filter(name => !sameStore(name));
  return [...list, wanted];
}

/** One Store: category per picked store (the wizard lets a game come from several stores). */
export function storeCategories(stores = []) {
  const out = [];
  const seen = new Set();
  for (const item of (stores || []).map(entry => (typeof entry === "string" ? { id: entry } : entry))) {
    const cat = storeCategory(item?.id, item?.name || "");
    if (cat && !seen.has(cat.toLowerCase())) {
      seen.add(cat.toLowerCase());
      out.push(cat);
    }
  }
  return out;
}

/** Categories the smart wizard creates: Store row(s) + ONE Playable category. */
export function buildSmartCategories({
  store,
  storeName = "",
  stores = null,
  mode,
  sub,
  genres = [],
  tags = [],
  tagVotes = null,
  bucketId,
  genreLabel = "",
  bias = null,
  adultOnly = false,
} = {}) {
  const out = [];
  const storeCats =
    Array.isArray(stores) && stores.length ? storeCategories(stores) : storeCategories([{ id: store, name: storeName }]);
  out.push(...storeCats);
  const playable = smartPlayableCategory({ mode, sub, genres, tags, tagVotes, bucketId, genreLabel, bias, adultOnly });
  if (playable) out.push(playable);
  return out;
}

/** Build every category string for a new game from the wizard's answers (per-genre, legacy). */
export function buildGameCategories({ store, mode, sub, genres } = {}) {
  const out = [];
  const storeCat = storeCategory(store);
  if (storeCat) out.push(storeCat);
  out.push(...playableCategories({ mode, sub, genres }));
  return out;
}
