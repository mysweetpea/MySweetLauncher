import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getExtras, peekCache, subscribeCache } from "./discoverApi.mjs";
import { reviewAuthor } from "./gameDetail.mjs";

function fmtDate(seconds) {
  if (!seconds) return "";
  try {
    return new Date(seconds * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

function TrailerModal({ trailer, onClose }) {
  const videoRef = useRef(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let hls = null;
    let cancelled = false;
    const video = videoRef.current;
    if (!video) return undefined;
    if (trailer.mp4) {
      video.src = trailer.mp4;
    } else if (trailer.hls) {
      import("hls.js")
        .then(async ({ default: Hls }) => {
          if (cancelled) return;
          if (Hls.isSupported()) {
            hls = new Hls();
            hls.loadSource(trailer.hls);
            hls.attachMedia(video);
          } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
            video.src = trailer.hls;
          } else {
            setError("This trailer needs HLS playback, which is not supported here.");
          }
          video.play().catch(() => {});
        })
        .catch(() => setError("Could not load the trailer player."));
    } else if (trailer.webm) {
      video.src = trailer.webm;
    }
    return () => {
      cancelled = true;
      if (hls) hls.destroy();
    };
  }, [trailer]);

  return (
    <div className="se-modal" data-testid="se-modal" role="dialog" aria-label={trailer.name} onClick={onClose}>
      <div className="se-modal-box" onClick={event => event.stopPropagation()}>
        <div className="se-modal-head">
          <span className="se-modal-title">{trailer.name}</span>
          <button type="button" className="btn btn-sm" data-testid="se-modal-close" onClick={onClose}>
            Close
          </button>
        </div>
        {error ? (
          <p className="dl-error">{error}</p>
        ) : (
          <video ref={videoRef} className="se-video" controls autoPlay playsInline data-testid="se-video" />
        )}
      </div>
    </div>
  );
}

/**
 * Live Steam extras for an appid: news, players, reviews, trailers (+IGDB when the
 * service has credentials). Data comes from launcher.mysweetpea.cc /api/game/<id>/extras.
 */
export function SteamExtras({ appid }) {
  const [state, setState] = useState(() => {
    const hit = appid ? peekCache(`extras:${appid}`) : null;
    return hit ? { loading: false, data: hit.data, cached: true, error: "" } : { loading: true };
  });
  const [trailer, setTrailer] = useState(null);

  useEffect(() => {
    let cancelled = false;
    if (!appid) return undefined;
    const hit = peekCache(`extras:${appid}`);
    setState(hit ? { loading: false, data: hit.data, cached: true, error: "" } : { loading: true });
    const unsub = subscribeCache(`extras:${appid}`, data => {
      if (!cancelled) setState({ loading: false, data, cached: false, error: "" });
    });
    getExtras(appid)
      .then(result => {
        if (!cancelled) setState({ loading: false, ...result });
      })
      .catch(error => {
        if (!cancelled) setState({ loading: false, error: String(error.message || error) });
      });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [appid]);

  if (!appid) return null;
  if (state.loading) return <span className="muted-text" data-testid="se-loading">Loading Steam info…</span>;
  if (state.error && !state.data) {
    return (
      <p className="muted-text" data-testid="se-error">
        Steam extras unavailable — {state.error}
      </p>
    );
  }

  const d = state.data || {};
  const news = d.news || [];
  const reviews = d.reviews || null;
  const trailers = d.trailers || [];
  const igdb = d.igdb || null;
  if (!news.length && !reviews && !trailers.length && d.players === null && !igdb) {
    return (
      <p className="muted-text" data-testid="steam-extras-empty">
        No live Steam extras for this title right now.
      </p>
    );
  }

  return (
    <div className="se-root" data-testid="steam-extras">
      {(d.players !== null && d.players !== undefined) || trailers.length > 0 ? (
        <div className="se-topline">
          {d.players !== null && d.players !== undefined && (
            <span className="se-players" data-testid="se-players">
              {Number(d.players).toLocaleString("en-US")} players in-game now
            </span>
          )}
          {trailers.length > 0 && (
            <div className="se-trailers" data-testid="se-trailers">
              {trailers.map((item, index) => (
                <button
                  key={`${item.name}-${index}`}
                  type="button"
                  className="se-trailer"
                  data-testid="se-trailer"
                  onClick={() => setTrailer(item)}
                  title={item.name}
                >
                  {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" /> : <span className="se-trailer-fallback">▶</span>}
                  <span className="se-trailer-play" aria-hidden="true">▶</span>
                  <span className="se-trailer-name">{item.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {reviews && (
        <div className="se-block" data-testid="se-reviews">
          <div className="se-head">
            <h3 className="se-title">Reviews</h3>
            {reviews.summary && (
              <span className="se-review-summary" data-testid="se-review-summary">
                {reviews.summary}
                {reviews.tooltips && reviews.tooltips[0] ? ` — ${reviews.tooltips[0]}` : ""}
              </span>
            )}
          </div>
          <ul className="se-review-list">
            {(reviews.reviews || []).map((review, index) => (
              <li className="se-review" key={index} data-testid="se-review">
                <div className="se-review-head">
                  <span className={`se-vote ${review.votedUp ? "se-up" : "se-down"}`}>{review.votedUp ? "Recommended" : "Not recommended"}</span>
                  <span className="se-review-meta muted-text">
                    {reviewAuthor(review)}
                    {review.hours ? ` · ${review.hours} hrs` : ""}
                    {review.posted ? ` · ${review.posted}` : ""}
                    {review.helpful ? ` · ${review.helpful} found helpful` : ""}
                  </span>
                </div>
                <p className="se-review-text">{review.text}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {news.length > 0 && (
        <div className="se-block" data-testid="se-news">
          <h3 className="se-title">News</h3>
          <ul className="se-news-list">
            {news.map((item, index) => (
              <li className="se-news-item" key={`${item.url}-${index}`} data-testid="se-news-item">
                <a href={item.url} target="_blank" rel="noreferrer" className="se-news-link">
                  {item.title}
                </a>
                <span className="se-news-meta muted-text">
                  {item.source ? `${item.source} · ` : ""}
                  {fmtDate(item.date)}
                </span>
                {item.contents && <p className="se-news-text muted-text">{item.contents}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {igdb && (
        <div className="se-block" data-testid="se-igdb">
          <h3 className="se-title">IGDB</h3>
          {igdb.summary && <p className="se-igdb-summary">{igdb.summary}</p>}
          <div className="se-igdb-meta muted-text">
            {igdb.rating ? `IGDB rating ${igdb.rating}/10` : ""}
            {igdb.genres ? `${igdb.rating ? " · " : ""}${igdb.genres.join(", ")}` : ""}
          </div>
          {igdb.similar && igdb.similar.length > 0 && (
            <div className="se-similar" data-testid="se-similar">
              <span className="muted-text">Similar:</span>{" "}
              {igdb.similar.map(game => game.name).join(", ")}
            </div>
          )}
        </div>
      )}

      {trailer && <TrailerModal trailer={trailer} onClose={() => setTrailer(null)} />}
    </div>
  );
}

const RELATED_REASON_LABELS = { series: "Same series", developer: "Same developer", publisher: "Same publisher", genre: "Shared genre" };

/** "Related in your library" — same series → same developer → same publisher → shared genre (offline, from the DB). */
export function RelatedGames({ gameId }) {
  const [items, setItems] = useState(null);

  useEffect(() => {
    let cancelled = false;
    window.electron?.msp?.library
      ?.related?.(gameId)
      .then(list => {
        if (!cancelled) setItems(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  if (!items || items.length === 0) return null;
  return (
    <div className="detail-section" data-testid="detail-related-section">
      <h2 className="detail-heading">Related games</h2>
      <ul className="detail-related" data-testid="detail-related">
        {items.map(item => (
          <li key={item.id}>
            <Link to={`/library/${item.id}`} className="detail-related-card" data-testid="detail-related-item">
              {item.hasCover ? (
                <img src={`msp-artwork://art/${item.id}/cover`} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = "none"; }} />
              ) : null}
              <span className="detail-related-name">{item.name}</span>
              <span className="detail-related-reason muted-text">{RELATED_REASON_LABELS[item.reason] || item.reason}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
