/**
 * Discovery service client + local metadata cache (Phase 7).
 *
 * Talks to MySweetLauncher-services (public, keyless, cached endpoints) and keeps
 * the last fetched detail/guides in localStorage so a game page still renders when
 * the service is unreachable. `msp:servicesUrl` overrides the base URL (local dev
 * / tests); the default is the deployed service.
 */

export const DEFAULT_SERVICES_URL = "https://launcher.mysweetpea.cc";
const BASE_KEY = "msp:servicesUrl";
const CACHE_PREFIX = "msp:meta:v1:";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Default freshness windows before SWR revalidates in the background (cached data still renders instantly). */
export const EXTRAS_FRESH_MS = 2 * 60 * 1000; // live players count / news refresh after 2 min without blocking paint
export const GAME_FRESH_MS = 6 * 60 * 60 * 1000; // HLTB, synopsis, screenshots, ratings
export const FEATURED_FRESH_MS = 5 * 60 * 1000;
export const LAZY_FRESH_MS = DAY_MS; // soundtrack lookup and trainer lookup rarely change
const MAX_CACHE_AGE_MS = 7 * DAY_MS; // cached copies older than 7 days are not served as primary data (still used offline)
const FAILED_RETRY_MS = 60 * 1000; // a failed background refresh backs off for 1 min so rapid open/close never hammers the service
const MEM_MAX_ENTRIES = 400;

function storage() {
  try {
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch {
    // blocked storage — caching degrades to off
  }
  return null;
}

export function servicesUrl() {
  const store = storage();
  const override = store && store.getItem(BASE_KEY);
  return (override || DEFAULT_SERVICES_URL).replace(/\/+$/, "");
}

/** Per-storage-instance memory cache (WeakMap so a replaced/cleared storage object never leaks stale entries). */
const MEM_BY_STORE = new WeakMap();
const INFLIGHT = new Map(); // key -> Promise of fresh fetch (single-flight dedupe for concurrent callers)
const LISTENERS = new Map(); // key -> Set<fn(data, entry)> notified after cacheWrite
const FAIL_AT = new Map(); // key -> timestamp of last failed fetch

function memStore(store) {
  if (!store) return null;
  let map = MEM_BY_STORE.get(store);
  if (!map) {
    map = new Map();
    MEM_BY_STORE.set(store, map);
  }
  return map;
}

export function cacheRead(key) {
  const store = storage();
  if (!store) return null;
  const mem = memStore(store);
  if (mem.has(key)) return mem.get(key);
  try {
    const raw = store.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.data === undefined) return null;
    mem.set(key, parsed);
    if (mem.size > MEM_MAX_ENTRIES) mem.delete(mem.keys().next().value);
    return parsed;
  } catch {
    return null;
  }
}

export function cacheWrite(key, data) {
  const entry = { at: Date.now(), data };
  const store = storage();
  const mem = memStore(store);
  if (mem) {
    mem.set(key, entry);
    while (mem.size > MEM_MAX_ENTRIES) mem.delete(mem.keys().next().value);
  }
  try {
    if (store) store.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // quota exceeded — memory cache still serves this session
  }
  const subs = LISTENERS.get(key);
  if (subs) {
    for (const fn of [...subs]) {
      try {
        fn(entry.data, entry);
      } catch {
        // a listener throwing must never break caching or other listeners
      }
    }
  }
  return entry;
}

/** Synchronous cached lookup ({ at, data } | null) — safe to seed React state on first render. */
export function peekCache(key) {
  return cacheRead(key);
}

/** Subscribe to cache refreshes for `key` (fired whenever fresh network data is written). Returns unsubscribe. */
export function subscribeCache(key, fn) {
  if (typeof fn !== "function") return () => {};
  let subs = LISTENERS.get(key);
  if (!subs) {
    subs = new Set();
    LISTENERS.set(key, subs);
  }
  subs.add(fn);
  return () => {
    subs.delete(fn);
    if (!subs.size) LISTENERS.delete(key);
  };
}

/**
 * Stale-while-revalidate fetch shared by detail extras, game detail, soundtrack, and trainers:
 * - fresh cache within `ttlMs` (and !fresh) → returns immediately with zero network traffic;
 * - stale cache (< 7 days old) → returns cached immediately AND revalidates once in the background,
 *   notifying `subscribeCache` listeners when fresh data lands (1-min backoff after failures);
 * - concurrent callers for the same key share one network request;
 * - cache hits report `fromCache: true` (`cached: false`); `cached: true` stays reserved for offline
 *   fallback on failure (with `error`) so UI offline banners never fire on normal cache hits.
 */
async function cachedFetch(key, path, { ttlMs, timeoutMs = 9000, fresh = false } = {}) {
  const now = Date.now();
  const hit = peekCache(key);
  const usable = Boolean(hit && now - (hit.at || 0) <= MAX_CACHE_AGE_MS);

  const runFetch = () => {
    if (INFLIGHT.has(key)) return INFLIGHT.get(key);
    const task = (async () => {
      try {
        const data = await request(path, { timeoutMs });
        FAIL_AT.delete(key);
        cacheWrite(key, data);
        return { data, cached: false, at: Date.now(), error: "" };
      } catch (error) {
        FAIL_AT.set(key, Date.now());
        const cached = peekCache(key);
        if (cached) return { data: cached.data, cached: true, at: cached.at, error: error.message || String(error) };
        throw error;
      } finally {
        INFLIGHT.delete(key);
      }
    })();
    INFLIGHT.set(key, task);
    return task;
  };

  if (!fresh && usable) {
    const age = now - (hit.at || 0);
    if (age >= ttlMs && now - (FAIL_AT.get(key) || 0) >= FAILED_RETRY_MS) {
      runFetch().catch(() => {});
    }
    return { data: hit.data, cached: false, fromCache: true, at: hit.at, stale: age >= ttlMs, error: "" };
  }
  return runFetch();
}

export const trainerCacheKey = name => `trainers:${String(name || "").trim().toLowerCase()}`;
export const soundtrackCacheKey = name => `soundtrack:${String(name || "").trim().toLowerCase()}`;

/** Warm detail caches on intent (tile pointerdown) — joins in-flight requests and skips fresh cache. */
export function prefetchGameDetail(appid) {
  if (!appid) return;
  getExtras(appid).catch(() => {});
  getGame(appid).catch(() => {});
}

async function request(path, { timeoutMs = 9000 } = {}) {
  if (typeof fetch !== "function") throw new Error("fetch is not available in this environment");
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(servicesUrl() + path, {
      signal: controller ? controller.signal : undefined,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`the discovery service answered HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (error && error.name === "AbortError") throw new Error("the discovery service did not answer in time");
    if (error && /answered HTTP/.test(error.message)) throw error;
    throw new Error("the discovery service is unreachable");
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function searchGames(query) {
  const data = await request(`/api/search?q=${encodeURIComponent(query)}`);
  return Array.isArray(data.results) ? data.results : [];
}

/** IGN search (add-game wizard): every matching game with platforms + release dates. */
export async function searchIgn(query) {
  const data = await request(`/api/ign/search?q=${encodeURIComponent(query)}`);
  return Array.isArray(data.results) ? data.results : [];
}

/**
 * Epic Games Store catalog metadata (Epic-only titles like Fortnite) — cached server-side.
 * Returns the raw catalog payload `{ matched, title, artwork, … }` (not the `{ data }` envelope
 * the Steam/IGN getters use), with `cached: true` when served from the local fallback cache.
 */
export async function getEpicGame(name, namespace = "") {
  const title = String(name || "").trim();
  const ns = String(namespace || "").trim();
  const key = `epic:${ns.toLowerCase()}:${title.toLowerCase()}`;
  const params = new URLSearchParams({ name: title });
  if (ns) params.set("namespace", ns);
  try {
    const data = await request(`/api/epic/game?${params.toString()}`, { timeoutMs: 15000 });
    cacheWrite(key, data);
    return data;
  } catch (error) {
    const cached = cacheRead(key);
    if (cached) return { ...cached.data, cached: true };
    throw error;
  }
}

/** Compact Epic Games Store catalog search rows for the metadata picker. */
export async function searchEpic(query) {
  const data = await request(`/api/epic/search?q=${encodeURIComponent(String(query || "").trim())}`, { timeoutMs: 15000 });
  return Array.isArray(data.results) ? data.results : [];
}

/** SteamDB-style genres + user tags + play-style suggestion for the "How you play" step. */
export async function getHowToPlay(name, appid = "") {
  const params = new URLSearchParams({ name: String(name || "") });
  if (appid) params.set("appid", String(appid));
  const data = await request(`/api/how-to-play?${params.toString()}`, { timeoutMs: 12000 });
  return data && typeof data === "object" ? data : { matched: false, genres: [], tags: [], mode: "", sub: "", dlc: [] };
}

/**
 * Artwork image search for the picker: kind = icon | cover | background (Steam CDN + IGN + web images),
 * plus "any" — the unshaped web-only image search used for store icons (no aspect shaping, 50 results).
 */
export async function searchArtwork(query, kind = "cover", page = 1) {
  const params = new URLSearchParams({ q: String(query || "").trim(), kind, page: String(page) });
  const data = await request(`/api/art/search?${params.toString()}`, { timeoutMs: 25000 });
  return data && typeof data === "object" ? data : { results: [] };
}

/**
 * Manual-picker web image search. Runs in the Electron main process against DuckDuckGo
 * from the user's own connection (Playnite-style); no VPS scraping and no API key.
 */
export async function searchWebArtwork(query, kind = "cover") {
  const api = typeof window !== "undefined" && window.electron?.msp?.artwork;
  if (!api || typeof api.webSearch !== "function") {
    throw new Error("Image search needs the app restarted — relaunch MySweetLauncher and try again");
  }
  const data = await api.webSearch(String(query || "").trim(), kind);
  return data && typeof data === "object" ? data : { results: [] };
}

/** Latest build/version list for a batch of Steam appids (library update indicators). */
export async function getBuilds(appids) {
  const ids = [...new Set((Array.isArray(appids) ? appids : []).map(String).filter(id => /^\d+$/.test(id)))];
  if (!ids.length) return {};
  const out = {};
  for (let start = 0; start < ids.length; start += 60) {
    const chunk = ids.slice(start, start + 60);
    const data = await request(`/api/builds?appids=${chunk.join(",")}`, { timeoutMs: 25000 });
    if (data && data.builds && typeof data.builds === "object") Object.assign(out, data.builds);
  }
  return out;
}

/** IGN game detail by slug (description, review, HLTB, release dates per platform). Cached like getGame. */
export async function getIgnGame(slug, region = "") {
  const key = `ign:${slug}:${region}`;
  const query = region ? `?region=${encodeURIComponent(region)}` : "";
  try {
    const data = await request(`/api/ign/game/${encodeURIComponent(slug)}${query}`, { timeoutMs: 12000 });
    cacheWrite(key, data);
    return { data, cached: false, at: Date.now(), error: "" };
  } catch (error) {
    const cached = cacheRead(key);
    if (cached) return { data: cached.data, cached: true, at: cached.at, error: error.message };
    throw error;
  }
}

/** Fetch a game detail (SWR: cached copy renders instantly, stale copy refreshes in background). Pass `{ fresh: true }` to force network. */
export function getGame(appid, { ttlMs = GAME_FRESH_MS, timeoutMs = 9000, fresh = false } = {}) {
  return cachedFetch(`game:${appid}`, `/api/game/${encodeURIComponent(appid)}`, { ttlMs, timeoutMs, fresh });
}

/** Steam extras (news, players, reviews, trailers, optional IGDB) — SWR cached so Media/players/reviews render instantly. */
export function getExtras(appid, { ttlMs = EXTRAS_FRESH_MS, timeoutMs = 9000, fresh = false } = {}) {
  return cachedFetch(`extras:${appid}`, `/api/game/${encodeURIComponent(appid)}/extras`, { ttlMs, timeoutMs, fresh });
}

/** KHInsider soundtrack for a game title (album + per-track mp3 URLs). Cached locally + SWR. */
export async function getSoundtrack(name) {
  const res = await cachedFetch(soundtrackCacheKey(name), `/api/soundtrack?name=${encodeURIComponent(String(name || ""))}`, {
    ttlMs: LAZY_FRESH_MS,
    timeoutMs: 30000,
  });
  const data = res.data;
  return data && typeof data === "object" ? data : { album: null, alternatives: [] };
}

/** FLiNG trainer lookup for a game title. Cached locally + SWR. */
export async function getTrainers(name) {
  const res = await cachedFetch(trainerCacheKey(name), `/api/trainers?name=${encodeURIComponent(String(name || ""))}`, {
    ttlMs: LAZY_FRESH_MS,
    timeoutMs: 20000,
  });
  const data = res.data;
  return data && typeof data === "object" ? data : { supported: false, trainer: null, searchUrl: "" };
}

/** Featured Steam categories for the Home page (specials, top sellers, new releases). SWR cached. */
export function getFeatured({ ttlMs = FEATURED_FRESH_MS, timeoutMs = 9000, fresh = false } = {}) {
  return cachedFetch("featured:us", "/api/home/featured", { ttlMs, timeoutMs, fresh });
}

export async function getGuides() {
  try {
    const data = await request("/api/guides");
    const guides = Array.isArray(data.guides) ? data.guides : [];
    cacheWrite("guides", { guides });
    return { guides, cached: false, at: Date.now(), error: "" };
  } catch (error) {
    const cached = cacheRead("guides");
    if (cached) return { guides: cached.data.guides || [], cached: true, at: cached.at, error: error.message };
    throw error;
  }
}

export function clearMetadataCache() {
  const store = storage();
  const mem = memStore(store);
  if (mem) mem.clear();
  if (!store) return;
  try {
    const keys = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // ignore
  }
}
