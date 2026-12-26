import { useEffect, useState } from "react";
import { useSetting } from "./useSetting.js";
import { cleanError } from "./GameForm.jsx";

const api = () => window.electron.msp.playnite;

export default function PlayniteImport({ open, onClose, onImported }) {
  const [savedPath, setSavedPath] = useSetting("mspPlayniteBackupPath", "");
  const [backupPath, setBackupPath] = useState(savedPath);
  const [report, setReport] = useState(null);
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");
  const [extReport, setExtReport] = useState(null);
  const [extSummary, setExtSummary] = useState(null);
  const [extBusy, setExtBusy] = useState("");
  const [extError, setExtError] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    setBackupPath(savedPath);
    setError("");
    setSummary(null);
    setProgress(null);
    setExtReport(null);
    setExtSummary(null);
    setExtError("");
    const unsubscribe = api()?.onProgress?.(setProgress);
    return () => {
      if (typeof unsubscribe === "function") unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const browse = async () => {
    try {
      const picked = await api().pickBackup();
      if (picked) {
        setBackupPath(picked);
        setReport(null);
        setSummary(null);
        setError("");
        setProgress(null);
      }
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const scan = async () => {
    const path = backupPath.trim();
    setSavedPath(path);
    setBusy("scan");
    setError("");
    setSummary(null);
    try {
      setReport(await api().scan(path));
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy("");
    }
  };

  const runImport = async () => {
    const path = backupPath.trim();
    setSavedPath(path);
    setBusy("import");
    setError("");
    setSummary(null);
    setProgress({ processed: 0, total: report?.total || 0, imported: 0 });
    try {
      const result = await api().importBackup(path);
      setSummary(result);
      onImported?.();
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy("");
      setProgress(null);
    }
  };

  const scanExt = async () => {
    const path = backupPath.trim();
    setSavedPath(path);
    setExtBusy("scan");
    setExtError("");
    setExtSummary(null);
    try {
      setExtReport(await api().scanExtensions(path));
    } catch (e) {
      setExtError(cleanError(e));
    } finally {
      setExtBusy("");
    }
  };

  const importExt = async () => {
    const path = backupPath.trim();
    setSavedPath(path);
    setExtBusy("import");
    setExtError("");
    setExtSummary(null);
    try {
      setExtSummary(await api().importExtensions(path));
      onImported?.();
    } catch (e) {
      setExtError(cleanError(e));
    } finally {
      setExtBusy("");
    }
  };

  const importPercent =
    progress && progress.total ? Math.round((progress.processed / progress.total) * 100) : 0;

  return (
    <div className="modal-backdrop">
      <div
        className="modal import-modal"
        data-testid="playnite-import"
        role="dialog"
        aria-modal="true"
        aria-label="Import from Playnite"
      >
        <div className="modal-head">
          <h2>Import from Playnite</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body import-body">
          {error && <div className="form-error import-full">{error}</div>}

          <div className="field field-wide">
            <span>Playnite backup folder (contains library/games.db)</span>
            <div className="import-path-row">
              <input
                data-testid="pi-path"
                value={backupPath}
                placeholder="/path/to/playnite-backup"
                spellCheck={false}
                onChange={event => setBackupPath(event.target.value)}
              />
              <button
                type="button"
                className="btn"
                data-testid="pi-browse"
                onClick={browse}
                disabled={Boolean(busy)}
              >
                Choose folder…
              </button>
            </div>
          </div>

          <div className="import-actions field-wide">
            <button
              type="button"
              className="btn"
              data-testid="pi-scan"
              onClick={scan}
              disabled={Boolean(busy) || !backupPath.trim()}
            >
              {busy === "scan" ? "Scanning…" : "Scan backup (dry run)"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="pi-import"
              onClick={runImport}
              disabled={Boolean(busy) || !backupPath.trim()}
            >
              {busy === "import" ? "Importing…" : "Import games"}
            </button>
          </div>

          {busy === "import" && progress && (
            <div className="import-progress field-wide" data-testid="pi-progress">
              <div className="import-progress-bar">
                <span style={{ width: `${importPercent}%` }} />
              </div>
              <span className="muted-text">
                {progress.processed} / {progress.total} games — imported {progress.imported}
              </span>
            </div>
          )}

          {report && !summary && (
            <div className="import-report field-wide" data-testid="pi-report">
              <p className="import-summary-line" data-testid="pi-report-line">
                <strong>{report.total}</strong> games in backup · <strong>{report.alreadyInLibrary}</strong>{" "}
                already in library · <strong>{report.newGames}</strong> new
              </p>
              <div className="import-table-wrap">
                <table className="import-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>In backup</th>
                      <th>Imported</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.fields.map(field => (
                      <tr key={field.key}>
                        <td>{field.label}</td>
                        <td>{field.present}</td>
                        <td className={field.present > 0 && field.mapped < field.present ? "import-low" : ""}>
                          {field.mapped}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted-text" data-testid="pi-mapped">
                Core-field coverage: {report.mappedPercent}%
              </p>
              {report.unmapped.length > 0 && (
                <details className="import-unmapped">
                  <summary>Not imported yet ({report.unmapped.length} Playnite fields)</summary>
                  <ul>
                    {report.unmapped.map(item => (
                      <li key={item.field}>
                        {item.field} — {item.count}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {report.logos > 0 && (
                <p className="muted-text">
                  {report.logos} ExtraMetadata logo files found — not imported (no logo slot yet)
                </p>
              )}
              {report.warnings.length > 0 && (
                <ul className="import-warnings" data-testid="pi-warnings">
                  {report.warnings.map(warning => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {summary && (
            <div className="import-report field-wide" data-testid="pi-summary">
              <p className="import-summary-line" data-testid="pi-summary-line">
                Imported <strong>{summary.imported}</strong> games · skipped{" "}
                <strong>{summary.skipped}</strong> already in library · failed{" "}
                <strong>{summary.failed}</strong>
              </p>
              {summary.failures.length > 0 && (
                <ul className="import-warnings">
                  {summary.failures.map(failure => (
                    <li key={failure}>{failure}</li>
                  ))}
                </ul>
              )}
              {summary.warnings.length > 0 && (
                <ul className="import-warnings">
                  {summary.warnings.map(warning => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="import-report field-wide" data-testid="pi-ext-section">
            <h3 className="import-subhead">Playnite extensions data (optional)</h3>
            <p className="muted-text">
              Imports Playnite Achievements (definitions, unlocks, icons), HowLongToBeat tracking list,
              SystemChecker hardware profile + per-game requirements and the Goldberg runtime payload.
            </p>
            {extError && <div className="form-error">{extError}</div>}
            <div className="import-actions">
              <button
                type="button"
                className="btn"
                data-testid="pi-ext-scan"
                onClick={scanExt}
                disabled={Boolean(extBusy) || !backupPath.trim()}
              >
                {extBusy === "scan" ? "Scanning…" : "Scan extensions data"}
              </button>
              <button
                type="button"
                className="btn"
                data-testid="pi-ext-import"
                onClick={importExt}
                disabled={Boolean(extBusy) || !backupPath.trim()}
              >
                {extBusy === "import" ? "Importing…" : "Import extensions data"}
              </button>
            </div>
            {extReport && (
              <ul className="import-ext-list" data-testid="pi-ext-report">
                <li data-testid="pi-ext-ach">
                  Playnite Achievements:{" "}
                  {extReport.achievements && extReport.achievements.available
                    ? `${extReport.achievements.matchedGames} library games · ${extReport.achievements.definitions} definitions · ${extReport.achievements.unlocked} unlocked · ${extReport.achievements.progress || 0} progress rows · ${extReport.achievements.manualLinks || 0} manual links · providers ${extReport.achievements.providers.join(", ")}`
                    : "not found"}
                </li>
                <li data-testid="pi-ext-scrobbler">
                  Game Scrobbler:{" "}
                  {extReport.scrobbler && extReport.scrobbler.available
                    ? `${extReport.scrobbler.matched} matched games · ${extReport.scrobbler.withPlaytime} with playtime · ${Math.round((extReport.scrobbler.totalSeconds || 0) / 3600)}h recorded`
                    : "not found"}
                </li>
                <li data-testid="pi-ext-hltb">
                  HowLongToBeat: {extReport.hltb?.available ? `${extReport.hltb.titles} tracked titles` : "not found"}
                </li>
                <li data-testid="pi-ext-system">
                  SystemChecker:{" "}
                  {extReport.systemChecker?.available
                    ? `${extReport.systemChecker.machine?.name || "PC"} — ${extReport.systemChecker.machine?.cpu || ""} / ${extReport.systemChecker.machine?.gpu || ""} · ${extReport.systemChecker.requirementsNonEmpty} games with requirements (${extReport.systemChecker.matchedLibraryGames} in library)`
                    : "not found"}
                </li>
                <li data-testid="pi-ext-goldberg">
                  Steam Emu Utility (Goldberg runtime):{" "}
                  {extReport.goldberg?.available
                    ? `${extReport.goldberg.files} files, ${(extReport.goldberg.bytes / (1024 * 1024)).toFixed(1)} MB`
                    : "not found"}
                </li>
                {(extReport.notes || []).map(note => (
                  <li key={note} className="muted-text">
                    {note}
                  </li>
                ))}
              </ul>
            )}
            {extSummary && (
              <p className="import-summary-line" data-testid="pi-ext-summary">
                Imported: {extSummary.achievements?.definitions || 0} achievement definitions ·{" "}
                {extSummary.achievements?.unlocks || 0} new unlocks · {extSummary.achievements?.iconsCopied || 0} icons ·{" "}
                {extSummary.achievements?.progressRows || 0} progress rows for {extSummary.achievements?.games || 0} games · Game
                Scrobbler {extSummary.scrobbler?.matched || 0} games / {extSummary.scrobbler?.playtimeApplied || 0} with playtime ·
                HLTB {extSummary.hltb?.titles || 0} titles · SystemChecker {extSummary.systemChecker?.requirements || 0} requirements ·
                Goldberg {extSummary.goldberg?.files || 0} files
              </p>
            )}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose} data-testid="pi-close">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
