/**
 * User-defined stores ("add your own store"): a label + an icon (a small PNG data URL).
 * Stored in localStorage beside the other msp:* preferences; a custom store turns into the same
 * `Store: 📦<label>📦` category the "Other" tile produces, so the library, hub and filters treat
 * it like any other store.
 *
 * "Folder Scan" is the store folder-scan imports land in (`Store: 📦Folder Scan📦`, written by the main
 * process). It is not seeded into the pickers: the hub only sees it when such a game exists, and its
 * name is locked — only its image can change (saved as a real entry with id `folder-scan`).
 */

import { STORES, storeCategory } from "./categories.mjs";

const KEY = "msp:customStores:v1";
const ICON_RE = /^data:image\/(png|jpeg|webp|gif);base64,/;
const MAX_ICON_BYTES = 4 * 1024 * 1024;
const FOLDER_SCAN = { id: "folder-scan", label: "Folder Scan", icon: "" };

/** Resolve a store collection title to its logo mark: the built-in store id and, for user-defined
 *  stores ("other" / Folder Scan), the custom icon. Used by StoreBanner and the hub collection hero. */
export function storeMarkOf(title) {
  const wanted = String(title || "").trim().toLowerCase();
  const hit = STORES.find(store => store.label.toLowerCase() === wanted || store.id === wanted);
  const id = hit ? hit.id : wanted === "folder scan" ? "folder-scan" : "other";
  const custom = id === "other" || id === "folder-scan" ? customStoreByLabel(String(title || "").trim()) : null;
  return { id, image: custom ? custom.icon : "" };
}

/** The category string a custom store label produces. */
export function storeCategoryFor(label) {
  return storeCategory("other", String(label || "").trim());
}

// parsed-list cache: one JSON.parse per distinct stored blob, not one per hub banner render
let cache = { raw: null, list: [] };

const storage = () => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

function write(stores) {
  const store = storage();
  if (!store) return false;
  try {
    const raw = JSON.stringify(stores);
    store.setItem(KEY, raw);
    cache = { raw, list: stores.map(entry => ({ ...entry })) };
    return true;
  } catch {
    return false; // quota or private mode
  }
}

/** True when `label` is the reserved Folder Scan store name (any casing). */
export function isFolderScanLabel(label) {
  return String(label || "").trim().toLowerCase() === FOLDER_SCAN.label.toLowerCase();
}

/** True when changing `current` to `next` would rename the name-locked Folder Scan store. */
export function isStoreNameLocked(id, current, next) {
  if (id !== FOLDER_SCAN.id) return false;
  const from = String(current || "").trim();
  const to = String(next || "").trim();
  return to !== from && to !== FOLDER_SCAN.label;
}

/** True when a name collides with a built-in store's label or id (those names stay reserved). */
export function isBuiltinStore(name) {
  const wanted = String(name || "").trim().toLowerCase();
  return STORES.some(store => store.label.toLowerCase() === wanted || store.id.toLowerCase() === wanted);
}

/** @returns {{id: string, label: string, icon: string}[]} */
export function listCustomStores() {
  const store = storage();
  if (!store) return [];
  let text = "[]";
  try {
    text = store.getItem(KEY) || "[]";
  } catch {
    return [];
  }
  if (text === cache.raw) return cache.list.map(entry => ({ ...entry }));
  let list = [];
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      list = parsed
        .filter(
          entry =>
            entry &&
            typeof entry.id === "string" &&
            typeof entry.label === "string" &&
            entry.label.trim() &&
            // reserved names saved by older builds are dropped on read too
            !isBuiltinStore(entry.label.trim())
        )
        .map(entry => ({
          id: entry.id,
          label: entry.label.trim(),
          // only our own inline images: never an arbitrary URL or scheme from tampered storage
          icon: typeof entry.icon === "string" && ICON_RE.test(entry.icon) ? entry.icon : "",
        }));
    }
  } catch {
    list = [];
  }
  cache = { raw: text, list };
  return cache.list.map(entry => ({ ...entry }));
}

function slugOf(label) {
  const slug = String(label || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug || "store";
}

/**
 * Adds a store, or updates one. With `id` the entry is edited (rename allowed — the caller migrates
 * the games' categories); without `id` a matching label just swaps the icon and keeps its casing.
 * Returns the saved entry, or null when the name is blank/reserved/taken or the write failed.
 */
export function saveCustomStore({ id = "", label, icon = "" } = {}) {
  const clean = String(label || "").trim().slice(0, 40);
  if (!clean) return null;
  // built-in names stay theirs: a custom "Steam" would shadow the real hub banner
  if (isBuiltinStore(clean)) return null;
  const safeIcon = ICON_RE.test(icon) ? icon : "";
  const stores = listCustomStores();
  const folderName = isFolderScanLabel(clean);
  if (id === FOLDER_SCAN.id || (!id && folderName)) {
    // created on the first icon save from the hub; the name stays canonical, the icon is replaced
    if (id && isStoreNameLocked(id, FOLDER_SCAN.label, clean)) return null;
    const entry = { id: FOLDER_SCAN.id, label: FOLDER_SCAN.label, icon: safeIcon };
    const existing = stores.find(stored => stored.id === FOLDER_SCAN.id);
    const next = existing ? stores.map(stored => (stored.id === FOLDER_SCAN.id ? entry : stored)) : [...stores, entry];
    return write(next) ? { ...entry } : null;
  }
  // the Folder Scan label belongs to the folder-scan store only
  if (folderName) return null;
  const byId = id ? stores.find(entry => entry.id === id) || null : null;
  // renaming onto another custom store's label would split the hub into duplicate cards
  if (byId && stores.some(entry => entry.id !== byId.id && entry.label.toLowerCase() === clean.toLowerCase())) return null;
  if (byId && isStoreNameLocked(byId.id, byId.label, clean)) return null;
  const hit = byId || stores.find(entry => entry.label.toLowerCase() === clean.toLowerCase());
  if (hit) {
    // an edit (byId) replaces the icon — including with "" (Remove image); label-only re-adds keep it
    const nextLabel = byId ? clean : hit.label;
    const updated = { ...hit, label: nextLabel, icon: byId ? safeIcon : safeIcon || hit.icon };
    const next = stores.map(entry => (entry.id === hit.id ? updated : entry));
    return write(next) ? { ...updated } : null;
  }
  const base = `custom-${slugOf(clean)}`;
  let nextId = base;
  for (let n = 2; stores.some(entry => entry.id === nextId); n += 1) nextId = `${base}-${n}`;
  const entry = { id: nextId, label: clean, icon: safeIcon };
  return write([...stores.map(stored => ({ ...stored })), entry]) ? { ...entry } : null;
}

export function removeCustomStore(id) {
  const stores = listCustomStores();
  // the Folder Scan store belongs to folder-scan imports, not deletable
  if (id === FOLDER_SCAN.id) return stores;
  const next = stores.filter(entry => entry.id !== id);
  if (next.length !== stores.length) write(next);
  return next;
}

/**
 * Hub store rows carry only the title, so custom stores are matched by label. "Folder Scan" resolves
 * even before any icon is saved (a virtual entry) so its card can be edited once games live in it.
 */
export function customStoreByLabel(label) {
  if (isBuiltinStore(label)) return null;
  const wanted = String(label || "").trim().toLowerCase();
  const hit = listCustomStores().find(entry => entry.label.toLowerCase() === wanted);
  if (hit) return hit;
  return wanted === FOLDER_SCAN.label.toLowerCase() ? { ...FOLDER_SCAN } : null;
}

/**
 * Rewrites `Store: 📦<old>📦` to `Store: 📦<new>📦` on every game that carries it, so renaming a
 * custom store keeps the hub row and filters intact. Returns how many games changed.
 */
/** Rewrites one Store category on every game that carries it. `to` of "" strips it (store-less game). */
async function rewriteStoreCategory(from, to) {
  const api = typeof window !== "undefined" && window.electron ? window.electron.msp.library : null;
  if (!api || !from || from === to) return 0;
  const explorer = await api.explorer();
  const category = (explorer && explorer.categories ? explorer.categories : []).find(entry => entry.name === from);
  if (!category || !category.games || !category.games.length) return 0;
  const results = await Promise.all(
    category.games.map(async game => {
      const full = await api.get(game.id);
      const names = (full && full.categories ? full.categories : []).map(entry => entry.name);
      if (!names.includes(from)) return 0;
      const next = [...new Set(names.map(name => (name === from ? to : name)).filter(Boolean))];
      await api.update(game.id, { categories: next });
      return 1;
    })
  );
  return results.reduce((sum, count) => sum + count, 0);
}

export async function migrateStoreCategory(oldLabel, newLabel) {
  const from = storeCategoryFor(oldLabel);
  const to = storeCategoryFor(newLabel);
  if (!String(oldLabel || "").trim() || !String(newLabel || "").trim()) return 0;
  return rewriteStoreCategory(from, to);
}

/** How many games currently carry this custom store's category. */
export async function storeGameCount(label) {
  const api = typeof window !== "undefined" && window.electron ? window.electron.msp.library : null;
  if (!api || !String(label || "").trim()) return 0;
  const explorer = await api.explorer();
  const category = (explorer && explorer.categories ? explorer.categories : []).find(
    entry => entry.name === storeCategoryFor(label)
  );
  return category && category.games ? category.games.length : 0;
}

/**
 * Delete a custom store and settle its games first: `targetCategory` (any `Store: …` category string)
 * moves them, "" leaves them without a store. Folder Scan cannot be deleted. Returns `{ removed, moved }`.
 */
export async function deleteStoreWithGames({ id = "", targetCategory = "" } = {}) {
  const entry = listCustomStores().find(item => item.id === id);
  if (!entry || id === FOLDER_SCAN.id) return { removed: false, moved: 0 };
  const moved = await rewriteStoreCategory(storeCategoryFor(entry.label), targetCategory || "");
  removeCustomStore(id);
  return { removed: !listCustomStores().some(item => item.id === id), moved };
}

/**
 * Save a store and, when an edit renamed it, move its games to the new category. One helper for the
 * hub dialog and the wizard's inline builder. Returns `{ entry, migrationError }`; `entry` is null
 * when the name was blank/reserved/taken or the write failed.
 */
export async function saveStoreWithMigration({ id = "", label, icon = "", previousLabel = "" } = {}) {
  const entry = saveCustomStore({ id, label, icon });
  if (!entry) return { entry: null, migrationError: "" };
  let migrationError = "";
  if (id && previousLabel && previousLabel !== entry.label) {
    try {
      await migrateStoreCategory(previousLabel, entry.label);
    } catch (e) {
      migrationError = (e && e.message) || "unknown error";
    }
  }
  return { entry, migrationError };
}

/** Letterbox rect for a width×height image fitted (centred, no crop) inside a size×size square. */
export function fitInsideSquare(width, height, size = 96) {
  if (!width || !height) return null;
  const scale = Math.min(size / width, size / height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { x: Math.round((size - w) / 2), y: Math.round((size - h) / 2), width: w, height: h };
}

/** Fits any image source (file/data URL) inside a transparent square — whole logo, no crop — as PNG. */
function shrinkToIcon(src, size, badImageMessage) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error(badImageMessage));
    img.onload = () => {
      try {
        const rect = fitInsideSquare(img.width, img.height, size);
        if (!rect) {
          reject(new Error(badImageMessage));
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Could not process that image"));
          return;
        }
        ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        reject(new Error("Could not process that image"));
      }
    };
    img.src = src;
  });
}

/** Fits a picked image file inside the 96px square (whole image, letterboxed) as a PNG data URL. */
export function readStoreIcon(file, size = 96) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("No image chosen"));
      return;
    }
    if (file.type && !file.type.startsWith("image/")) {
      reject(new Error("That file is not an image"));
      return;
    }
    if (file.size > MAX_ICON_BYTES) {
      reject(new Error(`That image is too large (${Math.round(MAX_ICON_BYTES / (1024 * 1024))} MB max)`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image"));
    reader.onload = () => {
      shrinkToIcon(String(reader.result), size, "That file is not an image").then(resolve, reject);
    };
    reader.readAsDataURL(file);
  });
}

/** Every web icon (main returns a 192px fit PNG or raw WebP/GIF) is letterboxed into the 96px square here. */
export function normalizeIconDataUrl(dataUrl, size = 96) {
  return shrinkToIcon(String(dataUrl || ""), size, "Could not use that image");
}

/** True when a `store:<label>` collection key belongs to a saved custom store (even one with no games). */
export function customStoreKeyExists(key) {
  const k = String(key || "");
  if (!k.startsWith("store:")) return false;
  return listCustomStores().some(entry => !isFolderScanLabel(entry.label) && `store:${entry.label}` === k);
}
