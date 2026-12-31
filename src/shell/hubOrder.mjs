/**
 * Hub ordering state — the home rows (Smart collections, Multiplayer, Singleplayer, Local, Store),
 * the cards inside each row, and the games inside a collection view can all be dragged into any
 * order; every order is remembered in localStorage.
 */
export const HUB_ROWS = ["smart", "multiplayer", "singleplayer", "local", "completed", "abandoned", "store"];
/** The Smart collections row always leads the hub — nothing may be dragged above it. */
export const PINNED_TOP_ROW = "smart";
export const HUB_ORDER_KEY = "msp:hubRowOrder:v1";
export const HUB_CARD_ORDER_KEY = "msp:hubCardOrder:v1";
export const COLLECTION_ORDER_KEY = "msp:collectionOrder:v1";
export const COLLECTION_ORDER_EVENT = "msp:collection-order";

/**
 * Smart collections first, then the rows the saved order has never seen (a status row appearing
 * for the first time opens at the top instead of trailing at the bottom), then the saved order
 * itself. Unknown ids are dropped and duplicates removed.
 */
export function normalizeRowOrder(saved) {
  const list = Array.isArray(saved)
    ? saved.filter((id, index, arr) => HUB_ROWS.includes(id) && id !== PINNED_TOP_ROW && arr.indexOf(id) === index)
    : [];
  const fresh = HUB_ROWS.filter(id => id !== PINNED_TOP_ROW && !list.includes(id));
  return [PINNED_TOP_ROW, ...fresh, ...list];
}

export function readRowOrder() {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return normalizeRowOrder(null);
    const raw = localStorage.getItem(HUB_ORDER_KEY);
    return normalizeRowOrder(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeRowOrder(null);
  }
}

export function writeRowOrder(order) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(HUB_ORDER_KEY, JSON.stringify(order));
    }
  } catch {
    // storage unavailable (private mode / quota) — the order still applies for this session
  }
}

/** Move id `from` directly before `to` (or after it when `after`) — new array, same ref on a no-op. */
export function moveRow(order, from, to, after = false) {
  if (from === PINNED_TOP_ROW || from === to || !order.includes(from) || !order.includes(to)) return order;
  const rest = order.filter(id => id !== from);
  const at = rest.indexOf(to);
  rest.splice(after ? at + 1 : at, 0, from);
  // whatever the drop target, Smart collections stays the first row
  const smartAt = rest.indexOf(PINNED_TOP_ROW);
  const movedAt = rest.indexOf(from);
  if (smartAt >= 0 && movedAt < smartAt) {
    rest.splice(movedAt, 1);
    rest.splice(rest.indexOf(PINNED_TOP_ROW) + 1, 0, from);
  }
  // a move that ends up in the same position is a no-op — keep the original ref (length check
  // covers an input order that carried duplicates, where filter() shortens rest)
  return rest.length === order.length && rest.every((id, index) => id === order[index]) ? order : rest;
}

/** Stable partition: saved keys first, everything else keeps the incoming order. */
function orderBy(items, saved, keyOf) {
  if (!Array.isArray(saved) || !saved.length) return items;
  const byKey = new Map(items.map(item => [keyOf(item), item]));
  const out = [];
  for (const key of saved) {
    const item = byKey.get(key);
    if (item) {
      out.push(item);
      byKey.delete(key);
    }
  }
  for (const item of items) if (byKey.has(keyOf(item))) out.push(item);
  return out;
}

/** { scope: [id...] } maps — bad shapes dropped, special object keys refused, duplicates removed. */
const BAD_SCOPES = new Set(["__proto__", "constructor", "prototype"]);

function normalizeOrderMap(parsed, scopeOk = () => true) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out = {};
  for (const [scope, list] of Object.entries(parsed)) {
    if (BAD_SCOPES.has(scope) || !scopeOk(scope) || !Array.isArray(list)) continue;
    out[scope] = list.filter((id, index) => typeof id === "string" && list.indexOf(id) === index);
  }
  return out;
}

function readOrderMap(storageKey, scopeOk = () => true) {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return {};
    return normalizeOrderMap(JSON.parse(localStorage.getItem(storageKey) || "null"), scopeOk);
  } catch {
    return {};
  }
}

function writeOrderMap(storageKey, order) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(storageKey, JSON.stringify(order));
    }
  } catch {
    // storage unavailable — the order still applies for this session
  }
}

/** Card order inside each hub row, keyed by row id — { multiplayer: [cardKey...], store: [...] } */
export const readCardOrder = () => readOrderMap(HUB_CARD_ORDER_KEY, row => HUB_ROWS.includes(row));
export const writeCardOrder = order => writeOrderMap(HUB_CARD_ORDER_KEY, order);

/** Cards in their saved key order; unknown keys keep their natural place (appended in order). */
export const orderCards = (cards, saved) => orderBy(cards, saved, card => card.key);

/** Manual order of the games inside a collection view, keyed by collection / smart id. */
export const readCollectionOrder = () => readOrderMap(COLLECTION_ORDER_KEY);

export function writeCollectionOrder(order) {
  // one normalised map: what lands in storage is what the event carries
  const next = normalizeOrderMap(order);
  writeOrderMap(COLLECTION_ORDER_KEY, next);
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    const event =
      typeof CustomEvent === "function" ? new CustomEvent(COLLECTION_ORDER_EVENT, { detail: next }) : new Event(COLLECTION_ORDER_EVENT);
    try {
      if (!("detail" in event)) event.detail = next;
    } catch {
      // a plain Event that refuses the extra field — listeners fall back to storage
    }
    window.dispatchEvent(event);
  } catch {
    // the announcement is best-effort — this window already has the order in state
  }
}

/** Games in their saved id order; games the order does not know keep the incoming (playtime) order. */
export const orderGames = (games, saved) => orderBy(games, saved, game => game.id);

/** Order scope for a smart collection view — LibraryHub writes it, PlayniteLibrary reads it. */
export const smartOrderScope = id => `smart:${id}`;

/** Hub view key for a query/view pair: search:<q>, <kind>:<id|key>, or "hub". Shared by
 *  LibraryHub and PlayniteLibrary's scroll-return bookkeeping. */
export function hubViewKey(query, view) {
  const q = String(query || "").trim().toLowerCase();
  if (q) return `search:${q}`;
  return view ? `${view.kind}:${view.id || view.key}` : "hub";
}
