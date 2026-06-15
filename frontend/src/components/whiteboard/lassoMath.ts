/**
 * Geometry helpers for the lasso selection tool.
 *
 * Kept as a pure module (no Fabric / Svelte imports) so the math is
 * easy to unit-test and reusable from any future selection surface.
 */

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Standard ray-casting point-in-polygon test. Treats the polygon as
 * implicitly closed (an edge from the last point back to the first is
 * added). Boundary points are reported as "inside" or "outside" with
 * an undefined preference — fine for our purposes since the lasso is
 * a free-form drag and exact-edge cases are vanishingly rare.
 *
 * Returns false for fewer-than-three-point polygons since you can't
 * enclose anything with a line segment.
 */
export function pointInPolygon(p: Point2D, polygon: readonly Point2D[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 0) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Filter a list of candidate objects (each with a center point) by
 * inclusion in the lasso polygon. Centers are deliberately preferred
 * over bbox-intersection because:
 *   - The user can lasso through a long stroke without picking it up
 *     unless they enclose its center; reduces accidental selection.
 *   - It's symmetric with how diagrams in this repo handle multi-
 *     select.
 *
 * The objects' `id` field is opaque — callers map back through it.
 */
export function selectByLasso<T extends { id: string; center: Point2D }>(
  candidates: readonly T[],
  polygon: readonly Point2D[],
): T[] {
  if (polygon.length < 3) return [];
  return candidates.filter((c) => pointInPolygon(c.center, polygon));
}
