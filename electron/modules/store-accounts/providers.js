const EPIC_CLIENT = "34a02cf8f4414e29b15921876da36f9a";
// Public native-launcher client identifier; this is not a user credential.
const EPIC_BASIC = Buffer.from(
  `${EPIC_CLIENT}:daafbccc737745039dffe53d94fc76cf`
).toString("base64");
const EPIC_AUTH =
  "https://account-public-service-prod03.ol.epicgames.com/account/api/oauth";
const API_HOSTS = new Set([
  "api.steampowered.com",
  "store.steampowered.com",
  "steamcommunity.com",
  "embed.gog.com",
  "www.gog.com",
  "account-public-service-prod03.ol.epicgames.com",
  "library-service.live.use1a.on.epicgames.com",
  "catalog-public-service-prod06.ol.epicgames.com",
]);
const LOGIN = {
  steam: "https://store.steampowered.com/login/?redir=account%2F",
  gog: "https://auth.gog.com/auth?client_id=46899977096215655&layout=client2&redirect_uri=https%3A%2F%2Fembed.gog.com%2Fon_login_success%3Forigin%3Dclient&response_type=code",
  epic: `https://www.epicgames.com/id/login?redirectUrl=${encodeURIComponent(`https://www.epicgames.com/id/api/redirect?clientId=${EPIC_CLIENT}&responseType=code`)}`,
};
const ROOTS = {
  steam: ["steampowered.com", "steamcommunity.com", "steamstatic.com"],
  gog: ["gog.com", "gog-statics.com"],
  epic: ["epicgames.com", "hcaptcha.com", "arkoselabs.com"],
};
function allowedNavigation(store, raw) {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      ROOTS[store]?.some(
        root => url.hostname === root || url.hostname.endsWith(`.${root}`)
      )
    );
  } catch {
    return false;
  }
}
function safeId(value) {
  const id = String(value ?? "");
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,599}$/.test(id))
    throw new Error("Invalid store game identifier");
  return id;
}
// Epic accounts that use Unreal Engine also own engine builds, Marketplace and
// Fab assets, plugins and sample projects. Only some of those sit in the "ue"
// namespace, so the catalog categories decide what counts as a game.
const EPIC_NON_GAME_CATEGORIES = new Set([
  "assets",
  "engines",
  "plugins",
  "projects",
  "addons",
  "dlc",
  "digitalextras",
]);

function isEpicGame(info) {
  if (!info || info.mainGameItem) return false;
  const paths = Array.isArray(info.categories)
    ? info.categories
        .map(category => String(category?.path || "").toLowerCase().split("/")[0])
        .filter(Boolean)
    : [];
  if (paths.some(path => EPIC_NON_GAME_CATEGORIES.has(path))) return false;
  // Listings with no categories are kept rather than dropped by guesswork
  return !paths.length || paths.includes("games") || paths.includes("applications");
}

function game(store, id, name) {
  return { store, id: safeId(id), name: String(name || id).slice(0, 300) };
}
function steamIdentity(cookies) {
  for (const cookie of cookies) {
    if (
      cookie.name !== "steamLoginSecure" ||
      !cookie.secure ||
      !["store.steampowered.com", ".steampowered.com"].includes(cookie.domain)
    )
      continue;
    let parts;
    try {
      parts = decodeURIComponent(cookie.value).split("||");
    } catch {
      continue;
    }
    if (/^7656119\d{10}$/.test(parts[0]) && parts[1]?.length > 20)
      return { id: parts[0], token: parts[1] };
  }
  return null;
}

function storeError(message, flags = {}) {
  return Object.assign(new Error(message), flags);
}

// Bounded response bodies and no redirects prevent credentials following a redirect
// to another origin. Errors never include URLs, response bodies, cookies or tokens.
async function request(fetcher, raw, options = {}, signal) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !API_HOSTS.has(url.hostname)
  )
    throw storeError("Invalid store endpoint", { fatal: true });
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 30000);
  try {
    const response = await fetcher(url.href, {
      ...options,
      redirect: "error",
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403)
      throw storeError(
        "Your store session expired or access was denied. Reconnect your account.",
        { reauth: true }
      );
    if (response.status === 429)
      throw storeError("The store is limiting requests. Try again later.", { retryable: true });
    if (!response.ok)
      throw storeError(
        "The store could not complete the request. Try again later.",
        response.status >= 500 ? { retryable: true } : { permanent: true }
      );
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 12 * 1024 * 1024) throw storeError("The store response was too large.", { fatal: true });
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw storeError("The store returned an unexpected response. Reconnect your account.", { fatal: true });
    }
  } catch (error) {
    if (error.retryable || error.reauth || error.fatal || error.permanent) throw error;
    if (signal?.aborted) throw storeError("Account operation cancelled.", { aborted: true });
    throw storeError("Could not reach the store. Check your connection and try again.", { retryable: true });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

async function epicToken(fetcher, credentials, signal) {
  const data = await request(
    fetcher,
    `${EPIC_AUTH}/token`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${EPIC_BASIC}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ ...credentials, token_type: "eg1" }).toString(),
    },
    signal
  );
  if (
    typeof data.access_token !== "string" ||
    typeof data.refresh_token !== "string" ||
    !data.account_id
  )
    throw new Error("Epic sign-in could not be completed. Please try again.");
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    accountId: safeId(data.account_id),
    displayName: String(data.displayName || "Epic account").slice(0, 100),
    expiresAt: Date.now() + Math.max(0, Number(data.expires_in) || 0) * 1000,
  };
}

async function steamNames(json, ids) {
  const names = new Map();
  for (let start = 0; start < ids.length; start += 100) {
    const input = {
      ids: ids.slice(start, start + 100).map(id => ({ appid: Number(id) })),
      context: { language: "english", country_code: "US" },
      data_request: {},
    };
    const data = await json(
      `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?${new URLSearchParams({ input_json: JSON.stringify(input) })}`
    );
    for (const item of data.response?.store_items || [])
      if (item.appid && item.name)
        names.set(String(item.appid), String(item.name).slice(0, 300));
  }
  return names;
}

// The store lookup refuses apps without a storefront page (tools, hidden or
// unreleased apps); the community app list still has their names.
async function steamCommunityNames(json, ids) {
  const names = new Map();
  for (let start = 0; start < ids.length; start += 100) {
    const params = new URLSearchParams();
    ids
      .slice(start, start + 100)
      .forEach((id, index) => params.set(`appids[${index}]`, id));
    const data = await json(
      `https://api.steampowered.com/ICommunityService/GetApps/v1/?${params}`
    );
    for (const item of data.response?.apps || [])
      if (item.appid && item.name)
        names.set(String(item.appid), String(item.name).slice(0, 300));
  }
  return names;
}

// Steam reports "appid_<id>" instead of a title for some owned apps (often
// delisted or recently changed ones), so look those names up separately.
async function steamOwnedNames(json, games) {
  const missing = games
    .filter(item => !item.name || /^(appid_)?\d+$/i.test(item.name))
    .map(item => String(item.appid));
  if (!missing.length) return games;
  const names = new Map();
  for (const lookup of [steamNames, steamCommunityNames]) {
    const ids = missing.filter(id => !names.has(id));
    if (!ids.length) break;
    try {
      for (const [id, name] of await lookup(json, ids)) names.set(id, name);
    } catch (error) {
      if (error.message === "Account operation cancelled.") throw error;
    }
  }
  return games.map(item => {
    const name = names.get(String(item.appid));
    return name ? { ...item, name } : item;
  });
}

// The wishlist only carries app ids, so names come from the store's item lookup.
// It is best-effort: a private or failed wishlist returns null and the caller
// keeps the last one it saw, so library syncs never fail because of it.
async function steamWishlist(json, identity) {
  try {
    const params = new URLSearchParams({
      access_token: identity.token,
      steamid: identity.id,
    });
    const items = (
      await json(
        `https://api.steampowered.com/IWishlistService/GetWishlist/v1/?${params}`
      )
    ).response?.items;
    if (!Array.isArray(items)) return null;
    const wishlist = items
      .slice(0, 5000)
      .map(item => ({
        id: safeId(item.appid),
        addedAt:
          Number(item.date_added) > 0
            ? new Date(item.date_added * 1000).toISOString()
            : null,
      }));
    const names = await steamNames(
      json,
      wishlist.map(item => item.id)
    );
    return wishlist
      .filter(item => names.has(item.id))
      .map(item => ({ ...item, name: names.get(item.id) }));
  } catch (error) {
    if (error.message === "Account operation cancelled.") throw error;
    return null;
  }
}

// Catalog lookups are the expensive part of an Epic sync (one request per library item). Keep the
// trimmed metadata in memory for this app run so refreshes only fetch newly added items.
const EPIC_CATALOG_ATTEMPTS = 3;
const EPIC_CATALOG_CONCURRENCY = 6;
const epicCatalogCache = new Map();
const EPIC_CATALOG_CACHE_MAX = 5000;
function resetEpicCatalogCache() {
  epicCatalogCache.clear();
}

function cacheEpicInfo(key, info) {
  if (epicCatalogCache.has(key)) epicCatalogCache.delete(key);
  else if (epicCatalogCache.size >= EPIC_CATALOG_CACHE_MAX) {
    const oldest = epicCatalogCache.keys().next().value;
    if (oldest !== undefined) epicCatalogCache.delete(oldest);
  }
  epicCatalogCache.set(key, info);
}

/** Abort-aware sleep for retry backoff. */
function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(storeError("Account operation cancelled.", { aborted: true }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(storeError("Account operation cancelled.", { aborted: true }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Bounded-concurrency runner: runs at most `limit` workers over items, abort-aware. */
async function pool(items, limit, worker, signal) {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  let index = 0;
  let failure = null;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length && !failure) {
      if (controller.signal.aborted) {
        failure = failure || storeError("Account operation cancelled.", { aborted: true });
        break;
      }
      const item = items[index++];
      try {
        await worker(item, controller.signal);
      } catch (error) {
        if (!failure) failure = error;
        controller.abort();
        break;
      }
    }
  });
  try {
    await Promise.all(runners);
  } finally {
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
  if (failure) throw failure;
}

async function syncLibrary(
  store,
  session,
  credential,
  signal,
  saveCredential = () => {},
  previousGames = [],
  options = {}
) {
  const retryBaseMs = Number.isFinite(options.retryBaseMs) ? options.retryBaseMs : 800;
  const epicCatalogInFlight = new Map();
  const fetcher = session.fetch.bind(session);
  const json = (url, options, requestSignal) => request(fetcher, url, options, requestSignal || signal);
  if (store === "steam") {
    const identity = steamIdentity(
      await session.cookies.get({ url: "https://store.steampowered.com" })
    );
    if (!identity) throw new Error("Your Steam session expired. Reconnect your account.");
    const params = new URLSearchParams({
      access_token: identity.token,
      steamid: identity.id,
      include_appinfo: "1",
      include_played_free_games: "1",
      skip_unvetted_apps: "0",
    });
    const data = (
      await json(
        `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?${params}`
      )
    ).response;
    if (!data || (!Array.isArray(data.games) && data.game_count !== 0))
      throw new Error(
        "Steam did not return your library. Reconnect and check your game-details privacy settings."
      );
    return {
      accountId: identity.id,
      displayName: `Steam ${identity.id}`,
      games: (await steamOwnedNames(json, data.games || [])).map(item => ({
        ...game(store, item.appid, item.name),
        // GetOwnedGames answers minutes + a unix timestamp — kept on the vault record so the
        // launcher library can raise playtime from Steam (all devices), not just local sessions
        ...(Number(item.playtime_forever) > 0 ? { playTime: Number(item.playtime_forever) * 60 } : {}),
        ...(Number(item.rtime_last_played) > 0
          ? { lastPlayed: new Date(Number(item.rtime_last_played) * 1000).toISOString() }
          : {}),
      })),
      wishlist: await steamWishlist(json, identity),
    };
  }
  if (store === "gog") {
    const profile = await json("https://embed.gog.com/userData.json");
    if (!profile.isLoggedIn || !profile.galaxyUserId)
      throw new Error("Your GOG session expired. Reconnect your account.");
    const games = [];
    for (let page = 1; page <= 200; page++) {
      const data = await json(
        `https://embed.gog.com/account/getFilteredProducts?mediaType=1&page=${page}`
      );
      if (
        !Array.isArray(data.products) ||
        !Number.isInteger(data.totalPages) ||
        data.totalPages > 200
      )
        throw new Error("GOG returned an unexpected library response.");
      games.push(...data.products.map(item => game(store, item.id, item.title)));
      if (page >= data.totalPages) break;
    }
    return {
      accountId: String(profile.galaxyUserId),
      displayName: String(profile.username || "GOG account").slice(0, 100),
      games,
    };
  }
  if (store !== "epic") throw new Error("Unsupported store");
  let token = credential;
  if (!token?.refreshToken) throw new Error("Reconnect your Epic account.");
  if (token.expiresAt < Date.now() + 120000) {
    token = await epicToken(
      fetcher,
      { grant_type: "refresh_token", refresh_token: token.refreshToken },
      signal
    );
    // Persist rotated refresh tokens even if a later library request fails.
    await saveCredential(token);
  }
  const headers = { Authorization: `Bearer ${token.accessToken}` };
  const games = [];
  const cursors = new Set();
  let cursor = "";
  const candidates = [];
  const seenIds = new Set();
  for (let page = 0; page < 200; page++) {
    const params = new URLSearchParams({ includeMetadata: "true" });
    if (cursor) params.set("cursor", cursor);
    const data = await json(
      `https://library-service.live.use1a.on.epicgames.com/library/api/public/items?${params}`,
      { headers }
    );
    if (!Array.isArray(data.records))
      throw new Error("Epic returned an unexpected library response.");
    for (const item of data.records) {
      if (!item.appName || item.namespace === "ue" || item.sandboxType === "PRIVATE")
        continue;
      const namespace = safeId(item.namespace);
      const catalogId = safeId(item.catalogItemId);
      const id = `${namespace}:${catalogId}:${safeId(item.appName)}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      candidates.push({ id, namespace, catalogId });
    }
    cursor = data.responseMetadata?.nextCursor;
    if (!cursor) break;
    if (cursors.has(cursor) || page === 199)
      throw new Error("Epic returned an invalid library cursor.");
    cursors.add(cursor);
  }
  const prevById = new Map(previousGames.map(item => [item.id, item]));
  const fetchInfo = async (namespace, catalogId, itemSignal) => {
    const key = `${namespace}:${catalogId}`;
    if (epicCatalogCache.has(key)) {
      const hit = epicCatalogCache.get(key);
      cacheEpicInfo(key, hit); // LRU: refresh recency on hit
      return hit;
    }
    if (epicCatalogInFlight.has(key)) return epicCatalogInFlight.get(key);
    // includeDLCDetails=false keeps the payload small; mainGameItem still flags DLC records and
    // their categories still exclude them. Retry transient rate limits/network/server blips.
    const url = `https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace/${encodeURIComponent(namespace)}/bulk/items?id=${encodeURIComponent(catalogId)}&includeMainGameDetails=true`;
    const pending = (async () => {
      let lastError;
      for (let attempt = 0; attempt < EPIC_CATALOG_ATTEMPTS; attempt++) {
        if (itemSignal?.aborted) throw storeError("Account operation cancelled.", { aborted: true });
        try {
          const metadata = await json(url, { headers }, itemSignal);
          const raw = metadata[catalogId] || null;
          const info = raw
            ? { title: raw.title, categories: raw.categories, mainGameItem: raw.mainGameItem || null }
            : null;
          // never cache a miss: a transient empty bundle must not hide a game for the whole run
          if (info) cacheEpicInfo(key, info);
          return info;
        } catch (error) {
          lastError = error;
          if (!error.retryable || attempt === EPIC_CATALOG_ATTEMPTS - 1) break;
          await sleepAbortable(retryBaseMs * (attempt + 1), itemSignal);
        }
      }
      throw lastError;
    })().finally(() => epicCatalogInFlight.delete(key));
    epicCatalogInFlight.set(key, pending);
    return pending;
  };
  await pool(candidates, EPIC_CATALOG_CONCURRENCY, async (candidate, itemSignal) => {
    try {
      candidate.info = await fetchInfo(candidate.namespace, candidate.catalogId, itemSignal);
    } catch (error) {
      if (signal?.aborted || itemSignal?.aborted || error.aborted) {
        if (!error.aborted) throw storeError("Account operation cancelled.", { aborted: true });
        throw error;
      }
      // auth/contract failures must abort the sync so the user reconnects, not become warnings
      if (error.reauth || error.fatal) throw error;
      candidate.error = error;
    }
  }, signal);
  let warnings = [];
  let failedLookups = 0;
  for (const candidate of candidates) {
    // a lookup error or an empty bundle keeps the previously synced title; only brand-new misses drop
    if (candidate.error || !candidate.info) {
      const previous = prevById.get(candidate.id);
      if (previous) games.push(previous);
      // only failed requests warn; permanently absent/delisted catalog bundles stay silent
      if (candidate.error) failedLookups++;
      continue;
    }
    if (!isEpicGame(candidate.info)) continue;
    games.push(game(store, candidate.id, candidate.info.title));
  }
  if (failedLookups > 0) warnings = [`${failedLookups} Epic catalog lookup${failedLookups === 1 ? "" : "s"} failed. Try refreshing again.`];
  return {
    accountId: token.accountId,
    displayName: token.displayName,
    games,
    credential: token,
    ...(warnings.length ? { warnings } : {}),
  };
}

function gameUrl(store, id) {
  safeId(id);
  if (store === "steam" && /^\d+$/.test(id)) return `steam://install/${id}`;
  if (store === "epic" && id.split(":").length === 3)
    return `com.epicgames.launcher://apps/${encodeURIComponent(id)}?action=install`;
  if (store === "gog" && /^\d+$/.test(id))
    return `https://www.gog.com/account/gameDetails/${id}`;
  throw new Error("Invalid store game identifier");
}
module.exports = {
  LOGIN,
  ROOTS,
  allowedNavigation,
  steamIdentity,
  request,
  epicToken,
  syncLibrary,
  gameUrl,
  isEpicGame,
  resetEpicCatalogCache,
};
