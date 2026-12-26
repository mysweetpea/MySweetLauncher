import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { searchEpic, searchIgn } from "./discoverApi.mjs";
import { diffPreview } from "./metadataMatch.mjs";

function platformText(platforms) {
  if (!Array.isArray(platforms) || !platforms.length) return "";
  return platforms.slice(0, 4).join(" · ");
}

const titleKey = value =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Small modal that searches IGN for a game and hands the picked result
 * ({ slug, name, image, platforms, … }) back to the caller. Used by Edit game to
 * grab / change metadata without requiring a Steam page.
 */
export default function MetadataMatchDialog({
  open,
  initialQuery,
  onClose,
  onPick,
  busy = false,
  epic = false,
  review = null,
  onApplyReview,
  onReviewBack = null,
}) {
  const [query, setQuery] = useState(initialQuery || "");
  const [state, setState] = useState({ loading: false, error: "", results: [], searched: false });
  const [selected, setSelected] = useState(new Set());
  const inputRef = useRef(null);
  const dialogRef = useRef(null);
  const requestRef = useRef(0);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const reviewRef = useRef(review);
  reviewRef.current = review;
  const onReviewBackRef = useRef(onReviewBack);
  onReviewBackRef.current = onReviewBack;
  const requestClose = () => {
    if (!busyRef.current) onClose?.();
  };

  const runSearch = async value => {
    const text = String(value === undefined ? query : value).trim();
    const ticket = ++requestRef.current;
    if (text.length < 2) {
      setState({ loading: false, error: "Type at least two characters of the name.", results: [], searched: false });
      return;
    }
    setState(previous => ({ ...previous, loading: true, error: "", results: [] }));
    let ignError = null;
    let epicError = null;
    const tasks = [
      searchIgn(text).catch(error => {
        ignError = error;
        return [];
      }),
    ];
    if (epic) {
      tasks.push(
        searchEpic(text).catch(error => {
          epicError = error;
          return [];
        })
      );
    }
    const [ignRows, epicRows] = await Promise.all(tasks);
    if (ticket !== requestRef.current) return;
    const results = (ignRows || [])
      .slice(0, epic ? 12 : 16)
      .map(item => ({ ...item, provider: "ign" }));
    if (epic) {
      const seen = new Set(results.map(item => titleKey(item.name)).filter(Boolean));
      for (const row of epicRows || []) {
        const name = String(row.title || row.name || "").trim();
        const key = titleKey(name);
        if (!name || (key && seen.has(key))) continue;
        if (key) seen.add(key);
        results.push({
          ...row,
          name,
          provider: "epic",
          slug: row.slug || row.id || "",
          image: (row.artwork && row.artwork.cover) || "",
          platforms: ["PC"],
        });
      }
    }
    if (!results.length && (ignError || epicError)) {
      const error = ignError || epicError;
      setState({ loading: false, error: String((error && error.message) || error), results: [], searched: true });
      return;
    }
    setState({ loading: false, error: "", results: results.slice(0, 20), searched: true });
  };

  useEffect(() => {
    if (!open) return undefined;
    const text = String(initialQuery || "").trim();
    requestRef.current += 1; // ignore any search still in flight from a previous open/query
    setQuery(text);
    setState({ loading: false, error: "", results: [], searched: false });
    if (text.length >= 2) runSearch(text);
    const opener = document.activeElement;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      requestRef.current += 1;
      cancelAnimationFrame(frame);
      if (opener && typeof opener.focus === "function") opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key === "Escape") {
        if (busyRef.current) return;
        event.stopImmediatePropagation();
        if (reviewRef.current && onReviewBackRef.current) onReviewBackRef.current();
        else onClose?.();
        return;
      }
      if (event.key !== "Tab") return;
      const box = dialogRef.current;
      if (!box) return;
      const focusables = [...box.querySelectorAll("button, input, select, textarea, a[href], [tabindex='0']")].filter(
        element => element.offsetParent !== null && !element.disabled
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

  useEffect(() => {
    if (!review) {
      setSelected(new Set());
      if (!open) return undefined;
      const frame = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    // Manual edits start unchecked so a click on "Change metadata" never silently wipes them;
    // automatic fields that differ can update as before but can also be unticked.
    setSelected(new Set((review.rows || []).filter(row => !row.manual).map(row => row.key)));
    const frame = requestAnimationFrame(() => {
      const first = dialogRef.current && dialogRef.current.querySelector("input[type='checkbox']");
      if (first) first.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [review, open]);

  if (!open) return null;

  let subtitle = "Pick this game’s IGN page to update the fields IGN has data for: name, description, developer, publisher, release date, genres and links.";
  if (epic) {
    subtitle = "Pick an IGN or Epic Games result to update the fields it has data for: name, description, developer, publisher, release date, genres, tags and links.";
  }
  if (review) {
    subtitle = `Fetched from ${review.sources || "IGN"} · ${review.title}. These fields are different from the metadata fetched — choose which ones to replace.`;
  }

  const toggleField = (key, checked) => {
    setSelected(previous => {
      const next = new Set(previous);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  return createPortal(
    <div
      className="modal-backdrop sm-backdrop mm-backdrop"
      data-testid="meta-match-layer"
      onClick={event => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal sm-modal mm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Search metadata"
        aria-busy={busy}
        data-testid="meta-match"
      >
        <header className="sm-head">
          <div>
            <h2>{review ? "Review metadata changes" : "Search metadata"}</h2>
            <p className="sm-sub">{subtitle}</p>
          </div>
          <button
            type="button"
            className="gf-close"
            aria-label="Close"
            data-testid="meta-match-close"
            disabled={busy}
            onClick={requestClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {review ? (
          <>
            <div className="mm-review" data-testid="meta-review">
              <p className="mm-review-summary" role="status" data-testid="meta-review-count">
                {review.rows.length} {review.rows.length === 1 ? "change differs" : "changes differ"} from the fetched
                metadata. Fields you edited are unticked.
              </p>
              <div className="mm-diff-list">
                {review.rows.map(row => {
                  const checked = selected.has(row.key);
                  return (
                    <label
                      key={row.key}
                      className={"mm-diff-row" + (checked ? " is-selected" : "")}
                      data-testid={`meta-review-row-${row.key}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        data-testid={`meta-review-${row.key}`}
                        onChange={event => toggleField(row.key, event.target.checked)}
                      />
                      <span className="mm-diff-body">
                        <span className="mm-diff-head">
                          <b>{row.label}</b>
                          {row.manual && <em className="mm-diff-tag">edited by you</em>}
                        </span>
                        <span className="mm-diff-values">
                          <span className="mm-diff-col">
                            <span className="mm-diff-k">Current</span>
                            <span className="mm-diff-v">{diffPreview(row.current) || "—"}</span>
                          </span>
                          <span className="mm-diff-col">
                            <span className="mm-diff-k">Fetched</span>
                            <span className="mm-diff-v">{diffPreview(row.fetched) || "—"}</span>
                          </span>
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="mm-review-actions">
              <button
                type="button"
                className="btn"
                data-testid="meta-review-back"
                disabled={busy}
                onClick={() => onReviewBack?.()}
              >
                Back to results
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="meta-review-apply"
                disabled={busy || !selected.size}
                onClick={() => onApplyReview?.([...selected])}
              >
                {selected.size
                  ? `Replace ${selected.size} ${selected.size === 1 ? "field" : "fields"}`
                  : "Select a field to replace"}
              </button>
            </div>
            <p className="sm-foot">
              Only ticked fields are replaced; unticked fields stay as they are. Replaced fields return to
              automatic metadata updates.
            </p>
          </>
        ) : (
          <>
        <form
          className="sm-search"
          onSubmit={event => {
            // portals bubble through the React tree: keep this from submitting the host GameForm
            event.stopPropagation();
            event.preventDefault();
            runSearch(query);
          }}
        >
          <Search size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            data-testid="meta-match-input"
            placeholder={epic ? "Search IGN or Epic Games by name" : "Search IGN by name"}
            aria-label={epic ? "Search IGN or Epic Games by name" : "Search IGN by name"}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <button type="submit" className="btn btn-sm" data-testid="meta-match-search" disabled={state.loading || busy}>
            {state.loading ? "Searching…" : "Search"}
          </button>
        </form>

        {state.error && (
          <div className="form-error" role="alert" data-testid="meta-match-error">
            {state.error}
          </div>
        )}

        <div className="sm-results" data-testid="meta-match-results" aria-busy={state.loading}>
          {state.results.map(item => (
            <button
              key={item.slug || item.id || item.name}
              type="button"
              className="sm-row"
              data-testid="meta-match-result"
              data-provider={item.provider || "ign"}
              data-slug={item.slug || ""}
              disabled={busy || state.loading}
              onClick={() => onPick?.(item)}
            >
              {item.image ? (
                <img
                  className="sm-thumb sm-thumb-ign"
                  src={item.image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={event => {
                    event.currentTarget.style.visibility = "hidden";
                  }}
                />
              ) : (
                <span className="sm-thumb sm-thumb-ign sm-thumb-blank" aria-hidden="true">
                  {(item.name || "?").slice(0, 1)}
                </span>
              )}
              <span className="sm-row-text">
                <b>{item.name}</b>
                <span>
                  {[
                    item.releaseDate ? String(item.releaseDate).slice(0, 4) : "",
                    platformText(item.platforms),
                    item.provider === "epic" ? "Epic Games" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "IGN game"}
                </span>
              </span>
              <span className="sm-row-cta">{busy ? "Using…" : "Use"}</span>
            </button>
          ))}
          {!state.loading && state.searched && !state.results.length && !state.error && (
            <p className="sm-empty" data-testid="meta-match-empty">
              No results. Try the game’s full title.
            </p>
          )}
        </div>

        <p className="sm-foot">
          Results come from IGN{epic ? " and Epic Games" : ""}. Picking a result shows which fields would change
          before anything is applied.
        </p>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
