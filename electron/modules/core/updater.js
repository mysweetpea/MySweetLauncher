/**
 * App updates (Phase 13): electron-updater against GitHub releases.
 *
 * Only the packaged AppImage can self-update (the AppImage runtime sets APPIMAGE;
 * electron-updater swaps that file and relaunches). .deb installs report
 * state "manual" and the UI tells the user to reinstall the package. Dev runs
 * (not packaged) and MSP_DISABLE_UPDATER=1 are "disabled" — tests never touch
 * the network.
 *
 * electron-updater is required lazily: its `autoUpdater` getter reads the app
 * version and throws ERR_UPDATER_INVALID_VERSION in a dev checkout ("0.0").
 *
 * The GitHub provider is wired through build.publish in package.json:
 * { provider: "github", owner: "mysweetpea", repo: "MySweetLauncher", private: true }
 * While the repo is private the packaged app needs GH_TOKEN in its environment
 * (PrivateGitHubProvider reads GH_TOKEN/GITHUB_TOKEN); once the repo is public
 * flip private to false and rebuild.
 */

const { app, ipcMain, BrowserWindow } = require("electron");

const state = {
  state: "idle", // idle | disabled | manual | checking | available | not-available | downloading | downloaded | error
  currentVersion: "",
  canSelfUpdate: false,
  availableVersion: null,
  releaseNotes: "",
  progress: null,
  error: "",
  checkedAt: null,
};

let updater = null;
let wired = false;

function getAutoUpdater() {
  if (!updater) updater = require("electron-updater").autoUpdater;
  return updater;
}

function snapshot() {
  return { ...state };
}

function emit(type, patch = {}) {
  Object.assign(state, patch);
  if (type === "available" || type === "not-available" || type === "downloaded" || type === "error") {
    state.checkedAt = new Date().toISOString();
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("msp:updater:event", { type, status: snapshot() });
  }
}

function message(error) {
  return String((error && error.message) || error || "update failed").slice(0, 300);
}

function usable() {
  return app.isPackaged && state.canSelfUpdate && process.env.MSP_DISABLE_UPDATER !== "1";
}

function wire() {
  if (wired) return;
  const autoUpdater = getAutoUpdater();
  wired = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on("checking-for-update", () => emit("checking", { state: "checking", error: "" }));
  autoUpdater.on("update-available", info =>
    emit("available", {
      state: "available",
      availableVersion: (info && info.version) || "",
      releaseNotes: typeof (info && info.releaseNotes) === "string" ? info.releaseNotes.slice(0, 4000) : "",
      error: "",
    })
  );
  autoUpdater.on("update-not-available", () => emit("not-available", { state: "not-available", availableVersion: null, progress: null }));
  autoUpdater.on("download-progress", progress =>
    emit("progress", {
      state: "downloading",
      progress: { percent: Math.round(Number(progress && progress.percent) || 0), transferred: Number(progress && progress.transferred) || 0, total: Number(progress && progress.total) || 0 },
    })
  );
  autoUpdater.on("update-downloaded", info =>
    emit("downloaded", { state: "downloaded", progress: null, availableVersion: (info && info.version) || state.availableVersion })
  );
  autoUpdater.on("error", error => emit("error", { state: "error", error: message(error), progress: null }));
}

function registerHandlers() {
  state.currentVersion = app.getVersion();
  state.canSelfUpdate = Boolean(process.env.APPIMAGE);
  if (!app.isPackaged || process.env.MSP_DISABLE_UPDATER === "1") {
    state.state = "disabled";
  } else if (!state.canSelfUpdate) {
    state.state = "manual"; // .deb / unpacked build — reinstall the package to update
  } else {
    wire();
  }

  ipcMain.handle("msp:updater:status", () => snapshot());

  ipcMain.handle("msp:updater:check", async () => {
    if (!usable()) return snapshot();
    try {
      wire();
      emit("checking", { state: "checking", error: "", progress: null });
      await getAutoUpdater().checkForUpdates();
    } catch (error) {
      emit("error", { state: "error", error: message(error), progress: null });
    }
    return snapshot();
  });

  ipcMain.handle("msp:updater:download", async () => {
    if (!usable()) return snapshot();
    if (state.state !== "available" && state.state !== "error") return snapshot();
    try {
      state.state = "downloading";
      state.error = "";
      await getAutoUpdater().downloadUpdate();
    } catch (error) {
      emit("error", { state: "error", error: message(error), progress: null });
    }
    return snapshot();
  });

  ipcMain.handle("msp:updater:install", () => {
    if (!usable() || state.state !== "downloaded") throw new Error("No downloaded update to install");
    setImmediate(() => {
      try {
        getAutoUpdater().quitAndInstall(false, true);
      } catch (error) {
        emit("error", { state: "error", error: message(error) });
      }
    });
    return snapshot();
  });

  // Quiet start-up check in the packaged AppImage (skipped in dev/e2e and in tests).
  if (usable()) {
    const timer = setTimeout(() => {
      if (state.state !== "idle" || !usable()) return;
      getAutoUpdater().checkForUpdates().catch(error => emit("error", { state: "error", error: message(error), progress: null }));
    }, 8000);
    if (timer && typeof timer.unref === "function") timer.unref();
  }
}

module.exports = { registerHandlers, snapshot };
