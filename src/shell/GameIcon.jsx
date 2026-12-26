import { useState } from "react";

/**
 * Game artwork icon (the same `msp-artwork://art/<id>/icon` used by library tiles). Falls back to a
 * quiet monogram tile when the entry has no icon file yet, so rows never show a broken image.
 */
export function GameIcon({ gameId, name = "", hasIcon = false, updatedAt = "", size = "xs" }) {
  const [failed, setFailed] = useState(false);
  const letter = (String(name || "?").trim()[0] || "?").toUpperCase();
  return (
    <span className={`game-icon game-icon-${size}`} aria-hidden="true">
      {hasIcon && gameId && !failed ? (
        <img
          src={`msp-artwork://art/${gameId}/icon?v=${encodeURIComponent(updatedAt)}`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="game-icon-fallback">{letter}</span>
      )}
    </span>
  );
}

export default GameIcon;
