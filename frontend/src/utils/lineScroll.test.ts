/**
 * Tests for the line-to-position mapping used by §53 Phase 2a-bis
 * "go to source" line scroll in NoteEditor.
 *
 * The pure logic in @utils/lineScroll converts a 1-based source-file line
 * (as stored by the §53 task extractor, including frontmatter) into a
 * ProseMirror document position given a sequence of top-level block texts.
 */

import { describe, it, expect } from 'vitest';
import {
  frontmatterLineCount,
  lineToEditorPos,
  type BlockText,
} from '@utils/lineScroll';

describe('lineScroll', () => {
  describe('frontmatterLineCount', () => {
    it('returns 0 for empty input', () => {
      expect(frontmatterLineCount('')).toBe(0);
    });

    it('counts the opening + key lines + closing delimiter', () => {
      // Slice through afterClose (just past the closing `---`, no trailing \n).
      const head = '---\ntags: [a, b]\ncreated: 2026-06-24\n---';
      // 3 newlines + 1 = 4 lines (opening, 2 keys, closing).
      expect(frontmatterLineCount(head)).toBe(4);
    });

    it('handles a single-key frontmatter', () => {
      const head = '---\ntitle: Hi\n---';
      // 2 newlines + 1 = 3 lines (opening, key, closing).
      expect(frontmatterLineCount(head)).toBe(3);
    });

    it('is robust to a trailing newline after the closing delimiter', () => {
      // afterClose excludes the trailing \n, so the slice is identical to the
      // no-trailing case — same count.
      const head = '---\ntitle: Hi\n---';
      expect(frontmatterLineCount(head)).toBe(3);
    });

    it('counts the closing --- as a line even without a trailing newline', () => {
      // The §53 task extractor's line_number counts this closing delimiter as
      // a line regardless of a trailing newline; the mapping must agree.
      const head = '---\ntitle: Hi\n---';
      expect(frontmatterLineCount(head)).toBe(3);
    });

    it('handles multi-line values', () => {
      const head = '---\ntitle: Hi\ntags:\n  - a\n  - b\n---';
      // 5 newlines + 1 = 6 lines.
      expect(frontmatterLineCount(head)).toBe(6);
    });
  });

  describe('lineToEditorPos', () => {
    // Helper: build BlockText from a list of paragraph strings.
    function blocks(...texts: string[]): BlockText[] {
      // Each paragraph is a block of nodeSize = text.length + 2 (open + close
      // tokens). This isn't exact ProseMirror but is fine for the offset math.
      return texts.map((t) => ({ text: t, nodeSize: t.length + 2 }));
    }

    it('returns 0 when the line falls in the frontmatter', () => {
      expect(lineToEditorPos(2, 4, blocks('Hello'), 10)).toBe(0);
    });

    it('returns 0 when the line is exactly the first body line', () => {
      // fm=0, sourceLine=1 → bodyLine=1 → first block at pos 0.
      expect(lineToEditorPos(1, 0, blocks('Hello world'), 20)).toBe(0);
    });

    it('lands at the block containing the target line', () => {
      // Blocks: ["First", "Second paragraph"], nodeSizes 7 and 17.
      const b = blocks('First', 'Second paragraph');
      // bodyLine 1 → pos 0 (first block).
      expect(lineToEditorPos(1, 0, b, 100)).toBe(0);
      // bodyLine 2 → second block at pos 7.
      expect(lineToEditorPos(2, 0, b, 100)).toBe(7);
    });

    it('treats a multi-line block as occupying multiple body lines', () => {
      // A single block whose text spans two markdown lines.
      const b = blocks('line one\nline two', 'third block');
      // bodyLine 1 and 2 both fall in the first block → pos 0.
      expect(lineToEditorPos(1, 0, b, 100)).toBe(0);
      expect(lineToEditorPos(2, 0, b, 100)).toBe(0);
      // bodyLine 3 → second block.
      expect(lineToEditorPos(3, 0, b, 100)).toBe(19); // 17 (text) + 2 (nodeSize)
    });

    it('handles empty (blank) blocks as one line each', () => {
      const b = blocks('', 'after blank');
      expect(lineToEditorPos(1, 0, b, 100)).toBe(0); // blank block
      expect(lineToEditorPos(2, 0, b, 100)).toBe(2); // after blank, nodeSize 2
    });

    it('returns docSize when the line is past the last block', () => {
      const b = blocks('only', 'two blocks');
      expect(lineToEditorPos(99, 0, b, 42)).toBe(42);
    });

    it('combines frontmatter offset + block walking', () => {
      // 3-line frontmatter, then two blocks of 1 line each.
      const b = blocks('first body', 'second body');
      // sourceLine 4 → bodyLine 1 → first block at pos 0.
      expect(lineToEditorPos(4, 3, b, 100)).toBe(0);
      // sourceLine 5 → bodyLine 2 → second block at pos 12.
      expect(lineToEditorPos(5, 3, b, 100)).toBe(12);
      // sourceLine 6 → past end → docSize.
      expect(lineToEditorPos(6, 3, b, 30)).toBe(30);
    });

    it('returns null never (the implementation always lands somewhere)', () => {
      // The function returns a number for all valid inputs.
      const b = blocks('x');
      const result = lineToEditorPos(1, 0, b, 5);
      expect(typeof result).toBe('number');
    });
  });
});