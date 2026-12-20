// The arithmetic behind pinch to zoom: a view is an offset and a scale, with
// the photo drawn at its fitted size from the top left and then scaled. The
// point under the fingers stays put as the scale changes, and the photo is
// never moved off the screen's edges.

export type View = { x: number; y: number; scale: number };
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
/** How far a double tap zooms in. */
export const TAP_SCALE = 3;

export const FIT: View = { x: 0, y: 0, scale: 1 };

/** Keeps the scale in range and the photo covering what it can of the screen. */
export function clampView(view: View, size: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale));
  const minX = size.width - size.width * scale;
  const minY = size.height - size.height * scale;
  return {
    scale,
    x: Math.min(0, Math.max(minX, view.x)),
    y: Math.min(0, Math.max(minY, view.y)),
  };
}

/** Zooms to `scale`, keeping `point` (on the screen) over the same spot of the photo. */
export function zoomTo(view: View, scale: number, point: Point, size: Size): View {
  const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  const cx = (point.x - view.x) / view.scale;
  const cy = (point.y - view.y) / view.scale;
  return clampView({ scale: next, x: point.x - cx * next, y: point.y - cy * next }, size);
}

/** Moves the photo by a finger's drag. */
export function panBy(view: View, dx: number, dy: number, size: Size): View {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, size);
}

/** A double tap: zoom in on the spot, or back out to fit if already zoomed. */
export function toggleZoom(view: View, point: Point, size: Size): View {
  return view.scale > 1.01 ? FIT : zoomTo(view, TAP_SCALE, point, size);
}

export function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function middle(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
