import test from "node:test";
import assert from "node:assert/strict";
import { GRID_OVERSCAN_ROWS, inlineTrayPlacement, tileColumns, tileWindow } from "../src/shell/tileWindow.mjs";

const PITCH = 422;
const ROW_GAP = 20;
const COLUMNS = 7;
const COUNT = 629;

test("tileColumns: auto-fill maths follows the CSS grid", () => {
  assert.equal(tileColumns(1895, 230, 14), 7);
  assert.equal(tileColumns(1421, 230, 14), 5);
  assert.equal(tileColumns(200, 230, 14), 1);
  assert.equal(tileColumns(0, 230, 14), 1);
});

test("tileWindow: a small grid renders whole, a big one only the rows around the viewport", () => {
  const small = tileWindow({ count: 10, columns: COLUMNS, pitch: PITCH, rowGap: ROW_GAP, gridTop: 200, scrollTop: 0, viewport: 900 });
  assert.equal(small.start, 0);
  assert.equal(small.end, 10);
  assert.equal(small.padTop, 0);
  assert.equal(small.padBottom, 0);

  const top = tileWindow({ count: COUNT, columns: COLUMNS, pitch: PITCH, rowGap: ROW_GAP, gridTop: 200, scrollTop: 0, viewport: 900 });
  assert.equal(top.start, 0, "top of the list starts at the first tile");
  assert.equal(top.padTop, 0);
  const visibleRows = Math.ceil((900 - 200) / PITCH); // the grid starts 200 px down the scroller
  assert.equal(top.end, (visibleRows + GRID_OVERSCAN_ROWS) * COLUMNS, "viewport rows + overscan");
  assert.ok(top.end < 100, "only a slice of 629 tiles is rendered");
  assert.equal(top.start % COLUMNS, 0, "slices start on a row boundary");

  const mid = tileWindow({ count: COUNT, columns: COLUMNS, pitch: PITCH, rowGap: ROW_GAP, gridTop: 200, scrollTop: 10000, viewport: 900 });
  assert.ok(mid.start > 0);
  assert.ok(mid.start % COLUMNS === 0);
  assert.ok(mid.end - mid.start <= (visibleRows + 1 + 2 * GRID_OVERSCAN_ROWS) * COLUMNS, "window is bounded");
  assert.ok(mid.end < COUNT, "not at the end yet");

  const bottom = tileWindow({ count: COUNT, columns: COLUMNS, pitch: PITCH, rowGap: ROW_GAP, gridTop: 200, scrollTop: 38000, viewport: 900 });
  assert.equal(bottom.end, COUNT, "clamped to the last tile");
  assert.equal(bottom.padBottom, 0);
});

test("tileWindow: padding preserves the full scroll height", () => {
  const totalRows = Math.ceil(COUNT / COLUMNS);
  for (const scrollTop of [0, 5000, 12345, 30000, 38000]) {
    const win = tileWindow({ count: COUNT, columns: COLUMNS, pitch: PITCH, rowGap: ROW_GAP, gridTop: 200, scrollTop, viewport: 900 });
    const rowsRendered = Math.ceil((win.end - win.start) / COLUMNS);
    const height = win.padTop + (rowsRendered ? rowsRendered * PITCH - ROW_GAP : 0) + win.padBottom;
    assert.equal(height, totalRows * PITCH - ROW_GAP, "rendered rows + padding == full grid height");
  }
});

test("tileWindow: empty list and clamped scrolls stay sane", () => {
  assert.deepEqual(tileWindow({ count: 0, columns: 7, pitch: PITCH, rowGap: ROW_GAP, gridTop: 0, scrollTop: 0, viewport: 500 }).end, 0);
  const past = tileWindow({ count: 20, columns: 7, pitch: PITCH, rowGap: ROW_GAP, gridTop: 0, scrollTop: 99999, viewport: 500 });
  assert.equal(past.end, 20);
  assert.ok(past.start <= 20);
  const above = tileWindow({ count: 20, columns: 7, pitch: PITCH, rowGap: ROW_GAP, gridTop: 500, scrollTop: 0, viewport: 500 });
  assert.equal(above.start, 0, "grid below the viewport still starts at tile 0");
});

test("tileWindow: a fully skipped grid keeps the exact height of a rendered one", () => {
  // grid scrolled past: 1 rendered row = PITCH - ROW_GAP; skipped must be the same height
  const rendered = tileWindow({ count: 5, columns: 7, pitch: PITCH, rowGap: ROW_GAP, gridTop: 0, scrollTop: 0, viewport: 500 });
  assert.equal(rendered.end, 5);
  const skipped = tileWindow({ count: 5, columns: 7, pitch: PITCH, rowGap: ROW_GAP, gridTop: 0, scrollTop: 5000, viewport: 500 });
  assert.equal(skipped.start, skipped.end, "nothing rendered when far above the viewport");
  const renderedH = rendered.padTop + (PITCH - ROW_GAP) + rendered.padBottom;
  const skippedH = skipped.padTop + skipped.padBottom;
  assert.equal(skippedH, renderedH, "a skipped grid is not one row gap taller than a rendered one");
  assert.ok(skipped.padTop >= 0 && skipped.padBottom >= 0);
});


test("inlineTrayPlacement: fits under card, snaps left on overflow, stays near a far-right card", () => {
  const fitting = inlineTrayPlacement({ offset: 298, panelWidth: 490, gridWidth: 1357, track: 280 });
  assert.deepEqual(fitting, { marginLeft: 298, caret: 140 });
  // wide tray in a 3-column row: left-align removes the left gap, caret stays on Simulation
  const leftSnap = inlineTrayPlacement({ offset: 716, panelWidth: 1072, gridWidth: 1357, track: 340 });
  assert.equal(leftSnap.marginLeft, 0);
  assert.equal(leftSnap.caret, 886);
  // left-aligned tray still overlaps a mid-row card: snaps left, caret clamps inside
  const clamped = inlineTrayPlacement({ offset: 896, panelWidth: 952, gridWidth: 1831, track: 276 });
  assert.equal(clamped.marginLeft, 0);
  assert.equal(clamped.caret, 926);
  // far-right card does not overlap a left-aligned tray: stay under the card
  const farRight = inlineTrayPlacement({ offset: 1470, panelWidth: 400, gridWidth: 1831, track: 276 });
  assert.equal(farRight.marginLeft, 1431);
  assert.equal(farRight.caret, 177);
});
