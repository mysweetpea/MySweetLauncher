import { useEffect, useState } from "react";
import { cleanError } from "./GameForm.jsx";
import Select from "./Select.jsx";

const api = () => window.electron.msp.library;
const launchApi = () => window.electron.msp.launch;

const RUNNERS = [
  { id: "native", label: "Native (Linux)" },
  { id: "proton", label: "Proton (GE-Proton via umu-run)" },
  { id: "wine", label: "Wine" },
  { id: "steam", label: "Steam (steam://rungameid/<appid>)" },
  { id: "emulator", label: "Emulator (profile for the ROM console)" },
  { id: "command", label: "Command line (/bin/sh -c)" },
];

function envToLines(env) {
  if (!env || typeof env !== "object") return "";
  return Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function linesToEnv(text) {
  const env = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) throw new Error(`Environment lines must look like KEY=value: ${line}`);
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function formFromGame(game) {
  const config = game?.launchConfig || {};
  return {
    runner: config.runner || "native",
    executable: config.executable || "",
    args: config.args || "",
    workingDir: config.workingDir || "",
    prefix: config.prefix || "",
    env: envToLines(config.env),
  };
}

export default function LaunchOptions({ open, game, onClose, onSaved }) {
  const [form, setForm] = useState(() => formFromGame(game));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(formFromGame(game));
      setError("");
      setSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, game?.id]);

  if (!open || !game) return null;

  const bind = key => ({
    value: form[key],
    onChange: event => setForm(prev => ({ ...prev, [key]: event.target.value })),
  });

  const pickExecutable = async () => {
    try {
      const picked = await launchApi().pickExecutable();
      if (picked) setForm(prev => ({ ...prev, executable: picked }));
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const pickDirectory = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (picked) setForm(prev => ({ ...prev, workingDir: picked }));
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const handleSubmit = async event => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const env = linesToEnv(form.env);
      await api().update(game.id, {
        launchConfig: {
          runner: form.runner,
          executable: form.executable,
          args: form.args,
          workingDir: form.workingDir,
          prefix: form.prefix,
          env,
        },
      });
      onSaved?.();
    } catch (e) {
      setError(cleanError(e));
      setSaving(false);
    }
  };

  const isWindowsRunner = form.runner === "proton" || form.runner === "wine";

  return (
    <div className="modal-backdrop">
      <form
        className="modal launch-modal"
        data-testid="launch-options"
        role="dialog"
        aria-modal="true"
        aria-label="Launch options"
        onSubmit={handleSubmit}
      >
        <div className="modal-head">
          <h2>Launch options — {game.name}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {error && (
          <div className="form-error" data-testid="lo-error">
            {error}
          </div>
        )}
        <div className="modal-body">
          <label className="field">
            <span>Runner</span>
            <Select data-testid="lo-runner" {...bind("runner")}>
              {RUNNERS.map(runner => (
                <option key={runner.id} value={runner.id}>
                  {runner.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="field">
            <span>{form.runner === "command" ? "Command line" : "Executable"}</span>
            <div className="launch-row">
              <input
                data-testid="lo-executable"
                value={form.executable}
                onChange={event => setForm(prev => ({ ...prev, executable: event.target.value }))}
                placeholder={
                  form.runner === "command" ? "echo hello && sleep 5" : "/path/to/game or game.exe"
                }
                spellCheck={false}
              />
              {form.runner !== "command" && (
                <button type="button" className="btn btn-sm" data-testid="lo-pick-executable" onClick={pickExecutable}>
                  Browse…
                </button>
              )}
            </div>
          </label>
          <label className="field field-wide">
            <span>Arguments</span>
            <input
              data-testid="lo-args"
              {...bind("args")}
              placeholder='--fullscreen "two words"'
              spellCheck={false}
            />
          </label>
          <label className="field">
            <span>Working directory</span>
            <div className="launch-row">
              <input data-testid="lo-workdir" {...bind("workingDir")} spellCheck={false} />
              <button type="button" className="btn btn-sm" data-testid="lo-pick-workdir" onClick={pickDirectory}>
                Browse…
              </button>
            </div>
          </label>
          <label className="field">
            <span>Prefix{isWindowsRunner ? " (WINEPREFIX / Proton prefix)" : " (Wine/Proton only)"}</span>
            <input
              data-testid="lo-prefix"
              {...bind("prefix")}
              placeholder="default: launcher prefixes folder"
              spellCheck={false}
            />
          </label>
          <label className="field field-wide">
            <span>Environment (one KEY=value per line)</span>
            <textarea
              data-testid="lo-env"
              rows={3}
              {...bind("env")}
              placeholder="MANGOHUD=1"
              spellCheck={false}
            />
          </label>
          {form.runner === "proton" && (
            <p className="muted-text field-wide">
              Proton uses the newest GE-Proton found in compatibilitytools.d; set PROTONPATH above to
              pick a specific build. Requires umu-run.
            </p>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" data-testid="lo-save" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
