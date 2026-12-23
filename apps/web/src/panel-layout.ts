export const COLLECTION_MIN_WIDTH = 420;
export const DETAIL_MIN_WIDTH = 320;
export const DESKTOP_PANELS_QUERY = "(min-width: 64rem)";
const DETAIL_WIDTH_KEY = "gh-stars:detail-width";
const MAX_SAVED_WIDTH = 10_000;
const WIDTH_PRECISION = 100;

export const defaultDetailWidth = (viewportWidth: number): number =>
  Math.min(448, Math.max(336, viewportWidth * 0.29));

export const compactPanelLayout = (detailOpen: boolean): Record<string, number> => ({
  "collection-panel": detailOpen ? 0 : 100,
  "detail-panel": detailOpen ? 100 : 0,
});

export function detailWidthFromLayout(layout: Record<string, number>, groupWidth: number, handleWidth: number): number | null {
  const percentage = layout["detail-panel"];
  const availableWidth = groupWidth - handleWidth;
  if (!Number.isFinite(percentage) || availableWidth <= 0) return null;
  return Math.round(percentage / 100 * availableWidth * WIDTH_PRECISION) / WIDTH_PRECISION;
}

export function readDetailWidth(storage: Pick<Storage, "getItem">): number | null {
  try {
    const value = Number(storage.getItem(DETAIL_WIDTH_KEY));
    return Number.isFinite(value) && value >= DETAIL_MIN_WIDTH && value <= MAX_SAVED_WIDTH ? value : null;
  } catch { return null; }
}

export function saveDetailWidth(storage: Pick<Storage, "setItem">, width: number): void {
  try { storage.setItem(DETAIL_WIDTH_KEY, String(width)); }
  catch { /* Storage may be unavailable; resizing remains usable for this page. */ }
}
