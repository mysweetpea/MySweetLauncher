import { useMemo, useState } from "react";
import { ArrowRight, HardDrive, LayoutGrid, Sparkles } from "lucide-react";
import { ArtCross, useArtCycle } from "./ArtCycle.jsx";
import { COLLECTION_CYCLE_MS, artOrder } from "./artCycle.mjs";
import { artworkUrl, formatBytes } from "./smartCollections.mjs";

/**
 * A collection as a small deck of 16:9 banners (the "Banner stack"): its newest game sits in
 * front, the next two peek out above it. Every 2.5 minutes the deck turns to the next game in the
 * collection (newest first); hover or focus holds it still. Hover also spreads the deck and
 * shows the Open pill.
 */
function artOf(game) {
  if (!game) return "";
  if (game.background) return artworkUrl(game, "background");
  if (game.cover) return artworkUrl(game, "cover");
  return "";
}

export default function BannerStack({
  title,
  smart = false,
  rules = "",
  games = [],
  bytes,
  onOpen,
  testId,
  newCount = 0,
  drag,
  keepOrder = false,
  cycleMs = COLLECTION_CYCLE_MS,
  expanded = false,
  onExpand,
}) {
  const [held, setHeld] = useState(false);
  // A saved game order in the collection wins (front = the user's first game); otherwise newest first.
  const ordered = useMemo(() => (keepOrder ? games : artOrder(games)), [games, keepOrder]);
  const total = ordered.length;
  const index = useArtCycle(total, cycleMs, ordered[0] ? ordered[0].id : "", held);
  const at = offset => (total ? ordered[(index + offset) % total] : null);
  const size = formatBytes(bytes === undefined ? games.reduce((sum, game) => sum + (game.sizeBytes || 0), 0) : bytes);
  const layer = (game, cls) => {
    const src = artOf(game);
    let content = null;
    if (src) content = <ArtCross src={src} />;
    else if (cls === "l0") content = <span className="bstk-blank">{game ? game.name.slice(0, 1) : ""}</span>;
    return (
      <span className={`bstk-layer ${cls}`} key={cls}>
        {content}
      </span>
    );
  };
  return (
    <button
      type="button"
      className={"bstk" + (expanded ? " is-expanded" : "")}
      data-testid={testId}
      aria-expanded={expanded}
      aria-keyshortcuts="Enter"
      onClick={onExpand}
      onContextMenu={event => {
        if (!onOpen) return;
        event.preventDefault();
        event.stopPropagation();
        onOpen();
      }}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      {...(drag || {})}
      onKeyDown={event => {
        if (event.key === "Enter" && !event.shiftKey && onOpen) {
          event.preventDefault();
          event.stopPropagation();
          onOpen();
          return;
        }
        if (drag && drag.onKeyDown) drag.onKeyDown(event);
      }}
    >
      <span className="bstk-deck" aria-hidden="true">
        {total > 2 ? layer(at(2), "l2") : null}
        {total > 1 ? layer(at(1), "l1") : null}
        {layer(at(0), "l0")}
      </span>
      <span className="bstk-info">
        <span className="bstk-title">
          {smart ? (
            <span className="bstk-spark" aria-hidden="true">
              <Sparkles size={14} />
            </span>
          ) : null}
          <span className="bstk-name">{title}</span>
        </span>
        <span className="bstk-meta">
          <LayoutGrid size={12} aria-hidden="true" />
          <span>
            {games.length} game{games.length === 1 ? "" : "s"}
          </span>
          {size ? (
            <>
              <i className="bstk-sep" aria-hidden="true" />
              <HardDrive size={12} aria-hidden="true" />
              <span>{size}</span>
            </>
          ) : null}
        </span>
        {rules ? <span className="bstk-rules">{rules}</span> : null}
      </span>
      {newCount > 0 ? (
        <span className="bstk-fresh" data-testid={`${testId || "hub-card"}-new`}>
          {newCount} new
        </span>
      ) : null}
      <span className="bstk-open" aria-hidden="true">
        Games <ArrowRight size={11} />
      </span>
    </button>
  );
}
