import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cleanError } from "./GameForm.jsx";
import { formatPlaytime, parseDurationInput, splitPlaytime } from "./playtimeFormat.mjs";

const api = () => window.electron?.msp?.library;

function todayInput() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Correct a game's playtime: set the total (fix an imported total) or add a dated session.
 * Sessions feed the charts and Year in review; the total is what the Playtime page adds up.
 */
export default function PlaytimeDialog({ game, onClose, onSaved }) {
  const initial = splitPlaytime(game?.playtimeSeconds || 0);
  const [hours, setHours] = useState(String(initial.hours));
  const [minutes, setMinutes] = useState(String(initial.minutes));
  const [date, setDate] = useState(todayInput());
  const [sessHours, setSessHours] = useState("1");
  const [sessMinutes, setSessMinutes] = useState("0");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const firstRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => firstRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKey = event => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!game) return null;

  const runSave = async (kind, write, message) => {
    if (busy) return;
    setBusy(kind);
    setError("");
    let saved = false;
    try {
      await write();
      saved = true;
    } catch (e) {
      setError(cleanError(e) || message);
    } finally {
      setBusy("");
    }
    if (saved) {
      try {
        await onSaved?.();
      } catch {
        // the write already succeeded; a reload failure must not look like a save failure
      }
    }
  };

  const saveTotal = () => {
    const total = parseDurationInput(hours, minutes, { allowZero: true });
    if (total === null) {
      setError("Enter whole hours and 0-59 minutes");
      return;
    }
    return runSave("total", () => api().setPlaytime({ gameId: game.id, seconds: total }), "Could not save playtime");
  };

  const addSession = () => {
    if (!date) {
      setError("Pick a date for the session");
      return;
    }
    const seconds = parseDurationInput(sessHours, sessMinutes, { allowZero: false });
    if (seconds === null) {
      setError("Enter a session length of at least 1 minute (minutes 0-59)");
      return;
    }
    return runSave(
      "session",
      () => api().addPlaySession({ gameId: game.id, date, seconds }),
      "Could not add the session"
    );
  };

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal ptd-modal" role="dialog" aria-modal="true" aria-labelledby="ptd-title" data-testid="ptd-modal">
        <header className="modal-head">
          <h2 id="ptd-title">Correct playtime</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="ptd-body">
          <p className="ptd-game" data-testid="ptd-game">
            <strong>{game.name}</strong>
            <span>currently {formatPlaytime(game.playtimeSeconds)}</span>
          </p>
          {error && (
            <p className="form-error ptd-error" role="alert" data-testid="ptd-error">
              {error}
            </p>
          )}
          <section className="ptd-sec">
            <h3 className="ptd-sec-title">Set total playtime</h3>
            <div className="ptd-row">
              <label className="field">
                <span>Hours</span>
                <input
                  ref={firstRef}
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  data-testid="ptd-total-hours"
                  value={hours}
                  onChange={event => setHours(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Minutes</span>
                <input
                  type="number"
                  min="0"
                  max="59"
                  step="1"
                  inputMode="numeric"
                  data-testid="ptd-total-minutes"
                  value={minutes}
                  onChange={event => setMinutes(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="ptd-total-save"
                disabled={Boolean(busy)}
                onClick={saveTotal}
              >
                {busy === "total" ? "Saving…" : "Save total"}
              </button>
            </div>
          </section>
          <section className="ptd-sec">
            <h3 className="ptd-sec-title">Add a play session</h3>
            <div className="ptd-row">
              <label className="field">
                <span>Date</span>
                <input
                  type="date"
                  max={todayInput()}
                  data-testid="ptd-session-date"
                  value={date}
                  onChange={event => setDate(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Hours</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  data-testid="ptd-session-hours"
                  value={sessHours}
                  onChange={event => setSessHours(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Minutes</span>
                <input
                  type="number"
                  min="0"
                  max="59"
                  step="1"
                  inputMode="numeric"
                  data-testid="ptd-session-minutes"
                  value={sessMinutes}
                  onChange={event => setSessMinutes(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn ptd-add"
                data-testid="ptd-session-add"
                disabled={Boolean(busy)}
                onClick={addSession}
              >
                {busy === "session" ? "Adding…" : "Add session"}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body
  );
}
