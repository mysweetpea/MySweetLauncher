import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { searchGames } from "./discoverApi.mjs";

function platformsText(platforms) {
  const names = [];
  if (platforms.windows) names.push("Windows");
  if (platforms.mac) names.push("macOS");
  if (platforms.linux) names.push("Linux");
  return names.join(" · ");
}

function priceText(price) {
  if (!price || price.final === undefined || price.final === null) return "";
  if (Number(price.final) === 0) return "Free";
  const currency = price.currency ? `${price.currency} ` : "";
  return `${currency}${(Number(price.final) / 100).toFixed(2)}`;
}

function headerImage(item) {
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${item.appid}/header.jpg`;
}

/**
 * Small modal that searches the Steam store for a game and hands the picked result
 * ({ appid, name, … }) back to the caller. Used by Edit game and the Achievements tab.
 */
export default function SteamMatchDialog({ open, initialQuery, linkedAppId, onClose, onPick }) {
  const [query, setQuery] = useState(initialQuery || "");
  const [state, setState] = useState({ loading: false, error: "", results: [], searched: false });
  const inputRef = useRef(null);
  const requestRef = useRef(0);

  const runSearch = async value => {
    const text = String(value === undefined ? query : value).trim();
    const ticket = ++requestRef.current;
    if (text.length < 2) {
      setState({ loading: false, error: "Type at least two characters of the name.", results: [], searched: false });
      return;
    }
    setState(previous => ({ ...previous, loading: true, error: "" }));
    try {
      const results = await searchGames(text);
      if (ticket !== requestRef.current) return;
      setState({ loading: false, error: "", results: results.slice(0, 12), searched: true });
    } catch (error) {
      if (ticket !== requestRef.current) return;
      setState({ loading: false, error: String((error && error.message) || error), results: [], searched: true });
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    const text = String(initialQuery || "").trim();
    setQuery(text);
    setState({ loading: false, error: "", results: [], searched: false });
    if (text.length >= 2) runSearch(text);
    const opener = document.activeElement;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      if (opener && typeof opener.focus === "function") opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      onClose?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;
  const linked = String(linkedAppId || "");

  return createPortal(
    <div
      className="modal-backdrop sm-backdrop"
      data-testid="steam-match-layer"
      onClick={event => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className="modal sm-modal" role="dialog" aria-modal="true" aria-label="Match on Steam" data-testid="steam-match">
        <header className="sm-head">
          <div>
            <h2>Match on Steam</h2>
            <p className="sm-sub">Pick this game’s Steam page. The app ID links achievements, trailers, screenshots, HLTB and reviews.</p>
          </div>
          <button type="button" className="gf-close" aria-label="Close" data-testid="steam-match-close" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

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
            data-testid="steam-match-input"
            placeholder="Search Steam by name"
            aria-label="Search Steam by name"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <button type="submit" className="btn btn-sm" data-testid="steam-match-search" disabled={state.loading}>
            {state.loading ? "Searching…" : "Search"}
          </button>
        </form>

        {state.error && (
          <div className="form-error" role="alert" data-testid="steam-match-error">
            {state.error}
          </div>
        )}

        <div className="sm-results" data-testid="steam-match-results" aria-busy={state.loading}>
          {state.results.map(item => (
            <button
              key={item.appid}
              type="button"
              className={"sm-row" + (String(item.appid) === linked ? " is-linked" : "")}
              data-testid="steam-match-result"
              data-appid={item.appid}
              onClick={() => onPick?.(item)}
            >
              <img
                className="sm-thumb"
                src={headerImage(item)}
                alt=""
                onError={event => {
                  const image = event.currentTarget;
                  if (item.image && image.getAttribute("data-fallback") !== "1") {
                    image.setAttribute("data-fallback", "1");
                    image.src = item.image;
                  } else {
                    image.style.display = "none";
                  }
                }}
              />
              <span className="sm-row-text">
                <b>{item.name}</b>
                <span>
                  app {item.appid}
                  {item.platforms ? ` · ${platformsText(item.platforms)}` : ""}
                  {priceText(item.price) ? ` · ${priceText(item.price)}` : ""}
                  {item.metascore ? ` · Metacritic ${item.metascore}` : ""}
                  {String(item.appid) === linked ? " · linked" : ""}
                </span>
              </span>
              <span className="sm-row-cta">{String(item.appid) === linked ? "Relink" : "Use"}</span>
            </button>
          ))}
          {!state.loading && state.searched && !state.results.length && !state.error && (
            <p className="sm-empty" data-testid="steam-match-empty">
              No Steam results. Try the game’s store title.
            </p>
          )}
        </div>

        <p className="sm-foot">Searching the Steam store. Picking a result writes a Steam link to the game entry.</p>
      </div>
    </div>,
    document.body
  );
}
