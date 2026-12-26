import { useEffect, useMemo, useState } from "react";
import Select from "./Select.jsx";

const api = () => window.electron?.msp?.recomp;

/**
 * RecompLauncher source (VG-01): browse the RecompLauncher catalog, install a
 * release from GitHub (digest-verified, via Gopeed), or point at an extracted
 * recomp folder; then map its recomplauncher.json inputs and add it to the library.
 */
export default function RecompImport({ open, onClose, onImported }) {
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [manifest, setManifest] = useState(null);
  const [inputs, setInputs] = useState({});
  const [program, setProgram] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setMessage("");
    setManifest(null);
    setInputs({});
    setCatalogError("");
    if (api() && !catalog) {
      api()
        .catalog()
        .then(setCatalog)
        .catch(e => setCatalogError(e.message || String(e)));
    }
  }, [open, catalog]);

  const matches = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    const apps = catalog.apps || [];
    const filtered = q
      ? apps.filter(a => `${a.name} ${a.game} ${a.blurb} ${a.repo}`.toLowerCase().includes(q))
      : apps;
    return filtered.slice(0, 40);
  }, [catalog, query]);

  if (!open) return null;

  const openFolder = async () => {
    setError("");
    setMessage("");
    try {
      const folder = await api().pickFolder("Choose the extracted recomp folder");
      if (!folder) return;
      const info = await api().inspect(folder);
      setManifest(info);
      setProgram(info.program || "");
      setInputs({});
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  const install = async app => {
    setBusy(app.repo);
    setError("");
    setMessage("");
    try {
      const result = await api().install({ repo: app.repo });
      if (!result) {
        setBusy("");
        return; // cancelled
      }
      if (!result.manifestFolder) {
        throw new Error(`Downloaded ${result.asset} to ${result.dest}, but no recomplauncher.json was found — add it as a native game manually.`);
      }
      const info = await api().inspect(result.manifestFolder);
      setManifest(info);
      setProgram(info.program || "");
      setInputs({});
      setMessage(`Downloaded and verified ${result.asset} (${result.tag})`);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy("");
    }
  };

  const pickInput = async input => {
    setError("");
    try {
      const folder = await api().pickFolder(`Choose the ${input.label || input.id} folder`);
      if (!folder) return;
      setInputs(prev => ({ ...prev, [input.id]: folder }));
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  const addToLibrary = async () => {
    setBusy("import");
    setError("");
    try {
      const result = await api().importManifest({ folder: manifest.folder, inputs, program });
      setMessage(`Added "${result.name}" to your library.`);
      onImported && onImported(result);
      setManifest(null);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="modal-backdrop" data-testid="recomp-modal" role="dialog" aria-label="RecompLauncher">
      <div className="modal">
        <div className="modal-head">
          <h2>Recomps</h2>
          <button type="button" className="btn btn-sm" data-testid="recomp-close" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body">
          {error && <div className="form-error" data-testid="recomp-error">{error}</div>}
          {message && <p className="muted-text" data-testid="recomp-message">{message}</p>}

          {!manifest && (
            <>
              <p className="page-lede">
                Static-recomp PC ports: bring your own copy of the game. Install straight from the developer&apos;s
                GitHub release (checksum-verified), or open a recomp folder you already have.
              </p>
              <div className="recomp-actions">
                <button type="button" className="btn" data-testid="recomp-open-folder" onClick={openFolder}>
                  Open a recomp folder…
                </button>
              </div>

              {catalogError && (
                <p className="muted-text" data-testid="recomp-catalog-error">
                  Catalog unavailable: {catalogError}
                </p>
              )}
              {!catalog && !catalogError && (
                <p className="muted-text" data-testid="recomp-catalog-loading">Loading the RecompLauncher catalog…</p>
              )}
              {catalog && (
                <>
                  <input
                    type="search"
                    className="lib-search recomp-search"
                    placeholder="Search recomps…"
                    data-testid="recomp-search"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                  />
                  <div className="recomp-list" data-testid="recomp-list">
                    {matches.map(app => (
                      <div key={app.repo} className="recomp-item" data-testid="recomp-app">
                        <div className="recomp-item-main">
                          <div className="recomp-item-name">
                            {app.name}
                            {app.version ? <span className="recomp-version">v{app.version}</span> : null}
                          </div>
                          <div className="muted-text recomp-item-sub">
                            {app.game} · {app.size || "?"} · {app.license || "?"}
                          </div>
                          <div className="muted-text recomp-item-blurb">{app.blurb}</div>
                          {app.needs ? <div className="muted-text recomp-item-needs">Needs: {app.needs}</div> : null}
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="recomp-install"
                          disabled={Boolean(busy)}
                          onClick={() => install(app)}
                        >
                          {busy === app.repo ? "Downloading…" : "Install"}
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {manifest && (
            <>
              <h3 className="card-title">{manifest.name}</h3>
              <p className="muted-text">
                {manifest.repo || "Local recomp"} · {manifest.folder}
              </p>
              {manifest.programOptions.length > 1 && (
                <label className="recomp-field">
                  <span>Start program</span>
                  <Select data-testid="recomp-program" value={program} onChange={event => setProgram(event.target.value)}>
                    {manifest.programOptions.map(name => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              {manifest.inputs.length === 0 && (
                <p className="muted-text" data-testid="recomp-no-inputs">
                  This recomp needs no extra folders — you can add it straight away.
                </p>
              )}
              {manifest.inputs.map(input => (
                <div key={input.id} className="recomp-input" data-testid={`recomp-input-${input.id}`}>
                  <div>
                    <strong>{input.label || input.id}</strong>
                    {input.optional ? <span className="muted-text"> (optional)</span> : null}
                    <div className="muted-text recomp-input-path">
                      {inputs[input.id] || "No folder chosen"}
                    </div>
                  </div>
                  <button type="button" className="btn btn-sm" data-testid={`recomp-pick-${input.id}`} onClick={() => pickInput(input)}>
                    Choose folder…
                  </button>
                </div>
              ))}
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="recomp-add"
                  disabled={Boolean(busy)}
                  onClick={addToLibrary}
                >
                  {busy === "import" ? "Adding…" : "Add to library"}
                </button>
                <button type="button" className="btn" onClick={() => setManifest(null)}>
                  Back
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
