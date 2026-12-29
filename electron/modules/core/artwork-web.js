/**
 * Client-side web image search for the manual artwork picker (Playnite-style).
 *
 * Search runs in the user's own Electron session against DuckDuckGo Images, not on our
 * VPS: datacenter egress gets 429/403 from image search engines, while a residential
 * client returns the normal JSON result set. The hidden BrowserWindow only visits the
 * DuckDuckGo search page and fetches its same-origin `/i.js` JSON payload; results are
 * normalised to { url, thumb, title, w, h, source: "web" } and returned to the renderer.
 */

const { ipcMain } = require("electron");

const PARTITION = "artwork-web-search";
const MAX_QUERY = 120;
const MAX_RESULTS = 80;
const SEARCH_TIMEOUT_MS = 20000;
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const KIND_WORDS = {
  icon: /\b(icon|logo)\b/i,
  cover: /\b(cover|box art|boxart)\b/i,
  background: /\b(wallpaper|background)\b/i,
};
const KIND_SUFFIX = { icon: " icon png", cover: " cover art", background: " wallpaper" };

/** Quote the title and add the field keyword unless the query already contains one. */
function buildWebQuery(query, kind) {
  const text = String(query || "").trim().slice(0, MAX_QUERY);
  if (!text || kind === "any" || !KIND_SUFFIX[kind]) return text;
  const quoted = text.startsWith('"') ? text : `"${text}"`;
  return KIND_WORDS[kind].test(text) ? quoted : quoted + KIND_SUFFIX[kind];
}

function normaliseResults(payload) {
  const rows = Array.isArray(payload?.results) ? payload.results : [];
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    const url = String(row?.image || "").trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const width = Number(row.width) || 0;
    const height = Number(row.height) || 0;
    const thumb = String(row.thumbnail || "").trim();
    const pageUrl = String(row.url || "").trim();
    results.push({
      url,
      thumb: /^https?:\/\//i.test(thumb) ? thumb : url,
      title: String(row.title || row.url || "").slice(0, 140),
      referer: /^https?:\/\//i.test(pageUrl) ? pageUrl : "",
      source: "web",
      w: width > 0 ? width : null,
      h: height > 0 ? height : null,
    });
    if (results.length >= MAX_RESULTS) break;
  }
  return results;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

async function runSearch(query, kind) {
  const text = String(query || "").trim().slice(0, MAX_QUERY);
  if (text.length < 2) return { query: text, results: [], sources: { web: "empty" } };
  const shaped = buildWebQuery(text, kind);
  const { BrowserWindow, session } = require("electron");
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      session: session.fromPartition(PARTITION),
      backgroundThrottling: false,
    },
  });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.setUserAgent(UA);
    const url = `https://duckduckgo.com/?q=${encodeURIComponent(shaped)}&iax=images&ia=images`;
    await withTimeout(win.loadURL(url), SEARCH_TIMEOUT_MS, "Image search timed out");
    const payload = await withTimeout(
      win.webContents.executeJavaScript(
        `(async () => {
          const html = document.documentElement.innerHTML || "";
          const match = html.match(/vqd="([^"]+)"/) || html.match(/vqd=([0-9-]+)/) || html.match(/vqd%3D([^&"]+)/);
          if (!match) return { error: "DuckDuckGo returned no search token" };
          const params = new URLSearchParams({ l: "us-en", o: "json", q: ${JSON.stringify(shaped)}, vqd: match[1], f: ",,,", p: "1" });
          const response = await fetch("/i.js?" + params.toString(), { headers: { Accept: "application/json" } });
          if (!response.ok) return { error: "DuckDuckGo HTTP " + response.status };
          const data = await response.json();
          return { results: Array.isArray(data.results) ? data.results : [] };
        })()`,
        true
      ),
      SEARCH_TIMEOUT_MS,
      "Image search timed out"
    );
    if (payload?.error) throw new Error(payload.error);
    const results = normaliseResults(payload);
    return { query: shaped, results, sources: { web: results.length ? "ok" : "empty" } };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

// Serialize searches: a hidden search window is cheap, but firing several in parallel
// invites DuckDuckGo throttling and wastes renderer work while typing.
let chain = Promise.resolve();
function searchWebImages(query, kind = "cover") {
  const run = () => runSearch(query, kind);
  const next = chain.then(run, run);
  chain = next.catch(() => {});
  return next;
}

function registerHandlers() {
  ipcMain.handle("msp:artwork:webSearch", (_event, query, kind) => searchWebImages(query, kind));
}

module.exports = { registerHandlers, searchWebImages, buildWebQuery, normaliseResults };
