import { useEffect, useState } from "react";
import { artworkUrl } from "./smartCollections.mjs";

/**
 * Game artwork icon (the same `msp-artwork://art/<id>/icon` used by library tiles). Falls back to a
 * quiet monogram tile when the entry has no icon file yet, so rows never show a broken image.
 */
export function GameIcon({ gameId, name = "", hasIcon = false, updatedAt = "", size = "xs" }) {
  const [failed, setFailed] = useState(false);
  // a refreshed row can gain (or replace) its icon without remounting — retry the image then
  useEffect(() => setFailed(false), [gameId, updatedAt, hasIcon]);
  const letter = (String(name || "?").trim()[0] || "?").toUpperCase();
  return (
    <span className={`game-icon game-icon-${size}`} aria-hidden="true">
      {hasIcon && gameId && !failed ? (
        <img src={artworkUrl({ id: gameId, updatedAt }, "icon")} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="game-icon-fallback">{letter}</span>
      )}
    </span>
  );
}

export default GameIcon;
