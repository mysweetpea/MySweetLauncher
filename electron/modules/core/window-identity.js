/**
 * Shared window identity helpers.
 *
 * The overlay host marks its transparent toast/menu BrowserWindows with the same expando
 * flag that Electron keeps on the JS wrapper object. The main launcher window is marked
 * explicitly so auxiliary windows (artwork search, soundtrack, updaters, auth popups)
 * never win a main-window lookup by enumeration order.
 */
const { BrowserWindow } = require("electron");

function markOverlayWindow(win) {
  if (win) win.mspOverlay = true;
  return win;
}

function isOverlayWindow(win) {
  return Boolean(win && win.mspOverlay);
}

function markMainWindow(win) {
  if (win) win.mspMainWindow = true;
  return win;
}

function isUsableWindow(win) {
  return Boolean(win && (typeof win.isDestroyed !== "function" || !win.isDestroyed()));
}

function getMainWindow() {
  const windows = BrowserWindow.getAllWindows().filter(isUsableWindow);
  return windows.find(win => win.mspMainWindow) || windows.find(win => !isOverlayWindow(win)) || null;
}

/** Dialog owner: the focused launcher window, else the main window (never the overlay). */
function getDialogOwner() {
  const focused = BrowserWindow.getFocusedWindow();
  if (isUsableWindow(focused) && !isOverlayWindow(focused)) return focused;
  return getMainWindow();
}

module.exports = {
  markOverlayWindow,
  isOverlayWindow,
  markMainWindow,
  getMainWindow,
  getDialogOwner,
};
