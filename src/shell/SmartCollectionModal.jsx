import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, Sparkles, Trash2, X } from "lucide-react";
import Select from "./Select.jsx";
import { cleanError } from "./GameForm.jsx";
import {
  SMART_RULES,
  newSmartRule,
  normalizeSmartMatch,
  smartGames,
  smartRuleDef,
  smartRuleJoin,
  normalizeSmartRules,
  smartRuleOptions,
  smartRulesComplete,
} from "./smartCollections.mjs";

// Mirrors SMART_RULES_MAX in electron/modules/core/library.js — keep in sync
const RULES_MAX = 20;

/**
 * Smart collection builder: a name plus rules, with a live match count.
 * Used both to create a new smart collection and to edit (or delete) an existing one.
 */
export default function SmartCollectionModal({ open, initial, hub, onClose, onSave, onDelete }) {
  const [name, setName] = useState("");
  const [rules, setRules] = useState([]);
  // Stored match mode: fallback for legacy rules and the default connector for a new second rule.
  const [match, setMatch] = useState("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nameRef = useRef(null);

  // Latest props without re-running the initialisation effect (typing keeps its state when the
  // library reloads or the parent re-renders while the modal is open). Updated in an effect so a
  // discarded concurrent render cannot leave the refs pointing at values that never committed.
  const hubRef = useRef(hub);
  const closeRef = useRef(onClose);
  const initialId = initial ? initial.id : "";
  useEffect(() => {
    hubRef.current = hub;
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return undefined;
    setName(initial ? initial.name : "");
    const initialMatch = normalizeSmartMatch(initial && initial.match);
    if (initial) {
      // Drop unknown rules and materialize legacy connectors so every row has a concrete join.
      const normalizedInitial = normalizeSmartRules(initial.rules, initialMatch);
      setMatch(normalizedInitial.match);
      // installed / not-installed rules are legacy (collections are installed-only now) and have
      // no row type in the builder — drop them from the editing copy instead of showing a
      // rule type the dropdown cannot represent
      setRules(normalizedInitial.rules.filter(rule => SMART_RULES.some(def => def.id === rule.t)));
    } else {
      const first = newSmartRule("genre");
      setMatch("all");
      setRules([
        { ...first, v: smartRuleOptions(first, hubRef.current)[0] || "" },
        { ...newSmartRule("never"), join: "and" },
      ]);
    }
    setBusy(false);
    setError("");
    setConfirmDelete(false);
    const timer = setTimeout(() => nameRef.current?.focus(), 40);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-init only when the modal opens/switches target
  }, [open, initialId]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const normalized = normalizeSmartRules(rules, match);
  const matches = smartGames(hub.installedGames || hub.games, normalized.rules, { match: normalized.match });
  const joins = normalized.rules.slice(1).map(rule => rule.join);
  const allAnd = joins.length > 0 && joins.every(join => join === "and");
  const allOr = joins.length > 0 && joins.every(join => join === "or");
  const canSave = Boolean(name.trim()) && rules.length > 0 && smartRulesComplete(rules);
  const patchRule = (index, patch) => setRules(prev => prev.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  const toggleJoin = index => {
    const next = rules.map((rule, i) => {
      if (i !== index) return rule;
      return { ...rule, join: smartRuleJoin(rule, i, match) === "or" ? "and" : "or" };
    });
    setRules(next);
    setMatch(normalizeSmartRules(next, match).match);
  };
  const setAllJoins = kind => {
    setMatch(kind === "or" ? "any" : "all");
    setRules(prev => prev.map((rule, i) => (i === 0 ? rule : { ...rule, join: kind })));
  };
  const switchRule = (index, type) => {
    const fresh = newSmartRule(type);
    if (smartRuleDef(type).kind === "pick") {
      const options = smartRuleOptions(fresh, hub);
      fresh.v = options[0] || "";
    }
    setRules(prev =>
      prev.map((rule, i) => {
        if (i !== index) return rule;
        // Changing the rule type keeps the row's AND/OR connector.
        return i > 0 ? { ...fresh, join: smartRuleJoin(rule, i, match) } : fresh;
      })
    );
  };
  const addRule = () =>
    setRules(prev => {
      if (prev.length >= RULES_MAX) return prev;
      // A new rule inherits the connector of the rule above it; a lone first rule has none,
      // so the second rule follows the collection's match mode.
      let lastJoin = "and";
      if (prev.length === 1) lastJoin = normalizeSmartMatch(match) === "any" ? "or" : "and";
      else if (prev.length > 1) lastJoin = smartRuleJoin(prev[prev.length - 1], prev.length - 1, match);
      return [...prev, { ...newSmartRule("playedover"), join: lastJoin }];
    });
  const removeRule = index => {
    const next = rules
      .filter((_, i) => i !== index)
      .map((rule, i) => {
        if (i !== 0 || !Object.prototype.hasOwnProperty.call(rule, "join")) return rule;
        const rest = { ...rule };
        delete rest.join;
        return rest;
      });
    setRules(next);
    setMatch(normalizeSmartRules(next, match).match);
  };

  const handleSave = async () => {
    if (!canSave || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = normalizeSmartRules(rules, match);
      await onSave({ id: initial ? initial.id : undefined, name: name.trim(), rules: saved.rules, match: saved.match });
    } catch (e) {
      setError(cleanError(e));
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!initial || busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onDelete(initial.id);
    } catch (e) {
      setError(cleanError(e));
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="modal-backdrop sc-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal sc-modal" role="dialog" aria-modal="true" aria-labelledby="sc-title" data-testid="smart-modal">
        <header className="sc-head">
          <div>
            <h2 id="sc-title">{initial ? "Edit smart collection" : "New smart collection"}</h2>
            <p className="sc-sub">Name it and set the rules. It fills itself and stays up to date.</p>
          </div>
          <button type="button" className="gf-close" aria-label="Close" data-testid="smart-close" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <label className="sc-field">
          <span>Name</span>
          <input
            ref={nameRef}
            type="text"
            value={name}
            maxLength={80}
            placeholder="e.g. Backlog combat"
            data-testid="smart-name"
            onChange={event => setName(event.target.value)}
          />
        </label>

        <div className="sc-rules" data-testid="smart-rules">
          <div className="sc-rules-head">
            <span>Rules</span>
            <span className="sc-rules-note">
              {rules.length > 1 ? "Evaluated top to bottom · click and/or to combine" : "Games must match the rule"}
            </span>
            {rules.length > 1 ? (
              <div className="sc-logic" role="group" aria-label="Set all rule connectors">
                <button
                  type="button"
                  className={"sc-logic-btn" + (allAnd ? " is-on" : "")}
                  aria-pressed={allAnd}
                  data-testid="smart-match-all"
                  onClick={() => setAllJoins("and")}
                >
                  All AND
                </button>
                <button
                  type="button"
                  className={"sc-logic-btn" + (allOr ? " is-on" : "")}
                  aria-pressed={allOr}
                  data-testid="smart-match-any"
                  onClick={() => setAllJoins("or")}
                >
                  All OR
                </button>
              </div>
            ) : null}
          </div>
          {rules.map((rule, i) => {
            const def = smartRuleDef(rule.t);
            const known = smartRuleOptions(rule, hub);
            const options = rule.v && !known.includes(rule.v) ? [rule.v, ...known] : known;
            const join = i > 0 ? smartRuleJoin(rule, i, match) : "";
            return (
              <div className="sc-rule" key={i} data-testid={`smart-rule-${i}`}>
                {i === 0 ? (
                  <span className="sc-join">Where</span>
                ) : (
                  <button
                    type="button"
                    className={"sc-join sc-join-btn" + (join === "or" ? " is-or" : "")}
                    title="Click to switch between AND and OR"
                    aria-label={`Connector before rule ${i + 1}: ${join.toUpperCase()}. Click to change.`}
                    data-testid={`smart-rule-join-${i}`}
                    onClick={() => toggleJoin(i)}
                  >
                    {join}
                  </button>
                )}
                <Select
                  className="sc-sel sc-type"
                  aria-label="Rule"
                  value={rule.t}
                  onChange={event => switchRule(i, event.target.value)}
                >
                  {SMART_RULES.map(def2 => (
                    <option key={def2.id} value={def2.id}>
                      {def2.label}
                    </option>
                  ))}
                </Select>
                {def.kind === "num" ? (
                  <span className="sc-num">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      aria-label={def.label}
                      value={rule.n ?? ""}
                      data-testid={`smart-rule-n-${i}`}
                      onChange={event => patchRule(i, { n: event.target.value === "" ? "" : Number(event.target.value) })}
                    />
                    <em>{def.unit}</em>
                  </span>
                ) : null}
                {def.kind === "pick" ? (
                  <Select
                    className="sc-sel sc-pick"
                    aria-label={def.label}
                    value={rule.v || ""}
                    onChange={event => patchRule(i, { v: event.target.value })}
                  >
                    {options.map(option => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </Select>
                ) : null}
                {def.kind === "none" ? <span className="sc-val" /> : null}
                {def.kind === "text" ? (
                  <input
                    className="sc-text"
                    type="text"
                    aria-label={def.label}
                    placeholder={def.placeholder || def.label}
                    value={rule.v || ""}
                    data-testid={`smart-rule-v-${i}`}
                    onChange={event => patchRule(i, { v: event.target.value })}
                  />
                ) : null}
                <button
                  type="button"
                  className="sc-x"
                  aria-label="Remove rule"
                  disabled={rules.length <= 1}
                  data-testid={`smart-rule-x-${i}`}
                  onClick={() => removeRule(i)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            );
          })}
          <button type="button" className="sc-add" data-testid="smart-add-rule" disabled={rules.length >= RULES_MAX} onClick={addRule}>
            <Plus size={13} aria-hidden="true" /> Add a rule
          </button>
        </div>

        <div className={"sc-match" + (matches.length ? "" : " is-none")} data-testid="smart-match">
          <Sparkles size={14} aria-hidden="true" />
          <span className="sc-match-count" data-testid="smart-match-count">
            {matches.length ? `${matches.length} game${matches.length === 1 ? "" : "s"} match` : "No games match yet"}
          </span>
          {matches.length > 0 ? (
            <span className="sc-match-names">
              {matches
                .slice(0, 4)
                .map(game => game.name)
                .join(" · ")}
              {matches.length > 4 ? ` +${matches.length - 4} more` : ""}
            </span>
          ) : null}
        </div>

        {error ? (
          <div className="form-error" role="alert" data-testid="smart-error">
            {error}
          </div>
        ) : null}

        <footer className="sc-foot">
          {initial ? (
            <button
              type="button"
              className={"btn btn-sm sc-del" + (confirmDelete ? " is-confirm" : "")}
              disabled={busy}
              data-testid="smart-delete"
              onClick={handleDelete}
            >
              <Trash2 size={13} aria-hidden="true" />
              {confirmDelete ? "Click again to delete" : "Delete"}
            </button>
          ) : (
            <span />
          )}
          <span className="sc-foot-sp" />
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-sm btn-primary" data-testid="smart-save" disabled={busy || !canSave} onClick={handleSave}>
            {initial ? "Save changes" : "Create"}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
