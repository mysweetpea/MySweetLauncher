/**
 * MySweetLauncher game-detail smoke test (offline, CI-safe).
 *
 * Covers the redesigned library detail page (Playnite library → click a tile):
 *  - hero (title, in-game badge, stats strip), tab bar
 *  - overview: media viewer (trailer stage + screenshot thumbs), HLTB bar,
 *    ProtonDB / Steam Deck, compare-versions, related games, news
 *  - technical cards: controller support, languages table, requirement tabs
 *  - achievements / reviews / activity / trainers tabs
 *
 * The discovery service is replaced by a local mock (`msp:servicesUrl`).
 * The soundtrack tab is not exercised here: KHInsider is fetched by the main
 * process over the real network and Cloudflare blocks CI runners.
 */
import assert from "node:assert/strict";
import { LIBRARY_CHANGED_EVENT } from "../../src/shell/launchers.mjs";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { pickSelect } from "./select.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workDir = fs.mkdtempSync(path.join(tmpdir(), "msp-e2e-detail-"));
const home = path.join(workDir, "home");
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

const DETAIL = {
  appid: 367520,
  name: "Hollow Knight",
  shortDescription: "A hand-drawn 2D action adventure.",
  synopsis: "Descend into a vast ruined kingdom of insects and heroes.",
  aboutHtml:
    '<p class="bb_paragraph">A hand-drawn 2D action adventure.</p>' +
    '<p class="bb_paragraph"><strong>DESCEND INTO THE KINGDOM</strong></p>' +
    '<p class="bb_paragraph">Descend into a vast ruined kingdom of <strong>insects</strong> and heroes.</p>' +
    '<p class="bb_paragraph"><span class="bb_img_ctn"><video autoplay muted loop playsinline poster="https://cdn.example/clip.poster.jpg" width=1170 height=404>' +
    '<source src="https://cdn.example/clip.mp4" type="video/mp4"></video></span>Watch the trailer.</p>' +
    '<ul class="bb_ul"><li><p>Explore twisting caverns.</p></li><li>Battle tainted creatures.</li></ul>' +
    Array.from(
      { length: 120 },
      (_, i) =>
        `<p class="bb_paragraph">Lore paragraph ${i + 1} fills the page so the About clamp engages and expanded About scrolls well past a tall window.</p>`
    ).join(""),
  releaseDate: "Feb 24, 2017",
  developers: ["Team Cherry"],
  publishers: ["Team Cherry"],
  genres: ["Metroidvania", "Action"],
  screenshots: [
    "https://cdn.example/shot1.jpg",
    "https://cdn.example/shot2.jpg",
    "https://cdn.example/shot3.jpg",
  ],
  movies: [],
  controllerSupport: "partial",
  languages: ["English", "French"],
  languagesDetailed: [
    { name: "English", audio: true },
    { name: "French", audio: false },
  ],
  systemRequirements: {
    minimum: ["Minimum:", "OS: Windows 7", "Memory: 8 GB RAM"],
    recommended: ["Recommended:", "OS: Windows 10", "Memory: 16 GB RAM"],
  },
  hltb: {
    main: 38.0,
    mainExtra: 52.5,
    completionist: 110.4,
    url: "https://howlongtobeat.com/game/1234",
  },
  proton: { tier: "gold", score: 77, total: 653 },
  steamDeck: { category: "verified", label: "Verified" },
  build: { buildId: "99999999", label: "Build 99999999", updatedAt: 1797116701 },
  ratings: { metacritic: 87, steamRecommendations: 100000 },
  categories: ["Single-player"],
  fetchedAt: "2026-12-21T12:00:00Z",
  sources: {},
};

const EXTRAS = {
  appid: 367520,
  name: "Hollow Knight",
  news: [
    {
      title: "Silksong update",
      url: "https://store.steampowered.com/news/1",
      source: "Steam News",
      date: 1700000000,
      contents: "A short news blurb.",
    },
  ],
  players: 4321,
  reviews: {
    summary: "Overwhelmingly Positive",
    tooltips: ["97% of the 100,000 user reviews are positive."],
    reviews: [
      {
        author: "HorusZA",
        votedUp: true,
        hours: 39.7,
        posted: "November 5, 2020",
        helpful: 921,
        text: "great game",
      },
      {
        author: "LongPlayer",
        votedUp: false,
        hours: 120.5,
        posted: "March 2, 2021",
        helpful: 14,
        text: "long review ".repeat(80),
      },
    ],
  },
  trailers: [
    {
      name: "Launch Trailer",
      thumbnail: null,
      hls: null,
      mp4: "http://127.0.0.1:9/never.mp4",
      webm: null,
    },
  ],
  igdb: null,
  sources: {
    news: "ok",
    players: "ok",
    reviews: "ok",
    trailers: "ok",
    igdb: "unconfigured",
  },
  fetchedAt: "2026-12-21T12:00:00Z",
};

const TONE_WAV = (() => {
  const rate = 8000, secs = 30, n = rate * secs;
  const buf = Buffer.alloc(44 + n);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34); // 8-bit
  buf.write("data", 36);
  buf.writeUInt32LE(n, 40);
  buf.fill(128, 44); // silence at mid-level
  return buf;
})();

const SOUNDTRACK = {
  query: "Hollow Knight",
  album: {
    name: "Hollow Knight Original Soundtrack",
    url: "https://downloads.khinsider.com/game-soundtracks/album/hollow-knight",
    type: "Original Soundtrack",
    year: 2017,
    image: null,
    tracks: [
      { n: 1, title: "Dirtmouth", duration: "1:40", url: "http://127.0.0.1:9/dirtmouth.mp3" },
      { n: 2, title: "Falsehood", duration: "1:23", url: "http://127.0.0.1:9/falsehood.mp3" },
    ],
  },
};

const TRAINERS = {
  query: "Hollow Knight",
  supported: true,
  trainer: {
    title: "Hollow Knight Trainer",
    pageUrl: "https://flingtrainer.com/trainer/hollow-knight-trainer/",
    downloadUrl: "https://flingtrainer.com/downloads/abc,,",
    options: 12,
    version: "v1.0",
  },
  searchUrl: "https://flingtrainer.com/?s=Hollow+Knight",
};

function startMock() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/game/367520") return res.end(JSON.stringify(DETAIL));
    if (url.pathname === "/api/game/367520/extras")
      return res.end(JSON.stringify(EXTRAS));
    if (url.pathname === "/api/trainers") return res.end(JSON.stringify(TRAINERS));
    if (url.pathname === "/tone.wav") {
      const range = req.headers.range && /bytes=(\d+)-(\d*)/.exec(req.headers.range);
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), TONE_WAV.length - 1) : TONE_WAV.length - 1;
        const slice = TONE_WAV.subarray(start, end + 1);
        res.writeHead(206, {
          "Content-Type": "audio/wav",
          "Content-Range": `bytes ${start}-${end}/${TONE_WAV.length}`,
          "Accept-Ranges": "bytes",
          "Content-Length": slice.length,
        });
        return res.end(slice);
      }
      res.writeHead(200, { "Content-Type": "audio/wav", "Accept-Ranges": "bytes", "Content-Length": TONE_WAV.length });
      return res.end(TONE_WAV);
    }
    if (url.pathname === "/api/soundtrack") {
      const base = `http://${req.headers.host}`;
      return res.end(JSON.stringify({
        ...SOUNDTRACK,
        album: {
          ...SOUNDTRACK.album,
          tracks: [
            { ...SOUNDTRACK.album.tracks[0], url: `${base}/tone.wav?t=1` },
            { ...SOUNDTRACK.album.tracks[1], url: `${base}/tone.wav?t=2` },
          ],
        },
      }));
    }
    if (url.pathname === "/api/search") {
      const port = req.headers.host;
      return res.end(
        JSON.stringify({
          query: url.searchParams.get("q") || "",
          results: [
            {
              appid: 291550,
              name: "Brawlhalla",
              image: `http://${port}/img.png`,
              metascore: 85,
              platforms: { windows: true, linux: true },
              price: null,
            },
          ],
        })
      );
    }
    if (url.pathname === "/api/game/291550") {
      return res.end(
        JSON.stringify({
          appid: 291550,
          name: "Brawlhalla",
          releaseDate: "Nov 3, 2015",
          developers: ["Blue Mammoth Games"],
          publishers: ["Ubisoft"],
          shortDescription: "A free platform fighter.",
          genres: ["Action", "Fighting"],
        })
      );
    }
    if (url.pathname === "/api/game/291550/extras")
      return res.end(JSON.stringify({ ...EXTRAS, appid: 291550, name: "Brawlhalla" }));
    if (url.pathname === "/api/ign/search") {
      return res.end(
        JSON.stringify({
          results: [
            { slug: "brawlhalla", name: "Brawlhalla", region: "us", platforms: ["PC"] },
          ],
        })
      );
    }
    if (url.pathname === "/api/ign/game/brawlhalla") {
      const host = req.headers.host;
      return res.end(
        JSON.stringify({
          name: "Brawlhalla",
          description:
            "An eternal battle arena where the greatest warriors in history brawl.",
          producers: ["Blue Mammoth Games"],
          publishers: ["Ubisoft"],
          releaseDate: "2015-11-03",
          genres: ["Action", "Fighting"],
          features: [],
          url: "https://www.ign.com/games/brawlhalla",
          image: `http://${host}/img.png`,
          steamAppId: "291550",
        })
      );
    }
    if (url.pathname === "/api/how-to-play") {
      return res.end(
        JSON.stringify({
          matched: true,
          appid: "291550",
          name: "Brawlhalla",
          genres: ["Action", "Fighting"],
          tags: ["2D Fighter", "Multiplayer"],
          mode: "multiplayer",
          sub: "casual",
          dlc: ["Mega Bundle"],
          version: "Build 27349014",
          build: "27349014",
        })
      );
    }
    if (url.pathname === "/api/art/search")
      return res.end(JSON.stringify({ results: [] }));
    if (url.pathname === "/img.png") {
      res.setHeader("Content-Type", "image/png");
      return res.end(PNG_1PX);
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ detail: "not found" }));
  });
  return new Promise(resolve =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }))
  );
}

const errors = [];
let appRef = null;

async function notifyLibraryChanged(page) {
  // dispatch the shared event and yield two animation frames so React commits the reload trigger
  await page.evaluate(
    type =>
      new Promise(resolve => {
        window.dispatchEvent(new Event(type));
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
    LIBRARY_CHANGED_EVENT
  );
}

async function openLibraryTile(page, gameId, searchText) {
  const sel = `[data-testid="pnl-tile-${gameId}"]`;
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await notifyLibraryChanged(page);
      if (await page.locator('[data-testid="pnd-back"]').count())
        await page.locator('[data-testid="pnd-back"]').first().click({ timeout: 5000 });
      await page.waitForSelector('[data-testid="pnl-search"]', {
        state: "visible",
        timeout: 8000,
      });
      await page
        .locator('[data-testid="pnl-search"]')
        .fill(searchText, { timeout: 8000 });
      await page.evaluate(() => {
        for (const node of document.querySelectorAll(".hub-scroll, .content"))
          node.scrollTop = 0;
      });
      await page.waitForSelector(sel, { state: "attached", timeout: 4000 });
      await page.locator(sel).first().click({ timeout: 5000 });
      return;
    } catch (err) {
      lastErr = err;
      await page.waitForTimeout(300);
    }
  }
  throw lastErr;
}

const FRAMED_BORDER_SELECTORS = [
  '.fg-ov .fg-snapshot',
  '.fg-ov .fg-latest',
  '.fg-ov .fg-about-wrap',
  '.fg-ov .card.game-updates',
  '.fg-ach-panel .gda-summary',
  '.fg-ach-panel .ach-empty-block',
  '.fg-reviews .rev-hero',
  '.fg-reviews .review-list',
  '.fg-activity .metric-strip',
  '.fg-activity .chart-wrap',
  '.fg-activity .sess-wrap',
  '.fg-activity .how-strip',
  '.fg-soundtrack .st-album',
  '.fg-soundtrack .tracks-card',
  '.fg-trainers .trainer-found',
  '.fg-trainers .tr-empty',
  '.fg-trainers .info-strip',
  '.empty-hero',
];

// Every framed band draws ONE complete closed rounded outline (top curves connected by sides to
// bottom curves), zero curve pseudos, and parent sections never add an extra outline around it.
async function assertBorderContract(page, label, expectedFramed, unframed = [], straightRows = []) {
  const res = await page.evaluate(({ framedSelectors, expectedFramed, unframed, straightRows }) => {
    const inspectBorders = el => {
      const cs = getComputedStyle(el);
      const bf = getComputedStyle(el, '::before');
      const af = getComputedStyle(el, '::after');
      return {
        cls: String(el.className).slice(0, 60),
        styles: [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle],
        widths: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
        radius: Math.min(...[cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(v => parseFloat(v) || 0)),
        bg: cs.backgroundColor,
        beforeContent: bf.content,
        afterContent: af.content,
      };
    };
    const foundFramed = [];
    const seen = new Set();
    for (const sel of framedSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (!seen.has(el)) { seen.add(el); foundFramed.push({ sel, ...inspectBorders(el) }); }
      }
    }
    const missingExpected = expectedFramed.filter(sel => !document.querySelector(sel));
    const missingUnframed = [];
    const unframedFound = [];
    for (const sel of unframed) {
      const el = document.querySelector(sel);
      if (!el) missingUnframed.push(sel);
      else unframedFound.push({ sel, ...inspectBorders(el) });
    }
    const missingRows = [];
    const rowInfo = [];
    for (const sel of straightRows) {
      const row = document.querySelector(sel);
      if (!row) { missingRows.push(sel); continue; }
      const cs = getComputedStyle(row);
      rowInfo.push({ sel, style: cs.borderBottomStyle, width: cs.borderBottomWidth, beforeContent: getComputedStyle(row, '::before').content });
    }
    return { foundFramed, missingExpected, missingUnframed, missingRows, unframedFound, rowInfo };
  }, { framedSelectors: FRAMED_BORDER_SELECTORS, expectedFramed, unframed, straightRows });

  assert.deepEqual(res.missingExpected, [], `${label}: expected framed bands rendered (${res.missingExpected.join(', ')})`);
  assert.deepEqual(res.missingUnframed, [], `${label}: unframed selectors all rendered (${res.missingUnframed.join(', ')})`);
  assert.deepEqual(res.missingRows, [], `${label}: interior divider selectors all rendered (${res.missingRows.join(', ')})`);
  assert.ok(res.foundFramed.length >= expectedFramed.length, `${label}: framed bands found (${res.foundFramed.length})`);
  for (const b of res.foundFramed) {
    const name = `${label}: ${b.cls || b.sel}`;
    assert.deepEqual(b.styles, ['solid', 'solid', 'solid', 'solid'], `${name} has all four sides solid (closed border, never open curves)`);
    assert.ok(b.widths.every(w => parseFloat(w) >= 1), `${name} has 1px+ border on every side (${b.widths.join('/')})`);
    assert.ok(b.radius >= 8, `${name} has a real corner radius on all corners (${b.radius})`);
    assert.equal(b.bg, 'rgba(0, 0, 0, 0)', `${name} stays Pure Transparent`);
    assert.equal(b.beforeContent, 'none', `${name} has no ::before curve pseudo`);
    assert.equal(b.afterContent, 'none', `${name} has no ::after curve pseudo`);
  }
  for (const u of res.unframedFound) {
    const name = `${label}: unframed ${u.cls || u.sel}`;
    assert.deepEqual(u.widths, ['0px', '0px', '0px', '0px'], `${name} has no outer border around already-framed/toolbar content`);
    assert.equal(u.beforeContent, 'none', `${name} has no ::before curve pseudo`);
    assert.equal(u.afterContent, 'none', `${name} has no ::after curve pseudo`);
  }
  for (const r of res.rowInfo) {
    assert.equal(r.style, 'solid', `${label}: interior divider ${r.sel} stays a solid border`);
    assert.ok(parseFloat(r.width) >= 1, `${label}: interior divider ${r.sel} has 1px+ width (${r.width})`);
    assert.equal(r.beforeContent, 'none', `${label}: interior divider ${r.sel} never gets a curve pseudo`);
  }
}

async function main() {
  fs.mkdirSync(home, { recursive: true });
  // A detected other-launcher prefix must not block saving metadata edits on existing entries
  // (regression: empty-prefix rows lost their own prefix and GameForm waited for a data choice).
  const ascPrefix = path.join(home, ".ascendara", "compatdata", "Hollow_Knight", "pfx");
  fs.mkdirSync(path.join(ascPrefix, "drive_c", "users", "steamuser", "Saved Games"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(ascPrefix, "drive_c", "users", "steamuser", "Saved Games", "save.dat"),
    Buffer.alloc(64 * 1024, 3)
  );
  const { server, port } = await startMock();
  globalThis.__mockServer = server;
  const env = {
    ...process.env,
    MSP_DISABLE_ONBOARDING: "1",
    MSP_DISABLE_AUTO_ACH: "1",
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  // Offline soundtrack cache: 2-disc Steam tracklist + 2-track KHInsider stream album
  const stCacheDir = path.join(env.XDG_CONFIG_HOME, "MySweetLauncher", "soundtrack-cache");
  fs.mkdirSync(stCacheDir, { recursive: true });
  const cryptoMod = await import("node:crypto");
  const writeStCache = (key, data) => {
    const name = cryptoMod.createHash("sha1").update(key).digest("hex") + ".json";
    fs.writeFileSync(path.join(stCacheDir, name), JSON.stringify({ expires: Date.now() + 3600_000, data }));
  };
  writeStCache("steam-v2-hollowknight", {
    query: "Hollow Knight",
    appid: 367520,
    name: "Hollow Knight Soundtrack",
    url: "https://store.steampowered.com/app/367520/",
    year: "2017",
    developers: ["Christopher Larkin"],
    description: "Original soundtrack.",
    discs: [
      { disc: 1, tracks: [{ n: 1, title: "Intro", duration: "1:46" }, { n: 2, title: "Dirtmouth", duration: "1:40" }], total: "3:26" },
      { disc: 2, tracks: [{ n: 1, title: "Falsehood", duration: "1:23" }], total: "1:23" },
    ],
  });
  writeStCache("hollowknight", {
    query: "Hollow Knight",
    album: {
      name: "Hollow Knight Original Soundtrack",
      url: "https://downloads.khinsider.com/game-soundtracks/album/hollow-knight",
      type: "Original Soundtrack",
      year: 2017,
      image: null,
      tracks: [
        { n: 1, title: "Dirtmouth", duration: "1:40", url: "http://127.0.0.1:9/dirtmouth.mp3" },
        { n: 2, title: "Falsehood", duration: "1:23", url: "http://127.0.0.1:9/falsehood.mp3" },
      ],
    },
  });
  const app = await electron.launch({
    args: [path.join(appRoot, "electron/app.js"), "--no-sandbox"],
    cwd: appRoot,
    env,
    timeout: 90000,
  });
  appRef = app;
  const page = await app.firstWindow({ timeout: 90000 });
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) { w.webContents.setBackgroundThrottling(false); w.show(); w.focus(); }
  });
  page.on("pageerror", error => errors.push(`pageerror: ${error.stack || error.message}`));
  page.on("console", message => {
    if (
      message.type() === "error" &&
      !/Failed to load resource|net::ERR/.test(message.text())
    )
      errors.push(`console.error: ${message.text()}`);
  });
  const text = async selector =>
    (await page.textContent(selector)).replace(/\s+/g, " ").trim();
  const go = async hash =>
    page.evaluate(value => {
      window.location.hash = value;
    }, hash);
  await page.waitForFunction(() => Boolean(window.electron?.msp?.library?.create), null, {
    timeout: 20000,
  });
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  await page.evaluate(
    url => localStorage.setItem("msp:servicesUrl", url),
    `http://127.0.0.1:${port}`
  );

  // fixture: the game (Steam link → appid 367520, outdated build), a related title, artwork
  const hkInstallDir = path.join(workDir, "hollow-knight");
  fs.mkdirSync(hkInstallDir, { recursive: true });
  const hk = await page.evaluate(
    dir =>
      window.electron.msp.library.create({
        name: "Hollow Knight",
        series: "Hollow Knight Saga",
        developer: "Team Cherry",
        platform: "PC",
        version: "Build 11111111",
        installSizeBytes: 4294967296,
        genres: ["Metroidvania", "Action"],
        tags: ["Exploration"],
        playtimeSeconds: 7500,
        installDir: dir,
        categories: ["Single-player", "Playable: Single Player"],
        links: [
          {
            kind: "community",
            url: "https://steamcommunity.com/app/367520",
            label: "Community Hub",
          },
        ],
        launchConfig: {
          runner: "proton",
          executable: `${dir}/HollowKnight.exe`,
          args: "",
          workingDir: "",
          env: {},
          prefix: "",
          prefixSource: "",
          prefixCopiedAt: "",
        },
      }),
    hkInstallDir
  );
  const silksong = await page.evaluate(() =>
    window.electron.msp.library.create({
      name: "Hollow Knight: Silksong",
      series: "Hollow Knight Saga",
      developer: "Team Cherry",
      platform: "PC",
    })
  );
  // recorded sessions (1 yesterday + 3 today of 60s each = same 180s on today) on top of imported 2h 5m:
  // total stays 2h 10m, and today exercises multi-session split bars while yesterday stays single-session.
  const localDay = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayLocal = new Date();
  await page.evaluate(
    async ({ id, day1, day2 }) => {
      await window.electron.msp.library.addPlaySession({
        gameId: id,
        date: day1,
        seconds: 120,
      });
      for (let k = 0; k < 3; k += 1) {
        await window.electron.msp.library.addPlaySession({
          gameId: id,
          date: day2,
          seconds: 60,
        });
      }
    },
    {
      id: hk.id,
      day1: localDay(
        new Date(
          todayLocal.getFullYear(),
          todayLocal.getMonth(),
          todayLocal.getDate() - 1
        )
      ),
      day2: localDay(todayLocal),
    }
  );
  const artBase = `http://127.0.0.1:${port}/img.png`;
  await page.evaluate(
    ({ id, url }) =>
      window.electron.msp.library.artworkFromUrl(id, "cover", url).catch(() => null),
    { id: hk.id, url: artBase }
  );
  await page.evaluate(
    ({ id, url }) =>
      window.electron.msp.library.artworkFromUrl(id, "background", url).catch(() => null),
    { id: hk.id, url: artBase }
  );

  // ---------- open the detail from the Playnite library (tile click, not a deep link)
  // fixtures were created over IPC after the library view mounted (explorer() loads once on mount);
  // fire LIBRARY_CHANGED_EVENT so PlayniteLibrary re-reads them regardless of mount timing
  await notifyLibraryChanged(page);
  await go("#/library");
  await page.waitForSelector('[data-testid="pnl-page"]', { timeout: 30000 });
  await openLibraryTile(page, hk.id, "Hollow Knight");
  await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 15000 });
  await page.waitForSelector(".gd-hero", { timeout: 15000 });

  // hero: title, in-game badge, stats strip, tabs
  assert.equal((await text('[data-testid="pnd-title"]')).trim(), "Hollow Knight");
  await page.waitForSelector('[data-testid="pnd-ingame"]', { timeout: 15000 });
  assert.match(await text('[data-testid="pnd-ingame"]'), /4,321 players in-game/);
  assert.equal(
    await page.locator('[data-testid="pnd-ingame"]').evaluate(el => el.tagName),
    "BUTTON",
    "live player count is a link"
  );
  assert.match(
    await page.locator('[data-testid="pnd-ingame"]').getAttribute("title"),
    /SteamDB/
  );
  // the live count sits above the artwork logo / title, not in the metadata line
  const heroGeom = await page.evaluate(() => {
    const live = document
      .querySelector('[data-testid="pnd-ingame"]')
      .getBoundingClientRect();
    const titleRow = document.querySelector(".gd-title-row").getBoundingClientRect();
    return { liveBottom: live.bottom, titleTop: titleRow.top };
  });
  assert.ok(
    heroGeom.liveBottom <= heroGeom.titleTop + 1,
    "players chip sits above the title/logo"
  );
  assert.match(await text(".gd-byline"), /Released/);
  assert.equal(
    await page.locator('[data-testid="pnd-statcard"]').count(),
    0,
    "build and install size live in Details Your copy, not duplicated in hero facts"
  );
  assert.equal(
    await page.locator('[data-testid^="pnd-tab-"]').count(),
    6,
    "six detail tabs"
  );

  // background art is a full-pane fixed stage that stays present while the pane scrolls
  await page.waitForFunction(() => {
    const bg = document.querySelector('[data-testid="gd-bg-stage"]');
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    if (!bg || !pane) return false;
    const r = bg.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    return r.height > 100 && Math.abs(r.height - p.height) <= 2 && Math.abs(r.top - p.top) <= 2;
  }, null, { timeout: 8000 });
  const band = await page.evaluate(() => {
    const bg = document.querySelector('[data-testid="gd-bg-stage"]');
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    const b0 = bg.getBoundingClientRect();
    const p0 = pane.getBoundingClientRect();
    return {
      w: b0.width,
      h: b0.height,
      paneW: p0.width,
      paneH: p0.height,
      paneBg: getComputedStyle(pane).backgroundImage,
      mainPosition: getComputedStyle(document.querySelector(".gd-main")).position,
    };
  });
  assert.ok(Math.abs(band.h - band.paneH) <= 2 && Math.abs(band.w - band.paneW) <= 2, "artwork stage covers the full detail pane, not a 16:9 top band");
  assert.equal(band.paneBg, "none", "pane background image stays none so the art stage paints it");
  assert.notEqual(band.mainPosition, "static", ".gd-main stays positioned above the artwork stage");
  const scrimStyle = () => {
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    const scrim = document.querySelector(".gd-bg-scrim");
    const tabs = document.querySelector(".gd-tabs");
    return {
      isScrolledClass: pane.classList.contains("is-scrolled"),
      beforeOpacity: getComputedStyle(scrim, "::before").opacity,
      beforeBg: getComputedStyle(scrim, "::before").backgroundImage,
      afterContent: getComputedStyle(scrim, "::after").content,
      tabsBg: getComputedStyle(tabs).backgroundColor,
    };
  };
  const scrimAtTop = await page.evaluate(scrimStyle);
  await page.evaluate(() => {
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    const sp = document.createElement("div");
    sp.id = "tp-smoke-spacer";
    sp.style.height = "1600px";
    sp.style.flexShrink = "0";
    pane.querySelector(".gd-body").appendChild(sp);
    window.__tpBgTop0 = document.querySelector('[data-testid="gd-bg-stage"]').getBoundingClientRect().top;
    pane.scrollTop = 480;
  });
  await page.waitForFunction(() => document.querySelector('[data-testid="pnd-pane"]').scrollTop === 480, null, { timeout: 4000 });
  await page.waitForTimeout(400);
  const scrimScrolled = await page.evaluate(scrimStyle);
  assert.equal(scrimAtTop.beforeOpacity, "1", "scrim starts at full opacity for the light hero veil");
  assert.equal(scrimAtTop.afterContent, "none", "no dark reading veil pseudo element exists");
  assert.deepEqual(
    scrimScrolled,
    { isScrolledClass: false, beforeOpacity: "1", beforeBg: scrimAtTop.beforeBg, afterContent: "none", tabsBg: scrimAtTop.tabsBg },
    "detail page scrim and tab bar stay consistently light when scrolling down"
  );
  const stayedAfterScroll = await page.evaluate(() => {
    const bg = document.querySelector('[data-testid="gd-bg-stage"]').getBoundingClientRect();
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    const pr = pane.getBoundingClientRect();
    const topDiff0 = window.__tpBgTop0 == null ? null : Math.abs(bg.top - window.__tpBgTop0);
    const scrollWas = pane.scrollTop;
    const sp = document.getElementById("tp-smoke-spacer");
    sp?.remove();
    pane.scrollTop = 0;
    delete window.__tpBgTop0;
    return { topDiff: Math.abs(bg.top - pr.top), hDiff: Math.abs(bg.height - pr.height), topDiff0, scrollWas };
  });
  assert.ok(stayedAfterScroll.scrollWas > 120, `pane actually scrolled before reset (got ${stayedAfterScroll.scrollWas})`);
  assert.ok(
    stayedAfterScroll.topDiff0 !== null && stayedAfterScroll.topDiff0 < 2 && stayedAfterScroll.topDiff < 2 && stayedAfterScroll.hDiff < 2,
    "artwork stays fixed at pane origin after scrolling"
  );
  assert.deepEqual(await page.evaluate(scrimStyle), scrimScrolled, "scrim stays light after scrolling back to top");


  // clean hero: no subline (play style / play time / status line gone), favourite heart replaced by
  // the status dropdown in the action row; favourite moved into the More menu
  assert.equal(
    await page.locator('[data-testid="pnd-subline"]').count(),
    0,
    "hero subline removed"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-hero-playtime"]').count(),
    0,
    "hero play time removed"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-style"]').count(),
    0,
    "hero play style removed"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-favorite"]').count(),
    0,
    "favourite heart replaced"
  );
  assert.equal(
    await page.locator('.gd-actions [data-testid="pnd-status-btn"]').count(),
    1,
    "status dropdown in the action row"
  );
  await page.click('[data-testid="pnd-more"]');
  await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 5000 });
  assert.equal(
    await page.locator('[data-testid="pnd-menu-favorite"]').count(),
    1,
    "favourite lives in the More menu"
  );
  const readFav = () =>
    page.evaluate(
      async id => Boolean((await window.electron.msp.library.get(id))?.favorite),
      hk.id
    );
  await page.locator('[data-testid="pnd-menu-favorite"]').click();
  for (let i = 0; i < 20 && !(await readFav()); i++) await page.waitForTimeout(150);
  assert.equal(await readFav(), true, "More menu sets favourite");
  await page.click('[data-testid="pnd-more"]');
  await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 4000 });
  await page.locator('[data-testid="pnd-menu-favorite"]').click();
  for (let i = 0; i < 20 && (await readFav()); i++) await page.waitForTimeout(150);
  assert.equal(await readFav(), false, "More menu clears favourite again");
  await page.click('[data-testid="pnd-status-btn"]');
  await page.waitForSelector('[data-testid="pnd-status-menu"]', { timeout: 5000 });
  assert.equal(
    await page.locator('[data-testid^="pnd-status-opt-"]').count(),
    4,
    "trimmed status list"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-status-opt-playing"]').count(),
    0,
    "Playing is gone"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-status-opt-not-played"]').count(),
    0,
    "Not Played is gone"
  );
  await page.click('[data-testid="pnd-status-opt-completed"]');
  await page.waitForFunction(() =>
    /Completed/.test(
      document.querySelector('[data-testid="pnd-status-label"]')?.innerText || ""
    )
  );
  const now = new Date();
  const expectedPeriod = `${now.getFullYear()} Q${Math.floor(now.getMonth() / 3) + 1}`;
  assert.ok(
    (await text('[data-testid="pnd-status-when"]')).includes(expectedPeriod),
    "Completed defaults to this quarter"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-status-period"]').count(),
    1,
    "year/quarter row appears for Completed"
  );
  // custom year: "Custom year…" reveals a 4-digit input for any year
  await pickSelect(page, "pnd-status-year", "Custom year…");
  await page.waitForSelector('[data-testid="pnd-status-year-input"]', { timeout: 5000 });
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="pnd-status-btn"]');
      return Boolean(btn) && !btn.getAttribute("aria-busy");
    },
    null,
    { timeout: 6000 }
  );
  await page.fill('[data-testid="pnd-status-year-input"]', "2012");
  await page.waitForFunction(
    () =>
      /2012 Q[1-4]/.test(
        document.querySelector('[data-testid="pnd-status-when"]')?.innerText || ""
      ),
    null,
    { timeout: 6000 }
  );
  assert.match(
    await text('[data-testid="pnd-status-when"]'),
    /2012 Q[1-4]/,
    "custom completion year saves"
  );
  await page.click('[data-testid="pnd-status-opt-on-hold"]');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="pnd-status-label"]')?.innerText.trim() ===
      "On Hold"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-status-when"]').count(),
    0,
    "On Hold clears the quarter"
  );

  // overview: media viewer (trailer stage, then a screenshot from the strip)
  await page.waitForSelector('[data-testid="pnd-video-el"]', { timeout: 10000 });
  assert.equal(
    await page.locator('[data-testid="pnd-shot-thumb"]').count(),
    3,
    "screenshot strip"
  );
  await page.locator('[data-testid="pnd-shot-thumb"]').first().click();
  await page.waitForSelector(".gd-media-shot img", { timeout: 5000 });
  assert.equal((await text('[data-testid="gd-media-count"]')).trim(), "2 / 4");
  await page.locator('[data-testid="pnd-shot-thumb"]').nth(1).click();
  assert.equal((await text('[data-testid="gd-media-count"]')).trim(), "3 / 4");

  // keyboard browsing: arrow keys step the media viewer when it has focus
  await page.locator('[data-testid="pnd-media"]').focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  assert.equal(
    (await text('[data-testid="gd-media-count"]')).trim(),
    "4 / 4",
    "ArrowRight advances the media viewer"
  );
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(250);
  assert.equal(
    (await text('[data-testid="gd-media-count"]')).trim(),
    "3 / 4",
    "ArrowLeft goes back"
  );

  // mockup Pure Transparent snapshot band + centered HLTB, with Your copy/Tags moved into Details
  await page.waitForSelector('[data-testid="pnd-rail"]', { timeout: 8000 });
  for (const id of ["pnd-rail-playtime", "pnd-rail-lastplayed", "pnd-rail-ach"]) {
    assert.equal(
      await page.locator(`[data-testid="${id}"]`).count(),
      1,
      `${id} snapshot zone renders`
    );
  }
  assert.equal(
    await page.locator('.fg-hltb-wrap [data-testid="pnd-hltb"]').count(),
    1,
    "HLTB block sits centered on Overview in the HltbBar design"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-ov-copy"]').count(),
    0,
    "Your copy moved into the Details sheet"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-chips"]').count(),
    0,
    "Tags moved out of Overview into Details"
  );

  // overview: Steam "About this game" (headings + clip), HLTB bar, news, related
  assert.match(
    await text('[data-testid="pnd-description"]'),
    /hand-drawn 2D action adventure/
  );
  assert.equal(
    (await text('[data-testid="pnd-about"] .gd-about-h')).trim(),
    "DESCEND INTO THE KINGDOM",
    "bold Steam lines become section headings"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-about"] .gd-about-media video').count(),
    1,
    "about clip renders"
  );
  const aboutSources = await page
    .locator('[data-testid="pnd-about"] .gd-about-media video source')
    .evaluateAll(els => els.map(el => el.getAttribute("src")));
  assert.ok(
    aboutSources[0] && aboutSources[0].endsWith("/clip.webm"),
    "VP9 .webm is offered first (HEVC mp4 cannot decode)"
  );
  assert.ok(
    aboutSources.includes("https://cdn.example/clip.mp4"),
    "the mp4 stays as fallback"
  );
  assert.match(await text('[data-testid="pnd-about"]'), /Watch the trailer\./);
  assert.equal(
    await page.locator('[data-testid="pnd-about"] .gd-about-list li').count(),
    2,
    "bb_ul list items render"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-about"] .gd-about-list li p').count(),
    1,
    "a <p> inside <li> keeps its block"
  );
  // clamp + Read more toggle (content taller than the 520px clamp)
  await page.waitForSelector('[data-testid="pnd-desc-more"]', { timeout: 4000 });
  assert.equal(
    await page.locator('[data-testid="pnd-desc-more"]').getAttribute("aria-expanded"),
    "false",
    "about starts collapsed"
  );
  assert.match(await text('[data-testid="pnd-desc-more"]'), /Read more/);
  assert.equal(
    await page
      .locator(".gd-about-clip")
      .evaluate(el => el.classList.contains("is-clamped")),
    true,
    "about clip is clamped by default"
  );
  assert.ok(
    await page.locator(".gd-about-clip").evaluate(el => el.style.maxHeight),
    "clip carries the maxHeight clamp"
  );
  await page.locator('[data-testid="pnd-desc-more"]').click();
  assert.equal(
    await page.locator('[data-testid="pnd-desc-more"]').getAttribute("aria-expanded"),
    "true",
    "Read more expands"
  );
  assert.match(await text('[data-testid="pnd-desc-more"]'), /Show less/);
  assert.equal(
    await page
      .locator(".gd-about-clip")
      .evaluate(el => el.classList.contains("is-clamped")),
    false,
    "expanded about is unclamped"
  );
  // Sticky Show less floats inside viewport from near the top of expanded About and collapses without reaching the bottom
  const stickyInfo = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="pnd-desc-more"]');
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    const sec = document.querySelector('[data-testid="pnd-description"]');
    pane.scrollTop = sec.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 24;
    const r = btn.getBoundingClientRect();
    const pr = pane.getBoundingClientRect();
    return {
      pos: getComputedStyle(btn).position,
      insidePane: r.top >= pr.top && r.bottom <= pr.bottom,
      aboveEndBy: Math.round(sec.getBoundingClientRect().bottom - r.bottom),
      bottomOffset: Math.round(pr.bottom - r.bottom),
    };
  });
  assert.equal(stickyInfo.pos, "sticky", `expanded Show less is position:sticky (${JSON.stringify(stickyInfo)})`);
  assert.ok(stickyInfo.insidePane, `Show less floats inside viewport near top of expanded About (${JSON.stringify(stickyInfo)})`);
  assert.ok(stickyInfo.aboveEndBy > 1200, `Show less floats well above bottom of long About (${stickyInfo.aboveEndBy}px above bottom)`);
  assert.ok(stickyInfo.bottomOffset >= 16 && stickyInfo.bottomOffset <= 64, `Show less pins near bottom of pane via sticky bottom inset (offset ${stickyInfo.bottomOffset}px)`);
  await page.locator('[data-testid="pnd-desc-more"]').click();
  assert.equal(
    await page.locator('[data-testid="pnd-desc-more"]').getAttribute("aria-expanded"),
    "false",
    "Show less re-clamps"
  );
  assert.notEqual(
    await page.locator('[data-testid="pnd-desc-more"]').evaluate(el => getComputedStyle(el).position),
    "sticky",
    "collapsed Read more returns to normal flow"
  );
  assert.equal(
    await page
      .locator(".gd-about-clip")
      .evaluate(el => el.classList.contains("is-clamped")),
    true,
    "about clip is clamped again"
  );
  assert.match(await text('[data-testid="pnd-hltb"]'), /Main/);
  assert.match(await text('[data-testid="pnd-hltb"]'), /38h/);
  assert.match(await text('[data-testid="pnd-hltb"]'), /52\.5h/);
  await page.waitForSelector('[data-testid="pnd-news-item"]', { timeout: 10000 });
  assert.match(await text('[data-testid="pnd-news"]'), /Silksong update/);
  await page.waitForSelector('[data-testid="pnd-related-item"]', { timeout: 8000 });

  // Overview surfaces are unboxed (transparent background, zero backdrop blur)
  const unboxed = await page.evaluate(() => {
    const required = [".fg-ov .snapshot", ".fg-hltb-wrap .gd-hltb", ".fg-ov .gd-about-card", ".fg-ov .news-list", ".fg-ov .fg-related-grid", '[data-testid="pnd-store-community"]'];
    const bad = [];
    for (const sel of required) {
      const el = document.querySelector(sel);
      if (!el) {
        bad.push(`${sel} (missing)`);
        continue;
      }
      const cs = getComputedStyle(el);
      if (cs.backgroundColor !== "rgba(0, 0, 0, 0)" || (cs.backdropFilter && cs.backdropFilter !== "none")) bad.push(sel);
    }
    return bad;
  });
  assert.deepEqual(unboxed, [], `content sections stay unboxed: ${unboxed.join(", ")}`);
  assert.match(await text('[data-testid="pnd-related"]'), /Hollow Knight: Silksong/);
  assert.match(await text('[data-testid="pnd-news"]'), /Latest updates/);

  const ovLayout = await page.evaluate(() => {
    const pane = document.querySelector('[data-testid="pnd-pane"]');
    const ov = document.querySelector('[data-testid="pnd-overview"]');
    const stageEl = document.querySelector(".fg-media-big .gd-media-stage");
    const news = document.querySelector('[data-testid="pnd-news"]');
    const store = document.querySelector('[data-testid="pnd-store-community"]');
    const z1 = document.querySelector('[data-testid="pnd-rail-playtime"]');
    const z2 = document.querySelector('[data-testid="pnd-rail-ach"]');
    const z3 = document.querySelector(".fg-hltb-zone");
    if (!pane || !ov || !stageEl || !news || !store || !z1 || !z2 || !z3) {
      return { missing: { pane: !pane, ov: !ov, stage: !stageEl, news: !news, store: !store, z1: !z1, z2: !z2, z3: !z3 } };
    }
    const pr = pane.getBoundingClientRect();
    const or = ov.getBoundingClientRect();
    const stage = stageEl.getBoundingClientRect();
    const stat = document.querySelector(".fg-ov .snap-v [class*='stat-']");
    const label = document.querySelector(".fg-ov .snap-k");
    const titles = ["pnd-media-section", "pnd-description", "pnd-news"].map(tid => {
      const t = document.querySelector(`[data-testid="${tid}"] .sec-title`);
      return { tid, align: t ? getComputedStyle(t).textAlign : "missing", text: t ? t.innerText : "" };
    });
    return {
      centeredDelta: Math.abs((or.left - pr.left) - (pr.right - or.right)),
      titles,
      stageW: stage.width,
      ovW: or.width,
      paneW: pr.width,
      stageH: stage.height,
      hasOldSplit: Boolean(document.querySelector(".gd-ov-split")),
      storeBelowNews: Boolean(news.compareDocumentPosition(store) & Node.DOCUMENT_POSITION_FOLLOWING),
      storeInSheet: Boolean(store.closest(".gd-sheet")),
      storeText: store.innerText,
      linkIcons: store.querySelectorAll('[data-testid="pnd-links"] button svg').length,
      statColorDiffers: Boolean(stat && label) && getComputedStyle(stat).color !== getComputedStyle(label).color,
      zonesSideBySide3: (() => {
        const r1 = z1.getBoundingClientRect(), r2 = z2.getBoundingClientRect(), r3 = z3.getBoundingClientRect();
        return Math.abs(r1.top - r2.top) < 2 && Math.abs(r2.top - r3.top) < 2 && r1.left < r2.left && r2.left < r3.left;
      })(),
      hltbInsideSnapshot: Boolean(ov.querySelector('[data-testid="pnd-rail"] [data-testid="pnd-hltb"]')),
      totalHltbOnPage: document.querySelectorAll('[data-testid="pnd-hltb"]').length,
      relatedFlexDir: (() => { const g = document.querySelector(".fg-ov .fg-related-grid"); return g ? getComputedStyle(g).flexDirection : "missing"; })(),
      logoMetric: (() => {
        const img = document.querySelector(".pnd.gd .gd-logo");
        if (img) return { kind: "img", px: parseFloat(getComputedStyle(img).maxHeight), minPx: 169 };
        const t = document.querySelector(".pnd.gd .gd-title");
        return t ? { kind: "text", px: parseFloat(getComputedStyle(t).fontSize) } : { kind: "none", px: 0 };
      })(),
    };
  });
  assert.ok(!ovLayout.missing, `Overview expected blocks present: ${JSON.stringify(ovLayout.missing || {})}`);
  assert.ok(ovLayout.centeredDelta < 32, `Overview column centered within pane (delta ${ovLayout.centeredDelta})`);
  assert.deepEqual(ovLayout.titles.map(t => t.text), ["Media", "About this game", "Latest updates"]);
  for (const t of ovLayout.titles) assert.equal(t.align, "center", `${t.tid} heading centered`);
  assert.equal(ovLayout.hasOldSplit, false, "Overview uses one centered column instead of Media + sidebar split");
  assert.ok(
    ovLayout.stageW >= ovLayout.ovW * 0.98 && ovLayout.stageH >= ovLayout.stageW * 0.54,
    `Media stage fills the wider centered column at 16:9 (stage ${ovLayout.stageW.toFixed(0)}x${ovLayout.stageH.toFixed(0)}, column ${ovLayout.ovW.toFixed(0)})`
  );
  assert.ok(ovLayout.storeBelowNews && !ovLayout.storeInSheet, "Store & community sits below Latest updates on Overview");
  assert.match(ovLayout.storeText, /Steam store/);
  assert.match(ovLayout.storeText, /Community Hub/);
  assert.ok(ovLayout.linkIcons >= 2, "Store & community buttons carry external-link icons");
  assert.ok(ovLayout.statColorDiffers, "overview statistical numbers use conditional colour distinct from labels");
  assert.equal(ovLayout.zonesSideBySide3, true, "Play time, Achievements and How long to beat sit side by side in one 3-column band");
  assert.ok(ovLayout.hltbInsideSnapshot && ovLayout.totalHltbOnPage === 1, "HLTB renders once, inside the 3-column stats band");
  assert.equal(ovLayout.relatedFlexDir, "row", "Related games grid lays covers out horizontally, not a vertical column");
  // CSS floor is clamp(170px, 28vh, 300px) — >=169px proves old 160px cap is gone on any viewport.
  if (ovLayout.logoMetric.kind === "img") {
    assert.ok(ovLayout.logoMetric.px >= ovLayout.logoMetric.minPx, `game logo max-height enlarged (${ovLayout.logoMetric.px}px, expected >= ${ovLayout.logoMetric.minPx.toFixed(1)})`);
  } else {
    assert.ok(ovLayout.logoMetric.px >= 47.5, `text game title enlarged (${ovLayout.logoMetric.px}px)`);
  }

  const borderMetrics = await page.evaluate(() => {
    const ov = document.querySelector('[data-testid="pnd-overview"]');
    const inspect = el => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        topStyle: cs.borderTopStyle, botStyle: cs.borderBottomStyle,
        topWidth: cs.borderTopWidth, botWidth: cs.borderBottomWidth,
        leftWidth: cs.borderLeftWidth, rightWidth: cs.borderRightWidth,
        radius: Math.min(...[cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(v => parseFloat(v) || 0)),
        bg: cs.backgroundColor,
        beforeContent: getComputedStyle(el, '::before').content,
        afterContent: getComputedStyle(el, '::after').content,
      };
    };
    const snap = ov.querySelector('[data-testid="pnd-rail"]');
    const wrap = ov.querySelector('.fg-about-wrap');
    const innerCard = wrap.querySelector('.gd-about-card');
    const section = wrap.closest('section');
    const ovLast = ov.lastElementChild;
    const innerRow = ov.querySelector('.news-row:not(:last-child)');
    return {
      snap: inspect(snap),
      wrap: inspect(wrap),
      section: inspect(section),
      ovLast: inspect(ovLast),
      innerCardTopBorder: innerCard ? getComputedStyle(innerCard).borderTopWidth : 'none',
      innerCardBg: innerCard ? getComputedStyle(innerCard).backgroundColor : 'rgba(0, 0, 0, 0)',
      innerRowBorderBottom: innerRow ? getComputedStyle(innerRow).borderBottomWidth : 'none',
      innerRowPseudo: innerRow ? getComputedStyle(innerRow, '::before').content : 'none',
    };
  });
  for (const [name, m] of [['stats band', borderMetrics.snap], ['About band', borderMetrics.wrap]]) {
    assert.ok(m, `${name} rendered`);
    assert.equal(m.topStyle, 'solid', `${name} top border closed solid`);
    assert.equal(m.botStyle, 'solid', `${name} bottom border closed solid`);
    assert.ok(parseFloat(m.topWidth) >= 1 && parseFloat(m.botWidth) >= 1 && parseFloat(m.leftWidth) >= 1 && parseFloat(m.rightWidth) >= 1, `${name} has border on all 4 sides`);
    assert.ok(m.radius >= 8, `${name} corner radius applied`);
    assert.equal(m.bg, 'rgba(0, 0, 0, 0)', `${name} stays Pure Transparent`);
    assert.equal(m.beforeContent, 'none', `${name} has no curve pseudo`);
    assert.equal(m.afterContent, 'none', `${name} has no bottom curve pseudo`);
  }
  // Regression for stacked outlines around About: parent <section> (even as :last-child) never adds a border or pseudo.
  assert.ok(borderMetrics.section, 'About parent section rendered');
  assert.equal(borderMetrics.section.topWidth, '0px', 'About parent section adds no top border around .fg-about-wrap');
  assert.equal(borderMetrics.section.botWidth, '0px', 'About parent section adds no extra bottom border below .fg-about-wrap');
  assert.equal(borderMetrics.section.beforeContent, 'none', 'About parent section has no ::before curve');
  assert.equal(borderMetrics.section.afterContent, 'none', 'About parent section has no ::after curve (no stacked bottom lines)');
  assert.ok(borderMetrics.ovLast, 'last Overview element exists');
  assert.equal(borderMetrics.ovLast.afterContent, 'none', 'last Overview element never draws an extra ::after flourish');
  assert.equal(borderMetrics.ovLast.beforeContent, 'none', 'last Overview element never draws an extra ::before flourish');
  assert.equal(borderMetrics.innerCardTopBorder, '0px', 'About inner card duplicate border removed');
  assert.equal(borderMetrics.innerCardBg, 'rgba(0, 0, 0, 0)', 'About inner card stays Pure Transparent');
  if (borderMetrics.innerRowBorderBottom !== 'none') {
    assert.equal(borderMetrics.innerRowBorderBottom, '1px', 'interior row dividers stay straight 1px hairlines');
    assert.equal(borderMetrics.innerRowPseudo, 'none', 'interior rows never get curve pseudos');
  }
  // Artwork protocol ?w= serves a pre-filtered Lanczos variant (resized, never upscaled) for PNG masters.
  const variantCheck = await page.evaluate(async id => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#223344';
    ctx.fillRect(0, 0, 320, 480);
    ctx.fillStyle = '#ffcc66';
    ctx.fillRect(40, 60, 240, 360);
    await window.electron.msp.library.artworkFromUrl(id, 'cover', canvas.toDataURL('image/png'));
    const loadImg = src => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => reject(new Error('image failed: ' + src));
      img.src = src;
    });
    const tag = Date.now();
    const master = await loadImg(`msp-artwork://art/${id}/cover?v=${tag}`);
    const resized160 = await loadImg(`msp-artwork://art/${id}/cover?v=${tag}&w=160`);
    const noUpscale500 = await loadImg(`msp-artwork://art/${id}/cover?v=${tag}&w=500`);
    return { master, resized160, noUpscale500, tag };
  }, hk.id);
  assert.deepEqual(variantCheck.master, { w: 320, h: 480 }, 'seeded 320x480 master saved and served at master width');
  assert.deepEqual(variantCheck.resized160, { w: 160, h: 240 }, 'w=160 resizes 320x480 master down to 160x240 Lanczos variant');
  assert.deepEqual(variantCheck.noUpscale500, { w: 320, h: 480 }, 'w=500 larger than master serves master at 320px (never upscaled)');

  // Repeat request with a fresh URL (?v changes so Chromium image cache cannot serve it) reuses the
  // on-disk .variants artifact without rebuilding (file mtime unchanged).
  const variantsDir = path.join(home, '.local', 'share', 'MySweetLauncher', 'artwork', hk.id, '.variants');
  const variantFiles = fs.readdirSync(variantsDir).filter(n => n.startsWith('cover-w160-'));
  assert.equal(variantFiles.length, 1, 'w=160 created one cached variant file on disk');
  const variantFilePath = path.join(variantsDir, variantFiles[0]);
  const mtimeBeforeRepeat = fs.statSync(variantFilePath).mtimeMs;
  await new Promise(r => setTimeout(r, 40));
  const cached160Again = await page.evaluate(async ({ id, tag }) => {
    const img = new Image();
    const done = new Promise((resolve, reject) => {
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => reject(new Error('variant repeat failed'));
    });
    img.src = `msp-artwork://art/${id}/cover?v=${tag}-repeat&w=160`;
    return done;
  }, { id: hk.id, tag: variantCheck.tag });
  assert.deepEqual(cached160Again, { w: 160, h: 240 }, 'repeat request with fresh URL serves the 160x240 variant');
  assert.equal(fs.statSync(variantFilePath).mtimeMs, mtimeBeforeRepeat, 'repeat variant request reuses cached file without rebuilding (mtime unchanged)');

  // Overview 7-day sparkline columns: focusable buttons, no dark column pillar on hover, date-title + play-sub tooltip, bar brightens only on played bars
  const sparkCols = page.locator('[data-testid="pnd-spark"] .gd-spark-col');
  assert.equal(await sparkCols.count(), 7, "Overview 7-day spark renders 7 hoverable day columns");
  assert.equal(await sparkCols.nth(0).evaluate(el => el.tagName), "BUTTON", "spark day columns are keyboard-focusable buttons");
  const todayCol = sparkCols.nth(6);
  await todayCol.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await todayCol.hover();
  await page.waitForSelector('[data-testid="chart-tip"]', { timeout: 4000 });
  const waitHoverBg = loc => loc.evaluate(el => new Promise((resolve, reject) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none;background:var(--fg-ctrl-hover)';
    el.appendChild(probe);
    const target = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const deadline = Date.now() + 4000;
    const tick = () => {
      const current = getComputedStyle(el).backgroundColor;
      if (current === target) return resolve();
      if (Date.now() >= deadline) return reject(new Error(`hover background never reached ${target} (stuck at ${current})`));
      return setTimeout(tick, 25);
    };
    tick();
  }));
  await waitHoverBg(todayCol);
  const sparkTipParts = await page.locator('[data-testid="chart-tip"]').evaluate(el => ({
    title: el.querySelector("b")?.textContent || "",
    sub: el.querySelector("span")?.textContent || "",
  }));
  assert.match(sparkTipParts.title, /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4}$/, `spark tooltip title line is the full date (${sparkTipParts.title})`);
  assert.equal(sparkTipParts.sub, "3m · 3 sessions (1m + 1m + 1m)", "multi-session spark tooltip lists total and each session duration");
  const sparkHoverBg = await todayCol.evaluate(el => getComputedStyle(el).backgroundColor);
  assert.notEqual(sparkHoverBg, "rgba(0, 0, 0, 0)", "hovering an Overview spark day shows the dark pillar");
  await page.mouse.move(4, 4);
  await page.waitForFunction(() => !document.querySelector('[data-testid="chart-tip"]'), null, { timeout: 4000 });
  await page.evaluate(() => document.querySelectorAll('[data-testid="pnd-spark"] .gd-spark-col')[6].focus({ preventScroll: true }));
  await page.waitForSelector('[data-testid="chart-tip"]', { timeout: 4000 });
  const sparkFocusParts = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="chart-tip"]');
    return el ? { title: el.querySelector("b")?.textContent || "", sub: el.querySelector("span")?.textContent || "" } : null;
  });
  assert.deepEqual(sparkFocusParts, sparkTipParts, "keyboard focus shows the same tooltip on Overview spark days");
  await page.locator('[data-testid="pnd-tab-overview"]').focus();
  await page.waitForFunction(() => !document.querySelector('[data-testid="chart-tip"]'), null, { timeout: 4000 });
  await sparkCols.nth(0).hover();
  await page.waitForFunction(() => {
    const t = document.querySelector('[data-testid="chart-tip"] span');
    return Boolean(t && t.textContent === "No play");
  }, null, { timeout: 4000 });
  await waitHoverBg(sparkCols.nth(0));
  const emptyVsPlayedBarBg = await page.evaluate(() => {
    const cols = Array.from(document.querySelectorAll('[data-testid="pnd-spark"] .gd-spark-col'));
    return {
      hoveredEmptyColBg: getComputedStyle(cols[0]).backgroundColor,
      hoveredEmpty: getComputedStyle(cols[0].querySelector("i")).backgroundColor,
      played: getComputedStyle(document.querySelector('[data-testid="pnd-spark"] .gd-spark-col i.is-on')).backgroundColor,
    };
  });
  assert.notEqual(emptyVsPlayedBarBg.hoveredEmptyColBg, "rgba(0, 0, 0, 0)", "No play day hover also shows the dark pillar while its bar stays grey");
  assert.notEqual(emptyVsPlayedBarBg.hoveredEmpty, emptyVsPlayedBarBg.played, "hovering a No play day never paints it accent like a played bar");

  // Multi-session day pillar splits into 1 colored slice per session; 1-session day stays a single bar.
  const splitCheck = await page.evaluate(() => {
    const cols = Array.from(document.querySelectorAll('[data-testid="pnd-spark"] .gd-spark-col'));
    const todayStack = cols[6].querySelector('.gd-seg-stack');
    const slices = todayStack ? Array.from(todayStack.children) : [];
    const bgs = new Set(slices.map(el => getComputedStyle(el).backgroundColor));
    return {
      stackCount: todayStack ? 1 : 0,
      slices: slices.length,
      distinctColors: bgs.size,
      yesterdaySplit: Boolean(cols[5].querySelector('.gd-seg-stack')),
      yesterdaySingleOn: Boolean(cols[5].querySelector('i.is-on')),
    };
  });
  assert.equal(splitCheck.stackCount, 1, "3-session day renders a split pillar stack");
  assert.equal(splitCheck.slices, 3, "3-session day pillar contains exactly 3 session segments");
  assert.equal(splitCheck.distinctColors, 3, "session segments use distinct conditional colors");
  assert.equal(splitCheck.yesterdaySplit, false, "1-session day is not split");
  assert.equal(splitCheck.yesterdaySingleOn, true, "1-session day keeps its single solid bar");
  await page.mouse.move(4, 4);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="chart-tip"]'),
    null,
    { timeout: 4000 }
  );

  // the old always-open sidebar now lives in a Details slide-over opened from the hero
  await page.locator('[data-testid="pnd-details-open"]').click();
  await page.waitForSelector('[data-testid="gd-sheet"]', { timeout: 5000 });
  assert.match(await text('[data-testid="gd-compare-installed"]'), /11111111/);
  assert.match(await text('[data-testid="gd-compare-latest"]'), /Build 99999999/);
  assert.match(
    await text('[data-testid="gd-compare-state"]'),
    /Newer official build available/
  );
  assert.match(await text('[data-testid="pnd-proton"]'), /GOLD/);
  assert.match(await text('[data-testid="pnd-proton"]'), /Verified/);
  assert.equal(
    await page.locator('[data-testid="pnd-proton"] .gd-sec-head .gd-link').count(),
    1,
    "Compatibility heading carries the ProtonDB link"
  );
  assert.ok(
    (await page.locator(".gd-sheet .gd-sec-title").allTextContents()).includes(
      "Compatibility"
    ),
    "sections share one heading system"
  );
  assert.equal(
    await page.locator('.gd-sheet [data-testid="pnd-links"]').count(),
    0,
    "Store & community links live on Overview below Latest updates, not duplicated in sheet"
  );
  const yourCopyText = await text('[data-testid="pnd-meta"]');
  for (const label of ["Runner", "Proton", "Source", "Install size", "Game data 1", "Install folder"]) {
    assert.ok(yourCopyText.includes(label), `Details Your copy includes ${label}`);
  }
  assert.match(yourCopyText, /4\.00 GB/);
  assert.ok(!yourCopyText.includes("Platform"), "Platform is not duplicated inside Your copy");
  assert.equal(
    await page.locator('.gd-sheet [data-testid="pnd-chips"]').count(),
    1,
    "Tags chips moved into the Details sheet"
  );
  assert.match(await text('[data-testid="pnd-tags-section"]'), /Metroidvania/);
  assert.equal(
    await page.locator('.gd-sheet .gd-sec-title').allTextContents().then(t => t.filter(x => x === "Your copy").length),
    1,
    "single Your copy section in Details sheet"
  );
  const catChips = await page.locator(".gd-sheet .gd-cat-chip").allTextContents();
  assert.ok(catChips.includes("Single-player"), "categories render as chips");
  assert.equal(
    await page.locator('[data-testid="gd-copy-path"]').count(),
    1,
    "install path offers a copy action"
  );
  assert.equal(
    await page.locator('[data-testid="gd-open-folder"]').count(),
    1,
    "install path offers an open action"
  );
  await page.locator('[data-testid="gd-copy-path"]').click();
  await page.waitForFunction(
    () =>
      /Copied|Copy failed/.test(
        document.querySelector('[data-testid="gd-copy-path"]')?.textContent || ""
      ),
    null,
    { timeout: 3000 }
  );

  // technical: controller support, languages table, requirement level switch
  await page.waitForSelector('[data-testid="gd-tech"]', { timeout: 10000 });
  assert.equal(
    await page.locator('.gd-sheet [data-testid="gd-tech"]').count(),
    1,
    "technical details live in the Details sheet"
  );
  assert.match(await text('[data-testid="gd-controller"]'), /Partial support/);
  assert.match(await text('[data-testid="gd-languages"]'), /English/);
  assert.equal(
    await page.locator('[data-testid="gd-languages"] tbody tr').count(),
    2,
    "language rows"
  );
  assert.match(await text('[data-testid="gd-requirements"]'), /8 GB RAM/);
  assert.equal(
    await page.locator('[data-testid="gd-req-min"]').getAttribute("aria-selected"),
    "true",
    "Minimum specs selected inside Details Technical"
  );
  await page.locator('[data-testid="gd-req-rec"]').click();
  await page.waitForFunction(
    () =>
      /16 GB RAM/.test(
        document.querySelector('[data-testid="gd-requirements"]')?.textContent || ""
      ),
    null,
    { timeout: 5000 }
  );

  // sheet closes on Escape and on the close button; focus returns to the hero pill
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="gd-sheet"]'),
    null,
    { timeout: 3000 }
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid") || ""),
    "pnd-details-open",
    "focus returns to the Details pill after Escape"
  );
  await page.locator('[data-testid="pnd-details-open"]').click();
  await page.waitForSelector('[data-testid="gd-sheet"]', { timeout: 5000 });
  await page.locator('[data-testid="gd-sheet-close"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="gd-sheet"]'),
    null,
    { timeout: 3000 }
  );

  // achievements tab: panel renders for the linked Steam appid
  await page.locator('[data-testid="pnd-tab-achievements"]').click();
  await page.waitForSelector('[data-testid="ach-section"]', { timeout: 8000 });
  // the Goldberg Steam-emulator card sits in the live detail achievements panel (PlayniteDetail)
  await page.waitForSelector(
    '[data-testid="gd-ach-panel"] [data-testid="goldberg-card"]',
    { timeout: 8000 }
  );
  assert.match(await text('[data-testid="goldberg-card"]'), /Steam emulator/);
  assert.equal(
    await page.evaluate(() => {
      const gb = document.querySelector('[data-testid="goldberg-card"]');
      return Boolean(gb && gb.closest('[data-testid="fg-ach-emulator"]') && gb.closest('[data-testid="ach-section-summary"]'));
    }),
    true,
    "Steam emulator card is integrated inside the Progress summary section"
  );
  // manual emulator override: pin a family, save, the pill reflects it and it persists, then clear
  await page.waitForSelector('[data-testid="gb-override"]', { timeout: 8000 });
  assert.match(await text('[data-testid="gb-override"]'), /Emulator override/);
  const stateBefore = await text('[data-testid="goldberg-state"]');
  const overrideOf = id =>
    page.evaluate(
      async gid => (await window.electron.msp.goldberg.status(gid)).override,
      id
    );
  const ensureOverrideOpen = async () => {
    const sel = page.locator('[data-testid="gb-override-select"]');
    if ((await sel.count()) && (await sel.isVisible())) return;
    await page.locator('[data-testid="gb-override-toggle"]').click();
    await page.waitForSelector('[data-testid="gb-override-select"]', {
      state: "visible",
      timeout: 4000,
    });
  };
  try {
    await ensureOverrideOpen();
    await pickSelect(page, "gb-override-select", "RUNE");
    await page.locator('[data-testid="gb-override-save"]').click();
    await page.waitForFunction(
      () =>
        /Active · RUNE/.test(
          document.querySelector('[data-testid="goldberg-state"]')?.textContent || ""
        ),
      null,
      { timeout: 8000 }
    );
    assert.equal(
      (await overrideOf(hk.id))?.emulator,
      "rune",
      "pinned override persists through the main process"
    );
    assert.equal(
      await page.locator('[data-testid="goldberg-prepare"]').count(),
      0,
      "an active trackable emulator never offers a switch to Goldberg"
    );
    await ensureOverrideOpen();
    await pickSelect(page, "gb-override-select", "Auto (detected)");
    await page.locator('[data-testid="gb-override-save"]').click();
    await page.waitForFunction(
      expected =>
        (
          document.querySelector('[data-testid="goldberg-state"]')?.textContent || ""
        ).includes(expected),
      stateBefore,
      { timeout: 8000 }
    );
    assert.equal(await overrideOf(hk.id), null, "clearing the override persists");
    // Steamless standalone steam_api IPC path (Untitled Goose Game class): install, active status, repair, restore
    const gooseDir = path.join(workDir, "steamless-goose");
    fs.mkdirSync(gooseDir, { recursive: true });
    const gooseExe = path.join(gooseDir, "Untitled.exe");
    const peBuf = Buffer.alloc(512);
    peBuf.write("MZ", 0, "ascii");
    peBuf.writeUInt32LE(0x80, 0x3c);
    peBuf.write("PE\0\0", 0x80, "binary");
    peBuf.writeUInt16LE(0x8664, 0x84);
    fs.writeFileSync(gooseExe, peBuf);
    const goose = await page.evaluate(
      ({ dir, exe }) =>
        window.electron.msp.library.create({
          name: "Steamless Goose Fixture",
          installDir: dir,
          links: [
            {
              kind: "store",
              url: "https://store.steampowered.com/app/837470",
              label: "Steam",
            },
          ],
          launchConfig: {
            runner: "proton",
            executable: exe,
            args: "",
            workingDir: dir,
            env: {},
          },
        }),
      { dir: gooseDir, exe: gooseExe }
    );
    const gooseId = goose.id || goose.gameId || goose;
    try {
      await app.evaluate(
        ({ app }, { id }) => {
          const path = process.getBuiltinModule("path");
          const root =
            path.basename(app.getAppPath()) === "electron"
              ? path.dirname(app.getAppPath())
              : app.getAppPath();
          const req = process
            .getBuiltinModule("module")
            .createRequire(path.join(root, "package.json"));
          const reqCore = name =>
            req(path.join(root, "electron", "modules", "core", name));
          const msp = reqCore("msp.js");
          const ach = reqCore("achievements.js");
          ach.upsertDefinitions(
            msp.getDb(),
            id,
            [{ apiName: "ACH_SECRET_PRIZE", name: "Prize", description: "d", hidden: 0 }],
            "steam"
          );
          msp
            .getDb()
            .prepare(
              "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
            .run(
              `achievement_schema:${id}`,
              JSON.stringify({
                state: "ready",
                appid: "837470",
                since: 0,
                at: new Date().toISOString(),
                attempts: 0,
                nextAt: 0,
                reason: "",
              })
            );
        },
        { id: gooseId }
      );

      const stBefore = await page.evaluate(
        id => window.electron.msp.goldberg.status(id),
        gooseId
      );
      assert.equal(
        stBefore.needsStandaloneApi,
        true,
        "Steamless status exposes needsStandaloneApi for install prompt"
      );
      assert.equal(stBefore.canPrepare, true);

      const prep = await page.evaluate(
        id => window.electron.msp.goldberg.prepare(id),
        gooseId
      );
      assert.equal(prep.ok, true);
      assert.equal(
        prep.standaloneApi,
        true,
        "standalone prepare returns ok instead of throwing"
      );
      assert.equal(
        fs.existsSync(path.join(gooseDir, "steam_api64.dll")),
        true,
        "steam_api64.dll installed next to game exe"
      );
      assert.equal(
        fs.existsSync(path.join(gooseDir, "steam_settings", "steam_interfaces.txt")),
        true
      );

      const stAfter = await page.evaluate(
        id => window.electron.msp.goldberg.status(id),
        gooseId
      );
      assert.equal(stAfter.standaloneApi, true);
      assert.equal(stAfter.active, true, "card flips to Active after standalone install");
      assert.equal(stAfter.canPrepare, false);
      assert.equal(stAfter.mode, "already");
      const lcAfter = await app.evaluate(
        ({ app }, { id }) => {
          const path = process.getBuiltinModule("path");
          const root =
            path.basename(app.getAppPath()) === "electron"
              ? path.dirname(app.getAppPath())
              : app.getAppPath();
          const req = process
            .getBuiltinModule("module")
            .createRequire(path.join(root, "package.json"));
          const msp = req(path.join(root, "electron", "modules", "core", "msp.js"));
          return req(
            path.join(root, "electron", "modules", "core", "library.js")
          ).getGame(msp.getDb(), id).launchConfig;
        },
        { id: gooseId }
      );
      assert.equal(
        lcAfter.executable,
        gooseExe,
        "launch executable stays the game exe, not a loader"
      );

      await app.evaluate(
        ({ app }, { id }) => {
          const path = process.getBuiltinModule("path");
          const root =
            path.basename(app.getAppPath()) === "electron"
              ? path.dirname(app.getAppPath())
              : app.getAppPath();
          const req = process
            .getBuiltinModule("module")
            .createRequire(path.join(root, "package.json"));
          const reqCore = name =>
            req(path.join(root, "electron", "modules", "core", name));
          const msp = reqCore("msp.js");
          reqCore("achievements.js").upsertDefinitions(
            msp.getDb(),
            id,
            [{ apiName: "FIXED_ACH", name: "Fixed", description: "", hidden: 0 }],
            "steam"
          );
          msp
            .getDb()
            .prepare(
              "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
            .run(
              `achievement_schema:${id}`,
              JSON.stringify({
                state: "ready",
                appid: "999999",
                since: 0,
                at: new Date().toISOString(),
                attempts: 0,
                nextAt: 0,
                reason: "",
              })
            );
          reqCore("achievements-ipc.js").setAppidOverride(id, "999999");
        },
        { id: gooseId }
      );
      const stMismatch = await page.evaluate(
        id => window.electron.msp.goldberg.status(id),
        gooseId
      );
      assert.equal(stMismatch.mode, "repair");
      assert.equal(stMismatch.canPrepare, true);
      await page.evaluate(id => window.electron.msp.goldberg.prepare(id), gooseId);
      assert.equal(
        fs
          .readFileSync(path.join(gooseDir, "steam_settings", "steam_appid.txt"), "utf8")
          .trim(),
        "999999"
      );
      assert.equal(
        fs.existsSync(path.join(gooseDir, "ColdClientLoader.ini")),
        false,
        "repair never stacks ColdClientLoader"
      );

      const rest = await page.evaluate(
        id => window.electron.msp.goldberg.restore(id),
        gooseId
      );
      assert.equal(rest.ok, true);
      assert.equal(
        fs.existsSync(path.join(gooseDir, "steam_api64.dll")),
        false,
        "restore removes installed steam_api64.dll"
      );
    } finally {
      try {
        await app.evaluate(
          ({ app }, { id }) => {
            const path = process.getBuiltinModule("path");
            const root =
              path.basename(app.getAppPath()) === "electron"
                ? path.dirname(app.getAppPath())
                : app.getAppPath();
            const req = process
              .getBuiltinModule("module")
              .createRequire(path.join(root, "package.json"));
            const msp = req(path.join(root, "electron", "modules", "core", "msp.js"));
            const library = req(
              path.join(root, "electron", "modules", "core", "library.js")
            );
            const db = msp.getDb();
            library.deleteGame(db, id);
            db.prepare("DELETE FROM kv WHERE key LIKE ?").run(`%${id}%`);
          },
          { id: gooseId }
        );
      } catch (cleanupErr) {
        console.warn("goose fixture cleanup warning:", cleanupErr && cleanupErr.message);
      }
      fs.rmSync(gooseDir, { recursive: true, force: true });
    }

    // UE Galaxy-bridge IPC path (Ancestors class): replace bridge in UE Steamworks dir, Active card, Restore bridge
    const ueOuter = path.join(workDir, "ue-bridge-wrapper");
    const ueExeDir = path.join(ueOuter, "InnerRoot", "GameProj", "Binaries", "Win64");
    const ueWinDir = path.join(
      ueOuter,
      "InnerRoot",
      "Engine",
      "Binaries",
      "ThirdParty",
      "Steamworks",
      "Steamv139",
      "Win64"
    );
    fs.mkdirSync(ueExeDir, { recursive: true });
    fs.mkdirSync(ueWinDir, { recursive: true });
    fs.writeFileSync(path.join(ueWinDir, "Galaxy64.dll"), "GALAXY_SDK");
    const ueBridge = Buffer.from("ORIGINAL_BRIDGE_DLL");
    fs.writeFileSync(path.join(ueWinDir, "steam_api64.dll"), ueBridge);
    const uePe = Buffer.alloc(512);
    uePe.write("MZ", 0, "ascii");
    uePe.writeUInt32LE(0x80, 0x3c);
    uePe.write("PE\0\0", 0x80, "binary");
    uePe.writeUInt16LE(0x8664, 0x84);
    const ueExe = path.join(ueExeDir, "Game-Win64-Shipping.exe");
    fs.writeFileSync(ueExe, uePe);
    const ueGame = await page.evaluate(
      ({ dir, exe }) =>
        window.electron.msp.library.create({
          name: "UE Bridge Fixture",
          installDir: dir,
          links: [
            {
              kind: "store",
              url: "https://store.steampowered.com/app/536270",
              label: "Steam",
            },
          ],
          launchConfig: {
            runner: "proton",
            executable: exe,
            args: "",
            workingDir: dir,
            env: {},
          },
        }),
      { dir: ueOuter, exe: ueExe }
    );
    const ueId = ueGame.id || ueGame.gameId || ueGame;
    try {
      await app.evaluate(
        ({ app }, { id }) => {
          const path = process.getBuiltinModule("path");
          const root =
            path.basename(app.getAppPath()) === "electron"
              ? path.dirname(app.getAppPath())
              : app.getAppPath();
          const req = process
            .getBuiltinModule("module")
            .createRequire(path.join(root, "package.json"));
          const reqCore = name =>
            req(path.join(root, "electron", "modules", "core", name));
          const msp = reqCore("msp.js");
          reqCore("achievements.js").upsertDefinitions(
            msp.getDb(),
            id,
            [
              {
                apiName: "Ach_01_Save_The_Kid",
                name: "A Real Hero",
                description: "",
                hidden: 0,
              },
            ],
            "steam"
          );
          msp
            .getDb()
            .prepare(
              "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
            .run(
              `achievement_schema:${id}`,
              JSON.stringify({
                state: "ready",
                appid: "536270",
                since: 0,
                at: new Date().toISOString(),
                attempts: 0,
                nextAt: 0,
                reason: "",
              })
            );
        },
        { id: ueId }
      );

      const ueBefore = await page.evaluate(
        id => window.electron.msp.goldberg.status(id),
        ueId
      );
      assert.equal(ueBefore.active, false);
      assert.equal(ueBefore.needsStandaloneApi, true);

      const uePrep = await page.evaluate(
        id => window.electron.msp.goldberg.prepare(id),
        ueId
      );
      assert.equal(uePrep.ok, true);
      assert.equal(uePrep.standaloneApi, true);
      assert.equal(
        fs.readFileSync(path.join(ueWinDir, "steam_api64.dll")).equals(ueBridge),
        false,
        "bridge in UE Steamworks dir replaced"
      );
      assert.equal(
        fs.existsSync(path.join(ueExeDir, "steam_api64.dll")),
        false,
        "no DLL placed beside exe"
      );
      assert.equal(
        fs
          .readFileSync(path.join(ueWinDir, "steam_settings", "steam_appid.txt"), "utf8")
          .trim(),
        "536270"
      );

      const ueAfter = await page.evaluate(
        id => window.electron.msp.goldberg.status(id),
        ueId
      );
      assert.equal(ueAfter.standaloneApi, true);
      assert.equal(
        ueAfter.active,
        true,
        "card shows Active Goldberg after bridge replacement"
      );
      assert.equal(ueAfter.expectedAppid, "536270");

      const ueRest = await page.evaluate(
        id => window.electron.msp.goldberg.restore(id),
        ueId
      );
      assert.equal(ueRest.ok, true);
      assert.equal(
        fs.readFileSync(path.join(ueWinDir, "steam_api64.dll")).equals(ueBridge),
        true,
        "Restore puts original bridge back"
      );
      assert.deepEqual(fs.readdirSync(ueWinDir).sort(), [
        "Galaxy64.dll",
        "steam_api64.dll",
      ]);
    } finally {
      try {
        await app.evaluate(
          ({ app }, { id }) => {
            const path = process.getBuiltinModule("path");
            const root =
              path.basename(app.getAppPath()) === "electron"
                ? path.dirname(app.getAppPath())
                : app.getAppPath();
            const req = process
              .getBuiltinModule("module")
              .createRequire(path.join(root, "package.json"));
            const reqCore = name =>
              req(path.join(root, "electron", "modules", "core", name));
            const msp = reqCore("msp.js");
            reqCore("library.js").deleteGame(msp.getDb(), id);
            msp.getDb().prepare("DELETE FROM kv WHERE key LIKE ?").run(`%${id}%`);
          },
          { id: ueId }
        );
      } catch (cleanupErr) {
        console.warn(
          "ue bridge fixture cleanup warning:",
          cleanupErr && cleanupErr.message
        );
      }
      fs.rmSync(ueOuter, { recursive: true, force: true });
    }

    // GDK Game Pass (Palworld class): card shows Game Pass (GDK) title with no switch, backend prepare refuses too
    const gdkDir = path.join(workDir, "gdk-pal");
    const gdkBin = path.join(gdkDir, "Pal", "Binaries", "WinGDK");
    fs.mkdirSync(gdkBin, { recursive: true });
    fs.writeFileSync(path.join(gdkDir, "MicrosoftGame.config"), "<Game/>");
    fs.writeFileSync(
      path.join(gdkBin, "Palworld-WinGDK-Shipping.exe"),
      Buffer.alloc(512)
    );
    fs.writeFileSync(path.join(gdkBin, "OnlineFix64.dll"), "MZ");
    fs.writeFileSync(
      path.join(gdkBin, "OnlineFix.ini"),
      "[Main]\nProductId=9NKV34XDW014\n"
    );
    const gdkGame = await page.evaluate(
      ({ dir, exe }) =>
        window.electron.msp.library.create({
          name: "GDK Palworld Fixture",
          installDir: dir,
          links: [
            {
              kind: "store",
              url: "https://store.steampowered.com/app/1623730",
              label: "Steam",
            },
          ],
          launchConfig: {
            runner: "proton",
            executable: exe,
            args: "",
            workingDir: dir,
            env: {},
          },
        }),
      { dir: gdkDir, exe: path.join(gdkBin, "Palworld-WinGDK-Shipping.exe") }
    );
    const gdkId = gdkGame.id || gdkGame.gameId || gdkGame;
    // library.create over IPC does not emit LIBRARY_CHANGED_EVENT in the renderer; tell the open library to re-read
    await notifyLibraryChanged(page);
    try {
      const gdkSt = await page.evaluate(
        id => window.electron.msp.goldberg.status(id),
        gdkId
      );
      assert.equal(gdkSt.gdkOnlineFix, true);
      assert.equal(gdkSt.active, false);
      assert.equal(gdkSt.blockedFromSwitch, true);
      assert.equal(gdkSt.canPrepare, false);

      // navigate from hk detail back to library and open GDK fixture's Achievements tab
      if (await page.locator('[data-testid="pnd-back"]').count())
        await page.locator('[data-testid="pnd-back"]').click();
      await openLibraryTile(page, gdkId, "GDK Palworld Fixture");
      await page.waitForSelector('[data-testid="pnd-tab-achievements"]', {
        timeout: 10000,
      });
      await page.locator('[data-testid="pnd-tab-achievements"]').click();
      await page.waitForSelector(
        '[data-testid="gd-ach-panel"] [data-testid="goldberg-card"]',
        { timeout: 8000 }
      );
      assert.match(
        await text('[data-testid="goldberg-card"] h2'),
        /Game Pass \(GDK\) build/,
        "card title labels GDK Game Pass build"
      );
      assert.match(await text('[data-testid="goldberg-state"]'), /Not active/);
      assert.match(await text('[data-testid="goldberg-blocker"]'), /Xbox Game Pass/);
      assert.equal(
        await page.locator('[data-testid="goldberg-prepare"]').count(),
        0,
        "GDK card offers no Goldberg switch button"
      );

      let gdkRejected = null;
      try {
        await page.evaluate(id => window.electron.msp.goldberg.prepare(id), gdkId);
      } catch (err) {
        gdkRejected = String(err && (err.message || err));
      }
      assert.ok(
        gdkRejected && /Game Pass/.test(gdkRejected),
        `prepare refused GDK build: ${gdkRejected}`
      );
      assert.equal(
        fs.existsSync(path.join(gdkBin, "steam_api64.dll")),
        false,
        "no Goldberg DLL written"
      );
      assert.equal(
        fs.existsSync(path.join(gdkBin, "_msp-goldberg-backup")),
        false,
        "no backup manifest created on refused GDK switch"
      );
    } finally {
      try {
        const hkNameNow = await app.evaluate(
          ({ app }, { id, hkId }) => {
            const path = process.getBuiltinModule("path");
            const root =
              path.basename(app.getAppPath()) === "electron"
                ? path.dirname(app.getAppPath())
                : app.getAppPath();
            const req = process
              .getBuiltinModule("module")
              .createRequire(path.join(root, "package.json"));
            const reqCore = name =>
              req(path.join(root, "electron", "modules", "core", name));
            const msp = reqCore("msp.js");
            reqCore("library.js").deleteGame(msp.getDb(), id);
            msp.getDb().prepare("DELETE FROM kv WHERE key LIKE ?").run(`%${id}%`);
            const hkRow = reqCore("library.js").getGame(msp.getDb(), hkId);
            return (hkRow && hkRow.name) || "";
          },
          { id: gdkId, hkId: hk.id }
        );
        fs.rmSync(gdkDir, { recursive: true, force: true });
        await notifyLibraryChanged(page);
        // return UI to hk's detail on Achievements tab (search hk's current name so windowed grid renders it)
        if (await page.locator('[data-testid="pnd-back"]').count())
          await page.locator('[data-testid="pnd-back"]').click();
        await openLibraryTile(page, hk.id, hkNameNow || "");
        await page.waitForSelector('[data-testid="pnd-tab-achievements"]', {
          timeout: 10000,
        });
        await page.locator('[data-testid="pnd-tab-achievements"]').click();
        await page.waitForSelector(
          '[data-testid="gd-ach-panel"] [data-testid="goldberg-card"]',
          { timeout: 8000 }
        );
      } catch (cleanupErr) {
        console.warn("gdk fixture cleanup warning:", cleanupErr && cleanupErr.message);
      }
      fs.rmSync(gdkDir, { recursive: true, force: true });
    }

    // uplay_orbit (Far Cry 4 class): named Ubisoft card, no switch, manual checklist jump
    const orbitIni = path.join(hkInstallDir, "orbit_api.ini");
    fs.writeFileSync(orbitIni, "[Orbit]\nGameId = 420\n[Settings]\nUserName = Tester\n");
    try {
      await page.locator('[data-testid="pnd-back"]').click();
      await page.waitForSelector(`[data-testid="pnl-tile-${hk.id}"]`, { timeout: 8000 });
      await page.locator(`[data-testid="pnl-tile-${hk.id}"]`).click();
      await page.waitForSelector('[data-testid="pnd-tab-achievements"]', {
        timeout: 10000,
      });
      await page.locator('[data-testid="pnd-tab-achievements"]').click();
      await page.waitForSelector(
        '[data-testid="gd-ach-panel"] [data-testid="goldberg-manual-jump"]',
        { timeout: 8000 }
      );
      assert.match(
        await text('[data-testid="goldberg-card"] h2'),
        /Ubisoft Connect emulator/
      );
      assert.match(await text('[data-testid="goldberg-card"]'), /orbit_api\.ini/);
      assert.equal(
        await page.locator('[data-testid="goldberg-prepare"]').count(),
        0,
        "Orbit card offers no Goldberg switch"
      );
      await page.locator('[data-testid="goldberg-manual-jump"]').click();
      await page.waitForFunction(
        () =>
          document.activeElement &&
          (document.activeElement.getAttribute("data-testid") === "ach-toggle" ||
            document.activeElement.getAttribute("data-testid") === "ach-section"),
        null,
        { timeout: 4000 }
      );
      // return to library detail state expected below (appid count filter checks run on same tab)
    } finally {
      fs.rmSync(orbitIni, { force: true });
    }
  } finally {
    // never leave the fixture pinned if an assertion above fails (a broken page must not mask the error)
    await page
      .evaluate(id => window.electron.msp.goldberg.setOverride(id, null), hk.id)
      .catch(() => null);
  }
  await page.waitForFunction(
    () =>
      /appid 367520/.test(
        document.querySelector('[data-testid="ach-count"]')?.textContent || ""
      ),
    null,
    { timeout: 8000 }
  );

  // regression: Select filters inside the detail pane must not bubble a click-outside into the
  // library split pane (which used to close the detail and return to the Library).
  await page.evaluate(
    async ({ id }) => {
      const save = achievement =>
        window.electron.msp.achievements.save({ gameId: id, achievement });
      await save({
        apiName: "A_ZETA",
        name: "E2E Zeta",
        description: "",
        rarity: 40,
        rarityLabel: "Common",
        trophyType: "bronze",
      });
      await save({
        apiName: "Z_ALPHA",
        name: "E2E Alpha",
        description: "",
        rarity: 2,
        rarityLabel: "UltraRare",
        trophyType: "gold",
      });
    },
    { id: hk.id }
  );
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length >= 2,
    null,
    { timeout: 12000 }
  );
  const hashBefore = await page.evaluate(() => window.location.hash);
  const pick = async (testId, name) => {
    await page.locator(`[data-testid="${testId}"]`).click();
    await page.getByRole("option", { name }).click();
    await page.waitForTimeout(250);
    assert.equal(
      await page.evaluate(() => window.location.hash),
      hashBefore,
      `${testId} selection stays in the detail`
    );
    assert.equal(
      await page.locator('[data-testid="pnd-pane"]').count(),
      1,
      `${testId} keeps the detail pane open`
    );
  };
  await page.locator('[data-testid="ach-rar-ultra"]').click();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.location.hash), hashBefore, "rarity pill stays in detail");
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length === 1,
    null,
    { timeout: 4000 }
  );
  assert.match(await text('[data-testid="ach-row-name"]'), /E2E Alpha/);
  await page.locator('[data-testid="ach-rar-all"]').click();
  await page.waitForTimeout(250);
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length === 2,
    null,
    { timeout: 4000 }
  );
  await pick("ach-filter-trophy", /^gold$/i);
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length === 1,
    null,
    { timeout: 4000 }
  );
  await pick("ach-filter-trophy", /^All$/);
  await pick("ach-sort", /^Name$/);
  assert.match(await text('[data-testid="ach-row-name"]'), /E2E Alpha/);

  // Unlock E2E Zeta so the Latest unlocked summary card shows a real latest achievement.
  await page.evaluate(({ id }) => window.electron.msp.achievements.unlock({ gameId: id, apiName: "A_ZETA", unlocked: true }), { id: hk.id });
  // Organization pass: checklist above emulator card, no tracking chip, Closest next + Latest unlocked cards
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="ach-latest-unlocked"] strong')?.textContent || "").includes("E2E Zeta"),
    null,
    { timeout: 10000 }
  );
  const layoutOrder = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="gd-ach-panel"]');
    const sec = panel.querySelector('[data-testid="ach-section"]');
    const card = panel.querySelector('[data-testid="goldberg-card"]');
    const chip = panel.querySelector(".gda-track-chip");
    return {
      cardAfterList: card
        ? Boolean(sec.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
        : false,
      chipPresent: Boolean(chip),
      nextPresent: Boolean(panel.querySelector('[data-testid="ach-next-achievement"]')),
      latestText: panel.querySelector('[data-testid="ach-latest-unlocked"]')?.textContent || "",
      segButtonIds: Array.from(panel.querySelectorAll(".fg-status-seg > button")).map(el =>
        el.getAttribute("data-testid")
      ),
    };
  });
  assert.equal(
    layoutOrder.cardAfterList,
    true,
    "emulator tracking card sits below the checklist"
  );
  assert.equal(layoutOrder.chipPresent, false, "redundant tracking pill removed from achievement summary");
  assert.equal(layoutOrder.nextPresent, true, "Closest next achievement card remains");
  assert.match(layoutOrder.latestText, /Latest achievement unlocked.*E2E Zeta.*Unlocked/s, "Latest unlocked achievement shows name and unlock date");
  assert.deepEqual(
    layoutOrder.segButtonIds,
    ["ach-filter-all", "ach-filter-unlocked", "ach-filter-locked"],
    "segmented track holds exactly the status segments in order"
  );
  await page.locator('[data-testid="ach-manage-btn"]').click();
  await page.waitForSelector('[data-testid="ach-emulator-jump"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.locator('[data-testid="ach-emulator-jump"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-manage-menu"]'),
    null,
    { timeout: 4000 }
  );
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("data-testid") === "goldberg-card",
    null,
    { timeout: 4000 }
  );
  await page.locator('[data-testid="ach-manage-btn"]').evaluate(el => el.focus());

  // Achievements tab polish: overflow Manage menu, sliding segmented indicator, clear/reset filters, modal focus
  assert.equal(
    await page.locator('[data-testid="ach-change-steam"]').count(),
    0,
    "Change Steam match lives in the Manage menu, not cluttering the page"
  );
  await page.locator('[data-testid="ach-manage-btn"]').click();
  await page.waitForSelector('[data-testid="ach-manage-menu"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.waitForFunction(
    () => document.activeElement?.closest?.('[data-testid="ach-manage-menu"]'),
    null,
    { timeout: 4000 }
  );
  const focusBeforeArrow = await page.evaluate(
    () => document.activeElement?.getAttribute("data-testid") || ""
  );
  await page.keyboard.press("ArrowDown");
  const focusAfterArrow = await page.evaluate(
    () => document.activeElement?.getAttribute("data-testid") || ""
  );
  assert.ok(
    focusAfterArrow && focusAfterArrow !== focusBeforeArrow,
    `ArrowDown moves focus inside Manage menu (${focusBeforeArrow} -> ${focusAfterArrow})`
  );
  assert.equal(
    await page.evaluate(
      () => document.activeElement?.closest('[data-testid="ach-manage-menu"]') !== null
    ),
    true,
    "ArrowDown focus stays inside Manage menu"
  );
  assert.match(await text('[data-testid="ach-export-csv"]'), /Export CSV/);
  assert.equal(
    await page.locator('[data-testid="ach-import-csv"]').count(),
    1,
    "Import CSV is in Manage menu"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-pane"]').count(),
    1,
    "Manage menu keeps the detail pane open"
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-manage-menu"]'),
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
    "ach-manage-btn",
    "Escape from Manage menu returns focus to its trigger"
  );

  await page.locator('[data-testid="ach-manage-btn"]').click();
  await page.waitForSelector('[data-testid="ach-manage-menu"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-manage-menu"]'),
    null,
    { timeout: 4000 }
  );

  // Tab from inside Manage menu closes it and continues native Tab order from its trigger
  await page.locator('[data-testid="ach-manage-btn"]').click();
  await page.waitForFunction(
    () => document.activeElement?.closest('[data-testid="ach-manage-menu"]'),
    null,
    { timeout: 4000 }
  );
  await page.keyboard.press("Tab");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-manage-menu"]'),
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
    "ach-rar-all",
    "Tab from Manage menu lands on next filter control after trigger (not body top)"
  );

  const segRectX = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="gd-ach-panel"] .ach-filter-ind');
      if (!el) throw new Error("Missing segmented indicator (.ach-filter-ind)");
      return el.getBoundingClientRect().x;
    });
  const segAllX = await segRectX();
  await page.locator('[data-testid="ach-filter-unlocked"]').click();
  await page.waitForFunction(
    prevX => {
      const el = document.querySelector('[data-testid="gd-ach-panel"] .ach-filter-ind');
      return el ? Math.abs(el.getBoundingClientRect().x - prevX) > 4 : false;
    },
    segAllX,
    { polling: 100, timeout: 4000 }
  );
  await page.locator('[data-testid="ach-filter-all"]').click();
  await page.waitForFunction(
    prevX => {
      const el = document.querySelector('[data-testid="gd-ach-panel"] .ach-filter-ind');
      return el ? Math.abs(el.getBoundingClientRect().x - prevX) <= 2 : false;
    },
    segAllX,
    { polling: 100, timeout: 4000 }
  );

  await page.locator('[data-testid="ach-search"]').fill("zzz-nothing-matches");
  await page.waitForSelector('[data-testid="ach-empty-filter"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.locator('[data-testid="ach-empty-reset"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="ach-search"]')?.value === "",
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.locator('[data-testid="ach-filter-all"]').getAttribute("aria-pressed"),
    "true",
    "empty-state Clear filters resets status segment"
  );
  assert.ok(
    (await page.locator('[data-testid="ach-row"]').count()) >= 2,
    "Clear filters restores rows"
  );
  await page.locator('[data-testid="ach-search"]').fill("E2E");
  await page.locator('[data-testid="ach-search-clear"]').click();
  assert.equal(
    await page.inputValue('[data-testid="ach-search"]'),
    "",
    "search clear button empties query"
  );
  await pick("ach-sort", /^Custom order$/);

  await page.locator('[data-testid="ach-add"]').click();
  await page.waitForSelector('[data-testid="ach-modal"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("data-testid") === "achf-name",
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.locator('[data-testid="achf-save"]').isDisabled(),
    true,
    "Add achievement disabled until Name is filled"
  );
  assert.match(await text(".ach-modal-foot-hint"), /Enter a name to save/);
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-modal"]'),
    null,
    { timeout: 4000 }
  );

  // polish round 3: progress bar renders real height, locked rows show an explicit Mark unlocked action, Edit lives in row menu
  const barH = await page.evaluate(() =>
    Math.round(
      document.querySelector(".gda-summary .ach-bar-wide")?.getBoundingClientRect()
        .height || 0
    )
  );
  assert.ok(barH >= 6, `progress bar track has visible height (${barH}px)`);
  assert.match(
    await text('[data-testid="ach-row"] .ach-toggle-btn'),
    /Mark unlocked/,
    "locked row shows labelled Mark unlocked button"
  );
  await page
    .locator('[data-testid="ach-row"] [data-testid="ach-menu-btn"]')
    .first()
    .click();
  await page.waitForSelector('[data-testid="ach-menu"] [data-testid="ach-edit"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.locator('[data-testid="ach-menu"] [data-testid="ach-edit"]').click();
  await page.waitForSelector('[data-testid="ach-modal"]', {
    state: "visible",
    timeout: 4000,
  });
  assert.match(await text("#ach-modal-title"), /Edit achievement/);
  assert.ok(
    (await page.inputValue('[data-testid="achf-name"]')).length > 0,
    "row menu Edit prefills the achievement name"
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-modal"]'),
    null,
    { timeout: 4000 }
  );

  await page
    .locator('[data-testid="ach-row"] [data-testid="ach-menu-btn"]')
    .first()
    .click();
  await page.waitForSelector('[data-testid="ach-menu"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.waitForFunction(
    () => document.activeElement?.closest('[data-testid="ach-menu"]'),
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
    "ach-edit",
    "opening row menu focuses its first menu item"
  );
  await page.keyboard.press("ArrowDown");
  const rowArrowFocus = await page.evaluate(() => ({
    testid: document.activeElement?.getAttribute("data-testid") || "",
    inMenu: Boolean(document.activeElement?.closest('[data-testid="ach-menu"]')),
  }));
  assert.ok(
    rowArrowFocus.inMenu && rowArrowFocus.testid !== "ach-edit",
    "ArrowDown moves focus to another item within row menu"
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="ach-menu"]'),
    null,
    { timeout: 4000 }
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
    "ach-menu-btn",
    "Escape from row menu returns focus to its trigger"
  );

  // non-destructive row menu action never lets focus drop to <body> during async IPC
  await page
    .locator('[data-testid="ach-row"] [data-testid="ach-menu-btn"]')
    .first()
    .click();
  await page.waitForSelector('[data-testid="ach-menu"]', {
    state: "visible",
    timeout: 4000,
  });
  await page.evaluate(() => {
    window.__focusSawBody = false;
    window.__focusWatchStop = false;
    const tick = () => {
      if (!document.activeElement || document.activeElement === document.body)
        window.__focusSawBody = true;
      if (!window.__focusWatchStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const expectedFirstAfterMove = await page.evaluate(
    () =>
      document
        .querySelectorAll('[data-testid="ach-row"]')[1]
        ?.getAttribute("data-api-name") || ""
  );
  assert.ok(expectedFirstAfterMove, "fixture has at least two rows before Move down");
  await page.locator('[data-testid="ach-menu"] button', { hasText: "Move down" }).click();
  await page.waitForFunction(
    expectedFirst => {
      const first = document.querySelector('[data-testid="ach-row"]');
      return (
        !document.querySelector(".ach-menu") &&
        Boolean(first && first.getAttribute("data-api-name") === expectedFirst)
      );
    },
    expectedFirstAfterMove,
    { timeout: 6000 }
  );
  await page.evaluate(
    () =>
      new Promise(resolve =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            window.__focusWatchStop = true;
            resolve();
          })
        )
      )
  );
  assert.equal(
    await page.evaluate(() => window.__focusSawBody),
    false,
    "focus never drops to <body> during Move down action"
  );

  // hiding a row unmounts it -> focus moves to the adjacent surviving row's More button
  const firstRowBeforeHide = (await text('[data-testid="ach-row-name"]')).trim();
  await page
    .locator('[data-testid="ach-row"] [data-testid="ach-menu-btn"]')
    .first()
    .click();
  await page.waitForSelector('[data-testid="ach-menu"]', {
    state: "visible",
    timeout: 4000,
  });
  await page
    .locator('[data-testid="ach-menu"] button', { hasText: "Hide from list" })
    .click();
  try {
    await page.waitForFunction(
      () => {
        const a = document.activeElement;
        return (
          document.querySelectorAll('[data-testid="ach-row"]').length === 1 &&
          a &&
          a.getAttribute("data-testid") === "ach-menu-btn"
        );
      },
      null,
      { timeout: 6000 }
    );
  } catch (err) {
    console.error(
      "HIDE FOCUS TIMEOUT:",
      JSON.stringify(
        await page.evaluate(() => ({
          rows: document.querySelectorAll('[data-testid="ach-row"]').length,
          activeTestId: document.activeElement?.getAttribute?.("data-testid"),
          activeTag: document.activeElement?.tagName,
          activeClass: document.activeElement?.className,
        }))
      )
    );
    throw err;
  }
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
    "ach-menu-btn",
    "after Hide removes row, focus lands on surviving row's More button"
  );

  // restore fixture to its two visible rows so later assertions keep their expected counts
  await page.locator('[data-testid="ach-filter-filtered"]').click();
  await page.waitForSelector('[data-testid="ach-row"]', { state: "visible" });
  await page.waitForFunction(
    n => document.querySelectorAll('[data-testid="ach-row"]').length === 2,
    null,
    { timeout: 4000 }
  );
  const hiddenRowLoc = page.locator('[data-testid="ach-row"]', {
    hasText: firstRowBeforeHide,
  });
  await hiddenRowLoc.locator('[data-testid="ach-menu-btn"]').click();
  await page.waitForSelector('[data-testid="ach-menu"]', {
    state: "visible",
    timeout: 4000,
  });
  await page
    .locator('[data-testid="ach-menu"] button', { hasText: "Show in list" })
    .click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="ach-row"]').length === 2,
    null,
    { timeout: 4000 }
  );
  if (await page.locator('[data-testid="ach-filter-reset"]').count()) {
    await page.locator('[data-testid="ach-filter-reset"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="ach-row"]').length === 2,
      null,
      { timeout: 4000 }
    );
  }

  // achievements tab: summary has one closed border, toolbar unframed, interior rows keep hairlines
  await assertBorderContract(
    page,
    'Achievements',
    ['.fg-ach-panel .gda-summary'],
    ['.fg-ach-panel .fg-ach-toolbar'],
    ['.fg-ach-panel .fg-ach-grid .ach-tile']
  );

  // reviews tab
  await page.locator('[data-testid="pnd-tab-reviews"]').click();
  await page.waitForSelector('[data-testid="pnd-review-summary"]', { timeout: 8000 });
  assert.match(
    await text('[data-testid="pnd-review-summary"]'),
    /Overwhelmingly Positive/
  );
  assert.equal(
    await page.locator('[data-testid="pnd-review-summary"] > .rev-half').count(),
    2,
    "Reviews summary renders both Recent and Overall columns"
  );
  assert.match(await text('[data-testid="pnd-review-overall"]'), /Overall in your language/);
  assert.ok((await text('[data-testid="pnd-review-recent"]')).length > 10, "Recent reviews column is populated");
  assert.match(await text('[data-testid="pnd-review-card"]'), /great game/);
  assert.equal(
    await page.locator('[data-testid="pnd-review-filter-all"]').count(),
    1,
    "review filter pills render"
  );

  // long reviews clamp behind a Read more toggle (measured against the 6-line clamp)
  await page.waitForSelector('[data-testid="pnd-review-expand"]', { timeout: 5000 });
  assert.equal(
    await page.locator('[data-testid="pnd-review-expand"]').count(),
    1,
    "only the overflowing review gets a toggle"
  );
  const expand = page.locator('[data-testid="pnd-review-expand"]').first();
  assert.equal(await expand.getAttribute("aria-expanded"), "false");
  assert.match(await expand.textContent(), /Read more/);
  const clampState = () =>
    page.evaluate(() => {
      const body = document.querySelectorAll(".rev-text")[1];
      return body.scrollHeight > body.clientHeight + 2;
    });
  assert.equal(await clampState(), true, "long review is visually clamped");
  await expand.click();
  assert.equal(await expand.getAttribute("aria-expanded"), "true");
  assert.match(await expand.textContent(), /Show less/);
  assert.equal(await clampState(), false, "expanded review shows the full text");
  await expand.click();
  assert.equal(await expand.getAttribute("aria-expanded"), "false");
  assert.match(await expand.textContent(), /Read more/);

  await assertBorderContract(
    page,
    'Reviews',
    ['.fg-reviews .rev-hero', '.fg-reviews .review-list'],
    ['.fg-reviews .fg-rev-bar'],
    ['.fg-reviews .review-list .review-item']
  );

  // activity tab: stat sub-lines, recorded/imported split, period chart and day-grouped sessions
  await page.locator('[data-testid="pnd-tab-activity"]').click();
  await page.waitForSelector('[data-testid="pnd-activity"]', { timeout: 8000 });
  assert.match(
    await text('[data-testid="gd-stat-total"]'),
    /2h 10m/,
    "total play time stays the imported + recorded sum"
  );
  assert.match(
    await text('[data-testid="gd-stat-sessions"]'),
    /^4$/,
    "session count is the recorded session count (1 yesterday + 3 today)"
  );
  assert.match(
    await text('[data-testid="pnd-activity-imported"]'),
    /recorded .* imported/,
    "coverage separates recorded from imported time"
  );
  await page.waitForSelector('[data-testid="pnd-chart"] .gd-chart-col', {
    timeout: 6000,
  });
  assert.equal(
    await page.locator('[data-testid="pnd-chart"] .gd-chart-col').count(),
    7,
    "the chart opens on the 7-day window that actually holds the sessions"
  );
  const zeroBars = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-testid="pnd-chart"] .gd-chart-col.is-zero .gd-chart-bar'
      ),
    ].map(el => el.getBoundingClientRect().height)
  );
  assert.ok(zeroBars.length >= 1, "the 7-day window pads days without play");
  assert.equal(
    zeroBars.every(height => height >= 4 && height <= 10),
    true,
    `days without play draw a small grey stub pillar (${zeroBars.join(", ")})`
  );
  const activityZeroVsPlayedBg = await page.evaluate(() => {
    const zero = document.querySelector('[data-testid="pnd-chart"] .gd-chart-col.is-zero .gd-chart-bar');
    const played = document.querySelector('[data-testid="pnd-chart"] .gd-chart-col:not(.is-zero) .gd-chart-bar');
    return { zero: getComputedStyle(zero).backgroundColor, played: getComputedStyle(played).backgroundColor };
  });
  assert.notEqual(activityZeroVsPlayedBg.zero, activityZeroVsPlayedBg.played, "Activity No-play stubs stay grey, not accent");
  const actSplit = await page.evaluate(() => {
    const cols = Array.from(document.querySelectorAll('[data-testid="pnd-chart"] .gd-chart-col'));
    const today = cols[6];
    const stack = today.querySelector('.gd-seg-stack');
    const segs = stack ? Array.from(stack.children) : [];
    const yStack = cols[5].querySelector('.gd-seg-stack');
    return { segs: segs.length, colors: new Set(segs.map(s => getComputedStyle(s).backgroundColor)).size, yesterdaySplit: Boolean(yStack) };
  });
  assert.equal(actSplit.segs, 3, "Activity chart splits the 3-session day pillar into 3 segments");
  assert.equal(actSplit.colors, 3, "Activity chart session segments carry distinct conditional colors");
  assert.equal(actSplit.yesterdaySplit, false, "Activity chart leaves 1-session day unsplit");
  // 7-day chart spans the full plot width (not a fixed 14-column track bunching bars on the left)
  const span7 = await page.evaluate(() => {
    const bars = document.querySelector('[data-testid="pnd-chart"]');
    const cols = Array.from(bars.querySelectorAll(".gd-chart-col"));
    const r = bars.getBoundingClientRect();
    return { left: cols[0].getBoundingClientRect().left - r.left, right: r.right - cols[cols.length - 1].getBoundingClientRect().right };
  });
  assert.ok(span7.left < 2 && span7.right < 2, `7-day bars span the full chart width (${JSON.stringify(span7)})`);

  // hovering a day column matches Overview spark semantics: no column pillar, date title + playtime/session sub-line
  // (the tooltip hides on scroll, so bring the bar into view and let the scroll settle first)
  const playedCol = page
    .locator('[data-testid="pnd-chart"] .gd-chart-col:not(.is-zero)')
    .first();
  await playedCol.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await playedCol.hover();
  await waitHoverBg(playedCol);
  await page.waitForSelector('[data-testid="chart-tip"]', { timeout: 4000 });
  const actTipParts = await page.locator('[data-testid="chart-tip"]').evaluate(el => ({
    title: el.querySelector("b")?.textContent || "",
    sub: el.querySelector("span")?.textContent || "",
  }));
  assert.match(actTipParts.title, /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4}$/, `activity chart tooltip title line is the full date (${actTipParts.title})`);
  assert.match(actTipParts.sub, /\d+m · 1 session/, `activity chart tooltip sub-line shows playtime and session count (${actTipParts.sub})`);
  await page.waitForTimeout(200);
  assert.equal(
    await playedCol.evaluate(el => getComputedStyle(el).backgroundColor),
    sparkHoverBg,
    "Activity chart hover shows the exact same dark pillar colour as the Overview spark"
  );
  await page.mouse.move(4, 4);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="chart-tip"]'),
    null,
    { timeout: 4000 }
  );
  await playedCol.evaluate(el => el.focus({ preventScroll: true }));
  await page.waitForSelector('[data-testid="chart-tip"]', { timeout: 4000 });
  assert.deepEqual(
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="chart-tip"]');
      return el ? { title: el.querySelector("b")?.textContent || "", sub: el.querySelector("span")?.textContent || "" } : null;
    }),
    actTipParts,
    "keyboard focus shows the same tooltip on Activity chart days"
  );
  // denser windows also fit on one row with non-zero bars and no horizontal overflow
  await page.locator('.fg-activity .seg-btn', { hasText: "30 days" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="pnd-chart"] .gd-chart-col').length === 30,
    null,
    { timeout: 4000 }
  );
  const fitsPlot = () => {
    const bars = document.querySelector('[data-testid="pnd-chart"]');
    const cols = Array.from(bars.querySelectorAll(".gd-chart-col"));
    const r = bars.getBoundingClientRect();
    const last = cols[cols.length - 1].getBoundingClientRect();
    return {
      minColWidth: Math.min(...cols.map(c => c.getBoundingClientRect().width)),
      rightOverflow: last.right - r.right,
      scrollOverflow: bars.scrollWidth - bars.clientWidth,
    };
  };
  const fit30 = await page.evaluate(fitsPlot);
  assert.ok(
    fit30.minColWidth > 2 && fit30.rightOverflow < 1 && fit30.scrollOverflow <= 1,
    `30-day bars stay non-zero and inside the plot (${JSON.stringify(fit30)})`
  );
  await page.locator('[data-testid="gd-chart-period-all"]').click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-testid="pnd-chart"] .gd-chart-col').length === 2,
    null,
    {
      timeout: 4000,
    }
  );
  const fitAll = await page.evaluate(fitsPlot);
  assert.ok(
    fitAll.minColWidth > 2 && fitAll.rightOverflow < 1 && fitAll.scrollOverflow <= 1,
    `All-time bars stay non-zero and inside the plot (${JSON.stringify(fitAll)})`
  );
  assert.match(await text('[data-testid="gd-chart-summary"]'), /played/);
  assert.equal(
    await page.locator('[data-testid="gd-session-row"]').count(),
    4,
    "all recorded sessions are listed"
  );
  assert.equal(
    await page.locator(".gd-sess-group").count(),
    2,
    "sessions group under their local day"
  );

  await assertBorderContract(
    page,
    'Activity',
    ['.fg-activity .metric-strip', '.fg-activity .chart-wrap', '.fg-activity .sess-wrap'],
    ['.fg-activity .fg-sec-head'],
    ['.fg-activity .sess-row']
  );

  // soundtrack tab: mockup Steam tracklist mode + stream player mode (offline caches above)
  await page.locator('[data-testid="pnd-tab-soundtrack"]').click();
  await page.waitForSelector('[data-testid="gd-track-list"]', { timeout: 10000 });
  assert.equal(
    await page.locator('[data-st-mode="this"]').getAttribute("aria-pressed"),
    "true",
    "Steam tracklist mode opens by default when a soundtrack exists"
  );
  assert.equal(
    await page.locator('[data-testid="gd-track-list"] .track-row').count(),
    2,
    "Disc 1 tracklist renders its 2 tracks"
  );
  assert.match(await text('[data-testid="gd-track-list"]'), /Dirtmouth/);
  assert.equal(
    await page.locator('[data-testid="gd-track-play"]').count(),
    0,
    "Steam tracklist rows are track metadata, not fake stream buttons"
  );
  await page.locator('[data-disc-btn="1"]').click();
  assert.match(await text('[data-testid="gd-track-list"]'), /Falsehood/);
  assert.equal(
    (await text('[data-testid="gd-track-list"]')).includes("Dirtmouth"),
    false,
    "switching to Disc 2 replaces track rows"
  );
  await page.locator('[data-st-mode="stream"]').click();
  await page.waitForSelector('[data-testid="gd-track-play"]', { timeout: 5000 });
  assert.equal(
    await page.locator('[data-testid="gd-track-play"]').count(),
    2,
    "Stream mode renders playable KHInsider track rows"
  );
  await page.locator('[data-testid="gd-track-play"]').first().click();
  await page.waitForSelector('[data-testid="gd-player-bar"]', { state: "visible", timeout: 5000 });
  // Player bar is portalled to body: verify fixed glass styling and a wide scrub slider, plus real duration loaded
  await page.waitForFunction(() => {
    const audio = document.querySelector('[data-testid="gd-audio"]');
    return Boolean(audio && Number.isFinite(audio.duration) && audio.duration >= 25);
  }, null, { timeout: 10000 });
  // Pause playback during scrub/skip assertions so positions are exact (seeking must work while paused too)
  await page.evaluate(() => document.querySelector('[data-testid="gd-audio"]').pause());
  const barMetrics = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="gd-player-bar"]');
    const range = document.querySelector('[data-testid="gd-seek-range"]');
    return {
      position: getComputedStyle(bar).position,
      bg: getComputedStyle(bar).backgroundColor,
      rangeWidth: range.getBoundingClientRect().width,
      backPresent: Boolean(document.querySelector('[data-testid="gd-seek-back"]')),
      fwdPresent: Boolean(document.querySelector('[data-testid="gd-seek-fwd"]')),
    };
  });
  assert.equal(barMetrics.position, "fixed", "mini player portal has fixed positioning styles applied");
  assert.notEqual(barMetrics.bg, "rgba(0, 0, 0, 0)", "mini player portal has an opaque glass background");
  assert.ok(barMetrics.rangeWidth >= 120, `scrub slider is wide enough to scrub accurately (${barMetrics.rangeWidth}px)`);
  assert.ok(barMetrics.backPresent && barMetrics.fwdPresent, "±15s forward/backward skip controls render");

  // Scrub to 2s via slider → forward 15s → back 15s, verifying currentTime moves both ways
  const rangeAfterScrub = await page.evaluate(() => {
    const input = document.querySelector('[data-testid="gd-seek-range"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    setter.call(input, "2");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    return Number(input.value);
  });
  assert.ok(Math.abs(rangeAfterScrub - 2) < 0.1, `range thumb value tracked scrub without getting stuck (${rangeAfterScrub})`);
  await page.waitForTimeout(200);
  let curAfter = await page.evaluate(() => document.querySelector('[data-testid="gd-audio"]').currentTime);
  assert.ok(Math.abs(curAfter - 2) < 0.1, `slider scrub set position at 2s (${curAfter})`);

  await page.locator('[data-testid="gd-seek-fwd"]').click();
  await page.waitForTimeout(150);
  curAfter = await page.evaluate(() => document.querySelector('[data-testid="gd-audio"]').currentTime);
  assert.ok(Math.abs(curAfter - 17) < 0.1, `forward skip advanced +15s from 2s to 17s (${curAfter})`);

  await page.locator('[data-testid="gd-seek-back"]').click();
  await page.waitForTimeout(150);
  curAfter = await page.evaluate(() => document.querySelector('[data-testid="gd-audio"]').currentTime);
  assert.ok(Math.abs(curAfter - 2) < 0.1, `back skip rewound -15s from 17s to 2s (${curAfter})`);

  // Reaching track end auto-advances to the next track in the album
  await page.evaluate(() => {
    const audio = document.querySelector('[data-testid="gd-audio"]');
    audio.currentTime = Math.max(0, audio.duration - 0.35);
    if (audio.paused) audio.play().catch(() => {});
  });
  await page.waitForFunction(
    () => (document.querySelector('.st-track-btn.is-playing')?.textContent || "").includes("Falsehood"),
    null,
    { timeout: 8000 }
  );
  await page.locator('.fg-pb-close').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="gd-player-bar"]'),
    null,
    { timeout: 4000 }
  );

  await assertBorderContract(
    page,
    'Soundtrack',
    ['.fg-soundtrack .st-album', '.fg-soundtrack .tracks-card'],
    [],
    ['.fg-soundtrack .tracks-card .st-track-btn']
  );

  // trainers tab (mocked FLiNG endpoint)
  await page.locator('[data-testid="pnd-tab-trainers"]').click();
  await page.waitForSelector('[data-testid="gd-trainer"], .gd-trainer', {
    timeout: 10000,
  });
  assert.match(
    await text(".gd-trainer, [data-testid='gd-trainer']"),
    /Hollow Knight Trainer/
  );
  await assertBorderContract(
    page,
    'Trainers',
    ['.fg-trainers .trainer-found', '.fg-trainers .info-strip']
  );
  assert.equal(await page.locator('[data-testid="gd-trainer-page"]').count(), 0, "separate Open trainer page button removed");
  assert.equal(await page.locator('[data-testid="gd-trainer-download"]').isDisabled(), false, "Download trainer button enabled");
  assert.match(await text('[data-testid="gd-trainer-download"]'), /Download trainer/);

  // More menu is portalled above the hero stats: items must be hit-testable, not covered
  await page.locator('[data-testid="pnd-more"]').click();
  await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 5000 });
  const menuHit = await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="pnd-menu"]');
    const item = menu.querySelector("button");
    const r = item.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      inside: menu.contains(hit),
      viewport: innerHeight,
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
    };
  });
  assert.equal(
    menuHit.inside,
    true,
    `menu item must be on top (${JSON.stringify(menuHit)})`
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="pnd-menu"]'),
    null,
    { timeout: 3000 }
  );

  // Edit game → Search metadata: IGN search, pick the match, replace the entry's metadata
  await page.locator('[data-testid="pnd-more"]').click();
  await page.waitForSelector('[data-testid="pnd-menu"]', { timeout: 5000 });
  await page.locator('[data-testid="pnd-menu-edit"]').click();
  await page.waitForSelector('[data-testid="game-form"]', { timeout: 5000 });
  assert.equal(
    await page.locator('[data-testid="gf-save"]').isDisabled(),
    true,
    "Save stays disabled until an edit is made"
  );
  await page.locator('[data-testid="gf-tab-launch"]').click();
  await page.waitForSelector('[data-testid="gf-data-choices"]', { timeout: 8000 });
  assert.match(
    await text('[data-testid="gf-data-choices"]'),
    /Hollow Knight/,
    "other-launcher prefix detected in the picker"
  );
  await page.waitForSelector('[data-testid="gf-data-own"]', { timeout: 8000 });
  await page.locator('[data-testid="gf-tab-basics"]').click();
  await page.locator('[data-testid="gf-meta-open"]').click();
  await page.waitForSelector('[data-testid="meta-match-result"]', { timeout: 8000 });
  assert.match(await text('[data-testid="meta-match-result"]'), /Brawlhalla/);
  await page.locator('[data-testid="meta-match-result"]').first().click();
  await page.waitForSelector('[data-testid="meta-review"]', { timeout: 15000 });
  assert.match(
    await text('[data-testid="meta-review-count"]'),
    /changes? differ from the fetched metadata/
  );
  assert.equal(
    await page.locator('[data-testid="meta-review-name"]').isChecked(),
    true,
    "auto fields are ticked"
  );
  assert.equal(
    await page.locator('[data-testid="meta-review-artwork"]').count(),
    1,
    "manual artwork gets a review row"
  );
  assert.equal(
    await page.locator('[data-testid="meta-review-artwork"]').isChecked(),
    false,
    "manifest artwork starts unticked"
  );
  assert.match(
    await text('[data-testid="meta-review-row-artwork"]'),
    /Custom cover, Custom background/
  );
  // Clicking the row label (not just the checkbox) must toggle it without closing the detail pane.
  const artLabel = page
    .locator('[data-testid="meta-review-row-artwork"]')
    .getByText("Artwork", { exact: true });
  await artLabel.click();
  assert.equal(
    await page.locator('[data-testid="meta-review-artwork"]').isChecked(),
    true,
    "artwork label toggles the checkbox"
  );
  assert.equal(
    await page.locator('[data-testid="pnd-pane"]').count(),
    1,
    "portal label click keeps the detail pane open"
  );
  assert.equal(
    await page.locator('[data-testid="game-form"]').count(),
    1,
    "portal label click keeps the edit dialog open"
  );
  await artLabel.click();
  assert.equal(
    await page.locator('[data-testid="meta-review-artwork"]').isChecked(),
    false,
    "artwork label untoggles"
  );
  await page.locator('[data-testid="meta-review-apply"]').click();
  await page.waitForSelector('[data-testid="gf-meta-note"]', { timeout: 15000 });
  const note = await text('[data-testid="gf-meta-note"]');
  assert.match(note, /Replaced \d+ fields? from Brawlhalla/);
  assert.match(
    note,
    /Press Save changes to apply/,
    "note says the form still needs saving"
  );
  assert.equal(
    await page.locator('[data-testid="gf-save"]').isDisabled(),
    false,
    "metadata edits enable Save even with another launcher's data detected"
  );
  assert.equal(
    await page.inputValue('[data-testid="gf-name"]'),
    "Brawlhalla",
    "picked name replaces the old one"
  );
  assert.match(
    await page.inputValue('[data-testid="gf-links"]'),
    /store\.steampowered\.com\/app\/291550/
  );
  assert.match(
    await page.inputValue('[data-testid="gf-links"]'),
    /ign\.com\/games\/brawlhalla/,
    "IGN link added"
  );
  assert.match(
    await page.inputValue('[data-testid="gf-release"]'),
    /^\d{4}-\d{2}-\d{2}$/,
    "release date normalized from metadata"
  );
  const pickedPublisher = await page.inputValue('[data-testid="gf-publisher"]');
  assert.ok(
    pickedPublisher && pickedPublisher !== "Team Cherry",
    "publisher replaced from metadata"
  );
  const pickedDeveloper = await page.inputValue('[data-testid="gf-developer"]');
  assert.ok(
    pickedDeveloper && pickedDeveloper !== "Team Cherry",
    "developer replaced from metadata"
  );
  assert.match(
    await page.inputValue('[data-testid="gf-version"]'),
    /^(?:Build \d+|v?\d+\.\d+)/,
    "version filled from the metadata service"
  );
  assert.equal(
    await page.locator('[data-testid="gf-tag-2d-fighter"]').getAttribute("aria-pressed"),
    "true",
    "Steam tags filled from how-to-play"
  );
  await page.locator('[data-testid="gf-save"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="game-form"]'),
    null,
    { timeout: 8000 }
  );
  const savedGame = await page.evaluate(id => window.electron.msp.library.get(id), hk.id);
  const savedLinks = savedGame.links.map(l => l.url);
  assert.ok(
    savedLinks.some(url => url.includes("/app/291550")),
    "Steam link persisted on the game"
  );
  assert.equal(savedGame.name, "Brawlhalla", "picked name persisted");
  assert.equal(
    savedGame.developer && savedGame.developer.name,
    "Blue Mammoth Games",
    "picked developer persisted"
  );
  assert.equal(
    savedGame.publisher && savedGame.publisher.name,
    "Ubisoft",
    "picked publisher persisted"
  );
  assert.ok(
    savedGame.genres.map(g => g.name).includes("Fighting"),
    "picked genres persisted"
  );
  assert.ok(
    savedGame.tags.map(t => t.name).includes("2D Fighter"),
    "picked tags persisted"
  );
  assert.match(
    savedGame.description,
    /eternal battle arena/,
    "picked description persisted"
  );
  assert.equal(
    savedGame.manual && savedGame.manual.fields && savedGame.manual.fields.description,
    undefined,
    "metadata-replaced fields return to automatic"
  );
  assert.equal(
    savedGame.launchConfig.prefix,
    "",
    "own prefix stays empty-string after save"
  );
  assert.equal(
    savedGame.launchConfig.prefixSource,
    "",
    "own prefix keeps no source after save"
  );

  // Achievements tab: the game now links 291550, so the store search shows as "Change Steam match"
  await page.locator('[data-testid="pnd-tab-achievements"]').click();
  await page.waitForSelector('[data-testid="ach-manage-btn"]', { timeout: 8000 });
  await page.locator('[data-testid="ach-manage-btn"]').click();
  await page.waitForSelector('[data-testid="ach-change-steam"]', {
    state: "visible",
    timeout: 8000,
  });
  assert.match(await text('[data-testid="ach-change-steam"]'), /Change Steam match/);
  await page.keyboard.press("Escape");

  // narrow window: the focused detail pane must fill the single-column split
  // (regression: with .pnl-left display:none, grid auto-flow dropped .pnd into the 0fr column)
  assert.equal(
    await page.locator(".pnl-page.focused").count(),
    1,
    "still in focus mode before the narrow check"
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 704,
    height: 771,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.waitForTimeout(450);
  const narrow = await page.evaluate(() => {
    const split = document.querySelector(".pnl-split");
    const pane = document.querySelector(".gd");
    return {
      split: Math.round(split.getBoundingClientRect().width),
      pane: Math.round(pane.getBoundingClientRect().width),
    };
  });
  assert.ok(
    narrow.pane >= narrow.split - 1,
    `narrow window: detail pane fills the split (${narrow.pane}px of ${narrow.split}px)`
  );
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await page.waitForTimeout(300);

  // Sticky Back to Library stays pinned inside the viewport at deep scroll and never overlaps the tabs capsule.
  // Pin an explicit 1280px window width first to verify side-by-side top placement deterministically.
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const scroller = document.querySelector('.pnd.gd');
    const spacer = document.createElement('div');
    spacer.id = 'pnd-sticky-spacer';
    spacer.style.height = '1800px';
    scroller.appendChild(spacer);
    scroller.scrollTop = 900;
  });
  await page.waitForTimeout(250);
  const stickyBack = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="pnd-back"]');
    const wrap = btn?.closest('.gd-sticky-back');
    const tabs = document.querySelector('.pnd.gd .gd-tabs');
    const b = btn.getBoundingClientRect();
    const t = tabs ? tabs.getBoundingClientRect() : null;
    const overlap = t ? !(b.right <= t.left || b.left >= t.right || b.bottom <= t.top || b.top >= t.bottom) : false;
    return {
      scrollTop: document.querySelector('.pnd.gd').scrollTop,
      pos: wrap ? getComputedStyle(wrap).position : '',
      top: b.top, bottom: b.bottom,
      scrollerTop: document.querySelector('.pnd.gd').getBoundingClientRect().top,
      offsetFromScrollerTop: b.top - document.querySelector('.pnd.gd').getBoundingClientRect().top,
      vh: window.innerHeight,
      overlapTabs: overlap,
    };
  });
  assert.ok(stickyBack.scrollTop >= 800, `detail pane scrolled deep before checking sticky Back (${stickyBack.scrollTop})`);
  assert.equal(stickyBack.pos, 'sticky', 'Back to Library uses sticky positioning inside the detail scroller');
  assert.ok(stickyBack.top >= 0 && stickyBack.bottom <= stickyBack.vh, `sticky Back stays inside the viewport after scrolling (${stickyBack.top}..${stickyBack.bottom})`);
  assert.ok(stickyBack.offsetFromScrollerTop >= 0 && stickyBack.offsetFromScrollerTop < 36, `sticky Back stays pinned near the top of the detail pane (${stickyBack.offsetFromScrollerTop}px below pane top)`);
  assert.equal(stickyBack.overlapTabs, false, 'sticky Back never overlaps the sticky tabs capsule');
  // Intermediate width (~980px) used to place the centered capsule near the Back pill: must stack without overlap.
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 980, height: 860, deviceScaleFactor: 1, mobile: false });
  await page.waitForTimeout(250);
  await page.evaluate(() => { document.querySelector('.pnd.gd').scrollTop = 900; });
  await page.waitForTimeout(150);
  const midWidth = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="pnd-back"]');
    const tabs = document.querySelector('.pnd.gd .gd-tabs');
    const sc = document.querySelector('.pnd.gd');
    const b = btn.getBoundingClientRect();
    const t = tabs.getBoundingClientRect();
    return {
      overlap: !(b.right <= t.left || b.left >= t.right || b.bottom <= t.top || b.top >= t.bottom),
      inPane: b.top >= sc.getBoundingClientRect().top - 1,
      offset: b.top - sc.getBoundingClientRect().top,
    };
  });
  assert.equal(midWidth.overlap, false, "sticky Back never overlaps the tabs capsule at 980px width");
  assert.equal(midWidth.inPane, true, "sticky Back stays inside detail pane at 980px width");
  assert.ok(Math.abs(midWidth.offset - 64) < 8, `sticky Back stacks below the capsule at narrow width (offset ${midWidth.offset}px)`);
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await page.waitForTimeout(250);
  await page.evaluate(() => document.getElementById('pnd-sticky-spacer')?.remove());

  // back closes the detail and returns to the search results grid (hub collections, no split view)
  await page.locator('[data-testid="pnd-back"]').click();
  await page.waitForFunction(() => !document.querySelector(".pnl-page.focused"), null, {
    timeout: 8000,
  });
  await page.waitForSelector('[data-testid="hub-search"]', { timeout: 8000 });
  assert.equal(
    await page.locator('[data-testid="pnd-pane"]').count(),
    0,
    "detail closes on back"
  );
  assert.ok(
    (await page.locator(".hub-tile").count()) >= 1,
    "search results grid returns"
  );
  assert.equal(
    await page.locator('[data-testid="pnl-search"]').inputValue(),
    "Hollow Knight",
    "search query kept"
  );
  // a tile with no playtime and no status still explains itself instead of leaving the row blank
  const silkTile = page.locator(`[data-testid="pnl-tile-${silksong.id}"]`);
  await silkTile.waitFor({ timeout: 8000 });
  assert.equal(
    await silkTile.locator(".hub-tile-status").count(),
    0,
    "no status → no status chip"
  );
  // tiles use content-visibility:auto (offscreen skipped nodes return "" from innerText) -> read textContent
  assert.equal(
    (await silkTile.locator(".hub-tile-played").textContent()).trim(),
    "No playtime recorded"
  );
  assert.ok(
    await silkTile.locator(".hub-tile-played.is-empty").count(),
    "empty playtime uses the muted state"
  );
  // tile caption: name, genre, then the meta row (status set earlier + play time from the fixture).
  // The metadata-review step renamed this entry to "Brawlhalla", so search for it again to surface
  // the windowed tile.
  await page.fill('[data-testid="pnl-search"]', "Brawlhalla");
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const scroller = document.querySelector(".hub-scroll");
    if (scroller) scroller.scrollTop = 0;
  });
  await page.waitForSelector(`[data-testid="pnl-tile-${hk.id}"]`, { timeout: 8000 });
  const hkTile = page.locator(`[data-testid="pnl-tile-${hk.id}"]`);
  assert.equal(
    (await hkTile.locator(".hub-tile-name").textContent()).trim(),
    "Brawlhalla"
  );
  assert.equal(
    (await hkTile.locator(".hub-tile-sub").textContent()).trim(),
    "Single Player"
  );
  assert.equal(
    (await hkTile.locator(".hub-tile-status").textContent()).trim(),
    "On Hold",
    "tile shows the set status"
  );
  assert.equal(
    await hkTile.locator(".hub-tile-status .gd-statusdot").getAttribute("data-status"),
    "On Hold"
  );
  assert.match(
    (await hkTile.locator(".hub-tile-played").textContent()).trim(),
    /^2h 10m$/,
    "tile shows play time"
  );
  await page.fill('[data-testid="pnl-search"]', "Hollow Knight");
  await page.waitForTimeout(400);

  // a bare entry (no description, media, links or install folder) renders no empty sections
  const emptyId = await page.evaluate(
    async () => (await window.electron.msp.library.create({ name: "Empty Entry" })).id
  );
  await page.reload();
  await page.waitForSelector(".topbar nav", { timeout: 30000 });
  await page.waitForSelector('[data-testid="hub-hero"]', { timeout: 30000 });
  await page.locator('[data-testid="hub-hero"]').click({ button: "right" });
  await page.waitForSelector(".pnl-tile", { timeout: 15000 });
  await page.locator(".pnl-tile", { hasText: "Empty Entry" }).first().click();
  await page.waitForSelector('[data-testid="pnd-pane"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="pnd-rail"]', { timeout: 15000 });
  // The bridge object is frozen (window.electron.msp.updates cannot be wrapped), so the renderer's
  // own status call cannot be observed directly: assert the payload's contract, then give the
  // local IPC time to answer before checking the rendered DOM.
  const bareStatus = await page.evaluate(
    id => window.electron.msp.updates.status(id),
    emptyId
  );
  assert.equal(bareStatus.installed, false, "a bare entry reports no installed state");
  await page.waitForTimeout(900);
  const bareBlocks = await page.evaluate(() => ({
    description: Boolean(document.querySelector('[data-testid="pnd-description"]')),
    media: Boolean(document.querySelector('[data-testid="pnd-media"]')),
    updates: Boolean(document.querySelector('[data-testid="gd-updates-sec"]')),
  }));
  assert.deepEqual(
    bareBlocks,
    { description: false, media: false, updates: false },
    `a bare entry hides its empty sections: ${JSON.stringify(bareBlocks)}`
  );

  assert.deepEqual(errors, [], `console/page errors:\n${errors.join("\n")}`);
  console.log(
    "detail smoke: PASS — hero + stats + tabs, media viewer, HLTB, compare versions, ProtonDB/Deck, technical cards, achievements/reviews/activity/trainers tabs, back to search results"
  );
  try {
    await app.evaluate(({ app: electronApp }) =>
      setTimeout(() => electronApp.quit(), 30)
    );
  } catch {}
  server.close();
  server.closeAllConnections?.();
  await new Promise(resolve => setTimeout(resolve, 900));
  fs.rmSync(workDir, { recursive: true, force: true });
  process.exit(0);
}

main()
  .catch(async error => {
    console.error("detail smoke: FAIL");
    console.error(error);
    if (errors.length) console.error(`page/console errors:\n${errors.join("\n")}`);
    if (appRef) {
      try {
        await appRef.evaluate(({ app }) => setTimeout(() => app.quit(), 30));
      } catch {}
    }
    process.exit(1); // live Electron child would otherwise keep node alive
    setTimeout(() => process.exit(1), 400).unref();
  })
  .finally(() => {
    setTimeout(() => fs.rmSync(workDir, { recursive: true, force: true }), 800).unref();
  });
