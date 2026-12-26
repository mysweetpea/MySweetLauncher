/**
 * Theme system (Phase 10): token sets + accent/density overrides, applied live to the
 * document root. Themes are recreations inspired by the owner's Playnite themes
 * (Mythic desktop, Aniki_ReMake fullscreen) — token sets only, no WPF assets.
 */

export const THEMES = [
  {
    id: "obsidian",
    name: "Obsidian",
    blurb: "Default dark slate with a mint accent.",
    swatch: ["#0b0d11", "#12161e", "#6ee7b7"],
    tokens: {
      bg: "#0b0d11",
      "bg-sidebar": "#0f1218",
      surface: "#12161e",
      "surface-2": "#171c26",
      border: "#222839",
      "border-soft": "#1a1f2c",
      text: "#e8ebf1",
      muted: "#8a93a6",
      faint: "#5d6577",
      accent: "#6ee7b7",
      "accent-dim": "rgba(110, 231, 183, 0.12)",
    },
  },
  {
    id: "mythic",
    name: "Mythic",
    blurb: "Graphite with steel-blue panels (after the Playnite Mythic desktop theme).",
    swatch: ["#111214", "#262c38", "#8ab4f8"],
    tokens: {
      bg: "#111214",
      "bg-sidebar": "#16181d",
      surface: "#1b1e25",
      "surface-2": "#262c38",
      border: "#2f3543",
      "border-soft": "#232833",
      text: "#f5f5f5",
      muted: "#9a9a9a",
      faint: "#6f6d70",
      accent: "#8ab4f8",
      "accent-dim": "rgba(138, 180, 248, 0.14)",
    },
  },
  {
    id: "aniki",
    name: "Aniki ReMake",
    blurb: "Deep navy glass with gold accents (after the Aniki_ReMake fullscreen theme).",
    swatch: ["#080c13", "#1b242e", "#d6b16f"],
    tokens: {
      bg: "#080c13",
      "bg-sidebar": "#0e141c",
      surface: "#111820",
      "surface-2": "#1b242e",
      border: "#2a3444",
      "border-soft": "#1a2531",
      text: "#f4e8d0",
      muted: "#a9a08c",
      faint: "#6e6a5e",
      accent: "#d6b16f",
      "accent-dim": "rgba(214, 177, 111, 0.16)",
    },
  },
  {
    id: "ps4like",
    name: "PS4 Like",
    blurb: "Deep blue panels with a bright system blue accent (after the PS4Like fullscreen theme).",
    swatch: ["#0a1020", "#111a30", "#2f7df6"],
    tokens: {
      bg: "#0a1020",
      "bg-sidebar": "#0d1428",
      surface: "#111a30",
      "surface-2": "#17233f",
      border: "#24365a",
      "border-soft": "#1a2844",
      text: "#eaf1ff",
      muted: "#8fa0c2",
      faint: "#5c6c8c",
      accent: "#2f7df6",
      "accent-dim": "rgba(47, 125, 246, 0.16)",
    },
  },
  {
    id: "ps5ish",
    name: "PS5-ish",
    blurb: "Near-black glass with a clean white/blue system feel (after the PS5ish fullscreen theme).",
    swatch: ["#0b0b0d", "#14141a", "#0070d1"],
    tokens: {
      bg: "#0b0b0d",
      "bg-sidebar": "#101014",
      surface: "#14141a",
      "surface-2": "#1c1c24",
      border: "#2a2a35",
      "border-soft": "#1f1f28",
      text: "#f2f2f5",
      muted: "#9c9ca8",
      faint: "#6a6a76",
      accent: "#0070d1",
      "accent-dim": "rgba(0, 112, 209, 0.18)",
    },
  },
  {
    id: "reps5",
    name: "RePS5",
    blurb: "Black and warm white with a red accent (after the RePS5 fullscreen theme).",
    swatch: ["#0c0a0a", "#171112", "#e8483f"],
    tokens: {
      bg: "#0c0a0a",
      "bg-sidebar": "#120d0d",
      surface: "#171112",
      "surface-2": "#221819",
      border: "#35262a",
      "border-soft": "#241a1c",
      text: "#f5efef",
      muted: "#a89a9a",
      faint: "#6f6262",
      accent: "#e8483f",
      "accent-dim": "rgba(232, 72, 63, 0.16)",
    },
  },
  {
    id: "neonoir",
    name: "Neo-Noir",
    blurb: "Cinematic black, amber controls, ice-blue links, gradient hairline borders (the launcher redesign).",
    swatch: ["#05060a", "#12141b", "#ffb35c"],
    tokens: {
      bg: "#05060a",
      "bg-sidebar": "#08090e",
      surface: "#0d0f15",
      "surface-2": "#141720",
      border: "#22252f",
      "border-soft": "#14161d",
      text: "#f3f5f8",
      muted: "#9aa3b1",
      faint: "#6e7786",
      accent: "#ffb35c",
      "accent-dim": "rgba(255, 179, 92, 0.14)",
    },
  },
];

export const DENSITIES = ["comfortable", "compact"];

/**
 * Colour tokens exposed by the custom-colours editor, grouped the way the
 * Settings → Appearance studio lays them out. Accent is its own picker;
 * `accent-dim` is derived. Every key here exists on every theme's `tokens`.
 */
export const CUSTOM_TOKEN_GROUPS = [
  {
    id: "surfaces",
    label: "Surfaces",
    fields: [
      ["bg", "Background"],
      ["bg-sidebar", "Header and rail"],
      ["surface", "Panels"],
      ["surface-2", "Raised panels"],
    ],
  },
  {
    id: "lines",
    label: "Lines",
    fields: [
      ["border", "Borders"],
      ["border-soft", "Soft borders"],
    ],
  },
  {
    id: "text",
    label: "Text",
    fields: [
      ["text", "Text"],
      ["muted", "Muted text"],
      ["faint", "Faint text"],
    ],
  },
];

export const DEFAULT_HOME_ROWS = [
  "hero",
  "continue",
  "recent",
  "favourites",
  "collections",
  "wishlist",
  "deals",
  "trending",
  "yearreview",
];

/** Normalise the persisted `mspHomeRows` setting into a complete ordered row list. */
export function normalizeHomeRows(value) {
  const saved = Array.isArray(value) ? value : [];
  const known = new Set(DEFAULT_HOME_ROWS);
  const seen = new Set();
  const out = [];
  for (const row of saved) {
    if (!row || typeof row.id !== "string" || !known.has(row.id) || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({ id: row.id, enabled: row.enabled !== false });
  }
  for (const id of DEFAULT_HOME_ROWS) {
    if (!seen.has(id)) out.push({ id, enabled: true });
  }
  return out;
}

/** Move a row up (-1) or down (+1) in the config list. */
export function moveHomeRow(rows, id, delta) {
  const list = normalizeHomeRows(rows);
  const index = list.findIndex(row => row.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const [row] = list.splice(index, 1);
  list.splice(target, 0, row);
  return list;
}

export function hexToRgba(hex, alpha) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function themeById(id) {
  return THEMES.find(theme => theme.id === id) || THEMES[0];
}

/** WCAG relative luminance of a #rrggbb colour, or null when it isn't one. */
function luminance(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!match) return null;
  const n = parseInt(match[1], 16);
  const channel = value => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio between two #rrggbb colours (1–21, 0 when unparseable). */
export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return 0;
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Apply a theme + accent override + density to a document root (any object with
 * `dataset` and `style.setProperty` works — tests pass a fake).
 */
const COLOR_RE = /^(#[0-9a-f]{6}|rgba\(\s*\d{1,3},\s*\d{1,3},\s*\d{1,3},\s*[0-9.]+\s*\))$/i;

/** Keep only valid colour overrides for keys the theme actually defines. */
export function sanitizeTokens(tokens, base = THEMES[0].tokens) {
  const out = {};
  if (!tokens || typeof tokens !== "object") return out;
  for (const [key, value] of Object.entries(tokens)) {
    if (!(key in base)) continue;
    if (typeof value === "string" && COLOR_RE.test(value.trim())) out[key] = value.trim();
  }
  return out;
}

export function applyAppearance(doc, { theme, accent, density, tokens, reduceEffects } = {}) {
  const root = doc.documentElement;
  const chosen = themeById(theme);
  root.dataset.theme = chosen.id;
  const merged = { ...chosen.tokens, ...sanitizeTokens(tokens, chosen.tokens) };
  for (const [key, value] of Object.entries(merged)) {
    root.style.setProperty(`--${key}`, value);
  }
  // tokens above already wrote the theme's own accent; an override simply wins over it
  if (typeof accent === "string" && /^#[0-9a-f]{6}$/i.test(accent)) {
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-dim", hexToRgba(accent, 0.14));
  }
  root.dataset.density = DENSITIES.includes(density) ? density : "comfortable";
  root.dataset.reduceMotion = reduceEffects ? "true" : "false";
  return { theme: chosen.id, accent: accent || "", density: root.dataset.density };
}
