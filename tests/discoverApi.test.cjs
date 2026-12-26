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
  const detail = { appid: 1145360, name: "Hades", prices: { steam: { currency: "USD", initial: 2499, final: 2499, discountPercent: 0 } } };

  globalThis.fetch = async () => jsonResponse(detail);
  const fresh = await api.getGame("1145360");
  assert.equal(fresh.cached, false);
  assert.equal(fresh.data.name, "Hades");
  assert.ok(api.cacheRead("game:1145360"), "detail was cached");
  assert.equal(localStorage.getItem("msp:meta:v1:game:1145360").includes("Hades"), true);

  // service down → cached copy with the offline flag
  globalThis.fetch = async () => {
    throw new TypeError("network down");
  };
  const fallback = await api.getGame("1145360");
  assert.equal(fallback.cached, true);
  assert.equal(fallback.data.name, "Hades");
  assert.match(fallback.error, /unreachable/);
  assert.ok(fallback.at > 0);

  // nothing cached + service down → throws (component shows the honest error card)
  await assert.rejects(() => api.getGame("999"), /unreachable/);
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
