/**
 * Pure helpers behind the game detail page (PlayniteDetail.jsx).
 * Kept framework-free so the logic can be unit-tested with node:test.
 */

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

/** Playtime aggregates for the Activity tab. */
export function activitySummary(activity, sessions, totalSeconds, playCount) {
  const day = 86400000;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const weekStart = today.getTime() - 6 * day;
  let weekSeconds = 0;
  for (const row of Array.isArray(activity) ? activity : []) {
    const stamp = new Date(`${row.date}T00:00:00`).getTime();
    if (!Number.isNaN(stamp) && stamp >= weekStart) weekSeconds += Number(row.seconds) || 0;
  }
  const durations = (Array.isArray(sessions) ? sessions : []).map(item => Number(item.seconds) || 0);
  const longest = durations.length ? Math.max(...durations) : 0;
  const count = Number(playCount) || durations.length;
  const total = Number(totalSeconds) || 0;
  return {
    weekSeconds,
    longestSeconds: longest,
    averageSeconds: count > 0 ? Math.round(total / count) : 0,
  };
}

/** Executable file name shown in the hero stats strip (empty for steam:// launch URIs). */
/**
 * Zero-padded day window for the Overview sparkline. Buckets use the same UTC dates as
 * play_sessions (substr(started_at, 1, 10)); the window ends today or on the latest recorded
 * day, whichever is later (evening sessions can land on the next UTC day).
 */
export function activityWindow(activity, days = 14, now = new Date()) {
  const byDate = new Map((Array.isArray(activity) ? activity : []).map(row => [row.date, Number(row.seconds) || 0]));
  if (!byDate.size) return [];
  const iso = date => date.toISOString().slice(0, 10);
  const today = iso(now);
  const latest = [...byDate.keys()].sort().pop();
  const end = new Date(`${latest > today ? latest : today}T00:00:00Z`);
  const rows = [];
  for (let back = days - 1; back >= 0; back -= 1) {
    const key = iso(new Date(end.getTime() - back * 86400000));
    rows.push({ date: key, seconds: byDate.get(key) || 0 });
  }
  return rows;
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
