import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

/** Flatten any nested text (string/number/elements) inside an <option> into one label. */
function textOf(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node.props) return textOf(node.props.children);
  return "";
}

/** Accept native <option> children so existing <select> markup can become <Select> unchanged. */
function collectOptions(children) {
  const out = [];
  const walk = node => {
    if (node === null || node === undefined || typeof node === "boolean") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node === "object" && node.props) {
      if (node.type === "option") {
        const label = textOf(node.props.children);
        const raw = node.props.value !== undefined ? node.props.value : label;
        out.push({ value: String(raw ?? ""), label, disabled: Boolean(node.props.disabled) });
        return;
      }
      if (node.props.children !== undefined) walk(node.props.children);
    }
  };
  walk(children);
  return out;
}

/**
 * Shared premium dropdown — a styled button + portalled listbox. Drop-in replacement for
 * <Select> that keeps the value/onChange({ target: { value } }) contract; native GTK/Chromium
 * popups rendered option text invisible in the dark theme.
 */
export default function Select({
  value = "",
  onChange,
  children,
  className = "",
  disabled = false,
  placeholder = "",
  ...rest
}) {
  const options = collectOptions(children);
  const currentValue = String(value ?? "");
  const selectedIndex = options.findIndex(option => option.value === currentValue);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const rootRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const listId = useId();

  const place = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < 190 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 240), Math.max(240, Math.min(window.innerWidth - 16, 460)));
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    if (openUp) {
      setPos({
        left,
        width,
        bottom: Math.max(8, window.innerHeight - rect.top + 6),
        maxHeight: Math.max(120, Math.min(320, spaceAbove - 14)),
      });
    } else {
      setPos({
        left,
        width,
        top: rect.bottom + 6,
        maxHeight: Math.max(120, Math.min(320, spaceBelow - 14)),
      });
    }
  };

  useLayoutEffect(() => {
    if (open) place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = event => {
      if (rootRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onView = () => place();
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onView);
    window.addEventListener("scroll", onView, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onView);
      window.removeEventListener("scroll", onView, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || active < 0) return;
    const node = menuRef.current?.querySelector(`[data-idx="${active}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const openMenu = () => {
    if (disabled) return;
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };

  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };

  const choose = option => {
    if (!option || option.disabled) return;
    onChange?.({ target: { value: option.value }, currentTarget: { value: option.value } });
    close(true);
  };

  const move = delta => {
    if (!options.length) return;
    let next = active;
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setActive(next);
        break;
      }
    }
  };

  const onKeyDown = event => {
    if (disabled) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const label = selected ? selected.label : placeholder || (options[0] ? options[0].label : "");

  return (
    <div className={"msp-select" + (open ? " is-open" : "") + (disabled ? " is-disabled" : "")} ref={rootRef}>
      <button
        type="button"
        ref={btnRef}
        className={"msp-select-btn" + (className ? ` ${className}` : "")}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        title={selected ? selected.label : undefined}
        onClick={event => {
          // Portalled listbox clicks bubble through the React tree into any click-outside parent
          // (e.g. the library split pane closes the detail on any non-.pnd click). Don't let the
          // trigger or options masquerade as an outside click.
          event.stopPropagation();
          if (open) close(false);
          else openMenu();
        }}
        onKeyDown={onKeyDown}
        {...rest}
      >
        <span className={"msp-select-label" + (selected ? "" : " is-placeholder")}>{label}</span>
        <ChevronDown size={14} className="msp-select-chev" aria-hidden="true" />
      </button>
      {open &&
        pos &&
        createPortal(
          <ul
            ref={menuRef}
            id={listId}
            className="msp-select-menu"
            role="listbox"
            aria-label={rest["aria-label"] || undefined}
            onClick={event => event.stopPropagation()}
            onPointerDown={event => event.stopPropagation()}
            onMouseDown={event => event.stopPropagation()}
            style={{
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
              top: pos.top,
              bottom: pos.bottom,
            }}
          >
            {options.map((option, index) => {
              const isSelected = option.value === currentValue;
              return (
                <li
                  key={`${option.value}-${index}`}
                  id={`${listId}-${index}`}
                  data-idx={index}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  className={
                    "msp-select-opt" +
                    (index === active ? " is-active" : "") +
                    (isSelected ? " is-selected" : "") +
                    (option.disabled ? " is-disabled" : "")
                  }
                  onPointerDown={event => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onMouseDown={event => event.stopPropagation()}
                  onMouseEnter={() => {
                    if (!option.disabled) setActive(index);
                  }}
                  onClick={() => choose(option)}
                >
                  <span className="msp-select-opt-label">{option.label}</span>
                  {isSelected && <Check size={13} className="msp-select-check" aria-hidden="true" />}
                </li>
              );
            })}
          </ul>,
          document.body
        )}
    </div>
  );
}
