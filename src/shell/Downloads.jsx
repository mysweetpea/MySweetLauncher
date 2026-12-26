import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSetting } from "./useSetting.js";
import Select from "./Select.jsx";

const api = () => window.electron.msp.downloads;

/** Electron wraps main-process throws as "Error invoking remote method 'x': Error: msg" — keep just msg. */
const errText = error => String((error && error.message) || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

const BUILTIN_PROFILES = [
  { id: "none", name: "Direct — no proxy", url: "", builtin: true },
  { id: "tor", name: "Tor — local SOCKS5 (127.0.0.1:9050)", url: "socks5h://127.0.0.1:9050", builtin: true },
];

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024;
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit += 1;
  }
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)} ${units[unit]}`;
}

function formatSpeed(value) {
  const speed = Number(value) || 0;
  if (speed <= 0) return "";
  return `${formatBytes(speed)}/s`;
}

function statusTone(task) {
  if (task.status === "failed") return "dl-fail";
  if (task.status === "done") return "dl-ok";
  if (task.status === "paused") return "dl-paused";
  if (task.status === "downloading") return "dl-live";
  return "dl-wait";
}

/** Engine status + controls. Returns the state object so the page can reuse it. */
function EngineCard({ state, busy, onAction }) {
  const engine = state.engine || {};
  const extension = state.extension;
  return (
    <section className="card dl-card" data-testid="dl-engine">
      <div className="dl-card-head">
        <h2 className="card-title">Gopeed engine</h2>
        <span
          className={"dl-pill " + (engine.running ? "dl-ok" : engine.available ? "dl-wait" : "dl-fail")}
          data-testid="dl-engine-status"
        >
          {engine.running ? `running · v${engine.version || "?"}` : engine.available ? "stopped" : "not installed"}
        </span>
      </div>
      {engine.error && (
        <p className="dl-error" data-testid="dl-engine-error">
          {engine.error}
        </p>
      )}
      {!engine.running && (engine.hints || []).length > 0 && (
        <ul className="dl-hints" data-testid="dl-engine-hints">
          {engine.hints.map(hint => (
            <li key={hint}>{hint}</li>
          ))}
        </ul>
      )}
      {(engine.binaryPath || engine.external) && (
        <p className="muted-text dl-mono" data-testid="dl-engine-binary">
          {engine.external ? "external engine (override)" : engine.binaryPath}
        </p>
      )}
      <div className="dl-actions">
        {!engine.external && !engine.available && (
          <button type="button" className="btn btn-primary" data-testid="dl-engine-install" disabled={busy} onClick={() => onAction("install-engine")}>
            Download Gopeed engine (~56 MB)
          </button>
        )}
        {engine.running && (
          <button type="button" className="btn btn-sm" data-testid="dl-engine-stop" disabled={busy} onClick={() => onAction("stop")}>
            Stop engine
          </button>
        )}
        {!engine.running && engine.available && (
          <button type="button" className="btn btn-sm btn-primary" data-testid="dl-engine-start" disabled={busy} onClick={() => onAction("start")}>
            Start engine
          </button>
        )}
        {!engine.external && (
          <button type="button" className="btn btn-sm" data-testid="dl-engine-pick" disabled={busy} onClick={() => onAction("pick-binary")}>
            Locate binary…
          </button>
        )}
        {engine.running && !engine.external && (
          <button type="button" className="btn btn-sm" data-testid="dl-engine-restart" disabled={busy} onClick={() => onAction("restart")}>
            Restart
          </button>
        )}
      </div>
      <div className="dl-ext" data-testid="dl-extension">
        <h3 className="dl-subhead">File-hoster resolvers</h3>
        {extension ? (
          <>
            <p className="muted-text">
              <strong>{extension.title}</strong> · v{extension.version}{" "}
              <span className="muted-text">({extension.identity})</span>
            </p>
            <ul className="dl-patterns" data-testid="dl-extension-patterns">
              {(extension.patterns || []).map(pattern => (
                <li key={pattern} className="dl-mono">
                  {pattern}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted-text" data-testid="dl-extension-missing">
            The filehoster extension is not loaded yet — start the engine or reinstall it below.
          </p>
        )}
        {engine.running && (
          <button type="button" className="btn btn-sm" data-testid="dl-extension-reinstall" disabled={busy} onClick={() => onAction("reinstall-extension")}>
            Reinstall extension
          </button>
        )}
      </div>
    </section>
  );
}

function ProxySection({ profiles, profileId, setProfileId, onAdd, onRemove, testState, onTest, testing }) {
  const customCount = profiles.filter(p => !p.builtin).length;
  return (
    <section className="card dl-card" data-testid="dl-proxies">
      <h2 className="card-title">Proxy profiles</h2>
      <p className="muted-text">
        Each download can go direct, through Tor, or through your own SOCKS5/HTTP proxy. Privacy note: the
        proxy only covers the Gopeed engine's traffic; your browser and other apps are not affected. Tor
        requires a running Tor SOCKS5 listener (Tor Browser or the <span className="dl-mono">tor</span> daemon) on
        127.0.0.1:9050.
      </p>
      <div className="dl-profile-list">
        {profiles.map(profile => (
          <div className="dl-profile-row" key={profile.id} data-testid={`dl-profile-${profile.id}`}>
            <label className="dl-radio">
              <input type="radio" name="dl-profile" checked={profileId === profile.id} onChange={() => setProfileId(profile.id)} />
              <span>
                {profile.name}
                {profile.url && <span className="dl-mono dl-profile-url"> {profile.url}</span>}
              </span>
            </label>
            {profile.url && (
              <button type="button" className="btn btn-sm" data-testid={`dl-profile-test-${profile.id}`} disabled={testing} onClick={() => onTest(profile)}>
                {testing === profile.id ? "Testing…" : "Test"}
              </button>
            )}
            {!profile.builtin && (
              <button type="button" className="btn btn-sm btn-danger" data-testid={`dl-profile-remove-${profile.id}`} onClick={() => onRemove(profile.id)}>
                Remove
              </button>
            )}
            {testState[profile.id] && (
              <span className={"dl-test-result " + (testState[profile.id].ok ? "dl-ok" : "dl-fail")} data-testid={`dl-profile-result-${profile.id}`}>
                {testState[profile.id].ok ? `exit IP ${testState[profile.id].ip} · ${testState[profile.id].ms} ms` : testState[profile.id].error}
              </span>
            )}
          </div>
        ))}
      </div>
      <CustomProfileForm count={customCount} onAdd={onAdd} />
    </section>
  );
}

function CustomProfileForm({ count, onAdd }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const submit = () => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return setError("A proxy URL is required (socks5://host:port or http://host:port)");
    if (!/^(socks5h?|https?):\/\//i.test(trimmedUrl)) return setError("Use socks5://, socks5h://, http:// or https://");
    try {
      new URL(trimmedUrl);
    } catch {
      return setError("That is not a valid URL");
    }
    const id = `custom-${Date.now()}-${count + 1}`;
    onAdd({ id, name: name.trim() || `Custom proxy ${count + 1}`, url: trimmedUrl });
    setName("");
    setUrl("");
    setError("");
  };
  return (
    <div className="dl-custom-form">
      <input data-testid="dl-profile-name" placeholder="Profile name (e.g. VPN socks5)" value={name} onChange={e => setName(e.target.value)} />
      <input data-testid="dl-profile-url" placeholder="socks5://127.0.0.1:1080 or http://user:pass@host:8080" value={url} onChange={e => setUrl(e.target.value)} />
      <button type="button" className="btn btn-sm" data-testid="dl-profile-add" onClick={submit}>
        Add profile
      </button>
      {error && <span className="dl-error" data-testid="dl-profile-error">{error}</span>}
    </div>
  );
}

export function DownloadsPage() {
  const [state, setState] = useState({ loading: true, engine: {}, tasks: [], extension: null });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [link, setLink] = useState("");
  const [profileId, setProfileId] = useState("none");
  const [resolving, setResolving] = useState(false);
  const [resolved, setResolved] = useState(null);
  const [resolveError, setResolveError] = useState("");
  const [starting, setStarting] = useState(false);

  const [customProfiles, setCustomProfiles] = useSetting("mspProxyProfiles", []);
  const profiles = useMemo(() => [...BUILTIN_PROFILES, ...(customProfiles || [])], [customProfiles]);
  const profile = profiles.find(p => p.id === profileId) || profiles[0];

  const [testState, setTestState] = useState({});
  const [testing, setTesting] = useState("");

  const [finish, setFinish] = useState(null); // { task, proposal, name, executable, runner }
  const [finishError, setFinishError] = useState("");
  const [finishing, setFinishing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await api().state();
      setState({ loading: false, ...next });
    } catch (e) {
      setState(prev => ({ ...prev, loading: false, engine: { ...(prev.engine || {}), error: e.message } }));
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      refresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [refresh]);

  const onEngineAction = async action => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await api().engine({ action });
      setState({ loading: false, ...next });
      if (action === "install-engine") setNotice("Engine installed.");
      if (action === "pick-binary") setNotice("Engine binary updated.");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const onResolve = async () => {
    const url = link.trim();
    if (!url) return;
    setResolving(true);
    setResolveError("");
    setResolved(null);
    setNotice("");
    try {
      const result = await api().resolve({ url, proxyUrl: profile?.url || "" });
      setResolved(result);
    } catch (e) {
      setResolveError(errText(e));
    } finally {
      setResolving(false);
    }
  };

  const onStart = async ({ useResolved }) => {
    const url = link.trim();
    if (!url) return;
    setStarting(true);
    setResolveError("");
    setError("");
    try {
      await api().create({
        url,
        rid: useResolved && resolved ? resolved.rid : undefined,
        name: resolved?.name || "",
        proxyUrl: profile?.url || "",
        autoExtract: true,
      });
      setLink("");
      setResolved(null);
      setNotice("Download started.");
      await refresh();
    } catch (e) {
      setResolveError(errText(e));
    } finally {
      setStarting(false);
    }
  };

  const onTaskAction = async (task, action) => {
    setError("");
    try {
      if (action === "pause") await api().pause(task.id);
      else if (action === "resume") await api().resume(task.id);
      else if (action === "cancel") {
        try {
          await api().pause(task.id);
        } catch {
          // may already be stopped
        }
        await api().remove({ id: task.id, deleteFiles: true });
      } else if (action === "remove") {
        await api().remove({ id: task.id, deleteFiles: false });
      }
      await refresh();
    } catch (e) {
      setError(errText(e));
    }
  };

  const onStartFinish = async task => {
    setFinishError("");
    setError("");
    try {
      const { proposal } = await api().detect({ id: task.id });
      setFinish({
        task,
        proposal,
        name: proposal.name,
        executable: proposal.executable || "",
        runner: proposal.runner || "proton",
      });
    } catch (e) {
      setError(`Could not scan the download folder: ${errText(e)}`);
    }
  };

  const onConfirmFinish = async () => {
    setFinishing(true);
    setFinishError("");
    try {
      const result = await api().finish({
        id: finish.task.id,
        name: finish.name,
        executable: finish.executable,
        installDir: finish.proposal.installDir,
        runner: finish.runner,
      });
      setFinish(null);
      setNotice(`Added “${finish.name}” to your library.`);
      const gameId = result.gameId;
      setLastGame(gameId);
    } catch (e) {
      setFinishError(errText(e));
    } finally {
      setFinishing(false);
    }
  };

  const [lastGame, setLastGame] = useState("");

  const onTestProfile = async target => {
    setTesting(target.id);
    try {
      const result = await api().testProxy({ url: target.url });
      setTestState(prev => ({ ...prev, [target.id]: result }));
    } catch (e) {
      setTestState(prev => ({ ...prev, [target.id]: { ok: false, error: errText(e) } }));
    } finally {
      setTesting("");
    }
  };

  const engineReady = Boolean(state.engine?.running);
  const looksLikeMagnet = /^magnet:/i.test(link.trim());

  return (
    <article className="page page-wide" data-testid="downloads-page">
      <div className="page-eyebrow">Downloads</div>
      <h1 className="page-title">Downloads</h1>
      <p className="page-lede">
        Paste a link you got yourself — a file host page, a direct URL, a magnet or a .torrent. Gopeed
        downloads and extracts it; MySweetLauncher detects the game and adds it to your library. There is
        no bundled catalogue or source browser here.
      </p>

      {notice && (
        <div className="dl-notice" data-testid="dl-notice">
          {notice}
          {lastGame && (
            <>
              {" "}
              <Link to="/library" data-testid="dl-notice-library">
                Open library
              </Link>
            </>
          )}
        </div>
      )}
      {error && (
        <div className="dl-error dl-error-block" data-testid="dl-error">
          {error}
        </div>
      )}

      <section className="card dl-card" data-testid="dl-add">
        <h2 className="card-title">Add a download</h2>
        <div className="dl-add-row">
          <input
            data-testid="dl-url"
            type="text"
            placeholder="https://hoster.example/f/abc123 · magnet:?xt=… · /path/to/file.torrent"
            value={link}
            onChange={e => {
              setLink(e.target.value);
              setResolved(null);
              setResolveError("");
            }}
          />
          <Select data-testid="dl-profile-select" value={profileId} onChange={e => setProfileId(e.target.value)} aria-label="Proxy profile">
            {profiles.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="dl-actions">
          <button type="button" className="btn" data-testid="dl-resolve" disabled={!link.trim() || resolving || !engineReady} onClick={onResolve}>
            {resolving ? "Resolving…" : "Resolve"}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="dl-start"
            disabled={!link.trim() || starting || !engineReady || (looksLikeMagnet ? false : false)}
            onClick={() => onStart({ useResolved: Boolean(resolved) })}
          >
            {starting ? "Starting…" : "Download"}
          </button>
        </div>
        {!engineReady && <p className="muted-text">Start the engine first.</p>}
        {resolveError && (
          <p className="dl-error" data-testid="dl-resolve-error">
            {resolveError}
          </p>
        )}
        {resolved && (
          <div className="dl-resolved" data-testid="dl-resolved">
            <strong>{resolved.name || "Resolved file"}</strong>
            <span className="muted-text"> · {formatBytes(resolved.size)}</span>
            {(resolved.files || []).length > 1 && (
              <ul className="dl-files" data-testid="dl-resolved-files">
                {resolved.files.slice(0, 8).map(file => (
                  <li key={file.name} className="dl-mono">
                    {file.name} <span className="muted-text">({formatBytes(file.size)})</span>
                  </li>
                ))}
                {resolved.files.length > 8 && <li className="muted-text">…and {resolved.files.length - 8} more</li>}
              </ul>
            )}
          </div>
        )}
        {looksLikeMagnet && !resolved && !resolveError && (
          <p className="muted-text">Magnet links skip resolving — press Download to start them straight in the BitTorrent engine.</p>
        )}
      </section>

      <EngineCard state={state} busy={busy} onAction={onEngineAction} />

      <section className="card dl-card" data-testid="dl-queue">
        <div className="dl-card-head">
          <h2 className="card-title">Queue &amp; history</h2>
          <span className="muted-text" data-testid="dl-count">
            {state.tasks.length} task{state.tasks.length === 1 ? "" : "s"}
          </span>
        </div>
        {state.tasks.length === 0 && (
          <p className="muted-text" data-testid="dl-empty">
            No downloads yet.
          </p>
        )}
        <ul className="dl-tasks" data-testid="dl-tasks">
          {state.tasks.map(task => (
            <li className="dl-task" key={task.id} data-testid="dl-task" data-status={task.status}>
              <div className="dl-task-head">
                <span className="dl-task-name" data-testid="dl-task-name">
                  {task.name}
                </span>
                <span className={"dl-pill " + statusTone(task)} data-testid="dl-task-status">
                  {task.status}
                  {task.extractStatus === "done" ? " · extracted" : ""}
                </span>
              </div>
              <div className="dl-bar">
                <div className="dl-bar-fill" style={{ width: `${task.percent || 0}%` }} />
              </div>
              <div className="dl-task-meta muted-text" data-testid="dl-task-meta">
                {task.percent}% · {formatBytes(task.downloaded)} / {formatBytes(task.size)}
                {formatSpeed(task.speed) ? ` · ${formatSpeed(task.speed)}` : ""}
                {task.proxy ? ` · via ${task.proxy}` : ""}
              </div>
              {task.error && (
                <div className="dl-error" data-testid="dl-task-error">
                  {task.error}
                </div>
              )}
              <div className="dl-actions">
                {task.status === "downloading" && (
                  <button type="button" className="btn btn-sm" data-testid="dl-task-pause" onClick={() => onTaskAction(task, "pause")}>
                    Pause
                  </button>
                )}
                {task.status === "paused" && (
                  <button type="button" className="btn btn-sm" data-testid="dl-task-resume" onClick={() => onTaskAction(task, "resume")}>
                    Resume
                  </button>
                )}
                {task.status === "failed" && (
                  <button type="button" className="btn btn-sm" data-testid="dl-task-retry" onClick={() => onTaskAction(task, "resume")}>
                    Retry
                  </button>
                )}
                {(task.status === "downloading" || task.status === "queued" || task.status === "paused") && (
                  <button type="button" className="btn btn-sm btn-danger" data-testid="dl-task-cancel" onClick={() => onTaskAction(task, "cancel")}>
                    Cancel
                  </button>
                )}
                {task.status === "done" && (
                  <button type="button" className="btn btn-sm btn-primary" data-testid="dl-task-finish" onClick={() => onStartFinish(task)}>
                    Add to library
                  </button>
                )}
                {(task.status === "done" || task.status === "failed") && (
                  <button type="button" className="btn btn-sm" data-testid="dl-task-remove" onClick={() => onTaskAction(task, "remove")}>
                    Remove from list
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <ProxySection
        profiles={profiles}
        profileId={profileId}
        setProfileId={setProfileId}
        onAdd={p => setCustomProfiles([...(customProfiles || []), p])}
        onRemove={id => setCustomProfiles((customProfiles || []).filter(p => p.id !== id))}
        testState={testState}
        onTest={onTestProfile}
        testing={testing}
      />

      {finish && (
        <div className="dl-modal-backdrop" data-testid="dl-finish-modal">
          <div className="card dl-modal">
            <h2 className="card-title">Add “{finish.task.name}” to your library</h2>
            <p className="muted-text dl-mono">folder: {finish.proposal.installDir}</p>
            <label className="dl-field">
              <span>Game name</span>
              <input data-testid="dl-finish-name" value={finish.name} onChange={e => setFinish(prev => ({ ...prev, name: e.target.value }))} />
            </label>
            <label className="dl-field">
              <span>Executable</span>
              <Select
                data-testid="dl-finish-exe"
                value={finish.executable}
                onChange={e => {
                  const executable = e.target.value;
                  const candidate = (finish.proposal.candidates || []).find(c => c.path === executable);
                  const runner = candidate ? (candidate.kind === "linux" || candidate.kind === "script" ? "native" : "proton") : finish.runner;
                  setFinish(prev => ({ ...prev, executable, runner }));
                }}
              >
                {!finish.executable && <option value="">— pick an executable —</option>}
                {(finish.proposal.candidates || []).map(candidate => (
                  <option key={candidate.path} value={candidate.path}>
                    {candidate.rel} ({formatBytes(candidate.size)})
                  </option>
                ))}
              </Select>
            </label>
            {finish.executable && !(finish.proposal.candidates || []).some(c => c.path === finish.executable) && (
              <p className="muted-text dl-mono" data-testid="dl-finish-exe-manual">
                detected: {finish.executable}
              </p>
            )}
            <label className="dl-field">
              <span>Runner</span>
              <Select data-testid="dl-finish-runner" value={finish.runner} onChange={e => setFinish(prev => ({ ...prev, runner: e.target.value }))}>
                <option value="proton">Proton (Windows games)</option>
                <option value="native">Native Linux</option>
              </Select>
            </label>
            {finishError && (
              <p className="dl-error" data-testid="dl-finish-error">
                {finishError}
              </p>
            )}
            <div className="dl-actions">
              <button type="button" className="btn btn-primary" data-testid="dl-finish-confirm" disabled={finishing || !finish.name.trim() || !finish.executable} onClick={onConfirmFinish}>
                {finishing ? "Adding…" : "Add game"}
              </button>
              <button type="button" className="btn" data-testid="dl-finish-cancel" onClick={() => setFinish(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
