/**
 * Completion-status helpers shared by the detail pill, the tile context menu, the bulk bar and
 * the smart-collection rules — one source for the trimmed status list, slugs and period math.
 */

export const FALLBACK_STATUSES = ["Plan to Play", "On Hold", "Completed", "Abandoned"];

export const statusSlug = name =>
  String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "") || "status";

/** Status names for pickers/menus: the lookups list when loaded, else the canonical fallback. */
export function statusChoices(lookups) {
  const rows = lookups && Array.isArray(lookups.completionStatuses) ? lookups.completionStatuses : [];
  const names = rows.map(entry => entry && entry.name).filter(Boolean);
  return names.length ? names : FALLBACK_STATUSES.slice();
}

/** The quarter "now" falls in: { year, quarter } (quarter is 1-4). */
export function currentPeriod(now = new Date()) {
  return { year: now.getFullYear(), quarter: Math.floor(now.getMonth() / 3) + 1 };
}

/** Canonical completion-period label: "2026 Q4". */
export function periodLabel(year, quarter) {
  return `${year} Q${quarter}`;
}

/** "2026 Q4" from a game's completed year/quarter, else "". */
export function completionPeriod(game) {
  const year = Number(game && game.completedYear);
  const quarter = Number(game && game.completedQuarter);
  return year && quarter ? periodLabel(year, quarter) : "";
}

/** Lower-cased status name from the hub's string or the detail page's { name } shape ("" unset). */
export function statusName(game) {
  const raw = typeof (game && game.status) === "string" ? game.status : (game && game.status && game.status.name) || "";
  return String(raw).trim().toLowerCase();
}

/** Trim/case-insensitive status check shared by the smart rule, statusPeriod and the status rows. */
export function isStatus(game, name) {
  return statusName(game) === String(name || "").trim().toLowerCase();
}

/** "2026 Q4" when the game is Completed in a known quarter, else "". */
export function statusPeriod(game) {
  return isStatus(game, "Completed") ? completionPeriod(game) : "";
}

/** The last `count` quarters, newest first: [{ year, quarter, key: "2026-4", label }]. */
export function recentQuarters(count = 8, now = new Date()) {
  const list = [];
  let { year, quarter } = currentPeriod(now);
  for (let i = 0; i < count; i += 1) {
    list.push({
      year,
      quarter,
      key: `${year}-${quarter}`,
      label: i === 0 ? `${periodLabel(year, quarter)} · this quarter` : periodLabel(year, quarter),
    });
    quarter -= 1;
    if (quarter < 1) {
      quarter = 4;
      year -= 1;
    }
  }
  return list;
}

/** Year options for a completion-year picker: the current year down to 2015 (+ any older value). */
export function completionYearOptions(selected, span = 11, now = new Date()) {
  const current = currentPeriod(now).year;
  const years = [];
  for (let i = 0; i < span; i += 1) years.push(current - i);
  const chosen = Number(selected);
  if (chosen && !years.includes(chosen)) years.push(chosen);
  return years.sort((a, b) => b - a);
}

export const QUARTER_LABELS = ["Q1", "Q2", "Q3", "Q4"];

/** Any 4-digit completion year a user types themselves (pickers offer recent years + Custom year…). */
export function validCompletionYear(value) {
  const year = Number(value);
  return Number.isInteger(year) && year >= 1900 && year <= 2100;
}
