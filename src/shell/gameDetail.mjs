/**
 * Pure helpers behind the game detail page (PlayniteDetail.jsx).
 * Kept framework-free so the logic can be unit-tested with node:test.
 */
import {
  MONTHS_SHORT,
  addDays as shiftDays,
  aggregateByDate,
  dateFromKey as keyToDate,
  dayFullLabel as longDay,
  dayLabel as shortDay,
  localDateKey as localKey,
  startOfDay as localStart,
} from "./playtimeStats.mjs";

/** Steam appid for a library game: imported Steam id → Steam link → achievements link. */
export function resolveAppId(game, achState) {
  if (!game) return "";
  const imported = game.imported;
  if (imported && imported.source === "steam" && /^\d+$/.test(String(imported.externalId || ""))) {
    return String(imported.externalId);
  }
  for (const link of game.links || []) {
    const match = /\/apps?\/(\d+)/.exec(String(link.url || ""));
    if (match) return match[1];
  }
  // An appid the achievements watcher read out of the executable folder ("detected") is not
  // proof this entry is that Steam game — never use it to fetch store metadata for this title.
  if (achState && achState.appidSource !== "detected" && /^\d+$/.test(String(achState.appid || ""))) {
    return String(achState.appid);
  }
  return "";
}

/** Steam store screenshot URL → thumbnail URL (same CDN path, smaller file). */
export function steamThumb(url) {
  return String(url || "").replace(/\.1920x1080\./, ".600x338.");
}

/** Normalize the Steam screenshot list into gallery items. */
export function screenshotItems(urls) {
  return (Array.isArray(urls) ? urls : [])
    .filter(Boolean)
    .map((url, index) => ({
      id: `shot-${index}`,
      kind: "screenshot",
      thumb: steamThumb(url),
      full: String(url),
    }));
}

/** Steam requirement strings ("OS: Windows 10", "Memory: 16 GB RAM", "Minimum:") → label/value rows. */
export function parseRequirementLines(lines) {
  const rows = [];
  for (const raw of Array.isArray(lines) ? lines : []) {
    const text = String(raw || "").trim();
    if (!text) continue;
    const index = text.indexOf(":");
    if (index === -1) {
      rows.push({ label: "", value: text });
      continue;
    }
    const label = text.slice(0, index).trim();
    const value = text.slice(index + 1).trim();
    if (!value) continue; // section heading like "Minimum:"
    rows.push({ label, value });
  }
  return rows;
}

/** Language table rows: detailed (with audio flag) when available, else the flat name list. */
export function languageRows(detailed, flat) {
  if (Array.isArray(detailed) && detailed.length > 0) {
    return detailed.map(item => ({ name: String(item.name || ""), captions: true, audio: Boolean(item.audio) }));
  }
  return (Array.isArray(flat) ? flat : []).map(name => ({ name: String(name), captions: true, audio: null }));
}

const DESCRIPTION_TAG_RE = /<\/?(?:p|div|br|hr|strong|b|em|i|u|s|del|small|sub|sup|a|ul|ol|li|dl|dt|dd|h[1-6]|img|video|span|font|center|blockquote|pre|code|figure|section|article|table|thead|tbody|tr|td|th)\b[^>]*>/i;

/** True when a stored description is HTML (Steam about / Playnite descriptions) and not plain text. */
export function descriptionIsHtml(text) {
  return DESCRIPTION_TAG_RE.test(String(text || ""));
}

/** Decode the HTML entities Steam and IGN text carries (named + numeric). */
export function decodeEntities(text) {
  return String(text || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    return named[code.toLowerCase()] ?? match;
  });
}

/** Steam Deck badge from the service's steamDeck payload. */
export function deckBadge(steamDeck) {
  const category = steamDeck && steamDeck.category;
  if (category === "verified") return { label: "Verified", tone: "good" };
  if (category === "playable") return { label: "Playable", tone: "warn" };
  if (category === "unsupported") return { label: "Unsupported", tone: "bad" };
  return null;
}

const PROTON_TONES = {
  native: "good",
  platinum: "good",
  gold: "good",
  silver: "warn",
  bronze: "warn",
  pending: "warn",
  borked: "bad",
};

export function protonTone(tier) {
  return PROTON_TONES[String(tier || "").toLowerCase()] || "muted";
}

// Accepts site styles: "Build 25604825", bare digits, and AnkerGames' "B 27285300".
const BUILD_VALUE_RE = /^(?:build\.?\s*|b\.?\s+)?(\d+)$/i;
// Accepts "v1.1.3", "V 1.1.3", "Version 1.1.3", plus letter-suffixed patches ("1.0.1o", "1.01.08a").
const VERSION_VALUE_RE = /^(?:v(?:er(?:sion)?)?\.?\s*)?(\d+(?:\.\d+){1,3})([a-z]?)$/i;

function parseInstalledVersion(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (isInstalledBuild(raw)) return { kind: "build", id: BUILD_VALUE_RE.exec(raw)[1] };
  const version = VERSION_VALUE_RE.exec(raw);
  if (version) {
    return { kind: "version", parts: version[1].split(".").map(Number), suffix: (version[2] || "").toLowerCase() };
  }
  return null;
}

export function isInstalledBuild(value) {
  const build = BUILD_VALUE_RE.exec(String(value || "").trim());
  return Boolean(build && build[1].length >= 5);
}

function compareVersionParts(a, b) {
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i += 1) {
    const diff = (a.parts[i] || 0) - (b.parts[i] || 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  const left = a.suffix || "";
  const right = b.suffix || "";
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function latestVersion(latest) {
  const raw = String((latest && latest.version) || "").trim().replace(/^v/i, "");
  if (raw && VERSION_VALUE_RE.test(`v${raw}`)) return raw;
  const fromLabel = /^v(\d+(?:\.\d+){1,3}[a-z]?)$/i.exec(String((latest && latest.label) || "").trim());
  return fromLabel ? fromLabel[1] : "";
}

/**
 * Compare the installed copy with the latest public Steam build.
 * Steam patch versions (e.g. v1.1.3 from an official announcement) compare as versions; build IDs
 * ("Build 23475575" or bare digits) compare numerically. A version is never sorted against a bare
 * build number — that case is reported as untracked instead of guessing.
 */
export function compareBuilds(installed, latest) {
  const latestId = latest && /^\d+$/.test(String(latest.buildId || "").trim()) ? String(latest.buildId).trim() : "";
  const versionText = latestVersion(latest);
  if (!latestId && !versionText) return { state: "unknown", label: "Latest official build unavailable" };
  const have = parseInstalledVersion(installed);
  if (versionText && have && have.kind === "version") {
    const latestParsed = parseInstalledVersion(versionText);
    if (!latestParsed || latestParsed.kind !== "version") return { state: "untracked", label: "Latest version format not recognised" };
    const cmp = compareVersionParts(have, latestParsed);
    if (cmp === 0) return { state: "current", label: `Same as the latest official version (v${versionText})` };
    if (cmp < 0) return { state: "outdated", label: `Update available — v${versionText}` };
    return { state: "newer", label: `Newer than Steam's latest version (v${versionText})` };
  }
  if (latestId && have && have.kind === "build") {
    const haveBuild = Number(have.id);
    const wantBuild = Number(latestId);
    if (haveBuild === wantBuild) return { state: "current", label: "Same as the latest official build" };
    if (haveBuild < wantBuild) {
      return {
        state: "outdated",
        label: versionText ? `Update available — v${versionText}` : `Newer official build available (${latestId})`,
      };
    }
    return {
      state: "newer",
      label: versionText ? `Newer than Steam's latest version (v${versionText})` : "Newer than Steam's public build",
    };
  }
  if (!latestId) {
    if (have && have.kind === "build") {
      return {
        state: "untracked",
        label: `Cannot compare installed build ${have.id} with v${versionText} — latest has no Steam build ID`,
      };
    }
    return { state: "untracked", label: "Installed build not tracked" };
  }
  if (have && have.kind === "version") return { state: "untracked", label: "Installed version is not a Steam build ID" };
  return { state: "untracked", label: "Installed build not tracked" };
}

const CHART_STEPS_MINUTES = [
  1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720, 900, 1080, 1440, 2160, 2880,
  4320, 5760, 7200, 10080, 14400, 20160, 30240, 43200, 60480, 86400, 129600, 259200, 525600,
];

/** Two-tick scale (0 / mid / top) rounded up to a friendly minute step. */
export function niceChartScale(maxSeconds) {
  const peakMinutes = Math.max(0, Number(maxSeconds) || 0) / 60;
  if (peakMinutes <= 0) return { maxSeconds: 120, midSeconds: 60 };
  const target = peakMinutes * 1.1;
  let step = CHART_STEPS_MINUTES[CHART_STEPS_MINUTES.length - 1];
  for (const candidate of CHART_STEPS_MINUTES) {
    if (candidate * 2 >= target) {
      step = candidate;
      break;
    }
  }
  return { maxSeconds: step * 2 * 60, midSeconds: step * 60 };
}

function dayBucket(key, date, seconds, sessions, todayKey) {
  return { key, label: shortDay(date), fullLabel: longDay(date), seconds, sessions, isToday: key === todayKey };
}

/**
 * Per-session duration slices (seconds, chronological: first session first) for one chart bucket,
 * always of exact length `bucket.sessions`. Uses real session durations from `sessions` where
 * available and fills any missing sessions (e.g. outside the loaded recent-10 list) with an even
 * share of the remaining time so the pillar can split into one segment per session.
 */
export function bucketSessionSlices(bucket, granularity = "day", sessions = []) {
  const count = Math.max(0, Math.round(Number(bucket && bucket.sessions) || 0));
  if (!bucket || count === 0) return [];
  const matched = [];
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || !s.startedAt) continue;
    const sec = Math.round(Number(s.seconds) || 0);
    const d = new Date(s.startedAt);
    if (!(sec > 0) || !Number.isFinite(d.getTime())) continue;
    const key = localKey(d);
    const inBucket =
      granularity === "month" ? key.slice(0, 7) === bucket.key :
      granularity === "year" ? key.slice(0, 4) === bucket.key :
      granularity === "week" ? key >= bucket.key && key <= localKey(shiftDays(keyToDate(bucket.key), 6)) :
      key === bucket.key;
    if (inBucket) matched.push({ at: d.getTime(), sec });
  }
  matched.sort((a, b) => a.at - b.at);
  const known = matched.slice(0, count);
  const missing = Math.max(0, count - known.length);
  const knownSum = known.reduce((sum, item) => sum + item.sec, 0);
  const remaining = Math.max(0, (Number(bucket.seconds) || 0) - knownSum);
  const rest = missing > 0 ? remaining / missing : 0;
  // Missing sessions come from outside the recent-sessions window (older than `known`), so prepend them
  // to keep chronological (earliest first) order while slices still sum exactly to bucket.seconds.
  return [...Array.from({ length: missing }, () => rest), ...known.map(item => item.sec)];
}

/** Cap a long slice list into at most `maxSegments` contiguous groups (sums) so narrow bars never cram. */
export function visualSessionSegments(slices, maxSegments = 8) {
  const list = Array.isArray(slices) ? slices : [];
  if (list.length <= maxSegments || maxSegments < 1) return list;
  const out = Array.from({ length: maxSegments }, () => 0);
  list.forEach((sec, i) => {
    out[Math.floor((i * maxSegments) / list.length)] += sec;
  });
  return out;
}

/**
 * Shared buckets for the detail Play time charts ("7d" feeds both the Overview sparkline and the
 * Activity tab's 7-day view). `period`: "7d" | "30d" (daily, padded to today) or "all" (first recorded
 * day → latest recorded day, bucketed by day/week/month/year so the chart stays under ~80 columns).
 */
export function activityChartData(activity, period = "30d", now = new Date()) {
  const byDate = aggregateByDate(activity);
  // session counts per day feed the hover tooltip ("48m · 4 sessions")
  const countByDate = aggregateByDate(activity, "sessions");
  const empty = { period, granularity: "day", buckets: [], totalSeconds: 0, best: null, scale: niceChartScale(0) };
  if (!byDate.size) return empty;
  const keys = [...byDate.keys()].sort();
  // "First/last recorded day" means a day with positive play — a zero-second row (interrupted
  // launch) must not stretch the all-time range or leave an empty trailing bar.
  const active = keys.filter(key => (byDate.get(key) || 0) > 0);
  const today = localStart(now);
  const todayKey = localKey(today);
  const buckets = [];
  let granularity = "day";

  if (period === "all") {
    if (!active.length) return empty;
    const first = keyToDate(active[0]);
    const end = keyToDate(active[active.length - 1]);
    const spanDays = Math.round((end - first) / 86400000) + 1;
    if (spanDays <= 62) {
      for (let date = first; date <= end; date = shiftDays(date, 1)) {
        const key = localKey(date);
        buckets.push(dayBucket(key, date, byDate.get(key) || 0, countByDate.get(key) || 0, todayKey));
      }
    } else if (spanDays <= 560) {
      granularity = "week";
      let cursor = shiftDays(first, -((first.getDay() + 6) % 7)); // back to Monday
      while (cursor <= end) {
        let seconds = 0;
        let sessions = 0;
        for (let i = 0; i < 7; i += 1) {
          const dayKey = localKey(shiftDays(cursor, i));
          seconds += byDate.get(dayKey) || 0;
          sessions += countByDate.get(dayKey) || 0;
        }
        const weekEndKey = localKey(shiftDays(cursor, 6));
        buckets.push({
          key: localKey(cursor),
          label: shortDay(cursor),
          fullLabel: `Week of ${shortDay(cursor)} ${cursor.getFullYear()}`,
          seconds,
          sessions,
          isToday: cursor <= today && weekEndKey >= todayKey,
        });
        cursor = shiftDays(cursor, 7);
      }
    } else if (spanDays <= 2190) {
      granularity = "month";
      let cursor = new Date(first.getFullYear(), first.getMonth(), 1);
      const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
      while (cursor <= endMonth) {
        const prefix = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
        let seconds = 0;
        let sessions = 0;
        for (const [key, value] of byDate.entries()) {
          if (!key.startsWith(prefix)) continue;
          seconds += value;
          sessions += countByDate.get(key) || 0;
        }
        buckets.push({
          key: prefix,
          label: `${MONTHS_SHORT[cursor.getMonth()]} ${cursor.getFullYear()}`,
          fullLabel: `${MONTHS_SHORT[cursor.getMonth()]} ${cursor.getFullYear()}`,
          seconds,
          sessions,
          isToday: cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth(),
        });
        cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      }
    } else {
      granularity = "year";
      for (let year = first.getFullYear(); year <= end.getFullYear(); year += 1) {
        const prefix = `${year}-`;
        let seconds = 0;
        let sessions = 0;
        for (const [key, value] of byDate.entries()) {
          if (!key.startsWith(prefix)) continue;
          seconds += value;
          sessions += countByDate.get(key) || 0;
        }
        buckets.push({
          key: String(year),
          label: String(year),
          fullLabel: String(year),
          seconds,
          sessions,
          isToday: year === today.getFullYear(),
        });
      }
    }
  } else {
    const days = period === "7d" ? 7 : 30;
    const latest = keyToDate(keys[keys.length - 1]);
    const end = latest > today ? latest : today;
    const start = shiftDays(end, -(days - 1));
    for (let date = start; date <= end; date = shiftDays(date, 1)) {
      const key = localKey(date);
      buckets.push(dayBucket(key, date, byDate.get(key) || 0, countByDate.get(key) || 0, todayKey));
    }
  }

  let totalSeconds = 0;
  let best = null;
  let peak = 0;
  for (const bucket of buckets) {
    totalSeconds += bucket.seconds;
    if (bucket.seconds > peak) peak = bucket.seconds;
    if (bucket.seconds > 0 && (!best || bucket.seconds > best.seconds)) {
      best = { key: bucket.key, label: bucket.label, seconds: bucket.seconds, sessions: bucket.sessions };
    }
  }
  return {
    period,
    granularity,
    buckets,
    totalSeconds,
    best,
    scale: niceChartScale(peak),
  };
}

/**
 * Best opening window for a game's chart: 7 days when all recorded play fits there, 30 days when
 * there is recent play, else all time — a game last played months ago never opens on empty bars.
 */
export function defaultActivityPeriod(activity, now = new Date()) {
  const rows = (Array.isArray(activity) ? activity : []).filter(row => row && row.date);
  if (!rows.length) return "30d";
  const total = rows.reduce((sum, row) => sum + (Number(row.seconds) || 0), 0);
  // A zero-second row (an interrupted launch) has nothing to chart: open on the default window.
  if (total <= 0) return "30d";
  if (activityChartData(rows, "7d", now).totalSeconds >= total) return "7d";
  if (activityChartData(rows, "30d", now).totalSeconds > 0) return "30d";
  return "all";
}

/** Totals for the Activity tab: recorded time, first active day, last 7 days and averages. */
export function activityFacts(activity, summary = {}, now = new Date()) {
  const byDate = aggregateByDate(activity);
  const activeDates = [...byDate.entries()]
    .filter(([, seconds]) => seconds > 0)
    .map(([key]) => key)
    .sort();
  const today = localStart(now);
  const weekStartKey = localKey(shiftDays(today, -6));
  const todayKey = localKey(today);
  let trackedSeconds = 0;
  let weekSeconds = 0;
  for (const [key, seconds] of byDate.entries()) {
    trackedSeconds += seconds;
    if (key >= weekStartKey && key <= todayKey) weekSeconds += seconds;
  }
  const count = Number(summary.sessionCount) || 0;
  return {
    trackedSeconds,
    firstDate: activeDates[0] || "",
    weekSeconds,
    weekStartKey,
    todayKey,
    averageSeconds: count > 0 ? Math.round(trackedSeconds / count) : 0,
    longestSeconds: Number(summary.sessionLongestSeconds) || 0,
  };
}

export function executableName(game) {
  const raw = String((game && game.launchConfig && game.launchConfig.executable) || "").trim();
  if (!raw || raw.includes("://")) return "";
  const parts = raw.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : raw;
}

// Steam review payloads use the literal string "null" for deleted authors.
export function reviewAuthor(review) {
  const name = String((review && review.author) || "").trim();
  return name && name !== "null" && name !== "undefined" ? name : "Steam player";
}
