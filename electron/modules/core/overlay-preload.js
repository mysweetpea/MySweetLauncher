const { contextBridge, ipcRenderer } = require("electron");

// The overlay document is local, bundled HTML. Expose only the narrow surface it needs;
// never a generic ipcRenderer or Node bridge.
contextBridge.exposeInMainWorld("mspOverlay", {
  onInit: cb => ipcRenderer.on("overlay:init", (_event, payload) => cb(payload)),
  onToast: cb => ipcRenderer.on("overlay:toast", (_event, toast) => cb(toast)),
  onToastRemove: cb => ipcRenderer.on("overlay:toast-remove", (_event, id) => cb(id)),
  onPrefs: cb => ipcRenderer.on("overlay:prefs", (_event, prefs) => cb(prefs)),
  resize: height => ipcRenderer.send("overlay:resize", { height }),
  toastReady: id => ipcRenderer.send("overlay:toast-ready", id),
  toastFailed: (id, message) => ipcRenderer.send("overlay:toast-failed", { id, message: String(message || "") }),
  menuReady: () => ipcRenderer.send("overlay:menu-ready"),
  menuAction: (action, payload) => ipcRenderer.invoke("overlay:menu-action", action, payload),
  runningSessions: () => ipcRenderer.invoke("get-running-game-sessions"),
  stopGame: (game, sessionId, options) => ipcRenderer.invoke("stop-game", game, sessionId, options || {}),
  achievementsState: () => ipcRenderer.invoke("msp:achievements:state"),
});
