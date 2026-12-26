import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useSetting } from "./useSetting.js";
import { getGame, getGuides, searchGames } from "./discoverApi.mjs";
import { SteamExtras } from "./steamExtras.jsx";

const SUGGESTIONS = ["Hades", "Baldur's Gate 3", "Hollow Knight", "Disco Elysium"];

const SIGN = { USD: "$", EUR: "€", GBP: "£" };
const signOf = currency => SIGN[currency] || `${currency || "USD"} `;

function steamMoney(price) {
  if (!price || typeof price.final !== "number") return null;
  const sign = signOf(price.currency);
  return {
    final: `${sign}${(price.final / 100).toFixed(2)}`,
    base: typeof price.initial === "number" && price.initial > price.final ? `${sign}${(price.initial / 100).toFixed(2)}` : null,
    discount: price.discountPercent || 0,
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
    discount: price.discountPercent || 0,
  };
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

  return (
    <article className="page page-wide" data-testid="discover-page">
      <div className="lib-head">
        <div>
          <div className="page-eyebrow">Discover</div>
          <h1 className="page-title">Discover</h1>
        </div>
        <div className="lib-head-actions">
          <Link className="btn" to="/wishlist" data-testid="discover-wishlist-link">
            Wishlist ({wishlist.length})
          </Link>
          <Link className="btn" to="/guides" data-testid="discover-guides-link">
            Guides
          </Link>
        </div>
      </div>
      <p className="page-lede">
        Search for a game to see its details, community compatibility and prices. Information only —
        MySweetLauncher never hosts or links downloads.
      </p>

      <form
        className="disc-search"
        onSubmit={event => {
          event.preventDefault();
          run(query);
        }}
      >
        <input
          data-testid="disc-input"
          type="search"
          placeholder="Search games…"
          aria-label="Search games"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <button className="btn btn-primary" data-testid="disc-search-btn" type="submit" disabled={status === "loading" || query.trim().length < 2}>
          {status === "loading" ? "Searching…" : "Search"}
        </button>
      </form>

      <div className="disc-suggest">
        {SUGGESTIONS.map(name => (
          <button key={name} type="button" className="btn btn-sm" data-testid={`disc-sugg-${name}`} onClick={() => run(name)}>
            {name}
          </button>
        ))}
      </div>

      {status === "error" && (
        <div className="card disc-state" data-testid="disc-error">
          <h2 className="card-title">Discovery service unavailable</h2>
          <p className="muted-text">
            {error}. Nothing is shown rather than stale guesses — try again in a moment.
          </p>
          <button type="button" className="btn" data-testid="disc-retry" onClick={() => run(query)}>
            Retry
          </button>
        </div>
      )}

      {status === "done" && results.length === 0 && (
        <div className="card disc-state" data-testid="disc-empty">
          <h2 className="card-title">No games found</h2>
          <p className="muted-text">Nothing matched “{query}”. Try a shorter title or a different spelling.</p>
        </div>
      )}

      {results.length > 0 && (
        <ul className="disc-results" data-testid="disc-results">
          {results.map(item => (
            <li key={item.appid}>
              <button
                type="button"
                className="disc-result"
                data-testid="disc-result"
                onClick={() => navigate(`/discover/${item.appid}`)}
              >
                {item.image ? <img className="disc-result-img" src={item.image} alt="" loading="lazy" /> : <span className="disc-result-img" />}
                <span className="disc-result-main">
                  <span className="disc-result-name">{item.name}</span>
                  <span className="disc-result-meta">
                    {item.metascore ? `Metacritic ${item.metascore}` : ""}
                    {item.platforms && (item.platforms.windows || item.platforms.mac || item.platforms.linux)
                      ? ` · ${[item.platforms.windows && "Windows", item.platforms.mac && "macOS", item.platforms.linux && "Linux"].filter(Boolean).join(" / ")}`
                      : ""}
                  </span>
                </span>
                <span className="disc-result-price">
                  {steamMoney(item.price) ? steamMoney(item.price).final : item.price === null ? "Not sold on Steam" : "—"}
                </span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="disc-result-wishlist"
                onClick={() => add({ appid: item.appid, name: item.name, image: item.image, price: item.price })}
                disabled={has(item.appid)}
              >
                {has(item.appid) ? "On wishlist" : "Add to wishlist"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

// ------------------------------------------------------------ Discover detail

function Fact({ label, testId, children }) {
  return (
    <div className="dd-fact" data-testid={testId}>
      <div className="dd-fact-label">{label}</div>
      <div className="dd-fact-value">{children}</div>
    </div>
  );
}

function PriceRow({ store, testId, money, note }) {
  return (
    <div className="dd-price-row" data-testid={testId}>
      <span className="dd-price-store">{store}</span>
      {money ? (
        <span className="dd-price-value">
          {money.discount > 0 && <span className="dd-discount">−{money.discount}%</span>}
          {money.base && <s className="dd-price-base">{money.base}</s>}
          <strong>{money.final}</strong>
          <span className="dd-price-cur">USD</span>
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
      <article className="page page-wide" data-testid="dd-page">
        <p className="page-lede" data-testid="dd-loading">
          Loading…
        </p>
      </article>
    );
  }

  if (!state.data) {
    return (
      <article className="page page-wide" data-testid="dd-page">
        <button type="button" className="btn btn-sm" data-testid="dd-back" onClick={() => navigate("/discover")}>
          ← Discover
        </button>
        <div className="card disc-state" data-testid="dd-error">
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
  const devs = (g.developers || []).join(", ");
  const pubs = (g.publishers || []).join(", ");
  const metaLine = [g.releaseDate, devs, pubs && pubs !== devs ? pubs : ""].filter(Boolean).join(" · ") || "—";
  const longSynopsis = g.synopsis && g.synopsis.length > 420;

  return (
    <article className="page page-wide" data-testid="dd-page">
      <div className="dd-top">
        <button type="button" className="btn btn-sm" data-testid="dd-back" onClick={() => navigate("/discover")}>
          ← Discover
        </button>
      </div>

      {state.cached && (
        <div className="dd-cached" data-testid="dd-cached">
          Offline — showing cached data from {formatTimestamp(state.at)} ({state.error}).
        </div>
      )}

      <div className="dd-hero">
        {g.headerImage && <img className="dd-hero-img" src={g.headerImage} alt="" />}
        <div className="dd-hero-body">
          <h1 className="page-title" data-testid="dd-name">
            {g.name}
          </h1>
          <p className="dd-hero-meta" data-testid="dd-meta">
            {metaLine}
          </p>
          <div className="dd-hero-actions">
            <span className="dd-price-badge" data-testid="dd-steam-price">
              {steamPrice ? (
                <>
                  {steamPrice.discount > 0 && <span className="dd-discount">−{steamPrice.discount}%</span>}
                  {steamPrice.base && <s className="dd-price-base">{steamPrice.base}</s>}
                  <strong>{steamPrice.final}</strong>
                </>
              ) : (
                "Price not listed"
              )}
            </span>
            <button
              type="button"
              className={"btn" + (onWishlist ? "" : " btn-primary")}
              data-testid="dd-wishlist"
              onClick={() =>
                onWishlist
                  ? remove(g.appid)
                  : add({ appid: g.appid, name: g.name, image: g.headerImage, price: prices.steam || null })
              }
            >
              {onWishlist ? "Remove from wishlist" : "Add to wishlist"}
            </button>
          </div>
        </div>
      </div>

      {(g.shortDescription || g.synopsis) && (
        <section className="card dd-section" data-testid="dd-synopsis">
          <h2 className="card-title">About</h2>
          {g.shortDescription && <p className="dd-synopsis">{g.shortDescription}</p>}
          {g.synopsis && g.synopsis !== g.shortDescription && (
            <>
              <p className={"dd-long" + (showFull ? " open" : "")} data-testid="dd-long">{g.synopsis}</p>
              {longSynopsis && (
                <button type="button" className="btn btn-sm dd-more" data-testid="dd-more" onClick={() => setShowFull(v => !v)}>
                  {showFull ? "Show less" : "Show more"}
                </button>
              )}
            </>
          )}
          {g.genres && (
            <div className="dd-tags">
              {g.genres.map(genre => (
                <span className="dd-tag" key={genre}>
                  {genre}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="card dd-section" data-testid="dd-facts">
        <h2 className="card-title">At a glance</h2>
        <div className="dd-facts">
          <Fact label="ProtonDB" testId="dd-proton">
            {proton ? (
              <>
                <span className={`dd-tier dd-tier-${proton.tier}`}>{proton.tier}</span>
                <span className="dd-fact-sub">
                  {Math.round((proton.score || 0) * 100)}% · {formatCount(proton.total)} reports
                </span>
              </>
            ) : (
              <span className="dd-fact-sub">Not reported on ProtonDB</span>
            )}
          </Fact>
          <Fact label="HowLongToBeat" testId="dd-hltb">
            {hltb ? (
              <span className="dd-fact-sub">
                {hltb.url ? (
                  <button
                    type="button"
                    className="dd-hltb-link"
                    data-testid="dd-hltb-link"
                    title="Open on HowLongToBeat"
                    onClick={() => window.electron?.msp?.openExternal?.(hltb.url)}
                  >
                    {hltb.main ? `${hltb.main}h main` : "—"}
                    {hltb.mainExtra ? ` · ${hltb.mainExtra}h + extras` : ""}
                    {hltb.completionist ? ` · ${hltb.completionist}h completionist` : ""} ↗
                  </button>
                ) : (
                  <>
                    {hltb.main ? `${hltb.main}h main` : "—"}
                    {hltb.mainExtra ? ` · ${hltb.mainExtra}h + extras` : ""}
                    {hltb.completionist ? ` · ${hltb.completionist}h completionist` : ""}
                  </>
                )}
                {hltb.coop ? ` · co-op ${hltb.coop}h` : ""}
                {hltb.allStyles ? ` · all styles ${hltb.allStyles}h` : ""}
              </span>
            ) : (
              <span className="dd-fact-sub">Not found on HowLongToBeat</span>
            )}
          </Fact>
          <Fact label="Ratings" testId="dd-ratings">
            {g.ratings && (g.ratings.metacritic || g.ratings.steamRecommendations) ? (
              <span className="dd-fact-sub">
                {g.ratings.metacritic ? `Metacritic ${g.ratings.metacritic}` : ""}
                {g.ratings.metacritic && g.ratings.steamRecommendations ? " · " : ""}
                {g.ratings.steamRecommendations ? `${formatCount(g.ratings.steamRecommendations)} Steam recommendations` : ""}
              </span>
            ) : (
              <span className="dd-fact-sub">No ratings published</span>
            )}
          </Fact>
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
        <h2 className="card-title">Prices</h2>
        <div className="dd-prices">
          <PriceRow store="Steam" testId="price-steam" money={steamPrice} note="Not priced" />
          <PriceRow
            store="Epic Games Store"
            testId="price-epic"
            money={storeMoney(prices.epic)}
            note={sources.epic === "not-listed" ? "Not listed" : "Unavailable"}
          />
          <PriceRow
            store="GOG"
            testId="price-gog"
            money={storeMoney(prices.gog)}
            note={sources.gog === "not-listed" ? "Not listed" : "Unavailable"}
          />
        </div>
        <p className="muted-text dd-price-note">Snapshot from each store's catalogue — confirm on the store before paying.</p>
      </section>

      {(g.screenshots || []).length > 0 && (
        <section className="card dd-section" data-testid="dd-shots">
          <h2 className="card-title">Screenshots</h2>
          <div className="dd-shot-row">
            {g.screenshots.map(src => (
              <img key={src} className="dd-shot" src={src} alt="" loading="lazy" />
            ))}
          </div>
        </section>
      )}

      {(reqs.minimum || reqs.recommended) && (
        <section className="card dd-section" data-testid="dd-reqs">
          <h2 className="card-title">System requirements</h2>
          <div className="dd-req-cols">
            <div>
              <h3 className="dd-req-head">Minimum</h3>
              {reqs.minimum ? (
                <ul className="dd-req-list">
                  {reqs.minimum.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted-text">Not published</p>
              )}
            </div>
            <div>
              <h3 className="dd-req-head">Recommended</h3>
              {reqs.recommended ? (
                <ul className="dd-req-list">
                  {reqs.recommended.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted-text">Not published</p>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="card dd-section" data-testid="dd-crack-card">
        <h2 className="card-title">Crack status</h2>
        {crack.available ? (
          <p data-testid="dd-crack">
            <strong>{crack.status}</strong>
            {crack.detail ? ` — ${crack.detail}` : ""}
          </p>
        ) : (
          <p className="muted-text" data-testid="dd-crack">
            Not available — {crack.reason || "no source configured"}.
          </p>
        )}
      </section>

      <section className="card dd-section" data-testid="dd-extras">
        <h2 className="card-title">Steam live</h2>
        <SteamExtras appid={g.appid} />
      </section>

      <p className="muted-text dd-sources" data-testid="dd-sources">
        Sources: Steam{proton ? " · ProtonDB" : ""}
        {hltb ? " · HowLongToBeat" : ""}
        {prices.gog ? " · GOG" : ""}
        {prices.epic ? " · Epic Games Store" : ""} · fetched {g.fetchedAt ? String(g.fetchedAt).replace("T", " ").replace("Z", " UTC") : "—"}
      </p>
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
    <article className="page page-wide" data-testid="guides-page">
      <div className="page-eyebrow">Guides</div>
      <h1 className="page-title">Guides</h1>
      <p className="page-lede">
        Curated safe-sailing notes. Informational only — links point to official sources, and
        MySweetLauncher never provides downloads.
      </p>

      {state.loading && <p className="page-lede">Loading…</p>}

      {!state.loading && state.error && !state.cached && (
        <div className="card disc-state" data-testid="guides-error">
          <h2 className="card-title">Guides unavailable</h2>
          <p className="muted-text">{state.error}. Nothing is cached yet.</p>
          <button type="button" className="btn" data-testid="guides-retry" onClick={load}>
            Retry
          </button>
        </div>
      )}

      {!state.loading && state.cached && (
        <div className="dd-cached" data-testid="guides-cached">
          Offline — showing cached guides from {formatTimestamp(state.at)} ({state.error}).
        </div>
      )}

      {!state.loading && (state.cached || !state.error) && (
        <div className="guide-list" data-testid="guide-list">
          {(state.guides || []).map(guide => {
            const expanded = Boolean(open[guide.id]);
            return (
              <article className="card guide-card" key={guide.id} data-testid="guide-card">
                <div className="guide-head">
                  <div>
                    <h2 className="card-title">{guide.title}</h2>
                    <p className="muted-text">{guide.summary}</p>
                    <div className="dd-tags">
                      {(guide.tags || []).map(tag => (
                        <span className="dd-tag" key={tag}>
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="guide-toggle"
                    aria-expanded={expanded}
                    onClick={() => setOpen(prev => ({ ...prev, [guide.id]: !prev[guide.id] }))}
                  >
                    {expanded ? "Close" : "Read guide"}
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
                          <a key={link.url} href={link.url} target="_blank" rel="noreferrer noopener" data-testid="guide-link">
                            {link.label} ↗
                          </a>
                        ))}
                      </div>
                    )}
                    <p className="muted-text guide-updated">Updated {guide.updated}</p>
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
    <article className="page page-wide" data-testid="wishlist-page">
      <div className="page-eyebrow">Wishlist</div>
      <h1 className="page-title">Wishlist</h1>
      <p className="page-lede">Titles you saved from Discover — stored locally on this machine for now.</p>

      {wishlist.length === 0 ? (
        <div className="card disc-state" data-testid="wishlist-empty">
          <h2 className="card-title">No games on your wishlist yet</h2>
          <p className="muted-text">Search Discover and press Add to wishlist on anything you want to keep an eye on.</p>
          <Link className="btn btn-primary" to="/discover" data-testid="wishlist-go-discover">
            Open Discover
          </Link>
        </div>
      ) : (
        <ul className="wish-list" data-testid="wishlist-list">
          {wishlist.map(item => (
            <li className="wish-card" key={item.appid} data-testid="wishlist-card">
              <button type="button" className="wish-open" onClick={() => navigate(`/discover/${item.appid}`)}>
                {item.image ? <img className="disc-result-img" src={item.image} alt="" loading="lazy" /> : <span className="disc-result-img" />}
                <span className="disc-result-main">
                  <span className="disc-result-name">{item.name}</span>
                  <span className="disc-result-meta">
                    {steamMoney(item.price) ? steamMoney(item.price).final : "No Steam price saved"}
                    {item.addedAt ? ` · added ${String(item.addedAt).slice(0, 10)}` : ""}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="wishlist-remove"
                onClick={() => remove(item.appid)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
