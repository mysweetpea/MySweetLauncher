/**
 * "New" marks for the hub: games that were added or imported and not yet seen inside each collection.
 *
 * localStorage `msp:newMarks:v1` = { games: { [gameId]: markedAt }, seen: { [collectionKey]: { [gameId]: 1 } } }.
 * A collection card shows "N new" for games it contains that are still unseen for that collection;
 * opening the collection marks them seen there only (other collections keep their own badge).
 */
export const NEW_MARKS_KEY = "msp:newMarks:v1";
export const NEW_MARKS_EVENT = "msp:new-marks";
const MAX_GAMES = 200;

function fresh() {
  return { games: {}, seen: {} };
}

export function readNewMarks() {
  try {
    const raw = JSON.parse(localStorage.getItem(NEW_MARKS_KEY) || "null");
    if (raw && typeof raw === "object" && raw.games && typeof raw.games === "object") {
      return { games: raw.games, seen: raw.seen && typeof raw.seen === "object" ? raw.seen : {} };
    }
  } catch {
    // unreadable/storage blocked → no marks
  }
  return fresh();
}

function write(state) {
  try {
    localStorage.setItem(NEW_MARKS_KEY, JSON.stringify(state));
  } catch {
    // storage full or blocked: the badge just won't persist
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(NEW_MARKS_EVENT));
    } catch {
      // no window (tests)
    }
  }
}

/** Fresh marks state with the given game ids stamped now (payload builder shared with tests). */
export function newMarksPayload(ids, now = Date.now()) {
  const games = {};
  for (const id of new Set((Array.isArray(ids) ? ids : [ids]).filter(id => typeof id === "string" && id))) {
    games[id] = now;
  }
  return { games, seen: {} };
}

/** Mark freshly added/imported game ids as new. */
export function markNewGames(ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(id => typeof id === "string" && id))];
  if (!list.length) return;
  const state = readNewMarks();
  const now = Date.now();
  for (const id of list) state.games[id] = now;
  const all = Object.keys(state.games);
  if (all.length > MAX_GAMES) {
    all
      .sort((a, b) => state.games[a] - state.games[b])
      .slice(0, all.length - MAX_GAMES)
      .forEach(id => delete state.games[id]);
  }
  for (const key of Object.keys(state.seen)) {
    const seen = state.seen[key] || {};
    for (const id of Object.keys(seen)) if (!(id in state.games)) delete seen[id];
    if (!Object.keys(seen).length) delete state.seen[key];
  }
  write(state);
}

/** How many of a collection's games are new and unseen in that collection. */
export function newCountFor(key, gameIds, state) {
  if (!key || !Array.isArray(gameIds)) return 0;
  const marks = state || readNewMarks();
  const seen = marks.seen[key] || {};
  let count = 0;
  for (const id of gameIds) if (marks.games[id] && !seen[id]) count++;
  return count;
}

/** Opening a collection clears its badge: all of its currently-new games count as seen there. */
export function markCollectionSeen(key, gameIds) {
  if (!key || !Array.isArray(gameIds)) return 0;
  const state = readNewMarks();
  const seen = state.seen[key] || {};
  let added = 0;
  for (const id of gameIds) {
    if (state.games[id] && !seen[id]) {
      seen[id] = 1;
      added++;
    }
  }
  if (added) {
    state.seen[key] = seen;
    write(state);
  }
  return added;
}
