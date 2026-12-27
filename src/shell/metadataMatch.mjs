/**
 * Apply an IGN / Epic metadata pick to the Edit-game form: the picked game's details replace
 * the fields that were wrong, while the game's store/copy choices stay untouched. Pure helper,
 * unit-tested without React.
 */
import { parsePlayableCategory, smartPlayableCategory } from "./categories.mjs";
import { descriptionIsHtml } from "./gameDetail.mjs";
import {
  MODE_WORDS,
  epicGenreNames,
  epicTagNames,
  isEpicStoreUrl,
  mergedMetadataFields,
  uniqueByCase,
} from "./enrich.mjs";
import {
  linksToText,
  normalizeSteamAppid,
  parseLinksText,
  steamStoreUrl,
} from "./steamMatch.mjs";

const IGN_HOST_RE = /(^|\.)ign\.com$/i;
const hostOf = url => {
  try {
    return new URL(String(url || "")).hostname;
  } catch {
    return "";
  }
};
const pathOf = url => {
  try {
    return new URL(String(url || "")).pathname;
  } catch {
    return "";
  }
};
/** True when the URL's hostname is ign.com (or a subdomain), never a lookalike like design.com. */
export const isIgnUrl = url => IGN_HOST_RE.test(hostOf(url));
const isIgnGameUrl = url => isIgnUrl(url) && /^\/games\//i.test(pathOf(url));
const isSteamAppUrl = url => {
  const host = hostOf(url).toLowerCase();
  const path = pathOf(url);
  // Store links may carry a name slug (`/app/2322010/God_of_War/`); community pages keep their
  // own sub-paths (guides, discussions) and only the bare app root is the game's binding.
  if (host === "store.steampowered.com") return /^\/app\/\d+(?:\/[^/]+)?\/?$/i.test(path);
  if (host === "steamcommunity.com") return /^\/app\/\d+\/?$/i.test(path);
  return false;
};

/** Metadata fields a review step can offer to replace, in the order shown to the user. */
export const METADATA_REVIEW_FIELDS = [
  ["name", "Name"],
  ["description", "Description"],
  ["developer", "Developer"],
  ["publisher", "Publisher"],
  ["releaseDate", "Release date"],
  ["genres", "Genres"],
  ["tags", "Tags"],
  ["categories", "Categories"],
  ["version", "Version"],
  ["dlc", "DLC"],
  ["links", "Links"],
];

const LIST_METADATA_KEYS = new Set(["genres", "tags", "categories", "dlc"]);

const listKey = value =>
  [...new Set(
    String(value ?? "")
      .split(",")
      .map(part => part.trim().replace(/\s+/g, " ").toLowerCase())
      .filter(Boolean)
  )]
    .sort()
    .join("\u0000");

const linkKey = link =>
  `${String((link && link.label) || "").trim().toLowerCase()}|${String((link && link.url) || "").trim()}`;

const linksKey = value =>
  parseLinksText(String(value ?? ""))
    .filter(link => String((link && link.url) || "").trim())
    .map(linkKey)
    .sort()
    .join("\u0000");

/**
 * True when two form values represent the same metadata. List fields are compared as sets
 * because the database returns genres/tags/categories alphabetically; a different fetch order
 * is not a real change and must not be offered as a replaceable field.
 */
export function sameMetadataValue(key, left, right) {
  if (LIST_METADATA_KEYS.has(key)) return listKey(left) === listKey(right);
  if (key === "links") return linksKey(left) === linksKey(right);
  return String(left ?? "").trim() === String(right ?? "").trim();
}

/** Fields a metadata match can fill — the unlink dialog offers to clear any of them. */
export const UNLINK_FIELDS = METADATA_REVIEW_FIELDS.filter(([key]) => key !== "name" && key !== "categories");
export const UNLINK_FIELD_KEYS = UNLINK_FIELDS.map(([key]) => key);

/** Rows for the unlink dialog: only the fields this entry actually holds a value for. */
export function unlinkRows(form, manualFields = {}) {
  return UNLINK_FIELDS.map(([key, label]) => ({
    key,
    label,
    // links read as "IGN · Steam" in the list — the raw "Label | url" lines are noise there
    value:
      key === "links"
        ? parseLinksText((form && form.links) || "")
            .map(link => link.label || link.url)
            .join(" · ")
        : String((form && form[key]) ?? "").trim(),
    manual: Boolean(manualFields[key]),
  })).filter(row => row.value);
}

/** Form copy with the chosen metadata fields emptied (other keys are left alone). */
export function unlinkForm(form, keys) {
  const drop = new Set(keys || []);
  const next = { ...(form || {}) };
  for (const key of UNLINK_FIELD_KEYS) if (drop.has(key)) next[key] = "";
  return next;
}

/** One-line preview of a metadata value for the review rows (an HTML description can be huge). */
export function diffPreview(value, max = 220) {
  const raw = String(value ?? "");
  const text = (
    descriptionIsHtml(raw)
      ? raw
          .replace(/<\/?(?:strong|b|em|i|u|s|del|small|sub|sup|span|a|font|code|abbr|mark)\b[^>]*>/gi, "")
          .replace(/<[^>]*>/g, " ")
      : raw
  )
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max).join("").trimEnd()}… (${chars.length} chars)`;
}

/** Rows describing exactly which metadata fields a picked result would change. */
export function metadataReviewRows(current, picked) {
  const changed = new Set((picked && picked.changed) || []);
  return METADATA_REVIEW_FIELDS.filter(
    ([key]) => changed.has(key) && !sameMetadataValue(key, current?.[key], picked?.form?.[key])
  ).map(([key, label]) => ({
    key,
    label,
    current: String((current && current[key]) ?? ""),
    fetched: String((picked && picked.form && picked.form[key]) ?? ""),
  }));
}

/** Copy only the chosen review fields from the fetched proposal into the current form. */
export function replaceMetadataFields(current, proposedForm, rows, keys) {
  const chosen = new Set(Array.isArray(keys) ? keys : []);
  const next = { ...(current || {}) };
  const applied = [];
  for (const row of rows || []) {
    if (!chosen.has(row.key) || row.key === "artwork") continue;
    const value = String((proposedForm && proposedForm[row.key]) ?? "");
    if (sameMetadataValue(row.key, next[row.key], value)) continue;
    next[row.key] = value;
    applied.push(row.key);
  }
  return { form: next, applied };
}

/** Review row for manually set/cleared artwork, so the review can release it back to auto. */
export function artworkReviewRow(manualArt, label = "Fetched artwork") {
  const kinds = ["icon", "cover", "background"].filter(kind => manualArt && manualArt[kind]);
  if (!kinds.length) return null;
  const names = { icon: "Icon", cover: "Cover", background: "Background" };
  const current = kinds
    .map(kind => `${manualArt[kind] === "cleared" ? "Cleared" : "Custom"} ${names[kind].toLowerCase()}`)
    .join(", ");
  return {
    key: "artwork",
    label: "Artwork",
    current,
    fetched: label,
    manual: true,
    artworkKinds: kinds,
  };
}

/**
 * Pick metadata (IGN detail + Steam how-to-play + optional Epic catalog) into the edit form.
 * Updates the metadata fields the pick actually has data for (empty values keep what is there),
 * so a better search result really corrects the entry. Keeps unrelated links, store categories,
 * launch config and artwork choices; re-derives the Playable genre bucket from the new
 * genres/tags while preserving the game's mode (singleplayer/local/multiplayer).
 */
export function applyMetadataPick(form, ign, howto, { appid = "", epic = null } = {}) {
  if (epic && epic.matched === false) epic = null;
  const next = { ...(form || {}) };
  const changed = [];
  const put = (key, value) => {
    const nextValue = String(value ?? "").trim();
    if (!nextValue) return;
    if (sameMetadataValue(key, next[key], nextValue)) return;
    next[key] = nextValue;
    changed.push(key);
  };

  if (ign) {
    if (ign.name) put("name", ign.name);
  } else if (epic && epic.title) {
    put("name", epic.title);
  }
  if (ign || epic) {
    const merged = mergedMetadataFields(ign, epic);
    if (merged.description) put("description", merged.description);
    if (merged.developer) put("developer", merged.developer);
    if (merged.publisher) put("publisher", merged.publisher);
    if (merged.releaseDate) put("releaseDate", merged.releaseDate);
  }

  const steam = howto && howto.matched ? howto : null;
  const genreList = uniqueByCase([
    ...(steam?.genres || []),
    ...((ign && ign.genres) || []),
    ...epicGenreNames(epic),
  ]);
  const tagList = uniqueByCase([...(steam?.tags || []), ...epicTagNames(epic)]).filter(
    tag => !MODE_WORDS.has(tag.toLowerCase()) && !genreList.some(genre => genre.toLowerCase() === tag.toLowerCase())
  );
  const genres = genreList.join(", ");
  const tags = tagList.join(", ");
  if (genres) put("genres", genres);
  if (tags) put("tags", tags);

  // Keep the Playable category in sync with the new genres/tags: a stale genre bucket makes
  // smart collections contradict the metadata.
  const categoryRows = String(next.categories || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  const playableRow = categoryRows.find(name => /^\s*Playable\s*:/i.test(name)) || "";
  const playable = parsePlayableCategory(playableRow);
  if (playable) {
    const rederived = smartPlayableCategory({
      mode: playable.mode,
      sub: playable.sub,
      genres: genreList,
      tags: tagList,
      tagVotes: steam?.tagVotes && typeof steam.tagVotes === "object" ? steam.tagVotes : null,
      adultOnly: Boolean(steam && steam.adultOnly),
    });
    if (rederived) {
      put(
        "categories",
        categoryRows.map(name => (name === playableRow ? rederived : name)).join(", ")
      );
    }
  }
  if (steam?.version) put("version", steam.version);
  if (Array.isArray(steam?.dlc) && steam.dlc.length) put("dlc", uniqueByCase(steam.dlc).join(", "));

  // Only the caller's verified appid — IGN's HLTB-mapped steamAppId must never become a link.
  const cleanAppid = normalizeSteamAppid(appid);
  // Only trust a real http(s) IGN game page from the remote payload — never a bad scheme or
  // lookalike host (stored links are rendered as raw anchors).
  const rawIgnUrl = String((ign && ign.url) || "").trim();
  // Reject control characters/whitespace (a newline would inject extra lines into the links field).
  const ignUrl =
    /^https?:\/\//i.test(rawIgnUrl) && !/[\u0000-\u001f\u007f\s]/.test(rawIgnUrl) && isIgnGameUrl(rawIgnUrl)
      ? rawIgnUrl
      : "";
  const currentLinks = parseLinksText(next.links);
  const epicUrl = epic && isEpicStoreUrl(epic.url) ? String(epic.url).trim() : "";
  const seenLinks = new Set();
  const kept = currentLinks.filter(link => {
    const url = String(link.url || "").trim();
    const label = String(link.label || "").trim();
    if (!url) return false;
    // Replace the game's own IGN page / Steam app link only when the pick supplies a replacement;
    // wiki/guide links and the Steam community pages at other paths survive.
    if (isIgnGameUrl(url) && ignUrl) return false;
    if (isSteamAppUrl(url) && cleanAppid) return false;
    if (isEpicStoreUrl(url) && epicUrl) return false;
    const key = linkKey({ label, url });
    if (seenLinks.has(key)) return false;
    seenLinks.add(key);
    return true;
  });
  const nextLinks = [...kept];
  const pushLink = link => {
    const key = linkKey(link);
    if (seenLinks.has(key)) return;
    seenLinks.add(key);
    nextLinks.push(link);
  };
  if (ignUrl) pushLink({ kind: "other", label: "IGN", url: ignUrl });
  if (cleanAppid) pushLink({ kind: "store", label: "Steam", url: steamStoreUrl(cleanAppid) });
  if (epicUrl) pushLink({ kind: "store", label: "Epic Games", url: epicUrl });
  if (nextLinks.length) put("links", linksToText(nextLinks));

  return { form: next, changed, appid: cleanAppid };
}
