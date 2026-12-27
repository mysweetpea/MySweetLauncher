const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const icons = require("../electron/modules/core/toast-icons.js");

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8b40000000049454e44ae426082", "hex");

test("toast icons: resolve local msp-artwork icons to data URLs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-toast-icons-"));
  try {
    const dir = path.join(root, "achievement-icons", "game1");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "icon.png"), PNG);
    const url = "msp-artwork://ach/game1/icon.png";
    const data = icons.resolveIconSync(url, { dataDir: root });
    assert.match(data, /^data:image\/png;base64,/);
    assert.equal(icons.resolveIconSync(url, { dataDir: root }), data);
    assert.equal(icons.resolveIconSync("msp-artwork://ach/game1/missing.png", { dataDir: root }), "");
    assert.equal(icons.resolveIconSync("msp-artwork://ach/%E0%A4%A/x.png", { dataDir: root }), "");
    assert.equal(icons.resolveIconSync("msp-artwork://ach/../../outside.png", { dataDir: root }), "");
    assert.equal(icons.resolveIconSync("https://example.com/icon.png", { cacheDir: path.join(root, "cache") }), "https://example.com/icon.png");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("toast icons: cacheIcon writes a cached data URL and warmIcons dedupes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-toast-cache-"));
  try {
    const cacheDir = path.join(root, "cache");
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return { ok: true, arrayBuffer: async () => PNG };
    };
    const url = "https://example.com/a.png";
    const data = await icons.cacheIcon(url, { cacheDir, fetchImpl });
    assert.match(data, /^data:image\/png;base64,/);
    assert.equal(await icons.cacheIcon(url, { cacheDir, fetchImpl }), data);
    assert.equal(icons.resolveIconSync(url, { cacheDir }), data);
    assert.equal(calls, 1);
    calls = 0;
    await icons.warmIcons([url, url, "data:image/png;base64,AAAA"], { cacheDir, fetchImpl });
    assert.equal(calls, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("toast icons: rejects oversized and non-OK icon downloads", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-toast-bad-"));
  try {
    const cacheDir = path.join(root, "cache");
    assert.equal(await icons.cacheIcon("https://example.com/a.png", {}), "");
    let bodyRead = false;
    const tooBig = await icons.cacheIcon("https://example.com/big.png", {
      cacheDir,
      fetchImpl: async () => ({
        ok: true,
        headers: { get: () => String(9999999) },
        arrayBuffer: async () => {
          bodyRead = true;
          return PNG;
        },
      }),
    });
    assert.equal(tooBig, "");
    assert.equal(bodyRead, false);
    assert.equal(await icons.cacheIcon("https://example.com/missing.png", { cacheDir, fetchImpl: async () => ({ ok: false }) }), "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
