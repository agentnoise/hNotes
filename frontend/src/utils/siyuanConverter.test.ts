import { describe, it, expect } from 'vitest';
import {
  detectSiyuanExport,
  joinPath,
  resolveNotePath,
  isSiyuanId,
} from './siyuanConverter';

describe('siyuanConverter', () => {
  describe('detectSiyuanExport', () => {
    it('detects SiYuan export by .sy files', () => {
      const entries = [
        '20250722081930-ivjfgta.sy',
        '20250722081930-ivjfgta/20250515201045-d96kief.sy',
        'assets/photo.jpg',
      ];
      expect(detectSiyuanExport(entries)).toBe('siyuan');
    });

    it('detects SiYuan export by .siyuan/ directory', () => {
      const entries = ['.siyuan/sort.json', 'note1.md', 'note2.md'];
      expect(detectSiyuanExport(entries)).toBe('siyuan');
    });

    it('detects generic markdown export', () => {
      const entries = ['notes/hello.md', 'notes/world.md', 'assets/photo.jpg'];
      expect(detectSiyuanExport(entries)).toBe('generic');
    });

    it('returns unknown for non-markdown ZIPs', () => {
      const entries = ['images/photo.jpg', 'data/report.csv'];
      expect(detectSiyuanExport(entries)).toBe('unknown');
    });

    it('prioritizes siyuan over generic when both present', () => {
      const entries = ['20250722081930-ivjfgta.sy', 'readme.md'];
      expect(detectSiyuanExport(entries)).toBe('siyuan');
    });

    it('handles empty entries', () => {
      expect(detectSiyuanExport([])).toBe('unknown');
    });
  });

  describe('joinPath', () => {
    it('joins non-empty segments', () => {
      expect(joinPath('a', 'b', 'c')).toBe('a/b/c');
    });

    it('filters out empty strings', () => {
      expect(joinPath('', 'a', '', 'b', '')).toBe('a/b');
    });

    it('returns empty string for all empty segments', () => {
      expect(joinPath('', '', '')).toBe('');
    });

    it('handles single segment', () => {
      expect(joinPath('Active')).toBe('Active');
    });

    it('no leading slash from empty first segment', () => {
      expect(joinPath('', 'Active', '.Active.md')).toBe('Active/.Active.md');
    });
  });

  describe('isSiyuanId', () => {
    it('recognizes SiYuan timestamp IDs', () => {
      expect(isSiyuanId('20250722081930-ivjfgta')).toBe(true);
      expect(isSiyuanId('20250515201045-d96kief')).toBe(true);
      expect(isSiyuanId('20260211093211-j9it8r3')).toBe(true);
    });

    it('rejects plain names', () => {
      expect(isSiyuanId('Active')).toBe(false);
      expect(isSiyuanId('Trinity 6.2')).toBe(false);
      expect(isSiyuanId('my-folder')).toBe(false);
    });

    it('rejects short IDs', () => {
      expect(isSiyuanId('abc-123')).toBe(false);
    });

    it('rejects empty string', () => {
      expect(isSiyuanId('')).toBe(false);
    });
  });

  describe('resolveNotePath', () => {
    const idToTitle = new Map([
      ['20250722081930-ivjfgta', 'Active'],
      ['20250515201045-d96kief', 'Trinity 6.2'],
    ]);

    // Format A: IDs at root level
    it('resolves top-level notebook .sy to empty path', () => {
      expect(resolveNotePath('20250722081930-ivjfgta.sy', idToTitle, '')).toBe('');
    });

    it('resolves direct child of notebook', () => {
      expect(resolveNotePath('20250722081930-ivjfgta/20250515201045-d96kief.sy', idToTitle, '')).toBe('Active');
    });

    it('resolves grandchild of notebook', () => {
      expect(resolveNotePath('20250722081930-ivjfgta/20250515201045-d96kief/leaf.sy', idToTitle, '')).toBe('Active/Trinity 6.2');
    });

    // Format B: named notebook directory wrapping the IDs
    it('resolves notebook .sy inside named dir (skips duplicate title)', () => {
      // Active/20250722081930-ivjfgta.sy → dirSegments=["Active"]
      // "Active" is not an ID, preserved. Result: "Active"
      expect(resolveNotePath('Active/20250722081930-ivjfgta.sy', idToTitle, '')).toBe('Active');
    });

    it('resolves child of notebook inside named dir', () => {
      // Active/20250722081930-ivjfgta/20250515201045-d96kief.sy
      // dirSegments=["Active", "20250722081930-ivjfgta"]
      // "Active" preserved, "20250722081930-ivjfgta"→"Active" (dup of last, skipped)
      // Result: "Active"
      expect(resolveNotePath('Active/20250722081930-ivjfgta/20250515201045-d96kief.sy', idToTitle, '')).toBe('Active');
    });

    it('resolves grandchild inside named dir', () => {
      // Active/20250722081930-ivjfgta/20250515201045-d96kief/leaf.sy
      // ["Active", "20250722081930-ivjfgta", "20250515201045-d96kief"]
      // "Active" preserved, "20250722081930-ivjfgta"→"Active" (dup, skip), "20250515201045-d96kief"→"Trinity 6.2"
      // Result: "Active/Trinity 6.2"
      expect(resolveNotePath('Active/20250722081930-ivjfgta/20250515201045-d96kief/leaf.sy', idToTitle, '')).toBe('Active/Trinity 6.2');
    });

    it('preserves non-ID segments that are not duplicates', () => {
      expect(resolveNotePath('unknown-dir/20250515201045-d96kief/leaf.sy', idToTitle, '')).toBe('unknown-dir/Trinity 6.2');
    });

    it('prepends root path when provided', () => {
      expect(resolveNotePath('20250722081930-ivjfgta/20250515201045-d96kief.sy', idToTitle, 'imports')).toBe('imports/Active');
    });
  });
});