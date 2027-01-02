/** Shared ranges for the two independent library zoom controls. */
export const COVER_ZOOM = { min: 72, max: 360, step: 4, fallback: 112 };
export const HUB_ZOOM = { min: 200, max: 640, step: 4, fallback: 280 };
export const RECOMP_ZOOM = { min: 72, max: 200, step: 4, fallback: 112 };
/** Collection tile track width / column gap (kept in sync with .hub-tiles via inline CSS vars). */
export const COVER_TILE_SCALE = 1.25;
export const COVER_TILE_GAP = 14;
/** Pre-filtered cover widths served by msp-artwork://...?w= so tile images downscale ~1.4× in browser. */
export const COVER_VARIANT_WIDTHS = [240, 360, 480, 640, 960, 1280, 1800];

/** Smallest preset variant width that keeps browser downscaling mild (~1.4×) for a tile at `zoom` and `dpr`. */
export function coverVariantWidth(zoom, dpr = 1) {
  const track = (Number(zoom) || COVER_ZOOM.fallback) * COVER_TILE_SCALE;
  const target = track * (Number(dpr) || 1) * 1.4;
  return COVER_VARIANT_WIDTHS.find(w => w >= target) || COVER_VARIANT_WIDTHS[COVER_VARIANT_WIDTHS.length - 1];
}

export function clampZoom(value, range) {
  if (typeof value !== "number" && typeof value !== "string") return range.fallback;
  const trimmed = typeof value === "string" ? value.trim() : value;
  if (trimmed === "") return range.fallback;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) return range.fallback;
  const snapped = range.min + Math.round((numeric - range.min) / range.step) * range.step;
  return Math.min(range.max, Math.max(range.min, snapped));
}
