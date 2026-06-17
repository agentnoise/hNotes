/**
 * Curated Lucide glyph allow-list for the tile+glyph icon system (§11 redesign).
 *
 * The picker only offers these names. Anything else (frontend or backend)
 * must be rejected.
 *
 * Pure-data file — no Svelte component imports here so vitest can consume it
 * without going through the svelte transform pipeline. Component bindings
 * live in `iconGlyphComponents.ts`.
 */

/** Allow-listed glyph names. Append-only; renames are breaking changes for persisted data. */
export const ICON_GLYPH_NAMES = [
  'folder',
  'folder-open',
  'file',
  'file-text',
  'image',
  'book',
  'target',
  'gem',
  'home',
  'wrench',
  'lamp-desk',
  'archive',
  'trash-2',
  'bookmark',
  'pin',
  'star',
  'tag',
  'list-checks',
  'calendar-days',
  'database',
  'git-fork',
  'palette',
] as const;

export type IconGlyph = (typeof ICON_GLYPH_NAMES)[number];

/** Type guard for runtime validation (API responses, picker input). */
export function isIconGlyph(value: unknown): value is IconGlyph {
  return typeof value === 'string' && (ICON_GLYPH_NAMES as readonly string[]).includes(value);
}

/** The six accent colors plus 'neutral'. `null` means uncustomized. */
export const ICON_COLORS = ['violet', 'blue', 'green', 'amber', 'pink', 'neutral'] as const;
export type IconColor = (typeof ICON_COLORS)[number];

export function isIconColor(value: unknown): value is IconColor {
  return typeof value === 'string' && (ICON_COLORS as readonly string[]).includes(value);
}

/**
 * Per-object icon metadata. Persisted on note/folder records.
 * `null` color = no chip (file leaf); `null` glyph = use type default.
 */
export interface IconMeta {
  color: IconColor | null;
  glyph: IconGlyph | null;
}
