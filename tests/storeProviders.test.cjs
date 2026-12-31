const test = require("node:test");
const assert = require("node:assert/strict");
const prov = require("../electron/modules/store-accounts/providers.js");

function epicSession(records, onCatalog) {
  const calls = [];
  const session = {
    cookies: { get: async () => [] },
    fetch: async (url, options = {}) => {
      calls.push(String(url));
      if (String(url).includes("library-service.live.use1a.on.epicgames.com")) {
        return new Response(JSON.stringify({ records, responseMetadata: { nextCursor: null } }), { status: 200 });
      }
      if (String(url).includes("catalog-public-service")) {
        if (onCatalog) return onCatalog(String(url), options);
        const id = new URL(String(url)).searchParams.get("id");
        return new Response(
          JSON.stringify({ [id]: { title: `Game ${id}`, categories: [{ path: "games" }], mainGameItem: null } }),
          { status: 200 }
        );
      }
      throw new Error("unexpected url");
    },
  };
  return { session, calls };
}

test("epic sync fetches catalog metadata with bounded concurrency, caches titles across runs and falls back to previous entries", async () => {
  const records = Array.from({ length: 40 }, (_, i) => ({
    appName: `App${i}`,
    namespace: `ns${i}`,
    catalogItemId: `cat${i}`,
    sandboxType: "PUBLIC",
  }));
  let active = 0;
  let maxActive = 0;
  const attempts = new Map();
  const { session, calls } = epicSession(records, async url => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    const id = new URL(url).searchParams.get("id");
    assert.ok(!url.includes("includeDLCDetails"), "lightweight catalog request");
    const count = (attempts.get(id) || 0) + 1;
    attempts.set(id, count);
    // cat7: one transient 500 then succeeds; cat8: persistent 500 → previous entry + warning
    if (id === "cat7" && count === 1) return new Response("nope", { status: 500 });
    if (id === "cat8") return new Response("nope", { status: 500 });
    return new Response(
      JSON.stringify({ [id]: { title: `Game ${id}`, categories: [{ path: "games" }], mainGameItem: null } }),
      { status: 200 }
    );
  });
  const token = { accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 3600_000, accountId: "acct", displayName: "Me" };
  const previous = [{ store: "epic", id: "ns8:cat8:App8", name: "Known Eight" }];
  prov.resetEpicCatalogCache();
  const first = await prov.syncLibrary("epic", session, token, undefined, async () => {}, previous, { retryBaseMs: 1 });
  assert.equal(first.games.length, 40, "previous entry kept for the one failed lookup");
  assert.ok(first.games.some(g => g.name === "Known Eight"));
  assert.ok(first.games.some(g => g.name === "Game cat7"), "transient 500 retried and succeeded");
  assert.equal(first.warnings.length, 1, "only the persistent failure warns");
  assert.ok(maxActive > 1 && maxActive <= 6, `bounded concurrency (saw ${maxActive})`);
  const catalogFirst = calls.filter(u => u.includes("catalog-public-service")).length;
  assert.equal(catalogFirst, 43, "38 others + 2 for cat7 + 3 attempts for cat8");
  // no DLC details in request URL
  assert.ok(calls.every(u => !u.includes("includeDLCDetails")));

  // second sync: successes come from the in-memory cache (only the uncached persistent failure retries)
  const second = await prov.syncLibrary("epic", session, token, undefined, async () => {}, previous, { retryBaseMs: 1 });
  assert.equal(second.games.length, 40);
  const catalogSecond = calls.filter(u => u.includes("catalog-public-service")).length - catalogFirst;
  assert.equal(catalogSecond, 3, "only the uncached failed id is re-fetched (3 attempts)");
});


test("epic sync rejects on auth failure instead of degrading to a warning", async () => {
  prov.resetEpicCatalogCache();
  const records = [
    { appName: "App1", namespace: "nsauth", catalogItemId: "catauth", sandboxType: "PUBLIC" },
  ];
  const session = {
    cookies: { get: async () => [] },
    fetch: async url => {
      if (String(url).includes("library-service")) {
        return new Response(JSON.stringify({ records, responseMetadata: { nextCursor: null } }), { status: 200 });
      }
      return new Response("denied", { status: 401 });
    },
  };
  const token = { accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 3600_000, accountId: "acct", displayName: "Me" };
  await assert.rejects(
    () => prov.syncLibrary("epic", session, token, undefined, async () => {}, [], { retryBaseMs: 1 }),
    /expired or access was denied/
  );
});

test("epic sync rejects when aborted mid-flight and stops issuing catalog requests", async () => {
  prov.resetEpicCatalogCache();
  const records = Array.from({ length: 12 }, (_, i) => ({
    appName: `App${i}`,
    namespace: `nsab${i}`,
    catalogItemId: `catab${i}`,
    sandboxType: "PUBLIC",
  }));
  let catalogCalls = 0;
  const session = {
    cookies: { get: async () => [] },
    fetch: async (url, options = {}) => {
      if (String(url).includes("library-service")) {
        return new Response(JSON.stringify({ records, responseMetadata: { nextCursor: null } }), { status: 200 });
      }
      catalogCalls++;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 200);
        options.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
      return new Response("{}", { status: 200 });
    },
  };
  const token = { accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 3600_000, accountId: "acct", displayName: "Me" };
  const controller = new AbortController();
  const pending = prov.syncLibrary("epic", session, token, controller.signal, async () => {}, [], { retryBaseMs: 1 });
  await new Promise(resolve => setTimeout(resolve, 30));
  controller.abort();
  await assert.rejects(() => pending, /cancelled/i);
  const callsAtAbort = catalogCalls;
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(catalogCalls, callsAtAbort, "no new catalog requests after abort");
});


test("epic sync still filters DLC and non-game catalog items without includeDLCDetails", async () => {
  prov.resetEpicCatalogCache();
  const records = [
    { appName: "DlcApp", namespace: "nsdlc", catalogItemId: "dlc1", sandboxType: "PUBLIC" },
    { appName: "AssetApp", namespace: "nsdlc", catalogItemId: "asset1", sandboxType: "PUBLIC" },
  ];
  const session = {
    cookies: { get: async () => [] },
    fetch: async url => {
      if (String(url).includes("library-service")) {
        return new Response(JSON.stringify({ records, responseMetadata: { nextCursor: null } }), { status: 200 });
      }
      const id = new URL(String(url)).searchParams.get("id");
      const info =
        id === "dlc1"
          ? { title: "Some DLC", categories: [{ path: "dlc" }], mainGameItem: { id: "parent" } }
          : { title: "Unreal Asset", categories: [{ path: "assets" }], mainGameItem: null };
      return new Response(JSON.stringify({ [id]: info }), { status: 200 });
    },
  };
  const token = { accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 3600_000, accountId: "acct", displayName: "Me" };
  const result = await prov.syncLibrary("epic", session, token, undefined, async () => {}, [], { retryBaseMs: 1 });
  assert.deepEqual(result.games, []);
});
