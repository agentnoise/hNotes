import { describe, expect, it } from 'vitest';
import {
  ICON_COLORS,
  ICON_GLYPH_NAMES,
  ICON_GLYPH_PAGE_COUNT,
  ICON_GLYPH_PAGE_SIZE,
  glyphPage,
  glyphPageOf,
  isIconColor,
  isIconGlyph,
} from './iconGlyphs';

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

  it('keeps the first six, which stored icons use, and the four added later', () => {
    expect(ICON_COLORS).toEqual(['violet', 'blue', 'green', 'amber', 'pink', 'teal', 'indigo', 'plum', 'olive', 'neutral']);
  });

  it('has 16–200 curated glyphs (spec window)', () => {
    expect(ICON_GLYPH_NAMES.length).toBeGreaterThanOrEqual(16);
    expect(ICON_GLYPH_NAMES.length).toBeLessThanOrEqual(200);
  });
});

describe('glyph pagination', () => {
  it('exposes a 50-per-page page size', () => {
    expect(ICON_GLYPH_PAGE_SIZE).toBe(50);
  });

  it('page count = ceil(total / page size)', () => {
    expect(ICON_GLYPH_PAGE_COUNT).toBe(Math.ceil(ICON_GLYPH_NAMES.length / ICON_GLYPH_PAGE_SIZE));
    expect(ICON_GLYPH_PAGE_COUNT).toBeGreaterThanOrEqual(2);
  });

  it('glyphPage returns page-sized slices, last page may be short', () => {
    for (let p = 0; p < ICON_GLYPH_PAGE_COUNT; p++) {
      const slice = glyphPage(p);
      expect(slice.length).toBeLessThanOrEqual(ICON_GLYPH_PAGE_SIZE);
      if (p < ICON_GLYPH_PAGE_COUNT - 1) {
        expect(slice.length).toBe(ICON_GLYPH_PAGE_SIZE);
      }
    }
  });

  it('glyphPage clamps out-of-range pages into [0, pageCount-1]', () => {
    expect(glyphPage(-1)).toEqual(glyphPage(0));
    expect(glyphPage(999)).toEqual(glyphPage(ICON_GLYPH_PAGE_COUNT - 1));
  });

  it('glyphPageOf returns 0 for null / unknown glyphs', () => {
    expect(glyphPageOf(null)).toBe(0);
    expect(glyphPageOf('definitely-not-a-glyph' as never)).toBe(0);
  });

  it('glyphPageOf returns the page containing a known glyph', () => {
    const first = ICON_GLYPH_NAMES[0];
    const last = ICON_GLYPH_NAMES[ICON_GLYPH_NAMES.length - 1];
    expect(glyphPageOf(first)).toBe(0);
    expect(glyphPageOf(last)).toBe(ICON_GLYPH_PAGE_COUNT - 1);
    // A glyph at index 50 must land on page 1.
    const mid = ICON_GLYPH_NAMES[ICON_GLYPH_PAGE_SIZE];
    expect(glyphPageOf(mid)).toBe(1);
  });
});
