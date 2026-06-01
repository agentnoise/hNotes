/**
 * Monkey-patches fabric shape `_render` methods so a shape with
 * `sketchy: true` or a non-solid `fillStyle` renders through rough.js
 * instead of fabric's default Path output.
 *
 * Why monkey-patch instead of subclass: every fabric `_render` call
 * goes through the prototype chain, and the existing `applyTool` /
 * `loadFromJSON` paths construct plain `Rect` / `Ellipse` / `Polygon`
 * / `Line` instances. Wrapping the prototype means we don't have to
 * register new types with fabric's class registry, change the
 * serialization format, or thread custom subclasses through every
 * construction site.
 *
 * Idempotency: `installRoughPatch()` is safe to call multiple times.
 * A sentinel flag on each prototype prevents double-wrapping (which
 * would call the original render twice via the original-reference).
 */
import { Rect, Ellipse, Polygon, Line, Triangle } from 'fabric';
import { renderSketchy, shouldUseRough } from './roughRender';
import type { RoughCanvas } from 'roughjs/bin/canvas';

const SENTINEL = '__hnotesRoughPatched';

/**
 * Install the prototype patches. Idempotent — calling more than once
 * is a no-op after the first call.
 */
export function installRoughPatch(): void {
  patchShapeClass(Rect.prototype);
  patchShapeClass(Ellipse.prototype);
  patchShapeClass(Polygon.prototype);
  patchShapeClass(Line.prototype);
  // Triangle is used for the arrow's head. Without this patch the
  // arrowhead stays clean while the shaft (Line) goes sketchy.
  patchShapeClass(Triangle.prototype);
}

function patchShapeClass(proto: object): void {
  const sentinelOwner = proto as Record<string, unknown>;
  if (sentinelOwner[SENTINEL]) return;
  sentinelOwner[SENTINEL] = true;

  // Capture the original _render so we can fall through to fabric's
  // default rendering for shapes that don't opt into rough.js.
  const originalRender = (
    proto as unknown as { _render: (ctx: CanvasRenderingContext2D) => void }
  )._render;

  (
    proto as unknown as { _render: (ctx: CanvasRenderingContext2D) => void }
  )._render = function patchedRender(this: object, ctx: CanvasRenderingContext2D) {
    if (!shouldUseRough(this as Parameters<typeof shouldUseRough>[0])) {
      return originalRender.call(this, ctx);
    }
    // Reach the RoughCanvas via the fabric Canvas that owns this shape.
    // Stashed during WhiteboardEditor's onMount as `__roughCanvas`.
    const fabricCanvas = (this as { canvas?: { __roughCanvas?: RoughCanvas } }).canvas;
    const rc = fabricCanvas?.__roughCanvas;
    if (!rc) {
      return originalRender.call(this, ctx);
    }
    renderSketchy(rc, this as Parameters<typeof renderSketchy>[1]);
  };
}
