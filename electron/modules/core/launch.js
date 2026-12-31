/**
 * Launch core — no Electron imports, unit-testable.
 * buildLaunchPlan is normally read-only, except for Proton OnlineFix games where it prepares
 * Steam files in the game prefix and normalizes dlllist.txt next to the game exe.
 *
 * buildLaunchPlan(game, options) turns a library game + its launch_configs row
 * into a concrete spawn plan for one of:
 *   native   — run the executable directly
 *   command  — run a shell command line through /bin/sh -c
 *   proton   — GE-Proton / Proton-CachyOS via umu-run (PROTONPATH + WINEPREFIX)
 *   wine     — system wine with WINEPREFIX
 * (steam / emulator are honest "not supported yet" errors for now)
 *
 * Session helpers keep play_sessions / games totals consistent:
 *   openSession → heartbeatSession (seconds while running, ended_at stays NULL)
 *   → finishSession (closes row + adds playtime, play count, last played)
 * A crashed session stays ended_at IS NULL and is settled by recoverOpenSessions()
 * on the next start (seconds = last heartbeat).
 */

const fs = require("fs");
const { resolveWinePrefix, activeOwnPrefixRoot, driveCsOf } = require("./prefixPaths");
const { detectEmulator, SPACEWAR_APPID } = require("./achievements");
const { scanModLoaderOverrides, mergeDllOverrides } = require("../compat/onlinefix-parser");
const os = require("os");
const path = require("path");

function launchError(message) {
  const error = new Error(message);
  error.code = "MSP_LAUNCH";
  return error;
}

/** Shell-like argument splitting: supports '…', "…" and backslash escapes. */
function splitArgs(input) {
  if (typeof input !== "string") return [];
  const args = [];
  let current = "";
  let quote = null;
  let started = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === '"' || next === "\\") {
          current += next;
          i++;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (ch === "\\" && i + 1 < input.length) {
      current += input[i + 1];
      i++;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        args.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (quote) throw launchError("Arguments have an unclosed quote");
  if (started) args.push(current);
  return args;
}

function expandHome(value, homedir) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed === "~") return homedir;
  if (trimmed.startsWith("~/")) return path.join(homedir, trimmed.slice(2));
  return trimmed;
}

function isExecutableFile(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Steam launch target → steam://rungameid/<id> (bare app id, store/community URL or a link, any case). */
function normalizeSteamUri(raw) {
  const value = String(raw || "").trim();
  if (/^\d{1,12}$/.test(value)) return `steam://rungameid/${value}`;
  if (/^steam:\/\/rungameid\/\d{1,12}$/i.test(value)) return value.toLowerCase();
  const url = /(?:store\.steampowered\.com|steamcommunity\.com)\/app\/(\d{1,12})/i.exec(value);
  if (url) return `steam://rungameid/${url[1]}`;
  return value;
}

/**
 * Resolve a launch config's working dir and executable the way buildLaunchPlan does
 * (expandHome → resolve against homedir). With requireExePath the result is only a real file path:
 * shell command lines (command runner) are skipped and a bare file name needs a working dir — it
 * never resolves against the home folder. A relative path that carries a directory part still
 * resolves against the home folder, like buildLaunchPlan.
 */
function resolveLaunchDirs(config = {}, { homedir = os.homedir(), requireExePath = false } = {}) {
  const workInput = expandHome(String(config.workingDir || config.installDir || ""), homedir);
  const workDir = workInput ? path.resolve(homedir, workInput) : "";
  const exeRaw = expandHome(String(config.executable || ""), homedir);
  let exePath = "";
  if (exeRaw) {
    const hasDir = /[\\/]/.test(exeRaw);
    const resolvable = !requireExePath || ((workDir || hasDir) && config.runner !== "command");
    if (resolvable) exePath = path.resolve(workDir || homedir, exeRaw);
  }
  return { workDir, exePath, exeDir: exePath ? path.dirname(exePath) : "" };
}

/**
 * Emulator detection roots shared by the watcher plan and the Goldberg card: the working dir when
 * it exists (else the exe dir), plus the exe dir when it differs (emulator markers can sit beside
 * the exe even when the launch working dir is elsewhere). One helper so card and watcher agree.
 */
function emulatorScanRoots({ workDir = "", exeDir = "" } = {}) {
  const appDir = workDir && fs.existsSync(workDir) ? workDir : exeDir;
  const { isInsideDir } = require("./prefixPaths");
  const extraDirs =
    exeDir && appDir && fs.existsSync(exeDir) && isInsideDir(appDir, exeDir, { allowSame: false }) ? [exeDir] : [];
  return { appDir, extraDirs };
}

/**
 * File facts for the "how to run" target check (path as typed → resolved, exists, is a file, runs).
 * Relative paths resolve the same way buildLaunchPlan resolves them: against `cwd` (the install dir),
 * else the home folder — never the Electron process cwd.
 */
function probeTarget(file, { homedir = os.homedir(), cwd = "" } = {}) {
  const raw = typeof file === "string" ? file.trim() : "";
  if (!raw) return { path: "", exists: false, isFile: false, executable: false };
  const expanded = expandHome(raw, homedir);
  const baseRaw = cwd ? expandHome(String(cwd), homedir) : "";
  const base = baseRaw ? path.resolve(homedir, baseRaw) : homedir;
  const resolved = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(base, expanded);
  let stat = null;
  try {
    stat = fs.statSync(resolved);
  } catch {
    stat = null;
  }
  const fileHere = Boolean(stat && stat.isFile());
  return { path: resolved, exists: Boolean(stat), isFile: fileHere, executable: fileHere && isExecutableFile(resolved) };
}

function findOnPath(bin, pathVar) {
  if (!bin) return null;
  if (bin.includes("/")) return isExecutableFile(bin) ? bin : null;
  for (const dir of String(pathVar || "").split(":")) {
    if (!dir) continue;
    const candidate = path.join(dir, bin);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function toWindowsPath(linuxPath) {
  return "Z:" + linuxPath.replace(/\//g, "\\");
}

function geVersion(name) {
  const match = /^GE-Proton(\d+)-(\d+)/i.exec(name);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/**
 * Every installed Proton build, best first: newest GE-Proton, then CachyOS Proton,
 * then any other directory with an executable `proton` script.
 */
function collectProtonBuilds({ homedir = os.homedir(), extraRoots = [], includeSystem = true, env = process.env } = {}) {
  const roots = [
    ...extraRoots,
    ...steamInstallRoots(homedir, env).map(root => path.join(root, "compatibilitytools.d")),
    ...(includeSystem ? ["/usr/share/steam/compatibilitytools.d", "/usr/lib/steam/compatibilitytools.d"] : []),
    path.join(homedir, ".ascendara/runners"),
    path.join(homedir, ".local/share/Steam/steamapps/common"),
  ];
  const ge = [];
  const cachy = [];
  const others = [];
  const seen = new Set();

  for (const root of roots) {
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(root, entry.name);
      let real;
      try {
        real = fs.realpathSync(full);
      } catch {
        real = full;
      }
      if (seen.has(real)) continue;
      if (!isExecutableFile(path.join(full, "proton"))) continue;
      seen.add(real);
      const version = geVersion(entry.name);
      if (version) ge.push({ name: entry.name, path: full, version });
      else if (/cachy/i.test(entry.name)) cachy.push({ name: entry.name, path: full });
      else others.push({ name: entry.name, path: full });
    }
  }
  ge.sort((a, b) => b.version[0] - a.version[0] || b.version[1] - a.version[1]);
  cachy.sort((a, b) => a.name.localeCompare(b.name));
  others.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
  return [
    ...ge.map(item => ({ name: item.name, path: item.path, family: "ge" })),
    ...cachy.map(item => ({ name: item.name, path: item.path, family: "cachy" })),
    ...others.map(item => ({ name: item.name, path: item.path, family: "other" })),
  ];
}

/** Newest installed Proton build (GE-Proton preferred), or null. */
function detectProtonDir(options = {}) {
  const builds = collectProtonBuilds(options);
  return builds.length ? builds[0].path : null;
}

function envStrings(env) {
  const out = {};
  if (env && typeof env === "object") {
    for (const [key, value] of Object.entries(env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      out[key] = String(value);
    }
  }
  return out;
}

/** Host Steam is running (native or Flatpak) — OnlineFix needs it signed in before the game starts. */
function steamIsRunning(homedir, procDir = "/proc") {
  if (process.platform !== "linux") return true;
  let procReadable = false;
  try {
    for (const name of fs.readdirSync(procDir)) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const comm = fs.readFileSync(path.join(procDir, name, "comm"), "utf8").trim().toLowerCase();
        if (comm === "steam" || comm === "steamwebhelper") return true;
      } catch {}
    }
    procReadable = true;
  } catch {}
  if (!procReadable) return true; // cannot inspect processes — never block a launch on an inconclusive check
  if (homedir) {
    for (const pidFile of [
      path.join(homedir, ".local/share/Steam/steam.pid"),
      path.join(homedir, ".steam/steam/steam.pid"),
      path.join(homedir, ".steam/steam.pid"),
    ]) {
      try {
        const pid = Number(String(fs.readFileSync(pidFile, "utf8")).trim());
        if (!(pid > 0)) continue;
        const pidPath = path.join(procDir, String(pid));
        const comm = fs.readFileSync(path.join(pidPath, "comm"), "utf8").trim().toLowerCase();
        const cmdline = fs.readFileSync(path.join(pidPath, "cmdline"), "utf8").toLowerCase();
        if (comm.includes("steam") || cmdline.includes("steam")) return true;
      } catch {}
    }
  }
  return false;
}

function steamInstallRoots(homedir, env = {}) {
  const dataHome = env.XDG_DATA_HOME || path.join(homedir, ".local/share");
  return [
    ...new Set([
      path.join(homedir, ".local/share/Steam"),
      path.join(dataHome, "Steam"),
      path.join(homedir, ".steam/steam"),
      path.join(homedir, ".steam/root"),
      path.join(homedir, ".var/app/com.valvesoftware.Steam/.local/share/Steam"),
      path.join(homedir, ".var/app/com.valvesoftware.Steam/.steam/steam"),
    ]),
  ];
}

/** Steam installation folder that holds the 64-bit Steam client DLLs Proton copies into game prefixes. */
function findHostSteamRoot(homedir, env) {
  const candidates = [env.STEAM_COMPAT_CLIENT_INSTALL_PATH, ...steamInstallRoots(homedir, env)].filter(Boolean);
  const present = (root, name) => isFile(path.join(root, name)) || isFile(path.join(root, "legacycompat", name));
  for (const root of candidates) {
    if (present(root, "steamclient64.dll") && present(root, "GameOverlayRenderer64.dll")) return root;
  }
  return null;
}

/** Cheap pre-check so ordinary Proton launches do not walk the whole game tree looking for emulator files. */
function hasOnlineFixMarkers(dirs) {
  const markers = new Set(["onlinefix.ini", "onlinefix64.dll", "onlinefix32.dll", "dlllist.txt", "winmm.dll"]);
  for (const dir of dirs) {
    if (!dir) continue;
    try {
      if (fs.readdirSync(dir).some(entry => markers.has(entry.toLowerCase()))) return true;
    } catch {}
  }
  return false;
}

/** The game's dlllist.txt: next to the exe first (Unreal games keep winmm there), then the install folder. */
function dllListPath(exeDir, gameDir) {
  for (const dir of [exeDir, gameDir]) {
    if (!dir) continue;
    try {
      const name = fs.readdirSync(dir).find(entry => entry.toLowerCase() === "dlllist.txt");
      if (name) return path.join(dir, name);
    } catch {}
  }
  return "";
}

/** Strong OnlineFix/SteamFix/FreeTP/Photon markers in the exe or install folder, plus any embedded RealAppId. */
function detectOnlineFixMarkers(gameDir, exeDir) {
  let detected = false;
  let appid = "";
  const pickAppId = text => {
    for (const match of text.matchAll(/^\s*(?:RealAppId|AppId)\s*=\s*"?([0-9]{2,10})"?/gim)) {
      if (match[1] !== SPACEWAR_APPID) return match[1];
    }
    return "";
  };
  for (const dir of new Set([exeDir, gameDir].filter(Boolean))) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (/^(onlinefix|steamfix)\.ini$/.test(lower)) {
        detected = true;
        if (!appid) {
          try {
            appid = pickAppId(fs.readFileSync(path.join(dir, entry.name), "utf8").replace(/^\uFEFF/, ""));
          } catch {}
        }
      } else if (
        /^onlinefix(?:32|64)?\.dll$/.test(lower) ||
        /^onlinefix\.json$/.test(lower) ||
        /^launch_data\.of/.test(lower) ||
        /^epicfix.*\.dll$/.test(lower)
      ) {
        detected = true;
      } else if (lower === "dlllist.txt") {
        try {
          if (/onlinefix(?:32|64)?\.dll/i.test(fs.readFileSync(path.join(dir, entry.name), "utf8"))) detected = true;
        } catch {}
      }
    }
  }
  return { detected, appid };
}

/** True for a 32-bit PE executable (i386 machine type). */
function is32BitExe(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const dos = Buffer.alloc(64);
    if (fs.readSync(fd, dos, 0, 64, 0) < 64 || dos.toString("latin1", 0, 2) !== "MZ") return false;
    const header = Buffer.alloc(6);
    if (fs.readSync(fd, header, 0, 6, dos.readUInt32LE(0x3c)) < 6) return false;
    if (header.toString("latin1", 0, 4) !== "PE\0\0") return false;
    return header.readUInt16LE(4) === 0x14c;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

/**
 * OnlineFix (winmm.dll + dlllist.txt) breaks under Proton unless the game runs as a Steam game:
 * Proton must keep its Steam bridge enabled, the prefix needs Steam's client DLLs, and winmm's
 * list loader must not see a trailing empty line. Does all three in place and returns the env
 * additions for the Proton launch plan (or null for non-OnlineFix games).
 */
function onlineFixSteamCompat({ gameDir, exeDir, exePath, prefix, homedir, env = {}, steamRunning }) {
  if (!gameDir || !fs.existsSync(gameDir)) return null;
  const markers = detectOnlineFixMarkers(gameDir, exeDir);
  let emu = null;
  if (markers.detected || hasOnlineFixMarkers([exeDir, gameDir])) {
    try {
      emu = detectEmulator(gameDir);
    } catch {
      emu = null; // detection must never block an ordinary launch
    }
  }
  if (!markers.detected && (!emu || emu.emulator !== "onlinefix")) return null;
  const steamRoot = findHostSteamRoot(homedir, env);
  if (!steamRoot) {
    throw launchError(
      "This game uses OnlineFix, which needs Steam installed on this PC. Install Steam, sign in, then press Play again."
    );
  }
  const running = typeof steamRunning === "boolean" ? steamRunning : steamIsRunning(homedir);
  if (!running) {
    throw launchError("Steam is not running. Open Steam and sign in, then press Play again; OnlineFix games play online through Steam.");
  }
  const listPath = dllListPath(exeDir, gameDir);
  const entries = (() => {
    if (!listPath) return [];
    try {
      return fs
        .readFileSync(listPath, "utf8")
        .replace(/^\uFEFF/, "")
        .split(/\r\n|\r|\n/)
        .map(line => line.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  })();
  if (!listPath) {
    console.warn("[msp-launch] OnlineFix: dlllist.txt not found in", exeDir || gameDir);
  } else if (entries.length) {
    const normalized = entries.join("\r\n"); // no trailing newline: winmm's loader tries to load the empty tail
    try {
      if (fs.readFileSync(listPath, "utf8") !== normalized) {
        const backup = `${listPath}.msp-bak`;
        if (!fs.existsSync(backup)) fs.copyFileSync(listPath, backup);
        fs.writeFileSync(listPath, normalized);
      }
    } catch (error) {
      console.warn("[msp-launch] OnlineFix: could not normalize", listPath, error.message);
    }
  }
  const driveC = driveCsOf(prefix)[0] || path.join(prefix, "pfx", "drive_c");
  const steamDir = path.join(driveC, "Program Files (x86)", "Steam");
  const is32Bit = (exePath && is32BitExe(exePath)) || entries.some(entry => /(?:^|[\\/])[^\\/]*32\.dll$/i.test(entry));
  try {
    fs.mkdirSync(steamDir, { recursive: true });
    const files = [
      ["steamclient64.dll", "steamclient64.dll"],
      ["steamclient.dll", "steamclient.dll"],
      ["GameOverlayRenderer64.dll", "GameOverlayRenderer64.dll"],
      ["Steam.dll", "Steam.dll"],
      ["SteamService.exe", "steam.exe"], // Proton's legacy prefix setup copies SteamService.exe under this name
    ];
    const missing = [];
    for (const [sourceName, targetName] of files) {
      const source = [path.join(steamRoot, "legacycompat", sourceName), path.join(steamRoot, sourceName)].find(isFile);
      if (!source) {
        missing.push(sourceName);
        continue;
      }
      const target = path.join(steamDir, targetName);
      const srcStat = fs.statSync(source);
      const dstStat = fs.existsSync(target) ? fs.statSync(target) : null;
      if (dstStat && dstStat.size === srcStat.size && dstStat.mtimeMs >= srcStat.mtimeMs) continue;
      fs.copyFileSync(source, target);
    }
    if (is32Bit && missing.includes("steamclient.dll")) {
      throw launchError("This 32-bit OnlineFix game needs Steam's 32-bit steamclient.dll, but it is missing from " + steamRoot + ".");
    }
    if (missing.length) {
      console.warn("[msp-launch] OnlineFix: Steam files not found in", steamRoot, missing.join(", "));
    }
  } catch (error) {
    if (error && error.code === "MSP_LAUNCH") throw error;
    throw launchError(`Could not prepare Steam files in the game’s prefix: ${error.message}`);
  }
  const appid = (emu && emu.emulator === "onlinefix" && emu.appid) || markers.appid || SPACEWAR_APPID;
  const out = {
    UMU_USE_STEAM: "1",
    SteamClientLaunch: "1",
    STEAM_COMPAT_CLIENT_INSTALL_PATH: steamRoot,
    SteamAppId: appid,
    SteamGameId: appid,
  };
  const scannedOverrides = scanModLoaderOverrides(gameDir, { extraScanDirs: exeDir ? [exeDir] : [] });
  const userOverrides = String(env.WINEDLLOVERRIDES || "");
  if (userOverrides && scannedOverrides) {
    const userFirst = new Map();
    for (const entry of userOverrides.split(";")) {
      const text = entry.trim();
      if (!text) continue;
      const key = text.split("=")[0].trim().toLowerCase();
      if (!userFirst.has(key)) userFirst.set(key, text);
    }
    const dropped = scannedOverrides
      .split(";")
      .map(entry => entry.trim())
      .filter(entry => {
        if (!entry) return false;
        const user = userFirst.get(entry.split("=")[0].trim().toLowerCase());
        return user && user.toLowerCase() !== entry.toLowerCase();
      });
    if (dropped.length) {
      console.warn("[msp-launch] OnlineFix: WINEDLLOVERRIDES keeps user entries over generated:", dropped.join(", "));
    }
  }
  const overrides = mergeDllOverrides(userOverrides, scannedOverrides);
  if (overrides) out.WINEDLLOVERRIDES = overrides;
  return out;
}

/**
 * Build the spawn plan for a game.
 *
 * options: { dataDir, homedir?, env? (for PATH/umu-run detection), protonDir?, umuRun?, winePath?, steamRunning? }
 * (steamRunning lets tests stub the host Steam process check for OnlineFix games)
 */
function buildLaunchPlan(game, options = {}) {
  if (!game || typeof game !== "object") throw launchError("Game is missing");
  const homedir = options.homedir || os.homedir();
  const dataDir = options.dataDir || path.join(homedir, ".local/share/MySweetLauncher");
  const processEnv = options.env || process.env;
  const config = game.launchConfig || {};
  let runner = config.runner || "native";
  const userArgs = splitArgs(config.args || "");
  const configEnv = envStrings(config.env);
  const exeRaw = expandHome(config.executable || "", homedir);
  // Windows executables always run through Proton — legacy "native" rows keep working
  if (runner === "native" && /\.exe$/i.test(exeRaw)) runner = "proton";
  // relative working dirs resolve against the home folder (never the Electron process cwd) — probeTarget follows
  const launchDirs = resolveLaunchDirs(
    { executable: config.executable || "", workingDir: config.workingDir || "", installDir: game.installDir || "", runner },
    { homedir }
  );
  const workDirRaw = launchDirs.workDir;
  const prefixRaw = expandHome(config.prefix || "", homedir);
  const defaultPrefix = activeOwnPrefixRoot({
    prefixesDir: path.join(dataDir, "prefixes"),
    gameId: String(game.id || "game"),
    launchConfig: config,
  });

  const requireFile = (value, label) => {
    if (!value) throw launchError(`No ${label} set in the launch options`);
    return value;
  };

  if (runner === "native") {
    const exe = requireFile(launchDirs.exePath, "executable");
    if (!isFile(exe)) throw launchError(`Executable not found: ${exe}`);
    if (!isExecutableFile(exe)) throw launchError(`Executable is not runnable (chmod +x): ${exe}`);
    return {
      runner,
      command: exe,
      args: userArgs,
      env: configEnv,
      cwd: workDirRaw && fs.existsSync(workDirRaw) ? workDirRaw : path.dirname(exe),
      prefix: null,
    };
  }

  if (runner === "command") {
    const command = requireFile(exeRaw, "command");
    if (command === "xdg-open" && !fs.existsSync(command) && !findOnPath("xdg-open", processEnv.PATH)) {
      throw launchError("xdg-open was not found — install xdg-utils to launch Epic Games titles");
    }
    const line = userArgs.length ? `${command} ${userArgs.map(a => JSON.stringify(a)).join(" ")}` : command;
    return {
      runner,
      command: "/bin/sh",
      args: ["-c", line],
      env: configEnv,
      cwd: workDirRaw && fs.existsSync(workDirRaw) ? workDirRaw : homedir,
      prefix: null,
    };
  }

  if (runner === "proton") {
    const exe = requireFile(launchDirs.exePath, "executable");
    if (!isFile(exe)) throw launchError(`Executable not found: ${exe}`);
    const umu = options.umuRun || findOnPath("umu-run", processEnv.PATH);
    if (!umu) throw launchError("umu-run was not found — install umu-launcher to use Proton");
    const protonDir =
      options.protonDir ||
      configEnv.PROTONPATH ||
      detectProtonDir({ homedir, includeSystem: options.includeSystem, env: processEnv });
    if (!protonDir) {
      throw launchError("No Proton build found — install GE-Proton or set PROTONPATH in the launch environment");
    }
    const protonScript = path.join(protonDir, "proton");
    if (!isExecutableFile(protonScript)) throw launchError(`PROTONPATH has no executable proton script: ${protonDir}`);
    // umu-run hands WINEPREFIX to Proton as STEAM_COMPAT_DATA_PATH and Proton uses <it>/pfx
    // as the Wine prefix — so the configured value stays the compatdata root here
    const prefix = prefixRaw || defaultPrefix;
    // a direct WINEPREFIX (drive_c at the root, typical for Lutris/Heroic wine prefixes) gets a
    // pfx -> . link so Proton's <prefix>/pfx lands on the existing saves instead of a new empty prefix
    try {
      if (fs.existsSync(path.join(prefix, "drive_c")) && !fs.existsSync(path.join(prefix, "pfx"))) {
        fs.symlinkSync(".", path.join(prefix, "pfx"));
      }
    } catch {
      // unwritable prefix — Proton will create its own pfx there
    }
    const gameDir = (() => {
      const install = expandHome(game.installDir || "", homedir);
      return install && fs.existsSync(install) ? install : path.dirname(exe);
    })();
    const onlineFixEnv = onlineFixSteamCompat({
      gameDir,
      exeDir: path.dirname(exe),
      exePath: exe,
      prefix,
      homedir,
      env: { ...processEnv, ...configEnv },
      steamRunning: options.steamRunning,
    });
    return {
      runner,
      command: umu,
      args: [toWindowsPath(exe), ...userArgs],
      env: {
        ...configEnv,
        ...(onlineFixEnv || {}),
        PROTONPATH: protonDir,
        GAMEID: configEnv.GAMEID || "umu-default",
        WINEPREFIX: prefix,
      },
      cwd: workDirRaw && fs.existsSync(workDirRaw) ? workDirRaw : path.dirname(exe),
      prefix,
      protonDir,
    };
  }

  if (runner === "wine") {
    const exe = requireFile(launchDirs.exePath, "executable");
    if (!isFile(exe)) throw launchError(`Executable not found: ${exe}`);
    const wine =
      options.winePath || configEnv.WINE || findOnPath("wine", processEnv.PATH) || findOnPath("wine64", processEnv.PATH);
    if (!wine) throw launchError("wine was not found — install Wine to use the Wine runner");
    // the default prefix is a compatdata root too (prefix lives in pfx/) — wine needs the pfx path
    const prefix = resolveWinePrefix(prefixRaw) || resolveWinePrefix(defaultPrefix);
    return {
      runner,
      command: wine,
      args: [exe, ...userArgs],
      env: { ...configEnv, WINEPREFIX: prefix },
      cwd: workDirRaw && fs.existsSync(workDirRaw) ? workDirRaw : path.dirname(exe),
      prefix,
    };
  }

  if (runner === "steam") {
    const raw = requireFile(exeRaw, "Steam game URL");
    // bare app id, store URL or link — all normalise to the lower-case steam://rungameid link
    const steamUri = normalizeSteamUri(raw);
    if (!/^steam:\/\/rungameid\/\d{1,12}$/.test(steamUri)) {
      throw launchError("Steam launch needs steam://rungameid/<appid> in the executable field");
    }
    const opener = findOnPath("steam", processEnv.PATH) || findOnPath("xdg-open", processEnv.PATH);
    if (!opener) throw launchError("Neither steam nor xdg-open was found to open a Steam game");
    return { runner, command: opener, args: [steamUri], env: configEnv, cwd: homedir, prefix: null };
  }
  if (runner === "emulator") {
    const emulation = options.emulation || {};
    const platformName = emulation.platformName || "this console";
    const emulatorName = emulation.emulatorName || "emulator";
    const romPath = emulation.romPath;
    if (!romPath) {
      throw launchError("No ROM file is recorded for this game — scan the ROM folder on the Emulation page");
    }
    if (!isFile(romPath)) {
      throw launchError(`ROM file is missing: ${romPath} — re-scan the ROM folder on the Emulation page`);
    }
    const profile = emulation.profile || {};
    const binary = config.executable ? expandHome(config.executable, homedir) : profile.executable || "";
    if (!binary) {
      throw launchError(
        `No emulator is set up for ${platformName} — install ${emulatorName} or set its binary on the Emulation page, then press Play again`
      );
    }
    if (!isExecutableFile(binary)) {
      throw launchError(`Emulator not found: ${binary} — fix the binary path on the Emulation page (${platformName})`);
    }
    const template = config.args ? config.args : profile.argsTemplate || "{rom}";
    const configDir = profile.configDir || "";
    const romDir = path.dirname(romPath);
    const args = splitArgs(template)
      .map(arg => arg.split("{rom}").join(romPath).split("{romdir}").join(romDir).split("{config}").join(configDir))
      .filter(arg => arg !== "");
    return {
      runner,
      command: binary,
      args,
      env: configEnv,
      cwd: workDirRaw && fs.existsSync(workDirRaw) ? workDirRaw : path.dirname(binary),
      prefix: null,
    };
  }
  throw launchError(`Unknown runner: ${runner}`);
}

// ------------------------------------------------------- process tree helpers

/**
 * Folder playtime tracking: true while any process on the system is executing a binary
 * inside `dir` (reads /proc/<pid>/exe). Used by trackingMode "folder" after the launched
 * wrapper exits, so launchers that hand off to a child process keep the session open.
 */
function winePathToUnix(arg) {
  if (typeof arg !== "string" || !arg) return null;
  const raw = arg.replace(/^"|"$/g, "");
  // \\?\unix\mnt\... is wine's literal unix-path prefix
  const unix = /^\\\\\?\\unix\\(.*)$/i.exec(raw);
  if (unix) return "/" + unix[1].replace(/\\/g, "/");
  if (!/^[A-Za-z]:[\\/]/.test(raw)) return null;
  // Proton maps Z: to the Linux root; other drive letters live inside the prefix and are skipped
  if (raw[0] !== "Z" && raw[0] !== "z") return null;
  return raw.slice(2).replace(/\\/g, "/");
}

function folderPrefix(dir) {
  let root;
  try {
    root = fs.realpathSync(dir);
  } catch {
    root = path.resolve(dir);
  }
  return root.endsWith(path.sep) ? root : root + path.sep;
}

/** True when the process `pid` executes a binary (or wine argv target) inside `prefix`. */
function pidRunsFromFolder(pid, prefix) {
  try {
    if (fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, "").startsWith(prefix)) return true;
  } catch {}
  try {
    // Scripts, AppImages and wine wrappers keep their ELF elsewhere: match command-line paths too
    const args = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    // wine/proton games keep the exe as a Z:\\... Windows path in argv (exe link is wine-preloader)
    if (args.some(arg => typeof arg === "string" && (arg.startsWith(prefix) || (winePathToUnix(arg) || "").startsWith(prefix)))) {
      return true;
    }
  } catch {}
  return false;
}

/** True when process `pid` runs from inside `dir` (focus matching for folder-tracked games). */
function pidInFolder(pid, dir) {
  if (!dir || !(Number(pid) > 0)) return false;
  return pidRunsFromFolder(String(pid), folderPrefix(dir));
}

function folderProcessRunning(dir) {
  if (!dir) return false;
  const prefix = folderPrefix(dir);
  let entries;
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return false;
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    if (pidRunsFromFolder(name, prefix)) return true;
  }
  return false;
}

/** Parse one /proc/<pid>/stat line → { pid, state, ppid } (comm may contain spaces). */
function parseProcStat(line) {
  if (typeof line !== "string") return null;
  const open = line.indexOf("(");
  const close = line.lastIndexOf(")");
  if (open < 0 || close < 0) return null;
  const pid = Number(line.slice(0, open).trim());
  const rest = line.slice(close + 2).trim().split(/\s+/);
  const ppid = Number(rest[1]);
  if (!Number.isFinite(pid) || !Number.isFinite(ppid)) return null;
  return { pid, state: rest[0], ppid };
}

/**
 * Every live descendant of rootPid from a /proc snapshot (table: array of
 * parseProcStat results), rootPid included. Needed because Proton/umu games
 * setsid() into their own process groups, so a group kill alone misses them.
 */
function collectDescendants(table, rootPid) {
  const children = new Map();
  for (const proc of table) {
    if (!children.has(proc.ppid)) children.set(proc.ppid, []);
    children.get(proc.ppid).push(proc.pid);
  }
  const out = new Set([rootPid]);
  const queue = [rootPid];
  while (queue.length) {
    const current = queue.pop();
    for (const kid of children.get(current) || []) {
      if (!out.has(kid)) {
        out.add(kid);
        queue.push(kid);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- sessions

function openSession(db, gameId, startedAtIso) {
  const info = db
    .prepare("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?, ?, NULL, 0)")
    .run(gameId, startedAtIso);
  return Number(info.lastInsertRowid);
}

function heartbeatSession(db, sessionId, startedMs, pausedMs = 0) {
  const seconds = Math.max(0, Math.floor((Date.now() - startedMs - pausedMs) / 1000));
  db.prepare("UPDATE play_sessions SET seconds = ? WHERE id = ? AND ended_at IS NULL").run(seconds, sessionId);
  return seconds;
}

/** Close a session and roll its time into the game's totals. pausedMs = time excluded by a pause. */
function finishSession(db, { sessionId, gameId, startedMs, endedMs = Date.now(), pausedMs = 0 }) {
  const seconds = Math.max(0, Math.round((endedMs - startedMs - pausedMs) / 1000));
  const endedAt = new Date(endedMs).toISOString();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE play_sessions SET ended_at = ?, seconds = ? WHERE id = ?").run(endedAt, seconds, sessionId);
    db.prepare(
      "UPDATE games SET playtime_seconds = playtime_seconds + ?, play_count = play_count + 1, last_played_at = ? WHERE id = ?"
    ).run(seconds, endedAt, gameId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { seconds, endedAt };
}

/** Remove a session that never actually started (spawn failed). */
function discardSession(db, sessionId) {
  db.prepare("DELETE FROM play_sessions WHERE id = ?").run(sessionId);
}

/**
 * Settle sessions left open by a crash / quit-mid-game (ended_at IS NULL).
 * Uses the last heartbeat `seconds` as the played time.
 */
function recoverOpenSessions(db) {
  const rows = db
    .prepare("SELECT id, game_id, started_at, seconds FROM play_sessions WHERE ended_at IS NULL")
    .all();
  for (const row of rows) {
    const startedMs = Date.parse(row.started_at);
    const seconds = Number(row.seconds) || 0;
    const base = Number.isNaN(startedMs) ? Date.now() : startedMs;
    const endedAt = new Date(base + seconds * 1000).toISOString();
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE play_sessions SET ended_at = ?, seconds = ? WHERE id = ?").run(endedAt, seconds, row.id);
      db.prepare(
        "UPDATE games SET playtime_seconds = playtime_seconds + ?, play_count = play_count + 1, last_played_at = ? WHERE id = ?"
      ).run(seconds, endedAt, row.game_id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return rows.length;
}

module.exports = {
  splitArgs,
  probeTarget,
  expandHome,
  resolveLaunchDirs,
  emulatorScanRoots,
  toWindowsPath,
  detectProtonDir,
  resolveWinePrefix,
  collectProtonBuilds,
  buildLaunchPlan,
  onlineFixSteamCompat,
  steamIsRunning,
  parseProcStat,
  collectDescendants,
  openSession,
  heartbeatSession,
  finishSession,
  discardSession,
  recoverOpenSessions,
  folderProcessRunning,
  pidInFolder,
  winePathToUnix,
};
