import { useEffect, useState } from "react";

/**
 * Settings → App updates (Phase 13): electron-updater status + check / download /
 * restart-to-install. The main process only self-updates the packaged AppImage.
 */
export function UpdatesCard() {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const api = window.electron?.msp?.updater;
    if (!api) return undefined;
    api.status()
      .then(value => { if (!cancelled) setStatus(value); })
      .catch(() => {});
    const unsubscribe = api.onEvent(payload => {
      if (!cancelled && payload && payload.status) setStatus(payload.status);
    });
    return () => {
      cancelled = true;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, []);

  const act = async fn => {
    try {
      const next = await fn();
      if (next && next.state) setStatus(next);
    } catch (error) {
      setStatus(prev => ({ ...(prev || {}), state: "error", error: String((error && error.message) || error) }));
    }
  };

  const api = window.electron?.msp?.updater;
  const state = status?.state || "loading";
  const percent = status?.progress?.percent || 0;

  let line = "Checking the updater…";
  if (state === "disabled") line = "Updates run in the packaged AppImage build (not in dev).";
  else if (state === "manual") line = "This build can't self-update — reinstall the .deb package to update.";
  else if (state === "idle") line = "No update check yet.";
  else if (state === "checking") line = "Checking for updates…";
  else if (state === "available") line = `Update available: v${status.availableVersion} (you have v${status.currentVersion}).`;
  else if (state === "not-available") line = `You're on the latest version (v${status.currentVersion}).`;
  else if (state === "downloading") line = `Downloading update… ${percent}%`;
  else if (state === "downloaded") line = `Update v${status.availableVersion} downloaded — restart to install.`;
  else if (state === "error") line = `Update failed — ${status.error}`;

  const canCheck = api && state !== "disabled" && state !== "manual" && state !== "checking" && state !== "downloading";
  return (
    <div className="card" data-testid="updater-card">
      <h2 className="card-title">App updates</h2>
      <p className="muted-text updater-line" data-testid="updater-status">
        {line}
      </p>
      {(state === "downloading" || state === "downloaded") && (
        <div className="updater-bar" data-testid="updater-progress">
          <span className="updater-bar-fill" style={{ width: `${state === "downloaded" ? 100 : percent}%` }} />
        </div>
      )}
      <div className="updater-actions">
        <button
          type="button"
          className={"btn btn-sm" + (canCheck ? " btn-primary" : "")}
          data-testid="updater-check"
          disabled={!canCheck}
          onClick={() => act(() => api.check())}
        >
          Check for updates
        </button>
        {(state === "available" || (state === "error" && status?.availableVersion)) && (
          <button type="button" className="btn btn-sm btn-primary" data-testid="updater-download" onClick={() => act(() => api.download())}>
            Download update
          </button>
        )}
        {state === "downloaded" && (
          <button type="button" className="btn btn-sm btn-primary" data-testid="updater-install" onClick={() => act(() => api.install())}>
            Restart &amp; install
          </button>
        )}
      </div>
      <p className="muted-text updater-note">
        AppImage builds update themselves from GitHub releases; .deb installs update by reinstalling the package. An
        update that is downloaded also installs when you quit normally.
      </p>
    </div>
  );
}
