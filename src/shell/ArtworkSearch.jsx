import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Image as ImageIcon, Maximize2, X } from "lucide-react";
import { imageLoads } from "./runHelpers.mjs";
import { searchWebArtwork } from "./discoverApi.mjs";

export const ARTWORK_KINDS = [
  { id: "icon", label: "Icon" },
  { id: "cover", label: "Cover image" },
  { id: "background", label: "Background image" },
];

/** Minimum resolution we consider sharp for each artwork kind (shown as the recommended size). */
export const ARTWORK_RECS = {
  icon: { w: 512, h: 512 },
  cover: { w: 600, h: 900 },
  background: { w: 1920, h: 1080 },
};

const PAGE_SIZE = 36;

const isLowRes = (kind, w, h) => {
  const rec = ARTWORK_RECS[kind];
  return Boolean(rec && w && h && (w < rec.w || h < rec.h));
};

/**
 * Playnite-style artwork picker row: preview + Search panel (web/Steam/IGN image search) +
 * optional file picker. `value` is the current image (remote URL in the wizard, msp-artwork URL
 * in the edit dialog).
 */
export default function ArtworkSearch({
  kind,
  label,
  value = "",
  defaultQuery = "",
  onPick,
  onClear,
  onFile,
  busy = false,
  testId,
  materialize = false,
}) {
  const base = testId || `artp-${kind}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState({ loading: false, results: [], error: "", ran: false });
  const [checking, setChecking] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [url, setUrl] = useState("");
  const [haveDims, setHaveDims] = useState(null);
  const [preview, setPreview] = useState(null); // { url, title, w?, h? } shown in the lightbox
  const previewOpenerRef = useRef(null); // control that opened the preview, focus returns to it on close
  useEffect(() => {
    if (!preview) return undefined;
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setPreview(null);
      } else if (event.key === "Tab") {
        // single-focus dialog: keep Tab on the close button instead of escaping to the page behind
        event.preventDefault();
        document.querySelector(".artp-lb-close")?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const opener = previewOpenerRef.current;
      previewOpenerRef.current = null;
      if (opener && opener.isConnected) opener.focus();
    };
  }, [preview]);
  const requestRef = useRef(0);
  const chooseRef = useRef(0);
  const imgRef = useRef(null);
  useEffect(() => () => { chooseRef.current += 1; }, []);

  useEffect(() => {
    // cached images finish loading before effects run: read the size straight from the element
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth) setHaveDims({ w: img.naturalWidth, h: img.naturalHeight });
    else setHaveDims(null);
  }, [value]);

  const rec = ARTWORK_RECS[kind];
  const dimsLow = haveDims ? isLowRes(kind, haveDims.w, haveDims.h) : false;

  const cancelChoose = () => {
    chooseRef.current += 1;
    setChecking(false);
  };

  const toggle = () => {
    if (open) {
      cancelChoose();
      setOpen(false);
      return;
    }
    setOpen(true);
    if (!status.ran && !query) setQuery(defaultQuery || "");
  };

  const run = async () => {
    cancelChoose();
    const text = query.trim();
    if (text.length < 2) return;
    const generation = ++requestRef.current;
    setPage(1);
    setHasMore(false);
    setStatus({ loading: true, results: [], error: "", ran: true });
    try {
      const data = await searchWebArtwork(text, kind);
      if (generation !== requestRef.current) return;
      const results = data.results || [];
      setStatus({ loading: false, results, error: "", ran: true });
      setHasMore(results.length > PAGE_SIZE);
    } catch (error) {
      if (generation !== requestRef.current) return;
      setStatus({ loading: false, results: [], error: error.message || "Search failed", ran: true });
    }
  };

  const loadMore = () => {
    if (!hasMore) return;
    const nextPage = page + 1;
    setPage(nextPage);
    setHasMore(status.results.length > nextPage * PAGE_SIZE);
  };

  const choose = async (imageUrl, options = {}) => {
    const gen = (chooseRef.current += 1);
    setChecking(false);
    const next = String(imageUrl || "").trim();
    if (!next) return;
    if (!/^https?:\/\//i.test(next)) {
      setStatus(prev => ({ ...prev, error: "Image URL must start with http:// or https://" }));
      return;
    }
    setStatus(prev => ({ ...prev, error: "" }));
    setChecking(true);
    const referer = String(options.referer || "").trim();
    const probe = window.electron?.msp?.artwork?.probeImage;
    let ok = false;
    let failure = "";
    let picked = { referer, dataUrl: "" };
    if (typeof probe === "function") {
      try {
        // Validate with the main-process downloader (same headers/referer/curl path that saves the
        // image) instead of an <img> probe: hosts often reject the renderer's no-referrer request
        // while the main downloader succeeds. Wizard picks also materialize a data URL so a
        // time-limited or hotlink-protected host cannot fail the later save.
        const result = await probe(next, { referer, includeData: Boolean(materialize) });
        ok = Boolean(result && result.ok);
        if (ok && result.dataUrl) picked = { referer, dataUrl: result.dataUrl };
      } catch (error) {
        failure = error && error.message ? error.message : String(error || "");
      }
    } else {
      ok = await imageLoads(next, 8000);
    }
    if (gen !== chooseRef.current) return;
    setChecking(false);
    if (!ok) {
      setStatus(prev => ({
        ...prev,
        error: /too large|too small|shape rejected|not a PNG|JPG|WebP|GIF|could not be read|No dimensions/i.test(
          failure
        )
          ? `That image can’t be used — ${failure.replace(/\.$/, "")}. Pick another result.`
          : "That image couldn’t be downloaded — the host may block direct image links. Pick another result.",
      }));
      return;
    }
    setUrl("");
    onPick?.(next, picked);
    setOpen(false);
  };

  return (
    <div className={`artp-row artp-${kind}`} data-testid={base}>
      <div className="artp-head">
        <span className="artp-thumb" aria-hidden="true">
          {value ? (
            <img
              ref={imgRef}
              src={value}
              alt=""
              referrerPolicy="no-referrer"
              onLoad={event =>
                setHaveDims({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })
              }
            />
          ) : (
            <span className="artp-target" aria-hidden="true">
              <ImageIcon size={15} />
              {rec ? <em>{`${rec.w}×${rec.h}`}</em> : null}
            </span>
          )}
        </span>
        <span className="artp-label">
          <span className="artp-name">{label}</span>
          <span className="artp-meta">
            {haveDims && (
              <em className={"artp-have" + (dimsLow ? " is-low" : "")}>
                Current {haveDims.w}×{haveDims.h}
                {dimsLow ? " · below recommended" : ""}
              </em>
            )}
            {rec && <em className="artp-rec">Recommended {rec.w}×{rec.h}</em>}
          </span>
        </span>
        <span className="artp-actions">
          <button type="button" className="btn btn-sm" aria-expanded={open} data-testid={`${base}-search`} onClick={toggle}>
            {open ? "Close" : "Change"}
          </button>
          {value && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid={`${base}-view`}
              onClick={event => {
                previewOpenerRef.current = event.currentTarget;
                setPreview({ url: value, title: label, w: haveDims?.w, h: haveDims?.h });
              }}
            >
              <Maximize2 size={12} aria-hidden="true" /> View
            </button>
          )}
          {onFile && (
            <button type="button" className="btn btn-sm" disabled={busy} data-testid={`${base}-file`} onClick={() => onFile()}>
              Choose file…
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy || !value}
            data-testid={`${base}-none`}
            onClick={() => {
              cancelChoose();
              onClear?.();
              setOpen(false);
            }}
          >
            Remove
          </button>
        </span>
      </div>
      {open && (
        <div className="artp-panel">
          <div className="artp-form">
            <input
              data-testid={`${base}-query`}
              value={query}
              maxLength={80}
              autoFocus
              placeholder="Search artwork…"
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  run();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={status.loading || query.trim().length < 2}
              data-testid={`${base}-go`}
              onClick={run}
            >
              {status.loading ? "Searching…" : "Search"}
            </button>
          </div>
          <div className="artp-form">
            <input
              data-testid={`${base}-url`}
              value={url}
              placeholder="or paste an image URL"
              onChange={event => setUrl(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  choose(url.trim());
                }
              }}
            />
            <button type="button" className="btn btn-sm" disabled={!url.trim()} data-testid={`${base}-use-url`} onClick={() => choose(url.trim())}>
              Use URL
            </button>
          </div>
          {busy && (
            <p className="artp-note artp-busy" role="status" data-testid={`${base}-saving`}>Saving artwork…</p>
          )}
          {checking && (
            <p className="artp-note" data-testid={`${base}-checking`}>Checking image…</p>
          )}
          {status.error && (
            <p className="artp-note artp-err" data-testid={`${base}-error`}>{status.error}</p>
          )}
          {status.loading && (
            <div className="artp-grid" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map(index => (
                <span className="artp-skel" key={index} />
              ))}
            </div>
          )}
          {!status.loading && status.ran && !status.error && status.results.length === 0 && (
            <p className="artp-note" data-testid={`${base}-empty`}>No images found.</p>
          )}
          {status.results.length > 0 && (
            <div className="artp-grid" role="listbox" aria-label={`${label} results`}>
              {status.results.slice(0, page * PAGE_SIZE).map(item => {
                const low = isLowRes(kind, item.w, item.h);
                return (
                  <div className="artp-cell" key={item.url}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={value === item.url}
                      className={"artp-opt" + (value === item.url ? " on" : "") + (low ? " is-low" : "")}
                      title={item.title || item.source || ""}
                      data-testid={`${base}-opt`}
                      onClick={() => choose(item.url, { referer: item.referer })}
                    >
                      <img
                        src={item.thumb || item.url}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={event => event.currentTarget.closest(".artp-opt")?.classList.add("artp-broken")}
                      />
                      {item.w && item.h ? (
                        <span className={"artp-dim" + (low ? " is-low" : "")}>
                          {item.w}×{item.h}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className="artp-zoom"
                      aria-label={`View ${item.title || label} larger`}
                      title="View larger"
                      data-testid={`${base}-zoom`}
                      onClick={event => {
                        event.stopPropagation();
                        previewOpenerRef.current = event.currentTarget;
                        setPreview({ url: item.url, title: item.title || item.source || label, w: item.w, h: item.h });
                      }}
                    >
                      <Maximize2 size={12} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {status.results.length > 0 && hasMore && (
            <button
              type="button"
              className="btn btn-sm artp-more"
              data-testid={`${base}-more`}
              onClick={loadMore}
              data-page={page}
            >
              More results
            </button>
          )}
        </div>
      )}
      {preview &&
        createPortal(
          <div
            className="artp-lb"
            role="dialog"
            aria-modal="true"
            aria-label={`${label} preview`}
            data-testid={`${base}-lightbox`}
            onClick={() => setPreview(null)}
          >
            <img
              className="artp-lb-img"
              src={preview.url}
              alt=""
              referrerPolicy="no-referrer"
              onClick={event => event.stopPropagation()}
            />
            <div className="artp-lb-bar">
              <span className="artp-lb-title">{preview.title}</span>
              {preview.w && preview.h ? (
                <span className="artp-lb-dim">
                  {preview.w}×{preview.h}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              className="artp-lb-close"
              aria-label="Close preview (Esc)"
              title="Close preview (Esc)"
              data-testid={`${base}-lightbox-close`}
              autoFocus
              onClick={() => setPreview(null)}
            >
              <X size={19} strokeWidth={2.25} aria-hidden="true" />
            </button>
          </div>,
          document.body
        )}
    </div>
  );
}
