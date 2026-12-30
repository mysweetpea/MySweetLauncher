import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { isMacPlatform } from "@/utils/dom";
import { useSetting } from "./useSetting.js";
import { acceleratorFromEvent, formatAccelerator } from "./hotkeys.mjs";

/**
 * Settings card for a user-configurable global shortcut: an enable toggle, a key recorder that
 * captures one chord (modifier or F-key plus a key), a reset to the default, and the honest
 * registration state reported by the main process. Used by Overlay and Playtime.
 */
export default function ShortcutCard({
  testId,
  title,
  description,
  icon,
  toggleLabel,
  toggleHint,
  toggleTestId,
  hotkeySetting,
  enabledSetting,
  defaultHotkey,
  buttonTestId,
  resetTestId,
  statusTestId,
  shortcutHint = "Click, then press the keys you want. Escape cancels.",
  readHotkeyState,
  platform,
  children,
}) {
  const [enabled, setEnabled] = useSetting(enabledSetting, true);
  const [hotkey, setHotkey] = useSetting(hotkeySetting, defaultHotkey);
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState("");
  const [state, setState] = useState(null); // main's registration result: { accelerator, enabled, ok, error, backend }
  const readRef = useRef(readHotkeyState);
  readRef.current = readHotkeyState;
  const isMac = isMacPlatform(platform);
  const current = hotkey || defaultHotkey;
  // what main actually armed (a hand-edited unsafe value falls back to the default there)
  const shown = state && state.accelerator ? state.accelerator : current;
  const off = enabled === false;

  useEffect(() => {
    let alive = true;
    const read = () =>
      Promise.resolve(readRef.current?.())
        .then(result => {
          if (alive && result && typeof result === "object") setState(result);
        })
        .catch(() => {});
    read();
    const unsubscribe = window.electron?.onSettingsChanged?.((_event, settings) => {
      if (settings && (hotkeySetting in settings || enabledSetting in settings)) read();
    });
    return () => {
      alive = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [current, enabled, hotkeySetting, enabledSetting]);

  // The Hyprland bridge may still be connecting when Settings mounts; poll briefly so the card
  // switches from the pending error to active as soon as the retry succeeds.
  useEffect(() => {
    if (!state || state.ok !== false || off || !String(state.error || "").startsWith("Waiting for Hyprland")) {
      return undefined;
    }
    const timer = setTimeout(() => {
      Promise.resolve(readRef.current?.())
        .then(result => {
          if (result && typeof result === "object") setState(result);
        })
        .catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, [state, off]);

  // recording ends when the switch is turned off or the user clicks elsewhere
  useEffect(() => {
    if (off) setRecording(false);
  }, [off]);
  useEffect(() => {
    if (!recording) return undefined;
    const onDown = event => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest(".set-hotkey-group")) return;
      setRecording(false);
      setNote("");
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [recording]);

  // while recording, the next key combo (with a modifier or a function key) becomes the shortcut
  useEffect(() => {
    if (!recording) return undefined;
    const onKey = event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      if (event.key === "Escape" && bare) {
        setRecording(false);
        setNote("");
        return;
      }
      const accelerator = acceleratorFromEvent(event, isMac);
      if (!accelerator) {
        setNote(
          isMac
            ? "Press a modifier (Cmd, Option or Shift) together with a key, or a function key."
            : "Press a modifier (Ctrl, Alt or Shift) together with a key, or a function key."
        );
        return;
      }
      setHotkey(accelerator);
      setRecording(false);
      setNote("");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, isMac, setHotkey]);

  const armed = Boolean(!off && state && state.enabled && state.accelerator === current);
  const registrationError = armed && state.ok === false ? state.error || "That shortcut could not be registered." : "";
  const tone = registrationError || note ? " is-bad" : "";
  // positive status only names what main really armed for the chord the user picked
  let status = "";
  if (off && !recording) status = "Shortcut is off";
  else if (armed && !recording && state.ok !== false) {
    status = state.backend === "hyprland" ? "Active in Hyprland, works in fullscreen games" : "Shortcut active";
  }
  const statusTone = off ? " is-off" : "";
  const keys = formatAccelerator(shown, isMac)
    .split(isMac ? /\s+/ : /\+/)
    .filter(Boolean);

  return (
    <section className="card sc-card" data-testid={testId}>
      <header className="sc-head">
        <span className="sc-ico" aria-hidden="true">
          {icon}
        </span>
        <div className="sc-heading">
          <h2 className="card-title sc-title">{title}</h2>
          <p className="sc-desc">{description}</p>
        </div>
      </header>

      <label className="row sc-toggle">
        <input
          type="checkbox"
          data-testid={toggleTestId}
          checked={!off}
          onChange={event => setEnabled(event.target.checked)}
        />
        <span className="sc-toggle-text">
          <strong>{toggleLabel}</strong>
          <span className="hint">{toggleHint}</span>
        </span>
      </label>

      {children}

      <div className={"row set-row sc-key-row" + (off ? " is-off" : "")}>
        <span className="sc-key-copy">
          <strong>Shortcut</strong>
          <span className="hint">
            {recording ? "Listening for keys. Press Escape to cancel." : shortcutHint}
          </span>
        </span>
        <span className="set-hotkey-group sc-recorder">
          <button
            type="button"
            className={"set-hotkey-btn" + (recording ? " recording" : "")}
            data-testid={buttonTestId}
            aria-pressed={recording}
            aria-label={
              recording
                ? "Recording shortcut. Press the keys you want, or Escape to cancel."
                : `Shortcut ${formatAccelerator(shown, isMac)}. Activate to change.`
            }
            disabled={off}
            title={recording ? "Press the keys you want" : "Click, then press the keys you want"}
            onClick={() => {
              setNote("");
              setRecording(value => !value);
            }}
          >
            {recording ? (
              <span className="sc-listening">
                <i aria-hidden="true" />
                <span>Press keys…</span>
              </span>
            ) : (
              <>
                <span className="set-hotkey-keys" key={shown}>
                  {keys.map((key, index) => (
                    <span key={`${key}-${index}`}>
                      {index > 0 && !isMac ? (
                        <span className="set-hotkey-plus" aria-hidden="true">
                          +
                        </span>
                      ) : null}
                      <kbd>{key}</kbd>
                    </span>
                  ))}
                </span>
                <Pencil className="sc-key-edit" size={12} aria-hidden="true" />
              </>
            )}
          </button>
          {!off && shown !== defaultHotkey && !recording ? (
            <button
              type="button"
              className="btn btn-sm sc-reset"
              data-testid={resetTestId}
              onClick={() => {
                setNote("");
                setHotkey(defaultHotkey);
              }}
            >
              Reset
            </button>
          ) : null}
        </span>
      </div>

      {registrationError || note ? (
        <p className={"set-hotkey-note sc-note" + tone} role="status">
          {registrationError || note}
        </p>
      ) : status ? (
        <p
          className={"set-hotkey-status sc-status" + statusTone}
          data-testid={statusTestId}
          role="status"
        >
          <span className="set-hotkey-dot" aria-hidden="true" />
          <span>{status}</span>
        </p>
      ) : null}
    </section>
  );
}
