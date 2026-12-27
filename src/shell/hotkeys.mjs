/**
 * Overlay shortcut helpers — one accelerator string ("CommandOrControl+Alt+O") parsed into a
 * keydown matcher for the in-launcher chord, built from a keydown for the recorder, and pretty
 * printed for the settings card and the overlay footer.
 */
export const DEFAULT_OVERLAY_HOTKEY = "CommandOrControl+Alt+O";
export const DEFAULT_PLAYTIME_HOTKEY = "CommandOrControl+Alt+P";

const MODIFIER_TOKENS = {
  commandorcontrol: "primary",
  cmdorctrl: "primary",
  command: "primary",
  cmd: "primary",
  control: "ctrl",
  ctrl: "ctrl",
  meta: "meta",
  super: "meta",
  win: "meta",
  alt: "alt",
  option: "alt",
  shift: "shift",
};

const NAMED_KEYS = {
  space: "Space",
  tab: "Tab",
  enter: "Enter",
  return: "Enter",
  esc: "Escape",
  escape: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  plus: "+",
};

const EVENT_KEY_NAMES = {
  " ": "Space",
  Spacebar: "Space",
  Escape: "Escape",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  Tab: "Tab",
  Enter: "Enter",
};

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph", "OS", "Super"]);

/** "CommandOrControl+Alt+O" → { primary, ctrl, meta, alt, shift, key: "O" } (or null when unusable). */
export function parseAccelerator(accelerator) {
  const tokens = String(accelerator || "")
    .split("+")
    .map(token => token.trim())
    .filter(Boolean);
  const parsed = { primary: false, ctrl: false, meta: false, alt: false, shift: false, key: "" };
  for (const token of tokens) {
    const role = MODIFIER_TOKENS[token.toLowerCase()];
    if (role) {
      if (role === "primary") parsed.primary = true;
      else parsed[role] = true;
    } else if (!parsed.key) {
      parsed.key = NAMED_KEYS[token.toLowerCase()] || (token.length === 1 ? token.toUpperCase() : token);
    }
  }
  if (!parsed.key) return null;
  if (!parsed.primary && !parsed.ctrl && !parsed.meta && !parsed.alt && !parsed.shift && !/^F\d{1,2}$/.test(parsed.key)) return null;
  return parsed;
}

function eventKey(event) {
  const typed = String(event.key || "");
  // Latin layouts: trust the typed character so QWERTZ / Dvorak / Colemak record the key the user sees
  if (/^[a-z0-9]$/i.test(typed)) return typed.toUpperCase();
  // non-Latin layouts (e.g. Cyrillic) still match the shortcut via the physical key
  const code = String(event.code || "");
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (EVENT_KEY_NAMES[typed]) return EVENT_KEY_NAMES[typed];
  if (typed.length === 1) return typed.toUpperCase();
  return typed;
}

/** Resolve CommandOrControl (primary) to the platform's modifier keys. */
function resolveModifiers(parsed, isMac) {
  return {
    ctrl: parsed.ctrl || (parsed.primary && !isMac),
    meta: parsed.meta || (parsed.primary && isMac),
    alt: parsed.alt,
    shift: parsed.shift,
  };
}

/** Does this keydown equal the accelerator? Extra modifiers are rejected so Shift+Ctrl+Alt+O is not O. */
export function matchAccelerator(accelerator, event, isMac = false) {
  if (!event || event.repeat) return false;
  if (event.getModifierState && event.getModifierState("AltGraph")) return false;
  const parsed = parseAccelerator(accelerator);
  if (!parsed) return false;
  const want = resolveModifiers(parsed, isMac);
  if (Boolean(event.ctrlKey) !== want.ctrl) return false;
  if (Boolean(event.metaKey) !== want.meta) return false;
  if (Boolean(event.altKey) !== Boolean(want.alt)) return false;
  if (Boolean(event.shiftKey) !== Boolean(want.shift)) return false;
  return eventKey(event) === parsed.key;
}

/** Canonical accelerator for a recorded keydown, or "" when it would be a bare typing key. */
export function acceleratorFromEvent(event, isMac = false) {
  if (!event || event.repeat) return "";
  if (event.getModifierState && event.getModifierState("AltGraph")) return "";
  const key = String(event.key || "");
  if (!key || MODIFIER_KEYS.has(key)) return "";
  const name = eventKey(event);
  const primary = isMac ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);
  const extraMeta = isMac ? Boolean(event.ctrlKey) : Boolean(event.metaKey);
  if (!primary && !alt && !shift && !extraMeta && !/^F\d{1,2}$/.test(name)) return "";
  const parts = [];
  if (primary) parts.push("CommandOrControl");
  if (extraMeta) parts.push(isMac ? "Control" : "Super");
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");
  parts.push(name === "+" ? "Plus" : name);
  return parts.join("+");
}

/** Do two accelerator strings resolve to the same chord on this platform? */
export function sameAccelerator(a, b, isMac = false) {
  const pa = parseAccelerator(a);
  const pb = parseAccelerator(b);
  if (!pa || !pb) return false;
  const ma = resolveModifiers(pa, isMac);
  const mb = resolveModifiers(pb, isMac);
  return (
    ma.ctrl === mb.ctrl &&
    ma.meta === mb.meta &&
    ma.alt === mb.alt &&
    ma.shift === mb.shift &&
    pa.key === pb.key
  );
}

/** "CommandOrControl+Alt+O" → "Ctrl+Alt+O" (Windows/Linux) or "⌘ Option O" (macOS). */
export function formatAccelerator(accelerator, isMac = false) {
  const parsed = parseAccelerator(accelerator || DEFAULT_OVERLAY_HOTKEY);
  if (!parsed) return String(accelerator || "");
  const parts = [];
  if (parsed.primary) parts.push(isMac ? "⌘" : "Ctrl");
  if (parsed.ctrl) parts.push(isMac ? "⌃" : "Ctrl");
  if (parsed.meta) parts.push(isMac ? "⌘" : "Super");
  if (parsed.alt) parts.push(isMac ? "Option" : "Alt");
  if (parsed.shift) parts.push("Shift");
  parts.push(parsed.key === "+" && !isMac ? "Plus" : parsed.key);
  return parts.join(isMac ? " " : "+");
}
