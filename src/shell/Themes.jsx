import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, Palette, Upload } from "lucide-react";
import { useSetting } from "./useSetting.js";
import {
  CUSTOM_TOKEN_GROUPS,
  DENSITIES,
  THEMES,
  applyAppearance,
  contrastRatio,
  sanitizeTokens,
  themeById,
} from "./theme.mjs";

/**
 * Appearance settings, merged into Settings → General (the Ascendara layout):
 * theme gallery with miniature window previews, a custom-colours studio that
 * tweaks the active theme's tokens live, accent override, density and
 * theme-file export / import.
 */

const HEX_RE = /^#[0-9a-f]{6}$/i;
const baseHex = (custom, fallback) =>
  custom && HEX_RE.test(custom) ? custom : HEX_RE.test(fallback || "") ? fallback : "#000000";

function ThemeThumb({ tokens }) {
  return (
    <span className="ap-pv" style={{ background: tokens.bg, borderColor: tokens.border }} aria-hidden="true">
      <span className="ap-pv-top" style={{ background: tokens["bg-sidebar"], borderColor: tokens.border }} />
      <span className="ap-pv-rail" style={{ background: tokens["bg-sidebar"], borderColor: tokens.border }}>
        <span className="ap-pv-nav is-on" style={{ background: tokens.accent }} />
        <span className="ap-pv-nav" style={{ background: tokens.muted }} />
        <span className="ap-pv-nav" style={{ background: tokens.muted }} />
      </span>
      <span className="ap-pv-main">
        <span className="ap-pv-bar" style={{ background: tokens.accent }} />
        <span className="ap-pv-line" style={{ background: tokens.muted }} />
        <span className="ap-pv-block" style={{ background: tokens.surface, borderColor: tokens.border }} />
      </span>
    </span>
  );
}

function ratioLabel(a, b) {
  const ratio = contrastRatio(a, b);
  return ratio > 0 ? `${ratio.toFixed(1)}:1` : "—";
}

export function AppearanceSection() {
  const [theme, setTheme] = useSetting("mspTheme", "neonoir");
  const [accent, setAccent] = useSetting("mspAccent", "");
  const [density, setDensity] = useSetting("mspDensity", "comfortable");
  const [tokens, setTokens] = useSetting("mspThemeTokens", {});
  const [studioOpen, setStudioOpen] = useState(false);
  const studioRef = useRef(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (studioOpen) studioRef.current?.scrollIntoView({ block: "nearest" });
  }, [studioOpen]);

  const current = themeById(theme);
  const custom = sanitizeTokens(tokens, current.tokens);
  const customCount = Object.keys(custom).length;
  const effectiveAccent = HEX_RE.test(accent || "") ? accent : current.tokens.accent;
  const merged = { ...current.tokens, ...custom, accent: effectiveAccent };
  const textRatio = contrastRatio(merged.text, merged.bg);
  const mutedRatio = contrastRatio(merged.muted, merged.bg);

  const setToken = (key, value) => setTokens({ ...custom, [key]: value });
  const resetToken = key => {
    const next = { ...custom };
    delete next[key];
    setTokens(next);
  };

  const exportSettings = async () => {
    setBusy("export");
    setError("");
    setMessage("");
    try {
      const result = await window.electron.msp.theme.exportSettings();
      if (result.canceled) return;
      setMessage(`Exported theme settings to ${result.path}`);
    } catch (e) {
      setError(String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setBusy("");
    }
  };

  const importSettings = async () => {
    setBusy("import");
    setError("");
    setMessage("");
    try {
      const result = await window.electron.msp.theme.importSettings();
      if (result.canceled) return;
      const applied = result.applied || {};
      setMessage(
        `Imported theme settings from ${result.path} — theme ${applied.theme || "(kept)"}, density ${applied.density || "(kept)"}, accent ${applied.accent === "" ? "default" : applied.accent || "(kept)"}`
      );
    } catch (e) {
      setError(String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="ap" data-testid="appearance-section">
      <div className="ap-gallery" data-testid="theme-grid" role="group" aria-label="Themes">
        {THEMES.map(item => {
          const selected = item.id === current.id;
          return (
            <button
              key={item.id}
              type="button"
              className={"ap-theme" + (selected ? " is-active" : "")}
              data-testid={`theme-card-${item.id}`}
              aria-pressed={selected}
              title={item.blurb}
              onClick={() => setTheme(item.id)}
            >
              <ThemeThumb tokens={item.tokens} />
              <span className="ap-theme-row">
                <span className="ap-dot" style={{ background: item.tokens.accent }} aria-hidden="true" />
                <span className="ap-name">{item.name}</span>
                {selected && <Check className="ap-check" size={15} strokeWidth={2.4} aria-hidden="true" />}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          className={"ap-theme ap-theme-custom" + (studioOpen ? " is-active" : "")}
          data-testid="theme-custom-card"
          aria-pressed={studioOpen}
          aria-expanded={studioOpen}
          title="Tweak the active theme's colour tokens"
          onClick={() => setStudioOpen(open => !open)}
        >
          <span className="ap-pv ap-pv-custom" aria-hidden="true">
            <Palette size={20} strokeWidth={1.8} />
          </span>
          <span className="ap-theme-row">
            <span className="ap-dot ap-dot-empty" aria-hidden="true" />
            <span className="ap-name">Custom colours</span>
            {customCount > 0 && <span className="ap-count">{customCount}</span>}
            <ChevronDown className={"ap-chevron" + (studioOpen ? " is-open" : "")} size={15} aria-hidden="true" />
          </span>
        </button>
      </div>

      {studioOpen && (
        <div className="ap-studio" data-testid="theme-tokens" ref={studioRef}>
          <div className="ap-studio-fields">
            <div className="ap-studio-head">
              <span className="ap-studio-title">
                {current.name}
                <span className="ap-studio-sub">
                  {customCount === 0 ? "no overrides yet" : `${customCount} override${customCount === 1 ? "" : "s"}`}
                </span>
              </span>
              {customCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="theme-tokens-reset"
                  onClick={() => setTokens({})}
                >
                  Reset all
                </button>
              )}
            </div>
            {CUSTOM_TOKEN_GROUPS.map(group => (
              <div className="ap-group" key={group.id}>
                <h4 className="ap-group-title">{group.label}</h4>
                <div className="ap-fields">
                  {group.fields.map(([key, label]) => (
                    <label className="ap-field" key={key}>
                      <span className="ap-field-label">{label}</span>
                      <span className="ap-field-ctl">
                        <input
                          type="color"
                          data-testid={`theme-token-${key}`}
                          aria-label={`${label} colour`}
                          value={baseHex(custom[key], current.tokens[key])}
                          onChange={event => setToken(key, event.target.value)}
                        />
                        {custom[key] ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            data-testid={`theme-token-reset-${key}`}
                            onClick={() => resetToken(key)}
                          >
                            Reset
                          </button>
                        ) : (
                          <code className="mono">{current.tokens[key]}</code>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <aside className="ap-live" style={{ background: merged.bg, borderColor: merged.border }}>
            <div className="ap-live-top" style={{ background: merged["bg-sidebar"], borderColor: merged.border }}>
              <span className="ap-live-dot" style={{ background: merged.accent }} aria-hidden="true" />
              <span className="ap-live-brand" style={{ color: merged.text }}>
                {current.name}
              </span>
            </div>
            <div className="ap-live-body">
              <div className="ap-live-rail" style={{ background: merged["bg-sidebar"], borderColor: merged.border }}>
                <span className="ap-live-nav is-on" style={{ background: merged.accent }} />
                <span className="ap-live-nav" style={{ background: merged.muted }} />
                <span className="ap-live-nav" style={{ background: merged.muted }} />
                <span className="ap-live-nav" style={{ background: merged.muted }} />
              </div>
              <div className="ap-live-main">
                <span className="ap-live-title" style={{ color: merged.text }}>
                  Your library
                </span>
                <div className="ap-live-card" style={{ background: merged.surface, borderColor: merged.border }}>
                  <span className="ap-live-btn" style={{ background: merged.accent, color: merged.bg }}>
                    Play
                  </span>
                  <span className="ap-live-text" style={{ color: merged.text }}>
                    Text on a panel
                  </span>
                  <span className="ap-live-muted" style={{ color: merged.muted }}>
                    Muted text
                  </span>
                </div>
                <div className="ap-live-card" style={{ background: merged["surface-2"], borderColor: merged["border-soft"] }}>
                  <span className="ap-live-faint" style={{ color: merged.faint }}>
                    Faint caption
                  </span>
                </div>
              </div>
            </div>
            <div className="ap-live-contrast" style={{ borderColor: merged.border, color: merged.muted }}>
              <span className={textRatio > 0 && textRatio < 4.5 ? "is-low" : ""}>
                Text {ratioLabel(merged.text, merged.bg)}
              </span>
              <span className={mutedRatio > 0 && mutedRatio < 4.5 ? "is-low" : ""}>
                Muted {ratioLabel(merged.muted, merged.bg)}
              </span>
            </div>
          </aside>
        </div>
      )}

      <div className="ap-options">
        <div className="ap-row">
          <div className="ap-row-text">
            <strong>Accent colour</strong>
            <span className="hint">
              {accent ? "Overriding the theme's accent." : `Using ${current.name}'s accent.`}
            </span>
          </div>
          <span className="ap-ctl">
            <input
              type="color"
              data-testid="theme-accent-input"
              value={effectiveAccent}
              onChange={event => setAccent(event.target.value)}
              aria-label="Accent colour"
            />
            <code className="mono">{effectiveAccent}</code>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="theme-accent-reset"
              onClick={() => setAccent("")}
              disabled={!accent}
            >
              Use theme accent
            </button>
          </span>
        </div>

        <div className="ap-row">
          <div className="ap-row-text">
            <strong>Density</strong>
            <span className="hint">Compact reduces padding and type size across every page.</span>
          </div>
          <span className="ap-density" role="group" aria-label="Density">
            {DENSITIES.map(option => (
              <button
                key={option}
                type="button"
                className={"btn btn-sm" + (density === option ? " active" : "")}
                data-testid={`theme-density-${option}`}
                aria-pressed={density === option}
                onClick={() => setDensity(option)}
              >
                {option === "compact" ? "Compact" : "Comfortable"}
              </button>
            ))}
          </span>
        </div>

        <div className="ap-row">
          <div className="ap-row-text">
            <strong>Theme file</strong>
            <span className="hint">Carries theme, accent, density, home rows and sidebar state to another machine.</span>
          </div>
          <span className="ap-ctl">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="theme-export"
              onClick={exportSettings}
              disabled={Boolean(busy)}
            >
              <Download size={14} aria-hidden="true" />
              {busy === "export" ? "Exporting…" : "Export"}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="theme-import"
              onClick={importSettings}
              disabled={Boolean(busy)}
            >
              <Upload size={14} aria-hidden="true" />
              {busy === "import" ? "Importing…" : "Import"}
            </button>
          </span>
        </div>
      </div>

      {(message || error) && (
        <p className={error ? "form-error" : "muted-text themes-msg"} data-testid="theme-msg">
          {error || message}
        </p>
      )}
    </div>
  );
}

/** Applies the persisted appearance settings to <html> and reacts to changes live. */
export function useAppearanceEffect() {
  const [theme] = useSetting("mspTheme", "neonoir");
  const [accent] = useSetting("mspAccent", "");
  const [density] = useSetting("mspDensity", "comfortable");
  const [tokens] = useSetting("mspThemeTokens", {});
  const [reduceEffects] = useSetting("mspReduceEffects", false);

  useEffect(() => {
    applyAppearance(document, { theme, accent, density, tokens, reduceEffects });
  }, [theme, accent, density, tokens, reduceEffects]);
}
