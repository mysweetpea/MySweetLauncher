import test from "node:test";
import assert from "node:assert/strict";
import { THEMES, DENSITIES, CUSTOM_TOKEN_GROUPS, DEFAULT_HOME_ROWS, normalizeHomeRows, moveHomeRow, hexToRgba, themeById, applyAppearance, contrastRatio, sanitizeTokens } from "../src/shell/theme.mjs";

test("themes: shipped themes with complete token sets", () => {
  assert.deepEqual(THEMES.map(t => t.id), ["obsidian", "mythic", "aniki", "ps4like", "ps5ish", "reps5", "neonoir"]);
  const required = ["bg", "bg-sidebar", "surface", "surface-2", "border", "border-soft", "text", "muted", "faint", "accent", "accent-dim"];
  for (const theme of THEMES) {
    for (const key of required) assert.ok(theme.tokens[key], `${theme.id} has --${key}`);
    assert.equal(theme.swatch.length, 3);
  }
  assert.deepEqual(DENSITIES, ["comfortable", "compact"]);
  assert.equal(themeById("nope").id, "obsidian");
});

test("home rows: normalize fills missing rows, drops unknown/dupes, keeps order and enabled flags", () => {
  const rows = normalizeHomeRows([
    { id: "deals", enabled: false },
    { id: "bogus", enabled: true },
    { id: "hero" },
    { id: "hero", enabled: false },
  ]);
  assert.equal(rows.length, DEFAULT_HOME_ROWS.length);
  assert.deepEqual(rows.slice(0, 2), [{ id: "deals", enabled: false }, { id: "hero", enabled: true }]);
  assert.ok(rows.every(row => DEFAULT_HOME_ROWS.includes(row.id)));
  assert.deepEqual(normalizeHomeRows(null).map(r => r.id), DEFAULT_HOME_ROWS);
});

test("home rows: move up/down swaps neighbours and clamps at the ends", () => {
  const base = normalizeHomeRows(null);
  const up = moveHomeRow(base.map(r => ({ ...r })), "recent", -1);
  assert.deepEqual(up.map(r => r.id).slice(0, 3), ["hero", "recent", "continue"]);
  const down = moveHomeRow(up, "recent", 1);
  assert.deepEqual(down.map(r => r.id).slice(0, 3), ["hero", "continue", "recent"]);
  assert.deepEqual(moveHomeRow(base, "hero", -1).map(r => r.id), base.map(r => r.id));
  assert.deepEqual(moveHomeRow(base, "yearreview", 1).map(r => r.id), base.map(r => r.id));
});

test("hexToRgba", () => {
  assert.equal(hexToRgba("#6ee7b7", 0.5), "rgba(110, 231, 183, 0.5)");
  assert.equal(hexToRgba("not-a-colour", 1), null);
});

function fakeDoc() {
  const props = new Map();
  const root = {
    dataset: {},
    style: {
      setProperty: (key, value) => props.set(key, value),
      removeProperty: key => props.delete(key),
    },
  };
  return { documentElement: root, props };
}

test("applyAppearance sets theme tokens, accent override + reset, and density", () => {
  const doc = fakeDoc();
  const result = applyAppearance(doc, { theme: "aniki", accent: "", density: "compact" });
  assert.equal(doc.documentElement.dataset.theme, "aniki");
  assert.equal(doc.documentElement.dataset.density, "compact");
  assert.equal(doc.props.get("--bg"), "#080c13");
  assert.equal(doc.props.get("--accent"), "#d6b16f");
  assert.equal(result.density, "compact");

  applyAppearance(doc, { theme: "mythic", accent: "#ff8800", density: "comfortable" });
  assert.equal(doc.props.get("--accent"), "#ff8800");
  assert.equal(doc.props.get("--accent-dim"), "rgba(255, 136, 0, 0.14)");
  assert.equal(doc.documentElement.dataset.density, "comfortable");

  // invalid accent / unknown theme / unknown density fall back safely
  applyAppearance(doc, { theme: "unknown", accent: "red", density: "huge" });
  assert.equal(doc.documentElement.dataset.theme, "obsidian");
  assert.equal(doc.props.get("--accent"), "#6ee7b7");
  assert.equal(doc.documentElement.dataset.density, "comfortable");
});

test("custom token overrides: sanitized, applied over the theme, accent still wins", () => {
  const doc = fakeDoc();
  applyAppearance(doc, {
    theme: "obsidian",
    accent: "",
    density: "comfortable",
    tokens: { bg: "#123456", surface: "not-a-colour", bogus: "#ffffff", muted: "rgba(10, 20, 30, 0.5)" },
  });
  assert.equal(doc.props.get("--bg"), "#123456");
  assert.equal(doc.props.get("--muted"), "rgba(10, 20, 30, 0.5)");
  assert.equal(doc.props.get("--surface"), themeById("obsidian").tokens.surface);
  assert.equal(doc.props.get("--bogus"), undefined);
  assert.deepEqual(sanitizeTokens({ bg: "#000000", text: "red" }), { bg: "#000000" });
});

test("custom token groups cover every theme and only hex-capable tokens", () => {
  const keys = CUSTOM_TOKEN_GROUPS.flatMap(group => group.fields.map(([key]) => key));
  assert.ok(keys.includes("bg") && keys.includes("surface-2") && keys.includes("faint"));
  assert.equal(keys.includes("accent-dim"), false, "rgba-derived token stays out of the colour picker");
  for (const theme of THEMES) {
    for (const key of keys) assert.match(theme.tokens[key], /^#[0-9a-f]{6}$/i, `${theme.id}.${key} is hex`);
  }
});

test("contrastRatio: WCAG ratios and safe fallbacks", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("#ffffff", "#ffffff"), 1);
  assert.equal(contrastRatio("nope", "#ffffff"), 0);
  // the default theme's text reads comfortably against its background
  const neonoir = themeById("neonoir").tokens;
  assert.ok(contrastRatio(neonoir.text, neonoir.bg) > 7);
});

test("applyAppearance drives the reduce-motion flag on the document root", () => {
  const doc = fakeDoc();
  applyAppearance(doc, { theme: "neonoir", reduceEffects: true });
  assert.equal(doc.documentElement.dataset.reduceMotion, "true");
  applyAppearance(doc, { theme: "neonoir" });
  assert.equal(doc.documentElement.dataset.reduceMotion, "false");
});
