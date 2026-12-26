/**
 * Theme / appearance settings IPC (Phase 10):
 *  - msp:theme:exportSettings({path?}) → writes a JSON export of the appearance + home
 *    row config (save dialog when no path is given), returns {path, data}
 *  - msp:theme:importSettings({path?}) → reads + validates such a file, applies the
 *    whitelisted keys through the settings manager and broadcasts settings-updated.
 */

const fs = require("node:fs");
const { ipcMain, dialog, BrowserWindow } = require("electron");
const { getDialogOwner } = require("./window-identity");
const { getSettingsManager } = require("./settings");

const EXPORT_KIND = "theme-export";
const THEME_RE = /^[a-z0-9-]{1,32}$/i;
const ACCENT_RE = /^#[0-9a-f]{6}$/i;

function appearanceFromSettings(settings) {
  return {
    theme: typeof settings.mspTheme === "string" ? settings.mspTheme : "obsidian",
    accent: typeof settings.mspAccent === "string" ? settings.mspAccent : "",
    density: settings.mspDensity === "compact" ? "compact" : "comfortable",
    homeRows: Array.isArray(settings.mspHomeRows) ? settings.mspHomeRows : null,
    sidebarCollapsed: Boolean(settings.mspSidebarCollapsed),
    tokens: settings.mspThemeTokens && typeof settings.mspThemeTokens === "object" ? settings.mspThemeTokens : {},
  };
}

const TOKEN_COLOR_RE = /^(#[0-9a-f]{6}|rgba\(\s*\d{1,3},\s*\d{1,3},\s*\d{1,3},\s*[0-9.]+\s*\))$/i;
const TOKEN_KEYS = ["bg", "bg-sidebar", "surface", "surface-2", "border", "border-soft", "text", "muted", "faint", "accent", "accent-dim"];

function sanitizeTokens(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of TOKEN_KEYS) {
    const value = raw[key];
    if (typeof value === "string" && TOKEN_COLOR_RE.test(value.trim())) out[key] = value.trim();
  }
  return out;
}

function sanitizeRows(rows) {
  if (!Array.isArray(rows)) return null;
  const out = [];
  const seen = new Set();
  for (const row of rows.slice(0, 24)) {
    if (!row || typeof row.id !== "string" || !THEME_RE.test(row.id)) continue;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({ id: row.id, enabled: Boolean(row.enabled) });
  }
  return out;
}

function registerHandlers() {
  ipcMain.handle("msp:theme:exportSettings", async (_event, opts = {}) => {
    const manager = getSettingsManager();
    const data = {
      app: "MySweetLauncher",
      kind: EXPORT_KIND,
      version: 1,
      exportedAt: new Date().toISOString(),
      appearance: appearanceFromSettings(manager.getSettings()),
    };
    let target = typeof opts.path === "string" && opts.path ? opts.path : null;
    if (!target) {
      const owner = getDialogOwner();
      const options = {
        title: "Export theme settings",
        defaultPath: "mysweetlauncher-theme.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      };
      const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return { canceled: true };
      target = result.filePath;
    }
    fs.writeFileSync(target, JSON.stringify(data, null, 2));
    return { path: target, data };
  });

  ipcMain.handle("msp:theme:importSettings", async (_event, opts = {}) => {
    let source = typeof opts.path === "string" && opts.path ? opts.path : null;
    if (!source) {
      const owner = getDialogOwner();
      const options = {
        title: "Import theme settings",
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }],
      };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths.length) return { canceled: true };
      source = result.filePaths[0];
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(source, "utf8"));
    } catch {
      throw new Error("That file is not valid JSON");
    }
    if (!parsed || parsed.kind !== EXPORT_KIND || typeof parsed.appearance !== "object") {
      throw new Error("Not a MySweetLauncher theme export file");
    }
    const ap = parsed.appearance || {};
    const manager = getSettingsManager();
    const applied = {};
    if (typeof ap.theme === "string" && THEME_RE.test(ap.theme)) {
      manager.updateSetting("mspTheme", ap.theme);
      applied.theme = ap.theme;
    }
    if (typeof ap.accent === "string" && (ap.accent === "" || ACCENT_RE.test(ap.accent))) {
      manager.updateSetting("mspAccent", ap.accent);
      applied.accent = ap.accent;
    }
    if (ap.density === "compact" || ap.density === "comfortable") {
      manager.updateSetting("mspDensity", ap.density);
      applied.density = ap.density;
    }
    const rows = sanitizeRows(ap.homeRows);
    if (rows) {
      manager.updateSetting("mspHomeRows", rows);
      applied.homeRows = rows.length;
    }
    if (typeof ap.sidebarCollapsed === "boolean") {
      manager.updateSetting("mspSidebarCollapsed", ap.sidebarCollapsed);
      applied.sidebarCollapsed = ap.sidebarCollapsed;
    }
    if (ap.tokens && typeof ap.tokens === "object") {
      const tokens = sanitizeTokens(ap.tokens);
      manager.updateSetting("mspThemeTokens", tokens);
      applied.tokens = Object.keys(tokens).length;
    }
    const settings = manager.getSettings();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("settings-updated", settings);
    }
    return { path: source, applied };
  });
}

module.exports = { registerHandlers, sanitizeRows, sanitizeTokens, EXPORT_KIND };
