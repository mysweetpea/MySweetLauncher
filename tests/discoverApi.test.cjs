const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const MODULE_URL = pathToFileURL(path.join(__dirname, "..", "src", "shell", "discoverApi.mjs")).href;

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  get length() {
    return this.map.size;
  }
  key(index) {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test("discoverApi: servicesUrl default and override", async () => {
  globalThis.localStorage = new MemoryStorage();
  const api = await import(MODULE_URL);
  assert.equal(api.servicesUrl(), "https://launcher.mysweetpea.cc");
  localStorage.setItem("msp:servicesUrl", "http://127.0.0.1:9999/");
  assert.equal(api.servicesUrl(), "http://127.0.0.1:9999");
});

test("discoverApi: searchGames encodes the query and surfaces failures honestly", async () => {
  globalThis.localStorage = new MemoryStorage();
  const api = await import(MODULE_URL);
  let seen = null;
  globalThis.fetch = async (url, options) => {
    seen = { url, options };
    return jsonResponse({ query: "hades", results: [{ appid: 1145360, name: "Hades" }] });
  };
  const results = await api.searchGames("hades ii");
  assert.equal(seen.url, "https://launcher.mysweetpea.cc/api/search?q=hades%20ii");
  assert.equal(seen.options.headers.Accept, "application/json");
  assert.equal(results[0].appid, 1145360);

  globalThis.fetch = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(() => api.searchGames("hades"), /discovery service is unreachable/);

  globalThis.fetch = async () => jsonResponse({ detail: "boom" }, 500);
  await assert.rejects(() => api.searchGames("hades"), /HTTP 500/);
});

test("discoverApi: getGame caches details and falls back to the cache when offline", async () => {
  globalThis.localStorage = new MemoryStorage();
  const api = await import(MODULE_URL);
  api.clearMetadataCache();
  const detail = { appid: 1145360, name: "Hades", prices: { steam: { currency: "USD", initial: 2499, final: 2499, discountPercent: 0 } } };

  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse(detail);
  };
  const fresh = await api.getGame("1145360");
  assert.equal(fresh.cached, false);
  assert.equal(fresh.data.name, "Hades");
  assert.ok(api.cacheRead("game:1145360"), "detail was cached");
  assert.equal(localStorage.getItem("msp:meta:v1:game:1145360").includes("Hades"), true);

  // SWR: a fresh cached copy returns immediately without hitting the network again.
  globalThis.fetch = async () => {
    throw new Error("network should not be called for fresh cache");
  };
  const warm = await api.getGame("1145360");
  assert.equal(warm.cached, false, "online cache hit is not an offline fallback");
  assert.equal(warm.fromCache, true);
  assert.equal(warm.data.name, "Hades");
  assert.equal(calls, 1, "fresh cache hit made zero network calls");

  // Explicit fresh request when offline → falls back to cached copy with the offline error flag.
  globalThis.fetch = async () => {
    throw new TypeError("network down");
  };
  const fallback = await api.getGame("1145360", { fresh: true });
  assert.equal(fallback.cached, true);
  assert.equal(fallback.data.name, "Hades");
  assert.match(fallback.error, /unreachable/);
  assert.ok(fallback.at > 0);

  // nothing cached + service down → throws (component shows the honest error card)
  await assert.rejects(() => api.getGame("999"), /unreachable/);
});

test("discoverApi: SWR single-flights concurrent calls, revalidates stale cache in background, and notifies subscribers", async () => {
  globalThis.localStorage = new MemoryStorage();
  const api = await import(MODULE_URL);
  api.clearMetadataCache();

  let calls = 0;
  let releaseFirst = null;
  globalThis.fetch = async () => {
    calls += 1;
    const current = calls;
    if (current === 1) {
      await new Promise(resolve => { releaseFirst = resolve; });
      return jsonResponse({ players: 100, tag: current });
    }
    return jsonResponse({ players: 200, tag: current });
  };

  // Two concurrent callers share one network request.
  const p1 = api.getExtras("424242");
  const p2 = api.getExtras("424242");
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 1, "concurrent getExtras deduplicated to one fetch");
  releaseFirst();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.data.players, 100);
  assert.equal(r2.data.players, 100);

  // Fresh within TTL → cached immediately, zero network calls.
  const fresh = await api.getExtras("424242");
  assert.equal(fresh.data.players, 100);
  assert.equal(fresh.stale, false);
  assert.equal(calls, 1);

  // Stale (ttlMs 0) → returns cached copy instantly AND revalidates in the background, notifying subscriber.
  let notified = null;
  const unsub = api.subscribeCache("extras:424242", data => { notified = data; });
  const stale = await api.getExtras("424242", { ttlMs: 0 });
  assert.equal(stale.cached, false);
  assert.equal(stale.fromCache, true);
  assert.equal(stale.data.players, 100);
  for (let i = 0; i < 50 && !notified; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  unsub();
  assert.ok(notified, "subscriber notified when background revalidation wrote fresh data");
  assert.equal(notified.players, 200);
  assert.equal(calls, 2);

  // Synchronous peek + lazy tab caching (soundtrack and trainers) work without hitting network twice.
  api.cacheWrite(api.soundtrackCacheKey("Hades"), { album: { title: "Hades OST", tracks: [1] }, alternatives: [] });
  api.cacheWrite(api.trainerCacheKey("Hades"), { supported: true, trainer: { title: "FLiNG" } });
  assert.equal(api.peekCache(api.soundtrackCacheKey("Hades")).data.album.title, "Hades OST");
  assert.equal(api.peekCache(api.trainerCacheKey("Hades")).data.supported, true);
  globalThis.fetch = async () => { throw new Error("lazy caches should serve within TTL"); };
  const ost = await api.getSoundtrack("Hades");
  assert.equal(ost.album.title, "Hades OST");
  const tr = await api.getTrainers("Hades");
  assert.equal(tr.supported, true);

  // Live subscriptions survive clearMetadataCache (only mounted effects own unsubscribe)
  let gotAfterClear = null;
  const unsubClear = api.subscribeCache("live-key", d => { gotAfterClear = d; });
  api.clearMetadataCache();
  api.cacheWrite("live-key", { ok: 42 });
  unsubClear();
  assert.deepEqual(gotAfterClear, { ok: 42 });
});

test("discoverApi: getGuides caches and falls back the same way", async () => {
  globalThis.localStorage = new MemoryStorage();
  const api = await import(MODULE_URL);
  const guides = [{ id: "a", title: "Guide A" }];

  globalThis.fetch = async () => jsonResponse({ guides });
  const fresh = await api.getGuides();
  assert.equal(fresh.cached, false);
  assert.equal(fresh.guides.length, 1);

  globalThis.fetch = async () => jsonResponse({}, 503);
  const fallback = await api.getGuides();
  assert.equal(fallback.cached, true);
  assert.equal(fallback.guides[0].title, "Guide A");

  globalThis.localStorage = new MemoryStorage();
  await assert.rejects(() => api.getGuides(), /HTTP 503/);
});

test("discoverApi: clearMetadataCache removes only metadata keys", async () => {
  globalThis.localStorage = new MemoryStorage();
  const api = await import(MODULE_URL);
  api.cacheWrite("game:1", { appid: 1 });
  api.cacheWrite("guides", { guides: [] });
  localStorage.setItem("msp:servicesUrl", "http://x");
  localStorage.setItem("mspWishlist", "[]");
  api.clearMetadataCache();
  assert.equal(api.cacheRead("game:1"), null);
  assert.equal(api.cacheRead("guides"), null);
  assert.equal(localStorage.getItem("msp:servicesUrl"), "http://x");
  assert.equal(localStorage.getItem("mspWishlist"), "[]");
});
