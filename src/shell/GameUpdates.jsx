import { useCallback, useEffect, useState } from "react";

const api = () => window.electron?.msp?.updates;

function fmtBytes(n) {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** Game detail card: installed version, extract-overwrite update pack apply + rollback. */
export function GameUpdates({ gameId }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [pack, setPack] = useState(null);
  const [targetVersion, setTargetVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    if (!api()) return;
    try {
      const s = await api().status(gameId);
      setStatus(s);
      if (s.state && s.state.version) setTargetVersion(prev => prev || s.state.version);
      setError("");
    } catch (e) {
      setError(e.message || String(e));
    }
  }, [gameId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!api()) return null;
  // Update packs only apply to Ascendara-managed installs: an unmanaged folder (no
  // .ascendara.json) or a missing install shows nothing at all — no empty "Game updates" card.
  if (!error && (!status || !status.installed || !status.managed)) return null;

  const choosePack = async () => {
    setMessage("");
    try {
      const picked = await api().pickPack(gameId);
      if (picked) setPack(picked);
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  const applyUpdate = async () => {
    if (!pack) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api().apply({ gameId, packDir: pack.packDir, targetVersion });
      setMessage(`Updated to ${result.to || targetVersion} · ${result.changed?.length || 0} changed, ${result.added?.length || 0} added, ${result.deleted?.length || 0} deleted`);
      setPack(null);
      await refresh();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const rollback = async id => {
    setBusy(true);
    setMessage("");
    try {
      const result = await api().rollback({ gameId, id });
      setMessage(`Rolled back to ${result.restoredVersion}`);
      await refresh();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="gd-sec gd-updates-sec" data-testid="gd-updates-sec">
      <div className="card game-updates" data-testid="game-updates">
        <h2 className="card-title">Game updates</h2>
        {error && <div className="form-error" data-testid="game-updates-error">{error}</div>}
        {status && status.installed && (
          <>
            <p className="muted-text game-updates-line" data-testid="game-updates-state">
              Installed version: <strong data-testid="game-updates-version">{status.state.version || "unknown"}</strong>
              {status.state.size ? ` · ${status.state.size}` : ""}
              {status.state.fileCount ? ` · ${status.state.fileCount} files tracked` : ""}
            </p>
            <div className="game-updates-row">
              <label className="game-updates-target">
                <span>Target version</span>
                <input
                  type="text"
                  data-testid="game-updates-target"
                  value={targetVersion}
                  onChange={event => setTargetVersion(event.target.value)}
                  placeholder="e.g. 1.5-demo"
                />
              </label>
              <button type="button" className="btn btn-sm" data-testid="game-updates-pick" onClick={choosePack}>
                Choose update pack folder…
              </button>
            </div>
            {pack && (
              <div className="game-updates-pack" data-testid="game-updates-pack">
                <p className="muted-text">
                  {pack.files} file{pack.files === 1 ? "" : "s"} · {fmtBytes(pack.bytes)}
                  {pack.deleted ? ` · ${pack.deleted} deleted` : ""} ·{" "}
                  <span className="game-updates-path" title={pack.packDir}>{pack.packDir}</span>
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="game-updates-apply"
                  disabled={busy || !targetVersion.trim()}
                  onClick={applyUpdate}
                >
                  {busy ? "Applying…" : "Apply update"}
                </button>
              </div>
            )}
            {message && (
              <p className="muted-text" data-testid="game-updates-message">{message}</p>
            )}
            {status.history && status.history.length > 0 && (
              <ul className="game-updates-history" data-testid="game-updates-history">
                {status.history.map(entry => (
                  <li key={entry.id}>
                    {entry.from} → {entry.to}
                    {entry.rolledBackAt ? " (rolled back)" : ""}
                    {!entry.rolledBackAt && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid={`game-updates-rollback-${entry.id}`}
                        disabled={busy}
                        onClick={() => rollback(entry.id)}
                      >
                        Roll back
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
