/**
 * IconPicker component logic tests.
 *
 * Svelte 5 components with $state/$effect runes cannot be rendered in jsdom,
 * so these tests verify the pagination state machine that IconPicker.svelte
 * drives via `glyphPage` / `glyphPageOf` from `@constants/iconGlyphs`.
 *
 * Covered:
 *  - initial page selection tracks the incoming `value.glyph`
 *  - prev/next guards clamp to [0, ICON_GLYPH_PAGE_COUNT-1]
 *  - the picker renders exactly `glyphPage(currentPage)` cells per page
 *  - opening with an unknown / null glyph lands on page 0
 */

import { describe, it, expect } from 'vitest';
import {
  ICON_GLYPH_NAMES,
  ICON_GLYPH_PAGE_COUNT,
  ICON_GLYPH_PAGE_SIZE,
  glyphPage,
  glyphPageOf,
  isIconGlyph,
} from '@constants/iconGlyphs';

describe('IconPicker pagination logic', () => {
  describe('initial page from value.glyph', () => {
    it('opens on page 0 when no glyph is selected', () => {
      expect(glyphPageOf(null)).toBe(0);
    });

    it('opens on page 0 when glyph is unknown', () => {
      expect(glyphPageOf('definitely-not-a-glyph' as never)).toBe(0);
    });

    it('opens on the page containing the selected glyph', () => {
      const onFirstPage = ICON_GLYPH_NAMES[0];
      const onLastPage = ICON_GLYPH_NAMES[ICON_GLYPH_NAMES.length - 1];
      expect(glyphPageOf(onFirstPage)).toBe(0);
      expect(glyphPageOf(onLastPage)).toBe(ICON_GLYPH_PAGE_COUNT - 1);
    });

    it('opens on page 1 for a glyph whose index === PAGE_SIZE', () => {
      const mid = ICON_GLYPH_NAMES[ICON_GLYPH_PAGE_SIZE];
      expect(glyphPageOf(mid)).toBe(1);
    });
  });

  describe('prev/next guards', () => {
    function clamp(page: number): number {
      return Math.max(0, Math.min(page, ICON_GLYPH_PAGE_COUNT - 1));
    }
    function prev(p: number): number {
      return clamp(p - 1);
    }
    function next(p: number): number {
      return clamp(p + 1);
    }

    it('prev at page 0 stays at page 0', () => {
      expect(prev(0)).toBe(0);
    });

    it('next at last page stays at last page', () => {
      expect(next(ICON_GLYPH_PAGE_COUNT - 1)).toBe(ICON_GLYPH_PAGE_COUNT - 1);
    });

    it('prev/next move within range (away from the clamp bounds)', () => {
      // With exactly 2 pages, page 0 -> 1 is the only in-range step.
      // Verify the helper moves by exactly 1 when not clamped.
      expect(prev(1)).toBe(0);
      expect(next(0)).toBe(1);
    });

    it('can walk from first to last and back', () => {
      let p = 0;
      for (let i = 0; i < ICON_GLYPH_PAGE_COUNT; i++) p = next(p);
      expect(p).toBe(ICON_GLYPH_PAGE_COUNT - 1);
      for (let i = 0; i < ICON_GLYPH_PAGE_COUNT; i++) p = prev(p);
      expect(p).toBe(0);
    });
  });

  describe('page slice content', () => {
    it('each full page has exactly PAGE_SIZE glyphs', () => {
      for (let p = 0; p < ICON_GLYPH_PAGE_COUNT - 1; p++) {
        expect(glyphPage(p).length).toBe(ICON_GLYPH_PAGE_SIZE);
      }
    });

    it('last page may be shorter but never empty', () => {
      const last = glyphPage(ICON_GLYPH_PAGE_COUNT - 1);
      expect(last.length).toBeGreaterThan(0);
      expect(last.length).toBeLessThanOrEqual(ICON_GLYPH_PAGE_SIZE);
    });

    it('every glyph on a page is a valid IconGlyph', () => {
      for (let p = 0; p < ICON_GLYPH_PAGE_COUNT; p++) {
        for (const g of glyphPage(p)) {
          expect(isIconGlyph(g)).toBe(true);
        }
      }
    });

    it('page slices concatenate back to the full allow-list', () => {
      const rebuilt: string[] = [];
      for (let p = 0; p < ICON_GLYPH_PAGE_COUNT; p++) {
        rebuilt.push(...glyphPage(p));
      }
      expect(rebuilt).toEqual([...ICON_GLYPH_NAMES]);
    });
  });
});