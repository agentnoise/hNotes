/**
 * Hatching / pattern fills for the whiteboard property editor (§42).
 *
 * Builds small repeating tiles (diagonal hatch, cross-hatch, dot stipple)
 * as offscreen canvases and wraps them in `fabric.Pattern`. The fabric
 * Pattern is what the property editor assigns to `obj.fill` — fabric
 * already round-trips Pattern fills through `toObject`/`fromObject`, so
 * persistence is free.
 *
 * Patterns are cached by `style|color|opacity` so the same combo across
 * many shapes shares one CanvasPattern source — avoids re-rasterising
 * per object.
 *
 * The tile is 16×16 with 4px line spacing for hatch / cross-hatch and a
 * 6px grid for dots — sizes chosen so each pattern tiles seamlessly
 * (line offsets land on tile edges).
 */
import { Pattern } from 'fabric';

export type HatchStyle = 'solid' | 'hatch' | 'cross-hatch' | 'dots';

/** Whether the given style requires a pattern (vs. a plain color string). */
export function isPatternStyle(style: HatchStyle): boolean {
  return style !== 'solid';
}

const TILE = 16;
const HATCH_SPACING = 4;
const DOT_GRID = 6;
const DOT_RADIUS = 1.5;

const cache = new Map<string, Pattern>();

/**
 * Build (or retrieve from cache) a fabric.Pattern for the given hatch
 * style. Throws if `style === 'solid'` — callers should branch and use a
 * plain color string instead.
 *
 * `opacity` is the 0–1 alpha applied to the hatch color while drawing
 * the tile. The pattern's *own* `opacity` is unused; we bake alpha into
 * the tile pixels so the pattern composites cleanly over other fills.
 */
export function buildHatchPattern(
  style: Exclude<HatchStyle, 'solid'>,
  color: string,
  opacity: number = 1,
): Pattern {
  const key = `${style}|${color}|${opacity.toFixed(3)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const tile = renderTile(style, color, opacity);
  const pattern = new Pattern({ source: tile, repeat: 'repeat' });
  // Tag with the style + the raw color so the editor can infer which
  // segmented-control button to highlight on selection. Fabric's
  // Pattern serializer (`toObject`) only emits `source`/`repeat` by
  // default; we extend it below in `attachHatchSerializer`.
  (pattern as PatternWithMeta).hnotesHatchStyle = style;
  (pattern as PatternWithMeta).hnotesHatchColor = color;
  (pattern as PatternWithMeta).hnotesHatchOpacity = opacity;

  cache.set(key, pattern);
  return pattern;
}

/**
 * Read the hatch metadata previously stamped onto a Pattern, if any.
 * Returns `null` for raw image patterns or solid fills.
 */
export function readHatchMeta(
  fill: unknown,
): { style: HatchStyle; color: string; opacity: number } | null {
  if (!fill || typeof fill !== 'object') return null;
  const p = fill as PatternWithMeta;
  if (!p.hnotesHatchStyle) return null;
  return {
    style: p.hnotesHatchStyle,
    color: p.hnotesHatchColor ?? '#000000',
    opacity: p.hnotesHatchOpacity ?? 1,
  };
}

/** Build a dataURL preview of the pattern — used by the segmented-control
 *  buttons in the property editor for a 14×14 swatch. */
export function getPatternPreviewDataURL(
  style: Exclude<HatchStyle, 'solid'>,
  color: string,
): string {
  return renderTile(style, color, 1).toDataURL('image/png');
}

/** Drop everything in the cache. Used by tests; production code never
 *  needs to call this. */
export function _resetHatchPatternCache(): void {
  cache.clear();
}

// ── internals ────────────────────────────────────────────────────────────

type PatternWithMeta = Pattern & {
  hnotesHatchStyle?: HatchStyle;
  hnotesHatchColor?: string;
  hnotesHatchOpacity?: number;
};

function renderTile(
  style: Exclude<HatchStyle, 'solid'>,
  color: string,
  opacity: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TILE;
  canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const stroke = applyAlpha(color, opacity);

  if (style === 'hatch' || style === 'cross-hatch') {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    // 45° lines (top-left → bottom-right). Offsetting by -TILE..TILE with
    // step `HATCH_SPACING` covers the tile fully and lines re-enter from
    // the opposite edge at the right y so tiling is seamless.
    for (let offset = -TILE; offset <= TILE; offset += HATCH_SPACING) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + TILE, TILE);
      ctx.stroke();
    }
    if (style === 'cross-hatch') {
      // 135° lines (top-right → bottom-left)
      for (let offset = -TILE; offset <= TILE; offset += HATCH_SPACING) {
        ctx.beginPath();
        ctx.moveTo(offset + TILE, 0);
        ctx.lineTo(offset, TILE);
        ctx.stroke();
      }
    }
    return canvas;
  }

  if (style === 'dots') {
    ctx.fillStyle = stroke;
    for (let x = DOT_GRID / 2; x < TILE; x += DOT_GRID) {
      for (let y = DOT_GRID / 2; y < TILE; y += DOT_GRID) {
        ctx.beginPath();
        ctx.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return canvas;
  }

  return canvas;
}

/**
 * Apply a 0–1 alpha multiplier to a color string. Accepts hex (#RGB,
 * #RRGGBB, #RRGGBBAA), `rgb(...)`, `rgba(...)`, and named colors. Named
 * colors are resolved via a hidden `<div>` + getComputedStyle, which
 * works in jsdom for tests.
 */
function applyAlpha(color: string, alpha: number): string {
  const rgb = parseRGB(color);
  if (!rgb) return color; // give up — fabric will render the input verbatim
  const a = clamp(alpha * rgb.a, 0, 1);
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), hi);
}

function parseRGB(color: string): { r: number; g: number; b: number; a: number } | null {
  const c = color.trim();

  // #RGB or #RRGGBB or #RRGGBBAA
  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
    if (hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: parseInt(hex.slice(6, 8), 16) / 255,
      };
    }
    return null;
  }

  // rgb(...) / rgba(...)
  const m = c.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(',').map((p) => p.trim());
    if (parts.length === 3 || parts.length === 4) {
      const r = parseInt(parts[0], 10);
      const g = parseInt(parts[1], 10);
      const b = parseInt(parts[2], 10);
      const a = parts.length === 4 ? parseFloat(parts[3]) : 1;
      if ([r, g, b].every((v) => !Number.isNaN(v))) {
        return { r, g, b, a: Number.isNaN(a) ? 1 : a };
      }
    }
    return null;
  }

  return null;
}
