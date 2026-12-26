import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, Search as SearchIcon, Trash2 } from "lucide-react";
import StoreIconSearch from "./StoreIconSearch.jsx";
import { StoreLogo } from "./wizardIcons.jsx";
import Select from "./Select.jsx";
import { STORES, storeCategory } from "./categories.mjs";
import {
  deleteStoreWithGames,
  isStoreNameLocked,
  listCustomStores,
  readStoreIcon,
  saveStoreWithMigration,
  storeCategoryFor,
  storeGameCount,
} from "./customStores.mjs";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";

/**
 * Create / edit a user-defined store: name, image (file or web search), delete.
 * `store` is the entry being edited, or null when creating a new one.
 * Deleting a store that still has games asks where they go first ("No store" by default, or another
 * store — which doubles as a merge); an unused store keeps the plain two-click confirm.
 */
export default function StoreEditor({ open, store = null, onClose }) {
  const [label, setLabel] = useState("");
  const [icon, setIcon] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteStep, setDeleteStep] = useState("idle"); // idle | confirm (no games) | picker (games exist)
  const [gameCount, setGameCount] = useState(0);
  const [moveTarget, setMoveTarget] = useState("");
  const fileRef = useRef(null);
  const labelRef = useRef(null);
  const closeRef = useRef(() => {});
  const busyRef = useRef(false);
  const sessionRef = useRef(0);
  const storeId = store ? store.id : "";

  useEffect(() => {
    busyRef.current = busy;
    // Esc and the close controls are ignored while a save/delete is in flight
    closeRef.current = () => {
      if (!busyRef.current) onClose?.();
    };
  });

  useEffect(() => {
    if (!open) return undefined;
    sessionRef.current += 1;
    setLabel(store ? store.label : "");
    setIcon(store ? store.icon : "");
    setSearchOpen(false);
    setNote("");
    setBusy(false);
    setDeleteStep("idle");
    setGameCount(0);
    setMoveTarget("");
    const timer = setTimeout(() => labelRef.current?.focus(), 40);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-init only when the dialog opens or switches store
  }, [open, storeId]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const isFolderScan = storeId === "folder-scan";
  const requestClose = () => closeRef.current();

  // Where the games can go when this store is deleted: store-less (default), a built-in store, or
  // another custom store (a merge)
  const moveTargets = store
    ? [
        { value: "", label: "Leave them without a store" },
        ...STORES.map(item => ({ value: storeCategory(item.id), label: item.label })),
        ...listCustomStores()
          .filter(item => item.id !== storeId && item.id !== "folder-scan")
          .map(item => ({ value: storeCategoryFor(item.label), label: item.label })),
      ]
    : [];

  const pickFile = async event => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      setIcon(await readStoreIcon(file));
      setNote("");
    } catch (e) {
      setNote(e.message || "Could not read that image");
    }
  };

  const save = async () => {
    const clean = label.trim();
    if (!clean || busy) return;
    if (store && isStoreNameLocked(storeId, store.label, clean)) {
      setNote("Folder Scan keeps its name — you can change its image");
      return;
    }
    setBusy(true);
    setNote("");
    const mine = sessionRef.current;
    const { entry, migrationError } = await saveStoreWithMigration({
      id: storeId,
      label: clean,
      icon,
      previousLabel: store ? store.label : "",
    });
    if (entry) window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
    if (mine !== sessionRef.current) return; // the dialog was closed or switched while the IPC ran
    setBusy(false);
    if (!entry) {
      setNote("Could not save that store — the name may be taken or storage is full");
      return;
    }
    if (migrationError) {
      // the store was renamed already (possibly to its canonical label): reflect that in the field
      // and keep the dialog open so Save retries the category move
      setLabel(entry.label);
      setNote(`Saved, but updating the games failed: ${migrationError}`);
      return;
    }
    onClose?.();
  };

  const runDelete = async () => {
    if (!store || isFolderScan || busy) return;
    setBusy(true);
    setNote("");
    const mine = sessionRef.current;
    try {
      const { removed } = await deleteStoreWithGames({
        id: store.id,
        targetCategory: deleteStep === "picker" ? moveTarget : "",
      });
      if (!removed) throw new Error("Could not delete that store");
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
      if (mine !== sessionRef.current) return;
      onClose?.();
    } catch (e) {
      if (mine !== sessionRef.current) return;
      setBusy(false);
      setNote(e.message || "Could not delete that store");
    }
  };

  const askDelete = async () => {
    if (!store || isFolderScan || busy) return;
    if (deleteStep === "confirm") {
      runDelete();
      return;
    }
    setBusy(true);
    setNote("");
    let count = 0;
    try {
      count = await storeGameCount(store.label);
    } catch {
      count = 0;
    }
    setBusy(false);
    setGameCount(count);
    setMoveTarget("");
    setDeleteStep(count > 0 ? "picker" : "confirm");
  };

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="modal wz-modal st-ed-modal" role="dialog" aria-modal="true" aria-busy={busy} aria-labelledby="se-title" data-testid="store-editor">
        <div className="modal-head">
          <div className="wz-head-titles">
            <h2 id="se-title">{store ? "Edit store" : "New store"}</h2>
            <p className="wz-head-sub">{store ? "Rename it or give it another image" : "Name your store and pick an image"}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" data-testid="se-close" disabled={busy} onClick={requestClose}>
            ×
          </button>
        </div>
        <div className="modal-body wz-body">
          <div className="st-ed-head">
            <span className="st-ed-preview" aria-hidden="true">
              {icon ? (
                <img key={icon} src={icon} alt="" />
              ) : (
                <StoreLogo id={isFolderScan ? "folder-scan" : "other"} size={34} />
              )}
            </span>
            <label className="field st-ed-name">
              <span>Store name</span>
              <input
                ref={labelRef}
                data-testid="se-name"
                maxLength={40}
                placeholder="e.g. GitHub, itch.io"
                value={label}
                disabled={busy}
                onChange={event => setLabel(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") save();
                }}
              />
            </label>
          </div>
          <div className="st-ed-imgrow">
            <input ref={fileRef} type="file" accept="image/*" hidden data-testid="se-file" onChange={pickFile} />
            <button type="button" className="btn btn-sm" data-testid="se-file-btn" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>
              <ImagePlus size={13} aria-hidden="true" /> {icon ? "Change image" : "Choose image"}
            </button>
            <button
              type="button"
              className={"btn btn-sm" + (searchOpen ? " is-on" : "")}
              aria-expanded={searchOpen}
              disabled={busy}
              data-testid="se-search-toggle"
              onClick={() => setSearchOpen(prev => !prev)}
            >
              <SearchIcon size={13} aria-hidden="true" /> Search the web
            </button>
            {icon && (
              <button type="button" className="btn btn-sm btn-ghost" data-testid="se-clear-img" disabled={busy} onClick={() => setIcon("")}>
                Remove image
              </button>
            )}
          </div>
          {searchOpen && (
            <StoreIconSearch
              defaultQuery={`${(label.trim() || (store ? store.label : "")).trim()} logo`.trim()}
              testId="se-web"
              onPick={dataUrl => {
                setIcon(dataUrl);
                setSearchOpen(false);
                setNote("");
              }}
            />
          )}
          {deleteStep === "picker" && (
            <div className="st-ed-delbox" role="group" aria-label="Delete store" data-testid="se-delbox">
              <p className="st-ed-delmsg">
                <strong>
                  {gameCount} {gameCount === 1 ? "game uses" : "games use"} this store.
                </strong>{" "}
                Choose what happens to {gameCount === 1 ? "it" : "them"} before the store is deleted.
              </p>
              <label className="field st-ed-delpick">
                <span>Games in this store</span>
                <Select value={moveTarget} onChange={event => setMoveTarget(event.target.value)} data-testid="se-del-target">
                  {moveTargets.map(option => (
                    <option key={option.value || "none"} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          )}
          {note && (
            <p className="st-ed-note" role="status" data-testid="se-note">
              {note}
            </p>
          )}
        </div>
        <div className="wz-actions st-ed-actions">
          {deleteStep === "picker" ? (
            <>
              <span className="pnl-spacer" />
              <button type="button" className="btn" disabled={busy} data-testid="se-del-cancel" onClick={() => setDeleteStep("idle")}>
                Keep store
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} data-testid="se-delete-confirm" onClick={runDelete}>
                {busy ? "Deleting…" : moveTarget ? "Move games and delete" : "Delete store"}
              </button>
            </>
          ) : (
            <>
              {store && !isFolderScan && (
                <button
                  type="button"
                  className={"btn btn-sm st-ed-del" + (deleteStep === "confirm" ? " is-confirm" : "")}
                  data-testid="se-delete"
                  disabled={busy}
                  onClick={askDelete}
                >
                  <Trash2 size={13} aria-hidden="true" /> {deleteStep === "confirm" ? "Click again to delete" : "Delete store"}
                </button>
              )}
              <span className="pnl-spacer" />
              <button type="button" className="btn" disabled={busy} onClick={requestClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" data-testid="se-save" disabled={!label.trim() || busy} onClick={save}>
                {busy ? "Saving…" : store ? "Save store" : "Create store"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
