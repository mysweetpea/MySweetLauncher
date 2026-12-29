const test = require("node:test");
const assert = require("node:assert/strict");
const { buildWebQuery, normaliseResults } = require("../electron/modules/core/artwork-web.js");

test("buildWebQuery quotes titles and adds the artwork keyword per kind", () => {
  assert.equal(buildWebQuery("God of War Ragnarok", "cover"), '"God of War Ragnarok" cover art');
  assert.equal(buildWebQuery("God of War Ragnarok", "background"), '"God of War Ragnarok" wallpaper');
  assert.equal(buildWebQuery("God of War Ragnarok", "icon"), '"God of War Ragnarok" icon png');
  assert.equal(buildWebQuery("Celeste cover art", "cover"), '"Celeste cover art"', "existing keyword is kept once");
  assert.equal(buildWebQuery("GitHub logo", "any"), "GitHub logo", "store-icon queries are unshaped");
});

test("normaliseResults keeps valid web images with dimensions and dedupes by URL", () => {
  const results = normaliseResults({
    results: [
      {
        image: "https://example.com/celeste.png",
        url: "https://example.com/celeste",
        thumbnail: "https://tse1.mm.bing.net/thumb.jpg",
        title: "Celeste cover",
        width: 800,
        height: 1389,
      },
      { image: "https://example.com/celeste.png", thumbnail: "dupe", title: "dupe", width: 800, height: 1389 },
      { image: "javascript:alert(1)", title: "bad" },
      { image: "https://example.com/bg.jpg", thumbnail: "", title: "", width: "0", height: "0" },
    ],
  });
  assert.equal(results.length, 2);
  assert.deepEqual(results[0], {
    url: "https://example.com/celeste.png",
    thumb: "https://tse1.mm.bing.net/thumb.jpg",
    title: "Celeste cover",
    referer: "https://example.com/celeste",
    source: "web",
    w: 800,
    h: 1389,
  });
  assert.equal(results[1].thumb, "https://example.com/bg.jpg", "falls back to the original when thumbnail is empty");
  assert.equal(results[1].referer, "", "missing page URL leaves referer empty");
  assert.equal(results[1].w, null);
});
