/**
 * §61 Transclusion helpers — strip a note's YAML frontmatter and slice a
 * single `#heading` section out of its body. Pure string functions so they're
 * trivially testable and reusable by the node view.
 */

/** Remove a leading `---` … `---` YAML frontmatter block, if present. */
export function stripFrontmatter(markdown: string): string {
  if (!markdown.startsWith('---')) return markdown;
  // First line must be exactly `---`; find the closing fence.
  const match = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? markdown.slice(match[0].length) : markdown;
}

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*$/;

/** ATX heading level (1–6) of a line, or 0 if the line isn't a heading. */
function headingLevel(line: string): number {
  const m = line.match(HEADING_RE);
  return m ? m[1].length : 0;
}

function headingText(line: string): string {
  const m = line.match(HEADING_RE);
  return m ? m[2].trim() : '';
}

/**
 * Normalize a heading (or an `#anchor`) for matching: strip inline emphasis
 * markers (`*`, `~`, backtick), a trailing closing-`#` run, collapse
 * whitespace, and lowercase. So `# R~~emove this~~` matches the visible
 * "Remove this".
 */
function normalizeHeading(s: string): string {
  return s
    .replace(/[*~`]/g, '')
    .replace(/\s+#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Return the section under the first heading whose text matches `heading`
 * (case-insensitive), from that heading up to (but excluding) the next heading
 * of the same or higher level. Returns `null` if no such heading exists.
 * The heading line itself is included.
 */
export function extractSection(markdown: string, heading: string): string | null {
  const target = normalizeHeading(heading);
  if (!target) return null;
  const lines = markdown.split('\n');

  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const lvl = headingLevel(lines[i]);
    if (lvl > 0 && normalizeHeading(headingText(lines[i])) === target) {
      start = i;
      level = lvl;
      break;
    }
  }
  if (start === -1) return null;

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const lvl = headingLevel(lines[i]);
    if (lvl > 0 && lvl <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n').trim();
}

/**
 * Resolve a transclusion body: strip frontmatter, and if an anchor is given,
 * slice that section. Returns `{ body, missingSection }` so the caller can show
 * a "section not found" affordance.
 */
export function resolveTransclusionBody(
  content: string,
  anchor: string | null,
): { body: string; missingSection: boolean } {
  const stripped = stripFrontmatter(content);
  if (!anchor) return { body: stripped.trim(), missingSection: false };
  const section = extractSection(stripped, anchor);
  if (section === null) return { body: '', missingSection: true };
  return { body: section, missingSection: false };
}
