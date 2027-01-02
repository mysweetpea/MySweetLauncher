// Shared conditional colour tones for detail-page statistics (numbers, %s, bars, times).
// Pure string tokens mapped to .stat-good / .stat-info / .stat-mid / .stat-bad / .stat-muted
// and .bar-good / ... for progress fills in shell.css.

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function progressTone(pct) {
  const v = toFiniteNumber(pct);
  if (v === null || v <= 0) return "muted";
  if (v < 25) return "info";
  if (v < 75) return "mid";
  return "good";
}

export function scoreTone(pct) {
  const v = toFiniteNumber(pct);
  if (v === null) return "muted";
  if (v >= 75) return "good";
  if (v >= 40) return "mid";
  return "bad";
}

export function playtimeTone(seconds) {
  const v = toFiniteNumber(seconds);
  return v !== null && v > 0 ? "info" : "muted";
}

export function presenceTone(value, tone = "info") {
  const v = toFiniteNumber(value);
  return v !== null && v > 0 ? tone : "muted";
}

export function hltbPlayTone(playedSeconds, mainHours) {
  const s = toFiniteNumber(playedSeconds) || 0;
  const m = (toFiniteNumber(mainHours) || 0) * 3600;
  if (s <= 0) return "muted";
  if (m <= 0) return "info";
  const ratio = s / m;
  if (ratio >= 1) return "good";
  if (ratio >= 0.5) return "mid";
  return "info";
}

export function sessionDurationTone(seconds) {
  const s = toFiniteNumber(seconds) || 0;
  if (s >= 3600) return "good";
  if (s >= 900) return "info";
  return "muted";
}
