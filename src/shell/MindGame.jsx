import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import Select from "./Select.jsx";

function formatPlaytime(seconds) {
  const s = Number(seconds) || 0;
  if (s <= 0) return "not played";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

/**
 * MindGame — "don't know what to play?" picker (ported idea from Playnite-MindGame).
 * Narrows the current library view by a couple of questions, then picks a game at random.
 */
export default function MindGame({ open, onClose, games }) {
  const navigate = useNavigate();
  const [scope, setScope] = useState("unplayed");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [picked, setPicked] = useState(null);

  useEffect(() => {
    if (open) setPicked(null);
  }, [open]);

  const pool = useMemo(() => {
    if (!Array.isArray(games)) return [];
    return games.filter(game => {
      if (onlyFavorites && !game.favorite) return false;
      if (scope === "unplayed" && Number(game.playCount) > 0) return false;
      if (scope === "played" && Number(game.playCount) === 0) return false;
      return true;
    });
  }, [games, scope, onlyFavorites]);

  if (!open) return null;

  const pick = () => {
    if (pool.length === 0) return;
    setPicked(pool[Math.floor(Math.random() * pool.length)]);
  };

  return (
    <div className="modal-backdrop">
      <div className="modal mindgame-modal" data-testid="mindgame-modal" role="dialog" aria-modal="true" aria-label="Pick a game for me">
        <div className="modal-head">
          <h2>Pick a game for me</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div className="field">
            <span>Which games?</span>
            <Select data-testid="mg-scope" value={scope} onChange={event => setScope(event.target.value)}>
              <option value="unplayed">Unplayed only</option>
              <option value="played">Played already</option>
              <option value="all">Anything</option>
            </Select>
          </div>
          <label className="row">
            <input type="checkbox" data-testid="mg-fav" checked={onlyFavorites} onChange={event => setOnlyFavorites(event.target.checked)} />
            <span>Favourites only</span>
          </label>
          <p className="muted-text" data-testid="mg-pool">
            {pool.length} {pool.length === 1 ? "game" : "games"} in the pool (from the current library view).
          </p>
          {picked ? (
            <div className="card mg-result" data-testid="mg-result">
              <div className="mg-cover">
                {picked.cover ? (
                  <img src={`msp-artwork://art/${picked.id}/cover?v=${encodeURIComponent(picked.updatedAt || "")}`} alt="" />
                ) : (
                  <span className="mg-cover-letter">{picked.name.slice(0, 1)}</span>
                )}
              </div>
              <div className="mg-body">
                <div className="mg-name" data-testid="mg-name">
                  {picked.name}
                </div>
                <div className="muted-text">
                  {picked.platform?.name || "—"} · {formatPlaytime(picked.playtimeSeconds)}
                  {picked.status?.name ? ` · ${picked.status.name}` : ""}
                  {picked.rating != null ? ` · ${picked.rating}/5` : ""}
                </div>
              </div>
            </div>
          ) : (
            <p className="muted-text">Press the button and let the launcher choose.</p>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-primary" data-testid="mg-pick" onClick={pick} disabled={pool.length === 0}>
            {picked ? "Pick another" : "Pick a game"}
          </button>
          {picked && (
            <button
              type="button"
              className="btn"
              data-testid="mg-open"
              onClick={() => {
                navigate(`/library/${picked.id}`);
                onClose();
              }}
            >
              Open details
            </button>
          )}
          <button type="button" className="btn" data-testid="mg-close" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
