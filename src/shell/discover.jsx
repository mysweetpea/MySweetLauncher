import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ChevronDown,
  Clock,
  CloudOff,
  ExternalLink,
  Loader2,
  Monitor,
  Search,
  SearchX,
  Tags,
  X,
} from "lucide-react";
import { useSetting } from "./useSetting.js";
import { getGame, getGuides, searchGames } from "./discoverApi.mjs";
import { SteamExtras } from "./steamExtras.jsx";
import { StoreLogo } from "./wizardIcons.jsx";
import { isFormTarget } from "../utils/dom.js";

const SUGGESTIONS = ["Hades", "Baldur's Gate 3", "Hollow Knight", "Disco Elysium"];

const SIGN = { USD: "$", EUR: "€", GBP: "£" };
const signOf = currency => SIGN[currency] || `${currency || "USD"} `;
const PLATFORM_LABELS = { windows: "Windows", mac: "macOS", linux: "Linux" };

function steamMoney(price) {
  if (!price || typeof price.final !== "number") return null;
  const sign = signOf(price.currency);
  const initial = typeof price.initial === "number" ? price.initial : null;
  const derived = initial && initial > price.final ? Math.round((1 - price.final / initial) * 100) : 0;
  return {
    final: `${sign}${(price.final / 100).toFixed(2)}`,
    base: initial && initial > price.final ? `${sign}${(initial / 100).toFixed(2)}` : null,
    discount: price.discountPercent || derived,
    currency: price.currency || "USD",
  };
}

function storeMoney(entry) {
  const price = entry && entry.price;
  if (!price || price.amount === undefined || price.amount === null) return null;
  const sign = signOf(price.currency);
  const final = Number(price.amount);
  const base = Number(price.base);
  return {
    final: `${sign}${final.toFixed(2)}`,
    base: Number.isFinite(base) && base > final ? `${sign}${base.toFixed(2)}` : null,
    discount: price.discountPercent || (Number.isFinite(base) && base > final ? Math.round((1 - final / base) * 100) : 0),
    currency: price.currency || "USD",
  };
}

/** Cheapest listed store across Steam, Epic and GOG (null unless one clear same-currency winner). */
function bestPriceKey(prices) {
  const rows = [
    { key: "steam", amount: prices.steam && typeof prices.steam.final === "number" ? prices.steam.final / 100 : null, currency: prices.steam?.currency || null },
    { key: "epic", amount: prices.epic?.price?.amount != null ? Number(prices.epic.price.amount) : null, currency: prices.epic?.price?.currency || null },
    { key: "gog", amount: prices.gog?.price?.amount != null ? Number(prices.gog.price.amount) : null, currency: prices.gog?.price?.currency || null },
  ].filter(row => Number.isFinite(row.amount) && row.amount > 0);
  if (rows.length < 2) return null;
  if (rows.some(row => !row.currency)) return null; // unknown currency: never guess
  if (new Set(rows.map(row => row.currency)).size > 1) return null; // never compare across currencies
  const min = Math.min(...rows.map(row => row.amount));
  const winners = rows.filter(row => row.amount === min);
  return winners.length === 1 ? winners[0].key : null;
}

function platformLine(platforms) {
  if (!platforms) return "";
  return Object.keys(PLATFORM_LABELS)
    .filter(key => platforms[key])
    .map(key => PLATFORM_LABELS[key])
    .join(" / ");
}

function formatTimestamp(ms) {
  if (!ms) return "";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return new Date(ms).toISOString();
  }
}

function formatCount(value) {
  if (value === null || value === undefined) return null;
  return Number(value).toLocaleString("en-US");
}

/** First letter for an art-less game tile (typographic fallback, never an empty black box). */
function initialOf(name) {
  const match = String(name || "").trim().match(/[\p{L}\p{N}]/u);
  return (match ? match[0] : "?").toUpperCase();
}

/** Requirement lines without the duplicated "Minimum:" / "Recommended:" header rows. */
function reqLines(list) {
  return (Array.isArray(list) ? list : []).filter(line => !/^\s*(minimum|recommended):?\s*$/i.test(String(line)));
}

function useWishlist() {
  const [wishlist, setWishlist] = useSetting("mspWishlist", []);
  const has = appid => wishlist.some(item => item.appid === appid);
  const add = entry =>
    setWishlist(has(entry.appid) ? wishlist : [{ ...entry, addedAt: new Date().toISOString() }, ...wishlist]);
  const remove = appid => setWishlist(wishlist.filter(item => item.appid !== appid));
  return { wishlist, has, add, remove };
}

// ------------------------------------------------------------------ Discover

export function DiscoverPage() {
  const navigate = useNavigate();
  const { wishlist, has, add } = useWishlist();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("idle"); // idle | loading | done | error
  const [results, setResults] = useState([]);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  // "/" focuses the search field, like the Library search. Ignore while typing or in a dialog.
  useEffect(() => {
    const onKey = event => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isFormTarget(event.target)) return;
      if (document.querySelector('[role="dialog"], .modal-backdrop')) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const run = async term => {
    const q = String(term ?? query).trim();
    if (q.length < 2) return;
    setQuery(q);
    setStatus("loading");
    setError("");
    try {
      const list = await searchGames(q);
      setResults(list);
      setStatus("done");
    } catch (e) {
      setResults([]);
      setError(e.message || String(e));
      setStatus("error");
    }
  };

  const loading = status === "loading";

  return (
    <article className="page page-wide disc-page" data-testid="discover-page">
      <header className="disc-head">
        <div>
          <h1 className="disc-title">Discover</h1>
          <p className="disc-lede">
            Search any game for prices, ProtonDB compatibility, HowLongToBeat times and Steam details.
            Information only: MySweetLauncher never hosts or links downloads.
          </p>
        </div>
        <div className="disc-head-links">
          <Link className="disc-head-link" to="/wishlist" data-testid="discover-wishlist-link">
            <Bookmark size={15} aria-hidden="true" />
            Wishlist
            <span className="disc-head-count">{wishlist.length}</span>
          </Link>
          <Link className="disc-head-link" to="/guides" data-testid="discover-guides-link">
            <BookOpen size={15} aria-hidden="true" />
            Guides
          </Link>
        </div>
      </header>

      <form
        className={"disc-search" + (query ? " has-value" : "")}
        role="search"
        onSubmit={event => {
          event.preventDefault();
          run(query);
        }}
      >
        <Search className="disc-search-ico" size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          data-testid="disc-input"
          type="search"
          placeholder="Search games…"
          aria-label="Search games"
          aria-keyshortcuts="/"
          autoComplete="off"
          spellCheck="false"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <kbd className="disc-search-key" aria-hidden="true">
          /
        </kbd>
        <button
          className="btn btn-primary disc-search-btn"
          data-testid="disc-search-btn"
          type="submit"
          disabled={loading || query.trim().length < 2}
        >
          {loading ? (
            <>
              <Loader2 className="disc-spin" size={15} aria-hidden="true" />
              Searching…
            </>
          ) : (
            "Search"
          )}
        </button>
      </form>

      <div className="disc-suggest" role="group" aria-label="Suggested searches">
        <span className="disc-suggest-label">Try</span>
        {SUGGESTIONS.map(name => (
          <button
            key={name}
            type="button"
            className="disc-chip"
            data-testid={`disc-sugg-${name}`}
            onClick={() => run(name)}
            disabled={loading}
          >
            {name}
          </button>
        ))}
      </div>

      {status === "idle" && (
        <div className="disc-hints" data-testid="disc-idle">
          <div className="disc-hint">
            <Tags className="disc-hint-ico" size={17} aria-hidden="true" />
            <div>
              <h2>Prices across stores</h2>
              <p>Steam, Epic Games Store and GOG snapshots, discounts included.</p>
            </div>
          </div>
          <div className="disc-hint">
            <Monitor className="disc-hint-ico" size={17} aria-hidden="true" />
            <div>
              <h2>Runs on Linux?</h2>
              <p>ProtonDB tier, score and report count before you buy.</p>
            </div>
          </div>
          <div className="disc-hint">
            <Clock className="disc-hint-ico" size={17} aria-hidden="true" />
            <div>
              <h2>How long is it?</h2>
              <p>HowLongToBeat estimates for the main story, extras and completion.</p>
            </div>
          </div>
        </div>
      )}

      {loading && (
        <ul className="disc-results disc-skeleton" aria-hidden="true">
          {[0, 1, 2].map(index => (
            <li className="disc-card disc-card-skel" key={index} style={{ "--i": index }}>
              <span className="disc-skel-art" />
              <span className="disc-skel-line w60" />
              <span className="disc-skel-line w40" />
            </li>
          ))}
        </ul>
      )}

      {status === "error" && (
        <div className="card disc-state" data-testid="disc-error">
          <span className="disc-state-ico">
            <CloudOff size={21} aria-hidden="true" />
          </span>
          <h2 className="card-title">Discovery service unavailable</h2>
          <p className="muted-text">{error}. Nothing is shown rather than stale guesses. Try again in a moment.</p>
          <button type="button" className="btn" data-testid="disc-retry" onClick={() => run(query)}>
            Retry
          </button>
        </div>
      )}

      {status === "done" && results.length === 0 && (
        <div className="card disc-state" data-testid="disc-empty">
          <span className="disc-state-ico">
            <SearchX size={21} aria-hidden="true" />
          </span>
          <h2 className="card-title">No games found</h2>
          <p className="muted-text">Nothing matched “{query}”. Try a shorter title or a different spelling.</p>
        </div>
      )}

      {status === "done" && results.length > 0 && (
        <ul className="disc-results" data-testid="disc-results">
          {results.map((item, index) => {
            const money = steamMoney(item.price);
            const saved = has(item.appid);
            const plats = platformLine(item.platforms);
            return (
              <li className="disc-card" key={item.appid} style={{ "--i": Math.min(index, 9) }}>
                <button
                  type="button"
                  className="disc-result"
                  data-testid="disc-result"
                  onClick={() => navigate(`/discover/${item.appid}`)}
                >
                  <span className="disc-result-art">
                    {item.image ? (
                      <img className="disc-result-img" src={item.image} alt="" loading="lazy" />
                    ) : (
                      <span className="disc-result-glyph" aria-hidden="true">
                        {initialOf(item.name)}
                      </span>
                    )}
                  </span>
                  <span className="disc-result-main">
                    <span className="disc-result-name">{item.name}</span>
                    {(item.metascore || plats) && (
                      <span className="disc-result-meta">
                        {item.metascore ? <span className="disc-result-score">Metacritic {item.metascore}</span> : null}
                        {plats ? <span>{plats}</span> : null}
                      </span>
                    )}
                  </span>
                </button>
                <div className="disc-result-foot">
                  <span className="disc-result-price">
                    {money ? (
                      <>
                        {money.discount > 0 ? <span className="disc-result-off">−{money.discount}%</span> : null}
                        {money.base ? <s className="disc-result-base">{money.base}</s> : null}
                        <b>{money.final}</b>
                      </>
                    ) : (
                      <span className="disc-result-none">{item.price === null ? "Not sold on Steam" : "Price not listed"}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className={"disc-wish" + (saved ? " is-on" : "")}
                    data-testid="disc-result-wishlist"
                    onClick={() => add({ appid: item.appid, name: item.name, image: item.image, price: item.price })}
                    disabled={saved}
                  >
                    {saved ? (
                      <BookmarkCheck size={14} aria-hidden="true" />
                    ) : (
                      <Bookmark size={14} aria-hidden="true" />
                    )}
                    <span>{saved ? "On wishlist" : "Add to wishlist"}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

// ------------------------------------------------------------ Discover detail

function HltbMetrics({ hltb }) {
  if (!hltb.main && !hltb.mainExtra && !hltb.completionist) {
    return <span className="dd-stat-sub">No times published</span>;
  }
  return (
    <span className="dd-metrics">
      {hltb.main ? (
        <span className="dd-metric">
          <span className="dd-metric-k">main</span>{" "}
          <b className="dd-metric-v">{hltb.main}h</b>
        </span>
      ) : null}{" "}
      {hltb.mainExtra ? (
        <span className="dd-metric">
          <span className="dd-metric-k">+ extras</span>{" "}
          <b className="dd-metric-v">{hltb.mainExtra}h</b>
        </span>
      ) : null}{" "}
      {hltb.completionist ? (
        <span className="dd-metric">
          <span className="dd-metric-k">completionist</span>{" "}
          <b className="dd-metric-v">{hltb.completionist}h</b>
        </span>
      ) : null}
    </span>
  );
}

function HltbBlock({ hltb }) {
  if (!hltb) {
    return (
      <>
        <span className="dd-stat-label">HowLongToBeat</span>
        <span className="dd-stat-sub">Not found on HowLongToBeat</span>
      </>
    );
  }
  if (hltb.url) {
    return (
      <button
        type="button"
        className="dd-hltb-link"
        data-testid="dd-hltb-link"
        title="Open on HowLongToBeat"
        onClick={() => window.electron?.msp?.openExternal?.(hltb.url)}
      >
        <span className="dd-stat-label">
          HowLongToBeat
          <ExternalLink size={11} aria-hidden="true" />
        </span>
        <HltbMetrics hltb={hltb} />
      </button>
    );
  }
  return (
    <>
      <span className="dd-stat-label">HowLongToBeat</span>
      <HltbMetrics hltb={hltb} />
    </>
  );
}

function Fact({ label, testId, children }) {
  return (
    <div className="dd-fact" data-testid={testId}>
      <div className="dd-fact-label">{label}</div>
      <div className="dd-fact-value">{children}</div>
    </div>
  );
}

function PriceRow({ store, logoId, testId, money, note, best }) {
  return (
    <div className={"dd-price-row" + (best ? " is-best" : "")} data-testid={testId}>
      <span className="dd-price-store">
        <span className={`dd-price-mark st-${logoId}`}>
          <StoreLogo id={logoId} size={15} />
        </span>
        <span className="dd-price-name">{store}</span>
        {best ? <span className="dd-price-best">Best price</span> : null}
      </span>
      {money ? (
        <span className="dd-price-value">
          {money.discount > 0 ? <span className="dd-discount">−{money.discount}%</span> : null}
          {money.base ? <s className="dd-price-base">{money.base}</s> : null}
          <strong>{money.final}</strong>
          <span className="dd-price-cur">{money.currency}</span>
        </span>
      ) : (
        <span className="dd-price-none">{note || "Not listed"}</span>
      )}
    </div>
  );
}

export function DiscoverDetailPage() {
  const { appid } = useParams();
  const navigate = useNavigate();
  const { has, add, remove } = useWishlist();
  const [state, setState] = useState({ loading: true });
  const [showFull, setShowFull] = useState(false);

  const load = useCallback(async () => {
    setState({ loading: true });
    try {
      const result = await getGame(appid);
      setState({ loading: false, ...result });
    } catch (e) {
      setState({ loading: false, error: e.message || String(e) });
    }
  }, [appid]);

  useEffect(() => {
    load();
  }, [load]);

  if (state.loading) {
    return (
      <article className="page page-wide dd-page" data-testid="dd-page">
        <div className="dd-top">
          <button type="button" className="disc-back" data-testid="dd-back" onClick={() => navigate("/discover")}>
            <ArrowLeft size={15} aria-hidden="true" />
            Discover
          </button>
        </div>
        <div className="dd-skeleton" data-testid="dd-loading" role="status">
          <span className="sr-only">Loading…</span>
          <span className="dd-skel-line dd-skel-title" />
          <span className="dd-skel-line dd-skel-meta" />
          <span className="dd-skel-block" />
          <span className="dd-skel-block short" />
        </div>
      </article>
    );
  }

  if (!state.data) {
    return (
      <article className="page page-wide dd-page" data-testid="dd-page">
        <div className="dd-top">
          <button type="button" className="disc-back" data-testid="dd-back" onClick={() => navigate("/discover")}>
            <ArrowLeft size={15} aria-hidden="true" />
            Discover
          </button>
        </div>
        <div className="card disc-state" data-testid="dd-error">
          <span className="disc-state-ico">
            <CloudOff size={21} aria-hidden="true" />
          </span>
          <h2 className="card-title">Could not load this game</h2>
          <p className="muted-text">{state.error}. Nothing is cached for it yet.</p>
          <button type="button" className="btn" data-testid="dd-retry" onClick={load}>
            Retry
          </button>
        </div>
      </article>
    );
  }

  const g = state.data;
  const prices = g.prices || {};
  const proton = g.proton;
  const hltb = g.hltb;
  const crack = g.crack || { available: false, reason: "not available" };
  const onWishlist = has(g.appid);
  const steamPrice = steamMoney(prices.steam);
  const reqs = g.systemRequirements || {};
  const sources = g.sources || {};
  const genres = Array.isArray(g.genres) ? g.genres : [];
  const devs = (g.developers || []).join(", ");
  const pubs = (g.publishers || []).join(", ");
  const metaLine = [g.releaseDate, devs, pubs && pubs !== devs ? pubs : ""].filter(Boolean).join(" · ") || "—";
  const leadText = String(g.shortDescription || "").trim();
  const synopsisText = (() => {
    let text = String(g.synopsis || "").trim();
    if (leadText && text.includes(leadText)) text = text.replace(leadText, "").replace(/\s{2,}/g, " ").trim();
    return text;
  })();
  const longSynopsis = synopsisText.length > 420;
  const bestKey = bestPriceKey(prices);
  const ratings = g.ratings || {};
  const hasRatings = ratings.metacritic || ratings.steamRecommendations;

  return (
    <article className="page page-wide dd-page" data-testid="dd-page">
      <div className="dd-top">
        <button type="button" className="disc-back" data-testid="dd-back" onClick={() => navigate("/discover")}>
          <ArrowLeft size={15} aria-hidden="true" />
          Discover
        </button>
      </div>

      {state.cached && (
        <div className="dd-cached" data-testid="dd-cached">
          <CloudOff size={15} aria-hidden="true" />
          <span>
            Offline. Showing cached data from {formatTimestamp(state.at)} ({state.error}).
          </span>
        </div>
      )}

      <header className={"dd-hero" + (g.headerImage ? " has-art" : "")}>
        {g.headerImage && <img className="dd-hero-art" src={g.headerImage} alt="" />}
        <div className="dd-hero-body">
          <h1 className="dd-title" data-testid="dd-name">
            {g.name}
          </h1>
          <p className="dd-hero-meta" data-testid="dd-meta">
            {metaLine}
          </p>
          {genres.length > 0 && (
            <div className="dd-tags">
              {genres.map(genre => (
                <span className="dd-tag" key={genre}>
                  {genre}
                </span>
              ))}
            </div>
          )}
          <div className="dd-hero-actions">
            <span className="dd-price-badge" data-testid="dd-steam-price">
              {steamPrice ? (
                <>
                  {steamPrice.discount > 0 ? <span className="dd-discount">−{steamPrice.discount}%</span> : null}
                  {steamPrice.base ? <s className="dd-price-base">{steamPrice.base}</s> : null}
                  <strong>{steamPrice.final}</strong>
                </>
              ) : (
                "Price not listed"
              )}
            </span>
            <button
              type="button"
              className={"btn dd-wish-btn" + (onWishlist ? " is-on" : " btn-primary")}
              data-testid="dd-wishlist"
              onClick={() =>
                onWishlist
                  ? remove(g.appid)
                  : add({ appid: g.appid, name: g.name, image: g.headerImage, price: prices.steam || null })
              }
            >
              {onWishlist ? (
                <BookmarkCheck size={15} aria-hidden="true" />
              ) : (
                <Bookmark size={15} aria-hidden="true" />
              )}
              {onWishlist ? "Remove from wishlist" : "Add to wishlist"}
            </button>
          </div>
        </div>
      </header>

      {(leadText || synopsisText) && (
        <section className="dd-about" data-testid="dd-synopsis">
          <h2 className="dd-sec-title">About</h2>
          {leadText && <p className="dd-lead">{leadText}</p>}
          {synopsisText && (
            <>
              <p className={"dd-long" + (longSynopsis && !showFull ? " is-clamped" : "")} data-testid="dd-long">
                {synopsisText}
              </p>
              {longSynopsis && (
                <button
                  type="button"
                  className="dd-more"
                  data-testid="dd-more"
                  aria-expanded={showFull}
                  onClick={() => setShowFull(v => !v)}
                >
                  {showFull ? "Show less" : "Show more"}
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </section>
      )}

      <section className="card dd-section dd-glance" data-testid="dd-facts">
        <h2 className="dd-sec-title">At a glance</h2>
        <div className="dd-stats">
          <div className="dd-stat" data-testid="dd-proton">
            <span className="dd-stat-label">ProtonDB</span>
            {proton ? (
              <span className="dd-stat-body">
                <span className={`dd-tier dd-tier-${proton.tier}`}>{proton.tier}</span>
                <span className="dd-stat-sub">
                  {Math.round((proton.score || 0) * 100)}% · {formatCount(proton.total)} reports
                </span>
              </span>
            ) : (
              <span className="dd-stat-sub">Not reported on ProtonDB</span>
            )}
          </div>
          <div className="dd-stat" data-testid="dd-ratings">
            <span className="dd-stat-label">Ratings</span>
            {hasRatings ? (
              <span className="dd-metrics">
                {ratings.metacritic ? (
                  <span className="dd-metric">
                    <span className="dd-metric-k">Metacritic</span>{" "}
                    <b className="dd-metric-v">{ratings.metacritic}</b>
                  </span>
                ) : null}{" "}
                {ratings.steamRecommendations ? (
                  <span className="dd-metric">
                    <span className="dd-metric-k">Steam recommendations</span>{" "}
                    <b className="dd-metric-v">{formatCount(ratings.steamRecommendations)}</b>
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="dd-stat-sub">No ratings published</span>
            )}
          </div>
          <div className="dd-stat" data-testid="dd-hltb">
            <HltbBlock hltb={hltb} />
            {(hltb?.coop || hltb?.allStyles) && (
              <span className="dd-stat-sub dd-hltb-extra">
                {hltb.coop ? `Co-op ${hltb.coop}h` : ""}
                {hltb.coop && hltb.allStyles ? " · " : ""}
                {hltb.allStyles ? `All styles ${hltb.allStyles}h` : ""}
              </span>
            )}
          </div>
        </div>
        <div className="dd-facts">
          <Fact label="Controller support" testId="dd-controller">
            {g.controllerSupport === "full" ? "Full" : g.controllerSupport === "partial" ? "Partial" : "Not listed"}
          </Fact>
          <Fact label="Achievements" testId="dd-achievements">
            {g.achievements && g.achievements.total ? `${g.achievements.total}` : "None listed"}
          </Fact>
          <Fact label="Install size" testId="dd-size">
            {g.installSize || "Not published"}
          </Fact>
          <Fact label="Release date" testId="dd-release">
            {g.releaseDate || "Not published"}
          </Fact>
          <Fact label="Last updated" testId="dd-updated">
            {g.lastUpdated || "Not published"}
          </Fact>
          <Fact label="Languages" testId="dd-languages">
            {g.languages && g.languages.length ? g.languages.join(", ") : "Not listed"}
          </Fact>
        </div>
      </section>

      <section className="card dd-section" data-testid="dd-prices-card">
        <h2 className="dd-sec-title">Prices</h2>
        <div className="dd-prices">
          <PriceRow store="Steam" logoId="steam" testId="price-steam" money={steamPrice} note="Not priced" best={bestKey === "steam"} />
          <PriceRow
            store="Epic Games Store"
            logoId="epic"
            testId="price-epic"
            money={storeMoney(prices.epic)}
            note={sources.epic === "not-listed" ? "Not listed" : "Unavailable"}
            best={bestKey === "epic"}
          />
          <PriceRow
            store="GOG"
            logoId="gog"
            testId="price-gog"
            money={storeMoney(prices.gog)}
            note={sources.gog === "not-listed" ? "Not listed" : "Unavailable"}
            best={bestKey === "gog"}
          />
        </div>
        <p className="muted-text dd-price-note">
          Snapshot from each store's catalogue. Confirm the price on the store before paying.
        </p>
      </section>

      {(g.screenshots || []).length > 0 && (
        <section className="dd-shots-sec" data-testid="dd-shots">
          <h2 className="dd-sec-title">Screenshots</h2>
          <div className="dd-shot-row">
            {g.screenshots.map(src => (
              <img key={src} className="dd-shot" src={src} alt="" loading="lazy" />
            ))}
          </div>
        </section>
      )}

      {(reqLines(reqs.minimum).length > 0 || reqLines(reqs.recommended).length > 0) && (
        <section className="card dd-section" data-testid="dd-reqs">
          <h2 className="dd-sec-title">System requirements</h2>
          <div className="dd-req-cols">
            {[
              ["Minimum", reqs.minimum],
              ["Recommended", reqs.recommended],
            ].map(([title, list]) => {
              const lines = reqLines(list);
              return (
                <div className="dd-req-col" key={title}>
                  <h3 className="dd-req-head">{title}</h3>
                  {lines.length > 0 ? (
                    <ul className="dd-req-list">
                      {lines.map((line, index) => {
                        const at = String(line).indexOf(":");
                        return (
                          <li key={index}>
                            {at > 0 ? (
                              <>
                                <span className="dd-req-k">{String(line).slice(0, at + 1)}</span>{" "}
                                {String(line).slice(at + 1).trim()}
                              </>
                            ) : (
                              String(line)
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="muted-text">Not published</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="card dd-section dd-crack" data-testid="dd-crack-card">
        <h2 className="dd-sec-title">Crack status</h2>
        {crack.available ? (
          <p className="dd-crack-line" data-testid="dd-crack">
            <strong>{crack.status}</strong>
            {crack.detail ? `: ${crack.detail}` : ""}
          </p>
        ) : (
          <p className="dd-crack-line is-muted" data-testid="dd-crack">
            Not available: {crack.reason || "no source configured"}.
          </p>
        )}
      </section>

      <section className="card dd-section" data-testid="dd-extras">
        <h2 className="dd-sec-title">Steam live</h2>
        <SteamExtras appid={g.appid} />
      </section>

      <footer className="dd-sources" data-testid="dd-sources">
        <span className="dd-sources-label">Sources</span>
        <span className="dd-source">Steam</span>
        {proton ? <span className="dd-source">ProtonDB</span> : null}
        {hltb ? <span className="dd-source">HowLongToBeat</span> : null}
        {prices.gog ? <span className="dd-source">GOG</span> : null}
        {prices.epic ? <span className="dd-source">Epic Games Store</span> : null}
        <span className="dd-sources-at">
          Fetched {g.fetchedAt ? String(g.fetchedAt).replace("T", " ").replace("Z", " UTC") : "time unknown"}
        </span>
      </footer>
    </article>
  );
}

// ------------------------------------------------------------------- Guides

export function GuidesPage() {
  const [state, setState] = useState({ loading: true });
  const [open, setOpen] = useState({});

  const load = useCallback(async () => {
    setState({ loading: true });
    try {
      const result = await getGuides();
      setState({ loading: false, ...result });
    } catch (e) {
      setState({ loading: false, error: e.message || String(e) });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <article className="page page-wide disc-page guides-page" data-testid="guides-page">
      <header className="disc-head">
        <div>
          <h1 className="disc-title">Guides</h1>
          <p className="disc-lede">
            Short, practical notes on buying safely and getting games running. Links point to official
            sources; MySweetLauncher never provides downloads.
          </p>
        </div>
        <div className="disc-head-links">
          <Link className="disc-head-link" to="/discover">
            <Search size={15} aria-hidden="true" />
            Discover
          </Link>
        </div>
      </header>

      {state.loading && <p className="page-lede">Loading…</p>}

      {!state.loading && state.error && !state.cached && (
        <div className="card disc-state" data-testid="guides-error">
          <span className="disc-state-ico">
            <CloudOff size={21} aria-hidden="true" />
          </span>
          <h2 className="card-title">Guides unavailable</h2>
          <p className="muted-text">{state.error}. Nothing is cached yet.</p>
          <button type="button" className="btn" data-testid="guides-retry" onClick={load}>
            Retry
          </button>
        </div>
      )}

      {!state.loading && state.cached && (
        <div className="dd-cached" data-testid="guides-cached">
          <CloudOff size={15} aria-hidden="true" />
          <span>
            Offline. Showing cached guides from {formatTimestamp(state.at)} ({state.error}).
          </span>
        </div>
      )}

      {!state.loading && (state.cached || !state.error) && (
        <div className="guide-list" data-testid="guide-list">
          {(state.guides || []).map((guide, index) => {
            const expanded = Boolean(open[guide.id]);
            return (
              <article
                className={"card guide-card" + (expanded ? " is-open" : "")}
                key={guide.id}
                data-testid="guide-card"
                style={{ "--i": Math.min(index, 9) }}
              >
                <div className="guide-head">
                  <div className="guide-head-main">
                    <h2 className="guide-title">{guide.title}</h2>
                    <p className="guide-summary">{guide.summary}</p>
                    {(guide.tags || []).length > 0 && (
                      <div className="dd-tags">
                        {guide.tags.map(tag => (
                          <span className="dd-tag" key={tag}>
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className={"guide-toggle" + (expanded ? " is-open" : "")}
                    data-testid="guide-toggle"
                    aria-expanded={expanded}
                    onClick={() => setOpen(prev => ({ ...prev, [guide.id]: !prev[guide.id] }))}
                  >
                    {expanded ? "Close" : "Read guide"}
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                </div>
                {expanded && (
                  <div className="guide-body" data-testid="guide-body">
                    {(guide.body || []).map((paragraph, index) => (
                      <p key={index}>{paragraph}</p>
                    ))}
                    {(guide.links || []).length > 0 && (
                      <div className="guide-links">
                        {guide.links.map(link => (
                          <a
                            key={link.url}
                            href={link.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            data-testid="guide-link"
                          >
                            {link.label}
                            <ExternalLink size={13} aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    )}
                    <p className="guide-updated">Updated {guide.updated}</p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </article>
  );
}

// ----------------------------------------------------------------- Wishlist

export function WishlistPage() {
  const navigate = useNavigate();
  const { wishlist, remove } = useWishlist();

  return (
    <article className="page page-wide disc-page wish-page" data-testid="wishlist-page">
      <header className="disc-head">
        <div>
          <h1 className="disc-title">Wishlist</h1>
          <p className="disc-lede">Games you saved from Discover. Kept locally on this machine.</p>
        </div>
        <div className="disc-head-links">
          <Link className="disc-head-link" to="/discover">
            <Search size={15} aria-hidden="true" />
            Discover
          </Link>
        </div>
      </header>

      {wishlist.length === 0 ? (
        <div className="card disc-state" data-testid="wishlist-empty">
          <span className="disc-state-ico">
            <Bookmark size={21} aria-hidden="true" />
          </span>
          <h2 className="card-title">No games on your wishlist yet</h2>
          <p className="muted-text">
            Search Discover and press Add to wishlist on anything you want to keep an eye on.
          </p>
          <Link className="btn btn-primary" to="/discover" data-testid="wishlist-go-discover">
            Open Discover
          </Link>
        </div>
      ) : (
        <ul className="wish-list" data-testid="wishlist-list">
          {wishlist.map((item, index) => {
            const money = steamMoney(item.price);
            return (
              <li className="wish-card" key={item.appid} data-testid="wishlist-card" style={{ "--i": Math.min(index, 9) }}>
                <button
                  type="button"
                  className="wish-open"
                  onClick={() => navigate(`/discover/${item.appid}`)}
                >
                  <span className="wish-art">
                    {item.image ? (
                      <img className="disc-result-img" src={item.image} alt="" loading="lazy" />
                    ) : (
                      <span className="disc-result-glyph" aria-hidden="true">
                        {initialOf(item.name)}
                      </span>
                    )}
                  </span>
                  <span className="disc-result-main">
                    <span className="wish-name">{item.name}</span>
                    <span className="wish-meta">
                      {money ? money.final : "No Steam price saved"}
                      {item.addedAt ? ` · added ${String(item.addedAt).slice(0, 10)}` : ""}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="wish-remove"
                  data-testid="wishlist-remove"
                  aria-label={`Remove ${item.name} from the wishlist`}
                  onClick={() => remove(item.appid)}
                >
                  <X size={14} aria-hidden="true" />
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
