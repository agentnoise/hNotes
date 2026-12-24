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
  // Core file/tree (22 — original curated set)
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
  // Extended set (30 — communication / system)
  'brain',
  'heart',
  'zap',
  'bug',
  'info',
  'search',
  'settings',
  'users',
  'lock',
  'key',
  'cloud',
  'download',
  'upload',
  'link',
  'mail',
  'message-square',
  'clock',
  'map',
  'compass',
  'rocket',
  'flask-conical',
  'code',
  'terminal',
  'music',
  'camera',
  'video',
  'phone',
  'wifi',
  'sun',
  'moon',
  // Productivity & workflow (24)
  'save',
  'copy',
  'clipboard',
  'share',
  'bell',
  'flag',
  'award',
  'trophy',
  'graduation-cap',
  'briefcase',
  'shopping-cart',
  'credit-card',
  'wallet',
  'gift',
  'coffee',
  'utensils',
  'plane',
  'car',
  'bike',
  'bus',
  'footprints',
  'activity',
  'dumbbell',
  'leaf',
  // Nature, shapes, media (24)
  'trees',
  'flower',
  'snowflake',
  'umbrella',
  'send',
  'inbox',
  'list',
  'folder-tree',
  'file-code',
  'file-clock',
  'file-cog',
  'file-search',
  'file-stack',
  'file-symlink',
  'hash',
  'at-sign',
  'circle',
  'square',
  'triangle',
  'hexagon',
  'package',
  'layers',
  'pen',
  'highlighter',
  // Almanac redesign (35 — §11 spec glyph set for editorial/canvas chrome).
  // Append-only: renames break persisted .icons.json data.
  'table',
  'share-2',
  'pen-tool',
  'pen-line',
  'plus',
  'calendar',
  'chevrons-up-down',
  'chevron-right',
  'chevron-down',
  'bold',
  'italic',
  'square-check-big',
  'quote',
  'feather',
  'scan',
  'check',
  'x',
  'columns-3',
  'mouse-pointer-2',
  'lasso',
  'pencil',
  'eraser',
  'diamond',
  'minus',
  'move-up-right',
  'type',
  'frame',
  'group',
  'undo-2',
  'redo-2',
  'zoom-in',
  'zoom-out',
  'arrow-up-right',
  'settings-2',
  'ruler',
] as const;

export type IconGlyph = (typeof ICON_GLYPH_NAMES)[number];

/**
 * Page size for the IconPicker glyph grid. The allow-list is paginated
 * (50 per page) so the popover stays compact even with 100+ glyphs.
 */
export const ICON_GLYPH_PAGE_SIZE = 50;

/** Total number of pages required to render {@link ICON_GLYPH_NAMES}. */
export const ICON_GLYPH_PAGE_COUNT = Math.ceil(ICON_GLYPH_NAMES.length / ICON_GLYPH_PAGE_SIZE);

/** Return the slice of glyph names for the given 0-based page index. */
export function glyphPage(page: number): readonly IconGlyph[] {
  const p = Math.max(0, Math.min(page, ICON_GLYPH_PAGE_COUNT - 1));
  const start = p * ICON_GLYPH_PAGE_SIZE;
  return ICON_GLYPH_NAMES.slice(start, start + ICON_GLYPH_PAGE_SIZE);
}

/**
 * Find the 0-based page that contains the given glyph, or 0 if the glyph
 * is null / not in the allow-list (so the picker opens on the first page
 * when nothing is selected).
 */
export function glyphPageOf(glyph: IconGlyph | null): number {
  if (glyph === null) return 0;
  const idx = (ICON_GLYPH_NAMES as readonly string[]).indexOf(glyph);
  if (idx < 0) return 0;
  return Math.floor(idx / ICON_GLYPH_PAGE_SIZE);
}

/** The glyphs that say something about a folder: what the Notebook layout
 *  offers for its tabs. The rest are buttons and arrows. */
export const FOLDER_GLYPHS = [
  'folder', 'inbox', 'home', 'calendar-days', 'book', 'bookmark', 'graduation-cap', 'pen-line',
  'feather', 'brain', 'star', 'heart', 'target', 'flag', 'award', 'trophy',
  'wrench', 'ruler', 'package', 'layers', 'lamp-desk', 'flask-conical', 'rocket', 'zap',
  'code', 'terminal', 'database', 'cloud', 'bug', 'briefcase', 'users', 'wallet',
  'shopping-cart', 'gift', 'coffee', 'utensils', 'dumbbell', 'activity', 'bike', 'footprints',
  'car', 'plane', 'map', 'compass', 'leaf', 'trees', 'flower', 'sun',
  'moon', 'snowflake', 'umbrella', 'music', 'camera', 'video', 'image', 'palette',
  'message-square', 'mail', 'clock', 'list-checks', 'copy', 'link', 'lock', 'archive',
] as const satisfies readonly IconGlyph[];

/** Type guard for runtime validation (API responses, picker input). */
export function isIconGlyph(value: unknown): value is IconGlyph {
  return typeof value === 'string' && (ICON_GLYPH_NAMES as readonly string[]).includes(value);
}

/** The six accent colors plus 'neutral'. `null` means uncustomized. */
export const ICON_COLORS = ['violet', 'blue', 'green', 'amber', 'pink', 'teal', 'indigo', 'plum', 'olive', 'neutral'] as const;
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
