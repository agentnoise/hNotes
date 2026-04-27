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

/** Set, update, or remove the banner field in a note's frontmatter.
 *  - If frontmatter exists, updates or adds the `banner` field.
 *  - If no frontmatter exists, creates one with the banner field.
 *  - If bannerPath is null, removes the `banner` field from frontmatter.
 *  Returns the modified content string. */
export function setBannerPath(content: string, bannerPath: string | null): string {
  if (!content.startsWith('---')) {
    // No frontmatter — add one if bannerPath is provided
    if (bannerPath) {
      return `---\nbanner: ${bannerPath}\n---\n${content}`;
    }
    return content;
  }

  const afterOpen = content.indexOf('\n', 0);
  if (afterOpen === -1) return content;

  const closeIdx = content.indexOf('\n---', afterOpen);
  if (closeIdx === -1) return content;

  const afterClose = closeIdx + 4;
  const nextChar = content[afterClose];
  if (nextChar !== undefined && nextChar !== '\n' && nextChar !== '\r') {
    return content;
  }

  const yamlBlock = content.substring(afterOpen + 1, closeIdx);
  const bodyStart = content[afterClose] === '\r' ? afterClose + 2 : afterClose + 1;

  if (bannerPath === null) {
    // Remove the banner field from frontmatter
    const lines = yamlBlock.split('\n');
    const filtered = lines.filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith('banner:');
    });

    if (filtered.length === 0) {
      // Frontmatter is now empty — remove it entirely
      return content.substring(bodyStart);
    }
    const newYaml = filtered.join('\n');
    return `---\n${newYaml}\n---\n${content.substring(bodyStart)}`;
  }

  // Check if banner field already exists
  const lines = yamlBlock.split('\n');
  let bannerFound = false;
  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('banner:')) {
      bannerFound = true;
      return `banner: ${bannerPath}`;
    }
    return line;
  });

  if (!bannerFound) {
    // Add banner as the first field in frontmatter
    updated.splice(0, 0, `banner: ${bannerPath}`);
  }

  const newYaml = updated.join('\n');
  return `---\n${newYaml}\n---\n${content.substring(bodyStart)}`;
}

/** Result of stripping frontmatter from a markdown document.
 *  If no valid frontmatter exists, `raw` is null and `body` equals the original content. */
export interface StrippedFrontmatter {
  /** The raw frontmatter block INCLUDING the --- delimiters (e.g. "---\nbanner: x\n---"), or null */
  raw: string | null;
  /** The body content (everything after the frontmatter closing ---) */
  body: string;
}

/** Strip YAML frontmatter from markdown content, returning both parts.
 *  If the content starts with a valid frontmatter block, separates it from the body.
 *  If no frontmatter exists, returns { raw: null, body: content }. */
export function stripFrontmatter(content: string): StrippedFrontmatter {
  if (!content.startsWith('---')) {
    return { raw: null, body: content };
  }

  const afterOpen = content.indexOf('\n', 0);
  if (afterOpen === -1) return { raw: null, body: content };

  const closeIdx = content.indexOf('\n---', afterOpen);
  if (closeIdx === -1) return { raw: null, body: content };

  const afterClose = closeIdx + 4;
  const nextChar = content[afterClose];
  if (nextChar !== undefined && nextChar !== '\n' && nextChar !== '\r') {
    // Not a proper closing delimiter
    return { raw: null, body: content };
  }

  const raw = content.substring(0, afterClose);
  const bodyStart = content[afterClose] === '\r' ? afterClose + 2 : afterClose + 1;
  const body = content.substring(bodyStart);

  return { raw, body };
}

/** Prepend a raw frontmatter block to a body string.
 *  The `raw` parameter should include --- delimiters (e.g. "---\nbanner: x\n---").
 *  Returns the combined content string. */
export function prependFrontmatter(raw: string, body: string): string {
  return `${raw}\n${body}`;
}