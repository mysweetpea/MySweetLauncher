/** Pure filter/sort helpers for the per-game achievement list (tested in tests/achievementFilters.test.mjs). */

export function rarityPct(item) {
  const raw = item && item.rarity !== null && item.rarity !== undefined && item.rarity !== "" ? Number(item.rarity) : NaN;
  return Number.isFinite(raw) ? raw : null;
}

// Rarity tier thresholds shared by the renderer (mirrors electron/modules/core/achievements.js).
export const RARITY_THRESHOLDS = [
  [5, "UltraRare", "ultra"],
  [15, "Rare", "rare"],
  [30, "Uncommon", "uncommon"],
];

export function rarityLabelForPct(pct) {
  if (pct === null || pct === undefined || pct === "") return "";
  const n = Number(pct);
  if (!Number.isFinite(n)) return "";
  for (const [max, label] of RARITY_THRESHOLDS) if (n <= max) return label;
  return "Common";
}

export function rarityTone(pct) {
  if (pct === null) return "common";
  for (const [max, , tone] of RARITY_THRESHOLDS) if (pct <= max) return tone;
  return "common";
}

const RARITY_DISPLAY = { UltraRare: "Ultra rare", Rare: "Rare", Uncommon: "Uncommon" };

export const RARITY_FILTER_OPTIONS = [
  { value: "all", label: "All" },
  ...RARITY_THRESHOLDS.map(([max, label, tone], index) => {
    const previous = index > 0 ? RARITY_THRESHOLDS[index - 1][0] : null;
    const range = previous === null ? `≤${max}` : `>${previous}–${max}`;
    return { value: tone, label: `${RARITY_DISPLAY[label] || label} (${range}%)` };
  }),
  { value: "common", label: `Common (>${RARITY_THRESHOLDS[RARITY_THRESHOLDS.length - 1][0]}%)` },
  { value: "unrated", label: "Unrated" },
];

export function rarityMeta(item) {
  const pct = rarityPct(item);
  const explicit = item && item.rarityLabel ? String(item.rarityLabel) : "";
  const rawLabel = explicit || rarityLabelForPct(pct);
  const label = rawLabel.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  let tone = pct !== null ? rarityTone(pct) : "common";
  if (pct === null && label) {
    const lower = label.toLowerCase();
    if (lower.includes("ultra")) tone = "ultra";
    else if (lower.includes("rare")) tone = "rare";
    else if (lower.includes("uncommon")) tone = "uncommon";
  }
  return { label, pct, tone };
}

export function rarityTitle({ label, pct }) {
  const parts = [];
  if (label) parts.push(label);
  if (pct !== null) parts.push(`${pct.toFixed(1)}% of players unlocked this`);
  return parts.join(" · ");
}

export function displayName(item) {
  if (!item) return "";
  if (item.hidden && !item.unlockedAt) return "Hidden achievement";
  return item.name || item.apiName || "";
}

export function achievementCategories(items) {
  return [...new Set(items.map(item => item.category).filter(name => name && name.toLowerCase() !== "default"))];
}

export function matchesRarity(item, rarityFilter) {
  if (rarityFilter === "all") return true;
  const pct = rarityPct(item);
  const hasRating = pct !== null || Boolean(item.rarityLabel);
  if (rarityFilter === "unrated") return !hasRating;
  return hasRating && rarityMeta(item).tone === rarityFilter;
}

function matchesTrophy(item, trophyFilter) {
  if (!trophyFilter || trophyFilter === "all") return true;
  const trophy = String(item.trophyType || "").toLowerCase();
  if (trophyFilter === "none") return !trophy;
  return trophy === trophyFilter;
}

function matchesCategory(item, categoryFilter) {
  if (!categoryFilter || categoryFilter === "all") return true;
  const isBase = !item.category || item.category.toLowerCase() === "default";
  return categoryFilter === "__base" ? isBase : item.category === categoryFilter;
}

const unlockMs = item => (item.unlockedAt ? Date.parse(item.unlockedAt) || 0 : -1);

const SORTERS = {
  unlocked: (a, b) => unlockMs(b) - unlockMs(a),
  rarity: (a, b) => (rarityPct(a) ?? 999) - (rarityPct(b) ?? 999),
  "rarity-common": (a, b) => (rarityPct(b) ?? -1) - (rarityPct(a) ?? -1),
  name: (a, b) => displayName(a).localeCompare(displayName(b), undefined, { sensitivity: "base" }),
  points: (a, b) => (Number(b.points) || 0) - (Number(a.points) || 0),
};

function matchesStatus(item, filter) {
  if (filter === "all") return true;
  if (filter === "unlocked") return Boolean(item.unlockedAt);
  if (filter === "hidden") return Boolean(item.hidden);
  return !item.unlockedAt;
}

export function filterAndSortAchievements(items, opts = {}) {
  const {
    filter = "all",
    query = "",
    rarityFilter = "all",
    trophyFilter = "all",
    categoryFilter = "all",
    sortBy = "custom",
    showFiltered = false,
  } = opts;
  const q = String(query || "").trim().toLowerCase();
  const pool = items
    .filter(item => matchesStatus(item, filter))
    .filter(item => showFiltered || !item.filtered)
    .filter(item => !q || `${item.name || ""} ${item.apiName || ""} ${item.description || ""}`.toLowerCase().includes(q))
    .filter(item => matchesRarity(item, rarityFilter))
    .filter(item => matchesTrophy(item, trophyFilter))
    .filter(item => matchesCategory(item, categoryFilter));
  const sorter = sortBy !== "custom" ? SORTERS[sortBy] : null;
  if (sorter) {
    pool.sort((a, b) => {
      const primary = sorter(a, b);
      if (primary) return primary;
      // Tiebreak on the visible name, then apiName — never the real name of a masked hidden row.
      const byDisplay = displayName(a).localeCompare(displayName(b), undefined, { sensitivity: "base" });
      if (byDisplay) return byDisplay;
      return String(a.apiName || "").localeCompare(String(b.apiName || ""));
    });
  }
  return { pool, categoryNames: achievementCategories(items), sorting: Boolean(sorter) };
}
