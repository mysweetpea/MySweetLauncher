/** Playtime formatting shared by the shell pages and the correction dialog. */

/** Split seconds into whole hours + minutes, carrying a rounded 60 minutes into the hour. */
export function splitPlaytime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  let hours = Math.floor(total / 3600);
  let minutes = Math.round((total % 3600) / 60);
  if (minutes === 60) {
    hours += 1;
    minutes = 0;
  }
  return { hours, minutes };
}

export function formatPlaytime(seconds) {
  if (!seconds) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const { hours, minutes } = splitPlaytime(seconds);
  const h = hours.toLocaleString("en-US"); // 2,714h reads faster than 2714h; same pinning as the rest of the shell
  if (hours && minutes) return `${h}h ${minutes}m`;
  if (hours) return `${h}h`;
  return `${minutes}m`;
}

/** Play time for display: recorded seconds, "<1 min" when a launch has no seconds yet, else "". */
export function playtimeLabel(game) {
  const seconds = Number(game && game.playtimeSeconds) || 0;
  if (seconds > 0) return formatPlaytime(seconds);
  return game && game.lastPlayedAt ? "<1 min" : "";
}

/** Strictly parse hours/minutes form inputs: whole numbers, minutes 0-59. Returns seconds or null. */
export function parseDurationInput(hoursRaw, minutesRaw, { allowZero = true } = {}) {
  const h = String(hoursRaw ?? "").trim() === "" ? 0 : Number(hoursRaw);
  const m = String(minutesRaw ?? "").trim() === "" ? 0 : Number(minutesRaw);
  if (!Number.isInteger(h) || h < 0 || !Number.isInteger(m) || m < 0 || m > 59) return null;
  const total = h * 3600 + m * 60;
  return !allowZero && total < 60 ? null : total;
}
