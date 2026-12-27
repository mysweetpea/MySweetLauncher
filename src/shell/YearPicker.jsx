import { useState } from "react";
import Select from "./Select.jsx";
import { currentPeriod, validCompletionYear } from "./statuses.mjs";

const CUSTOM_YEAR = "__custom";

/**
 * Completion-year picker: the recent-year list plus "Custom year…" which reveals a 4-digit input
 * (any year 1900–2100 — a game can have been finished long before the launcher's default list).
 * The parent value stays numeric; the custom draft only commits once four valid digits are typed.
 */
export function YearPicker({ value, options = [], onChange, testId, ariaLabel = "Completion year", className = "" }) {
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState("");
  const year = Number(value);
  const list = validCompletionYear(year) && !options.includes(year) ? [...options, year].sort((a, b) => b - a) : options;
  const pick = event => {
    const next = String(event.target.value);
    if (next === CUSTOM_YEAR) {
      const seed = validCompletionYear(year) ? year : currentPeriod().year;
      setCustom(true);
      setDraft(String(seed));
      onChange(seed);
      return;
    }
    setCustom(false);
    if (validCompletionYear(next)) onChange(Number(next));
  };
  const type = event => {
    const raw = String(event.target.value || "").replace(/[^\d]/g, "").slice(0, 4);
    setDraft(raw);
    if (validCompletionYear(raw)) onChange(Number(raw));
  };
  const commit = () => {
    if (validCompletionYear(draft)) return;
    const fallback = validCompletionYear(year) ? year : currentPeriod().year;
    setDraft(String(fallback));
    onChange(fallback);
  };
  return (
    <>
      <Select className={className} data-testid={testId} aria-label={ariaLabel} value={custom ? CUSTOM_YEAR : String(year)} onChange={pick}>
        {list.map(item => (
          <option key={item} value={String(item)}>{item}</option>
        ))}
        <option value={CUSTOM_YEAR}>Custom year…</option>
      </Select>
      {custom && (
        <input
          className="completion-year-input"
          data-testid={`${testId}-input`}
          type="number"
          inputMode="numeric"
          min="1900"
          max="2100"
          step="1"
          placeholder="Year"
          aria-label={`${ariaLabel} (custom)`}
          value={draft}
          onChange={type}
          onBlur={commit}
          autoFocus
        />
      )}
    </>
  );
}

export default YearPicker;
