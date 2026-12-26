/**
 * Steam store assets for an app id, from Steam's public IStoreBrowseService.
 *
 * Steam moved newer titles' artwork off cdn.cloudflare.steamstatic.com/steam/apps/<id>/…
 * onto hashed store_item_assets paths, so the old static file names 404 for new releases
 * (007 First Light, app 3768760, has no library_600x900_2x.jpg on the old CDN). The store
 * browse endpoint returns the current asset paths without an API key; results are cached.
 */

const ASSET_BASE = "https://shared.akamai.steamstatic.com/store_item_assets/";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 200;
// Spacewar (480) is the placeholder app id cracks/emulators use; it is not a real catalog title.
const SPACEWAR_APPID = "480";
const cache = new Map();
const inFlight = new Map();

function digitsOf(value) {
  return /^\d{1,12}$/.test(String(value || "").trim()) ? String(value).trim() : "";
}

function assetUrl(format, asset, appid) {
  if (!asset) return "";
  const name = String(asset).trim();
  if (!name) return "";
  if (/^https?:\/\//i.test(name)) return name;
  const fmt = String(format || "").trim();
  if (fmt.includes("${FILENAME}") || fmt.includes("${APPID}")) {
    // Function replacers avoid `$&`-style substitution in asset names; fill both known tokens.
    const filled = fmt.replaceAll("${FILENAME}", () => name).replaceAll("${APPID}", () => String(appid || ""));
    return /^https?:\/\//i.test(filled) ? filled : ASSET_BASE + filled.replace(/^\/+/, "");
  }
  return ASSET_BASE + `steam/apps/${appid}/${name.replace(/^\/+/, "")}`;
}

/** Pick the useful URLs out of one GetItems store_item payload. */
function mapAssets(item, appid) {
  const assets = (item && item.assets) || {};
  const fmt = assets.asset_url_format || `steam/apps/${appid}/\${FILENAME}`;
  const url = key => assetUrl(fmt, assets[key], appid);
  const cover = url("library_capsule_2x") || url("library_capsule") || "";
  const coverFallback = url("library_capsule") || "";
  const backgroundRaw = url("raw_page_background") || "";
  const backgroundGenerated = url("page_background") || "";
  let background = backgroundRaw || backgroundGenerated || "";
  if (!background && item && item.background && item.background.url) background = String(item.background.url);
  const backgroundUltra = url("library_hero_2x") || url("library_hero") || "";
  const community = String(assets.community_icon || "").trim();
  const icon = /^[a-f0-9]{20,64}$/i.test(community)
    ? `https://shared.akamai.steamstatic.com/community_assets/images/apps/${appid}/${community}_full.jpg`
    : url("community_icon");
  if (![cover, coverFallback, background, backgroundUltra, icon].some(Boolean)) return null;
  return {
    appid,
    cover,
    coverFallback,
    backgroundRaw,
    backgroundGenerated,
    background,
    backgroundUltra,
    icon,
    lastModified: Number(assets.last_modified) || 0,
  };
}

/**
 * Current official Steam artwork URLs for an app id. Returns null when the
 * app id is invalid or Steam has no assets / cannot be reached (callers fall
 * back to the legacy CDN paths). Never throws.
 */
async function steamAssets(rawAppid, { fetchImpl = globalThis.fetch, now = Date.now, ttlMs = CACHE_TTL_MS, missTtlMs = NEGATIVE_TTL_MS } = {}) {
  const appid = digitsOf(rawAppid);
  if (!appid || appid === SPACEWAR_APPID) return null;
  const cached = cache.get(appid);
  if (cached && now() - cached.at < (cached.value ? ttlMs : missTtlMs)) return cached.value;
  if (typeof fetchImpl !== "function") return null;
  if (inFlight.has(appid)) return inFlight.get(appid);
  const task = (async () => {
    const payload = {
      ids: [{ appid: Number(appid) }],
      context: { language: "english", country_code: "US" },
      data_request: { include_assets: true },
    };
    const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(payload))}`;
    let value = null;
    try {
      const response = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (response && response.ok) {
        const data = await response.json();
        const items = data && data.response && data.response.store_items;
        const item = Array.isArray(items) ? items.find(entry => entry && entry.assets) || items[0] : null;
        if (item) value = mapAssets(item, appid);
      } else if (response && !response.ok) {
        // Surface transient Steam failures so artwork gaps can be diagnosed; still cached briefly.
        console.warn(`[steam-assets] app ${appid}: HTTP ${response.status || "error"}`);
      }
    } catch (error) {
      value = null;
      console.warn(`[steam-assets] app ${appid}: ${(error && error.message) || error}`);
    }
    // Cache misses briefly too: an offline moment must not hammer Steam for every game.
    const at = now();
    for (const [key, entry] of cache) {
      if (at - entry.at > (entry.value ? ttlMs : missTtlMs)) cache.delete(key);
    }
    // Re-inserting refreshes recency and avoids evicting an unrelated entry on a refetch.
    cache.delete(appid);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(appid, { at, value });
    return value;
  })();
  inFlight.set(appid, task);
  try {
    return await task;
  } finally {
    if (inFlight.get(appid) === task) inFlight.delete(appid);
  }
}

function clearSteamAssetsCache() {
  cache.clear();
  inFlight.clear();
}

module.exports = { steamAssets, clearSteamAssetsCache, mapAssets };
