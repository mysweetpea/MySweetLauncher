/**
 * Collections hub — pure data layer.
 *
 * deriveHub() turns the explorer() result (category rows with prefix + icon parts + games) into the
 * collections the hub renders: a Multiplayer row (Casual / Competitive), a Singleplayer row and a
 * Local row (genre cards inside each), one collection per store, plus Uncategorised. Each game
 * carries the facets (genres / stores / modes) the smart-collection rules evaluate.
 *
 * Smart collections are named rule sets; smartGames() evaluates the rule chain top to bottom using
 * each rule's own AND/OR connector (legacy rules without one fall back to the collection match mode).
 */

import { MODES, SIGNATURES, matchSignature } from "./categories.mjs";

/** Title of the catch-all bucket games without a genre land in; also a valid "In genre" pick. */
export const UNCATEGORISED = "Uncategorised";

import { FALLBACK_STATUSES, currentPeriod, isStatus, periodLabel, statusPeriod } from "./statuses.mjs";

/** Trimmed completion statuses (the completion_statuses seed in msp-db.js). */
export const COMPLETION_STATUSES = [...FALLBACK_STATUSES];


export const SMART_RULES = [
  // No installed / not-installed rules: hub collections only ever see installed games, so those
  // rules would be constant — the Store view's Not installed section is where owned titles live.
  { id: "played", label: "Played in the last", kind: "num", unit: "days", def: 30 },
  { id: "never", label: "Never played", kind: "none" },
  { id: "favorite", label: "Is a favorite", kind: "none" },
  { id: "playedover", label: "Play time over", kind: "num", unit: "hours", def: 10 },
  { id: "added", label: "Added in the last", kind: "num", unit: "days", def: 7 },
  { id: "smaller", label: "Smaller than", kind: "num", unit: "GB", def: 20 },
  { id: "larger", label: "Larger than", kind: "num", unit: "GB", def: 50 },
  { id: "genre", label: "In genre", kind: "pick", def: "Combat" },
  { id: "storedgenre", label: "In stored genre", kind: "pick", def: "" },
  { id: "tag", label: "Has tag", kind: "pick", def: "" },
  { id: "signature", label: "Signature is", kind: "pick", def: "Looter Shooter" },
  { id: "store", label: "From store", kind: "pick", def: "Steam" },
  { id: "mode", label: "Play style", kind: "pick", def: "Singleplayer" },
  { id: "status", label: "Status is", kind: "pick", def: "Completed" },
  { id: "completed", label: "Completed in", kind: "pick", def: "" },
  { id: "name", label: "Name contains", kind: "text", def: "", placeholder: "Part of the name" },
  { id: "company", label: "Publisher/developer contains", kind: "text", def: "", placeholder: "Studio name, e.g. Santa Monica" },
];

/** Play-style facet label for a mode from categories.mjs ("Local" is offered as "Local co-op"). */
const modeLabel = mode => (mode.id === "local" ? "Local co-op" : mode.label);

export const SMART_MODES = MODES.map(modeLabel);

// legacy rule types stay evaluable (old saved collections) but are not offered in the builder
const LEGACY_RULES = [
  { id: "installed", label: "Installed on this PC", kind: "none" },
  { id: "notinstalled", label: "Not installed", kind: "none" },
];

const smartRuleKnown = id => SMART_RULES.some(rule => rule.id === id) || LEGACY_RULES.some(rule => rule.id === id);

export const smartRuleDef = id =>
  SMART_RULES.find(rule => rule.id === id) || LEGACY_RULES.find(rule => rule.id === id) || SMART_RULES[0];

/** Make a fresh rule of the given type, with its default value. */
export function newSmartRule(id, options = {}) {
  const def = smartRuleDef(id);
  const rule = { t: def.id };
  if (def.kind === "num") rule.n = def.def;
  if (def.kind === "pick") rule.v = options[def.id] || def.def;
  if (def.kind === "text") rule.v = "";
  return rule;
}

/** Pick-list options for a pick rule, from the derived hub. */
export function smartRuleOptions(rule, hub) {
  if (rule.t === "genre") {
    const list = hub.genreTitles.slice();
    if (hub.uncategorised.games.length) list.push(UNCATEGORISED);
    return list;
  }
  if (rule.t === "storedgenre") return (hub.storedGenreTitles || []).slice();
  if (rule.t === "tag") return (hub.tagTitles || []).slice();
  if (rule.t === "signature") {
    const list = SIGNATURES.map(sig => sig.label);
    for (const label of hub.signatureTitles || []) if (label && !list.includes(label)) list.push(label);
    return list;
  }
  if (rule.t === "store") return hub.storeTitles.slice();
  if (rule.t === "mode") return SMART_MODES.slice();
  if (rule.t === "status") {
    // canonical statuses first, plus any custom status a game actually carries
    const seen = COMPLETION_STATUSES.slice();
    for (const game of hub.games || []) {
      const name = String(game.status || "").trim();
      if (name && !seen.includes(name)) seen.push(name);
    }
    return seen;
  }
  if (rule.t === "completed") return (hub.completedPeriods || []).slice();
  return [];
}

export function smartRuleNumber(rule) {
  if (rule.n === undefined || rule.n === null || rule.n === "") return NaN;
  return Number(rule.n);
}

/** Numeric rule value, falling back to the rule type's default when it is missing. */
export function smartRuleNumberOr(rule, fallback) {
  const n = smartRuleNumber(rule);
  return Number.isFinite(n) ? n : fallback === undefined ? smartRuleDef(rule.t).def : fallback;
}

export function smartRuleText(rule) {
  switch (rule.t) {
    case "installed":
      return "Installed on this PC";
    case "notinstalled":
      return "Not installed";
    case "played": {
      const n = smartRuleNumberOr(rule);
      return `Played in the last ${n} ${n === 1 ? "day" : "days"}`;
    }
    case "never":
      return "Never played";
    case "favorite":
      return "Is a favorite";
    case "playedover": {
      const n = smartRuleNumberOr(rule);
      return `Play time over ${n} ${n === 1 ? "hour" : "hours"}`;
    }
    case "added": {
      const n = smartRuleNumberOr(rule);
      return `Added in the last ${n} ${n === 1 ? "day" : "days"}`;
    }
    case "smaller":
      return `Smaller than ${smartRuleNumberOr(rule)} GB`;
    case "larger":
      return `Larger than ${smartRuleNumberOr(rule)} GB`;
    case "genre":
      return `In genre ${rule.v}`;
    case "storedgenre":
      return `In stored genre ${rule.v}`;
    case "tag":
      return `Has tag ${rule.v}`;
    case "signature":
      return `Signature is ${rule.v}`;
    case "store":
      return `From store ${rule.v}`;
    case "mode":
      return `Play style ${rule.v}`;
    case "status":
      return `Status is ${rule.v}`;
    case "completed":
      return `Completed in ${rule.v}`;
    case "name":
      return `Name contains “${rule.v || ""}”`;
    case "company":
      return `Publisher/developer contains “${rule.v || ""}”`;
    default:
      return "";
  }
}

export function smartRulesComplete(rules) {
  return (rules || []).every(rule => {
    const def = smartRuleDef(rule.t);
    if (def.kind === "num") {
      const n = smartRuleNumber(rule);
      return Number.isFinite(n) && n >= 0;
    }
    if (def.kind === "pick") return Boolean(rule.v);
    if (def.kind === "text") return Boolean(String(rule.v || "").trim());
    return true;
  });
}

export function matchSmartRule(game, rule, now = Date.now()) {
  const n = smartRuleNumber(rule);
  switch (rule.t) {
    // legacy rule types (no longer offered in the builder — collections are installed-only)
    case "installed":
      return Boolean(game.installed);
    case "notinstalled":
      return !game.installed;
    case "played":
      return Boolean(game.lastPlayedAt) && Number.isFinite(n) && now - Date.parse(game.lastPlayedAt) <= n * 864e5;
    case "never":
      return !game.lastPlayedAt;
    case "favorite":
      return Boolean(game.favorite);
    case "playedover":
      return Number.isFinite(n) && Number(game.playtimeSeconds || 0) > n * 3600;
    case "added":
      return Boolean(game.createdAt) && Number.isFinite(n) && now - Date.parse(game.createdAt) <= n * 864e5;
    case "smaller":
      return game.sizeBytes != null && game.sizeBytes > 0 && Number.isFinite(n) && game.sizeBytes < n * 1e9;
    case "larger":
      return game.sizeBytes != null && game.sizeBytes > 0 && Number.isFinite(n) && game.sizeBytes > n * 1e9;
    case "genre":
      return rule.v === UNCATEGORISED ? !(game.genres || []).length : (game.genres || []).includes(rule.v);
    case "storedgenre": {
      const needle = String(rule.v || "").toLowerCase();
      return (game.storedGenres || []).some(label => String(label).toLowerCase() === needle);
    }
    case "tag": {
      const needle = String(rule.v || "").toLowerCase();
      return (game.tags || []).some(label => String(label).toLowerCase() === needle);
    }
    case "signature": {
      const needle = String(rule.v || "").toLowerCase();
      return String(game.signature || "").toLowerCase() === needle;
    }
    case "store":
      return (game.stores || []).includes(rule.v);
    case "mode":
      return (game.modes || []).includes(rule.v);
    case "status":
      return isStatus(game, rule.v);
    case "completed":
      // same rule as the hub's Completed row: status Completed + that quarter (smartPool includes
      // not-installed entries whenever a status/completed rule is in the chain)
      return statusPeriod(game) === rule.v;
    case "name":
      return game.name.toLowerCase().includes(String(rule.v || "").toLowerCase());
    case "company": {
      const needle = String(rule.v || "").trim().toLowerCase();
      if (!needle) return false;
      return [game.developerName, game.publisherName].some(value => String(value || "").toLowerCase().includes(needle));
    }
    default:
      return false;
  }
}

/** Most played first, then by name — shared by the hub collections and smart collections. */
export const byPlaytime = (a, b) =>
  (b.playtimeSeconds || 0) - (a.playtimeSeconds || 0) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** Normalize a smart collection's default rule combiner: "any" = OR, everything else = AND (all). */
export function normalizeSmartMatch(value) {
  return value === "any" ? "any" : "all";
}

// Invalid stored joins are treated as missing so the UI can repair them; the backend rejects
// new invalid joins on save.
function explicitSmartJoin(rule) {
  const join = String((rule && rule.join) || "")
    .trim()
    .toLowerCase();
  return join === "or" || join === "and" ? join : "";
}

/**
 * Connector before rule[index] (index > 0) in top-to-bottom evaluation. An explicit rule.join
 * ("and" | "or") wins; legacy rules without one fall back to the collection's match mode.
 * Mirrors cleanSmartRule/resolveMatch in electron/modules/core/library.js — keep the join
 * rules in sync: valid values are and/or, the first rule has no connector, and match mirrors the
 * normalized joins when explicit connectors are present.
 */
export function smartRuleJoin(rule, index, match = "all") {
  if (!index) return "";
  const explicit = explicitSmartJoin(rule);
  if (explicit) return explicit;
  return normalizeSmartMatch(match) === "any" ? "or" : "and";
}

export function smartRuleJoinLabel(rule, index, match = "all") {
  const join = smartRuleJoin(rule, index, match);
  return join ? join.toUpperCase() : "";
}

/**
 * Normalize a rule list for evaluation/persistence: unknown rule types are dropped, the first
 * rule has no connector, and every later rule gets an explicit join (falling back to match mode
 * for legacy rows). match is derived from the normalized joins ("any" only when every connector
 * is OR, otherwise "all"); a single rule keeps the supplied match mode. Idempotent.
 */
export function normalizeSmartRules(rules, match = "all") {
  const mode = normalizeSmartMatch(match);
  const list = (Array.isArray(rules) ? rules : []).filter(
    rule => rule && typeof rule === "object" && smartRuleKnown(rule.t)
  );
  const normalized = list.map((rule, index) => {
    if (index === 0) {
      const rest = { ...rule };
      delete rest.join;
      return rest;
    }
    return { ...rule, join: smartRuleJoin(rule, index, mode) };
  });
  const joins = normalized.slice(1).map(rule => rule.join);
  let resolved = mode;
  if (joins.length) resolved = joins.every(join => join === "or") ? "any" : "all";
  return { rules: normalized, match: resolved };
}

/** Rule summary with each connector shown ("A AND B OR C"). */
export function smartRulesText(rules, { match = "all" } = {}) {
  const list = rules || [];
  if (!list.length) return "";
  const connectors = list.slice(1).map((rule, index) => smartRuleJoinLabel(rule, index + 1, match));
  const mixed = new Set(connectors).size > 1;
  let expression = smartRuleText(list[0]);
  for (let index = 1; index < list.length; index += 1) {
    const piece = `${connectors[index - 1]} ${smartRuleText(list[index])}`;
    // Mixed connectors follow top-to-bottom evaluation; inner groups are parenthesized.
    if (!mixed) expression = `${expression} ${piece}`;
    else if (index === list.length - 1) expression = `${expression} ${piece}`;
    else expression = `(${expression} ${piece})`;
  }
  return expression;
}

/**
 * Which library entries a smart collection evaluates: status/completed rules mirror the hub's
 * Completed / Abandoned rows, which keep games after their install is gone — so those chains see
 * the whole library. Every other chain stays installed-only like the rest of the collections.
 */
export function smartPool(hub, rules) {
  const list = Array.isArray(rules) ? rules : [];
  const statusAware = list.some(rule => rule && (rule.t === "status" || rule.t === "completed"));
  return statusAware ? hub.games || hub.installedGames || [] : hub.installedGames || hub.games || [];
}

/**
 * Games matching the rule chain, evaluated top to bottom. Each rule after the first carries its
 * own AND/OR connector (rule.join); legacy rules without one use the collection match mode.
 * Incomplete rule sets match nothing. Sorted by play time, then name.
 */
export function smartGames(games, rules, { now = Date.now(), match = "all" } = {}) {
  if (!Array.isArray(rules) || !rules.length) return [];
  if (!smartRulesComplete(rules)) return [];
  const joins = rules.map((rule, index) => smartRuleJoin(rule, index, match));
  return games
    .filter(game => {
      let result = false;
      for (let index = 0; index < rules.length; index += 1) {
        // Skip rules whose hit cannot change a left-associative AND/OR chain's current result.
        if (index > 0 && joins[index] === "and" && !result) continue;
        if (index > 0 && joins[index] === "or" && result) continue;
        const hit = matchSmartRule(game, rules[index], now);
        if (index === 0) result = hit;
        else if (joins[index] === "or") result = result || hit;
        else result = result && hit;
      }
      return result;
    })
    .sort(byPlaytime);
}

/** Name/source search shared by the hub grid and Ctrl+A. */
export function filterGames(games, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return games.slice();
  return games.filter(game => game.name.toLowerCase().includes(q) || String(game.source || "").toLowerCase().includes(q));
}

/** Artwork URL for a game media kind ("cover" / "background" / …), cache-busted by updatedAt.
 *  Optional `width` asks main for a pre-filtered Lanczos variant (`?w=`) for cards/tiles/fans. */
export function artworkUrl(game, kind, width) {
  const w = Math.round(Number(width));
  const variant = Number.isFinite(w) && w >= 64 && w <= 3840 ? `&w=${w}` : "";
  return `msp-artwork://art/${game.id}/${kind}?v=${encodeURIComponent(game.updatedAt || "")}${variant}`;
}

/* ---------- hub derivation ---------- */

/** Mode + sub-mode labels ("Multiplayer", "Casual", "Competitive", "Local", "Co-op") in a Playable
 * category name → the mode (and sub-mode) they name; anything else in a Playable category is a genre. */
const MODE_TOKEN = new Map();
for (const mode of MODES) {
  MODE_TOKEN.set(mode.label.toLowerCase(), { mode, sub: null });
  for (const sub of mode.subs || []) MODE_TOKEN.set(sub.label.toLowerCase(), { mode, sub });
}
MODE_TOKEN.set("coop", MODE_TOKEN.get("co-op") || null); // legacy spelling without the hyphen

/** Library hub "Play style" rows — one collection per connectivity choice the wizard offers. */
export const PLAY_MODE_ROWS = [
  { id: "singleplayer", title: "Singleplayer", icon: "👤" },
  { id: "multiplayer:casual", title: "Casual Multiplayer", icon: "🐉" },
  { id: "multiplayer:competitive", title: "Competitive Multiplayer", icon: "🐦" },
  { id: "multiplayer", title: "Multiplayer", icon: "👥" },
  { id: "local", title: "Local Co-op", icon: "🛋️" },
];

/**
 * explorer(): { total, categories: [{ id, prefix, parts: [{ icon, text }], games }] }
 * → { games (with genres/stores/modes facets), playstyle, stores, uncategorised, genreTitles, storeTitles, totalBytes }
 */
export function deriveHub(data) {
  const categories = (data && data.categories) || [];
  const gamesById = new Map();
  const genres = new Map();
  const scopedGenres = { singleplayer: new Map(), local: new Map() };
  const stores = new Map();
  const modeBuckets = new Map();
  const facets = new Map();
  const facetOf = id => {
    if (!facets.has(id)) facets.set(id, { genres: new Set(), stores: new Set(), modes: new Set() });
    return facets.get(id);
  };
  const addGames = (map, key, title, icon, list) => {
    if (!map.has(title)) map.set(title, { key, title, icon, games: new Map() });
    const bucket = map.get(title);
    for (const game of list) bucket.games.set(game.id, game);
  };

  for (const cat of categories) {
    const prefix = String(cat.prefix || "").toLowerCase();
    const parts = cat.parts || [];
    for (const game of cat.games || []) gamesById.set(game.id, game);

    if (prefix === "playable") {
      let genre = null;
      let modeDef = null;
      let subDef = null;
      for (const part of parts) {
        const text = String(part.text || "").trim();
        if (!text) continue;
        const hit = MODE_TOKEN.get(text.toLowerCase());
        if (hit) {
          if (hit.sub) {
            subDef = hit.sub;
            if (!modeDef) modeDef = hit.mode;
          } else {
            modeDef = hit.mode;
          }
          for (const game of cat.games || []) {
            const facet = facetOf(game.id);
            facet.modes.add(modeLabel(hit.mode));
            if (hit.sub && hit.mode.id === "multiplayer") facet.modes.add(hit.sub.label);
          }
          continue;
        }
        if (!genre) genre = { title: text, icon: part.icon || "" };
      }
      // Multiplayer is a play style only — Casual / Competitive Multiplayer, never a genre card.
      if (modeDef && modeDef.id === "multiplayer") genre = null;
      // Play style rows: Singleplayer, Casual Multiplayer, Competitive Multiplayer, Local Co-op
      if (modeDef) {
        const id = modeDef.id === "multiplayer" ? (subDef ? `${modeDef.id}:${subDef.id}` : modeDef.id) : modeDef.id;
        if (!modeBuckets.has(id)) modeBuckets.set(id, { key: `mode:${id}`, games: new Map() });
        const bucket = modeBuckets.get(id);
        for (const game of cat.games || []) bucket.games.set(game.id, game);
      }
      if (!genre) continue;
      addGames(genres, `genre:${genre.title}`, genre.title, genre.icon, cat.games || []);
      for (const game of cat.games || []) facetOf(game.id).genres.add(genre.title);
      // the Singleplayer / Local rows show genre cards scoped to their own play style
      const scope = modeDef && (modeDef.id === "singleplayer" || modeDef.id === "local") ? modeDef.id : null;
      if (scope) addGames(scopedGenres[scope], `genre:${scope}:${genre.title}`, genre.title, genre.icon, cat.games || []);
    } else if (prefix === "store") {
      const title = parts.map(part => String(part.text || "").trim()).filter(Boolean).join(" ");
      if (!title) continue;
      addGames(stores, `store:${title}`, title, "", cat.games || []);
      for (const game of cat.games || []) facetOf(game.id).stores.add(title);
    }
  }

  const games = [...gamesById.values()].map(game => {
    const facet = facetOf(game.id);
    const storedGenres = Array.isArray(game.storedGenres) ? game.storedGenres : [];
    const tags = Array.isArray(game.tags) ? game.tags : [];
    const signature = matchSignature({ genres: storedGenres, tags, tagVotes: game.tagVotes || null });
    return {
      ...game,
      genres: [...facet.genres],
      stores: [...facet.stores],
      modes: [...facet.modes],
      storedGenres,
      tags,
      signature: signature ? signature.label : "",
    };
  });
  // collections expose the enriched games (facets attached) so tiles can show their genres
  const enriched = new Map(games.map(game => [game.id, game]));
  // Owned-but-not-installed games (store-account imports) live in Store views, search, the
  // Completed/Abandoned status rows, and smart collections whose rules mention status/completed
  // (smartPool); every other collection (genre, play style, uncategorised, All games) is
  // installed-only.
  const isInstalled = game => game.installed !== false;
  const installedGames = games.filter(isInstalled);

  const collectionOf = (bucket, installedOnly = false) => {
    const list = [...bucket.games.values()]
      .map(game => enriched.get(game.id) || game)
      .filter(game => !installedOnly || isInstalled(game))
      .sort(byPlaytime);
    return {
      key: bucket.key,
      title: bucket.title,
      icon: bucket.icon || "",
      games: list,
      bytes: list.reduce((sum, game) => sum + (game.sizeBytes || 0), 0),
    };
  };

  const byCount = (a, b) => b.games.length - a.games.length || a.title.localeCompare(b.title);
  const playstyle = [...genres.values()]
    .map(bucket => collectionOf(bucket, true))
    .filter(collection => collection.games.length)
    .sort(byCount);

  const modes = PLAY_MODE_ROWS.filter(def => modeBuckets.has(def.id))
    .map(def => {
      const bucket = modeBuckets.get(def.id);
      return collectionOf({ key: bucket.key, title: def.title, icon: def.icon, games: bucket.games }, true);
    })
    .filter(collection => collection.games.length);

  const covered = new Set();
  for (const collection of playstyle) for (const game of collection.games) covered.add(game.id);
  // multiplayer games have no genre, but their play-style bucket still covers them
  for (const [id, bucket] of modeBuckets) {
    if (id !== "multiplayer" && !id.startsWith("multiplayer:")) continue;
    for (const game of bucket.games.values()) covered.add(game.id);
  }
  const loose = installedGames.filter(game => !covered.has(game.id)).sort(byPlaytime);
  const uncategorised = {
    key: "uncat",
    title: UNCATEGORISED,
    icon: "",
    games: loose,
    bytes: loose.reduce((sum, game) => sum + (game.sizeBytes || 0), 0),
  };

  // Stores keep every owned game; bytes count what is installed on disk
  const storeCollections = [...stores.values()]
    .map(bucket => {
      const collection = collectionOf(bucket);
      const installed = collection.games.filter(isInstalled);
      return {
        ...collection,
        installedCount: installed.length,
        bytes: installed.reduce((sum, game) => sum + (game.sizeBytes || 0), 0),
      };
    })
    .sort(byCount);

  // Hub home rows: Multiplayer (Casual / Competitive cards), Singleplayer and Local (genre cards).
  const genreRow = scope =>
    [...scopedGenres[scope].values()]
      .map(bucket => collectionOf(bucket, true))
      .filter(collection => collection.games.length)
      .sort(byCount);
  const rowUncategorised = scope => {
    const modeBucket = modeBuckets.get(scope);
    if (!modeBucket) return null;
    // only the scope's own genre cards count as covering: a genre-less singleplayer game that also
    // sits in a multiplayer category still belongs in the Singleplayer row
    const scopedCovered = new Set();
    for (const bucket of scopedGenres[scope].values()) for (const id of bucket.games.keys()) scopedCovered.add(id);
    const list = [...modeBucket.games.values()]
      .map(game => enriched.get(game.id) || game)
      .filter(game => isInstalled(game) && !scopedCovered.has(game.id))
      .sort(byPlaytime);
    if (!list.length) return null;
    return {
      key: `uncat:${scope}`,
      title: UNCATEGORISED,
      icon: "",
      games: list,
      bytes: list.reduce((sum, game) => sum + (game.sizeBytes || 0), 0),
    };
  };
  const rows = {
    multiplayer: modes.filter(item => item.key === "mode:multiplayer" || item.key.startsWith("mode:multiplayer:")),
    singleplayer: [...genreRow("singleplayer"), rowUncategorised("singleplayer")].filter(Boolean),
    local: [...genreRow("local"), rowUncategorised("local")].filter(Boolean),
  };

  // Completed row: one card per year-quarter the games were finished in, newest quarter first.
  // Status rows are the one exception to the installed-only rule: a game can be completed or
  // abandoned long after its install was deleted, so every library entry with that status stays.
  const completedBuckets = new Map();
  for (const game of games) {
    const period = statusPeriod(game);
    if (!period) continue;
    if (!completedBuckets.has(period)) {
      const [year, q] = period.split(" ");
      completedBuckets.set(period, { key: `completed:${year}:${q.slice(1)}`, title: `${year} · ${q}`, icon: "🏆", games: new Map() });
    }
    completedBuckets.get(period).games.set(game.id, game);
  }
  const periodRank = period => {
    const [year, q] = period.split(" ");
    return Number(year) * 10 + Number(String(q).replace(/^Q/i, ""));
  };
  const completedPeriods = [...completedBuckets.keys()].sort((a, b) => periodRank(b) - periodRank(a));
  const nowPeriod = currentPeriod();
  const thisPeriod = periodLabel(nowPeriod.year, nowPeriod.quarter);
  const completed = completedPeriods.map(period => collectionOf(completedBuckets.get(period)));

  // Abandoned row: one card for every library game the user dropped (no periods — you either
  // abandoned it or you didn't), installed or not.
  const abandonedGames = games.filter(game => isStatus(game, "Abandoned")).sort(byPlaytime);
  const abandoned = abandonedGames.length
    ? [
        collectionOf(
          { key: "abandoned", title: "Abandoned", icon: "🚫", games: new Map(abandonedGames.map(game => [game.id, game])) }
        ),
      ]
    : [];

  const all = [...installedGames].sort(byPlaytime);
  return {
    games,
    installedGames,
    all: { key: "all", title: "All games", icon: "", games: all, bytes: all.reduce((sum, game) => sum + (game.sizeBytes || 0), 0) },
    playstyle: uncategorised.games.length ? [...playstyle, uncategorised] : playstyle,
    modes,
    rows: { ...rows, completed, abandoned },
    completedPeriods: completedPeriods.includes(thisPeriod) ? completedPeriods : [thisPeriod, ...completedPeriods],
    stores: storeCollections,
    uncategorised,
    genreTitles: playstyle.map(collection => collection.title),
    modeTitles: modes.map(collection => collection.title),
    storeTitles: storeCollections.map(collection => collection.title),
    storedGenreTitles: [...new Set(games.flatMap(game => game.storedGenres))].sort((a, b) => a.localeCompare(b)),
    tagTitles: [...new Set(games.flatMap(game => game.tags))].sort((a, b) => a.localeCompare(b)),
    signatureTitles: [...new Set(games.map(game => game.signature).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    totalBytes: all.reduce((sum, game) => sum + (game.sizeBytes || 0), 0),
  };
}

/** Compact human size: 1.7 TB, 360 GB, 56 MB. */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)} TB`;
  if (n >= 1e9) return `${Math.round(n / 1e9).toLocaleString()} GB`;
  if (n > 0) return `${Math.max(1, Math.round(n / 1e6))} MB`;
  return "";
}

/** Collection by key (all / genre:<name> / mode:<id> / store:<name> / uncat). */
export function collectionByKey(hub, key) {
  if (!hub) return null;
  if (key === "all") return hub.all;
  if (key === "uncat") return hub.uncategorised;
  const rows = hub.rows
    ? [...hub.rows.multiplayer, ...hub.rows.singleplayer, ...hub.rows.local, ...(hub.rows.completed || []), ...(hub.rows.abandoned || [])]
    : [];
  return (
    rows.find(c => c.key === key) ||
    hub.playstyle.find(c => c.key === key) ||
    (hub.modes || []).find(c => c.key === key) ||
    hub.stores.find(c => c.key === key) ||
    null
  );
}
