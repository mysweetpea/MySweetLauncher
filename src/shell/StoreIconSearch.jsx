import { useRef, useState } from "react";
import { searchWebArtwork } from "./discoverApi.mjs";
import { normalizeIconDataUrl } from "./customStores.mjs";

/** Turn a found image URL into a store icon (96px PNG data URL) through the main process. */
export async function storeIconFromWeb(url) {
  const api = typeof window !== "undefined" && window.electron ? window.electron.msp.library : null;
  if (!api || typeof api.storeIconFromUrl !== "function") {
    throw new Error("Image search needs the app restarted — relaunch MySweetLauncher and try again");
  }
  const dataUrl = await api.storeIconFromUrl(url);
  // main returns a 192px fit PNG (or raw WebP/GIF); letterbox it into the 96px square here
  return normalizeIconDataUrl(dataUrl);
}

const BATCH = 18;
const MAX_RESULTS = 50;

/**
 * Web image search for a store icon: query → thumbnails → pick → onPick(dataUrl).
 * Uses the unshaped "any" search (plain web images, any aspect ratio — the picked image is letterboxed
 * into the icon square afterwards) and reveals up to 50 results 18 at a time through a More results button.
 */
export default function StoreIconSearch({ defaultQuery = "", onPick, testId = "se-search" }) {
  const [query, setQuery] = useState(defaultQuery);
  const [state, setState] = useState({ loading: false, results: [], error: "", ran: false });
  const [shown, setShown] = useState(BATCH);
  const [broken, setBroken] = useState(() => new Set());
  const [busyUrl, setBusyUrl] = useState("");
  const seq = useRef(0);

  const run = async () => {
    const q = query.trim();
    if (q.length < 2 || state.loading) return;
    const mine = (seq.current += 1);
    setState({ loading: true, results: [], error: "", ran: false });
    setShown(BATCH);
    setBroken(new Set());
    try {
      const data = await searchWebArtwork(q, "any");
      if (mine !== seq.current) return;
      setState({
        loading: false,
        results: Array.isArray(data.results) ? data.results.slice(0, MAX_RESULTS) : [],
        error: "",
        ran: true,
      });
    } catch (e) {
      if (mine !== seq.current) return;
      setState({ loading: false, results: [], error: e.message || "Could not search for images", ran: true });
    }
  };

  const pick = async url => {
    if (busyUrl) return;
    setBusyUrl(url);
    setState(prev => ({ ...prev, error: "" }));
    try {
      const dataUrl = await storeIconFromWeb(url);
      setBusyUrl("");
      onPick?.(dataUrl);
    } catch (e) {
      setBusyUrl("");
      setState(prev => ({ ...prev, error: e.message || "Could not use that image" }));
    }
  };

  const visible = state.results.slice(0, shown);
  const renderable = visible.filter(item => !broken.has(item.url));
  const total = state.results.length - broken.size;

  return (
    <div className="st-ed-search" data-testid={testId}>
      <div className="artp-form">
        <input
          data-testid={`${testId}-query`}
          value={query}
          maxLength={80}
          placeholder="Search the web for any image…"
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
          disabled={state.loading || query.trim().length < 2}
          data-testid={`${testId}-go`}
          onClick={run}
        >
          {state.loading ? "Searching…" : "Search"}
        </button>
      </div>
      {state.error && (
        <p className="artp-note artp-err" role="status" data-testid={`${testId}-error`}>
          {state.error}
        </p>
      )}
      {state.loading && (
        <div className="artp-grid" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map(index => (
            <span className="artp-skel" key={index} />
          ))}
        </div>
      )}
      {!state.loading && state.ran && !state.error && state.results.length === 0 && (
        <p className="artp-note" data-testid={`${testId}-empty`}>
          No images found.
        </p>
      )}
      {state.results.length > 0 && (
        <p className="artp-note st-ed-count" role="status" data-testid={`${testId}-count`}>
          Showing {renderable.length} of {total}
        </p>
      )}
      {visible.length > 0 && (
        <div className="artp-grid artp-icon" role="listbox" aria-label="Image results">
          {visible.map((item, index) => (
            <button
              type="button"
              role="option"
              aria-selected={busyUrl === item.url}
              key={item.url}
              className={"artp-opt" + (busyUrl === item.url ? " on" : "")}
              title={item.title || item.source || ""}
              disabled={Boolean(busyUrl)}
              data-testid={`${testId}-opt`}
              onClick={() => pick(item.url)}
            >
              <img
                src={item.thumb || item.url}
                alt=""
                loading={index === 0 ? "eager" : "lazy"}
                referrerPolicy="no-referrer"
                onError={() => setBroken(prev => new Set(prev).add(item.url))}
              />
            </button>
          ))}
        </div>
      )}
      {visible.length < state.results.length && (
        <button
          type="button"
          className="btn btn-sm artp-more"
          data-testid={`${testId}-more`}
          onClick={() => setShown(count => count + BATCH)}
        >
          More results
        </button>
      )}
      {busyUrl && (
        <p className="artp-note" role="status" data-testid={`${testId}-busy`}>
          Adding image…
        </p>
      )}
    </div>
  );
}
