/**
 * Hub artwork cycling: the All-games cover fan and the collection decks rotate through their
 * games on a timer. New games come first — a freshly added entry is the artwork that shows.
 */

/** How long the hero cover fan holds a game before it shifts to the next one. */
export const HERO_CYCLE_MS = 5000;
/** The hub-home "All games" banner turns through the installed games' backdrops on this cadence. */
export const HOME_HERO_CYCLE_MS = 9000;

/** Collection cards turn much slower — many decks rotate at once. */
export const COLLECTION_CYCLE_MS = 150000;

/** Default (derived from the ms cycle) + floor for the Collection artwork duration setting. */
export const COLLECTION_CYCLE_DEFAULT_SEC = COLLECTION_CYCLE_MS / 1000;
export const COLLECTION_CYCLE_MIN_SEC = 5;

/** Newest-added games first (createdAt, newest → oldest); everything else keeps the caller's order. */
export function artOrder(games) {
  const list = Array.isArray(games) ? games : [];
  return list
    .map((game, index) => ({ game, index, at: Date.parse(game && game.createdAt) || 0 }))
    .sort((a, b) => b.at - a.at || a.index - b.index)
    .map(entry => entry.game);
}
