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
  const { session, calls } = epicSession(records, async url => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    const id = new URL(url).searchParams.get("id");
    assert.ok(!url.includes("includeDLCDetails"), "lightweight catalog request");
    if (id === "cat7") return new Response("nope", { status: 500 });
    return new Response(
      JSON.stringify({ [id]: { title: `Game ${id}`, categories: [{ path: "games" }], mainGameItem: null } }),
      { status: 200 }
    );
  });
  const token = { accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 3600_000, accountId: "acct", displayName: "Me" };
  const previous = [{ store: "epic", id: "ns7:cat7:App7", name: "Known Seven" }];
  const first = await prov.syncLibrary("epic", session, token, undefined, async () => {}, previous);
  assert.equal(first.games.length, 40, "previous entry kept for the one failed lookup");
  assert.ok(first.games.some(g => g.name === "Known Seven"));
  assert.equal(first.warnings.length, 1);
  assert.ok(maxActive > 1 && maxActive <= 6, `bounded concurrency (saw ${maxActive})`);
  const catalogFirst = calls.filter(u => u.includes("catalog-public-service")).length;
  assert.equal(catalogFirst, 40);
  // no DLC details in request URL
  assert.ok(calls.every(u => !u.includes("includeDLCDetails")));

  // second sync: all catalog lookups come from the in-memory cache (only cat7 retried)
  const second = await prov.syncLibrary("epic", session, token, undefined, async () => {}, previous);
  assert.equal(second.games.length, 40);
  const catalogSecond = calls.filter(u => u.includes("catalog-public-service")).length - catalogFirst;
  assert.equal(catalogSecond, 1, "only the previously failed catalog id is re-fetched");
});
