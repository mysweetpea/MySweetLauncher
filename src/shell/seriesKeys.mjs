/**
 * Series name matching for the Edit game picker. Existing series rows imported from different
 * sources can differ only by case, accents or apostrophe style ("Assassin's Creed" vs
 * "Assassin’s Creed"); the picker snaps typed text to the existing row so the detail page's
 * "Same series" related row keeps matching.
 */

/** Normalize a series name for matching: accents, case and punctuation ignored. */
export function seriesKey(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['\u2018\u2019\u02bc`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/** The existing series option whose name normalizes to the typed text (null when none). */
export function matchSeries(options, text) {
  const key = seriesKey(text);
  if (!key) return null;
  const matches = (options || []).filter(option => option && option.name && seriesKey(option.name) === key);
  if (!matches.length) return null;
  // spelling twins: prefer the one the dropdown shows (most games), not whichever sorts first
  return matches.reduce((best, option) => (Number(option.games || 0) > Number(best.games || 0) ? option : best));
}
