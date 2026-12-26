/**
 * Plugin host (Phase 11): runs enabled plugin sources inside the renderer.
 *
 * A plugin folder holds a manifest.json (validated in the main process by
 * plugin-manifest.js) and a CommonJS script exporting `{ start(ascendara) }`.
 * The host evaluates that script, hands it an `ascendara` API object bound to the
 * plugin id (settings, storage, styles, game screen actions, launch/exit/unlock
 * events, and the permission-checked bridge back to the main process), and gives
 * the UI a snapshot of toasts + game screen actions.
 *
 * Pure helpers and `createPluginHost` take injectable deps so node:test can drive
 * the whole thing without Electron or a DOM.
 */

export function evaluatePluginModule(code, scope) {
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  const fn = new Function("module", "exports", "window", "document", "console", `${code}\n//# sourceURL=plugin.js`);
  fn(module, module.exports, scope.window, scope.document, scope.console);
  const exported = module.exports;
  if (exported && exported.default && typeof exported.default.start === "function" && typeof exported.start !== "function") {
    return exported.default;
  }
  return exported;
}

/** Shape a MySweetLauncher library game for plugin hooks + Ascendara-style game helpers. */
export function normalizeGame(game, id) {
  if (!game || typeof game !== "object") return { id: id || "", game: id || "", name: id || "", executable: null, isCustom: false };
  const executable =
    (game.launchConfig && typeof game.launchConfig.executable === "string" && game.launchConfig.executable) ||
    (game.imported && game.imported.installPath) ||
    null;
  const steamLink = (game.links || []).find(link => /steam/i.test(link.url || "") && /\/(app|apps)\/\d+/.test(link.url || ""));
  const appid = steamLink ? (/\/(?:app|apps)\/(\d+)/.exec(steamLink.url) || [])[1] : null;
  return {
    id: game.id || id || "",
    game: game.name || id || "",
    name: game.name || id || "",
    executable,
    isCustom: false,
    platform: (game.platform && game.platform.name) || "",
    steamAppId: appid || undefined,
  };
}

function safeGet(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(storage, key, value) {
  try {
    if (storage) storage.setItem(key, value);
  } catch {
    // quota / privacy mode — storage is best effort
  }
}

export function createPluginHost({ bridge, doc, storage, win, timers = globalThis.setTimeout, logger = console }) {
  const records = new Map();
  const state = { errors: [], toasts: [], actions: [] };
  const subscribers = new Set();
  const running = new Set();
  const unsubscribers = [];
  let started = false;

  const snapshot = () => ({
    toasts: [...state.toasts],
    actions: [...state.actions],
    errors: [...state.errors],
    loaded: [...records.keys()],
  });
  const notify = () => {
    for (const cb of subscribers) {
      try {
        cb(snapshot());
      } catch {
        // a broken UI subscriber must never take the host down
      }
    }
  };

  const recordError = (pluginId, message, error) => {
    const text = `${message}${error ? `: ${error.message || error}` : ""}`;
    state.errors.push({ pluginId, message: text });
    logger.error(`[plugin:${pluginId}] ${text}`);
    notify();
  };

  function dismissToast(id) {
    const index = state.toasts.findIndex(item => item.id === id);
    if (index >= 0) {
      state.toasts.splice(index, 1);
      notify();
    }
  }

  function pushToast(pluginId, text) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    state.toasts.push({ id, pluginId, text: String(text) });
    notify();
    const timer = timers(() => dismissToast(id), 5000);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  function addStyle(pluginId, css, record) {
    if (typeof css !== "string" || !css.trim() || !doc || !doc.createElement) return () => {};
    const element = doc.createElement("style");
    element.setAttribute("data-plugin", pluginId);
    element.textContent = css;
    doc.head.appendChild(element);
    record?.styleElements.push(element);
    return () => {
      if (typeof element.remove === "function") element.remove();
      else if (element.parentNode) element.parentNode.removeChild(element);
    };
  }

  function makeApi(source, record) {
    const call = (method, ...args) => bridge.call(source.id, method, ...args);
    const api = {
      id: source.id,
      name: source.name,
      version: source.version || "0.0.0",
      appVersion: source.appVersion || "0.0.0",
      platform: source.platform || "linux",
      permissions: [...(source.permissions || [])],
      dataPath: source.dataPath || "",
      log: (...args) => logger.log(`[plugin:${source.id}]`, ...args),
      toast: text => pushToast(source.id, text),
      addStyle: css => addStyle(source.id, css, record),
      settings: {
        get: key => record.values[key],
        all: () => ({ ...record.values }),
        onChange: callback => {
          record.settingsListeners.add(callback);
          return () => record.settingsListeners.delete(callback);
        },
      },
      storage: {
        get: (key, fallback) => {
          const raw = safeGet(storage, `msp:plugin:${source.id}:${key}`);
          if (raw === null || raw === undefined) return fallback;
          try {
            return JSON.parse(raw);
          } catch {
            return fallback;
          }
        },
        set: (key, value) => safeSet(storage, `msp:plugin:${source.id}:${key}`, JSON.stringify(value)),
        remove: key => {
          try {
            storage?.removeItem?.(`msp:plugin:${source.id}:${key}`);
          } catch {
            // ignore
          }
        },
      },
      files: {
        read: relative => call("files.read", relative),
        write: (relative, text) => call("files.write", relative, text),
        exists: relative => call("files.exists", relative),
        list: relative => call("files.list", relative),
        remove: relative => call("files.remove", relative),
      },
      games: {
        onLaunch: callback => {
          record.launchListeners.add(callback);
          return () => record.launchListeners.delete(callback);
        },
        onExit: callback => {
          record.exitListeners.add(callback);
          return () => record.exitListeners.delete(callback);
        },
        directory: game => call("games.directory", game),
        executable: game => call("games.executable", game),
        appId: game => call("games.appId", game),
        saveFolders: game => call("games.saveFolders", game),
        pickSaveFolder: game => call("games.pickSaveFolder", game),
        clearSaveFolder: game => call("games.clearSaveFolder", game),
      },
      achievements: {
        onUnlock: callback => {
          record.unlockListeners.add(callback);
          return () => record.unlockListeners.delete(callback);
        },
      },
      gameScreen: {
        addAction: action => {
          if (!action || typeof action.onClick !== "function") return () => {};
          const entry = {
            pluginId: source.id,
            label: String(action.label || source.name || "Plugin action").slice(0, 60),
            when: typeof action.when === "function" ? action.when : () => true,
            onClick: action.onClick,
          };
          state.actions.push(entry);
          notify();
          return () => {
            const index = state.actions.indexOf(entry);
            if (index >= 0) {
              state.actions.splice(index, 1);
              notify();
            }
          };
        },
      },
      onCleanup: callback => {
        if (typeof callback === "function") record.cleanups.push(callback);
      },
      onEvent: callback => {
        record.eventListeners.add(callback);
        return () => record.eventListeners.delete(callback);
      },
      download: (url, relative, downloadId) => call("download", url, relative, downloadId),
      extract: (archive, destination) => call("extract", archive, destination),
      run: (file, args, options) => call("run", file, args, options),
      exec: (file, args, options) => call("exec", file, args, options),
      kill: pid => call("kill", pid),
      openPath: target => call("openPath", target),
      openFolder: target => call("openFolder", target),
      pickFile: options => call("pickFile", options),
    };
    return api;
  }

  function loadSource(source) {
    const record = {
      source,
      values: { ...(source.values || {}) },
      cleanups: [],
      settingsListeners: new Set(),
      launchListeners: new Set(),
      exitListeners: new Set(),
      unlockListeners: new Set(),
      eventListeners: new Set(),
      styleElements: [],
    };
    records.set(source.id, record);
    const api = makeApi(source, record);
    record.api = api;
    if (source.style) addStyle(source.id, source.style, record);
    try {
      const exported = evaluatePluginModule(String(source.code || ""), {
        window: win,
        document: doc,
        console: {
          log: (...args) => api.log(...args),
          warn: (...args) => api.log(...args),
          error: (...args) => api.log(...args),
          info: (...args) => api.log(...args),
        },
      });
      if (!exported || typeof exported.start !== "function") {
        recordError(source.id, "plugin script has no start(ascendara) export");
        return;
      }
      const result = exported.start(api);
      if (result && typeof result.catch === "function") {
        result.catch(error => recordError(source.id, "start failed", error));
      }
    } catch (error) {
      recordError(source.id, "plugin crashed on load", error);
    }
  }

  function unloadAll() {
    for (const record of records.values()) {
      for (const cleanup of record.cleanups) {
        try {
          cleanup();
        } catch (error) {
          logger.error(`[plugin:${record.source.id}] cleanup failed: ${error.message || error}`);
        }
      }
      for (const element of record.styleElements) {
        if (typeof element.remove === "function") element.remove();
        else if (element.parentNode) element.parentNode.removeChild(element);
      }
    }
    records.clear();
    state.actions.length = 0;
    state.errors.length = 0;
    notify();
  }

  async function reload() {
    unloadAll();
    let sources = [];
    try {
      sources = (await bridge.sources()) || [];
    } catch (error) {
      recordError("-", "could not load plugins", error);
      return snapshot();
    }
    for (const source of sources) {
      if (source.error) {
        recordError(source.id, source.error);
        continue;
      }
      loadSource(source);
    }
    notify();
    return snapshot();
  }

  function dispatch(listenersKey, ...args) {
    for (const record of records.values()) {
      for (const listener of record[listenersKey]) {
        try {
          const result = listener(...args);
          if (result && typeof result.catch === "function") {
            result.catch(error => recordError(record.source.id, "event handler failed", error));
          }
        } catch (error) {
          recordError(record.source.id, "event handler failed", error);
        }
      }
    }
  }

  async function gameInfo(gameId) {
    let game = null;
    try {
      game = bridge.getGame ? await bridge.getGame(gameId) : null;
    } catch {
      game = null;
    }
    return normalizeGame(game, gameId);
  }

  async function handleLaunchState(payload) {
    if (!payload || !payload.gameId) return;
    if (payload.running) {
      if (running.has(payload.gameId)) return;
      running.add(payload.gameId);
      const game = await gameInfo(payload.gameId);
      dispatch("launchListeners", game);
    } else {
      if (!running.has(payload.gameId)) return;
      running.delete(payload.gameId);
      const game = await gameInfo(payload.gameId);
      dispatch("exitListeners", game);
    }
  }

  async function boot() {
    if (started) return snapshot();
    started = true;
    if (bridge.onReload) unsubscribers.push(bridge.onReload(() => reload()));
    if (bridge.onPluginEvent) {
      unsubscribers.push(
        bridge.onPluginEvent(event => {
          const record = event && records.get(event.pluginId);
          if (!record) return;
          for (const listener of record.eventListeners) {
            try {
              listener(event);
            } catch (error) {
              recordError(event.pluginId, "event handler failed", error);
            }
          }
        })
      );
    }
    if (bridge.launchState) {
      try {
        const list = (await bridge.launchState()) || [];
        for (const item of list) if (item && item.gameId) running.add(item.gameId);
      } catch {
        // no running games to seed
      }
    }
    if (bridge.onLaunchState) unsubscribers.push(bridge.onLaunchState(payload => handleLaunchState(payload)));
    if (bridge.onAchievement) unsubscribers.push(bridge.onAchievement(unlock => dispatch("unlockListeners", unlock)));
    return reload();
  }

  async function setSetting(pluginId, key, value) {
    const values = await bridge.setSetting(pluginId, key, value);
    const record = records.get(pluginId);
    if (record) {
      record.values = { ...(values || {}) };
      for (const listener of record.settingsListeners) {
        try {
          listener({ ...record.values });
        } catch (error) {
          recordError(pluginId, "settings listener failed", error);
        }
      }
    }
    return values;
  }

  return {
    boot,
    reload,
    setSetting,
    handleLaunchState,
    subscribe(callback) {
      subscribers.add(callback);
      try {
        callback(snapshot());
      } catch {
        // ignore
      }
      return () => subscribers.delete(callback);
    },
    snapshot,
    dismissToast,
    getRecords: () => records,
  };
}

/** Browser wiring around window.electron (the legacy `plugins` bridge + `msp` events). */
export function browserPluginBridge() {
  const plugins = window.electron.plugins;
  const msp = window.electron.msp;
  return {
    sources: () => plugins.sources(),
    call: (id, method, ...args) => plugins.call(id, method, ...args),
    setSetting: (id, key, value) => plugins.setSetting(id, key, value),
    onReload: callback => plugins.onReload(callback),
    onPluginEvent: callback => plugins.onEvent(callback),
    getGame: id => msp.library.get(id),
    launchState: () => msp.launch.state(),
    onLaunchState: callback => msp.launch.onState(callback),
    onAchievement: callback => msp.achievements.onUnlock(callback),
  };
}

let hostSingleton = null;

export function getPluginHost() {
  if (!hostSingleton) {
    hostSingleton = createPluginHost({
      bridge: browserPluginBridge(),
      doc: document,
      win: window,
      storage: window.localStorage,
    });
  }
  return hostSingleton;
}
