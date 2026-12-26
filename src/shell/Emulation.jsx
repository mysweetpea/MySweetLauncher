import { useCallback, useEffect, useState } from "react";
import { useSetting } from "./useSetting.js";
import { cleanError } from "./GameForm.jsx";

const api = () => window.electron.msp.emulation;
const launchApi = () => window.electron.msp.launch;

function ProfileModal({ platform, onClose, onSaved }) {
  const profile = platform.profile || {};
  const [form, setForm] = useState({
    name: profile.name || platform.emulatorName || "",
    executable: profile.executable || "",
    argsTemplate: profile.argsTemplate || platform.argsTemplate || "{rom}",
    configDir: profile.configDir || "",
    saveDirs: (profile.saveDirs || []).join("\n"),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bind = key => ({
    value: form[key],
    onChange: event => setForm(prev => ({ ...prev, [key]: event.target.value })),
  });

  const browseFile = async () => {
    try {
      const picked = await launchApi().pickExecutable();
      if (picked) setForm(prev => ({ ...prev, executable: picked }));
    } catch (e) {
      setError(cleanError(e));
    }
  };
  const browseConfig = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (picked) setForm(prev => ({ ...prev, configDir: picked }));
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await api().saveProfile(platform.key, {
        name: form.name,
        executable: form.executable,
        argsTemplate: form.argsTemplate,
        configDir: form.configDir,
        saveDirs: form.saveDirs
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean),
      });
      onSaved(next.platforms);
      onClose();
    } catch (e) {
      setError(cleanError(e));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div
        className="modal emu-modal"
        data-testid="emu-profile-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Emulator profile — ${platform.name}`}
      >
        <div className="modal-head">
          <h2>Emulator — {platform.name}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body emu-form">
          <label className="field field-wide">
            <span>Emulator name</span>
            <input data-testid="emu-name" placeholder="DuckStation" spellCheck={false} {...bind("name")} />
          </label>
          <label className="field field-wide">
            <span>Binary</span>
            <div className="import-path-row">
              <input
                data-testid="emu-executable"
                placeholder="/usr/bin/duckstation-qt"
                spellCheck={false}
                {...bind("executable")}
              />
              <button type="button" className="btn btn-sm" data-testid="emu-browse-executable" onClick={browseFile}>
                Browse…
              </button>
            </div>
          </label>
          <label className="field field-wide">
            <span>Arguments template</span>
            <input
              data-testid="emu-args"
              placeholder="-batch {rom}"
              spellCheck={false}
              {...bind("argsTemplate")}
            />
            <small className="muted-text">Placeholders: {"{rom}"} (ROM file), {"{romdir}"} (its folder), {"{config}"} (config folder).</small>
          </label>
          <label className="field field-wide">
            <span>Config folder (optional)</span>
            <div className="import-path-row">
              <input data-testid="emu-config" placeholder="Leave empty for the emulator default" spellCheck={false} {...bind("configDir")} />
              <button type="button" className="btn btn-sm" onClick={browseConfig}>
                Browse…
              </button>
            </div>
          </label>
          <label className="field field-wide">
            <span>Save folders (one per line)</span>
            <textarea data-testid="emu-savedirs" rows={3} spellCheck={false} {...bind("saveDirs")} />
          </label>
          {error && (
            <div className="form-error" data-testid="emu-save-error">
              {error}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose} data-testid="emu-cancel">
            Cancel
          </button>
          <button type="button" className="btn btn-primary" data-testid="emu-save" disabled={busy} onClick={save}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmulationPage({ query = "" } = {}) {
  const [roots, setRoots] = useSetting("mspRomRoots", ["/mnt/cloudstorage/roms"]);
  const [rootInput, setRootInput] = useState("");
  const [platforms, setPlatforms] = useState(null);
  const [busy, setBusy] = useState("");
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const state = await api().state();
      setPlatforms(state.platforms);
    } catch (e) {
      setError(cleanError(e));
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const addRoot = value => {
    const dir = String(value || "").trim();
    if (!dir) return;
    setRoots(roots.includes(dir) ? roots : [...roots, dir]);
    setRootInput("");
    setSummary(null);
  };

  const browseRoot = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (picked) addRoot(picked);
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const scan = async () => {
    setBusy("scan");
    setError("");
    setNotice("");
    try {
      const result = await api().scan({ roots });
      setSummary(result);
      setPlatforms(result.platforms);
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy("");
    }
  };

  const autodetect = async () => {
    setBusy("detect");
    setError("");
    setNotice("");
    try {
      const result = await api().autodetect();
      setPlatforms(result.platforms);
      setNotice(
        result.updated.length
          ? `Detected and saved emulator profiles for ${result.updated.length} console${result.updated.length === 1 ? "" : "s"}.`
          : "No new emulators found — set a binary manually if yours is in a custom location."
      );
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy("");
    }
  };

  const openSaves = async platform => {
    setNotice("");
    setError("");
    try {
      const result = await api().openSaves(platform.key);
      setNotice(`Opened saves folder: ${result.opened}`);
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const q = String(query || "").trim().toLowerCase();
  const ordered = platforms
    ? [...platforms]
        .filter(p => !q || [p.name, p.emulatorName, p.key].join(" ").toLowerCase().includes(q))
        .sort((a, b) => (b.games || 0) - (a.games || 0) || a.name.localeCompare(b.name))
    : [];

  return (
    <article className="page page-wide" data-testid="emulation-page">
      <div className="lib-head">
        <div>
          <div className="page-eyebrow">Consoles</div>
          <h1 className="page-title">Emulation</h1>
        </div>
        <div className="lib-head-actions">
          <button className="btn" data-testid="emu-autodetect" onClick={autodetect} disabled={busy === "detect"}>
            {busy === "detect" ? "Detecting…" : "Detect emulators"}
          </button>
          <button className="btn btn-primary" data-testid="emu-scan" onClick={scan} disabled={busy === "scan" || roots.length === 0}>
            {busy === "scan" ? "Scanning…" : "Scan ROMs"}
          </button>
        </div>
      </div>
      <p className="page-lede">
        ROM folders are scanned read-only. Each console launches through its emulator profile — the binary, the
        arguments template, and its save folders.
      </p>

      <section className="card emu-section" data-testid="emu-roots">
        <h2 className="card-title">ROM folders</h2>
        <p className="muted-text">
          Each subfolder is treated as a console folder (<code>ps1</code>, <code>ps3</code>, <code>switch</code>,{" "}
          <code>3ds</code>, <code>wii</code>, <code>gb-gba</code>, <code>ds</code>, <code>xbox360</code>…).
        </p>
        <div className="emu-roots">
          {roots.map(dir => (
            <div className="import-root-row" key={dir} data-testid="emu-root">
              <code>{dir}</code>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="emu-root-remove"
                onClick={() => {
                  setRoots(roots.filter(item => item !== dir));
                  setSummary(null);
                }}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="import-path-row">
            <input
              data-testid="emu-root-input"
              value={rootInput}
              placeholder="/path/to/roms"
              spellCheck={false}
              onChange={event => setRootInput(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addRoot(rootInput);
                }
              }}
            />
            <button type="button" className="btn btn-sm" data-testid="emu-root-add" onClick={() => addRoot(rootInput)}>
              Add
            </button>
            <button type="button" className="btn btn-sm" data-testid="emu-root-browse" onClick={browseRoot}>
              Browse…
            </button>
          </div>
        </div>
        {summary && (
          <div className="import-report emu-summary" data-testid="emu-scan-summary">
            <p className="import-summary-line" data-testid="emu-scan-line">
              Found <strong>{summary.total}</strong> ROM games — imported <strong>{summary.imported}</strong> · linked to
              existing <strong>{summary.linked}</strong> · already in library <strong>{summary.existing}</strong> · flagged
              missing <strong>{summary.missing}</strong>
            </p>
            <p className="muted-text" data-testid="emu-scan-platforms">
              {Object.entries(summary.perPlatform || {})
                .map(([key, count]) => {
                  const platform = (summary.platforms || []).find(item => item.key === key);
                  return `${platform ? platform.name : key}: ${count}`;
                })
                .join(" · ") || "No ROM games found"}
            </p>
            {summary.warnings.length > 0 && (
              <ul className="import-warnings" data-testid="emu-scan-warnings">
                {summary.warnings.slice(0, 8).map(warning => (
                  <li key={warning}>{warning}</li>
                ))}
                {summary.warnings.length > 8 && <li>…and {summary.warnings.length - 8} more</li>}
              </ul>
            )}
          </div>
        )}
      </section>

      {error && (
        <div className="form-error" data-testid="emu-error">
          {error}
        </div>
      )}
      {notice && (
        <p className="muted-text" data-testid="emu-notice">
          {notice}
        </p>
      )}

      <section className="card emu-section" data-testid="emu-platforms">
        <h2 className="card-title">Emulator setup</h2>
        <p className="muted-text">
          One profile per console. Press Play on a ROM game and it launches through the profile below — override the
          binary or arguments per game from the game's Launch options.
        </p>
        {!platforms ? (
          <p className="page-lede">Loading…</p>
        ) : ordered.length === 0 && q ? (
          <p className="muted-text" data-testid="emu-no-match">No console matches “{query}”.</p>
        ) : (
          <div className="emu-list">
            {ordered.map(platform => {
              const profile = platform.profile;
              const ready = Boolean(profile && profile.executable);
              return (
                <div className="emu-row" key={platform.key} data-testid={`emu-row-${platform.key}`}>
                  <div className="emu-row-main">
                    <div className="emu-row-name">{platform.name}</div>
                    <div className="emu-row-sub">
                      {platform.games} ROM game{platform.games === 1 ? "" : "s"} · default: {platform.emulatorName}
                    </div>
                  </div>
                  <div className="emu-row-path">
                    {ready ? (
                      <>
                        <div className="emu-row-name">{profile.name || platform.emulatorName}</div>
                        <code className="emu-path">{profile.executable}</code>
                      </>
                    ) : (
                      <span className="emu-missing">No emulator set — install {platform.emulatorName} or edit this profile</span>
                    )}
                  </div>
                  <code className="emu-path emu-args">{ready ? profile.argsTemplate : platform.argsTemplate}</code>
                  <div className="emu-row-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid={`emu-saves-${platform.key}`}
                      onClick={() => openSaves(platform)}
                    >
                      Saves
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid={`emu-edit-${platform.key}`}
                      onClick={() => setEditing(platform)}
                    >
                      Edit
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {editing && (
        <ProfileModal
          platform={editing}
          onClose={() => setEditing(null)}
          onSaved={next => {
            setPlatforms(next);
            setEditing(null);
          }}
        />
      )}
    </article>
  );
}
