/**
 * Hyprland global-shortcut bridge for the launcher overlay.
 *
 * Electron's `globalShortcut` on Wayland goes through the XDG GlobalShortcuts portal. On
 * Hyprland the portal (xdg-desktop-portal-hyprland) registers the shortcut with the compositor
 * but never binds a key chord to it — Hyprland's binds only come from the Hyprland config, so
 * `globalShortcut.register()` reports success while the chord does nothing once the launcher
 * window loses focus (a game is focused). The portal identity also has to resolve to an
 * installed .desktop file, which a dev run does not have.
 *
 * So on Hyprland we bind the chord ourselves with `hyprctl eval 'hl.bind(...)'`: the dispatcher
 * runs a shell append on the overlay trigger file (the overlay host watches it and toggles the
 * menu), marked `dont_inhibit` so shortcuts a game inhibits do not block it. Hyprland drops
 * runtime binds when its config reloads, so the host re-asserts the bind when it disappears.
 */
const { execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const HYPRCTL_TIMEOUT_MS = 3000;
// `hyprctl` lives in /usr/sbin on most distros, which is not on the PATH a desktop launcher
// inherits. Try PATH first (keeps the stub binary used by tests), then the usual sbin dirs.
const HYPRCTL_FALLBACKS = ["/usr/sbin/hyprctl", "/usr/bin/hyprctl", "/usr/local/bin/hyprctl", "/usr/local/sbin/hyprctl"];

// Hyprland modifier bits (see src/keybinds/Resolver.cpp): SHIFT 1, CTRL 4, ALT 8, SUPER 64.
const MOD_BITS = { SHIFT: 1, CTRL: 4, ALT: 8, SUPER: 64 };
const MOD_ALIASES = {
  commandorcontrol: "CTRL",
  cmdorctrl: "CTRL",
  control: "CTRL",
  ctrl: "CTRL",
  alt: "ALT",
  option: "ALT",
  shift: "SHIFT",
  meta: "SUPER",
  super: "SUPER",
  win: "SUPER",
  command: "SUPER",
  cmd: "SUPER",
};
const MOD_ORDER = ["CTRL", "ALT", "SHIFT", "SUPER"];

// Accelerator key names → XKB keysym names (Hyprland resolves them case-insensitively).
const KEY_NAMES = {
  space: "space",
  tab: "Tab",
  enter: "Return",
  return: "Return",
  escape: "Escape",
  esc: "Escape",
  backspace: "BackSpace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "Prior",
  pagedown: "Next",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  plus: "plus",
};
const PUNCTUATION = {
  "-": "minus",
  "=": "equal",
  ",": "comma",
  ".": "period",
  "/": "slash",
  ";": "semicolon",
  "'": "apostrophe",
  "`": "grave",
  "[": "bracketleft",
  "]": "bracketright",
  "\\": "backslash",
};

// A packaged/desktop-launched app can miss HYPRLAND_INSTANCE_SIGNATURE even in a Hyprland session.
// Find the live instance socket under XDG_RUNTIME_DIR/hypr when the env var is absent.
function findHyprlandSignature(runtimeDir) {
  if (!runtimeDir) return "";
  const base = path.join(runtimeDir, "hypr");
  try {
    const candidates = fs
      .readdirSync(base, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => {
        const dir = path.join(base, entry.name);
        try {
          const stat = fs.statSync(path.join(dir, ".socket.sock"));
          return stat.isSocket() ? { name: entry.name, mtime: stat.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime);
    return candidates[0] ? candidates[0].name : "";
  } catch {
    return "";
  }
}

function hyprlandSession(env = process.env) {
  if (process.platform !== "linux" || !env) return null;
  const runtime = env.XDG_RUNTIME_DIR;
  if (!runtime) return null;
  const signature = String(env.HYPRLAND_INSTANCE_SIGNATURE || "").trim() || findHyprlandSignature(runtime);
  if (!signature) return null;
  return { HYPRLAND_INSTANCE_SIGNATURE: signature, XDG_RUNTIME_DIR: runtime };
}

/** True when this process runs under a Hyprland session (env or live runtime socket). */
function available(env = process.env) {
  return Boolean(hyprlandSession(env));
}

function hyprctlEnv() {
  const session = hyprlandSession(process.env);
  return session ? { ...process.env, ...session } : process.env;
}

function hyprKeyName(token) {
  const raw = String(token || "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (KEY_NAMES[lower]) return KEY_NAMES[lower];
  if (/^f([1-9]|1\d|2[0-4])$/i.test(raw)) return raw.toUpperCase();
  if (/^[a-z0-9]$/i.test(raw)) return raw.toUpperCase();
  if (PUNCTUATION[raw]) return PUNCTUATION[raw];
  return "";
}

/** "CommandOrControl+Alt+O" → "CTRL + ALT + O" (the chord syntax `hl.bind` parses), or null. */
function toHyprChord(accelerator) {
  const tokens = String(accelerator || "")
    .split("+")
    .map(token => token.trim())
    .filter(Boolean);
  const mods = new Set();
  let key = "";
  for (const token of tokens) {
    const mod = MOD_ALIASES[token.toLowerCase()];
    if (mod) {
      mods.add(mod);
      continue;
    }
    if (key) return null; // a second non-modifier token is not a chord we can honour
    key = hyprKeyName(token);
    if (!key) return null; // an unknown key name would otherwise bind a chord nobody asked for
  }
  if (!key) return null;
  if (mods.size === 0 && !/^F\d{1,2}$/.test(key)) return null; // a bare typing key would be swallowed
  const parts = MOD_ORDER.filter(mod => mods.has(mod));
  parts.push(key);
  return parts.join(" + ");
}

/** Parsed chord → { modmask, key } (key lowercased) or null. Mirrors `hl.bind`'s key parsing. */
function parseChord(chord) {
  const tokens = String(chord || "")
    .split("+")
    .map(token => token.trim())
    .filter(Boolean);
  if (!tokens.length) return null;
  const key = tokens[tokens.length - 1].toLowerCase();
  let modmask = 0;
  for (const token of tokens.slice(0, -1)) {
    const upper = token.toUpperCase();
    const bit = MOD_BITS[upper];
    if (!bit) return null;
    modmask |= bit;
  }
  return { modmask, key };
}

/** Does any `hyprctl -j binds` entry already occupy this chord? */
function chordTaken(chord, binds) {
  const wanted = parseChord(chord);
  if (!wanted || !Array.isArray(binds)) return false;
  return binds.some(bind => Number(bind.modmask) === wanted.modmask && String(bind.key || "").toLowerCase() === wanted.key);
}

function luaString(value) {
  return JSON.stringify(String(value));
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** The shell command the Hyprland bind runs: one byte appended to the overlay trigger file. */
function triggerCommand(triggerFile) {
  return `printf x >> ${shellQuote(triggerFile)}`;
}

function bindScript(chord, command) {
  return `hl.bind(${luaString(chord)}, hl.dsp.exec_cmd(${luaString(command)}), { dont_inhibit = true })`;
}

function unbindScript(chord) {
  return `hl.unbind(${luaString(chord)})`;
}

function hyprctlCandidates() {
  return ["hyprctl", ...HYPRCTL_FALLBACKS];
}

function runHyprctl(args, exec = execFileSync) {
  for (const bin of hyprctlCandidates()) {
    try {
      return exec(bin, args, {
        encoding: "utf8",
        timeout: HYPRCTL_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
        env: hyprctlEnv(),
      });
    } catch (error) {
      // Only a missing/unexecutable binary is worth trying a different path for; a timeout or
      // Hyprland error means the compositor answered badly and is handled by the caller's retry.
      if (error && (error.code === "ENOENT" || error.code === "EACCES")) continue;
      return null;
    }
  }
  return null;
}

function parseBinds(out) {
  if (typeof out !== "string") return null;
  try {
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function evalVerdict(out) {
  if (typeof out !== "string") return { ok: false, error: "Hyprland is not responding" };
  if (out.trim() !== "ok") return { ok: false, error: out.trim() || "Hyprland rejected the shortcut" };
  return { ok: true, error: "" };
}

/** Current Hyprland binds from `hyprctl -j binds`, or null when Hyprland is not reachable. */
function readBinds(exec = execFileSync) {
  return parseBinds(runHyprctl(["-j", "binds"], exec));
}

function evalLua(script, exec = execFileSync) {
  return evalVerdict(runHyprctl(["eval", script], exec));
}

function install(chord, command, exec = execFileSync) {
  return evalLua(bindScript(chord, command), exec);
}

function remove(chord, exec = execFileSync) {
  if (!chord) return { ok: true, error: "" };
  return evalLua(unbindScript(chord), exec);
}

// Async twins for the periodic re-assert timer: a compositor that stalls must not block the
// Electron main loop for the 3 s timeout. (The synchronous calls stay on the user-action path:
// the settings change and startup already wait on the state they produce.)
function runHyprctlAsync(args, exec = execFile) {
  const candidates = hyprctlCandidates();
  return new Promise(resolve => {
    let index = 0;
    const attempt = () => {
      if (index >= candidates.length) {
        resolve(null);
        return;
      }
      const bin = candidates[index++];
      try {
        exec(
          bin,
          args,
          { encoding: "utf8", timeout: HYPRCTL_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"], env: hyprctlEnv() },
          (error, stdout) => {
            if (!error) {
              resolve(stdout);
              return;
            }
            if (error.code === "ENOENT" || error.code === "EACCES") {
              attempt();
              return;
            }
            resolve(null);
          }
        );
      } catch {
        attempt();
      }
    };
    attempt();
  });
}

async function readBindsAsync(exec = execFile) {
  return parseBinds(await runHyprctlAsync(["-j", "binds"], exec));
}

async function evalLuaAsync(script, exec = execFile) {
  return evalVerdict(await runHyprctlAsync(["eval", script], exec));
}

function installAsync(chord, command, exec = execFile) {
  return evalLuaAsync(bindScript(chord, command), exec);
}

async function removeAsync(chord, exec = execFile) {
  if (!chord) return { ok: true, error: "" };
  return evalLuaAsync(unbindScript(chord), exec);
}

module.exports = {
  available,
  toHyprChord,
  parseChord,
  chordTaken,
  triggerCommand,
  bindScript,
  unbindScript,
  readBinds,
  install,
  remove,
  runHyprctlAsync,
  readBindsAsync,
  installAsync,
  removeAsync,
  evalLuaAsync,
};
