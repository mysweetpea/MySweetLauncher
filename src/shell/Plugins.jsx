import { useCallback, useEffect, useState } from "react";
import { getPluginHost } from "./pluginHost.mjs";
import Select from "./Select.jsx";

const pluginsApi = () => window.electron.plugins;

const clean = error =>
  String((error && error.message) || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/** Boots the plugin host, renders plugin toasts, and keeps the action list current. */
export function PluginRuntime() {
  const [snapshot, setSnapshot] = useState({ toasts: [], actions: [], errors: [], loaded: [] });

  useEffect(() => {
    const host = getPluginHost();
    const unsubscribe = host.subscribe(setSnapshot);
    host.boot();
    return unsubscribe;
  }, []);

  if (snapshot.toasts.length === 0) return null;
  return (
    <div className="plugin-toasts" data-testid="plugin-toasts">
      {snapshot.toasts.map(toast => (
        <div
          key={toast.id}
          className="plugin-toast"
          data-testid="plugin-toast"
          onClick={() => getPluginHost().dismissToast(toast.id)}
        >
          <span className="plugin-toast-name">{toast.pluginId}</span>
          <span className="plugin-toast-text">{toast.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Plugin `gameScreen.addAction` buttons that apply to this game. */
export function usePluginActions(game) {
  const [actions, setActions] = useState([]);

  useEffect(() => {
    const host = getPluginHost();
    return host.subscribe(snap => {
      if (!game) {
        setActions([]);
        return;
      }
      setActions(
        snap.actions.filter(action => {
          try {
            return action.when(game);
          } catch {
            return false;
          }
        })
      );
    });
  }, [game]);

  return actions;
}

function SettingControl({ plugin, setting, values, onChange }) {
  const value = values[setting.key];
  const testId = `pl-setting-${plugin.id}-${setting.key}`;
  if (setting.type === "boolean") {
    return (
      <label className="row pl-setting">
        <input
          type="checkbox"
          data-testid={testId}
          checked={Boolean(value)}
          onChange={event => onChange(plugin.id, setting.key, event.target.checked)}
        />
        <span>
          <strong>{setting.label}</strong>
          {setting.description ? <span className="hint"> — {setting.description}</span> : null}
        </span>
      </label>
    );
  }
  if (setting.type === "select") {
    return (
      <label className="field pl-setting">
        <span>{setting.label}</span>
        <Select data-testid={testId} value={value} onChange={event => onChange(plugin.id, setting.key, event.target.value)}>
          {(setting.options || []).map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </label>
    );
  }
  if (setting.type === "number") {
    return (
      <label className="field pl-setting">
        <span>{setting.label}</span>
        <input
          type="number"
          data-testid={testId}
          value={value}
          min={setting.min}
          max={setting.max}
          onChange={event => onChange(plugin.id, setting.key, Number(event.target.value))}
        />
      </label>
    );
  }
  return (
    <label className="field pl-setting">
      <span>{setting.label}</span>
      <input
        type="text"
        data-testid={testId}
        value={value ?? ""}
        placeholder={setting.placeholder || ""}
        onChange={event => onChange(plugin.id, setting.key, event.target.value)}
      />
    </label>
  );
}

export function PluginsPage() {
  const [data, setData] = useState(null);
  const [registry, setRegistry] = useState(null);
  const [regError, setRegError] = useState("");
  const [regLoading, setRegLoading] = useState(false);
  const [pick, setPick] = useState(null);
  const [confirmId, setConfirmId] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await pluginsApi().list());
    } catch (e) {
      setError(clean(e));
    }
  }, []);

  const loadRegistry = useCallback(async force => {
    setRegLoading(true);
    setRegError("");
    try {
      setRegistry(await pluginsApi().registry(force === true));
    } catch (e) {
      setRegistry(null);
      setRegError(clean(e));
    } finally {
      setRegLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    loadRegistry(false);
  }, [load, loadRegistry]);

  const run = async (id, fn, okMessage) => {
    setBusy(id);
    setError("");
    setMessage("");
    try {
      await fn();
      await getPluginHost().reload();
      await pluginsApi().changed?.();
      await load();
      if (okMessage) setMessage(okMessage);
    } catch (e) {
      setError(clean(e));
    } finally {
      setBusy("");
    }
  };

  const toggle = (id, enabled) => run(id, () => pluginsApi().setEnabled(id, enabled), `${id} ${enabled ? "enabled" : "disabled"}`);

  const changeSetting = async (id, key, value) => {
    try {
      const values = await getPluginHost().setSetting(id, key, value);
      setData(prev => (prev ? { ...prev, plugins: prev.plugins.map(p => (p.id === id ? { ...p, settingsValues: values } : p)) } : prev));
    } catch (e) {
      setError(clean(e));
    }
  };

  const uninstall = id => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId("");
    run(id, () => pluginsApi().uninstall(id), `Uninstalled ${id}`);
  };

  const install = id =>
    run(id, async () => {
      await pluginsApi().install(id);
      await loadRegistry(true);
    }, `Installed ${id}`);

  const pickFolder = async () => {
    setError("");
    try {
      const picked = await pluginsApi().pickFolder();
      if (picked) setPick(picked);
    } catch (e) {
      setError(clean(e));
    }
  };

  const installPicked = () => {
    if (!pick) return;
    const picked = pick;
    run("folder", () => pluginsApi().installFolder(picked.token), `Installed ${picked.name} ${picked.version} from folder`);
    setPick(null);
  };

  const setSource = async source => {
    setError("");
    try {
      await pluginsApi().setRegistrySource(source);
      await load();
      await loadRegistry(true);
    } catch (e) {
      setError(clean(e));
    }
  };

  const permissionsText = perms => {
    const map = (data && data.permissions) || {};
    return perms.map(permission => `${permission} — ${map[permission] || permission}`).join(" · ");
  };

  return (
    <article className="page page-wide" data-testid="plugins-page">
      <div className="page-eyebrow">Extension surface</div>
      <h1 className="page-title">Plugins</h1>
      <p className="page-lede">
        JavaScript plugins run inside MySweetLauncher with a permission-checked bridge to the main process. A
        plugin is a folder with a <code>manifest.json</code> and a script exporting{" "}
        <code>{"{ start(ascendara) }"}</code> — see <code>docs/plugins.md</code>.
      </p>

      {data && data.safeMode && (
        <p className="form-error" data-testid="pl-safe-mode">
          Safe mode is on — every plugin is disabled for this launch.
        </p>
      )}
      {(message || error) && (
        <p className={error ? "form-error" : "muted-text"} data-testid="pl-msg">
          {error || message}
        </p>
      )}

      <div className="pl-toolbar">
        <button type="button" className="btn" data-testid="pl-open-folder" onClick={() => pluginsApi().openFolder?.()}>
          Open plugins folder
        </button>
        <button type="button" className="btn" data-testid="pl-pick-folder" onClick={pickFolder}>
          Install from folder…
        </button>
        <span className="muted-text pl-version">
          v{data?.appVersion || "…"} · plugin API v{data?.apiVersion ?? "…"}
        </span>
      </div>

      {pick && (
        <div className="card pl-prompt" data-testid="pl-prompt">
          <h2 className="card-title">
            Install {pick.name} {pick.version}?
          </h2>
          <p className="muted-text">
            by {pick.author}
            {pick.description ? ` — ${pick.description}` : ""} · {(pick.files || []).length} files
          </p>
          {pick.permissions?.length > 0 && <p className="muted-text">Asks for: {permissionsText(pick.permissions)}</p>}
          {pick.incompatible && <p className="form-error">{pick.incompatible}</p>}
          <div className="pl-actions">
            <button type="button" className="btn btn-primary" data-testid="pl-install-picked" onClick={installPicked} disabled={Boolean(pick.incompatible)}>
              Install {pick.name}
            </button>
            <button type="button" className="btn" data-testid="pl-pick-cancel" onClick={() => setPick(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <h2 className="pl-section-title">Installed</h2>
      {data && data.plugins.length === 0 && (
        <p className="muted-text pl-empty" data-testid="pl-empty">
          No plugins installed yet — install one from the plugin list below or from a folder.
        </p>
      )}
      <div className="pl-list" data-testid="pl-installed">
        {(data?.plugins || []).map(plugin => (
          <div key={plugin.id} className="card pl-card" data-testid="pl-card">
            <div className="pl-card-head">
              <div>
                <div className="pl-card-name">
                  {plugin.name} <span className="pl-card-version">v{plugin.version}</span>
                  {plugin.source ? <span className="pl-card-source">{plugin.source}</span> : null}
                </div>
                <div className="muted-text pl-card-meta">
                  {plugin.author}
                  {plugin.license ? ` · ${plugin.license}` : ""}
                </div>
              </div>
              <label className="row pl-toggle">
                <input
                  type="checkbox"
                  data-testid={`pl-toggle-${plugin.id}`}
                  checked={Boolean(plugin.enabled)}
                  disabled={Boolean(plugin.error || plugin.incompatible) || busy === plugin.id}
                  onChange={event => toggle(plugin.id, event.target.checked)}
                />
                <span>{plugin.enabled ? "Enabled" : "Off"}</span>
              </label>
            </div>
            {plugin.description && <p className="pl-card-desc">{plugin.description}</p>}
            {plugin.error && (
              <p className="form-error" data-testid={`pl-error-${plugin.id}`}>
                {plugin.error}
              </p>
            )}
            {plugin.incompatible && <p className="muted-text">{plugin.incompatible}</p>}
            {plugin.permissions?.length > 0 && <p className="muted-text pl-perms">Uses: {permissionsText(plugin.permissions)}</p>}
            {(plugin.settings || []).length > 0 && (
              <div className="pl-settings" data-testid={`pl-settings-${plugin.id}`}>
                {(plugin.settings || []).map(setting => (
                  <SettingControl
                    key={setting.key}
                    plugin={plugin}
                    setting={setting}
                    values={plugin.settingsValues || {}}
                    onChange={changeSetting}
                  />
                ))}
              </div>
            )}
            <div className="pl-actions">
              <button
                type="button"
                className="btn btn-sm"
                data-testid={`pl-uninstall-${plugin.id}`}
                onClick={() => uninstall(plugin.id)}
                disabled={busy === plugin.id}
              >
                {confirmId === plugin.id ? "Confirm uninstall" : "Uninstall"}
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="pl-registry-head">
        <h2 className="pl-section-title">Plugin list</h2>
        <div className="pl-registry-tools">
          {data?.registrySource && (
            <span className="pl-source" data-testid="pl-source">
              <button type="button" className={`btn btn-sm${data.registrySource === "local" ? " active" : ""}`} data-testid="pl-source-local" onClick={() => setSource("local")}>
                Local checkout
              </button>
              <button type="button" className={`btn btn-sm${data.registrySource === "github" ? " active" : ""}`} data-testid="pl-source-github" onClick={() => setSource("github")}>
                GitHub
              </button>
            </span>
          )}
          <button type="button" className="btn btn-sm" data-testid="pl-registry-refresh" onClick={() => { loadRegistry(true); }} disabled={regLoading}>
            {regLoading ? "Refreshing…" : "Refresh list"}
          </button>
        </div>
      </div>
      {regError && (
        <p className="form-error" data-testid="pl-reg-err">
          Could not load the plugin list — {regError}
        </p>
      )}
      <div className="pl-list pl-registry" data-testid="pl-registry">
        {(Array.isArray(registry) ? registry : registry?.plugins || []).map(entry => (
          <div key={entry.id} className="card pl-card" data-testid="pl-registry-item" data-plugin-id={entry.id}>
            <div className="pl-card-head">
              <div>
                <div className="pl-card-name">
                  {entry.name} <span className="pl-card-version">v{entry.version}</span>
                  {entry.update && <span className="pl-card-update">update</span>}
                </div>
                <div className="muted-text pl-card-meta">
                  {entry.author}
                  {entry.installedVersion ? ` · installed v${entry.installedVersion}` : ""}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                data-testid={`pl-registry-install-${entry.id}`}
                disabled={Boolean(entry.incompatible) || busy === entry.id || (entry.installedVersion && !entry.update)}
                onClick={() => install(entry.id)}
              >
                {busy === entry.id ? "Installing…" : entry.installedVersion ? (entry.update ? "Update" : "Installed") : "Install"}
              </button>
            </div>
            {entry.description && <p className="pl-card-desc">{entry.description}</p>}
            {entry.incompatible && (
              <p className="muted-text pl-incompatible" data-testid="pl-incompatible">
                {entry.incompatible}
              </p>
            )}
          </div>
        ))}
        {!registry && !regError && regLoading && <p className="muted-text">Loading the plugin list…</p>}
      </div>
    </article>
  );
}
