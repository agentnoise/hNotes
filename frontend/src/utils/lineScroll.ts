/**
 * Line-to-Position mapping for the §53 Phase 2a-bis "go to source" affordance.
 *
 * `QueryEmbed` records a 1-based source-file line number (as stored by the
 * §53 task extractor — includes the frontmatter block) when a query result
 * row carrying `path` + `line_number` is clicked. `NoteEditor` consumes that
 * pending target after the doc loads and needs to convert the source line
 * into a ProseMirror document position so it can place the cursor there.
 *
 * The editor's doc is body-only (frontmatter is stripped before TipTap sees
 * it), so the source line must first be shifted by the frontmatter's line
 * count. The body line is then mapped to a top-level block position by
 * walking the doc's block nodes and counting their rendered text lines.
 *
 * The pure logic is extracted here so it's unit-testable without a live
 * ProseMirror editor instance. `NoteEditor` passes a `BlockText[]` (the
 * `textBetween` output + nodeSize of each top-level block) instead of the
 * editor itself.
 */

/** A top-level block's contribution to the line count: its rendered text
 *  (newlines preserved) and its ProseMirror nodeSize (for accumulating the
 *  next block's start offset). */
export interface BlockText {
  text: string;
  nodeSize: number;
}

/** Count the lines a YAML frontmatter block occupies in full note content.
 *  Returns 0 when there is no frontmatter. The count includes the opening
 *  `---` and closing `---` lines but not the blank line after the close.
 *  Robust to the absence of a trailing newline after the closing `---` (which
 *  the §53 task extractor's `line_number` counts as a line regardless).
 *
 *  `frontmatterHead` should be `content.slice(0, bounds.afterClose)` — the
 *  bytes up to *just past* the closing `---` (not including the newline that
 *  follows it, when one exists). The line count is the number of newlines in
 *  that slice plus 1 (for the opening `---` line). */
export function frontmatterLineCount(frontmatterHead: string): number {
  if (!frontmatterHead) return 0;
  // Count newlines in the slice through the closing `---`, then +1 for the
  // opening `---` line. Newline-agnostic: a trailing newline after the close
  // (excluded from the slice) isn't double-counted, and a missing trailing
  // newline still counts the closing `---` as a line.
  let newlines = 0;
  for (let i = 0; i < frontmatterHead.length; i++) {
    if (frontmatterHead.charCodeAt(i) === 10) newlines++;
  }
  return newlines + 1;
}

/** Map a 1-based source-file line number to a ProseMirror document position
 *  given the sequence of top-level block texts. Returns the offset of the
 *  block containing the target body line, or `docSize` when the line is past
 *  the last block. Returns 0 when the line falls inside the frontmatter.
 *
 *  `blocks` is the output of walking `doc.forEach((child, offset) => ...)`:
 *  one entry per top-level block, in order, each carrying the block's
 *  `textBetween(0, size, '\n')` and `nodeSize`. */
export function lineToEditorPos(
  sourceLine: number,
  frontmatterLineCountValue: number,
  blocks: BlockText[],
  docSize: number,
): number | null {
  const bodyLine = sourceLine - frontmatterLineCountValue;
  if (bodyLine < 1) return 0;
  let pos = 0;
  let line = 0;
  for (const block of blocks) {
    if (line >= bodyLine) return pos;
    const blockLines = block.text === '' ? 1 : block.text.split('\n').length;
    if (line + blockLines >= bodyLine) {
      return pos;
    }
    line += blockLines;
    pos += block.nodeSize;
  }
  return docSize;
}