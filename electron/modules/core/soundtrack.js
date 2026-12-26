/**
 * Soundtrack helper (main process) — KHInsider search → album → track CDN links.
 *
 * downloads.khinsider.com sits behind a Cloudflare challenge that blocks
 * datacenter IPs (the discovery service on the VPS gets 403), so the pages are
 * fetched on this machine through Chromium's network stack: a persistent
 * session clears the challenge once in a hidden window, then `session.fetch`
 * pulls the pages and the parsing happens here.
 */

const { app, BrowserWindow, ipcMain, session } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const KH = "https://downloads.khinsider.com";
const PARTITION = "persist:khinsider";
const TRACK_LIMIT = 150;
const TRACK_PARALLEL = 10;
const ALBUM_CANDIDATES = 4;
const CACHE_TTL_MS = 7 * 86400000;
const NEGATIVE_TTL_MS = 10 * 60000;
const CLEARANCE_TIMEOUT_MS = 30000;

let cleared = false;
let clearancePromise = null;
const memory = new Map();

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}
const textOf = html => decodeEntities(String(html).replace(/<[^>]+>/g, "")).trim();
const norm = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function khSession() {
  const ses = session.fromPartition(PARTITION);
  // KHInsider checks the browser; don't announce an embedded one
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|ascendara)\/\S+/gi, ""));
  return ses;
}

/** Open a hidden window on the site so its challenge can clear, then wait for a 200 probe. */
function ensureAccess() {
  if (clearancePromise) return clearancePromise;
  clearancePromise = (async () => {
    const ses = khSession();
    const win = new BrowserWindow({
      show: false,
      width: 1000,
      height: 720,
      autoHideMenuBar: true,
      title: "MySweetLauncher",
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const deadline = Date.now() + CLEARANCE_TIMEOUT_MS;
    try {
      win.loadURL(`${KH}/`).catch(() => {});
      for (;;) {
        if (win.isDestroyed()) throw new Error("The KHInsider verification window was closed");
        try {
          const res = await ses.fetch(`${KH}/search?search=a`);
          if (res.status === 200) {
            cleared = true;
            return;
          }
        } catch {
          // not through yet
        }
        if (Date.now() > deadline) throw new Error("Timed out waiting for KHInsider verification");
        await delay(1500);
      }
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  })().finally(() => {
    clearancePromise = null;
  });
  return clearancePromise;
}

/** Fetch one KHInsider page as text through the cleared Chromium session. */
async function khText(urlOrPath) {
  const url = urlOrPath.startsWith("http") ? urlOrPath : KH + urlOrPath;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!cleared) await ensureAccess();
    let res;
    try {
      res = await khSession().fetch(url);
    } catch (error) {
      lastError = error;
      cleared = false;
      continue;
    }
    if (res.status === 200) return res.text();
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429 || res.status === 503) {
      cleared = false;
      continue;
    }
    throw new Error(`KHInsider HTTP ${res.status}`);
  }
  throw new Error(`KHInsider request failed${lastError ? `: ${lastError.message}` : ""}`);
}

function parseSearch(html) {
  const albums = [];
  const seen = new Set();
  const re = /<td>\s*<a href="\/game-soundtracks\/album\/([^"]+)">([\s\S]*?)<\/a>/g;
  let match;
  while ((match = re.exec(html))) {
    if (seen.has(match[1])) continue;
    seen.add(match[1]);
    albums.push({ id: match[1], name: textOf(match[2]) });
  }
  return albums;
}

function parseAlbum(id, html) {
  const heading = /<h2>([\s\S]*?)<\/h2>/.exec(html);
  const year = /Year:\s*<b>([^<]+)<\/b>/.exec(html);
  const type = /Album type:\s*<b>(?:<a[^>]*>)?([^<]+)/.exec(html);
  const image = /<div class="albumImage">\s*<a href="([^"]+)"/.exec(html);
  const start = html.indexOf('id="songlist"');
  const region = start >= 0 ? html.slice(start) : html;
  const tracks = [];
  for (const chunk of region.split("<tr").slice(1)) {
    const cell = /class="clickable-row album-track-title">\s*<a href="([^"]+\.mp3[^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(chunk);
    if (!cell) continue;
    const duration = /class="clickable-row album-track-duration"[^>]*>\s*(?:<a[^>]*>)?\s*([0-9:]+)/.exec(chunk);
    // KHInsider strips apostrophes to underscores in track titles
    tracks.push({ page: cell[1], title: textOf(cell[2]).replace(/_/g, "'"), duration: duration ? duration[1] : "" });
  }
  return {
    id,
    name: heading ? textOf(heading[1]) : id,
    url: `${KH}/game-soundtracks/album/${id}`,
    year: year ? year[1].trim() : null,
    type: type ? decodeEntities(type[1]).trim() : null,
    image: image ? image[1] : null,
    tracks,
  };
}

function scoreAlbum(album, wanted) {
  const nameNorm = norm(album.name);
  let score = 0;
  if (nameNorm === wanted) score += 6;
  else if (nameNorm.startsWith(wanted)) score += 4;
  else if (wanted && nameNorm.includes(wanted)) score += 3;
  const low = album.name.toLowerCase();
  if (low.includes("soundtrack") || /\sost\b/.test(low)) score += 2;
  if (low.includes("gamerip")) score -= 1;
  const count = album.tracks.length;
  if (count === 0) score -= 10;
  else if (count > 300) score -= 4;
  else if (count > 150) score -= 1;
  return score;
}

async function trackFile(page) {
  try {
    const html = await khText(page);
    if (!html) return null;
    const match = /href="(https:\/\/[^"]+\.mp3[^"]*)"/.exec(html);
    return match ? decodeEntities(match[1]) : null;
  } catch {
    return null;
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function cacheFile(wanted) {
  const hash = crypto.createHash("sha1").update(wanted).digest("hex");
  return path.join(app.getPath("userData"), "soundtrack-cache", `${hash}.json`);
}

function readCache(wanted) {
  if (memory.has(wanted)) {
    const entry = memory.get(wanted);
    if (Date.now() < entry.expires) return entry.data;
    memory.delete(wanted);
  }
  try {
    const entry = JSON.parse(fs.readFileSync(cacheFile(wanted), "utf8"));
    if (entry && Date.now() < entry.expires) {
      memory.set(wanted, entry);
      return entry.data;
    }
  } catch {
    // no cache yet
  }
  return undefined;
}

function writeCache(wanted, data) {
  const ttl = data && data.album ? CACHE_TTL_MS : NEGATIVE_TTL_MS;
  const entry = { expires: Date.now() + ttl, data };
  memory.set(wanted, entry);
  try {
    const file = cacheFile(wanted);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(entry));
  } catch {
    // caching is best-effort
  }
}

async function fetchSoundtrack(name) {
  const query = String(name || "").trim();
  if (query.length < 2) throw new Error("Game name must be at least 2 characters");
  const wanted = norm(query);
  const cached = readCache(wanted);
  if (cached !== undefined) return cached;

  const searchHtml = await khText(`/search?search=${encodeURIComponent(query)}`);
  const albums = searchHtml ? parseSearch(searchHtml) : [];
  if (!albums.length) {
    const empty = { query, album: null, alternatives: [] };
    writeCache(wanted, empty);
    return empty;
  }

  // Rank by name alone first, then fetch the top candidates to score on tracks.
  const shortlist = [...albums].sort((a, b) => scoreAlbum({ ...b, tracks: [null] }, wanted) - scoreAlbum({ ...a, tracks: [null] }, wanted));
  const candidates = shortlist.slice(0, ALBUM_CANDIDATES);
  const pages = await Promise.all(candidates.map(album => khText(`/game-soundtracks/album/${album.id}`).catch(() => null)));
  const details = [];
  candidates.forEach((album, index) => {
    if (!pages[index]) return;
    const detail = parseAlbum(album.id, pages[index]);
    detail.score = scoreAlbum(detail, wanted);
    details.push(detail);
  });
  const best = details.sort((a, b) => b.score - a.score)[0];
  if (!best || !best.tracks.length) {
    const empty = { query, album: null, alternatives: albums.slice(0, 5) };
    writeCache(wanted, empty);
    return empty;
  }

  const picked = best.tracks.slice(0, TRACK_LIMIT);
  const files = await mapLimit(picked, TRACK_PARALLEL, track => trackFile(track.page));
  const tracks = picked.map((track, index) => ({
    n: index + 1,
    title: track.title,
    duration: track.duration,
    url: files[index],
  }));
  const result = {
    query,
    album: {
      id: best.id,
      name: best.name,
      url: best.url,
      year: best.year,
      type: best.type,
      image: best.image,
      trackCount: best.tracks.length,
      tracks,
      truncated: best.tracks.length > tracks.length,
    },
    alternatives: albums.filter(album => album.id !== best.id).slice(0, 5),
  };
  writeCache(wanted, result);
  return result;
}

function registerHandlers() {
  ipcMain.handle("msp:soundtrack:get", async (_event, name) => fetchSoundtrack(name));
}

module.exports = { registerHandlers, fetchSoundtrack };
