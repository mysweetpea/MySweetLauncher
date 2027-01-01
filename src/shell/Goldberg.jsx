import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import Select from "./Select.jsx";

const api = () => window.electron?.msp?.goldberg;

const errText = error => String((error && error.message) || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/**
 * Game detail → Achievements card: shows which Steam emulator a game uses and whether the
 * achievement watcher can read it (Active), and can switch a Windows game to the bundled
 * Goldberg ColdClientLoader (with backup + restore) when nothing trackable is present.
 */
export function GoldBergCard({ gameId, onChanged }) {
  const [status, setStatus] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [ovEmulator, setOvEmulator] = useState("");
  const [ovAppid, setOvAppid] = useState("");
  const [ovPath, setOvPath] = useState("");
  const [ovBusy, setOvBusy] = useState(false);
  const [ovPickMode, setOvPickMode] = useState("");
  const [ovMessage, setOvMessage] = useState("");
  const [ovError, setOvError] = useState("");
  const [ovOpen, setOvOpen] = useState(false);
  const formLocked = ovBusy || Boolean(ovPickMode) || busy || restoring;

  const gameIdRef = useRef(gameId);
  useEffect(() => {
    gameIdRef.current = gameId;
  }, [gameId]);

  const refresh = useCallback(async () => {
    if (!api()) return;
    const requested = gameId;
    try {
      const s = await api().status(requested);
      if (gameIdRef.current !== requested) return; // a different game was opened meanwhile
      setStatus(s);
      setError("");
    } catch (e) {
      if (gameIdRef.current === requested) setError(errText(e));
    }
  }, [gameId]);

  useEffect(() => {
    // a new gameId: drop the previous game's status/form so nothing is saved against the wrong game
    setStatus(null);
    setOvEmulator("");
    setOvAppid("");
    setOvPath("");
    setOvBusy(false);
    setOvPickMode("");
    setOvMessage("");
    setOvError("");
    setOvOpen(false);
    setMessage("");
    setError("");
    refresh();
  }, [refresh]);

  const ownSaveKeyRef = useRef("");
  const savedOverrideKey = status ? JSON.stringify(status.override || null) : "";
  useEffect(() => {
    setOvEmulator(status?.override?.emulator || "");
    setOvAppid(status?.override?.appid || "");
    setOvPath(status?.override?.statePath || "");
    // an override change from the main process (prepare/restore/refresh) makes old feedback stale;
    // a change this component just saved keeps its confirmation message
    if (savedOverrideKey !== ownSaveKeyRef.current) {
      setOvMessage("");
      setOvError("");
    }
  }, [savedOverrideKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const editOverride = apply => {
    apply();
    setOvMessage("");
    setOvError("");
  };

  const saveOverride = async explicitPayload => {
    const fromForm = explicitPayload === undefined;
    if (!api()?.setOverride) {
      setOvError("Saving an emulator override is not supported by this build.");
      return;
    }
    const appid = ovAppid.trim();
    if (fromForm && ovEmulator && appid && !/^[0-9]+$/.test(appid)) {
      setOvError("App id must be a number (or leave it empty).");
      return;
    }
    setOvBusy(true);
    setOvError("");
    setOvMessage("");
    try {
      let payload = explicitPayload;
      if (fromForm) payload = ovEmulator ? { emulator: ovEmulator, appid, statePath: ovPath.trim() } : null;
      const next = await api().setOverride(gameId, payload);
      if (gameIdRef.current !== gameId) return; // a different game was opened while the IPC ran
      ownSaveKeyRef.current = JSON.stringify((next && next.override) || null);
      if (next) setStatus(next);
      setOvMessage(payload ? "Override saved — the watcher re-reads this game." : "Override cleared — back to automatic detection.");
      if (onChanged) onChanged();
    } catch (e) {
      if (gameIdRef.current === gameId) {
        setOvError(errText(e));
      }
    } finally {
      if (gameIdRef.current === gameId) setOvBusy(false);
    }
  };

  const browseEmulator = async mode => {
    if (!api()?.pickEmulator) {
      setOvError("Browsing for an emulator is not supported by this build.");
      return;
    }
    setOvPickMode(mode);
    try {
      const res = await api().pickEmulator({ mode, startDir: ovPath.trim() || status?.exeDir || "" });
      if (gameIdRef.current !== gameId) return;
      if (!res || !res.ok) {
        // cancelled: keep the previous confirmation/error; picker failures report a message
        if (res && res.message) setOvError(errText(res.message));
        return;
      }
      const inferred = res.inferred || {};
      const family = emulatorFamilies.find(item => item.id === inferred.emulator);
      editOverride(() => {
        if (family) {
          if (family.id !== ovEmulator) {
            setOvAppid("");
            setOvPath("");
          }
          setOvEmulator(family.id);
        }
        if (inferred.appid) setOvAppid(inferred.appid);
        if (inferred.statePath) setOvPath(inferred.statePath);
      });
      const found = [];
      if (family) found.push(family.label);
      if (inferred.appid) found.push(`app id ${inferred.appid}`);
      if (inferred.statePath) found.push("state file");
      const hint = family
        ? `Recognized ${found.join(", ")} from the selection`
        : `Selected${found.length ? ` (${found.join(", ")})` : ""}${res.path ? ` ${res.path}` : ""}`;
      const next = family || ovEmulator ? "review and Save override." : "Pick the emulator family, then Save override.";
      setOvMessage(`${hint} — ${next}`);
    } catch (e) {
      if (gameIdRef.current === gameId) setOvError(errText(e));
    } finally {
      if (gameIdRef.current === gameId) setOvPickMode("");
    }
  };

  // Re-read the status when the window regains focus (e.g. after a refresh linked an appid).
  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  const uplayR2 = Boolean(status && status.ready && status.emulator && status.emulator.id === "uplay_r2");
  const [uplayInfo, setUplayInfo] = useState(null);
  const [uplayBusy, setUplayBusy] = useState(false);
  const [uplayMessage, setUplayMessage] = useState("");
  const [uplayError, setUplayError] = useState("");

  const loadUplay = useCallback(async () => {
    if (!window.electron?.msp?.uplay) return;
    try {
      setUplayInfo(await window.electron.msp.uplay.status(gameId));
    } catch {
      setUplayInfo(null);
    }
  }, [gameId]);

  useEffect(() => {
    if (!uplayR2) return;
    loadUplay();
  }, [uplayR2, loadUplay]);

  const enableUplay = async () => {
    if (!window.electron?.msp?.uplay) return;
    setUplayBusy(true);
    setUplayMessage("");
    setUplayError("");
    try {
      const r = await window.electron.msp.uplay.enable(gameId);
      setUplayMessage((r && r.message) || "Uplay achievements are on.");
      if (r && r.status) setUplayInfo(r.status);
      else await loadUplay();
    } catch (e) {
      setUplayError(errText(e));
    } finally {
      setUplayBusy(false);
    }
  };

  if (!api() || !status) return null;
  if (!status.ready) {
    // Steam-library games are tracked by Steam; only a Windows .exe launch target needs the hint.
    if (status.exempt || (status.reasonCode !== "need-exe" && status.reasonCode !== "arch")) return null;
    return (
      <div className="card gb-card" data-testid="goldberg-card">
        <h2 className="card-title">Steam emulator</h2>
        <p className="muted-text" data-testid="goldberg-hint">{status.reason}</p>
      </div>
    );
  }

  const prepare = async () => {
    let confirmText =
      "Switch this game to the Goldberg Steam emulator?\n\nIt copies the Goldberg loader (plus steamclient / overlay DLLs) into the game folder, replaces any existing steam emulator DLLs there, and changes this game's launch executable to the loader. Original files are backed up so you can restore them from this card.";
    if (status.mode === "repair") {
      confirmText = status.standaloneApi
        ? `Update Goldberg's steam_appid.txt to appid ${status.expectedAppid} and refresh its achievement definitions?`
        : `Update ColdClientLoader.ini so Goldberg reads this game's achievements (appid ${status.expectedAppid})?`;
    } else if (status.mode === "install" && status.needsStandaloneApi) {
      confirmText =
        "Install Goldberg's steam_api DLL directly for this game? This build's Steam API layer has no emulator for the Goldberg loader to hook. Goldberg's steam_api will go where the game loads it from, so the game keeps launching normally and tracks achievements. Original files are backed up so you can switch back from this card.";
    }
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const r = await api().prepare(gameId);
      setMessage(r.message || "Goldberg emulator installed");
      await refresh();
      if (onChanged) onChanged();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (
      !window.confirm(
        "Restore the original emulator files in the game folder and point the launch back at the game executable?"
      )
    ) {
      return;
    }
    setRestoring(true);
    setMessage("");
    setError("");
    try {
      const r = await api().restore(gameId);
      if (r && r.ok === false) {
        setError(r.message || "Could not restore the original emulator files.");
        return;
      }
      setMessage((r && r.message) || "Original emulator files restored");
      await refresh();
      if (onChanged) onChanged();
    } catch (e) {
      setError(errText(e));
    } finally {
      setRestoring(false);
    }
  };

  const alerts = (
    <>
      {error && <div className="form-error" data-testid="goldberg-error">{error}</div>}
      {message && <p className="muted-text" data-testid="goldberg-message">{message}</p>}
    </>
  );

  const emulator = status.emulator || null;
  const active = Boolean(status.active);
  // Ubisoft Connect emulators (R2 / R1) record achievements on Ubisoft's API — a Goldberg Steam
  // switch tracks nothing there. LumaPlay stays switchable: those games still ship a Steam API.
  const ubisoftEmu = Boolean(
    uplayR2 || (status.emulator && (status.emulator.id === "uplay_r1" || status.emulator.id === "uplay_orbit"))
  );
  let cardTitle = "Steam emulator";
  if (ubisoftEmu) cardTitle = "Ubisoft Connect emulator";
  else if (status.gdkOnlineFix && !active) cardTitle = "Game Pass (GDK) build";
  const appidNote = emulator && emulator.appid ? ` (appid ${emulator.appid})` : "";
  const blockers = (status.blockers || []).filter(
    b =>
      Boolean(b) &&
      !(status.blockedFromSwitch && (b.code === "payload" || b.code === "appid")) &&
      !(active && b.code === "active-trackable")
  );
  const blockerNote = blockers.length ? (
    <p className="muted-text gb-note" data-testid="goldberg-blocker">{blockers.map(item => item.message).join(" ")}</p>
  ) : null;
  const manualHelp =
    emulator && emulator.id === "uplay_orbit" ? (
      <div className="gb-manual" data-testid="goldberg-manual-help">
        <p className="muted-text gb-note">
          Track this one manually: click the check button on any earned achievement in the checklist (titled Mark unlocked).
          It updates progress, scores and toasts right away.
        </p>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          data-testid="goldberg-manual-jump"
          onClick={() => {
            const section = document.querySelector('[data-testid="ach-section"]');
            if (!section) return;
            const toggle = section.querySelector('[data-testid="ach-toggle"]');
            const targetEl = toggle || section;
            if (!toggle) section.setAttribute("tabindex", "-1");
            targetEl.scrollIntoView({ block: "center" });
            targetEl.focus({ preventScroll: true });
          }}
        >
          Jump to achievement checklist
        </button>
      </div>
    ) : null;
  const defsNote =
    status.definitions === 0 ? (
      <p className="muted-text gb-note" data-testid="goldberg-no-defs">
        No achievement definitions are linked yet — refresh this game&apos;s achievements (or link it on Steam) so
        Goldberg has a list to record against.
      </p>
    ) : null;
  const blockedFromSwitch = Boolean(status.blockedFromSwitch);
  let prepareLabel = "Use Goldberg emulator";
  if (busy) prepareLabel = status.mode === "repair" ? "Fixing…" : "Installing…";
  else if (status.mode === "repair") prepareLabel = "Fix appid";
  else if (status.tenokePending) prepareLabel = "Finish Goldberg switch";
  const canSwitch = !blockedFromSwitch;
  const renderActionButtons = allowPrepare => (
    <>
      {allowPrepare && status.canPrepare && (
        <button
          type="button"
          className="btn btn-sm btn-primary"
          data-testid="goldberg-prepare"
          disabled={formLocked}
          onClick={prepare}
        >
          {prepareLabel}
        </button>
      )}
      {status.backup && (
        <button
          type="button"
          className="btn btn-sm"
          data-testid="goldberg-restore"
          disabled={formLocked}
          onClick={restore}
        >
          {restoring ? "Restoring…" : "Restore original emulator"}
        </button>
      )}
    </>
  );
  // a game launched through our Goldberg loader always writes Goldberg saves — no family picker
  const emulatorFamilies = status.usingLoader ? [] : (status.emulatorFamilies || []).filter(item => item && item.id);
  const isClearing = Boolean(status.override) && !ovEmulator;
  let ovButtonLabel = "Save override";
  if (ovBusy) ovButtonLabel = isClearing ? "Clearing…" : "Saving…";
  else if (isClearing) ovButtonLabel = "Clear override";
  const savedOverrideEmulator = status.override?.emulator || "";
  let ovSummary = "Auto (detected)";
  if (savedOverrideEmulator) {
    const fam = emulatorFamilies.find(item => item.id === savedOverrideEmulator);
    ovSummary = (fam ? fam.label : "") || savedOverrideEmulator;
  }
  const overrideNeedsAppidNote = Boolean(status.overrideNeedsAppid && !status.usingLoader);
  const renderOverridePanel = ({ description, body, actions }) => {
    // Override fields are advanced setup: keep them collapsed until asked for, except when a
    // saved override is missing its required app id so the explanation is never hidden.
    const panelOpen = !body || ovOpen;
    const inner = (
      <>
        <p className="muted-text gb-note">{description}</p>
        {body}
        {actions && <div className="gb-actions">{actions}</div>}
      </>
    );
    let headEl = <p className="gb-override-title">Emulator override</p>;
    if (body) {
      headEl = (
        <button
          type="button"
          className="gb-override-toggle"
          data-testid="gb-override-toggle"
          aria-expanded={panelOpen}
          onClick={() => setOvOpen(v => !v)}
        >
          <span className="gb-override-title">Emulator override</span>
          <span className="gb-override-current">{ovSummary}</span>
          <ChevronDown size={14} aria-hidden="true" className="gb-ov-chev" />
        </button>
      );
    }
    return (
      <div className={"gb-override" + (panelOpen ? " is-open" : "")} data-testid="gb-override">
        {headEl}
        {overrideNeedsAppidNote && (
          <p className="muted-text gb-note gb-override-warn" data-testid="gb-override-needs-appid">
            Add an app id in Emulator override: a pinned state file is only read once the game has one.
          </p>
        )}
        {ovError && <div className="form-error gb-override-status-msg" data-testid="gb-override-error">{ovError}</div>}
        {ovMessage && <p className="muted-text gb-note gb-override-status-msg" data-testid="gb-override-message">{ovMessage}</p>}
        {panelOpen && <div className="gb-override-body">{inner}</div>}
      </div>
    );
  };
  const overrideFields = (
    <>
      <div className="gb-override-row">
        <Select
          value={ovEmulator}
          disabled={formLocked}
          data-testid="gb-override-select"
          aria-label="Emulator family"
          onChange={event => {
            const value = event.target.value;
            editOverride(() => {
              setOvEmulator(value);
              // appid/state file are family-specific — clear them when the family changes
              // keep picker-inferred values when no family was set yet; switching between families clears them
              if (ovEmulator && value !== ovEmulator) {
                setOvAppid("");
                setOvPath("");
              }
            });
          }}
        >
          <option value="">Auto (detected)</option>
          {emulatorFamilies.map(item => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
        <input
          type="text"
          inputMode="numeric"
          placeholder="App id (optional)"
          aria-label="App id override"
          data-testid="gb-override-appid"
          value={ovAppid}
          disabled={formLocked || !ovEmulator}
          onChange={event => editOverride(() => setOvAppid(event.target.value))}
        />
      </div>
      <div className="gb-override-pathrow">
        <input
          type="text"
          placeholder="State file path (optional)"
          aria-label="Emulator state file path"
          data-testid="gb-override-path"
          value={ovPath}
          disabled={formLocked || !ovEmulator}
          onChange={event => editOverride(() => setOvPath(event.target.value))}
        />
        <button
          type="button"
          className="btn btn-sm"
          data-testid="gb-override-browse-file"
          disabled={formLocked}
          title="Pick your emulator file (steam_emu.ini, *.rne, ColdClientLoader.ini) or its state file"
          onClick={() => browseEmulator("file")}
        >
          {ovPickMode === "file" ? "Checking…" : "Browse file…"}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          data-testid="gb-override-browse-folder"
          disabled={formLocked}
          title="Pick the emulator folder or its save folder"
          onClick={() => browseEmulator("dir")}
        >
          {ovPickMode === "dir" ? "Checking…" : "Folder…"}
        </button>
      </div>
    </>
  );
  const clearOverride = () => saveOverride(null);
  const overrideSaveButton = (
    <button
      type="button"
      className="btn btn-sm"
      data-testid="gb-override-save"
      disabled={formLocked || (!ovEmulator && !status.override)}
      onClick={() => (isClearing ? clearOverride() : saveOverride())}
    >
      {ovButtonLabel}
    </button>
  );
  const overrideBox = emulatorFamilies.length
    ? renderOverridePanel({
        description:
          "When detection misses your emulator, pick the family it matches — or browse to the emulator file, its folder, or the emulator's state file and we fill in what we recognize.",
        body: overrideFields,
        actions: overrideSaveButton,
      })
    : null;

  const hasActions = Boolean((canSwitch && status.canPrepare) || status.backup);
  const actions = hasActions ? <div className="gb-actions gb-head-actions">{renderActionButtons(canSwitch)}</div> : null;

  let uplayText = "";
  if (uplayInfo) {
    if (!uplayInfo.present) uplayText = "No Uplay emulator settings file found next to the game exe.";
    else if (!uplayInfo.loaderSupports) {
      uplayText =
        "This release's Uplay emulator build has no achievements layer — unlocks cannot be recorded on this copy.";
    } else if (uplayInfo.ready && uplayInfo.staleSchema) {
      uplayText =
        "Uplay achievements are on, but the game's achievement list has grown since it was written. Update the list so the emulator records the new ones.";
    } else if (uplayInfo.ready) {
      uplayText = "Uplay achievements are on — the emulator records unlocks and the watcher reads them automatically.";
    } else if (uplayInfo.enabled) {
      uplayText =
        "Achievements are switched on in the emulator settings, but the game has no achievements list yet. Link it on Steam (Edit game → Find on Steam), refresh its achievements, then enable again.";
    } else if (uplayInfo.schemaExists || uplayInfo.mappedCount > 0) {
      uplayText = "Achievements are off in this release's Uplay emulator settings — enable them to start tracking.";
    } else {
      uplayText =
        "Tracking needs the game's Steam achievement list first — link it on Steam (Edit game → Find on Steam) and refresh, then enable.";
    }
  }

  let uplayButtonLabel = "Enable Uplay achievements";
  if (uplayInfo && uplayInfo.enabled) {
    uplayButtonLabel = uplayInfo.staleSchema ? "Update achievements list" : "Add achievements list";
  }

  if (status.usingLoader) {
    return (
      <div className="card gb-card" data-testid="goldberg-card">
        <div className="gb-head">
          <h2 className="card-title">Steam emulator</h2>
          <span className="gb-pill is-on" data-testid="goldberg-state">Active · Goldberg</span>
          {actions}
        </div>
        <p className="muted-text" data-testid="goldberg-state-text">
          This game launches through the Goldberg Steam emulator ({status.exeName}). Achievements unlock into Goldberg's
          own saves and the watcher tracks them automatically.
        </p>
        {status.appidMismatch && (
          <p className="muted-text gb-note" data-testid="goldberg-mismatch">
            This loader advertises appid {status.detectedAppid}, but this game is {status.expectedAppid}. The watcher
            ignores emulator state from another appid — fix the appid to record achievements for this game.
          </p>
        )}
        {status.backup && (
          <p className="muted-text gb-note" data-testid="goldberg-backup-note">
            Original emulator files are backed up in <code>_msp-goldberg-backup</code> inside the game folder — you can
            switch back at any time.
          </p>
        )}
        {defsNote}
        {blockerNote}
        {(status.override || ovMessage || ovError) &&
          renderOverridePanel({
            description: status.override
              ? `A pinned ${(emulator && emulator.label) || status.override.emulator} override is active, but this game runs through the Goldberg loader — clear it so the watcher reads Goldberg's saves.`
              : "This game launches through the Goldberg emulator, so no emulator override is needed here.",
            body: null,
            actions: status.override ? (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="gb-override-clear"
                disabled={formLocked}
                onClick={clearOverride}
              >
                {ovBusy ? "Clearing…" : "Clear override"}
              </button>
            ) : null,
          })}
        {alerts}
      </div>
    );
  }

  if (active) {
    return (
      <div className="card gb-card" data-testid="goldberg-card">
        <div className="gb-head">
          <h2 className="card-title">{cardTitle}</h2>
          <span className="gb-pill is-on" data-testid="goldberg-state">Active · {emulator.label}</span>
          {actions}
        </div>
        <p className="muted-text" data-testid="goldberg-state-text">
          {`${status.override ? "Pinned" : "Detected"} the ${emulator.label} emulator${appidNote} — the achievement watcher reads its state files, so achievements track automatically.`}
        </p>
        {status.appidMismatch && (
          <p className="muted-text gb-note" data-testid="goldberg-mismatch">
            This executable advertises appid {status.detectedAppid}, but this game is {status.expectedAppid}. Check the
            launch executable in Edit game — the watcher ignores emulator state from another appid.
          </p>
        )}
        {status.tenokePending && (
          <p className="muted-text gb-note" data-testid="goldberg-hint">
            The Goldberg loader is installed but this TENOKE release still runs its own emulator DLL; tracking works
            through TENOKE. Finish the switch if you want Goldberg.
          </p>
        )}
        {defsNote}
        {blockerNote}
        {status.backup && (
          <p className="muted-text gb-note" data-testid="goldberg-backup-note">
            Original emulator files are backed up in <code>_msp-goldberg-backup</code> inside the game folder — you can
            switch back at any time.
          </p>
        )}
        {uplayR2 && uplayInfo && (
          <div className="gb-uplay" data-testid="uplay-box">
            <p className="muted-text gb-note" data-testid="uplay-state-text">{uplayText}</p>
            {uplayError && <div className="form-error" data-testid="uplay-error">{uplayError}</div>}
            {uplayMessage && <p className="muted-text gb-note" data-testid="uplay-message">{uplayMessage}</p>}
            {uplayInfo.canEnable && (
              <div className="gb-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="uplay-enable"
                  disabled={uplayBusy}
                  onClick={enableUplay}
                >
                  {uplayBusy ? "Enabling…" : uplayButtonLabel}
                </button>
              </div>
            )}
          </div>
        )}
        {alerts}
        {overrideBox}
      </div>
    );
  }

  let hint;
  if (emulator && emulator.id === "flt") {
    hint =
      "This release uses the FLT emulator, which doesn't record achievements. Switching to Goldberg runs the game through the Goldberg Steam emulator (no Steam client needed) so the achievement watcher can track unlocks.";
  } else if (emulator && emulator.id !== "unknown" && !emulator.supported) {
    hint = `${status.override ? "Pinned" : "Detected"} the ${emulator.label} emulator${appidNote}, which the achievement watcher can't read — switch to Goldberg to track achievements.`;
  } else if (emulator && emulator.id === "unknown") {
    hint =
      "Found a Steam app id but no emulator the watcher understands — switch to Goldberg (no Steam client needed) so achievements get tracked.";
  } else if (!status.payload) {
    const missing = (status.payloadMissing || []).filter(Boolean);
    hint = missing.length
      ? `The Goldberg payload is missing ${missing.join(", ")} for this build (expected in binaries/goldberg).`
      : "The Goldberg payload is missing from this build (expected in binaries/goldberg).";
  } else if (status.gogBuild === "galaxy") {
    hint =
      "This is a GOG Galaxy build with no Steam emulator installed. GOG achievements need the GOG Galaxy client running to unlock; a Goldberg switch only tracks achievements if this game also has a Steam client achievement mode.";
  } else if (status.gogBuild === "offline") {
    hint =
      "This is a GOG offline build with no Steam emulator installed. A Goldberg switch only tracks achievements if this game also has a Steam client achievement mode (some games have none on Steam either).";
  } else {
    hint =
      "No Steam emulator detected in this game folder. If this is a Windows Steam build, switch to Goldberg (no Steam client needed) so achievements get tracked. Existing saves keep working — the previous emulator's Steam ID is carried over.";
  }

  // a blocker note already explains why this family cannot be switched — don't say it twice
  if (status.blockedFromSwitch) hint = "";

  return (
    <div className="card gb-card" data-testid="goldberg-card">
      <div className="gb-head">
        <h2 className="card-title">{cardTitle}</h2>
        <span className="gb-pill" data-testid="goldberg-state">Not active</span>
        {actions}
      </div>
      {hint && (
        <p className="muted-text game-updates-line" data-testid="goldberg-hint">{hint}</p>
      )}
      {defsNote}
      {blockerNote}
      {manualHelp}
      {status.backup && (
        <p className="muted-text gb-note" data-testid="goldberg-backup-note">
          A Goldberg backup already exists in <code>_msp-goldberg-backup</code>; restoring it first is safe.
        </p>
      )}
      {alerts}
      {overrideBox}
    </div>
  );
}
