/**
 * Shared game-field controls for BOTH editors: the Edit game modal (GameForm) and the Add game
 * wizard (AddGameWizard). One component + one set of classes, so a change here lands in both.
 * `prefix` only picks data-testids ("gf" for Edit, "wz" for the wizard) — the look is identical.
 */
import { useRef, useState } from "react";
import { Check, Plus, Search as SearchIcon, X } from "lucide-react";
import { GENRES, MODES, SIGNATURES } from "./categories.mjs";
import { isBuiltinStore, isFolderScanLabel, readStoreIcon, removeCustomStore, saveStoreWithMigration, storeGameCount } from "./customStores.mjs";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import Select from "./Select.jsx";
import SteamAbout from "./SteamAbout.jsx";
import StoreIconSearch from "./StoreIconSearch.jsx";
import { GenreGlyph, ModeGlyph, StoreLogo, SubGlyph } from "./wizardIcons.jsx";

const openExternal = url => url && window.electron?.msp?.openExternal?.(url);

export const chipSlug = label => String(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Play style: the three mode cards plus the sub-style row (Casual / Competitive). */
export function PlayStyleField({ mode, sub, onMode, onSub, prefix }) {
  const active = MODES.find(entry => entry.id === mode) || null;
  return (
    <>
      <div className="wz-modes" role="radiogroup" aria-label="Play style">
        {MODES.map(entry => {
          const on = mode === entry.id;
          return (
            <button
              type="button"
              key={entry.id}
              role="radio"
              aria-checked={on}
              className={"wz-mode" + (on ? " on" : "")}
              data-testid={`${prefix}-mode-${entry.id}`}
              onClick={() => onMode(entry.id)}
            >
              <span className="wz-mode-icon" aria-hidden="true">
                <ModeGlyph id={entry.id} size={18} />
              </span>
              <b>{entry.label}</b>
              <span className="wz-mode-dot" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {active && active.subs && active.subs.length > 1 && (
        <div className="wz-subs" role="group" aria-label="Play style detail" data-testid={`${prefix}-subs`}>
          {active.subs.map(item => {
            const on = sub === item.id;
            return (
              <button
                type="button"
                key={item.id}
                aria-pressed={on}
                className={"wz-chip" + (on ? " on" : "")}
                data-testid={`${prefix}-sub-${item.id}`}
                onClick={() => onSub(item.id)}
              >
                {on ? <Check size={13} className="wz-glyph" aria-hidden="true" /> : <SubGlyph id={item.id} size={13} />}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/**
 * A row of toggle chips (genres or tags) ending in the dashed "Add your own" chip, which turns
 * into a small inline editor (Enter adds, Esc cancels). `onAdd` receives the trimmed text.
 */
export function ChipRow({ kind = "genre", chips, isOn, onToggle, onAdd, prefix, emptyText = "" }) {
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState("");
  const isTag = kind === "tag";
  const noun = isTag ? "tag" : "genre";
  const cancel = () => {
    setOwn(false);
    setDraft("");
  };
  const submit = () => {
    const raw = draft.trim();
    if (!raw) return;
    onAdd?.(raw);
    cancel();
  };
  return (
    <div
      className={"wz-genres" + (isTag ? "" : " wz-genres-pick")}
      data-testid={`${prefix}-${isTag ? "tags" : "genres"}`}
    >
      {chips.map(label => {
        const on = isOn(label);
        return (
          <button
            type="button"
            key={label}
            aria-pressed={on}
            className={"wz-chip" + (isTag ? " wz-chip-tag" : "") + (on ? " on" : "")}
            data-testid={`${prefix}-${noun}-${chipSlug(label)}`}
            onClick={() => onToggle(label)}
          >
            {on ? (
              <Check size={13} className="wz-glyph" aria-hidden="true" />
            ) : isTag ? null : (
              <GenreGlyph label={label} size={13} />
            )}
            {label}
          </button>
        );
      })}
      {chips.length === 0 && emptyText ? <span className="muted-text">{emptyText}</span> : null}
      {own ? (
        <span
          className="wz-chipadd"
          onKeyDown={event => {
            // Escape cancels the editor from the input OR the check/cancel buttons
            if (event.key !== "Escape") return;
            event.stopPropagation();
            event.preventDefault();
            cancel();
          }}
        >
          <input
            className="wz-chipadd-in"
            data-testid={`${prefix}-${noun}-input`}
            aria-label={`New ${noun} name`}
            placeholder={isTag ? "New tag" : "New genre"}
            maxLength={40}
            autoFocus
            value={draft}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
          />
          <button
            type="button"
            className="wz-chipadd-btn wz-chipadd-ok"
            data-testid={`${prefix}-${noun}-add`}
            aria-label={`Add ${noun}`}
            title={`Add ${noun}`}
            onClick={submit}
            disabled={!draft.trim()}
          >
            <Check size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="wz-chipadd-btn"
            aria-label={`Cancel adding a ${noun}`}
            title="Cancel"
            onClick={cancel}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="wz-chip wz-chip-add"
          data-testid={`${prefix}-${noun}-own`}
          onClick={() => setOwn(true)}
        >
          <Plus size={13} aria-hidden="true" />
          Add your own
        </button>
      )}
    </div>
  );
}

/** Steam DLC chip picker: header line with the selection count + one checkbox-chip per DLC. */
export function DlcField({ options, selected, onToggle, prefix, chipTestId }) {
  const isOn = name => selected.some(value => value.toLowerCase() === name.toLowerCase());
  const count = options.filter(isOn).length;
  return (
    <div className="wz-dlcpick" data-testid={`${prefix}-dlc-pick`}>
      <div className="wz-dlcpick-head">
        <span>DLC</span>
        <em>
          {count} of {options.length} selected, from Steam
        </em>
      </div>
      <div className="wz-dlcpick-list" role="group" aria-label="DLC">
        {options.map(name => {
          const on = isOn(name);
          return (
            <button
              type="button"
              key={name}
              className={"wz-dlcchip" + (on ? " on" : "")}
              data-testid={chipTestId ? chipTestId(name) : `${prefix}-dlc-chip`}
              aria-pressed={on}
              onClick={() => onToggle(name)}
            >
              <span className="wz-dlcbox" aria-hidden="true">
                {on ? "✓" : ""}
              </span>
              <span className="wz-dlcname">{name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Store cards. Entries: { id, label, image?, logoId?, brand? } — `id` drives the test id,
 * `brand`/`logoId` pick the store glyph and its brand tint. `children` render inside the grid
 * (the wizard puts its "Add your own store" tile there).
 */
export function StoreField({ stores, isOn, onToggle, prefix, children = null }) {
  return (
    <div className="wz-stores" role="group" aria-label="Stores" data-testid={`${prefix}-stores`}>
      {stores.map(store => {
        const on = isOn(store);
        return (
          <button
            type="button"
            key={store.id}
            aria-pressed={on}
            className={"wz-store" + (on ? " on" : "")}
            data-store={store.brand || store.id}
            data-testid={`${prefix}-store-${store.id}`}
            onClick={() => onToggle(store)}
          >
            <StoreLogo id={store.logoId || store.id} image={store.image || ""} size={22} className="wz-store-glyph" />
            <span className="wz-store-name">{store.label}</span>
          </button>
        );
      })}
      {children}
    </div>
  );
}

/** Description textarea + Preview toggle (renders the HTML through the detail page's renderer). */
export function DescriptionField({ value, onChange, prefix, rows = 8, maxLength = 60000 }) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="field field-wide gf-desc-field">
      <span>Description</span>
      <textarea
        data-testid={`${prefix}-description`}
        aria-label="Description"
        rows={rows}
        maxLength={maxLength}
        spellCheck={false}
        placeholder="Plain text, or HTML for paragraphs, lists, links and images"
        value={value}
        onChange={event => onChange(event.target.value)}
      />
      <div className="gf-desc-tools">
        <em className="gf-hint">HTML is rendered on the game page.</em>
        <button
          type="button"
          className="btn btn-sm"
          data-testid={`${prefix}-desc-preview-toggle`}
          aria-pressed={preview}
          onClick={() => setPreview(draft => !draft)}
        >
          {preview ? "Hide preview" : "Preview"}
        </button>
      </div>
      {preview && (
        <div className="gf-desc-preview" data-testid={`${prefix}-desc-preview`}>
          {String(value || "").trim() ? (
            <SteamAbout html={value} onLink={openExternal} />
          ) : (
            <p className="gf-hint">Nothing to preview yet.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** The Playable genre-bucket select (same control in Edit game "How you play" and the wizard's Review). */
export function BucketField({ value, autoLabel, customLabels = [], onChange, prefix, className = "" }) {
  const customs = [...new Set(customLabels.map(name => String(name || "").trim()).filter(Boolean))];
  return (
    <label className={"field" + (className ? " " + className : "")}>
      <span>Primary genre</span>
      <Select data-testid={`${prefix}-bucket`} value={value} onChange={event => onChange(event.target.value)}>
        <option value="">Auto{` (${autoLabel || "none"})`}</option>
        {GENRES.map(genre => (
          <option key={genre.id} value={genre.id}>
            {genre.label}
          </option>
        ))}
        {SIGNATURES.filter(sig => !GENRES.some(genre => genre.label.toLowerCase() === sig.label.toLowerCase())).map(sig => (
          <option key={sig.id} value={sig.id}>
            {sig.label}
          </option>
        ))}
        {customs.map(name => (
          <option key={`custom-${name}`} value={`custom:${name}`}>
            {name} (custom)
          </option>
        ))}
      </Select>
    </label>
  );
}

/**
 * "Add your own store" tile + inline builder (name, image file or web search, your-stores chips).
 * Renders inside the StoreField grid: the tile is a card, the open builder spans the full row.
 */
export function StoreBuilder({ prefix = "wz", customStores = [], onStoreSaved, onStoreRemoved }) {
  const [draft, setDraft] = useState(null); // { id?, label, icon, previousLabel? }
  const [note, setNote] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const fileRef = useRef(null);

  const close = () => {
    setDraft(null);
    setNote("");
    setSearchOpen(false);
  };
  const toggle = () => {
    setNote("");
    setSearchOpen(false);
    setDraft(prev => (prev ? null : { label: "", icon: "" }));
  };
  const editStore = entry => {
    setNote("");
    setSearchOpen(false);
    // previousLabel survives a failed migration so a retried Save still moves the games
    setDraft({ id: entry.id, label: entry.label, icon: entry.icon, previousLabel: entry.label });
  };
  const pickIcon = async event => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const icon = await readStoreIcon(file);
      // functional update: a panel closed while the image decoded stays closed
      setDraft(prev => (prev ? { ...prev, icon } : prev));
      setNote("");
    } catch (e) {
      setNote(e.message || "Could not read that image");
    }
  };
  const save = async () => {
    const label = (draft?.label || "").trim();
    if (!label) return;
    if (isBuiltinStore(label)) {
      setNote(`"${label}" is reserved for a built-in store`);
      return;
    }
    if (isFolderScanLabel(label)) {
      setNote(
        draft?.id
          ? "Folder Scan is reserved for scanned games — pick another name"
          : "Folder Scan belongs to scanned games — change its image from the library hub"
      );
      return;
    }
    const editing = customStores.find(entry => entry.id === draft?.id) || null;
    const previousLabel = draft?.previousLabel || (editing ? editing.label : "");
    const { entry, migrationError } = await saveStoreWithMigration({
      id: draft?.id || "",
      label,
      icon: draft?.icon || "",
      previousLabel,
    });
    if (!entry) {
      setNote("Could not save that store — the name may be taken or storage is full");
      return;
    }
    if (previousLabel && previousLabel !== entry.label) window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
    // savedLabel = the store's persisted name before this save (the form's draft category holds
    // it; after a failed migration that is the already-renamed editing.label, not previousLabel)
    onStoreSaved?.(entry, { migrationError, isNew: !draft?.id, previousLabel, savedLabel: editing?.label || "" });
    if (migrationError) {
      // the store is renamed already (possibly to its canonical label): show what was saved, keep
      // the builder open and remember the old label so a retried Save still moves the games
      setDraft(prev => (prev ? { ...prev, label: entry.label, previousLabel } : prev));
      setNote(`Saved, but updating the games failed: ${migrationError}`);
      return;
    }
    close();
  };
  const drop = async id => {
    const label = (customStores.find(entry => entry.id === id) || {}).label || id;
    // a store with games is deleted (and its games moved or unassigned) from the Library hub dialog
    let count = 0;
    try {
      count = await storeGameCount(label);
    } catch {
      setNote("Could not check that store's games — try again");
      return;
    }
    if (count > 0) {
      setNote(`"${label}" is used by ${count} ${count === 1 ? "game" : "games"} — delete it from the Library hub`);
      return;
    }
    if (typeof window.confirm === "function" && !window.confirm(`Remove the "${label}" store?`)) return;
    removeCustomStore(id);
    onStoreRemoved?.(id);
    if (draft && draft.id === id) close();
  };

  return (
    <>
      <button
        type="button"
        className={"wz-store-addbox" + (draft ? " open" : "")}
        aria-expanded={Boolean(draft)}
        data-testid={`${prefix}-store-add`}
        onClick={toggle}
      >
        <span className="wz-store-addico" aria-hidden="true">
          {draft ? <X size={16} /> : <Plus size={16} />}
        </span>
        <span className="wz-store-addtext">
          <b>{draft ? "Close store editor" : "Add your own store"}</b>
          <em>Name and image — appears in your Store row</em>
        </span>
      </button>
      {draft && (
        <div className="wz-newstore" data-testid={`${prefix}-newstore`}>
          <div className="wz-newstore-top">
            <span className="wz-group-label">{draft.id ? "Edit store" : "New store"}</span>
            <button
              type="button"
              className="wz-newstore-close"
              aria-label="Close store editor"
              data-testid={`${prefix}-newstore-close`}
              onClick={close}
            >
              ×
            </button>
          </div>
          <div className="wz-newstore-row">
            <span className="wz-newstore-prev" aria-hidden="true">
              {draft.icon ? <img key={draft.icon} src={draft.icon} alt="" /> : <StoreLogo id="other" size={20} />}
            </span>
            <label className="field wz-newstore-name">
              <span>Store name</span>
              <input
                data-testid={`${prefix}-newstore-name`}
                maxLength={40}
                placeholder="e.g. itch.io, Gamivo"
                value={draft.label}
                onChange={event => setDraft(prev => ({ ...(prev || { icon: "" }), label: event.target.value }))}
              />
            </label>
            <input ref={fileRef} type="file" accept="image/*" hidden data-testid={`${prefix}-newstore-file`} onChange={pickIcon} />
            <button type="button" className="btn btn-sm" onClick={() => fileRef.current && fileRef.current.click()}>
              {draft.icon ? "Change image" : "Choose image"}
            </button>
            <button
              type="button"
              className={"btn btn-sm" + (searchOpen ? " is-on" : "")}
              aria-expanded={searchOpen}
              data-testid={`${prefix}-newstore-search-toggle`}
              onClick={() => setSearchOpen(prev => !prev)}
            >
              <SearchIcon size={13} aria-hidden="true" /> Search the web
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid={`${prefix}-newstore-save`}
              disabled={!draft.label.trim()}
              onClick={save}
            >
              {draft.id ? "Save" : "Add store"}
            </button>
          </div>
          {searchOpen && (
            <StoreIconSearch
              defaultQuery={`${draft.label.trim() || "store"} logo`}
              testId={`${prefix}-web`}
              onPick={dataUrl => {
                setDraft(prev => (prev ? { ...prev, icon: dataUrl } : prev));
                setSearchOpen(false);
              }}
            />
          )}
          {note && <p className="wz-newstore-note" role="status">{note}</p>}
          {customStores.length > 0 && (
            <div className="wz-newstore-list">
              <span className="wz-group-label">Your stores</span>
              {customStores.map(entry => (
                <span key={entry.id} className={"wz-newstore-chip" + (draft.id === entry.id ? " on" : "")}>
                  <button
                    type="button"
                    className="wz-newstore-chip-btn"
                    data-testid={`${prefix}-newstore-edit-${entry.id}`}
                    onClick={() => editStore(entry)}
                  >
                    <StoreLogo id={entry.id} image={entry.icon} size={14} />
                    {entry.label}
                  </button>
                  <button
                    type="button"
                    className="wz-newstore-chip-x"
                    aria-label={`Remove ${entry.label}`}
                    data-testid={`${prefix}-newstore-remove-${entry.id}`}
                    onClick={() => drop(entry.id)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
