/** Pure run helpers (unit-tested without React) plus the browser image probe. */

const WINDOWS_EXE = /\.exe$/i;
const LINUX_BINARY = /\.(sh|appimage|bin|run|elf)$/i;
const GENERIC_SUBDIR = /^(bin|binaries|win64|win32|x64|x86|64|32|build)$/i;

/** Helpers for the How-to-run cards; imageLoads touches the browser Image API. */
export function imageLoads(url, timeoutMs = 7000) {
  return new Promise(resolve => {
    if (typeof Image === "undefined") { resolve(true); return; }
    const img = new Image();
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => {
      img.removeAttribute("src");
      finish(false);
    }, timeoutMs);
    img.referrerPolicy = "no-referrer";
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;
  });
}

/** Prefixes worth offering as a data copy source: real saves/settings, or not inspected yet. */
export function offerableDataHomes(candidates) {
  return (Array.isArray(candidates) ? candidates : []).filter(
    candidate => candidate && (candidate.hasData || candidate.checked !== true)
  );
}

/**
 * Installation folder for an executable: its parent, stepping out of generic
 * sub-folders (bin/, Binaries/Win64/, …) so Game/Binaries/Win64/game.exe → Game/.
 */
export function deriveInstallDir(exePath) {
  const parts = String(exePath || "").replace(/\\/g, "/").split("/");
  if (parts.length < 2) return "";
  parts.pop();
  let levels = 0;
  while (parts.length > 1 && GENERIC_SUBDIR.test(parts[parts.length - 1]) && levels < 3) {
    parts.pop();
    levels += 1;
  }
  const dir = parts.join("/");
  return dir === "" ? "/" : dir;
}

/** Canonical Steam launch link (what the launch plan validates: ^steam://rungameid/\d{1,12}$). */
export const STEAM_LINK = /^steam:\/\/rungameid\/\d{1,12}$/i;

/**
 * Steam link from what a person might type: a bare app id ("291550"), a store URL
 * (https://store.steampowered.com/app/291550/…) or a steam:// link. Anything else is returned trimmed.
 */
export function normalizeSteamTarget(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{1,12}$/.test(raw)) return `steam://rungameid/${raw}`;
  if (STEAM_LINK.test(raw)) return raw.toLowerCase();
  const url = /(?:store\.steampowered\.com|steamcommunity\.com)\/app\/(\d{1,12})/i.exec(raw);
  if (url) return `steam://rungameid/${url[1]}`;
  return raw;
}

/**
 * Is this launch target ready to start the game? `probe` is the file check for the executable
 * ({ exists, isFile, executable }) — runners that do not spawn a local file (steam, command) ignore it.
 * returns { ok, state: "empty" | "checking" | "ok" | "error", message }
 */
export function validateRunTarget(run, probe) {
  const value = run || {};
  const runner = value.runner || "native";
  const target = String(value.executable || "").trim();
  if (!target) return { ok: false, state: "empty", message: "" };
  if (runner === "command") return { ok: true, state: "ok", message: "Command ready" };
  if (runner === "emulator") return { ok: true, state: "ok", message: "Emulator ready" };
  if (runner === "steam") {
    // a bare app id, a store URL or a steam link all count — normalizeSteamTarget turns them into the link shape
    if (STEAM_LINK.test(normalizeSteamTarget(target))) return { ok: true, state: "ok", message: "Steam link ready" };
    return { ok: false, state: "error", message: "Use a steam link like steam://rungameid/291550 (or just the app id)" };
  }
  if (!probe) return { ok: false, state: "checking", message: "Checking the file…" };
  if (!probe.exists) return { ok: false, state: "error", message: "File not found — check the path or browse for it" };
  if (!probe.isFile) return { ok: false, state: "error", message: "That path is a folder — pick the executable inside it" };
  if (runner === "native" && probe.executable === false)
    return { ok: false, state: "error", message: "This file is not executable — chmod +x it or pick the launch script" };
  return { ok: true, state: "ok", message: runner === "proton" ? "Game executable found" : "Executable found" };
}

/** Guess the launch method from the file the user pointed at. Only flips between Native and Proton. */
export function inferRunner(exePath) {
  const value = String(exePath || "").trim();
  if (!value) return "";
  if (WINDOWS_EXE.test(value)) return "proton";
  if (LINUX_BINARY.test(value)) return "native";
  return "";
}

export function sourceLauncherLabel(sourcePath, candidates = [], fallbackLabel = "Another folder") {
  const p = String(sourcePath || "");
  if (!p) return "";
  if (Array.isArray(candidates)) {
    const hit = candidates.find(c => c && c.path === p);
    if (hit && hit.launcher) return hit.launcher;
  }
  const lower = p.toLowerCase();
  if (lower.includes(".ascendara")) return "Ascendara";
  if (lower.includes("lutris")) return "Lutris";
  if (lower.includes("heroic")) return "Heroic";
  if (lower.includes("compatdata")) return "Steam";
  return fallbackLabel;
}
