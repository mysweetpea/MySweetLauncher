import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Link2Off, X } from "lucide-react";
import { diffPreview } from "./metadataMatch.mjs";

/**
 * "Unlink metadata" dialog: when the wrong IGN/Epic result was picked for an entry, this removes
 * the details the match wrote (fields, links, fetched artwork) so the page stops showing the other
 * game's trailer and facts. Everything the entry still has a value for is listed and ticked by
 * default; untick what you want to keep.
 */
export default function UnlinkMetadataDialog({ open, name, rows = [], onClose, onApply }) {
  const [selected, setSelected] = useState(() => new Set());
  const dialogRef = useRef(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  useEffect(() => {
    if (!open) return undefined;
    // everything the match could have written starts ticked; hand-edited fields stay unticked
    setSelected(new Set(rowsRef.current.filter(row => !row.manual).map(row => row.key)));
    const opener = document.activeElement;
    const frame = requestAnimationFrame(() => {
      const first = dialogRef.current && dialogRef.current.querySelector("input[type='checkbox']");
      if (first) first.focus();
      else dialogRef.current?.querySelector(".unl-apply")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (opener && typeof opener.focus === "function") opener.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        onClose?.();
        return;
      }
      if (event.key !== "Tab") return;
      const box = dialogRef.current;
      if (!box) return;
      const focusables = [...box.querySelectorAll("button, input, select, textarea, a[href], [tabindex='0']")].filter(
        element => element.offsetParent !== null && !element.disabled && !(element.type === "checkbox" && element.tabIndex < 0)
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !box.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !box.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const total = rows.length;
  const toggleField = (key, checked) => {
    setSelected(previous => {
      const next = new Set(previous);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  const allSelected = total > 0 && selected.size === total;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map(row => row.key)));

  return createPortal(
    <div
      className="modal-backdrop sm-backdrop mm-backdrop unl-backdrop"
      data-testid="meta-unlink-layer"
      onClick={event => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        className="modal sm-modal mm-modal mm-dialog unl-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unl-title"
        data-testid="meta-unlink"
      >
        <header className="sm-head">
          <span className="unl-badge" aria-hidden="true">
            <Link2Off size={17} />
          </span>
          <div className="unl-headtext">
            <h2 id="unl-title">Unlink metadata</h2>
            <p className="sm-sub">
              Choose what to remove from {name || "this game"}. Ticked items are cleared; anything you leave unticked stays.
            </p>
          </div>
          <button
            type="button"
            className="gf-close"
            aria-label="Close"
            data-testid="meta-unlink-close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="unl-tools">
          <span className="unl-count" role="status" data-testid="meta-unlink-count">
            {selected.size} of {total} selected
          </span>
          <button
            type="button"
            className="unl-toggle"
            data-testid="meta-unlink-toggle"
            onClick={toggleAll}
            disabled={!total}
          >
            {allSelected ? "Clear selection" : "Select all"}
          </button>
        </div>

        <div className="unl-list" role="group" aria-label="Metadata to remove">
          {rows.map((row, index) => {
            const checked = selected.has(row.key);
            return (
              <label
                key={row.key}
                className={"unl-row" + (checked ? " is-on" : "") + (row.manual ? " is-manual" : "")}
                style={{ "--i": index }}
                data-testid={`meta-unlink-row-${row.key}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  data-testid={`meta-unlink-${row.key}`}
                  onChange={event => toggleField(row.key, event.target.checked)}
                />
                <span className="unl-check" aria-hidden="true">
                  <Check size={13} />
                </span>
                <span className="unl-text">
                  <span className="unl-name">
                    <b>{row.label}</b>
                    {row.manual ? <em className="mm-diff-tag">edited by you</em> : null}
                  </span>
                  <span className="unl-val">{diffPreview(row.value, 160) || "—"}</span>
                </span>
                {row.thumb ? <img className="unl-thumb" src={row.thumb} alt="" loading="lazy" /> : null}
              </label>
            );
          })}
          {!total && <p className="unl-empty">Nothing to unlink — this entry has no metadata from a match.</p>}
        </div>

        <p className="unl-note">
          Clearing the links also clears the trailer, screenshots and news that come from them. The game keeps its name —
          edit it above if the match changed it.
        </p>

        <div className="mm-review-actions">
          <button type="button" className="btn" data-testid="meta-unlink-cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary unl-apply"
            data-testid="meta-unlink-apply"
            disabled={!selected.size}
            onClick={() => onApply?.([...selected])}
          >
            {selected.size
              ? `Unlink ${selected.size} ${selected.size === 1 ? "item" : "items"}`
              : "Nothing selected"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
