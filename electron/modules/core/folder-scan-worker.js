/**
 * Folder-scan worker: runs the synchronous directory walk for msp:import:scanFolders off the
 * Electron main thread. The main process terminates this worker to cancel a scan, so the walker
 * itself needs no cooperative cancellation. Opens the library DB read-only just for the Steam /
 * existing-game lookups scanFolderCandidates performs.
 */

const { parentPort, workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");

try {
  const db = new DatabaseSync(workerData.dbPath, { readOnly: true });
  try {
    const importer = require("./library-import");
    let lastPost = 0;
    let lastInfo = null;
    const onProgress = info => {
      lastInfo = info;
      const now = Date.now();
      // progress is advisory — cap IPC chatter to ~12 updates a second
      if (now - lastPost < 80) return;
      lastPost = now;
      parentPort.postMessage({ type: "progress", info });
    };
    const result = importer.scanFolderCandidates({
      db,
      roots: workerData.roots,
      homedir: workerData.homedir,
      env: workerData.env,
      onProgress,
    });
    if (lastInfo) parentPort.postMessage({ type: "progress", info: lastInfo });
    parentPort.postMessage({ type: "done", result });
  } finally {
    try {
      db.close();
    } catch {
      // ignore close failure
    }
  }
} catch (error) {
  parentPort.postMessage({ type: "error", message: error && error.message ? error.message : String(error) });
}
