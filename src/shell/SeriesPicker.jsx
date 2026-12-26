import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, X } from "lucide-react";
import { matchSeries, seriesKey } from "./seriesKeys.mjs";

/**
 * Series combobox for Edit game → Details. Lists the library's existing series (game counts,
 * most-used first), filters as you type, and can create a new name. Text that only differs from
 * an existing series by case/punctuation snaps to the existing row instead of making a twin
 * ("Assassin's Creed" vs "Assassin’s Creed") so the detail page's "Same series" related row
 * keeps matching.
 */
export default function SeriesPicker({ value = "", options = [], onChange, placeholder = "No series", ...rest }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(String(value ?? ""));
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const menuRef = useRef(null);
  const listId = useId();
  const current = String(value ?? "");

  useEffect(() => {
    setQuery(current);
  }, [current]);

  const typed = query.trim();
  const typedKey = seriesKey(typed);
  const rows = useMemo(() => {
    // Two rows that differ only by case/accents/apostrophe style ("Assassin's" vs "Assassin’s")
    // read as the same name in the list — keep the one with the most games, most-used first.
    const seen = new Set();
    const unique = [];
    const byGames = [...options].sort((a, b) => Number((b && b.games) || 0) - Number((a && a.games) || 0));
    for (const option of byGames) {
      const key = seriesKey(option && option.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push({ value: option.name, games: Number(option.games || 0) });
    }
    const matches = unique
      .filter(option => !typedKey || seriesKey(option.value).includes(typedKey))
      .sort((a, b) => b.games - a.games || a.value.localeCompare(b.value, undefined, { sensitivity: "base" }))
      .map(option => ({ type: "existing", ...option }));
    if (typed && !seen.has(typedKey)) matches.push({ type: "new", value: typed, games: 0 });
    return matches;
  }, [options, typed, typedKey]);

  const place = () => {
    const input = inputRef.current;
    if (!input) return;
    const rect = input.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 240), Math.max(240, window.innerWidth - 16));
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    if (openUp) {
      setPos({ left, width, bottom: Math.max(8, window.innerHeight - rect.top + 6), maxHeight: Math.max(120, Math.min(320, spaceAbove - 14)) });
    } else {
      setPos({ left, width, top: rect.bottom + 6, maxHeight: Math.max(120, Math.min(320, spaceBelow - 14)) });
    }
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = event => {
      if (rootRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      commit();
      setOpen(false);
    };
    const onView = () => place();
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("resize", onView);
    window.addEventListener("scroll", onView, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("resize", onView);
      window.removeEventListener("scroll", onView, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query]);

  useEffect(() => {
    if (!open || active < 0) return;
    menuRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const apply = next => {
    onChange?.({ target: { value: next }, currentTarget: { value: next } });
  };

  /** Snap the typed text to the existing series it normalizes to (or keep it as typed). */
  const commit = () => {
    const text = query.trim();
    if (seriesKey(text) === seriesKey(current)) {
      if (query !== current) setQuery(current); // same series, different spelling: show the saved one
      return;
    }
    const match = matchSeries(options, text);
    const next = match ? match.name : text;
    if (next !== current) apply(next);
    if (next !== query) setQuery(next);
  };

  const choose = row => {
    if (!row) return;
    apply(row.value);
    setQuery(row.value);
    setOpen(false);
    inputRef.current?.focus();
  };

  const move = delta => {
    if (!rows.length) return;
    setActive(index => (index + delta + rows.length) % rows.length);
  };

  const onKeyDown = event => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      else move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (open) move(-1);
    } else if (event.key === "Enter") {
      if (open) {
        event.preventDefault();
        choose(rows[Math.min(active, rows.length - 1)]);
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.stopPropagation();
        setOpen(false);
        setQuery(current);
      }
    } else if (event.key === "Tab") {
      if (open) {
        commit();
        setOpen(false);
      }
    }
  };

  return (
    <div className="gf-combo" ref={rootRef}>
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && rows[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        maxLength={60}
        placeholder={placeholder}
        value={query}
        onChange={event => {
          setQuery(event.target.value);
          setActive(0);
          if (!open) setOpen(true);
        }}
        onFocus={event => {
          setActive(0);
          setOpen(true);
          event.target.select();
        }}
        onClick={() => {
          // re-open after a pick (the input keeps focus, so focus alone does not fire again)
          if (!open) {
            setActive(0);
            setOpen(true);
          }
        }}
        onBlur={event => {
          if (menuRef.current?.contains(event.relatedTarget)) return;
          commit();
        }}
        onKeyDown={onKeyDown}
        {...rest}
      />
      <span className="gf-combo-btns">
        {current && (
          <button
            type="button"
            className="gf-combo-btn"
            aria-label="Clear series"
            data-testid="gf-series-clear"
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              apply("");
              setQuery("");
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="gf-combo-btn"
          aria-label="Show series"
          tabIndex={-1}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            if (open) {
              commit();
              setOpen(false);
            } else {
              setActive(0);
              setOpen(true);
              inputRef.current?.focus();
            }
          }}
        >
          <ChevronDown size={14} aria-hidden="true" className={"gf-combo-chev" + (open ? " is-open" : "")} />
        </button>
      </span>
      {open &&
        pos &&
        createPortal(
          <ul
            ref={menuRef}
            id={listId}
            className="msp-select-menu"
            role="listbox"
            aria-label="Series"
            onPointerDown={event => event.stopPropagation()}
            onMouseDown={event => event.stopPropagation()}
            onClick={event => event.stopPropagation()}
            style={{ left: pos.left, width: pos.width, maxHeight: pos.maxHeight, top: pos.top, bottom: pos.bottom }}
          >
            {rows.map((row, index) => (
              <li
                key={`${row.type}-${row.value}-${index}`}
                id={`${listId}-${index}`}
                data-idx={index}
                role="option"
                aria-selected={row.value === current}
                data-testid={row.type === "new" ? "gf-series-new" : `gf-series-opt-${index}`}
                className={"msp-select-opt" + (index === active ? " is-active" : "") + (row.value === current ? " is-selected" : "")}
                onPointerDown={event => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(row)}
              >
                {row.type === "new" ? (
                  <span className="msp-select-opt-label">Create “{row.value}”</span>
                ) : (
                  <span className="msp-select-opt-label">
                    {row.value}
                    {row.games > 0 ? <em className="gf-combo-count"> · {row.games} {row.games === 1 ? "game" : "games"}</em> : null}
                  </span>
                )}
                {row.value === current && <Check size={13} className="msp-select-check" aria-hidden="true" />}
              </li>
            ))}
            {!rows.length && <li className="gf-combo-empty">Type to find or create a series.</li>}
          </ul>,
          document.body
        )}
    </div>
  );
}
