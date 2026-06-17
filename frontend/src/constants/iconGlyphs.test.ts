import { describe, expect, it } from 'vitest';
import { ICON_COLORS, ICON_GLYPH_NAMES, isIconColor, isIconGlyph } from './iconGlyphs';

describe('iconGlyphs allow-list', () => {
  it('isIconGlyph guards against non-allow-listed strings', () => {
    expect(isIconGlyph('folder')).toBe(true);
    expect(isIconGlyph('definitely-not-a-glyph')).toBe(false);
    expect(isIconGlyph(42)).toBe(false);
    expect(isIconGlyph(null)).toBe(false);
  });

  it('isIconColor guards against non-allow-listed colors', () => {
    for (const color of ICON_COLORS) {
      expect(isIconColor(color)).toBe(true);
    }
    expect(isIconColor('mauve')).toBe(false);
    expect(isIconColor(null)).toBe(false);
  });

  it('has at least the six required color names', () => {
    expect(ICON_COLORS).toEqual(['violet', 'blue', 'green', 'amber', 'pink', 'neutral']);
  });

  it('has 16–24 curated glyphs (spec window)', () => {
    expect(ICON_GLYPH_NAMES.length).toBeGreaterThanOrEqual(16);
    expect(ICON_GLYPH_NAMES.length).toBeLessThanOrEqual(24);
  });
});
