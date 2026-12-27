import { useEffect, useState } from "react";
import { useSetting } from "./useSetting.js";
import { cleanError } from "./GameForm.jsx";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import { beginActivity } from "./integration.mjs";

const api = () => window.electron.msp.importLibraries;
const launchApi = () => window.electron.msp.launch;

const SOURCES = [
  {
    id: "steam",
    title: "Steam",
    blurb: "Installed Steam games from every library folder — launches through steam://",
  },
  {
    id: "epic",
    title: "Epic Games",
    blurb: "Official Epic Games Launcher titles (plus Heroic Epic titles, which keep Heroic's launch config)",
  },
  {
    id: "heroic",
    title: "Heroic (Epic + GOG)",
    blurb: "Installed Epic and GOG titles from Heroic's config",
  },
  {
    id: "lutris",
    title: "Lutris",
    blurb: "Installed Lutris games from its library database (pga.db) — also catches EA App / Ubisoft Connect prefixes",
  },
  {
    id: "folders",
    title: "Folder scan",
    blurb: "User-added folders — one folder = one game, executable found by heuristic",
  },
];

function Preview({ source, preview }) {
  return (
    <div className="import-report import-source-report" data-testid={`${source.id}-preview`}>
      <p className="import-summary-line" data-testid={`${source.id}-preview-line`}>
        <strong>{preview.total}</strong> found · <strong>{preview.newCount}</strong> new ·{" "}
        <strong>{preview.linkedCount}</strong> linked to existing ·{" "}
        <strong>{preview.existingCount}</strong> already imported
        {preview.missingCount > 0 && (
          <>
            {" "}
            · <strong>{preview.missingCount}</strong> will be flagged missing
          </>
        )}
      </p>
      {preview.newNames.length > 0 && (
        <p className="muted-text">New: {preview.newNames.join(", ")}</p>
      )}
      {preview.linkedNames.length > 0 && (
        <p className="muted-text">Linked to existing games: {preview.linkedNames.join(", ")}</p>
      )}
      {preview.missingNames.length > 0 && (
        <p className="muted-text">Missing: {preview.missingNames.join(", ")}</p>
      )}
      {preview.warnings.length > 0 && (
        <ul className="import-warnings">
          {preview.warnings.slice(0, 8).map(warning => (
            <li key={warning}>{warning}</li>
          ))}
          {preview.warnings.length > 8 && <li>…and {preview.warnings.length - 8} more</li>}
        </ul>
      )}
    </div>
  );
}

export default function LibraryImport({ open, onClose, onImported }) {
  const [folders, setFolders] = useSetting("mspImportFolders", []);
  const [rootInput, setRootInput] = useState("");
  const [state, setState] = useState({});

  useEffect(() => {
    if (open) {
      setState({});
      setRootInput("");
    }
  }, [open]);

  if (!open) return null;

  const entry = id => state[id] || {};
  const patch = (id, next) => setState(prev => ({ ...prev, [id]: { ...(prev[id] || {}), ...next } }));

  const scan = async source => {
    patch(source, { busy: "scan", error: "", result: null });
    const task = beginActivity(`import-scan-${source}`, `Checking ${SOURCES.find(item => item.id === source)?.title || source}…`, {
      detail: "Looking for installed games",
    });
    try {
      const preview = await api().scan({ source, roots: source === "folders" ? folders : undefined });
      patch(source, { preview, busy: "" });
    } catch (e) {
      patch(source, { error: cleanError(e), busy: "" });
    } finally {
      task.end();
    }
  };

  const run = async source => {
    patch(source, { busy: "import", error: "" });
    const task = beginActivity(`import-run-${source}`, `Importing ${SOURCES.find(item => item.id === source)?.title || source} games…`, {
      detail: "Adding to your library",
    });
    try {
      const result = await api().run({ source, roots: source === "folders" ? folders : undefined });
      patch(source, { result, preview: null, busy: "" });
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
      onImported?.(result);
    } catch (e) {
      patch(source, { error: cleanError(e), busy: "" });
    } finally {
      task.end();
    }
  };

  const addRoot = value => {
    const dir = String(value || "").trim();
    if (!dir) return;
    setFolders(folders.includes(dir) ? folders : [...folders, dir]);
    setRootInput("");
    patch("folders", { preview: null, result: null });
  };

  const browseRoot = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (picked) addRoot(picked);
    } catch (e) {
      patch("folders", { error: cleanError(e) });
    }
  };

  const removeRoot = dir => {
    setFolders(folders.filter(item => item !== dir));
    patch("folders", { preview: null, result: null });
  };

  const canScan = id => !entry(id).busy && (id !== "folders" || folders.length > 0);

  return (
    <div className="modal-backdrop">
      <div
        className="modal import-modal"
        data-testid="library-import"
        role="dialog"
        aria-modal="true"
        aria-label="Import libraries"
      >
        <div className="modal-head">
          <h2>Import libraries</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body import-body">
          {SOURCES.map(source => {
            const current = entry(source.id);
            return (
              <section className="import-source" key={source.id} data-testid={`src-${source.id}`}>
                <div className="import-source-head">
                  <h3>{source.title}</h3>
                  <p className="muted-text">{source.blurb}</p>
                </div>

                {source.id === "folders" && (
                  <div className="import-roots field-wide">
                    {folders.map(dir => (
                      <div className="import-root-row" key={dir} data-testid="fi-root">
                        <code>{dir}</code>
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="fi-root-remove"
                          onClick={() => removeRoot(dir)}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <div className="import-path-row">
                      <input
                        data-testid="fi-root-input"
                        value={rootInput}
                        placeholder="/path/to/games"
                        spellCheck={false}
                        onChange={event => setRootInput(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addRoot(rootInput);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="fi-root-add"
                        onClick={() => addRoot(rootInput)}
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="fi-root-browse"
                        onClick={browseRoot}
                      >
                        Browse…
                      </button>
                    </div>
                  </div>
                )}

                <div className="import-actions field-wide">
                  <button
                    type="button"
                    className="btn"
                    data-testid={`${source.id}-scan`}
                    onClick={() => scan(source.id)}
                    disabled={!canScan(source.id)}
                  >
                    {current.busy === "scan" ? "Scanning…" : "Scan"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-testid={`${source.id}-import`}
                    onClick={() => run(source.id)}
                    disabled={!canScan(source.id)}
                  >
                    {current.busy === "import" ? "Importing…" : "Import"}
                  </button>
                </div>

                {current.error && (
                  <div className="form-error import-full" data-testid={`${source.id}-error`}>
                    {current.error}
                  </div>
                )}

                {current.preview && <Preview source={source} preview={current.preview} />}

                {current.result && (
                  <div className="import-report import-source-report" data-testid={`${source.id}-result`}>
                    <p className="import-summary-line" data-testid={`${source.id}-result-line`}>
                      Imported <strong>{current.result.imported}</strong> · linked to existing{" "}
                      <strong>{current.result.linked}</strong> · already imported{" "}
                      <strong>{current.result.existing}</strong> · flagged missing{" "}
                      <strong>{current.result.missing}</strong>
                      {Number(current.result.failedCount) > 0 && (
                        <>
                          {" "}· failed <strong>{current.result.failedCount}</strong>
                        </>
                      )}
                    </p>
                    {Array.isArray(current.result.failed) && current.result.failed.length > 0 && (
                      <ul className="import-warnings">
                        {current.result.failed.slice(0, 5).map((item, index) => (
                          <li key={`${item.source}:${item.name}:${index}`}>{item.name}: {item.error}</li>
                        ))}
                        {current.result.failed.length > 5 && (
                          <li>…and {current.result.failed.length - 5} more</li>
                        )}
                      </ul>
                    )}
                    {current.result.warnings.length > 0 && (
                      <ul className="import-warnings">
                        {current.result.warnings.slice(0, 8).map(warning => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose} data-testid="fi-close">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
