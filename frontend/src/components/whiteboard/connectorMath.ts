/**
 * §64 Whiteboard Connectors — pure geometry.
 *
 * A connector links two objects and is re-routed from their current bounding
 * rects (never stored as absolute coords). v1 uses straight lines with an
 * auto nearest-edge anchor: the line runs center-to-center, clipped to each
 * object's border, with an arrowhead at the `to` end.
 *
 * All coordinates are in the fabric scene plane (pre-viewport).
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

/** Center of a rect. */
export function rectCenter(r: Rect): Point {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * The point where the segment from the rect's center toward `target` crosses
 * the rect's border. Used to anchor a connector on the edge facing the other
 * object. Returns the center if `target` coincides with it.
 */
export function borderPoint(r: Rect, target: Point): Point {
  const c = rectCenter(r);
  const dx = target.x - c.x;
  const dy = target.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const halfW = r.width / 2;
  const halfH = r.height / 2;
  const tx = dx !== 0 ? halfW / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? halfH / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/**
 * Straight connector endpoints between two rects (nearest-edge auto-anchor):
 * `p1` on `a`'s border facing `b`, `p2` on `b`'s border facing `a`.
 */
export function connectorEndpoints(a: Rect, b: Rect): { p1: Point; p2: Point } {
  const ca = rectCenter(a);
  const cb = rectCenter(b);
  return { p1: borderPoint(a, cb), p2: borderPoint(b, ca) };
}

/** Half-angle (radians) of the arrowhead barbs. */
export const ARROW_SPREAD = Math.PI / 7;

/**
 * The two barb points of an arrowhead whose tip is at `tip`, opening back
 * toward `from`. `size` is the barb length; `spread` the half-angle (radians).
 */
export function arrowHead(
  tip: Point,
  from: Point,
  size = 11,
  spread = ARROW_SPREAD,
): [Point, Point] {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  return [
    { x: tip.x - size * Math.cos(angle - spread), y: tip.y - size * Math.sin(angle - spread) },
    { x: tip.x - size * Math.cos(angle + spread), y: tip.y - size * Math.sin(angle + spread) },
  ];
}

/**
 * Where the shaft should stop so it doesn't poke through the arrowhead: the
 * point on the tip→from axis level with the arrowhead's base (its barbs'
 * projection onto the axis, `size·cos(spread)` back from the tip).
 */
export function arrowBase(
  tip: Point,
  from: Point,
  size = 11,
  spread = ARROW_SPREAD,
): Point {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const back = size * Math.cos(spread);
  return { x: tip.x - back * Math.cos(angle), y: tip.y - back * Math.sin(angle) };
}

/** Midpoint of two points (label anchor). */
export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
