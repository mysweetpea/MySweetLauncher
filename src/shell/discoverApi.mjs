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

export function cacheRead(key) {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.data !== undefined ? parsed : null;
  } catch {
    return null;
  }
}

export function cacheWrite(key, data) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // quota exceeded — skip caching, not fatal
  }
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

/** Fetch a game detail. On failure falls back to the cached copy and flags `cached: true`. */
export async function getGame(appid) {
  const key = `game:${appid}`;
  try {
    const data = await request(`/api/game/${encodeURIComponent(appid)}`);
    cacheWrite(key, data);
    return { data, cached: false, at: Date.now(), error: "" };
  } catch (error) {
    const cached = cacheRead(key);
    if (cached) return { data: cached.data, cached: true, at: cached.at, error: error.message };
    throw error;
  }
}

/** Steam extras (news, players, reviews, trailers, optional IGDB) for a Steam appid. Cached like detail. */
export async function getExtras(appid) {
  const key = `extras:${appid}`;
  try {
    const data = await request(`/api/game/${encodeURIComponent(appid)}/extras`);
    cacheWrite(key, data);
    return { data, cached: false, error: "" };
  } catch (error) {
    const cached = cacheRead(key);
    if (cached) return { data: cached.data, cached: true, error: error.message };
    throw error;
  }
}

/** KHInsider soundtrack for a game title (album + per-track mp3 URLs). Lazy-loaded: not cached locally. */
export async function getSoundtrack(name) {
  const data = await request(`/api/soundtrack?name=${encodeURIComponent(String(name || ""))}`, { timeoutMs: 30000 });
  return data && typeof data === "object" ? data : { album: null, alternatives: [] };
}

/** FLiNG trainer lookup for a game title. Lazy-loaded: not cached locally. */
export async function getTrainers(name) {
  const data = await request(`/api/trainers?name=${encodeURIComponent(String(name || ""))}`, { timeoutMs: 20000 });
  return data && typeof data === "object" ? data : { supported: false, trainer: null, searchUrl: "" };
}

/** Featured Steam categories for the Home page (specials, top sellers, new releases). Cached like detail. */
export async function getFeatured() {
  const key = "featured:us";
  try {
    const data = await request("/api/home/featured");
    cacheWrite(key, data);
    return { data, cached: false, error: "" };
  } catch (error) {
    const cached = cacheRead(key);
    if (cached) return { data: cached.data, cached: true, error: error.message };
    throw error;
  }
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
