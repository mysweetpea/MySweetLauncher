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
  const hasData = data && (data.album || (Array.isArray(data.discs) && data.discs.length > 0));
  const ttl = hasData ? CACHE_TTL_MS : NEGATIVE_TTL_MS;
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



/* ---------- Steam soundtrack store tracklist (keyless, cached) ---------- */

const STEAM_BASE = "https://store.steampowered.com";
const STEAM_PARTITION = "persist:steam-soundtrack";
let steamCookiesReady = null;

function steamSession() {
  const ses = session.fromPartition(STEAM_PARTITION);
  if (!steamCookiesReady) {
    const base = { url: STEAM_BASE, path: "/", expirationDate: Math.floor(Date.now() / 1000) + 86400 * 30 };
    steamCookiesReady = Promise.all([
      ses.cookies.set({ ...base, name: "birthtime", value: "631152000" }),
      ses.cookies.set({ ...base, name: "lastagecheckage", value: "1-Jan-1990" }),
      ses.cookies.set({ ...base, name: "wants_mature_content", value: "1" }),
    ]).catch(() => {});
  }
  return ses;
}

function parseDurationSeconds(text) {
  const m = /(\d+):(\d{1,2})/.exec(String(text || ""));
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatDurationTotal(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Parse music_album_track_listing_ctn disc tables from a Steam soundtrack store page. */
function parseSteamDiscs(html) {
  const chunks = String(html || "").split(/class="music_album_track_listing_ctn(?:\s[^"]*)?"/);
  const discs = [];
  for (const chunk of chunks.slice(1)) {
    const discMatch = /data-discnumber="(\d+)"/.exec(chunk.slice(0, 300));
    const discNum = discMatch ? Number(discMatch[1]) : discs.length + 1;
    const re =
      /music_album_track_ctn[\s\S]*?music_album_track_number">([\s\S]*?)<[\s\S]*?music_album_track_name">([\s\S]*?)<[\s\S]*?music_album_track_duration">([\s\S]*?)</g;
    const tracks = [];
    let seconds = 0;
    let m;
    while ((m = re.exec(chunk)) !== null) {
      const title = textOf(m[2]);
      const duration = textOf(m[3]);
      const n = Number(textOf(m[1])) || tracks.length + 1;
      if (!title) continue;
      tracks.push({ n, title, duration });
      seconds += parseDurationSeconds(duration);
    }
    if (tracks.length) discs.push({ disc: discNum, tracks, total: formatDurationTotal(seconds) });
  }
  return discs.sort((a, b) => a.disc - b.disc);
}

async function steamText(url) {
  const ses = steamSession();
  await steamCookiesReady;
  const res = await ses.fetch(url, { headers: { "Accept-Language": "en-US,en;q=0.9" } });
  if (!res.ok) throw new Error(`Steam responded ${res.status}`);
  return res.text();
}

async function steamJson(url) {
  return JSON.parse(await steamText(url));
}

function normSoundtrackName(name) {
  return norm(String(name || "").replace(/soundtrack|original|music/gi, " "));
}

async function findSteamSoundtrackApp(name) {
  const data = await steamJson(
    `${STEAM_BASE}/api/storesearch/?term=${encodeURIComponent(`${name} Soundtrack`)}&cc=us&l=en`
  );
  const items = Array.isArray(data && data.items) ? data.items : [];
  const target = normSoundtrackName(name);
  let best = null;
  let bestScore = -1;
  for (const item of items) {
    const title = String(item.name || "");
    if (!/soundtrack/i.test(title)) continue;
    const tNorm = normSoundtrackName(title);
    let score = 0;
    if (tNorm === target + "soundtrack" || tNorm === target) score = 100;
    else if (target && tNorm.startsWith(target)) score = 80;
    else if (target && tNorm.includes(target)) score = 50;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return bestScore >= 50 && best ? { appid: best.id, title: best.name } : null;
}

async function fetchSteamSoundtrack(name) {
  const wanted = String(name || "").trim();
  if (!wanted) return { query: wanted, discs: [] };
  const cacheKey = `steam-v2-${norm(wanted)}`;
  const cached = readCache(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const found = await findSteamSoundtrackApp(wanted);
    if (!found) {
      const miss = { query: wanted, discs: [] };
      writeCache(cacheKey, miss);
      return miss;
    }
    const appUrl = `${STEAM_BASE}/app/${found.appid}/`;
    const [detailsRaw, pageHtml] = await Promise.all([
      steamJson(`${STEAM_BASE}/api/appdetails?appids=${found.appid}`).catch(() => ({})),
      steamText(appUrl).catch(() => ""),
    ]);
    const details = (detailsRaw && detailsRaw[found.appid] && detailsRaw[found.appid].data) || {};
    const discs = parseSteamDiscs(pageHtml);
    const releaseDate = details.release_date && details.release_date.date ? String(details.release_date.date) : "";
    const yearMatch = /\b(19|20)\d{2}\b/.exec(releaseDate);
    const payload = {
      query: wanted,
      appid: found.appid,
      name: details.name || found.title || `${wanted} Soundtrack`,
      url: appUrl,
      cover: details.header_image || "",
      year: yearMatch ? yearMatch[0] : "",
      developers: Array.isArray(details.developers) ? details.developers.slice(0, 4) : [],
      description: details.short_description ? textOf(String(details.short_description).replace(/<[^>]+>/g, " ")) : "",
      discs,
    };
    writeCache(cacheKey, payload);
    return payload;
  } catch (e) {
    return { query: wanted, discs: [], error: e && e.message ? String(e.message) : String(e) };
  }
}

function registerHandlers() {
  ipcMain.handle("msp:soundtrack:get", async (_event, name) => fetchSoundtrack(name));
  ipcMain.handle("msp:soundtrack:steam", async (_event, name) =>
    fetchSteamSoundtrack(name)
  );
}

module.exports = { registerHandlers, fetchSoundtrack, fetchSteamSoundtrack, parseSteamDiscs };
