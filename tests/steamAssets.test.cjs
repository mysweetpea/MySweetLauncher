const test = require("node:test");
const assert = require("node:assert/strict");

const { steamAssets, steamItemNames, clearSteamAssetsCache, mapAssets } = require("../electron/modules/core/steam-assets.js");

test("steamAssets maps IStoreBrowseService asset paths to hashed store_item_assets URLs", async t => {
  clearSteamAssetsCache();
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    assert.match(url, /IStoreBrowseService\/GetItems\/v1\/\?input_json=/);
    const input = JSON.parse(decodeURIComponent(url.split("input_json=")[1]));
    assert.equal(input.ids[0].appid, 3768760);
    return {
      ok: true,
      async json() {
        return {
          response: {
            store_items: [
              {
                assets: {
                  asset_url_format: "steam/apps/3768760/${FILENAME}?t=1796919836",
                  library_capsule_2x: "hash1/library_600x900_2x.jpg",
                  library_capsule: "hash1/library_600x900.jpg",
                  raw_page_background: "hash2/page_bg_raw.jpg",
                  page_background: "hash2/page_bg_v6.jpg",
                  library_hero_2x: "hash3/library_hero_2x.jpg",
                  community_icon: "abcdef0123456789abcdef",
                },
              },
            ],
          },
        };
      },
    };
  };
  const assets = await steamAssets("3768760", { fetchImpl, now: () => 1000 });
  assert.equal(
    assets.cover,
    "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash1/library_600x900_2x.jpg?t=1796919836"
  );
  assert.equal(assets.coverFallback, "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/hash1/library_600x900.jpg?t=1796919836");
  assert.match(assets.backgroundRaw, /hash2\/page_bg_raw\.jpg/);
  assert.match(assets.backgroundGenerated, /hash2\/page_bg_v6\.jpg/);
  assert.match(assets.background, /hash2\/page_bg_raw\.jpg/);
  assert.match(assets.backgroundUltra, /hash3\/library_hero_2x\.jpg/);
  assert.match(assets.icon, /shared\.akamai\.steamstatic\.com\/community_assets\/images\/apps\/3768760\/abcdef0123456789abcdef_full\.jpg$/);
  const again = await steamAssets("3768760", { fetchImpl, now: () => 2000 });
  assert.equal(calls, 1, "a second call is served from the per-appid cache");
  assert.equal(again.cover, assets.cover);
});

test("mapAssets keeps generated page_background separate when raw_page_background is absent", () => {
  const mapped = mapAssets(
    {
      assets: {
        asset_url_format: "steam/apps/3164500/${FILENAME}?t=1",
        library_capsule_2x: "hash1/library_600x900_2x.jpg",
        page_background: "hash2/page_bg_generated_v6b.jpg",
        library_hero_2x: "hash3/library_hero_2x.jpg",
      },
    },
    "3164500"
  );
  assert.equal(mapped.backgroundRaw, "");
  assert.match(mapped.backgroundGenerated, /hash2\/page_bg_generated_v6b\.jpg/);
  assert.match(mapped.background, /hash2\/page_bg_generated_v6b\.jpg/);
  assert.match(mapped.backgroundUltra, /hash3\/library_hero_2x\.jpg/);
});

test("steamAssets returns null on invalid ids or failed requests and never throws", async () => {
  clearSteamAssetsCache();
  assert.equal(await steamAssets("480"), null);
  assert.equal(await steamAssets("not-an-id"), null);
  const offline = await steamAssets("3768760", { fetchImpl: async () => { throw new Error("offline"); }, now: () => 5000 });
  assert.equal(offline, null);
});

test("steamAssets retries a failed lookup after the short negative TTL", async () => {
  clearSteamAssetsCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw new Error("offline");
    return {
      ok: true,
      async json() {
        return { response: { store_items: [{ assets: { asset_url_format: "steam/apps/3768760/${FILENAME}", library_capsule: "x/cap.jpg" } }] } };
      },
    };
  };
  assert.equal(await steamAssets("3768760", { fetchImpl, now: () => 0 }), null);
  assert.equal(await steamAssets("3768760", { fetchImpl, now: () => 60_000 }), null, "negative result cached briefly");
  assert.equal(calls, 1);
  const retried = await steamAssets("3768760", { fetchImpl, now: () => 6 * 60 * 1000 });
  assert.ok(retried && /cap\.jpg$/.test(retried.cover));
  assert.equal(calls, 2, "failure retried after 5 min");
});

test("steamAssets treats empty assets as a negative result and expires successful lookups after the TTL", async () => {
  clearSteamAssetsCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      async json() {
        return {
          response: {
            store_items: [
              calls === 1
                ? { assets: {} }
                : { assets: { asset_url_format: "steam/apps/3768760/${FILENAME}", library_capsule: "x/cap.jpg" } },
            ],
          },
        };
      },
    };
  };
  assert.equal(await steamAssets("3768760", { fetchImpl, now: () => 0 }), null, "empty assets resolve to null");
  assert.equal(await steamAssets("3768760", { fetchImpl, now: () => 60_000 }), null, "empty result uses the negative TTL");
  assert.equal(calls, 1);
  const fresh = await steamAssets("3768760", { fetchImpl, now: () => 6 * 60 * 1000 });
  assert.ok(fresh && /cap\.jpg$/.test(fresh.cover));
  assert.equal(calls, 2, "negative TTL expires after 5 min");
  const cached = await steamAssets("3768760", { fetchImpl, now: () => 6 * 60 * 1000 + 11 * 60 * 60 * 1000 });
  assert.equal(calls, 2, "successful lookup is cached for the 12 h TTL");
  assert.equal(cached.cover, fresh.cover);
  const expired = await steamAssets("3768760", { fetchImpl, now: () => 6 * 60 * 1000 + 12 * 60 * 60 * 1000 + 1 });
  assert.equal(calls, 3, "successful lookup refetches after the 12 h TTL");
  assert.ok(expired);
});

test("mapAssets fallback URL keeps the app id and accepts a URL/path community icon", () => {
  const mapped = mapAssets(
    {
      assets: {
        asset_url_format: "steam/apps/${NAME}",
        library_capsule_2x: "library_capsule.jpg",
        community_icon: "https://example.com/icon.jpg",
      },
    },
    "3768760"
  );
  assert.equal(
    mapped.cover,
    "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3768760/library_capsule.jpg"
  );
  assert.equal(mapped.icon, "https://example.com/icon.jpg");
});

test("steamAssets coalesces concurrent lookups and retries an HTTP 429 after the negative TTL", async () => {
  clearSteamAssetsCache();
  let calls = 0;
  let release;
  const fetchImpl = () => {
    calls += 1;
    return new Promise(resolve => {
      release = () =>
        resolve(
          calls === 1
            ? { ok: false, status: 429 }
            : {
                ok: true,
                async json() {
                  return { response: { store_items: [{ assets: { asset_url_format: "steam/apps/300/${FILENAME}", library_capsule: "c/cap.jpg" } }] } };
                },
              }
        );
    });
  };
  const first = steamAssets("300", { fetchImpl, now: () => 0 });
  const second = steamAssets("300", { fetchImpl, now: () => 0 });
  assert.equal(calls, 1, "concurrent callers share one request");
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, null);
  assert.equal(b, null);
  const againPromise = steamAssets("300", { fetchImpl, now: () => 6 * 60 * 1000 });
  release();
  const again = await againPromise;
  assert.ok(again && /cap\.jpg$/.test(again.cover));
  assert.equal(calls, 2, "HTTP 429 is retried after the 5 min negative TTL");
});


test("steamItemNames batches app ids and returns only successful store item names", async () => {
  clearSteamAssetsCache();
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    const input = JSON.parse(decodeURIComponent(url.split("input_json=")[1]));
    assert.ok(input.ids.length <= 50, "never requests more than 50 ids at once");
    return {
      ok: true,
      async json() {
        return {
          response: {
            store_items: [
              { appid: 2198150, success: true, name: "Tiny Glade" },
              { appid: 1934680, success: true, name: "Age of Mythology: Retold" },
              { appid: 999, success: false, name: "" },
            ],
          },
        };
      },
    };
  };
  const names = await steamItemNames([2198150, "1934680", 999, 480, ""], { fetchImpl, now: () => 1000 });
  assert.deepEqual(names, { 2198150: "Tiny Glade", 1934680: "Age of Mythology: Retold" });
  assert.equal(calls, 1);
  const cached = await steamItemNames([2198150], { fetchImpl, now: () => 2000 });
  assert.deepEqual(cached, { 2198150: "Tiny Glade" });
  assert.equal(calls, 1, "names are cached");
});
