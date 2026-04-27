/**
 * Frontmatter parser — extracts YAML frontmatter fields from markdown content.
 * Pure utility module with no Svelte dependencies.
 *
 * Frontmatter is the YAML block between `---` delimiters at the start of a note:
 * ```
 * ---
 * banner: images/header.jpg
 * title: My Note
 * ---
 * # My Note
 * Content here...
 * ```
 *
 * This parser is intentionally simple: it handles basic string values (unquoted,
 * single-quoted, and double-quoted) and does not support nested structures.
 */

/** Parsed frontmatter as a flat key-value map. Values are always strings. */
export type Frontmatter = Record<string, string>;

/** Extract the banner path from parsed frontmatter, or null if not set. */
export function getBannerFromFrontmatter(fm: Frontmatter | null): string | null {
  if (!fm) return null;
  const banner = fm['banner'];
  if (!banner || typeof banner !== 'string') return null;
  return banner.trim() || null;
}

/** Parse YAML frontmatter from markdown content.
 *  Returns null if no valid frontmatter block is found.
 *  Handles unquoted, single-quoted, and double-quoted string values. */
export function parseFrontmatter(content: string): Frontmatter | null {
  if (!content.startsWith('---')) return null;

  // Find the closing --- delimiter. It must be on its own line.
  // The opening --- is on line 1, so we search from after that.
  const afterOpen = content.indexOf('\n', 0); // skip past the first ---
  if (afterOpen === -1) return null;

  const closeIdx = content.indexOf('\n---', afterOpen);
  if (closeIdx === -1) return null;

  // The closing --- must be at the start of a line (or followed by \n)
  const afterClose = closeIdx + 4; // length of '\n---'
  const nextChar = content[afterClose];
  if (nextChar !== undefined && nextChar !== '\n' && nextChar !== '\r') {
    // Not a proper closing delimiter (e.g., '---something')
    return null;
  }

  const yamlBlock = content.substring(afterOpen + 1, closeIdx);
  const result: Frontmatter = {};

  for (const line of yamlBlock.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const key = trimmed.substring(0, colonIdx).trim();
    let value = trimmed.substring(colonIdx + 1).trim();

    // Remove quotes from string values
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    // Skip keys with empty values (e.g., "banner:" with no value after the colon)
    if (!value) continue;

    result[key] = value;
  }

  // If no keys were parsed, return null (empty frontmatter block)
  if (Object.keys(result).length === 0) return null;

  return result;
}

/** Extract the banner path from a markdown note's content.
 *  Parses the frontmatter and returns the `banner` field value, or null. */
export function extractBannerPath(content: string): string | null {
  const fm = parseFrontmatter(content);
  return getBannerFromFrontmatter(fm);
}