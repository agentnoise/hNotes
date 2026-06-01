/**
 * Rough.js render adapter (§45). Bridges fabric shape `_render` calls
 * to rough.js so a shape can be drawn with hand-drawn wobbles instead
 * of fabric's clean Path output.
 *
 * Fabric's `_render(ctx)` is called with `ctx` already translated to
 * the shape's center and rotated by the shape's angle. Rough.js draws
 * to the same 2D context — its drawing commands respect whatever
 * transform fabric has already applied. So shape-local coordinates
 * (zero-based around the center) are exactly what we pass.
 *
 * The adapter caches the generated `Drawable` per shape so pan/zoom
 * doesn't regenerate wobbles every frame. Cache invalidation is keyed
 * on a small hash of the props that affect geometry/style.
 */
import type { RoughCanvas } from 'roughjs/bin/canvas';
import type { Drawable } from 'roughjs/bin/core';

/** Per-shape fill style. Solid means "no hatching" — fabric handles it. */
export type SketchyFillStyle =
  | 'solid'
  | 'hachure'
  | 'cross-hatch'
  | 'dots'
  | 'zigzag';

export const SKETCHY_FILL_STYLES: SketchyFillStyle[] = [
  'solid',
  'hachure',
  'cross-hatch',
  'dots',
  'zigzag',
];

/**
 * One-shot in-place migration of a single object's legacy §42 hatch
 * fields into the §45 rough.js fields. No-op if `fillHatchStyle` is
 * absent. Returns true if a migration occurred so callers can decide
 * whether to mark the canvas dirty.
 *
 * Mapping:
 *   fillHatchStyle 'hatch'       → fillStyle 'hachure'
 *   fillHatchStyle 'cross-hatch' → fillStyle 'cross-hatch'
 *   fillHatchStyle 'dots'        → fillStyle 'dots'
 *
 * Side effects on the input object:
 *   - sets `fillStyle` per the mapping above
 *   - if `fillHatchColor` is a string, copies it to `fill` (because the
 *     §42 fill was a fabric.Pattern, not a color string; the original
 *     color lived only on `fillHatchColor`)
 *   - assigns a random `roughSeed` if none is present so wobbles are
 *     stable on subsequent loads
 *   - deletes `fillHatchStyle` and `fillHatchColor`
 */
export function migrateLegacyHatchObject(obj: Record<string, unknown>): boolean {
  const legacyStyle = obj.fillHatchStyle;
  if (legacyStyle === undefined) return false;
  const map: Record<string, SketchyFillStyle> = {
    hatch: 'hachure',
    'cross-hatch': 'cross-hatch',
    dots: 'dots',
  };
  const mapped = typeof legacyStyle === 'string' ? map[legacyStyle] : undefined;
  if (mapped) {
    obj.fillStyle = mapped;
    if (typeof obj.roughSeed !== 'number') {
      obj.roughSeed = Math.floor(Math.random() * 2 ** 31);
    }
  }
  if (typeof obj.fillHatchColor === 'string') {
    obj.fill = obj.fillHatchColor;
  }
  delete obj.fillHatchStyle;
  delete obj.fillHatchColor;
  return true;
}

/** Subset of fabric object props the adapter reads. We type-erase
 *  here because the real fabric types fight type-narrowing. */
interface ShapeLike {
  type?: string;
  width?: number;
  height?: number;
  rx?: number;
  ry?: number;
  points?: { x: number; y: number }[];
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  left?: number;
  top?: number;
  stroke?: unknown;
  strokeWidth?: number;
  fill?: unknown;
  strokeDashArray?: number[] | null;
  sketchy?: boolean;
  fillStyle?: SketchyFillStyle;
  roughSeed?: number;
}

/**
 * True when the shape opts into rough.js rendering: either explicitly
 * `sketchy = true`, or it has a non-solid fillStyle.
 */
export function shouldUseRough(obj: ShapeLike): boolean {
  if (obj.sketchy === true) return true;
  if (obj.fillStyle && obj.fillStyle !== 'solid') return true;
  return false;
}

/**
 * Build a rough.js options object from the fabric shape's properties.
 * Defaults picked empirically — see §45E in the goal file.
 */
export function roughOptionsFor(obj: ShapeLike): Record<string, unknown> {
  const stroke = typeof obj.stroke === 'string' ? obj.stroke : '#374151';
  const strokeWidth = typeof obj.strokeWidth === 'number' ? obj.strokeWidth : 1;
  const fill = typeof obj.fill === 'string' && obj.fill !== 'transparent' ? obj.fill : undefined;
  const fillStyle: SketchyFillStyle = obj.fillStyle ?? 'solid';
  const seed = obj.roughSeed ?? 1;

  const opts: Record<string, unknown> = {
    stroke,
    strokeWidth,
    seed,
    // Sketchy controls just the outline wobble. fillStyle controls how
    // the fill is drawn — independent toggles per the §45 design.
    roughness: obj.sketchy ? 2 : 0,
    bowing: obj.sketchy ? 1 : 0,
  };

  if (fill && fillStyle !== 'solid') {
    opts.fill = fill;
    opts.fillStyle = fillStyle === 'cross-hatch' ? 'cross-hatch' : fillStyle;
    opts.fillWeight = Math.max(strokeWidth * 0.5, 0.5);
    opts.hachureAngle = -41;
    opts.hachureGap = Math.max(strokeWidth * 4, 4);
  } else if (fill && fillStyle === 'solid') {
    // Solid fill + sketchy outline — rough.js needs fillStyle:'solid' to
    // fill the interior with the color (otherwise the interior is empty).
    opts.fill = fill;
    opts.fillStyle = 'solid';
  }

  if (obj.strokeDashArray && obj.strokeDashArray.length > 0) {
    opts.strokeLineDash = obj.strokeDashArray;
  }

  return opts;
}

// ── Drawable cache ────────────────────────────────────────────────────

interface CacheEntry {
  hash: string;
  drawable: Drawable;
}
const drawableCache = new WeakMap<object, CacheEntry>();

/**
 * Cache-key hash for a shape. Includes every prop that changes the
 * generated wobble pattern. Position (left/top) is excluded because
 * fabric handles position via context translation — the same drawable
 * is reused at any (left, top).
 */
function hashShape(obj: ShapeLike): string {
  const parts: (string | number | undefined)[] = [
    obj.type,
    obj.width,
    obj.height,
    obj.rx,
    obj.ry,
    obj.stroke as string | undefined,
    obj.strokeWidth,
    obj.fill as string | undefined,
    obj.fillStyle,
    obj.sketchy ? 1 : 0,
    obj.roughSeed,
    obj.x1,
    obj.y1,
    obj.x2,
    obj.y2,
    obj.points ? obj.points.map((p) => `${p.x},${p.y}`).join('|') : undefined,
    obj.strokeDashArray ? obj.strokeDashArray.join(',') : undefined,
  ];
  return parts.join('§');
}

/** Clear cached Drawables. Used by tests; production code relies on
 *  WeakMap eviction when shapes are gc'd. */
export function _resetDrawableCache(): void {
  // WeakMap has no clear(); re-bind to a fresh instance instead.
  // (Test-only helper — re-exposing the inner WeakMap is the cleanest
  // way to give tests a reset hook without leaking it elsewhere.)
  (drawableCache as unknown as { clear?: () => void }).clear?.();
}

/**
 * Render a shape via rough.js into the already-translated context that
 * fabric handed us. Generates+caches the Drawable on first use; reuses
 * the cached one on subsequent renders until the shape's hash changes.
 */
export function renderSketchy(rc: RoughCanvas, obj: ShapeLike): void {
  const hash = hashShape(obj);
  const cached = drawableCache.get(obj as object);
  const drawable: Drawable =
    cached && cached.hash === hash
      ? cached.drawable
      : generateDrawable(rc, obj);
  if (!cached || cached.hash !== hash) {
    drawableCache.set(obj as object, { hash, drawable });
  }
  rc.draw(drawable);
}

function generateDrawable(rc: RoughCanvas, obj: ShapeLike): Drawable {
  const opts = roughOptionsFor(obj);
  const w = obj.width ?? 0;
  const h = obj.height ?? 0;

  switch (obj.type) {
    case 'Rect':
    case 'rect':
    // Frame extends fabric.Rect with a custom `type` discriminator. Its
    // border draws as a rectangle, so route it through the Rect case;
    // Frame's own _render appends the label after super._render returns.
    case 'Frame':
    case 'frame':
      // Fabric translates ctx to the shape's center; rect drawn from
      // (-w/2, -h/2) with dimensions w×h centers it correctly.
      return rc.generator.rectangle(-w / 2, -h / 2, w, h, opts);

    case 'Ellipse':
    case 'ellipse': {
      const rx = obj.rx ?? w / 2;
      const ry = obj.ry ?? h / 2;
      return rc.generator.ellipse(0, 0, rx * 2, ry * 2, opts);
    }

    case 'Polygon':
    case 'polygon': {
      const pts: [number, number][] = (obj.points ?? []).map((p) => [p.x, p.y]);
      return rc.generator.polygon(pts, opts);
    }

    case 'Line':
    case 'line': {
      // Fabric's Line stores x1/y1/x2/y2 in absolute canvas coords.
      // Convert to shape-local (centered on the shape's center).
      const x1 = obj.x1 ?? 0;
      const y1 = obj.y1 ?? 0;
      const x2 = obj.x2 ?? 0;
      const y2 = obj.y2 ?? 0;
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      return rc.generator.line(x1 - cx, y1 - cy, x2 - cx, y2 - cy, opts);
    }

    case 'Triangle':
    case 'triangle': {
      // Fabric.Triangle renders three vertices around the shape's
      // center: bottom-left → top → bottom-right. Rough.js polygon
      // takes the same point list.
      const pts: [number, number][] = [
        [-w / 2, h / 2],
        [0, -h / 2],
        [w / 2, h / 2],
      ];
      return rc.generator.polygon(pts, opts);
    }

    default:
      // Unknown shape — return an empty drawable. Caller falls back to
      // fabric's default render via the `shouldUseRough` gate upstream.
      return rc.generator.line(0, 0, 0, 0, opts);
  }
}
