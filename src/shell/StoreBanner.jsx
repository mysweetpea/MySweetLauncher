import { ArrowRight, HardDrive, LayoutGrid } from "lucide-react";
import { storeMarkOf } from "./customStores.mjs";
import { StoreLogo } from "./wizardIcons.jsx";
import { formatBytes } from "./smartCollections.mjs";

/**
 * A Store collection as a brand banner: the store's official logo (Simple Icons path, same logo the
 * add-game wizard uses) over a wash tinted in its brand colour, so a store never borrows a game's art.
 */
export default function StoreBanner({ title, games = [], bytes, installedCount, onOpen, testId, newCount = 0, drag, expanded = false, onExpand }) {
  // a user-defined store keeps its own artwork; built-in names always resolve to their own logo
  const { id, image } = storeMarkOf(title);
  const imgClass = image ? " is-img" : "";
  const size = formatBytes(bytes === undefined ? games.reduce((sum, game) => sum + (game.sizeBytes || 0), 0) : bytes);
  const label =
    installedCount !== undefined && installedCount !== games.length
      ? `${installedCount} installed · ${games.length} owned`
      : `${games.length} game${games.length === 1 ? "" : "s"}`;
  return (
    <button
      type="button"
      className={"bstb" + (expanded ? " is-expanded" : "")}
      data-store={id}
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
      <span className="bstb-wash" aria-hidden="true" />
      <StoreLogo id={id} image={image} size={132} className={"bstb-watermark" + imgClass} />
      <span className="bstb-mark" aria-hidden="true">
        <StoreLogo id={id} image={image} size={46} className={"bstb-logo" + imgClass} />
      </span>
      <span className="bstb-info">
        <span className="bstb-name">{title}</span>
        <span className="bstb-meta" title={size ? `${label} · ${size}` : label}>
          <span className="bstb-meta-item">
            <LayoutGrid size={12} aria-hidden="true" />
            <span>{label}</span>
          </span>
          {size ? (
            <span className="bstb-meta-item">
              <HardDrive size={12} aria-hidden="true" />
              <span>{size}</span>
            </span>
          ) : null}
        </span>
      </span>
      {newCount > 0 ? (
        <span className="bstb-fresh" data-testid={`${testId || "hub-card"}-new`}>
          {newCount} new
        </span>
      ) : null}
      <span className="bstb-open" aria-hidden="true">
        Games <ArrowRight size={11} />
      </span>
    </button>
  );
}
