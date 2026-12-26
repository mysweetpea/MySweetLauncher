import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  CircleSlash,
  FileCode2,
  Folder,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Layers,
  Link as LinkIcon,
  Play,
  RefreshCw,
  Rocket,
  Save,
  Terminal,
  Wine,
} from "lucide-react";
import { deriveInstallDir, inferRunner, normalizeSteamTarget, offerableDataHomes, validateRunTarget } from "./runHelpers.mjs";
import Select from "./Select.jsx";
import { StoreLogo } from "./wizardIcons.jsx";

export const ReqTag = ({ children }) => <em className="wz-tag is-req">{children || "Required"}</em>;
export const OptTag = ({ children }) => <em className="wz-tag is-opt">{children || "Optional"}</em>;

const launchApi = () => window.electron?.msp?.launch;

function clean(error) {
  return (error?.message || String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ""
  );
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Number(bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  let digits = 2;
  if (value >= 100 || unit === 0) digits = 0;
  else if (value >= 10) digits = 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

const RUNNERS = [
  { id: "native", label: "Native", icon: Play, note: "Runs the file directly on Linux." },
  { id: "proton", label: "Proton", icon: Layers, note: "Runs Windows games through Proton." },
  { id: "steam", label: "Steam", icon: LinkIcon, note: "Opens a steam:// link." },
  { id: "command", label: "Command", icon: Terminal, note: "Runs a shell command." },
];

// Wine and Emulator are hidden from new picks (emulation lives in Library → Emulation);
// they stay visible only for games that already use them.
const LEGACY_RUNNERS = {
  wine: { id: "wine", label: "Wine", icon: Wine, note: "Runs the Windows game with system Wine." },
  emulator: { id: "emulator", label: "Emulator", icon: Gamepad2, note: "Managed on the Emulation page." },
};

const TRACKING = [
  { id: "folder", label: "Folder", hint: "Counts time while a process runs from the installation folder.", icon: Folder },
  { id: "process", label: "Process", hint: "Counts time while the launched game process is running.", icon: Activity },
  { id: "none", label: "Off", hint: "No playtime is recorded for this game.", icon: CircleSlash },
];

const EXE_LABELS = {
  proton: { label: "Game executable", placeholder: "/path/to/game.exe" },
  steam: { label: "Steam link", placeholder: "steam://rungameid/1593500" },
  command: { label: "Command", placeholder: "gamescope -- %command%" },
  emulator: { label: "Emulator", placeholder: "/usr/bin/ryujinx" },
};

/**
 * How-to-run cards shared by the Edit game dialog and the Add game wizard's "How to run" step:
 * launch method picker with auto-detection from the executable, executable + arguments,
 * installation folder (auto-filled from the executable) with size measurement and playtime
 * tracking, Proton compatibility-layer picker, and the three scripts in one disclosure.
 */
// Probe result assumed when the checker is unavailable or returns nothing: never block the step on it
const ASSUMED_OK = { exists: true, isFile: true, executable: true };

export default function RunFields({
  prefix = "gf",
  value,
  onChange,
  onTargetChange,
  onCopyData,
  onDeleteData,
  onSelectData,
  onNewData,
  requiredTarget = false,
  gameName = "",
  gameId = "",
  appid = "",
  links = "",
  active = true,
  editing = false,
  previousSource = "",
}) {
  const [sizeState, setSizeState] = useState({ loading: false, error: "" });
  const [protons, setProtons] = useState([]);
  const [probe, setProbe] = useState(null);
  const sizeTargetRef = useRef("");
  const installTouchedRef = useRef(false);
  const autoInstallRef = useRef("");
  const probeSeq = useRef(0);
  const onTargetRef = useRef(onTargetChange);
  onTargetRef.current = onTargetChange;
  const v = {
    runner: "native",
    executable: "",
    args: "",
    installDir: "",
    installSizeBytes: null,
    trackingMode: "folder",
    preLaunch: "",
    postLaunch: "",
    postExit: "",
    protonPath: "",
    prefix: null,
    prefixSource: "",
    prefixCopiedAt: "",
    ...value,
  };
  const hasScripts = Boolean(
    String(v.preLaunch || "").trim() || String(v.postLaunch || "").trim() || String(v.postExit || "").trim()
  );
  const [scriptsOpen, setScriptsOpen] = useState(hasScripts);

  useEffect(() => {
    let alive = true;
    launchApi()
      ?.protons?.()
      .then(list => {
        if (alive) setProtons(Array.isArray(list) ? list : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Check the launch target: the file itself for native/proton/wine, the link shape for steam
  useEffect(() => {
    const runner = v.runner || "native";
    const target = String(v.executable || "").trim();
    const needsFile = runner === "native" || runner === "proton" || runner === "wine";
    const seq = (probeSeq.current += 1);
    if (!needsFile || !target) {
      setProbe(null);
      return undefined;
    }
    setProbe(null);
    const timer = setTimeout(async () => {
      try {
        const probeFn = launchApi()?.checkTarget;
        if (typeof probeFn !== "function") {
          // no checker in this build — treat the target as usable instead of blocking forever
          if (seq === probeSeq.current) setProbe(ASSUMED_OK);
          return;
        }
        const result = await probeFn(target, String(v.installDir || ""));
        if (seq === probeSeq.current) setProbe(result || ASSUMED_OK);
      } catch {
        if (seq === probeSeq.current) setProbe({ exists: false, isFile: false, executable: false });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [v.runner, v.executable, v.installDir]);

  // Where the game's saves/settings live: look for the prefixes other launchers already made
  const wantsDataHome = v.runner === "proton" || v.runner === "wine";
  const [homes, setHomes] = useState({ phase: "idle", candidates: [] });
  const [homesRetry, setHomesRetry] = useState(0);
  const homesSeq = useRef(0);
  const prefixSourceRef = useRef(v.prefixSource);
  prefixSourceRef.current = v.prefixSource;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // a prefix only means something to the wine/proton runners — switching away drops the stale path
  const prefixNowRef = useRef(v.prefix);
  prefixNowRef.current = v.prefix;
  useEffect(() => {
    if (!wantsDataHome && (prefixNowRef.current || v.prefixSource)) {
      onChangeRef.current?.({ prefix: "", prefixSource: "" });
    }
  }, [wantsDataHome, v.prefix, v.prefixSource]);
  useEffect(() => {
    if (!wantsDataHome || !active) {
      homesSeq.current += 1;
      setHomes({ phase: "idle", candidates: [] });
      return undefined;
    }
    const api = window.electron?.msp?.library?.dataHomes;
    const query = {
      name: String(gameName || "").trim(),
      installDir: String(v.installDir || "").trim(),
      appid: String(appid || "").trim(),
      links: String(links || "").trim(),
      gameId: String(gameId || "").trim(),
    };
    if (typeof api !== "function" || (!query.name && !query.installDir && !query.appid)) {
      homesSeq.current += 1;
      setHomes({ phase: "done", candidates: [] });
      return undefined;
    }
    const seq = (homesSeq.current += 1);
    setHomes({ phase: "loading", candidates: [] });
    const timer = setTimeout(async () => {
      try {
        const results = await api([query]);
        if (seq !== homesSeq.current) return;
        const raw = Array.isArray(results && results[0]) ? results[0] : [];
        const candidates = offerableDataHomes(raw);
        // if a re-lookup actually inspected the picked source and found it empty, drop the
        // hidden copy source; a path that merely fell out of this query (e.g. the name was
        // edited) is left alone
        const chosen = prefixSourceRef.current;
        const retired =
          chosen && raw.some(candidate => candidate && candidate.path === chosen && candidate.checked === true && !candidate.hasData);
        if (!editingRef.current && retired) {
          onChangeRef.current?.({ prefix: "", prefixSource: "" });
        }
        setHomes({ phase: "done", candidates });
      } catch {
        // a failed lookup is not "no saves" — show the failure instead of silently starting fresh
        if (seq === homesSeq.current) setHomes({ phase: "error", candidates: [] });
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [wantsDataHome, active, gameName, v.installDir, appid, links, gameId, homesRetry]);

  // nothing to ask about → settle on a fresh prefix; remember it was automatic so newly found
  // saves (e.g. once installDir is filled in) can ask again instead of silently skipping them
  const autoFreshRef = useRef(false);
  useEffect(() => {
    if (homes.phase === "done" && homes.candidates.length === 0 && v.prefix === null && !v.prefixSource) {
      autoFreshRef.current = true;
      onChangeRef.current?.({ prefix: "", prefixSource: "" });
    }
  }, [homes, v.prefix, v.prefixSource]);
  useEffect(() => {
    if (autoFreshRef.current && v.prefix === "" && !v.prefixSource && homes.phase === "done" && homes.candidates.length > 0) {
      autoFreshRef.current = false;
      onChangeRef.current?.({ prefix: null });
    }
  }, [homes, v.prefix, v.prefixSource]);
  // explicit "share in place" / manual path: the prefix is used where it lives
  const pickPrefix = value => {
    autoFreshRef.current = false;
    onChange({ prefix: value, prefixSource: "" });
  };
  // "copy into MySweetLauncher": the prefix "" (game's own prefix) + its source; the copy runs on save/add
  const pickCopy = sourcePath => {
    autoFreshRef.current = false;
    onChange({ prefix: "", prefixSource: sourcePath });
  };
  const [copying, setCopying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [dataInfo, setDataInfo] = useState(null);
  const [dataMsg, setDataMsg] = useState("");
  const refreshDataInfo = useCallback(async () => {
    const api = window.electron?.msp?.library?.dataInfo;
    if (typeof api !== "function" || !gameId) return;
    try {
      const info = await api({ gameId: String(gameId) });
      setDataInfo(info || null);
    } catch {
      setDataInfo(null);
    }
  }, [gameId]);
  useEffect(() => {
    if (!wantsDataHome || !active || !gameId) {
      setDataInfo(null);
      return;
    }
    refreshDataInfo();
  }, [wantsDataHome, active, gameId, v.prefix, v.prefixSource, v.prefixCopiedAt, refreshDataInfo]);
  const runCopyData = async sourcePath => {
    if (!onCopyData || copying) return;
    setCopying(true);
    setDataMsg("");
    try {
      await onCopyData(sourcePath);
      await refreshDataInfo();
    } finally {
      setCopying(false);
    }
  };
  const runSelectData = async setId => {
    if (!onSelectData || selecting || deleting) return;
    if (dataInfo && setId === dataInfo.activeSetId) return;
    setSelecting(true);
    setDataMsg("");
    try {
      await onSelectData(setId);
      await refreshDataInfo();
    } catch (error) {
      setDataMsg(clean(error));
    } finally {
      setSelecting(false);
    }
  };
  const runNewData = async () => {
    if (!onNewData || deleting || copying) return;
    setDeleting(true);
    setDataMsg("");
    try {
      await onNewData();
      await refreshDataInfo();
      setDataMsg("New game data created.");
    } catch (error) {
      setDataMsg(clean(error));
    } finally {
      setDeleting(false);
    }
  };
  const runDeleteData = async shared => {
    if (!onDeleteData || deleting) return;
    const activeSet = dataInfo && dataInfo.sets ? dataInfo.sets.find(set => set.active) : null;
    let question;
    if (shared || (dataInfo && dataInfo.shared) || v.prefix) {
      question =
        "Unlink this shared prefix?\n\nThe other launcher's folder is not touched. MySweetLauncher will use its own game data (or a fresh prefix) the next time you launch.";
    } else {
      const name = activeSet ? activeSet.name : "game data";
      const others = dataInfo && dataInfo.sets ? dataInfo.sets.length - 1 : 0;
      question =
        dataInfo && dataInfo.ownExists
          ? `Delete "${name}"?\n\nIts prefix folder (saves, settings, emulator data) is moved to the Trash.${
              others > 0 ? ` Other data sets (${others}) are kept.` : ""
            } Make sure the game is closed first.`
          : `Delete "${name}"?\n\nThis data set is removed from the list.`;
    }
    if (!window.confirm(question)) return;
    setDeleting(true);
    setDataMsg("");
    try {
      const res = await onDeleteData(activeSet ? activeSet.id : "");
      setDataMsg(
        res && res.trashed
          ? "Game data moved to Trash."
          : res && res.unlinked
            ? "Prefix unlinked."
            : "Game data deleted."
      );
      await refreshDataInfo();
    } catch (error) {
      setDataMsg(clean(error));
    } finally {
      setDeleting(false);
    }
  };
  const openDataFolder = target => {
    const dir = String(target || "").trim();
    if (dir) window.electron?.msp?.openPath?.(dir)?.catch?.(() => {});
  };
  const dataStats = () => {
    const own = dataInfo && dataInfo.own;
    if (!own || !own.files) return "";
    let text = `${own.files} file${own.files === 1 ? "" : "s"} · ${formatBytes(own.bytes)}`;
    if (own.lastModified) {
      const when = new Date(own.lastModified).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      text += ` · last saved ${when}`;
    }
    if (own.truncated) text += " (partial)";
    return text;
  };
  const dateLabel = value =>
    value ? new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
  const setMetaText = set => {
    const parts = [];
    if (!set.exists) {
      parts.push("Empty — will be created on first launch");
    } else {
      if (set.source) parts.push(`Copied from ${launcherForPath(set.source)}`);
      if (set.own && set.own.files) {
        parts.push(`${set.own.files} file${set.own.files === 1 ? "" : "s"} · ${formatBytes(set.own.bytes)}`);
        if (set.own.lastModified) parts.push(`last saved ${dateLabel(set.own.lastModified)}`);
      } else {
        parts.push("No saved data yet");
      }
    }
    if (set.createdAt) parts.push(`added ${dateLabel(set.createdAt)}`);
    return parts.join(" · ");
  };
  const activeSetData = dataInfo && dataInfo.sets ? dataInfo.sets.find(set => set.active) : null;
  const launcherForPath = sourcePath => {
    const hit = homes.candidates.find(candidate => candidate.path === sourcePath);
    if (hit) return hit.launcher;
    const raw = String(sourcePath || "").toLowerCase();
    if (raw.includes(".ascendara")) return "Ascendara";
    if (raw.includes("lutris")) return "Lutris";
    if (raw.includes("heroic")) return "Heroic";
    if (raw.includes("compatdata")) return "Steam";
    return "another launcher";
  };
  const copiedWhen = v.prefixCopiedAt
    ? new Date(v.prefixCopiedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : "";
  const activeLauncher = launcherForPath(v.prefixSource);

  const needsChoice =
    wantsDataHome && v.prefix === null && !v.prefixSource && homes.phase === "done" && homes.candidates.length > 0;
  // clear status signals for the Game data card: copied (confirmed) / pending copy / shared / own prefix
  const isCopied = v.prefix === "" && Boolean(v.prefixSource) && Boolean(v.prefixCopiedAt);
  const isPendingCopy = v.prefix === "" && Boolean(v.prefixSource) && !v.prefixCopiedAt;
  const isOwn = v.prefix === "" && !v.prefixSource;
  const choicesVisible =
    homes.candidates.length > 0 && (!editing || !isCopied || replaceOpen);
  const showAsk = choicesVisible && (needsChoice || editing);
  const dataLoading = wantsDataHome && v.prefix === null && (homes.phase === "loading" || homes.phase === "idle");
  const dataError = wantsDataHome && v.prefix === null && homes.phase === "error";
  // A stored launch config already has a concrete prefix ("" or a path), so needsChoice only
  // fires for a genuinely undecided entry (no launch config yet) with detected other-launcher
  // saves to choose from. Only then does the Edit game Save wait on that choice.
  const dataPending = needsChoice || dataLoading || dataError;

  const target = validateRunTarget(v, probe);
  const targetKey = `${target.state}|${target.ok}|${target.message}`;
  useEffect(() => {
    onTargetRef.current?.({ ...target, dataPending, dataLoading, dataError });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, dataPending, dataLoading, dataError]);

  const legacyRunner = LEGACY_RUNNERS[v.runner] || null;
  const runnerOptions = legacyRunner ? [...RUNNERS, legacyRunner] : RUNNERS;
  const activeRunner = runnerOptions.find(option => option.id === v.runner) || RUNNERS[0];
  const exeMeta = EXE_LABELS[v.runner] || { label: "Executable", placeholder: "/path/to/game" };
  const recommendedProton = protons[0] || null;
  const activeTracking = TRACKING.find(mode => mode.id === v.trackingMode) || TRACKING[0];
  const hasSize = v.installSizeBytes !== null && v.installSizeBytes !== undefined;
  let sizeText = "";
  if (sizeState.error) sizeText = sizeState.error;
  else if (hasSize) sizeText = formatBytes(v.installSizeBytes);

  let sizeBadgeClass = "runx-size";
  let sizeBadgeText = String(v.installDir || "").trim() ? "Size not measured" : "Size: select folder";
  if (sizeState.loading) {
    sizeBadgeClass += " is-loading";
    sizeBadgeText = "Measuring…";
  } else if (sizeText) {
    sizeBadgeClass += sizeState.error ? " is-err" : "";
    sizeBadgeText = sizeText;
  } else {
    sizeBadgeClass += " is-empty";
  }

  const calcSize = async dir => {
    const target = String(dir || "").trim();
    if (!target) return;
    sizeTargetRef.current = target;
    setSizeState({ loading: true, error: "" });
    try {
      const out = await window.electron.msp.library.dirSize(target);
      if (sizeTargetRef.current !== target) return; // folder changed while counting
      if (out.truncated) {
        setSizeState({ loading: false, error: "Too many files to count reliably" });
        return;
      }
      onChange({ installSizeBytes: out.bytes });
      setSizeState({ loading: false, error: "" });
    } catch (e) {
      if (sizeTargetRef.current !== target) return;
      setSizeState({ loading: false, error: clean(e) });
    }
  };

  /** Apply an executable pick: auto-select Native/Proton and derive the installation folder. */
  const applyExecutable = (next, { derive = false, measure = false } = {}) => {
    const patch = { executable: next };
    const inferred = inferRunner(next);
    if (inferred && (v.runner === "native" || v.runner === "proton") && inferred !== v.runner) {
      patch.runner = inferred;
    }
    if (derive) {
      const dir = deriveInstallDir(next);
      const installDir = String(v.installDir || "").trim();
      const canAuto = !installDir || !installTouchedRef.current || installDir === autoInstallRef.current;
      if (dir && canAuto && dir !== installDir) {
        patch.installDir = dir;
        patch.installSizeBytes = null;
        autoInstallRef.current = dir;
        sizeTargetRef.current = "";
        setSizeState({ loading: false, error: "" });
        if (measure) calcSize(dir);
      } else if (measure && dir && dir === installDir && !hasSize) {
        calcSize(dir);
      }
    }
    onChange(patch);
  };

  const browseExecutable = async () => {
    try {
      const picked = await launchApi().pickExecutable();
      if (picked) applyExecutable(picked, { derive: true, measure: true });
    } catch (e) {
      setSizeState(prev => ({ ...prev, error: clean(e) }));
    }
  };

  const browseInstallDir = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (!picked) return;
      installTouchedRef.current = true;
      autoInstallRef.current = "";
      sizeTargetRef.current = picked;
      onChange({ installDir: picked, installSizeBytes: null });
      await calcSize(picked);
    } catch (e) {
      setSizeState(prev => ({ ...prev, error: clean(e) }));
    }
  };

  return (
    <div className="runx" data-testid={`${prefix}-run-fields`}>
      <section className="runx-card" data-testid={`${prefix}-run-section`}>
        <header className="runx-head">
          <span className="runx-ico" aria-hidden="true"><Rocket size={15} /></span>
          <div className="runx-titles">
            <h3>How to run</h3>
            <p>Pick how the launcher starts this game.</p>
          </div>
        </header>
        <div className="runx-body">
          <div className="runx-field">
            <span className="runx-label" id={`${prefix}-runner-label`}>
              Launch method <ReqTag />
            </span>
            <div
              className="runx-runners"
              role="radiogroup"
              aria-labelledby={`${prefix}-runner-label`}
              data-testid={`${prefix}-launch-runner`}
            >
              {runnerOptions.map(option => {
                const Icon = option.icon;
                const on = v.runner === option.id;
                return (
                  <button
                    type="button"
                    key={option.id}
                    role="radio"
                    aria-checked={on}
                    className={"runx-runner" + (on ? " on" : "")}
                    data-testid={`${prefix}-launch-runner-${option.id}`}
                    onClick={() => onChange({ runner: option.id })}
                  >
                    <span className="runx-runner-ico" aria-hidden="true">
                      {option.id === "steam" ? <StoreLogo id="steam" size={16} /> : <Icon size={16} />}
                    </span>
                    <span className="runx-runner-name">{option.label}</span>
                    {on && (
                      <span className="runx-runner-dot" aria-hidden="true"><Check size={11} /></span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="runx-hint" data-testid={`${prefix}-runner-note`}>{activeRunner.note}</p>
          </div>

          <label className="runx-field">
            <span className="runx-label">
              {exeMeta.label}
              {requiredTarget ? <ReqTag /> : <OptTag />}
            </span>
            <span className="runx-row">
              <input
                className="runx-input runx-mono"
                data-testid={`${prefix}-launch-exe`}
                placeholder={exeMeta.placeholder}
                spellCheck={false}
                aria-invalid={target.state === "error"}
                value={v.executable}
                onChange={event => applyExecutable(event.target.value)}
                onBlur={() => {
                  if (v.runner === "steam") {
                    const normalized = normalizeSteamTarget(v.executable);
                    if (normalized !== v.executable) onChange({ executable: normalized });
                    return;
                  }
                  applyExecutable(v.executable, { derive: true, measure: true });
                }}
              />
              {v.runner !== "steam" && (
                <button type="button" className="runx-btn" data-testid={`${prefix}-launch-exe-browse`} onClick={browseExecutable}>
                  <FolderOpen size={14} aria-hidden="true" />
                  Browse
                </button>
              )}
            </span>
            {target.state !== "empty" && (
              <p className={"runx-check is-" + target.state} data-testid={`${prefix}-launch-check`} role="status">
                {target.state === "ok" && <Check size={13} aria-hidden="true" />}
                {target.state === "checking" && <RefreshCw size={13} className="runx-spin" aria-hidden="true" />}
                {target.state === "error" && <AlertTriangle size={13} aria-hidden="true" />}
                {target.message}
              </p>
            )}
          </label>

          {v.runner === "proton" && (
            <label className="runx-field">
              <span className="runx-label">
                Compatibility layer <OptTag />
              </span>
              <Select
                className="runx-input runx-select"
                data-testid={`${prefix}-proton-layer`}
                value={v.protonPath || ""}
                onChange={event => onChange({ protonPath: event.target.value })}
              >
                <option value="">
                  {recommendedProton ? `Auto — ${recommendedProton.name}` : "Auto — newest Proton"}
                </option>
                {protons.map(build => (
                  <option key={build.path} value={build.path}>
                    {build.name}{build.family === "cachy" ? " (CachyOS)" : ""}
                  </option>
                ))}
              </Select>
              <p className="runx-hint">
                {v.protonPath
                  ? "Uses the selected Proton build for this game."
                  : recommendedProton
                    ? "The newest installed Proton build is used."
                    : "No Proton build found — install GE-Proton to run Windows games."}
              </p>
            </label>
          )}

          <label className="runx-field">
            <span className="runx-label">
              Arguments
              <OptTag />
            </span>
            <input
              className="runx-input runx-mono"
              data-testid={`${prefix}-launch-args`}
              placeholder="--fullscreen"
              spellCheck={false}
              value={v.args}
              onChange={event => onChange({ args: event.target.value })}
            />
          </label>
        </div>
      </section>

      <section className="runx-card" data-testid={`${prefix}-install-section`}>
        <header className="runx-head">
          <span className="runx-ico" aria-hidden="true"><HardDrive size={15} /></span>
          <div className="runx-titles">
            <h3>Installation</h3>
            <p>Used for the game size, working folder and folder tracking.</p>
          </div>
        </header>
        <div className="runx-body">
          <label className="runx-field">
            <span className="runx-label">
              Installation folder <OptTag />
            </span>
            <span className="runx-row">
              <input
                className="runx-input runx-mono"
                data-testid={`${prefix}-install-dir`}
                placeholder="/path/to/game folder"
                spellCheck={false}
                value={v.installDir}
                onChange={event => {
                  const next = event.target.value;
                  installTouchedRef.current = Boolean(next.trim());
                  if (!next.trim()) autoInstallRef.current = "";
                  sizeTargetRef.current = "";
                  onChange({ installDir: next, installSizeBytes: null });
                  setSizeState({ loading: false, error: "" });
                }}
              />
              <button type="button" className="runx-btn" data-testid={`${prefix}-install-dir-browse`} onClick={browseInstallDir}>
                <FolderOpen size={14} aria-hidden="true" />
                Browse
              </button>
            </span>
          </label>

          <div className="runx-measure">
            <span className={sizeBadgeClass} data-testid={`${prefix}-install-size`}>
              {sizeState.loading ? (
                <RefreshCw size={13} className="runx-spin" aria-hidden="true" />
              ) : (
                <HardDrive size={13} aria-hidden="true" />
              )}
              {sizeBadgeText}
            </span>
            {!sizeState.loading && String(v.installDir || "").trim() && (
              <button
                type="button"
                className="runx-link"
                data-testid={`${prefix}-install-size-btn`}
                onClick={() => calcSize(v.installDir)}
              >
                {hasSize ? "Measure again" : "Measure size"}
              </button>
            )}
          </div>

          <div className="runx-field">
            <span className="runx-label" id={`${prefix}-tracking-label`}>
              Playtime tracking <OptTag />
            </span>
            <div
              className="runx-track"
              role="radiogroup"
              aria-labelledby={`${prefix}-tracking-label`}
              data-testid={`${prefix}-tracking`}
            >
              {TRACKING.map(option => {
                const Icon = option.icon;
                const on = v.trackingMode === option.id;
                return (
                  <button
                    type="button"
                    key={option.id}
                    role="radio"
                    aria-checked={on}
                    className={"runx-track-opt" + (on ? " on" : "")}
                    data-testid={`${prefix}-tracking-${option.id}`}
                    onClick={() => onChange({ trackingMode: option.id })}
                  >
                    <Icon size={14} aria-hidden="true" />
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="runx-hint">{activeTracking.hint}</p>
          </div>
        </div>
      </section>

      {wantsDataHome && (
        <section className="runx-card" data-testid={`${prefix}-data-section`}>
          <header className="runx-head">
            <span className="runx-ico" aria-hidden="true"><Save size={15} /></span>
            <div className="runx-titles">
              <h3>Game data {dataPending ? <ReqTag /> : <OptTag />}</h3>
              <p>Saves, settings and achievements live in the game’s prefix.</p>
            </div>
          </header>
          <div className="runx-body">
            {editing && dataInfo && !dataInfo.shared && dataInfo.sets && dataInfo.sets.length > 0 && (
              <div
                className="runx-data runx-data-sets"
                role="radiogroup"
                aria-label="Game data sets"
                data-testid={`${prefix}-data-sets`}
              >
                <p className="runx-data-ask" data-testid={`${prefix}-data-sets-count`}>
                  Game data · {dataInfo.sets.length} {dataInfo.sets.length === 1 ? "set" : "sets"}
                </p>
                {dataInfo.sets.map(set => (
                  <button
                    type="button"
                    key={set.id}
                    role="radio"
                    aria-checked={set.active}
                    className={"runx-data-opt" + (set.active ? " on" : "")}
                    data-testid={`${prefix}-data-set-${set.id}`}
                    disabled={selecting || deleting || copying}
                    onClick={() => runSelectData(set.id)}
                  >
                    <span className="runx-data-dot" aria-hidden="true" />
                    <span className="runx-data-body">
                      <span className="runx-data-name">
                        {set.name}
                        {set.active ? <span className="runx-data-tag">In use</span> : null}
                      </span>
                      <span className="runx-data-meta">{setMetaText(set)}</span>
                      <span className="runx-data-path" title={set.dir}>{set.dir}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {isCopied && (
              <div className="runx-data-copied" data-testid={`${prefix}-data-copied`}>
                <span className="runx-data-copied-text">
                  <b>Game data copied from {activeLauncher}</b>
                  {copiedWhen && (
                    <span className="runx-data-meta-line">
                      Copied {copiedWhen}
                    </span>
                  )}
                  <span className="runx-data-path" title={v.prefixSource}>{v.prefixSource}</span>
                  {dataInfo && (
                    <span className="runx-data-meta-line" data-testid={`${prefix}-data-stats`}>
                      {dataInfo.ownExists
                        ? dataStats() || "No saved data in this prefix yet"
                        : `No data in MySweetLauncher — copy from ${activeLauncher} to restore it`}
                    </span>
                  )}
                </span>
                <span className="runx-data-acts">
                  {dataInfo && dataInfo.ownExists && (
                    <button
                      type="button"
                      className="runx-link"
                      data-testid={`${prefix}-data-open`}
                      onClick={() => openDataFolder(dataInfo.ownRoot)}
                    >
                      Open folder
                    </button>
                  )}
                  {onCopyData && (
                    <button
                      type="button"
                      className="runx-link"
                      disabled={copying || deleting}
                      data-testid={`${prefix}-data-refresh`}
                      onClick={() => runCopyData(v.prefixSource)}
                    >
                      {copying
                        ? "Copying…"
                        : dataInfo && !dataInfo.ownExists
                          ? `Copy from ${activeLauncher}`
                          : `Refresh from ${activeLauncher}`}
                    </button>
                  )}
                  {editing && homes.candidates.length > 0 && (
                    <button
                      type="button"
                      className="runx-link"
                      data-testid={`${prefix}-data-replace`}
                      aria-expanded={replaceOpen}
                      onClick={() => setReplaceOpen(open => !open)}
                    >
                      {replaceOpen ? "Close" : "Replace from another launcher…"}
                    </button>
                  )}
                  {editing && onNewData && (
                    <button
                      type="button"
                      className="runx-link"
                      data-testid={`${prefix}-data-new`}
                      disabled={deleting || copying || selecting}
                      onClick={runNewData}
                    >
                      {deleting ? "Working…" : "New game data…"}
                    </button>
                  )}
                  {editing && onDeleteData && dataInfo && (dataInfo.ownExists || (activeSetData && activeSetData.id !== "default")) && (
                    <button
                      type="button"
                      className="runx-link is-danger"
                      data-testid={`${prefix}-data-delete`}
                      disabled={deleting || copying || selecting}
                      onClick={() => runDeleteData(false)}
                    >
                      {deleting ? "Working…" : "Delete game data…"}
                    </button>
                  )}
                </span>
              </div>
            )}
            {isPendingCopy && (
              <div className="runx-data-copied is-pending" data-testid={`${prefix}-data-pending`}>
                <span className="runx-data-copied-text">
                  <b>
                    {editing
                      ? `Will copy from ${activeLauncher} when you save`
                      : `Copies ${activeLauncher}’s saves into MySweetLauncher`}
                  </b>
                  {editing && previousSource && previousSource !== v.prefixSource && (
                    <span className="runx-data-meta-line">
                      Replaces the copy from {launcherForPath(previousSource)}
                    </span>
                  )}
                  <span className="runx-data-path" title={v.prefixSource}>{v.prefixSource}</span>
                </span>
                {editing && (
                  <span className="runx-data-acts">
                    <button
                      type="button"
                      className="runx-link"
                      data-testid={`${prefix}-data-cancel`}
                      onClick={() => onChange({ prefix: "", prefixSource: "" })}
                    >
                      Cancel copy
                    </button>
                  </span>
                )}
              </div>
            )}
            {v.prefix && onCopyData && (
              <div className="runx-data-copied" data-testid={`${prefix}-data-detach`}>
                <span className="runx-data-copied-text">
                  <b>Sharing this prefix with another launcher</b>
                  <span className="runx-data-path" title={v.prefix}>{v.prefix}</span>
                </span>
                <span className="runx-data-acts">
                  <button
                    type="button"
                    className="runx-link"
                    data-testid={`${prefix}-data-open-shared`}
                    onClick={() => openDataFolder(v.prefix)}
                  >
                    Open folder
                  </button>
                  <button
                    type="button"
                    className="runx-link"
                    disabled={copying || deleting}
                    data-testid={`${prefix}-data-copy-now`}
                    onClick={() => runCopyData(v.prefix)}
                  >
                    {copying ? "Copying…" : "Copy into MySweetLauncher"}
                  </button>
                  {editing && onNewData && (
                    <button
                      type="button"
                      className="runx-link"
                      data-testid={`${prefix}-data-new-shared`}
                      disabled={deleting || copying || selecting}
                      onClick={runNewData}
                    >
                      {deleting ? "Working…" : "New game data…"}
                    </button>
                  )}
                  {editing && onDeleteData && (
                    <button
                      type="button"
                      className="runx-link is-danger"
                      disabled={deleting || copying || selecting}
                      data-testid={`${prefix}-data-unlink`}
                      onClick={() => runDeleteData(true)}
                    >
                      {deleting ? "Working…" : "Unlink prefix"}
                    </button>
                  )}
                </span>
              </div>
            )}
            {isOwn && editing && homes.phase !== "loading" && (
              <div className="runx-data-copied" data-testid={`${prefix}-data-own`}>
                <span className="runx-data-copied-text">
                  <b>{activeSetData ? `${activeSetData.name} · MySweetLauncher` : "MySweetLauncher’s own prefix"}</b>
                  <span className="runx-data-meta-line" data-testid={`${prefix}-data-stats`}>
                    {dataInfo && dataInfo.ownExists
                      ? dataStats() || "No saved data in this prefix yet"
                      : "Fresh prefix — created the first time you launch"}
                  </span>
                  {dataInfo && (
                    <span className="runx-data-path" title={dataInfo.ownRoot}>{dataInfo.ownRoot}</span>
                  )}
                </span>
                {dataInfo && (
                  <span className="runx-data-acts">
                    {dataInfo.ownExists && (
                      <button
                        type="button"
                        className="runx-link"
                        data-testid={`${prefix}-data-open`}
                        onClick={() => openDataFolder(dataInfo.ownRoot)}
                      >
                        Open folder
                      </button>
                    )}
                    {onNewData && (
                      <button
                        type="button"
                        className="runx-link"
                        data-testid={`${prefix}-data-new`}
                        disabled={deleting || copying || selecting}
                        onClick={runNewData}
                      >
                        {deleting ? "Working…" : "New game data…"}
                      </button>
                    )}
                    {(dataInfo.ownExists || (activeSetData && activeSetData.id !== "default")) && onDeleteData && (
                      <button
                        type="button"
                        className="runx-link is-danger"
                        data-testid={`${prefix}-data-delete`}
                        disabled={deleting || copying || selecting}
                        onClick={() => runDeleteData(false)}
                      >
                        {deleting ? "Working…" : "Delete game data…"}
                      </button>
                    )}
                  </span>
                )}
              </div>
            )}
            {homes.phase === "loading" && (
              <p className="runx-hint" data-testid={`${prefix}-data-loading`}>Looking for saves from other launchers…</p>
            )}
            {homes.phase === "error" && (
              <p className="runx-hint is-err" data-testid={`${prefix}-data-error`}>
                Could not check for saves from other launchers.{" "}
                <button type="button" className="runx-link" onClick={() => setHomesRetry(n => n + 1)}>
                  Try again
                </button>
              </p>
            )}
            {homes.phase === "done" && homes.candidates.length === 0 && !isCopied && !isPendingCopy && !(editing && dataInfo && dataInfo.sets && dataInfo.sets.length > 0) && (
              <p className="runx-hint" data-testid={`${prefix}-data-none`}>
                {v.prefix
                  ? "No saves found in Ascendara, Lutris, Heroic, Steam or other Wine prefixes — the chosen prefix will be used."
                  : editing
                    ? "No saves found in Ascendara, Lutris, Heroic, Steam or other Wine prefixes — this game keeps its own prefix."
                    : "No saves found in Ascendara, Lutris, Heroic, Steam or other Wine prefixes — a new prefix will be created."}
              </p>
            )}
            {choicesVisible && (
              <div
                className="runx-data"
                role="radiogroup"
                aria-label="Where this game's data comes from"
                data-testid={`${prefix}-data-choices`}
              >
                {showAsk && (
                  <p className="runx-data-ask" data-testid={`${prefix}-data-ask`}>
                    {editing
                      ? "Copy game data from another launcher"
                      : "Saves found — choose where this game’s data comes from."}
                  </p>
                )}
                {homes.candidates.map(candidate => {
                  const copyOn = v.prefix === "" && v.prefixSource === candidate.path;
                  let meta = candidate.checked === false ? "Saves not checked yet" : "No saved data yet";
                  if (candidate.hasData) {
                    meta = `${formatBytes(candidate.bytes) || "Saved data"} · ${candidate.files} file${candidate.files === 1 ? "" : "s"}`;
                    if (candidate.lastModified) {
                      const when = new Date(candidate.lastModified).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      });
                      meta += ` · last used ${when}`;
                    }
                  }
                  if (candidate.gameName) meta = `${candidate.gameName} · ${meta}`;
                  return (
                    <button
                      type="button"
                      key={candidate.id}
                      role="radio"
                      aria-checked={copyOn}
                      className={"runx-data-opt" + (copyOn ? " on" : "")}
                      data-testid={`${prefix}-data-opt-${candidate.id}`}
                      onClick={() => pickCopy(candidate.path)}
                    >
                      <span className="runx-data-dot" aria-hidden="true" />
                      <span className="runx-data-body">
                        <span className="runx-data-name">
                          Copy from {candidate.launcher}
                          {isCopied && candidate.path === v.prefixSource ? (
                            <span className="runx-data-tag">Current</span>
                          ) : copyOn ? (
                            <span className="runx-data-tag">Selected</span>
                          ) : candidate.hasData && !editing ? (
                            <span className="runx-data-tag">Recommended</span>
                          ) : null}
                        </span>
                        <span className="runx-data-meta">{meta}</span>
                        <span className="runx-data-path" title={candidate.path}>{candidate.path}</span>
                      </span>
                    </button>
                  );
                })}
                {v.prefix && !homes.candidates.some(candidate => candidate.path === v.prefix) && (
                  <span
                    className="runx-data-opt on is-fixed"
                    role="radio"
                    aria-checked="true"
                    aria-disabled="true"
                    data-testid={`${prefix}-data-opt-current`}
                  >
                    <span className="runx-data-dot" aria-hidden="true" />
                    <span className="runx-data-body">
                      <span className="runx-data-name">Custom prefix</span>
                      <span className="runx-data-path" title={v.prefix}>{v.prefix}</span>
                    </span>
                  </span>
                )}
                {!editing && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={v.prefix === "" && !v.prefixSource}
                    className={"runx-data-opt" + (v.prefix === "" && !v.prefixSource ? " on" : "")}
                    data-testid={`${prefix}-data-opt-fresh`}
                    onClick={() => pickPrefix("")}
                  >
                    <span className="runx-data-dot" aria-hidden="true" />
                    <span className="runx-data-body">
                      <span className="runx-data-name">Start fresh</span>
                      <span className="runx-data-meta">New empty prefix — existing data is left untouched</span>
                    </span>
                  </button>
                )}
              </div>
            )}
            {dataMsg && (
              <p className="runx-hint" data-testid={`${prefix}-data-msg`}>{dataMsg}</p>
            )}
            <details className="runx-data-manual">
              <summary>Or enter a prefix path manually</summary>
              <input
                className="runx-input runx-mono"
                data-testid={`${prefix}-data-path`}
                placeholder="Leave empty for a new prefix"
                spellCheck={false}
                value={v.prefix || ""}
                onChange={event => pickPrefix(event.target.value.trim())}
              />
            </details>
          </div>
        </section>
      )}

      <section className="runx-card runx-scripts" data-testid={`${prefix}-scripts-section`}>
        <details
          className="runx-details"
          open={scriptsOpen}
          onToggle={event => setScriptsOpen(event.currentTarget.open)}
        >
          <summary className="runx-sum" data-testid={`${prefix}-scripts-toggle`}>
            <span className="runx-ico" aria-hidden="true"><FileCode2 size={15} /></span>
            <span className="runx-sum-text">
              <b>Launch scripts <OptTag /></b>
              <em>{hasScripts ? "Before start, after start, after exit" : "None set"}</em>
            </span>
            <ChevronDown size={16} className="runx-chev" aria-hidden="true" />
          </summary>
          <div className="runx-body runx-scripts-body">
            <label className="runx-field">
              <span className="runx-label">Before start</span>
              <textarea
                className="runx-input runx-mono runx-area"
                data-testid={`${prefix}-script-pre`}
                rows={2}
                spellCheck={false}
                value={v.preLaunch}
                onChange={event => onChange({ preLaunch: event.target.value })}
              />
            </label>
            <label className="runx-field">
              <span className="runx-label">After start</span>
              <textarea
                className="runx-input runx-mono runx-area"
                data-testid={`${prefix}-script-post`}
                rows={2}
                spellCheck={false}
                value={v.postLaunch}
                onChange={event => onChange({ postLaunch: event.target.value })}
              />
            </label>
            <label className="runx-field">
              <span className="runx-label">After exit</span>
              <textarea
                className="runx-input runx-mono runx-area"
                data-testid={`${prefix}-script-exit`}
                rows={2}
                spellCheck={false}
                value={v.postExit}
                onChange={event => onChange({ postExit: event.target.value })}
              />
            </label>
          </div>
        </details>
      </section>
    </div>
  );
}
