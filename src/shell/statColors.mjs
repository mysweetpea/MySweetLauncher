// Shared conditional colour tones for detail-page statistics (numbers, %s, bars, times).
// Pure string tokens mapped to .stat-good / .stat-info / .stat-mid / .stat-bad / .stat-muted
// and .bar-good / ... for progress fills in shell.css.

export function progressTone(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return "muted";
  const v = Number(pct);
  if (v <= 0) return "muted";
  if (v < 25) return "info";
  if (v < 75) return "mid";
  return "good";
}

export function scoreTone(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return "muted";
  const v = Number(pct);
  if (v >= 75) return "good";
  if (v >= 40) return "mid";
  return "bad";
}

export function playtimeTone(seconds) {
  return Number(seconds) > 0 ? "info" : "muted";
}

export function hltbPlayTone(playedSeconds, mainHours) {
  const s = Number(playedSeconds) || 0;
  const m = (Number(mainHours) || 0) * 3600;
  if (s <= 0) return "muted";
  if (m <= 0) return "info";
  const ratio = s / m;
  if (ratio >= 1) return "good";
  if (ratio >= 0.5) return "mid";
  return "info";
}

export function sessionDurationTone(seconds) {
  const s = Number(seconds) || 0;
  if (s >= 3600) return "good";
  if (s >= 900) return "info";
  return "muted";
}
