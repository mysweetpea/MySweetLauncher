// Pure helpers behind "Match on Steam" (Edit game + Achievements tab). Unit-tested.

const STEAM_APP_URL = /(?:steamcommunity\.com|store\.steampowered\.com)\/apps?\/(\d+)/i;

export function steamStoreUrl(appid) {
  return `https://store.steampowered.com/app/${String(appid ?? "").trim()}`;
}

/** Steam app id from a list of links ({ url } or plain strings); "" when none is a Steam link. */
export function steamAppIdFromLinks(links) {
  for (const link of Array.isArray(links) ? links : []) {
    const url = typeof link === "string" ? link : link && link.url;
    const match = STEAM_APP_URL.exec(String(url || ""));
    if (match) return match[1];
  }
  return "";
}

export const PLACEHOLDER_STEAM_APPID = "480";

/** Numeric Steam app id, or "" for empty / Spacewar placeholder (480 is never a real catalog title). */
export function normalizeSteamAppid(value) {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return digits && digits !== PLACEHOLDER_STEAM_APPID ? digits : "";
}

/** Links as the Edit-game textarea holds them: one "Label | url" (or bare url) per line. */
export function linksToText(links) {
  return (Array.isArray(links) ? links : [])
    .map(link => (link && link.label ? `${link.label} | ${link.url}` : String((link && link.url) || link || "")))
    .join("\n");
}

/** Parse the links textarea ("Label | url" or bare url per line) into link objects. */
export function parseLinksText(value) {
  return String(value || "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const bar = line.indexOf("|");
      if (bar === -1) return { kind: "other", label: "", url: line };
      return { kind: "other", label: line.slice(0, bar).trim(), url: line.slice(bar + 1).trim() };
    });
}

/** Steam's English date ("Nov 3, 2015") → yyyy-mm-dd for <input type="date">; "" when unusable. */
export function isoDateFromSteam(text) {
  const value = String(text || "").trim();
  if (!value) return "";
  // Only full dates ("Nov 3, 2015" / "24 Feb, 2017") convert; year-only or quarter
  // strings ("2025", "Q3 2025", "Nov 2025") must not turn into a guessed Jan 1.
  if (!/(?:^|\s)\d{1,2}(?:,|\s|$)/.test(value) || !/[A-Za-z]{3,}/.test(value)) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = number => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Re-point the Steam link in a links array at appid (or add a Steam store link). */
export function mergeSteamLinks(links, appid) {
  const url = steamStoreUrl(appid);
  const list = Array.isArray(links) ? links : [];
  let found = false;
  const next = list.map(link => {
    if (!steamAppIdFromLinks([link])) return link;
    found = true;
    return typeof link === "string" ? url : { ...link, kind: "store", label: "Steam", url };
  });
  if (!found) next.push({ kind: "store", label: "Steam", url });
  return next;
}

/**
 * Apply a Steam match to the Edit-game form: point the Steam link line at the app id (or add
 * one) and fill the metadata fields that are still empty. Returns the next form and the
 * keys that were filled.
 */
export function mergeSteamMatch(form, detail, appid) {
  const links = parseLinksText(form && form.links);
  const nextLinks = mergeSteamLinks(links, appid);
  const data = detail || {};
  const next = { ...(form || {}), links: linksToText(nextLinks) };
  const filled = [];
  const put = (key, value) => {
    if (!String(next[key] ?? "").trim() && value) {
      next[key] = value;
      filled.push(key);
    }
  };
  put("releaseDate", isoDateFromSteam(data.releaseDate));
  put("developer", (data.developers || [])[0] || "");
  put("publisher", (data.publishers || [])[0] || "");
  put("description", data.shortDescription || data.synopsis || "");
  put("genres", (data.genres || []).join(", "));
  return { form: next, filled };
}

/**
 * Turn a metadata patch (from enrich.mjs buildEnrichment) into Edit-game form values.
 * Arrays become the comma/newline lists the form uses; DLC comes from the Steam how-to-play payload.
 */
export function formPatchFromMeta(patch, howto) {
  const out = {};
  if (patch) {
    for (const key of ["description", "developer", "publisher", "releaseDate", "version"]) {
      if (patch[key]) out[key] = String(patch[key]);
    }
    if (Array.isArray(patch.genres) && patch.genres.length) out.genres = patch.genres.join(", ");
    if (Array.isArray(patch.tags) && patch.tags.length) out.tags = patch.tags.join(", ");
    if (Array.isArray(patch.categories) && patch.categories.length) out.categories = patch.categories.join(", ");
    if (Array.isArray(patch.links) && patch.links.length) out.links = linksToText(patch.links);
  }
  if (howto?.matched && Array.isArray(howto.dlc) && howto.dlc.length) {
    const names = [...new Set(howto.dlc.map(name => String(name || "").trim()).filter(Boolean))];
    if (names.length) out.dlc = names.join(", ");
  }
  return out;
}

/**
 * Apply a metadata patch + the Steam match to the edit form: metadata fills only empty fields
 * (links/categories patches are full lists), then the Steam link line is written. Returns the
 * next form and every field key that actually changed.
 */
export function applySteamEnrichment(form, patchForm, detail, appid) {
  const next = { ...(form || {}) };
  const filled = [];
  for (const [key, value] of Object.entries(patchForm || {})) {
    const fullList = key === "links" || key === "categories";
    if (!fullList && String(next[key] ?? "").trim()) continue;
    if (String(next[key] ?? "") !== String(value ?? "")) filled.push(key);
    next[key] = value;
  }
  const merged = mergeSteamMatch(next, detail, appid);
  return { form: merged.form, filled: [...new Set([...filled, ...merged.filled])] };
}
