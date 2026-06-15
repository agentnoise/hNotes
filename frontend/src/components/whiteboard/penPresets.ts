/**
 * Pen type definitions and per-type tuning, shared by the toolbar UI
 * (WhiteboardPropertyBar) and the brush implementation
 * (brushes/FreehandBrush). Single source of truth — when a new pen
 * type is added or a default changes, edit only this file.
 *
 * Tunings come from the §47 plan and should be revisited once Phase 2
 * lands real pressure data (some fields like `simulatePressure` flip
 * automatically when a stylus is detected).
 */
import type { StrokeOptions } from 'perfect-freehand';

export type PenType = 'pen' | 'pencil' | 'marker' | 'highlighter' | 'brush';

export const PEN_TYPES: readonly PenType[] = [
  'pen',
  'pencil',
  'marker',
  'highlighter',
  'brush',
] as const;

export type SizePreset = 'xs' | 's' | 'm' | 'l' | 'xl';

export const SIZE_PRESETS: readonly SizePreset[] = ['xs', 's', 'm', 'l', 'xl'] as const;

export interface PenPreset {
  /** Display label for toolbar buttons. */
  label: string;
  /** Brief tooltip / aria-label fragment. */
  description: string;
  /** Pixel width mapped to each size preset chip. Per pen-type so
   *  Marker's "Small" is bigger than Pen's "Small". */
  sizes: Record<SizePreset, number>;
  /** Default size when this pen type is first selected. */
  defaultSize: SizePreset;
  /** Fine-slider clamp, used by the toolbar's slider. */
  minWidth: number;
  maxWidth: number;
  /** Final stroke alpha (0-1). Highlighter uses partial alpha. */
  opacity: number;
  /** perfect-freehand stroke options. `size` is filled in per-stroke
   *  from the current width; the rest stays static per pen-type. */
  strokeOptions: Omit<StrokeOptions, 'size'>;
  /** Canvas globalCompositeOperation when rendering. Highlighter uses
   *  `multiply` so overlapping strokes deepen instead of stacking. */
  blendMode: GlobalCompositeOperation;
  /** §54 — default stroke color for this pen type. `null` means "use
   *  the theme ink color" (resolved at runtime so dark mode swaps
   *  with the theme). Highlighter ships yellow because nobody draws
   *  highlighter in black ink. */
  defaultColor: string | null;
}

export const PEN_PRESETS: Record<PenType, PenPreset> = {
  pen: {
    label: 'Pen',
    description: 'Smooth ballpoint — uniform-ish ink with slight endpoint taper.',
    sizes: { xs: 1, s: 2, m: 3, l: 5, xl: 8 },
    defaultSize: 'm',
    minWidth: 1,
    maxWidth: 12,
    opacity: 1,
    blendMode: 'source-over',
    defaultColor: null,
    strokeOptions: {
      thinning: 0.5,
      smoothing: 0.5,
      streamline: 0.5,
      simulatePressure: true,
      last: true,
      start: { taper: 0, cap: true },
      end: { taper: 0, cap: true },
    },
  },
  pencil: {
    label: 'Pencil',
    description: 'Lighter, softer — good for sketching.',
    sizes: { xs: 1, s: 2, m: 3, l: 4, xl: 6 },
    defaultSize: 's',
    minWidth: 1,
    maxWidth: 10,
    opacity: 0.85,
    blendMode: 'source-over',
    defaultColor: '#6b7280',
    strokeOptions: {
      thinning: 0.65,
      smoothing: 0.5,
      streamline: 0.45,
      simulatePressure: true,
      last: true,
      start: { taper: 4, cap: true },
      end: { taper: 4, cap: true },
    },
  },
  marker: {
    label: 'Marker',
    description: 'Wide, opaque — for emphasis and labels.',
    sizes: { xs: 4, s: 6, m: 9, l: 12, xl: 16 },
    defaultSize: 'm',
    minWidth: 3,
    maxWidth: 24,
    opacity: 1,
    blendMode: 'source-over',
    defaultColor: null,
    strokeOptions: {
      thinning: 0,
      smoothing: 0.5,
      streamline: 0.4,
      simulatePressure: false,
      last: true,
      start: { taper: 0, cap: true },
      end: { taper: 0, cap: true },
    },
  },
  highlighter: {
    label: 'Highlighter',
    description: 'Semi-transparent — overlapping strokes deepen via multiply blend.',
    sizes: { xs: 6, s: 10, m: 14, l: 18, xl: 24 },
    defaultSize: 'm',
    minWidth: 4,
    maxWidth: 36,
    opacity: 0.3,
    blendMode: 'multiply',
    defaultColor: '#fde047',
    strokeOptions: {
      thinning: 0,
      smoothing: 0.3,
      streamline: 0.3,
      simulatePressure: false,
      last: true,
      start: { taper: 0, cap: true },
      end: { taper: 0, cap: true },
    },
  },
  brush: {
    label: 'Brush',
    description: 'Strongly pressure-responsive — paint-like.',
    sizes: { xs: 2, s: 4, m: 8, l: 14, xl: 22 },
    defaultSize: 'm',
    minWidth: 1,
    maxWidth: 40,
    opacity: 1,
    blendMode: 'source-over',
    defaultColor: null,
    strokeOptions: {
      thinning: 0.8,
      smoothing: 0.6,
      streamline: 0.55,
      simulatePressure: true,
      last: true,
      start: { taper: 12, cap: true },
      end: { taper: 12, cap: true },
    },
  },
};

export function getPenPreset(type: PenType): PenPreset {
  return PEN_PRESETS[type];
}

export function sizeForPreset(type: PenType, preset: SizePreset): number {
  return PEN_PRESETS[type].sizes[preset];
}

export const DEFAULT_PEN_TYPE: PenType = 'pen';
