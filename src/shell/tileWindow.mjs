/**
 * Windowed tile grid maths (pure — the hook in LibraryHub.jsx feeds it DOM measurements).
 * The .hub-tiles grid is a fixed-track `repeat(auto-fill, …)` grid, so rows are uniform: given the
 * column count and the row pitch we can render only the rows around the viewport and keep the
 * scroll height exact with padding.
 */

/** Extra rows rendered above and below the viewport (arrow keys then always find a neighbour). */
export const GRID_OVERSCAN_ROWS = 2;

/** Columns the CSS auto-fill grid lays out for a given content width. */
/** Caption block under a 2:3 cover: name 9+31 + sub 3+16 + meta 6+17. Keep in step with the
 * contain-intrinsic-block-size in shell.css (.hub-tiles .pnl-tile). */
export const TILE_CAPTION_HEIGHT = 82;
/** Inline tray caption: the genre subline is hidden and the meta row stays reserved (visibility
 * hidden when empty), so name 9+31 + meta 6+17 = 63. Keep in step with the inline intrinsic-size rule. */
export const INLINE_TILE_CAPTION_HEIGHT = 63;

export function tileColumns(width, track, colGap) {
  if (!(width > 0) || !(track > 0)) return 1;
  return Math.max(1, Math.floor((width + colGap) / (track + colGap)));
}

/**
 * Slice of `count` tiles to render for a scroller at `scrollTop` with a viewport `viewport` px
 * tall, where the grid starts `gridTop` px down the scroller's content and rows are `pitch` px
 * apart. Padding above/below the slice keeps totalRows * pitch - rowGap of scroll height.
 */
export function tileWindow({ count, columns, pitch, rowGap = 0, gridTop, scrollTop, viewport }) {
  const cols = Math.max(1, columns);
  const total = Math.max(0, count);
  if (!total) return { start: 0, end: 0, padTop: 0, padBottom: 0, rows: 0 };
  const totalRows = Math.ceil(total / cols);
  const first = Math.floor((scrollTop - gridTop) / pitch) - GRID_OVERSCAN_ROWS;
  const last = Math.ceil((scrollTop - gridTop + Math.max(0, viewport)) / pitch) + GRID_OVERSCAN_ROWS;
  const startRow = Math.max(0, Math.min(totalRows, first));
  const endRow = Math.max(startRow, Math.min(totalRows, last));
  const out = {
    start: Math.min(total, startRow * cols),
    end: Math.min(total, endRow * cols),
    padTop: Math.round(startRow * pitch),
    padBottom: Math.round((totalRows - endRow) * pitch),
    rows: totalRows,
  };
  // Rows are `pitch` apart but the grid ends at the last row's bottom (no trailing gap). With no
  // rendered rows that trailing gap must come off the padding, or a skipped grid is rowGap taller
  // than the rendered one and everything below it (and the scroll height) shifts.
  if (endRow === startRow && totalRows > 0) {
    if (out.padBottom > 0) out.padBottom -= rowGap;
    else out.padTop -= rowGap;
  }
  return out;
}


/**
 * Horizontal placement of the inline collection tray: sit directly under its card, but when that
 * would overflow the grid, snap to the grid's left edge (no orphan gap under the left cards) and
 * keep the caret pointing at the source card's centre, clamped inside the tray.
 */
export function inlineTrayPlacement({ offset, panelWidth, gridWidth, track, caretInset = 26 }) {
  let marginLeft;
  if (offset + panelWidth <= gridWidth + 0.5) {
    marginLeft = Math.max(0, offset);
  } else if (offset >= panelWidth) {
    // left-aligned would not even reach the card; stay under it instead
    marginLeft = Math.max(0, gridWidth - panelWidth);
  } else {
    // snap left so the row has no orphan gap on the left
    marginLeft = 0;
  }
  const caret = Math.max(caretInset, Math.min(panelWidth - caretInset, offset + track / 2 - marginLeft));
  return { marginLeft, caret };
}
