/**
 * Guard against Electron 42's native C++ invoke dispatch dropping pending handler Promises to GC.
 *
 * In Electron 42 (shell/browser/api/electron_api_ipc_dispatch.cc), `RunInvokeHandler` replies to a
 * pending handler Promise with `promise->Then(onFulfilled, onRejected)` and then drops its local V8
 * handle — nothing roots the Promise itself. If V8 garbage-collects an unrooted pending Promise
 * before it settles (reproduced in Electron 42.11.16 by forcing GC during `new Promise(() => {})`),
 * its `event` and `ReplyChannel` are collected and `~ReplyChannel()` rejects the renderer's invoke
 * with "reply was never sent" even though the main handler never threw or finished.
 *
 * Rooting each handler's returned Promise in a module-scope Set until it settles (with a bounded
 * ceiling so a permanently stuck handler can still be reclaimed) prevents GC from aborting IPC.
 */
const DEFAULT_MAX_ROOT_MS = 60_000;
const installed = new WeakMap();

function installIpcHandleGuard(ipcMain, { maxRootMs = DEFAULT_MAX_ROOT_MS } = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function") return { pendingCount: () => 0 };
  if (installed.has(ipcMain)) return installed.get(ipcMain);

  const rooted = new Set();
  const origHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    origHandle(channel, (event, ...args) => {
      const result = listener(event, ...args);
      if (!result || typeof result.then !== "function") return result;

      const tracked = Promise.resolve(result);
      const entry = { tracked, timer: null };
      const release = () => {
        rooted.delete(entry);
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
      };
      entry.timer = setTimeout(release, maxRootMs);
      if (typeof entry.timer.unref === "function") entry.timer.unref();
      tracked.then(release, release);
      rooted.add(entry);
      return tracked;
    });
  const handle = { pendingCount: () => rooted.size };
  installed.set(ipcMain, handle);
  return handle;
}

module.exports = { installIpcHandleGuard };
