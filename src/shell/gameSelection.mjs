/** Geometry helpers for mouse drag-selection and arrow-key navigation over game tiles. */

export function rectFromPoints(x1, y1, x2, y2) {
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function rectsIntersect(a, b) {
  return Boolean(a && b) && a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

/** Ids of the tile rectangles touched by the marquee rectangle (edge contact counts). */
export function tilesInMarquee(tiles, rect) {
  return (tiles || []).filter(tile => rectsIntersect(tile, rect)).map(tile => tile.id);
}

/** Next tile in DOM (row-major) order for Left/Right/Home/End; Up/Down picks the nearest
 * horizontal center in the nearest row above/below. Returns the current id when no move exists. */
/**
 * Keyboard navigation over the full id list. The hub tile grid is windowed (only the rows around
 * the viewport exist in the DOM), so the keyboard walks the whole list and takes the column count
 * from the rendered row instead of reading tile rects. Stays put when there is no row that way.
 */
export function nextGridIndex(ids, currentId, key, columns) {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.length) return "";
  const cols = Math.max(1, columns || 1);
  const at = list.indexOf(currentId);
  if (key === "Home") return list[0];
  if (key === "End") return list[list.length - 1];
  if (key === "ArrowLeft") return list[at < 0 ? 0 : Math.max(0, at - 1)];
  if (key === "ArrowRight") return list[at < 0 ? 0 : Math.min(list.length - 1, at + 1)];
  if (at < 0) return list[0];
  if (key !== "ArrowUp" && key !== "ArrowDown") return currentId;
  const next = at + (key === "ArrowDown" ? cols : -cols);
  return next >= 0 && next < list.length ? list[next] : currentId;
}

/** Inclusive range between two ids in display order; falls back to the target id. */
export function rangeIds(ids, fromId, toId) {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.includes(toId)) return [];
  const a = list.indexOf(fromId);
  const b = list.indexOf(toId);
  if (a < 0) return [toId];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return list.slice(lo, hi + 1);
}
