import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  Info,
  LoaderCircle,
  Maximize2,
  Pause,
  Play,
  Square,
  Trophy,
  X,
} from "lucide-react";
import { StoreLogo } from "./wizardIcons.jsx";
import {
  getExtras,
  getGame as getDiscoverGame,
  peekCache,
  subscribeCache,
} from "./discoverApi.mjs";
import { requirementVerdict } from "../lib/requirementVerdict.js";
import { useLaunchState } from "./useLaunchState.js";
import { formatPlaytime, playtimeLabel } from "./playtimeFormat.mjs";
import { playTip } from "./playtimeStats.mjs";
import {
  QUARTER_LABELS,
  completionYearOptions,
  currentPeriod,
  statusChoices as statusNamesFor,
  statusPeriod,
  statusSlug,
} from "./statuses.mjs";
import { YearPicker } from "./YearPicker.jsx";
import Select from "./Select.jsx";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import { usePluginActions } from "./Plugins.jsx";
import GameForm, { cleanError } from "./GameForm.jsx";
import { beginActivity } from "./integration.mjs";
import SteamAbout from "./SteamAbout.jsx";
import { GameUpdates } from "./GameUpdates.jsx";
import { sourceLauncherLabel } from "./runHelpers.mjs";
import { GameAchievements } from "./Achievements.jsx";
import { scoreTone, progressTone, playtimeTone, hltbPlayTone } from "./statColors.mjs";
import { FieldGlassReviews, FieldGlassActivity, FieldGlassSoundtrack, FieldGlassTrainers } from "./DetailTabs.jsx";
import { GoldBergCard } from "./Goldberg.jsx";
import {
  activityChartData,
  bucketSessionSlices,
  visualSessionSegments,
  compareBuilds,
  decodeEntities,
  descriptionIsHtml,
  deckBadge,
  isInstalledBuild,
  languageRows,
  parseRequirementLines,
  resolveAppId,
  screenshotItems,
} from "./gameDetail.mjs";

const api = () => window.electron?.msp?.library;
const launchApi = () => window.electron?.msp?.launch;
const pnApi = () => window.electron?.msp?.playnite;
const achApi = () => window.electron?.msp?.achievements;
const openExternal = url => url && window.electron?.msp?.openExternal?.(url);

const artUrl = (id, kind, game) =>
  `msp-artwork://art/${id}/${kind}${game?.updatedAt ? `?v=${encodeURIComponent(game.updatedAt)}` : ""}`;

const logoUrlFor = (game, appid) => {
  if (!game) return "";
  if (game.media && game.media.logo) return artUrl(game.id, "logo", game);
  return appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/logo_2x.png` : "";
};

const TABS = [
  ["overview", "Overview"],
  ["achievements", "Achievements"],
  ["reviews", "Reviews"],
  ["activity", "Activity"],
  ["soundtrack", "Soundtrack"],
  ["trainers", "Trainers"],
];

// Height of the clamped Steam "About this game" block; the "Read more" pill shows above this.
const ABOUT_CLAMP = 520;

/** A row of labelled facts: "Released Dec 7, 2023 · Developer Embark Studios". */
function FactRun({ parts }) {
  return parts.map((part, index) => (
    <span key={part.k} className="gd-fact">
      {index > 0 ? <i className="gd-fact-dot" aria-hidden="true" /> : null}
      {/* space text nodes: flex drops them visually, innerText and copy keep the words apart */}
      {index > 0 ? " " : null}
      <span className="gd-fact-k">{part.k}</span>{" "}
      <span className="gd-fact-v">{part.v}</span>
    </span>
  ));
}


function stars(rating) {
  const n = Number(rating) || 0;
  const full = Math.round(n);
  return "★★★★★".slice(0, full) + "☆☆☆☆☆".slice(0, Math.max(0, 5 - full));
}

function fmtDate(value) {
  if (!value) return "—";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return "—";
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** Store names as members see them on the stores card — one map for chips, menus and labels. */
const STORE_LABELS = { steam: "Steam", epic: "Epic Games", gog: "GOG" };

// Session caches so revisiting a game renders its hero, achievements, related cards and metadata on
// the first frame while fresh data refreshes quietly in the background (SWR).
const detailGameCache = new Map();
const relatedCache = new Map();
let systemProfileCache = null;

function cacheMapPut(map, key, value, max = 200) {
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

function cachedExtrasEnvelope(appid) {
  if (!appid) return null;
  const hit = peekCache(`extras:${appid}`);
  return hit ? { data: hit.data, cached: true } : null;
}

function cachedMetaData(appid) {
  if (!appid) return null;
  const hit = peekCache(`game:${appid}`);
  return hit ? hit.data : null;
}

function installStoreName(store) {
  return STORE_LABELS[store] || libraryLabel(store);
}

function libraryLabel(source) {
  const s = String(source || "");
  if (!s) return "—";
  if (s.startsWith("rom:")) return "ROM scan";
  const map = { lutris: "Lutris", folder: "Folder", recomp: "Recomp" };
  return STORE_LABELS[s] || map[s] || s;
}

const FOLDER_SCAN_LABEL = "Folder scan";
const RUNNER_LABELS = { native: "Native", proton: "Proton", steam: "Steam", command: "Command", wine: "Wine", emulator: "Emulator" };

/* ------------------------------------------------------------------ media */

function TrailerFrame({ trailer, poster }) {
  const videoRef = useRef(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let hls = null;
    let cancelled = false;
    setError("");
    const video = videoRef.current;
    if (!video || !trailer) return undefined;
    if (trailer.mp4) {
      video.src = trailer.mp4;
    } else if (trailer.hls) {
      import("hls.js")
        .then(({ default: Hls }) => {
          if (cancelled) return;
          if (Hls.isSupported()) {
            hls = new Hls();
            hls.loadSource(trailer.hls);
            hls.attachMedia(video);
          } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
            video.src = trailer.hls;
          } else {
            setError("HLS trailer not supported here");
          }
        })
        .catch(() => !cancelled && setError("Could not load the trailer player"));
    } else if (trailer.webm) {
      video.src = trailer.webm;
    }
    return () => {
      cancelled = true;
      if (hls) hls.destroy();
    };
  }, [trailer]);

  return (
    <>
      <video
        ref={videoRef}
        className="gd-player"
        controls
        playsInline
        preload="none"
        poster={poster || trailer.thumbnail || undefined}
        data-testid="pnd-video-el"
      />
      {error && <p className="gd-player-err">{error}</p>}
    </>
  );
}

/** Hydra-style media panel: one large stage (trailer or screenshot) with a thumbnail strip. */
function MediaViewer({ trailers, screenshots, cover, background, title }) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState("");
  useEffect(() => {
    if (!zoom) return undefined;
    const onKey = event => {
      if (event.key === "Escape") setZoom("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom]);
  const trailerList = (Array.isArray(trailers) ? trailers : []).filter(
    t => t && (t.mp4 || t.hls || t.webm)
  );
  const shotList = screenshotItems(screenshots);
  // Steam's movie thumbnail is 293×165 — use a real still (first screenshot, else the backdrop) so the poster stays sharp
  const heroPoster = (shotList[0] && shotList[0].full) || background || cover || "";
  const items = [
    ...trailerList.map((trailer, index) => ({
      key: `trailer-${index}`,
      kind: "trailer",
      trailer,
      thumb: trailer.thumbnail || cover,
      label: trailer.name || "Trailer",
    })),
    ...shotList.map((shot, index) => ({
      key: shot.id,
      kind: "screenshot",
      shot,
      thumb: shot.thumb,
      label: `Screenshot ${index + 1}`,
    })),
  ];

  if (!items.length) return null;
  const safe = Math.min(active, items.length - 1);
  const current = items[safe];

  const step = delta => setActive(index => (index + delta + items.length) % items.length);

  const onKeyDown = event => {
    if (items.length < 2) return;
    if (event.target instanceof Element && event.target.closest("video")) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    }
  };

  return (
    <div
      className="gd-media"
      data-testid="pnd-media"
      role="group"
      aria-label="Media viewer — use the arrow keys to browse"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      {title && <h2 className="gd-ov-media-title">{title}</h2>}
      <div className="gd-media-stage">
        {current.kind === "trailer" ? (
          <TrailerFrame trailer={current.trailer} poster={heroPoster} />
        ) : (
          <button
            type="button"
            className="gd-media-shot"
            onClick={() => setZoom(current.shot.full)}
            aria-label={`View ${current.label} full size`}
          >
            <img src={current.shot.full} alt="" decoding="async" />
            <span className="gd-media-zoom" aria-hidden="true">
              <Maximize2 size={15} />
            </span>
          </button>
        )}
        {items.length > 1 && (
          <>
            <button
              type="button"
              className="gd-media-nav prev"
              aria-label="Previous media"
              onClick={() => step(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="gd-media-nav next"
              aria-label="Next media"
              onClick={() => step(1)}
            >
              <ChevronRight size={18} />
            </button>
            <span
              className="gd-media-count"
              data-testid="gd-media-count"
              aria-live="polite"
            >
              {safe + 1} / {items.length}
            </span>
          </>
        )}
      </div>
      {items.length > 1 && (
        <div className="gd-media-strip" role="tablist" aria-label="Media">
          {items.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={safe === index}
              className={
                "gd-thumb" +
                (safe === index ? " is-active" : "") +
                (item.kind === "trailer" ? " is-trailer" : "")
              }
              data-testid={
                item.kind === "trailer" ? "pnd-trailer-thumb" : "pnd-shot-thumb"
              }
              title={item.label}
              onClick={() => setActive(index)}
            >
              {item.thumb ? (
                <img src={item.thumb} alt="" loading="lazy" />
              ) : (
                <span className="gd-thumb-ph" />
              )}
              {item.kind === "trailer" && (
                <span className="gd-thumb-play" aria-hidden="true">
                  <Play size={11} fill="currentColor" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {zoom &&
        createPortal(
          <div
            className="gd-lightbox"
            role="dialog"
            aria-label="Screenshot"
            onClick={() => setZoom("")}
          >
            <img src={zoom} alt="" />
            <button
              type="button"
              className="gd-lightbox-close"
              aria-label="Close screenshot"
              onClick={() => setZoom("")}
            >
              <X size={18} />
            </button>
          </div>,
          document.body
        )}
    </div>
  );
}

/* ----------------------------------------------------------- hltb / chart */

function relativeDays(value) {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return "";
  const days = Math.floor((Date.now() - then) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.floor(days / 30)} mo ago`;
  return `${Math.floor(days / 365)} yr ago`;
}

function ActivitySpark({ activity, sessions = [] }) {
  const chartData = activityChartData(activity, "7d");
  const rows = chartData.buckets;
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map(row => row.seconds));
  const range = `${rows[0].key} to ${rows[rows.length - 1].key}`;
  return (
    <span className="gd-spark-wrap">
      <span className="gd-spark-cap">{total > 0 ? "Last 7 days" : "Last 7 days · no sessions"}</span>
      <span
        className="gd-spark"
        data-testid="pnd-spark"
        role="group"
        aria-label={`Play activity, ${range}: ${formatPlaytime(total)} played`}
      >
        {rows.map(row => {
          const slices = visualSessionSegments(bucketSessionSlices(row, chartData.granularity, sessions), 6);
          const playText = playTip(row.seconds, row.sessions);
          const tipSub = row.seconds > 0 && slices.length > 1 ? `${playText} (${slices.map(sec => formatPlaytime(sec)).join(" + ")})` : playText;
          const height = `${Math.max(slices.length > 1 ? 22 : 14, Math.round((row.seconds / max) * 100))}%`;
          const segments = slices.map((sec, idx) => ({ sec, idx })).reverse();
          return (
            <button
              key={row.key}
              type="button"
              className="gd-spark-col"
              data-date={row.key}
              data-seconds={row.seconds}
              data-sessions={row.sessions}
              data-tip={row.fullLabel}
              data-tip-sub={tipSub}
              aria-label={`${row.fullLabel}: ${playText}`}
            >
              {row.seconds > 0 && slices.length > 1 ? (
                <i className="is-on gd-seg-stack" style={{ height }}>
                  {segments.map(({ sec, idx }) => (
                    <span key={idx} className={`seg-tone-${idx % 4}`} style={{ flexGrow: Math.max(1, sec) }} />
                  ))}
                </i>
              ) : (
                <i className={row.seconds > 0 ? "is-on" : ""} style={{ height }} />
              )}
            </button>
          );
        })}
      </span>
    </span>
  );
}

// Stat numerals: "<1 min" -> big "<1" + small "min"; "2h" -> "2" + "h"; compound "1h 30m" stays whole.
function NumUnit({ text }) {
  const m = /^([<]?\d+)\s*([a-z]+)$/.exec(String(text));
  if (!m) return <>{text}</>;
  return (
    <>
      <span className="gd-v-n">{m[1]}</span>
      <span className="gd-v-u">{m[2]}</span>
    </>
  );
}

function collectStoreLinks(game, meta, hltb) {
  const links = Array.isArray(game.links) ? game.links.filter(l => l && l.url) : [];
  const appid = (meta && meta.appid) || "";
  const norm = u => String(u || "").trim().replace(/\/+$/, "");
  const out = [];
  const seen = new Set();
  const push = (label, url) => {
    const key = norm(url);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ label, url: String(url) });
  };
  const steamFromLinks = links.find(l => /store\.steampowered\.com\/app\//i.test(l.url));
  const steamUrl = steamFromLinks ? steamFromLinks.url : appid ? `https://store.steampowered.com/app/${appid}` : "";
  if (steamUrl) push("Steam store", steamUrl);
  for (const l of links) {
    if (l === steamFromLinks) continue;
    if (/howlongtobeat\.com/i.test(l.url)) continue;
    let label = l.label || "Store link";
    if (/store\.steampowered\.com/i.test(l.url)) label = "Steam store";
    else if (/ign\.com/i.test(l.url)) label = "IGN game page";
    push(label, l.url);
  }
  const hltbLink = links.find(l => /howlongtobeat\.com/i.test(l.url));
  if (hltbLink) push(hltbLink.label || "HowLongToBeat entry", hltbLink.url);
  else if (hltb && hltb.url) push("HowLongToBeat entry", hltb.url);
  return out;
}

function HltbBar({ hltb, currentSeconds }) {
  if (!hltb) return null;
  const main = Number(hltb.main) || 0;
  const extra = Number(hltb.mainExtra) || 0;
  const complete = Number(hltb.completionist) || 0;
  const max = Math.max(main, extra, complete, 1);
  const playedRaw = Number(currentSeconds || 0) / 3600;
  const played = Math.min(playedRaw, max);
  const playedLabel =
    playedRaw >= 1 ? Math.round(playedRaw).toLocaleString("en-US") : "<1";
  const modes = [
    hltb.coop ? `Co-op ${hltb.coop}h` : null,
    hltb.multiplayer ? `Multiplayer ${hltb.multiplayer}h` : null,
    hltb.allStyles ? `All styles ${hltb.allStyles}h` : null,
  ].filter(Boolean);
  return (
    <div className="gd-hltb" data-testid="pnd-hltb">
      <div className="gd-hltb-head">
        {hltb.url ? (
          <button
            type="button"
            className="gd-hltb-title gd-link"
            data-testid="pnd-hltb-link"
            title="Open on HowLongToBeat"
            onClick={() => openExternal(hltb.url)}
          >
            <Gamepad2 size={12} aria-hidden="true" /> How long to beat
          </button>
        ) : (
          <span className="gd-hltb-title">
            <Gamepad2 size={12} aria-hidden="true" /> How long to beat
          </span>
        )}
      </div>
      {main ? (
        <span className="gd-hltb-hero">
          <strong className="gd-hltb-num">{main}</strong>
          <span className="gd-hltb-u">h</span>
          <span className="gd-hltb-d">main story</span>
        </span>
      ) : null}
      <div className="gd-hltb-track">
        <span className="hltb-seg seg-main" style={{ width: `${(main / max) * 100}%` }} />
        <span
          className="hltb-seg seg-extra"
          style={{ width: `${(Math.max(0, extra - main) / max) * 100}%` }}
        />
        <span
          className="hltb-seg seg-complete"
          style={{
            width: `${(Math.max(0, complete - Math.max(main, extra)) / max) * 100}%`,
          }}
        />
        {played > 0 && playedRaw <= max && (
          <span
            className="hltb-played-marker"
            style={{ left: `${(played / max) * 100}%` }}
          />
        )}
      </div>
      {extra || complete || playedRaw > 0 ? (
        <span className="gd-hltb-times">
          {extra ? (
            <em className="hltb-extra">
              <i aria-hidden="true" />
              Main + extra <b>{extra}h</b>
            </em>
          ) : null}
          {complete ? (
            <em className="hltb-complete">
              <i aria-hidden="true" />
              Completionist <b>{complete}h</b>
            </em>
          ) : null}
          {playedRaw > 0 ? (
            <em className="hltb-played">
              <i aria-hidden="true" />
              You <b className={"stat-" + hltbPlayTone(currentSeconds, main)}>{playedLabel}h</b>
            </em>
          ) : null}
        </span>
      ) : null}
      {modes.length > 0 && (
        <div className="gd-hltb-modes" data-testid="pnd-hltb-modes">
          {modes.map(mode => (
            <span key={mode}>{mode}</span>
          ))}
        </div>
      )}
    </div>
  );
}



/* ------------------------------------------------------------- overview bits */

function RelatedCover({ item }) {
  const [failed, setFailed] = useState(false);
  if (!item.hasCover || failed) {
    return <span className="gd-related-ph">{item.name.slice(0, 1)}</span>;
  }
  return (
    <img
      src={`msp-artwork://art/${item.id}/cover?v=${encodeURIComponent(item.updatedAt || "")}`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function RelatedSection({ gameId, onSelect }) {
  const [itemsState, setItemsState] = useState(() => ({ id: gameId, list: relatedCache.get(gameId) || null }));
  const items = itemsState.id === gameId ? itemsState.list : (relatedCache.get(gameId) || null);
  useEffect(() => {
    let cancelled = false;
    api()
      ?.related?.(gameId)
      .then(list => {
        const clean = Array.isArray(list) ? list : [];
        cacheMapPut(relatedCache, gameId, clean);
        if (!cancelled) setItemsState({ id: gameId, list: clean });
      })
      .catch(() => !cancelled && setItemsState(prev => (prev.id === gameId && prev.list ? prev : { id: gameId, list: [] })));
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  if (!items || !items.length) return null;
  const seen = new Set();
  const unique = items.filter(item => {
    if (!item || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).slice(0, 8);
  if (!unique.length) return null;

  return (
    <section className="fg-ov-sec fg-related-sec" data-testid="pnd-related">
      <div className="sec-head fg-ov-sec-head">
        <h3 className="sec-title">Related games</h3>
        <span className="sec-sub">{unique.length} in your library</span>
      </div>
      <div className="fg-related-grid">
        {unique.map(item => (
          <button
            key={item.id}
            type="button"
            className="gd-related-card"
            data-testid="pnd-related-item"
            onClick={() => onSelect && onSelect(item.id)}
          >
            <RelatedCover key={item.id} item={item} />
            <span className="gd-related-name">{item.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function NewsBlock({ news, steamAppId }) {
  const list = (Array.isArray(news) ? news : []).slice(0, 6);
  if (!list.length && !steamAppId) return null;
  return (
    <section className="fg-ov-sec fg-latest" data-testid="pnd-news">
      <div className="sec-head fg-ov-sec-head">
        <h3 className="sec-title">Latest updates</h3>
        {steamAppId ? (
          <button
            type="button"
            className="text-btn fg-news-all"
            onClick={() => openExternal(`https://store.steampowered.com/news/app/${steamAppId}`)}
          >
            View all on Steam <ExternalLink size={12} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="news-list gd-news">
        {list.length === 0 && steamAppId ? (
          <div className="news-row fg-news-empty">
            <span className="news-date">Steam</span>
            <span className="news-main"><span>No Steam news updates available right now.</span></span>
            <span />
          </div>
        ) : null}
        {list.map((item, index) => {
          const snippet = String(item.summary || item.description || item.contents || "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          return (
            <a
              className="news-row gd-news-item"
              key={`${item.url}-${index}`}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              data-testid="pnd-news-item"
              onClick={event => {
                event.preventDefault();
                openExternal(item.url);
              }}
            >
              <span className="news-date">{item.date ? fmtDate(item.date * 1000) : ""}</span>
              <span className="news-main">
                <strong>{decodeEntities(item.title)}</strong>
                {snippet ? <span>{decodeEntities(snippet.length > 180 ? `${snippet.slice(0, 180).trim()}…` : snippet)}</span> : null}
              </span>
              <span className="news-go" aria-hidden="true">
                <ChevronRight size={16} />
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

const REQ_STATUS_ICON = { pass: Check, close: AlertCircle, fail: X };

/** Status glyph for a requirement verdict (pass ✓, close !, fail ✗). */
function requirementIcon(status, size) {
  const Icon = REQ_STATUS_ICON[status] || X;
  return <Icon size={size} aria-hidden="true" />;
}

function TechSpecs({ meta, profile, gameId }) {
  const reqs = (meta && meta.systemRequirements) || null;
  const minimum = parseRequirementLines(reqs && reqs.minimum);
  const recommended = parseRequirementLines(reqs && reqs.recommended);
  const [level, setLevel] = useState(() =>
    recommended.length && !minimum.length ? "recommended" : "minimum"
  );
  const [playniteReqs, setPlayniteReqs] = useState(null);
  const rows = level === "recommended" ? recommended : minimum;
  const langs = languageRows(meta && meta.languagesDetailed, meta && meta.languages);
  const audioNames = langs.filter(lang => lang.audio === true).map(lang => lang.name);
  const controller = (meta && meta.controllerSupport) || "";
  const ctrlLabel =
    controller === "full"
      ? "Full support"
      : controller === "partial"
        ? "Partial support"
        : "Not listed";
  const ctrlNote =
    controller === "full"
      ? "Plays start to finish with a controller."
      : controller === "partial"
        ? "Some menus may require a keyboard and mouse."
        : "Steam has no controller info for this title.";

  useEffect(() => {
    let cancelled = false;
    pnApi()
      ?.gameRequirements?.(gameId)
      .then(result => !cancelled && setPlayniteReqs(result))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  // Playnite SystemChecker rows stand in when Steam has no requirement list (non-Steam games).
  const playniteRows = [];
  if (
    minimum.length === 0 &&
    recommended.length === 0 &&
    playniteReqs &&
    Array.isArray(playniteReqs.items)
  ) {
    for (const item of playniteReqs.items) {
      const prefix = item.minimum ? "Min" : "Rec";
      if (item.os && item.os.length)
        playniteRows.push({ label: `${prefix} OS`, value: item.os.join(", ") });
      if (item.cpu && item.cpu.length)
        playniteRows.push({ label: `${prefix} CPU`, value: item.cpu.join(" / ") });
      if (item.gpu && item.gpu.length)
        playniteRows.push({ label: `${prefix} GPU`, value: item.gpu.join(" / ") });
      if (item.ram) playniteRows.push({ label: `${prefix} RAM`, value: item.ram });
      if (item.storage && item.storage !== "0.0 bytes")
        playniteRows.push({ label: `${prefix} Storage`, value: item.storage });
    }
  }
  const activeRows = rows.length ? rows : playniteRows;
  const verdict = activeRows.length ? requirementVerdict(activeRows, profile) : null;
  const fmtGb = bytes => `${Math.round((bytes / 1073741824) * 10) / 10} GB`;
  const STATUS_TEXT = {
    pass: "meets the requirement",
    close: "close to the requirement",
    fail: "below the requirement",
    unknown: "can't be verified",
  };
  const STATUS_WORD = { pass: "Meets", close: "Close to", fail: "Below" };
  const checkTitle = check => {
    if (check.key === "ram" && check.have !== undefined)
      return `This PC has ${fmtGb(check.have)} RAM · needs ${fmtGb(check.required)}`;
    if (check.key === "storage" && check.have !== undefined)
      return `Most free drive has ${fmtGb(check.have)} · needs ${fmtGb(check.needed)}`;
    return `${check.key.toUpperCase()}: ${STATUS_TEXT[check.status]}`;
  };
  const verdictTitle = verdict
    ? verdict.checks
        .filter(check => check.status !== "pass")
        .map(checkTitle)
        .join(" · ")
    : "";
  const renderRows = list =>
    list.map((row, index) => {
      const check = verdict ? verdict.checks.find(item => item.index === index) : null;
      return (
        <div key={`${row.label}-${index}`} className="gd-req-row">
          {row.label ? <dt>{row.label}</dt> : null}
          <dd>
            {row.value}
            {check && check.status !== "unknown" ? (
              <span
                className={`gd-req-mark is-${check.status}`}
                title={checkTitle(check)}
              >
                {requirementIcon(check.status, 12)}
                <span className="sr-only">
                  {check.status === "pass"
                    ? " — meets requirement"
                    : ` — ${STATUS_TEXT[check.status]}`}
                </span>
              </span>
            ) : null}
          </dd>
        </div>
      );
    });
  const hasReq = minimum.length > 0 || recommended.length > 0 || playniteRows.length > 0;
  if (!hasReq && !langs.length && !controller) return null;
  // Steam rows follow the Minimum/Recommended switch; Playnite tables carry both Min and Rec
  // rows at once, so there the failing row (or the strictest row present) picks the word.
  let levelWord;
  if (rows.length) {
    levelWord = level === "recommended" ? "recommended" : "minimum";
  } else {
    const missed = verdict
      ? verdict.checks.filter(
          check => check.status === "fail" || check.status === "close"
        )
      : [];
    const labelOf = check => playniteRows[check.index]?.label || "";
    if (missed.some(check => /^min\b/i.test(labelOf(check)))) levelWord = "minimum";
    else if (missed.some(check => /^rec\b/i.test(labelOf(check))))
      levelWord = "recommended";
    else
      levelWord = playniteRows.some(row => /^rec\b/i.test(row.label))
        ? "recommended"
        : "minimum";
  }

  return (
    <section className="gd-sec" data-testid="gd-tech">
      <h2 className="gd-sec-title">Technical</h2>
      <div className="gd-tech">
        <div className="gd-card gd-tech-card" data-testid="gd-controller">
          <h3 className="gd-card-title">
            <Gamepad2 size={12} aria-hidden="true" /> Controller support
          </h3>
          <strong className="gd-ctrl-label">{ctrlLabel}</strong>
          <p className="gd-muted">{ctrlNote}</p>
        </div>

        <details className="gd-card gd-tech-card gd-lang-card" data-testid="gd-languages">
          <summary className="gd-card-title gd-summary">
            <ChevronDown size={12} aria-hidden="true" /> Languages
            <span className="gd-sum-note">
              {audioNames.length
                ? `Audio: ${audioNames.join(", ")} · Captions: ${langs.length} languages`
                : `${langs.length} languages`}
            </span>
          </summary>
          {langs.length ? (
            <table className="gd-lang">
              <thead>
                <tr>
                  <th>Language</th>
                  <th aria-label="Captions">Captions</th>
                  <th aria-label="Audio">Audio</th>
                </tr>
              </thead>
              <tbody>
                {langs.map(lang => (
                  <tr key={lang.name}>
                    <td>{lang.name}</td>
                    <td>
                      {lang.captions ? (
                        <Check size={13} aria-label="Yes" />
                      ) : (
                        <X size={13} aria-label="No" />
                      )}
                    </td>
                    <td>
                      {lang.audio === null ? (
                        <span className="gd-muted">—</span>
                      ) : lang.audio ? (
                        <Check size={13} aria-label="Yes" />
                      ) : (
                        <X size={13} aria-label="No" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="gd-muted">No language list published.</p>
          )}
        </details>

        <div className="gd-card gd-tech-card gd-req-card" data-testid="gd-requirements">
          <div className="gd-card-head">
            <h3 className="gd-card-title">
              <Cpu size={12} aria-hidden="true" /> System requirements
            </h3>
            {minimum.length > 0 && recommended.length > 0 && (
              <div className="gd-req-tabs" role="tablist" aria-label="Requirements level">
                <button
                  type="button"
                  role="tab"
                  aria-selected={level === "minimum"}
                  className={"gd-chip-btn" + (level === "minimum" ? " active" : "")}
                  data-testid="gd-req-min"
                  onClick={() => setLevel("minimum")}
                >
                  Minimum
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={level === "recommended"}
                  className={"gd-chip-btn" + (level === "recommended" ? " active" : "")}
                  data-testid="gd-req-rec"
                  onClick={() => setLevel("recommended")}
                >
                  Recommended
                </button>
              </div>
            )}
          </div>
          {rows.length ? (
            <dl className="gd-req">{renderRows(rows)}</dl>
          ) : playniteRows.length ? (
            <dl className="gd-req" data-testid="gd-req-playnite">
              {renderRows(playniteRows)}
            </dl>
          ) : (
            <p className="gd-muted">No system requirements published.</p>
          )}
          {profile && (
            <div className="gd-pc-note" data-testid="gd-this-pc">
              <span className="gd-pc-label">This PC</span>
              <span className="gd-pc-specs">
                <span>{profile.cpu || "CPU unknown"}</span>
                <span>{profile.gpu || "GPU unknown"}</span>
                <span>
                  {profile.ramLabel ||
                    `${Math.round((Number(profile.ramBytes) || 0) / 1073741824)} GB`}
                </span>
              </span>
              {verdict && verdict.status !== "unknown" && (
                <span
                  className={`gd-verdict is-${verdict.status}`}
                  data-testid="gd-req-verdict"
                  title={verdictTitle || "Every checked requirement is met"}
                >
                  {requirementIcon(verdict.status, 13)}
                  {STATUS_WORD[verdict.status]} {levelWord}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- cards */

function ProtonCard({ meta }) {
  const proton = meta && meta.proton ? meta.proton : null;
  const deck = deckBadge(meta && meta.steamDeck);
  if (!proton && !deck) return null;
  const pct =
    proton && proton.score !== null && proton.score !== undefined
      ? Math.max(0, Math.min(100, Math.round(Number(proton.score) * 100)))
      : null;
  const tier = String((proton && proton.tier) || "").toLowerCase();
  return (
    <section className="gd-sec" data-testid="pnd-proton">
      <div className="gd-sec-head">
        <h2 className="gd-sec-title">Compatibility</h2>
        <button
          type="button"
          className="gd-link gd-ext-link"
          title="Open ProtonDB in your browser"
          onClick={() => openExternal(`https://www.protondb.com/app/${meta.appid}`)}
        >
          ProtonDB <ExternalLink size={11} aria-hidden="true" />
        </button>
      </div>
      <div className="gd-card gd-proton-card">
        {proton ? (
          <div className="gd-proton-main">
            <span className={`gd-tier gd-tier-${tier || "pending"}`}>
              {tier ? tier.toUpperCase() : "UNKNOWN"}
            </span>
            {pct !== null && (
              <div className="gd-proton-meter" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </div>
            )}
            {pct !== null && (
              <span
                className={"gd-proton-score stat-" + scoreTone(pct)}
                title="ProtonDB rating score — the share of reports rated playable or better"
              >
                {pct}%
              </span>
            )}
          </div>
        ) : (
          <p className="gd-muted">No ProtonDB reports yet.</p>
        )}
        {proton && proton.total ? (
          <p className="gd-fine">
            {proton.total.toLocaleString("en-US")} community reports
          </p>
        ) : null}
        {deck && (
          <div className="gd-deck-row">
            <span className="gd-muted">Steam Deck</span>
            <span className={`gd-chip tone-${deck.tone}`}>{deck.label}</span>
          </div>
        )}
      </div>
    </section>
  );
}

/** Installed vs latest public Steam build/version, folded into the Details card as rows. */
function CompareBlock({ game, meta, hideInstalled = false }) {
  const build = (meta && meta.build) || null;
  const cmp = compareBuilds(game.version, build);
  const installedIsBuild = isInstalledBuild(game.version);
  const latestId =
    build && /^\d+$/.test(String(build.buildId || "").trim())
      ? String(build.buildId).trim()
      : "";
  const latestVersionText =
    build &&
    String(build.version || "")
      .trim()
      .replace(/^v/i, "");
  let latestLabel = "Unavailable";
  if (latestId)
    latestLabel = latestVersionText
      ? `v${latestVersionText} · Build ${latestId}`
      : `Build ${latestId}`;
  else if (latestVersionText) latestLabel = `v${latestVersionText}`;
  const hasLatest = Boolean(latestId || latestVersionText);
  const installedLabel = game.version || "Not tracked";
  const same = cmp.state === "current";
  const sameVersion = same && build && build.version ? `v${build.version}` : "";
  let installedRowLabel = "Version";
  if (!same)
    installedRowLabel = installedIsBuild ? "Installed build" : "Installed version";
  else if (installedIsBuild) installedRowLabel = sameVersion ? "Version" : "Build";
  let installedRowValue = sameVersion || installedLabel;
  if (same && installedIsBuild && !sameVersion)
    installedRowValue = installedLabel.replace(/^build\s+/i, "");
  return (
    <>
      {game.version && !hideInstalled && (
        <div className="gd-meta-row">
          <span>{installedRowLabel}</span>
          <em data-testid="gd-compare-installed">{installedRowValue}</em>
        </div>
      )}
      {!same && hasLatest && (
        <div className="gd-meta-row">
          <span>Latest official</span>
          <em
            data-testid="gd-compare-latest"
            title={
              build && build.versionTitle
                ? `Steam announcement: ${build.versionTitle}`
                : undefined
            }
          >
            {latestLabel}
          </em>
        </div>
      )}
      <p className={`gd-vers-badge tone-${cmp.state}`} data-testid="gd-compare-state">
        <span className="gd-vers-dot" aria-hidden="true" />
        {same ? "Up to date with Steam" : cmp.label}
      </p>
    </>
  );
}

/* -------------------------------------------------------------------- tabs */









/* -------------------------------------------------------------------- main */

/**
 * Game detail page: hero with banner artwork + cover + logo title + stats strip,
 * tabbed body (Overview / Achievements / Reviews / Activity / Soundtrack /
 * Trainers) and a sidebar (ProtonDB + Steam Deck, achievement summary, version
 * compare, metadata, tags, links) — the Ascendara × Hydra × Playnite mix.
 */
/** How often a Steam install is polled while the detail page is open. */
const INSTALL_POLL_MS = 2000;

export default function PlayniteDetail({
  gameId,
  onClose,
  onSelect,
  onChanged,
  onDeleted,
  onBack,
  editRequest = null,
  onEditHandled,
}) {
  const [gameState, setGameState] = useState(() => ({ id: gameId, value: detailGameCache.get(gameId) || null }));
  const game = gameState.id === gameId ? gameState.value : (detailGameCache.get(gameId) || null);
  const [editOpen, setEditOpen] = useState(false);
  const handledEdit = useRef(null);
  const [lookups, setLookups] = useState(null);
  // Hero completion-status pill: open popover + the year/quarter draft while Completed is chosen
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusDraft, setStatusDraft] = useState(currentPeriod);
  const [statusPos, setStatusPos] = useState(null);
  const statusRef = useRef(null);
  const statusBtnRef = useRef(null);
  const statusMenuRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState(null);
  const moreRef = useRef(null);
  const menuRef = useRef(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState("overview");
  const [extrasState, setExtrasState] = useState({ appid: null, data: null });
  const [metaState, setMetaState] = useState({ appid: null, data: null });
  const [ach, setAch] = useState(null);
  const [profile, setProfile] = useState(() => systemProfileCache);
  const appid = resolveAppId(game, ach);
  const extras = extrasState.appid === appid ? extrasState.data : cachedExtrasEnvelope(appid);
  const meta = metaState.appid === appid ? metaState.data : cachedMetaData(appid);
  const d = extras && extras.data ? extras.data : null;
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState("");
  const [showFull, setShowFull] = useState(false);
  const [installingOwned, setInstallingOwned] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const [aboutTall, setAboutTall] = useState(false);
  const aboutRef = useRef(null);
  const metaAboutHtml =
    meta && typeof meta.aboutHtml === "string" ? meta.aboutHtml.trim() : "";
  const rawDescription = String((game && game.description) || "");
  const storedAboutHtml = descriptionIsHtml(rawDescription) ? rawDescription.trim() : "";
  const manualDescription = Boolean(
    game && game.manual && game.manual.fields && game.manual.fields.description
  );
  // A hand-edited description wins over Steam's live about text; otherwise the rich Steam about is
  // shown and the stored HTML description covers entries Steam has nothing for (Playnite imports…).
  const aboutHtml = manualDescription
    ? storedAboutHtml
    : metaAboutHtml || storedAboutHtml;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copyState, setCopyState] = useState("");
  const copiedTimer = useRef(null);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const [tagsOpen, setTagsOpen] = useState(false);
  const detailsBtnRef = useRef(null);
  const scrollerRef = useRef(null);
  const runningMap = useLaunchState();
  const running = runningMap[gameId];
  const pendingLaunch = Boolean(running && running.pending);
  let playMode = "play";
  if (running && pendingLaunch) playMode = "launching";
  else if (running) playMode = "running";
  let playTitle;
  if (playMode === "launching")
    playTitle =
      "Handed off to Steam — waiting for the game process to appear (click to cancel)";
  else if (playMode === "running") {
    playTitle =
      running && running.paused
        ? "The game is running — playtime is paused (click to stop)"
        : "The game is running — click to stop";
  }
  let playLabel;
  if (playMode === "launching") {
    playLabel = (
      <>
        <LoaderCircle className="gd-spin" size={15} aria-hidden="true" /> Launching
      </>
    );
  } else if (playMode === "running") {
    playLabel = (
      <>
        <Square size={13} fill="currentColor" aria-hidden="true" /> Stop
      </>
    );
  } else if (launching) {
    playLabel = "Starting…";
  } else {
    playLabel = (
      <>
        <Play size={15} fill="currentColor" aria-hidden="true" /> Play
      </>
    );
  }
  // Owned through a store account but not on disk yet: Play becomes Install / Open store page
  const ownedStore =
    game && game.imported && game.imported.installed === false
      ? String(game.imported.source || "").toLowerCase()
      : "";
  // every store that owns this game (a game owned on Steam + Epic offers both to install from)
  const [installTargets, setInstallTargets] = useState([]);
  const [installMenu, setInstallMenu] = useState(null);
  const installBtnRef = useRef(null);
  const installMenuRef = useRef(null);
  useEffect(() => {
    let alive = true;
    setInstallTargets([]);
    setInstallMenu(null);
    if (!ownedStore || !gameId || !api()?.installTarget) return undefined;
    api()
      .installTarget(gameId)
      .then(list => {
        if (!alive) return;
        setInstallTargets(Array.isArray(list) ? list : list ? [list] : []);
      })
      .catch(() => alive && setInstallTargets([]));
    return () => {
      alive = false;
    };
  }, [gameId, ownedStore]);
  const toggleInstallMenu = () => {
    if (installMenu) {
      setInstallMenu(null);
      return;
    }
    const rect = installBtnRef.current?.getBoundingClientRect();
    if (rect) setInstallMenu({ top: rect.bottom + 6, left: rect.left });
  };
  useEffect(() => {
    if (!installMenu) return undefined;
    const onDown = event => {
      if (
        installMenuRef.current?.contains(event.target) ||
        installBtnRef.current?.contains(event.target)
      )
        return;
      setInstallMenu(null);
    };
    const onKey = event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setInstallMenu(null);
    };
    const onScroll = () => setInstallMenu(null);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [installMenu]);
  const installOwned = async store => {
    if (installingOwned || !gameId) return;
    setLaunchError("");
    setInstallingOwned(true);
    try {
      // open = true → main opens the store URL itself (steam:// is not an https link)
      const opened = await api()?.installTarget?.(gameId, true, store || "");
      if (!opened || !opened.length)
        setLaunchError("This store has no install link for this game yet.");
    } catch (error) {
      setLaunchError(cleanError(error));
    } finally {
      setInstallingOwned(false);
    }
  };

  const loadAch = useCallback(async () => {
    if (!gameId || !achApi()) return;
    try {
      setAch(await achApi().game(gameId));
    } catch {
      // the achievements tab surfaces its own errors
    }
  }, [gameId]);

  const load = useCallback(async () => {
    if (!gameId) return;
    try {
      const result = await api().get(gameId);
      if (result) cacheMapPut(detailGameCache, gameId, result);
      setGameState({ id: gameId, value: result });
      setError("");
    } catch (e) {
      setError(cleanError(e));
    }
  }, [gameId]);

  // Steam installs: poll the appmanifest — "Installing…" while Steam downloads, then reload the
  // game (main flips the entry to installed on the same poll) so the button turns Play with no Refresh.
  const [installState, setInstallState] = useState("");
  useEffect(() => {
    setInstallState("");
    if (ownedStore !== "steam" || !gameId || !api()?.installProgress) return undefined;
    let alive = true;
    let timer = null;
    const check = async () => {
      let status = null;
      try {
        status = await api().installProgress(gameId);
      } catch {
        // a failed probe just retries on the next tick
      }
      if (!alive) return;
      if (status && status.state) setInstallState(status.state);
      if (status && status.state === "installed") {
        await load();
        window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
        return;
      }
      if (alive) timer = setTimeout(check, INSTALL_POLL_MS);
    };
    timer = setTimeout(check, INSTALL_POLL_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [gameId, ownedStore, load]);
  useEffect(() => {
    if (!statusOpen) return undefined;
    const onDown = event => {
      const inside =
        (statusRef.current && statusRef.current.contains(event.target)) ||
        (statusMenuRef.current && statusMenuRef.current.contains(event.target));
      if (!inside) setStatusOpen(false);
    };
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setStatusOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [statusOpen]);
  // The menu portals to <body> (the hero's stacking context sits under the sticky tabs), so its
  // fixed position is measured from the pill before paint and flipped up when space runs out.
  useLayoutEffect(() => {
    if (!statusOpen) {
      setStatusPos(null);
      return;
    }
    const btn = statusBtnRef.current;
    const menu = statusMenuRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const width = menu ? menu.offsetWidth : 252;
    const height = menu ? menu.offsetHeight : 320;
    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.min(Math.max(8, left), window.innerWidth - width - 8);
    let top = rect.bottom + 8;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8);
    setStatusPos({ left, top });
  }, [statusOpen, game]);

  // Install button copy: Installing… while Steam downloads, Opening during the click, else the store label.
  const installBusy = installingOwned || installState === "installing";
  let installLabel =
    installTargets[0]?.label || (ownedStore === "steam" ? "Install" : "Open store page");
  let installTitle =
    (installTargets[0]?.store || ownedStore) === "steam"
      ? "Open Steam's install dialog"
      : "Open this game's store page";
  if (installingOwned) installLabel = "Opening";
  if (installState === "installing") {
    installLabel = "Installing…";
    installTitle = "Steam is installing this game";
  }

  // Context-menu "Edit…" asks the detail pane to open its edit dialog. The request is a token
  // object the parent nulls through onEditHandled once consumed, so it cannot outlive its mount
  // and re-open the editor the next time a game is opened (e.g. from inside a collection).
  useEffect(() => {
    if (editRequest && editRequest !== handledEdit.current && game) {
      handledEdit.current = editRequest;
      setMenuOpen(false);
      setEditOpen(true);
      onEditHandled?.();
    }
  }, [editRequest, game, onEditHandled]);

  useEffect(() => {
    setTab("overview");
    setMenuOpen(false);
    setConfirmDelete(false);
    setDeleteError("");
    setAch(null);
    setProfile(null);
    setShowFull(false);
    setLogoBroken(false);
    setDetailsOpen(false);
    setTagsOpen(false);
    setCopyState("");
    clearTimeout(copiedTimer.current);
    load();
  }, [load]);

  useEffect(() => {
    if (systemProfileCache) {
      setProfile(systemProfileCache);
      return undefined;
    }
    let cancelled = false;
    pnApi()
      ?.systemProfile?.()
      .then(value => {
        if (!cancelled && value) {
          systemProfileCache = value;
          setProfile(value);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const pluginActions = usePluginActions(game || null);
  useEffect(() => {
    setLogoBroken(false);
  }, [appid]);

  useEffect(() => {
    loadAch();
  }, [loadAch]);

  // Steam about: clamp with "Read more" only when the content is actually taller than the fold
  useEffect(() => {
    const el = aboutRef.current;
    if (!el) return undefined;
    const measure = () => setAboutTall(el.offsetHeight > ABOUT_CLAMP);
    measure();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (observer) observer.observe(el);
    return () => {
      if (observer) observer.disconnect();
    };
  }, [aboutHtml, tab]);

  useEffect(() => {
    if (!appid) return undefined;
    let cancelled = false;
    // Cached copies seed synchronously at render time; subscribeCache delivers background SWR refreshes
    // so players count / news / HLTB update in place without ever blanking the panel.
    const unsubExtras = subscribeCache(`extras:${appid}`, data => {
      if (!cancelled) setExtrasState({ appid, data: { data, cached: false } });
    });
    const unsubMeta = subscribeCache(`game:${appid}`, data => {
      if (!cancelled) setMetaState({ appid, data });
    });
    getExtras(appid)
      .then(result => !cancelled && setExtrasState({ appid, data: result }))
      .catch(() => {});
    getDiscoverGame(appid)
      .then(result => !cancelled && setMetaState({ appid, data: result && result.data }))
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubExtras();
      unsubMeta();
    };
  }, [appid]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = event => {
      if (
        menuRef.current?.contains(event.target) ||
        moreRef.current?.contains(event.target)
      )
        return;
      setMenuOpen(false);
    };
    const onKey = event => {
      if (event.key !== "Escape") return;
      // capture + stop: Escape closes the menu without also tripping the library's Esc-exits-focus handler
      event.stopPropagation();
      setMenuOpen(false);
    };
    const onScroll = () => setMenuOpen(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [menuOpen]);

  // details sheet: Escape closes it, Tab stays inside, and focus returns to the hero pill
  useEffect(() => {
    if (!detailsOpen) return undefined;
    const trigger = detailsBtnRef.current;
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setDetailsOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const sheet = document.querySelector(".gd-sheet");
      if (!sheet) return;
      const items = [
        ...sheet.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        ),
      ].filter(el => !el.disabled && el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      trigger?.focus?.();
    };
  }, [detailsOpen]);

  // full-pane artwork stage: fixed to the pane box so art stays present at every scroll depth
  const [bgRect, setBgRect] = useState(null);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !game) return undefined;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBgRect(prev =>
        prev &&
        Math.abs(prev.top - r.top) < 0.5 &&
        Math.abs(prev.left - r.left) < 0.5 &&
        Math.abs(prev.width - r.width) < 0.5 &&
        Math.abs(prev.height - r.height) < 0.5
          ? prev
          : { top: r.top, left: r.left, width: r.width, height: r.height }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [game, gameId, tab]);

  // Steam's logo_2x wordmark is often dark ink for light store pages: invert only dark-ink logos
  const [logoInvert, setLogoInvert] = useState(false);
  useEffect(() => {
    if (!game || logoBroken) {
      setLogoInvert(false);
      return undefined;
    }
    const src = logoUrlFor(game, appid);
    if (!src) {
      setLogoInvert(false);
      return undefined;
    }
    let cancelled = false;
    const im = new Image();
    if (/^https?:/.test(src)) im.crossOrigin = "anonymous";
    im.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 36;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(im, 0, 0, 64, 36);
        const { data } = ctx.getImageData(0, 0, 64, 36);
        let sum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 128) {
            sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            count += 1;
          }
        }
        const mean = count ? sum / count : 255;
        setLogoInvert(mean < 115);
      } catch {
        setLogoInvert(false);
      }
    };
    im.onerror = () => {
      if (!cancelled) setLogoInvert(false);
    };
    im.src = src;
    return () => {
      cancelled = true;
      im.onload = null;
      im.onerror = null;
    };
  }, [game, appid, logoBroken]);

  // switching tabs starts at the top of the pane
  const firstTab = useRef(true);
  useEffect(() => {
    if (firstTab.current) {
      firstTab.current = false;
      return;
    }
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [tab]);

  // refresh when the watched game stops running (playtime totals changed)
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) {
      load();
      loadAch();
    }
    wasRunning.current = Boolean(running);
  }, [running, load, loadAch]);


  if (error) {
    return (
      <aside className="pnd gd" data-testid="pnd-pane">
        <div className="gd-error">
          <p>{error}</p>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </aside>
    );
  }
  if (!game) {
    return (
      <aside className="pnd gd" data-testid="pnd-pane">
        <p className="gd-muted gd-loading">Loading…</p>
      </aside>
    );
  }

  const hltb = meta && meta.hltb ? meta.hltb : null;
  // HltbBar renders nothing without data; the rail uses the same flag to drop its empty third track.
  const hasHltb = Boolean(hltb);
  const shortDescription = decodeEntities((meta && meta.shortDescription) || "");
  const description = decodeEntities(
    game.description || (meta && meta.synopsis) || game.notes || ""
  );
  const lede =
    shortDescription && !description.startsWith(shortDescription) ? shortDescription : "";
  const players =
    d && d.players !== null && d.players !== undefined ? Number(d.players) : null;
  const news = (d && d.news) || [];
  const trailers = (d && d.trailers) || [];
  const critic =
    meta && meta.ratings && meta.ratings.metacritic ? meta.ratings.metacritic : null;
  const background = game.media.background ? artUrl(game.id, "background", game) : "";
  const cover = game.media.cover ? artUrl(game.id, "cover", game) : "";
  // Artwork paints in a fixed full-pane stage (.gd-bg) under one constant light scrim (.gd-bg-scrim).
  // Playnite backups rarely carry logos — logoUrlFor falls back to Steam's title logo
  const logo = logoBroken ? "" : logoUrlFor(game, appid);
  const achCounts = ach && ach.counts && ach.counts.total > 0 ? ach.counts : null;
  // next up: the locked achievement the most players already have (highest Steam global %),
  // i.e. the closest next unlock; hidden/filtered rows are ignored
  const nextAch = (() => {
    const items = ach && Array.isArray(ach.items) ? ach.items : [];
    const locked = items.filter(
      item => !item.unlockedAt && !item.filtered && !item.hidden
    );
    if (!locked.length) return null;
    const rated = locked.filter(item => Number.isFinite(item.rarity) && item.rarity > 0);
    const pool = rated.length ? rated : locked;
    return pool.reduce(
      (best, item) =>
        Number.isFinite(item.rarity) && item.rarity > best.rarity ? item : best,
      pool[0]
    );
  })();
  const allUnlocked = Boolean(achCounts && achCounts.unlocked >= achCounts.total);
  let achNextLine = "";
  if (achCounts) {
    if (allUnlocked) achNextLine = "All achievements unlocked";
    else if (nextAch)
      achNextLine = `Next up: ${nextAch.name}${Number.isFinite(nextAch.rarity) && nextAch.rarity > 0 ? ` (${nextAch.rarity}%)` : ""}`;
    else achNextLine = "Open for the full list";
  }
  const categoryParts = (game.categories || [])
    .map(c =>
      String(c.name || "")
        .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);
  const installDir =
    game.installDir ||
    (game.imported && game.imported.installPath) ||
    (game.launchConfig && game.launchConfig.workingDir) ||
    "";
  const copyInstallDir = async () => {
    if (!installDir) return;
    clearTimeout(copiedTimer.current);
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(installDir);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    copiedTimer.current = setTimeout(() => setCopyState(""), 1600);
  };
  const openInstallDir = () => {
    const pending = window.electron?.msp?.openPath?.(installDir);
    if (pending && typeof pending.catch === "function")
      pending.catch(err => setLaunchError(cleanError(err)));
  };
  const sizeBytes =
    Number(game.installSizeBytes || 0) ||
    (game.imported && game.imported.sizeBytes ? Number(game.imported.sizeBytes) : 0);
  const lc = game.launchConfig || {};
  const psSets = lc.prefixSets && Array.isArray(lc.prefixSets.sets) ? lc.prefixSets.sets : [];
  const activeDataSet = psSets.find(set => set.id === (lc.prefixSets && lc.prefixSets.active)) || psSets[0] || null;
  const usesPrefix = Boolean(lc.prefix || activeDataSet || lc.runner === "proton" || lc.runner === "wine");
  const dataSetName = usesPrefix ? (activeDataSet && activeDataSet.name ? activeDataSet.name : "Game data 1") : "";
  const copiedFromPath = (activeDataSet && activeDataSet.source) || lc.prefixSource || "";
  const copyFromLabel = sourceLauncherLabel(copiedFromPath);
  const storeLinks = collectStoreLinks(game, meta, hltb);
  const ovShotCount = screenshotItems(meta && meta.screenshots).length;
  const ovTrailerCount = (Array.isArray(trailers) ? trailers : []).filter(t => t && (t.mp4 || t.hls || t.webm)).length;
  const ovMediaSub = ovTrailerCount
    ? `${ovShotCount} screenshots · ${ovTrailerCount} ${ovTrailerCount === 1 ? "video" : "videos"}`
    : `${ovShotCount} screenshots`;
  const ovAchPct = achCounts && achCounts.total ? Math.min(100, (achCounts.unlocked / achCounts.total) * 100) : 0;
  const ovAchTone = achCounts ? progressTone(ovAchPct) : "muted";
  const releaseSource = game.releaseDate || (meta && meta.releaseDate) || "";
  const releaseLabel = releaseSource ? fmtDate(releaseSource) : "";
  const developerName =
    (game.developer && game.developer.name) ||
    (meta && meta.developers && meta.developers[0]) ||
    "";
  const publisherName =
    (game.publisher && game.publisher.name) ||
    (meta && meta.publishers && meta.publishers[0]) ||
    "";
  // labelled facts: "Released · Developer · Publisher" instead of a bare "date · studio · studio" run
  const bylineParts = [
    releaseLabel ? { k: "Released", v: releaseLabel } : null,
    developerName ? { k: "Developer", v: developerName } : null,
    publisherName && publisherName !== developerName
      ? { k: "Publisher", v: publisherName }
      : null,
  ].filter(Boolean);
  const versionPart = game.version
    ? {
        k: /^Build\s+/i.test(game.version) ? "Build" : "Version",
        v: game.version.replace(/^Build\s+/i, ""),
      }
    : null;
  const descriptionLong = description.length > 620 && !showFull;

  // Completion state pill: status name (+ " · 2026 Q4" when Completed); playtime sits beside it.
  const statusName = (game.status && game.status.name) || "";
  const statusLabel = statusName || "Set status";
  const completedLabel = statusPeriod(game);
  const statusChoices = statusNamesFor(lookups);
  const openStatusPop = async () => {
    if (statusOpen) {
      setStatusOpen(false);
      return;
    }
    const now = currentPeriod();
    setStatusDraft({
      year: game.completedYear || now.year,
      quarter: game.completedQuarter || now.quarter,
    });
    if (!lookups) {
      try {
        setLookups(await api().lookups());
      } catch {
        // fall back to the static list
      }
    }
    setStatusOpen(true);
  };
  const applyStatus = async (name, period) => {
    if (!gameId || statusBusy) return;
    const base = {
      year: game.completedYear || statusDraft.year,
      quarter: game.completedQuarter || statusDraft.quarter,
    };
    const year = period ? period.year : base.year;
    const quarter = period ? period.quarter : base.quarter;
    const patch =
      name === "Completed"
        ? { status: "Completed", completedYear: year, completedQuarter: quarter }
        : { status: name };
    setStatusBusy(true);
    setLaunchError("");
    try {
      const updated = await api().update(gameId, patch);
      if (updated) {
        cacheMapPut(detailGameCache, gameId, updated);
        setGameState({ id: gameId, value: updated });
      }
      setStatusDraft({ year, quarter });
      if (name !== "Completed") setStatusOpen(false);
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
    } catch (e) {
      setLaunchError(cleanError(e));
    } finally {
      setStatusBusy(false);
    }
  };

  const play = async () => {
    setLaunching(true);
    setLaunchError("");
    try {
      await launchApi().play(gameId);
    } catch (e) {
      setLaunchError(cleanError(e));
    } finally {
      setLaunching(false);
    }
  };
  const stop = async () => {
    setLaunchError("");
    try {
      await launchApi().stop(gameId);
    } catch (e) {
      setLaunchError(cleanError(e));
    }
  };
  const openMoreMenu = () => {
    setConfirmDelete(false);
    setDeleteError("");
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = moreRef.current?.getBoundingClientRect();
    if (!rect) return;
    // fixed coords: the menu is portalled to <body>, so it clears the hero's stacking context and overflow
    const width = 216;
    const height = 150;
    const below = window.innerHeight - rect.bottom;
    setMenuPos({
      top: below >= height + 12 ? rect.bottom + 7 : Math.max(8, rect.top - height - 7),
      left: Math.min(Math.max(8, rect.left), window.innerWidth - width - 8),
    });
    setMenuOpen(true);
  };
  const openEdit = async () => {
    setMenuOpen(false);
    try {
      setLookups(await api().lookups());
    } catch {
      setLookups(null);
    }
    setEditOpen(true);
  };
  const askDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setDeleteError("");
    const task = beginActivity(`delete-${game.id}`, "Removing game…", {
      detail: game.name,
    });
    try {
      await api().remove(game.id);
      onDeleted?.();
    } catch (e) {
      setDeleteError(cleanError(e));
      setDeleting(false);
    } finally {
      task.end();
    }
  };
  const toggleFavorite = async () => {
    const task = beginActivity(
      `favorite-${game.id}`,
      game.favorite ? "Removing from favourites…" : "Adding to favourites…",
      {
        detail: game.name,
      }
    );
    try {
      await api().update(game.id, { favorite: !game.favorite });
      await load();
      onChanged?.();
    } catch (e) {
      setLaunchError(cleanError(e));
    } finally {
      task.end();
    }
  };

  const runnerRaw = game.launchConfig && game.launchConfig.runner ? String(game.launchConfig.runner) : "";
  const runnerLabel = runnerRaw ? RUNNER_LABELS[runnerRaw] || runnerRaw : "";
  let libraryName = FOLDER_SCAN_LABEL;
  if (game.imported) {
    const importedLabel = libraryLabel(game.imported.source);
    if (importedLabel && importedLabel !== "Folder") libraryName = importedLabel;
  } else if (game.source && !/^folder( scan)?$/i.test(String(game.source))) {
    libraryName = game.source;
  }
  let snapPlaySub = "Not installed on this PC";
  let snapPlaySubTitle = "Not played yet";
  if (game.lastPlayedAt) {
    snapPlaySub = relativeDays(game.lastPlayedAt);
    snapPlaySubTitle = `Last played ${fmtDate(game.lastPlayedAt)} · ${relativeDays(game.lastPlayedAt)}`;
  } else if (game.installed !== false) {
    snapPlaySub = "Installed on this PC";
    snapPlaySubTitle = "Installed on this PC";
  }
  if (game.playCount > 0) {
    const launchLabel = `${game.playCount} ${game.playCount === 1 ? "launch" : "launches"}`;
    snapPlaySub = `${launchLabel} · ${snapPlaySub}`;
  }
  const bgStageStyle = bgRect
    ? {
        top: `${bgRect.top}px`,
        left: `${bgRect.left}px`,
        width: `${bgRect.width}px`,
        height: `${bgRect.height}px`,
      }
    : undefined;

  return (
    <aside
      className="pnd gd"
      data-testid="pnd-pane"
      ref={scrollerRef}
      aria-label={`${game.name} details`}
    >
      <div className="gd-bg" aria-hidden="true" data-testid="gd-bg-stage" style={bgStageStyle}>
        {background && <img className="gd-bg-img" src={background} alt="" />}
      </div>
      <div className="gd-bg-scrim" aria-hidden="true" style={bgStageStyle} />
      {onBack && (
        <div className="gd-sticky-back">
          <button
            type="button"
            className="gd-back gd-back-sticky"
            data-testid="pnd-back"
            onClick={onBack}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            <span>Library</span>
          </button>
        </div>
      )}
      <header className="gd-hero">
        <div className="gd-topbar">
          <div className="gd-topbar-r">
            <button
              type="button"
              className="gd-close"
              data-testid="pnd-close"
              aria-label="Close details"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="gd-hero-main">
          <div className="gd-hero-text">
            {players !== null && (
              <div className="gd-live-row" data-testid="pnd-live-row">
                {appid ? (
                  <button
                    type="button"
                    className="gd-chip tone-live gd-live-link"
                    data-testid="pnd-ingame"
                    title="Live player count — open the charts on SteamDB"
                    aria-label={`${players.toLocaleString("en-US")} players in-game right now. Open the live player count on SteamDB`}
                    onClick={() =>
                      openExternal(`https://steamdb.info/app/${appid}/charts/`)
                    }
                  >
                    <i aria-hidden="true" />
                    {players.toLocaleString("en-US")} players in-game
                    <ExternalLink size={13} aria-hidden="true" />
                  </button>
                ) : (
                  <span className="gd-chip tone-live" data-testid="pnd-ingame">
                    <i aria-hidden="true" />
                    {players.toLocaleString("en-US")} players in-game
                  </span>
                )}
              </div>
            )}
            <div className="gd-title-row">
              {logo && (
                <img
                  className={"gd-logo" + (logoInvert ? " is-invert-white" : "")}
                  src={logo}
                  alt=""
                  data-testid="pnd-logo"
                  onError={() => setLogoBroken(true)}
                />
              )}
              <h1
                className={"gd-title" + (logo ? " sr-only" : "")}
                data-testid="pnd-title"
              >
                {game.name}
              </h1>
            </div>
            {bylineParts.length > 0 && (
              <p className="gd-byline">
                <FactRun parts={bylineParts} />
              </p>
            )}
            {ownedStore && (
              <div className="gd-badges">
                <span className="gd-chip gd-owned" data-testid="pnd-owned">
                  <span className="gd-owned-text">
                    <span className="gd-owned-state">Not installed</span>
                    {" · "}
                    {(installTargets.length
                      ? installTargets.map(target => installStoreName(target.store))
                      : [installStoreName(ownedStore)]
                    ).join(" · ")}
                  </span>
                </span>
              </div>
            )}
            <div className="gd-actions">
              {ownedStore ? (
                installTargets.length > 1 ? (
                  <>
                    <button
                      type="button"
                      className="gd-play gd-install"
                      data-testid="pnd-install"
                      ref={installBtnRef}
                      onClick={toggleInstallMenu}
                      disabled={installingOwned}
                      aria-haspopup="menu"
                      aria-expanded={Boolean(installMenu)}
                      aria-busy={installingOwned || undefined}
                      title="Choose which store to install from"
                    >
                      {installingOwned ? (
                        <>
                          <LoaderCircle
                            className="gd-spin"
                            size={15}
                            aria-hidden="true"
                          />{" "}
                          Opening
                        </>
                      ) : (
                        <>
                          <Download size={15} aria-hidden="true" /> Install{" "}
                          <ChevronDown
                            size={14}
                            className="gd-install-caret"
                            aria-hidden="true"
                          />
                        </>
                      )}
                    </button>
                    {installMenu &&
                      createPortal(
                        <div
                          className="gd-menu gd-install-menu"
                          role="menu"
                          data-testid="pnd-install-menu"
                          ref={installMenuRef}
                          style={{ top: installMenu.top, left: installMenu.left }}
                        >
                          {installTargets.map(target => (
                            <button
                              key={target.store}
                              type="button"
                              role="menuitem"
                              data-testid={`pnd-install-${target.store}`}
                              onClick={() => {
                                setInstallMenu(null);
                                installOwned(target.store);
                              }}
                            >
                              <StoreLogo
                                id={target.store}
                                size={15}
                                className="gd-install-logo"
                              />
                              <span className="gd-install-text">
                                {target.store === "steam"
                                  ? `Install with ${installStoreName(target.store)}`
                                  : `Open ${installStoreName(target.store)} store page`}
                              </span>
                            </button>
                          ))}
                        </div>,
                        document.body
                      )}
                  </>
                ) : (
                  <button
                    type="button"
                    className="gd-play gd-install"
                    data-testid="pnd-install"
                    data-install-state={installState || undefined}
                    onClick={() => installOwned(installTargets[0]?.store)}
                    disabled={installBusy}
                    aria-busy={installBusy || undefined}
                    title={installTitle}
                  >
                    {installBusy ? (
                      <>
                        <LoaderCircle className="gd-spin" size={15} aria-hidden="true" />{" "}
                        {installLabel}
                      </>
                    ) : (
                      <>
                        <Download size={15} aria-hidden="true" /> {installLabel}
                      </>
                    )}
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className={"gd-play" + (playMode === "play" ? "" : ` ${playMode}`)}
                  data-testid="pnd-play"
                  onClick={running ? stop : play}
                  disabled={launching}
                  aria-busy={playMode === "launching" || undefined}
                  title={playTitle}
                >
                  {playLabel}
                </button>
              )}
              {running && running.paused ? (
                <span
                  className="gd-chip gd-paused"
                  data-testid="pnd-playtime-paused"
                  title="Playtime tracking is paused — the game is still running"
                >
                  <Pause size={12} fill="currentColor" aria-hidden="true" />
                  Playtime paused
                </span>
              ) : null}
              <span className="gd-statusp" ref={statusRef}>
                <button
                  type="button"
                  className={"gd-statusbtn" + (statusName ? "" : " is-none")}
                  ref={statusBtnRef}
                  data-testid="pnd-status-btn"
                  data-status={statusName || "none"}
                  aria-haspopup="menu"
                  aria-expanded={statusOpen}
                  aria-busy={statusBusy || undefined}
                  title="Set completion status"
                  onClick={openStatusPop}
                >
                  <i
                    className="gd-statusdot"
                    data-status={statusName || "none"}
                    aria-hidden="true"
                  />
                  <span data-testid="pnd-status-label">{statusLabel}</span>
                  {completedLabel ? (
                    <span className="gd-statuswhen" data-testid="pnd-status-when">
                      · {completedLabel}
                    </span>
                  ) : null}
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
                {statusOpen &&
                  createPortal(
                    <div
                      className="gd-statusmenu"
                      role="menu"
                      aria-label="Completion status"
                      data-testid="pnd-status-menu"
                      ref={statusMenuRef}
                      style={
                        statusPos
                          ? { left: statusPos.left, top: statusPos.top }
                          : { visibility: "hidden", left: 0, top: 0 }
                      }
                    >
                      {statusChoices.map(name => (
                        <button
                          key={name}
                          type="button"
                          role="menuitemradio"
                          aria-checked={statusName === name}
                          className={"gd-statusopt" + (statusName === name ? " on" : "")}
                          data-testid={`pnd-status-opt-${statusSlug(name)}`}
                          onClick={() => applyStatus(name)}
                        >
                          <i
                            className="gd-statusdot"
                            data-status={name}
                            aria-hidden="true"
                          />
                          <span>{name}</span>
                          {statusName === name ? (
                            <Check size={13} aria-hidden="true" />
                          ) : null}
                        </button>
                      ))}
                      {statusName === "Completed" && (
                        <div className="gd-statuswhenrow" data-testid="pnd-status-period">
                          <span className="gd-statuswhenlbl">Completed in</span>
                          <div className="gd-statuswhenfields">
                            <YearPicker
                              className="gd-statuswhen-year"
                              testId="pnd-status-year"
                              ariaLabel="Completion year"
                              value={statusDraft.year}
                              options={completionYearOptions(statusDraft.year)}
                              onChange={year =>
                                applyStatus("Completed", {
                                  year,
                                  quarter: statusDraft.quarter,
                                })
                              }
                            />
                            <Select
                              className="gd-statuswhen-quarter"
                              data-testid="pnd-status-quarter"
                              aria-label="Completion quarter"
                              value={`Q${statusDraft.quarter}`}
                              onChange={event =>
                                applyStatus("Completed", {
                                  year: statusDraft.year,
                                  quarter: Number(
                                    String(event.target.value).replace(/^Q/, "")
                                  ),
                                })
                              }
                            >
                              {QUARTER_LABELS.map(quarter => (
                                <option key={quarter} value={quarter}>
                                  {quarter}
                                </option>
                              ))}
                            </Select>
                          </div>
                        </div>
                      )}
                      <span className="gd-statussep" aria-hidden="true" />
                      <button
                        type="button"
                        role="menuitem"
                        className="gd-statusopt gd-statusclear"
                        data-testid="pnd-status-clear"
                        onClick={() => applyStatus("")}
                      >
                        <X size={13} aria-hidden="true" />
                        <span>Clear status</span>
                      </button>
                    </div>,
                    document.body
                  )}
              </span>
              {pluginActions.map((action, index) => (
                <button
                  key={`${action.pluginId}-${index}`}
                  type="button"
                  className="gd-btn gd-action"
                  data-testid="plugin-action"
                  onClick={() => {
                    try {
                      Promise.resolve(action.onClick(game)).catch(err =>
                        setLaunchError(cleanError(err))
                      );
                    } catch (err) {
                      setLaunchError(cleanError(err));
                    }
                  }}
                >
                  {action.label}
                </button>
              ))}
              <button
                type="button"
                className="gd-btn gd-action"
                data-testid="pnd-details-open"
                ref={detailsBtnRef}
                onClick={() => setDetailsOpen(true)}
              >
                <Info size={14} aria-hidden="true" /> Details
              </button>
              <div className="gd-more-wrap">
                <button
                  type="button"
                  className="gd-btn gd-action"
                  data-testid="pnd-more"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  ref={moreRef}
                  onClick={openMoreMenu}
                >
                  More <ChevronDown size={13} aria-hidden="true" />
                </button>
                {menuOpen &&
                  menuPos &&
                  createPortal(
                    <div
                      className="gd-menu"
                      role="menu"
                      data-testid="pnd-menu"
                      ref={menuRef}
                      style={{ top: menuPos.top, left: menuPos.left }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="pnd-menu-edit"
                        onClick={openEdit}
                      >
                        Edit game…
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="pnd-menu-favorite"
                        onClick={() => {
                          setMenuOpen(false);
                          toggleFavorite();
                        }}
                      >
                        {game.favorite ? "Remove from favourites" : "Add to favourites"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="pnd-menu-folder"
                        disabled={!installDir}
                        onClick={() => {
                          setMenuOpen(false);
                          openInstallDir();
                        }}
                      >
                        Open install folder
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="danger"
                        data-testid="pnd-menu-delete"
                        disabled={deleting}
                        onClick={askDelete}
                      >
                        {deleting
                          ? "Deleting…"
                          : confirmDelete
                            ? "Click again to delete"
                            : "Delete game…"}
                      </button>
                      {deleteError && (
                        <p className="gd-menu-err" data-testid="pnd-menu-error">
                          {deleteError}
                        </p>
                      )}
                    </div>,
                    document.body
                  )}
              </div>
            </div>
            {launchError && (
              <p className="gd-err" data-testid="pnd-launch-error">
                {launchError}
              </p>
            )}
          </div>
        </div>
      </header>

      <nav className="gd-tabs" role="tablist" aria-label="Game details">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={"gd-tab" + (tab === id ? " active" : "")}
            data-testid={`pnd-tab-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={event => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const ids = TABS.map(([tid]) => tid);
              const step = event.key === "ArrowRight" ? 1 : -1;
              const next = ids[(ids.indexOf(id) + step + ids.length) % ids.length];
              setTab(next);
              const nextBtn = event.currentTarget.parentElement?.querySelector(
                `[data-testid="pnd-tab-${next}"]`
              );
              nextBtn?.focus?.();
            }}
          >
            {label}
            {id === "achievements" && ach && ach.counts && ach.counts.total > 0 && (
              <span className="gd-tab-count">
                {ach.counts.unlocked}/{ach.counts.total}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="gd-body">
        <div className="gd-main">
          <div className="gd-tabpane" key={tab}>
            {tab === "overview" && (
              <div className="fg-tabs fg-ov" data-testid="pnd-overview">
                <div
                  className={"snapshot fg-snapshot" + (hasHltb ? " fg-snap-3" : "")}
                  data-testid="pnd-rail"
                  role="region"
                  aria-label="Play statistics"
                >
                  <div className="snap-zone" data-testid="pnd-rail-playtime">
                    <span className="snap-k"><Clock size={14} aria-hidden="true" /> Play time</span>
                    <div className={"snap-v stat-" + playtimeTone(game.playtimeSeconds)}>
                      <NumUnit text={playtimeLabel(game) || "Not played"} />
                    </div>
                    <span className="snap-sub">
                      <span className="snap-sub-text" data-testid="pnd-rail-lastplayed" title={snapPlaySubTitle}>
                        {snapPlaySub}
                      </span>
                    </span>
                    {game.playtimeSeconds > 0 && <ActivitySpark activity={game.activity} sessions={game.sessions} />}
                  </div>
                  <div className="snap-zone" data-testid="pnd-rail-ach">
                    <span className="snap-k"><Trophy size={14} aria-hidden="true" /> Achievements</span>
                    {achCounts ? (
                      <>
                        <div className="snap-v">
                          <span className={"stat-" + ovAchTone}>{achCounts.unlocked}</span>
                          <small>/ {achCounts.total}</small>
                          <small className={"stat-" + ovAchTone}>· {Math.round(ovAchPct)}%</small>
                        </div>
                        <div
                          className={"t-progress bar-" + ovAchTone}
                          role="progressbar"
                          aria-label="Achievements completion"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(ovAchPct)}
                        >
                          <div className="t-progress-fill" style={{ "--value": Math.min(1, ovAchPct / 100) }} />
                        </div>
                        <span className="snap-sub">
                          <span className="snap-sub-text">{achNextLine || "Open checklist"}</span>
                          <button type="button" className="text-btn snap-view-btn" onClick={() => setTab("achievements")}>View</button>
                        </span>
                      </>
                    ) : (
                      <div className="snap-v"><span className="stat-muted">Not tracked</span></div>
                    )}
                  </div>
                  {hasHltb && (
                    <div className="snap-zone fg-hltb-zone fg-hltb-wrap">
                      <HltbBar hltb={hltb} currentSeconds={game.playtimeSeconds} />
                    </div>
                  )}
                </div>
                {(ovShotCount > 0 || ovTrailerCount > 0) && (
                  <section className="fg-ov-sec fg-ov-media" data-testid="pnd-media-section">
                    <div className="sec-head fg-ov-sec-head">
                      <h3 className="sec-title">Media</h3>
                      <span className="sec-sub">{ovMediaSub}</span>
                    </div>
                    <div className="fg-media-big">
                      <MediaViewer
                        trailers={trailers}
                        screenshots={meta && meta.screenshots}
                        cover={cover}
                        background={background}
                        title=""
                      />
                    </div>
                  </section>
                )}
                {(aboutHtml || lede.trim() || description.trim()) && (
                  <section className="fg-ov-sec fg-ov-about" data-testid="pnd-description">
                    <div className="sec-head fg-ov-sec-head">
                      <h3 className="sec-title">About this game</h3>
                    </div>
                    <div className="fg-about-wrap">
{aboutHtml ? (
                          <>
                            <div className="gd-about-card">
                              <div
                                className={
                                  "gd-about-clip" + (aboutTall && !showFull ? " is-clamped" : "")
                                }
                                style={aboutTall && !showFull ? { maxHeight: ABOUT_CLAMP } : undefined}
                              >
                                <div className="gd-about" ref={aboutRef} data-testid="pnd-about">
                                  <SteamAbout html={aboutHtml} onLink={openExternal} />
                                </div>
                              </div>
                              {aboutTall && (
                                <button
                                  type="button"
                                  className={"gd-about-more" + (showFull ? " is-sticky-more" : "")}
                                  data-testid="pnd-desc-more"
                                  aria-expanded={showFull}
                                  onClick={() => setShowFull(v => !v)}
                                >
                                  {showFull ? "Show less" : "Read more"}
                                  <ChevronDown size={14} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            {lede && <p className="gd-lede">{lede}</p>}
                            {description && (
                              <p className={"gd-desc-text" + (descriptionLong ? " is-clamped" : "")}>
                                {description}
                              </p>
                            )}
                            {description.length > 620 && (
                              <button
                                type="button"
                                className={"gd-link" + (showFull ? " is-sticky-more" : "")}
                                data-testid="pnd-desc-more"
                                onClick={() => setShowFull(v => !v)}
                              >
                                {showFull ? "Show less" : "Show more"}
                              </button>
                            )}
                          </>
                        )}
                    </div>
                  </section>
                )}
                <RelatedSection gameId={game.id} onSelect={onSelect} />
                <GameUpdates gameId={game.id} />
                <NewsBlock news={news} steamAppId={meta && meta.appid} />
                {storeLinks.length > 0 && (
                  <section className="fg-ov-sec fg-store-sec" data-testid="pnd-store-community">
                    <div className="sec-head fg-ov-sec-head">
                      <h3 className="sec-title">Store &amp; community</h3>
                    </div>
                    <div className="fg-store-links" data-testid="pnd-links">
                      {storeLinks.map(link => (
                        <button
                          key={link.url}
                          type="button"
                          className="btn-inline"
                          title={link.url}
                          onClick={() => openExternal(link.url)}
                        >
                          {link.label} <ExternalLink size={13} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
            {tab === "achievements" && (
              <div className="gd-panel ach-tab-surface fg-ach-panel" data-testid="gd-ach-panel">
                <GameAchievements
                  variant="fieldglass"
                  gameId={gameId}
                  onChange={loadAch}
                  onLinked={load}
                  progressSlot={<GoldBergCard gameId={gameId} onChanged={loadAch} />}
                />
              </div>
            )}
            {tab === "reviews" && <FieldGlassReviews reviews={d ? d.reviews : null} />}
            {tab === "activity" && (
              <FieldGlassActivity
                key={game.id}
                game={game}
                onReload={async () => {
                  await load();
                  onChanged?.();
                }}
                onPlay={running ? stop : play}
              />
            )}
            {tab === "soundtrack" && <FieldGlassSoundtrack name={game.name} />}
            {tab === "trainers" && <FieldGlassTrainers name={game.name} game={game} />}
          </div>
        </div>
      </div>

      <GameForm
        open={editOpen}
        initial={game}
        lookups={lookups}
        onClose={() => setEditOpen(false)}
        onSubmit={async (payload, options) => {
          await api().update(game.id, payload, options);
          setEditOpen(false);
          await load();
          onChanged?.();
        }}
        onArtworkChanged={async () => {
          await load();
          onChanged?.();
        }}
      />
      {detailsOpen &&
        createPortal(
          <div
            className="gd-sheet-layer"
            data-testid="gd-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Details"
          >
            <div className="gd-sheet-backdrop" onClick={() => setDetailsOpen(false)} />
            <aside className="gd-sheet">
              <header className="gd-sheet-head">
                <div>
                  <h2>Details</h2>
                  <span className="gd-sheet-sub">{game.name}</span>
                </div>
                <button
                  type="button"
                  className="gd-sheet-close"
                  data-testid="gd-sheet-close"
                  aria-label="Close details"
                  onClick={() => setDetailsOpen(false)}
                  autoFocus
                >
                  <X size={16} />
                </button>
              </header>
              <div className="gd-sheet-body">
                <section className="gd-sec" data-testid="pnd-meta">
                  <h2 className="gd-sec-title">Your copy</h2>
                  <div className="gd-meta">
                    {runnerLabel && (
                      <div className="gd-meta-row">
                        <span>Runner</span>
                        <em>{runnerLabel}</em>
                      </div>
                    )}
                    <div className="gd-meta-row">
                      <span>Source</span>
                      <em>{libraryName}</em>
                    </div>
                    {sizeBytes > 0 && (
                      <div className="gd-meta-row">
                        <span>Install size</span>
                        <em>{fmtSize(sizeBytes)}</em>
                      </div>
                    )}
                    {versionPart && (
                      <div className="gd-meta-row">
                        <span>{versionPart.k}</span>
                        <em data-testid="gd-compare-installed">{versionPart.v}</em>
                      </div>
                    )}
                    <CompareBlock game={game} meta={meta} hideInstalled />
                    {dataSetName && (
                      <div className="gd-meta-row">
                        <span>Game data</span>
                        <em>{dataSetName}</em>
                      </div>
                    )}
                    {copyFromLabel && (
                      <div className="gd-meta-row">
                        <span>Copied from</span>
                        <em>{copyFromLabel}</em>
                      </div>
                    )}
                    <div className="gd-meta-row gd-path-row">
                      <span>Install folder</span>
                      <em>
                        {installDir ? (
                          <>
                            <code className="gd-path" title={installDir}>
                              {installDir.split("/").join("/\u200b")}
                            </code>
                            <span className="gd-path-actions">
                              <button
                                type="button"
                                className="gd-mini-btn"
                                data-testid="gd-copy-path"
                                aria-label="Copy install folder path"
                                onClick={copyInstallDir}
                              >
                                {copyState === "copied" ? (
                                  <Check size={12} aria-hidden="true" />
                                ) : (
                                  <Copy size={12} aria-hidden="true" />
                                )}
                                <span aria-live="polite">
                                  {copyState === "copied"
                                    ? "Copied"
                                    : copyState === "failed"
                                      ? "Copy failed"
                                      : "Copy"}
                                </span>
                              </button>
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </em>
                    </div>
                  </div>
                  {installDir && (
                    <button type="button" className="gd-ov-btn fg-open-install" data-testid="gd-open-folder" onClick={openInstallDir}>
                      <FolderOpen size={14} aria-hidden="true" /> Open install folder
                    </button>
                  )}
                </section>
                <section className="gd-sec">
                  <h2 className="gd-sec-title">About</h2>
                  <div className="gd-meta">
                    {game.platform && (
                      <div className="gd-meta-row">
                        <span>Platform</span>
                        <em>{game.platform.name}</em>
                      </div>
                    )}
                    <div className="gd-meta-row">
                      <span>Category</span>
                      <em>
                        {categoryParts.length ? (
                          <span className="gd-cat-chips">
                            {categoryParts.map(part => (
                              <span key={part} className="gd-cat-chip">
                                {part}
                              </span>
                            ))}
                          </span>
                        ) : (
                          "—"
                        )}
                      </em>
                    </div>
                    {game.dlc && (
                      <div className="gd-meta-row">
                        <span>DLC</span>
                        <em>{game.dlc}</em>
                      </div>
                    )}
                    {game.series && (
                      <div className="gd-meta-row">
                        <span>Series</span>
                        <em>{game.series.name}</em>
                      </div>
                    )}
                    {game.rating != null && (
                      <div className="gd-meta-row">
                        <span>Your rating</span>
                        <em>
                          <span className={"gd-stars stat-" + scoreTone(game.rating * 20)}>{stars(game.rating)}</span>{" "}
                          {game.rating}/5
                        </em>
                      </div>
                    )}
                    {critic !== null && (
                      <div className="gd-meta-row">
                        <span>Metacritic</span>
                        <em className={"stat-" + scoreTone(critic)}>{critic}</em>
                      </div>
                    )}
                  </div>
                </section>
                {(game.genres.length > 0 ||
                  game.tags.length > 0 ||
                  game.features.length > 0) && (
                  <section className="gd-sec" data-testid="pnd-tags-section">
                    <h2 className="gd-sec-title">Tags</h2>
    <div className="gd-chips" data-testid="pnd-chips">
                        {game.genres.length > 0 && (
                          <div className="gd-chip-row">
                            <span className="gd-chip-label">Genres</span>
                            <span className="gd-chip-list">
                              {game.genres.map(x => (
                                <span key={x.id} className="gd-chip gd-tag gd-tag-genre">
                                  {x.name}
                                </span>
                              ))}
                            </span>
                          </div>
                        )}
                        {game.tags.length > 0 && (
                          <div className="gd-chip-row">
                            <span className="gd-chip-label">Tags</span>
                            <span className="gd-chip-list">
                              {(tagsOpen ? game.tags : game.tags.slice(0, 8)).map(x => (
                                <span key={x.id} className="gd-chip gd-tag">
                                  {x.name}
                                </span>
                              ))}
                              {game.tags.length > 8 && (
                                <button
                                  type="button"
                                  className="gd-chip-btn gd-tag-toggle"
                                  data-testid="pnd-tags-toggle"
                                  aria-expanded={tagsOpen}
                                  onClick={() => setTagsOpen(v => !v)}
                                >
                                  {tagsOpen ? "Show fewer" : `Show all ${game.tags.length}`}
                                </button>
                              )}
                            </span>
                          </div>
                        )}
                        {game.features.length > 0 && (
                          <div className="gd-chip-row">
                            <span className="gd-chip-label">Features</span>
                            <span className="gd-chip-list">
                              {game.features.map(x => (
                                <span key={x.id} className="gd-chip gd-tag">
                                  {x.name}
                                </span>
                              ))}
                            </span>
                          </div>
                        )}
                      </div>
                  </section>
                )}
                <ProtonCard meta={meta} />
                <TechSpecs meta={meta} profile={profile} gameId={gameId} />
              </div>
            </aside>
          </div>,
          document.body
        )}
    </aside>
  );
}
