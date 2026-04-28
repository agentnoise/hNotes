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

/** Result of finding frontmatter bounds in a markdown document.
 *  Used internally by parseFrontmatter, stripFrontmatter, and setBannerPath
 *  to avoid duplicating delimiter-detection logic. */
export interface FrontmatterBounds {
  /** Index in the original content just after the opening --- line's newline */
  afterOpen: number;
  /** Index in the original content where '\n---' (closing delimiter) starts */
  closeIdx: number;
  /** Index just past the closing --- (after the closing newline) */
  afterClose: number;
  /** Index where the body content begins (after potential \r\n) */
  bodyStart: number;
  /** The offset of leading whitespace that was trimmed before --- */
  leadingOffset: number;
}

/** Find the bounds of a YAML frontmatter block in markdown content.
 *  Handles leading whitespace before the opening --- (parity with backend Rust parser).
 *  Returns null if no valid frontmatter block is found.
 *  Valid frontmatter requires --- on its own line at the start (after trimming),
 *  followed by content lines, then a closing --- on its own line. */
export function findFrontmatterBounds(content: string): FrontmatterBounds | null {
  const trimmed = content.trimStart();

  if (!trimmed.startsWith('---')) return null;

  const leadingOffset = content.length - trimmed.length;

  const afterOpen = trimmed.indexOf('\n', 0);
  if (afterOpen === -1) return null;

  const closeIdx = trimmed.indexOf('\n---', afterOpen);
  if (closeIdx === -1) return null;

  const afterClose = closeIdx + 4;
  const nextChar = trimmed[afterClose];
  if (nextChar !== undefined && nextChar !== '\n' && nextChar !== '\r') {
    return null;
  }

  // Calculate bodyStart accounting for \r\n line endings
  // afterClose points past the closing '---' + the '\n' after it
  // If using \r\n: afterClose points past '---\n', but body starts after '\r' too
  // Actually afterClose = closeIdx + 4 = position after '\n---'
  // If next char after closing '---' line is '\r', we need to skip it too
  let bodyStart: number;
  if (trimmed[afterClose] === '\r' && trimmed[afterClose + 1] === '\n') {
    bodyStart = afterClose + 2;
  } else if (trimmed[afterClose] === '\n') {
    bodyStart = afterClose + 1;
  } else if (afterClose >= trimmed.length) {
    bodyStart = trimmed.length;
  } else {
    bodyStart = afterClose + 1;
  }

  return {
    afterOpen: leadingOffset + afterOpen,
    closeIdx: leadingOffset + closeIdx,
    afterClose: leadingOffset + afterClose,
    bodyStart: leadingOffset + bodyStart,
    leadingOffset,
  };
}

/** Extract the banner path from parsed frontmatter, or null if not set. */
export function getBannerFromFrontmatter(fm: Frontmatter | null): string | null {
  if (!fm) return null;
  const banner = fm['banner'];
  if (!banner || typeof banner !== 'string') return null;
  return banner.trim() || null;
}

/** Parse YAML frontmatter from markdown content.
 *  Returns null if no valid frontmatter block is found.
 *  Handles unquoted, single-quoted, and double-quoted string values.
 *  Parity with the Rust backend: trims leading whitespace before checking for ---. */
export function parseFrontmatter(content: string): Frontmatter | null {
  const bounds = findFrontmatterBounds(content);
  if (!bounds) return null;

  const yamlBlock = content.substring(bounds.afterOpen + 1, bounds.closeIdx);
  const result: Frontmatter = {};

  for (const line of yamlBlock.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const key = trimmed.substring(0, colonIdx).trim();
    let value = trimmed.substring(colonIdx + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!value) continue;

    result[key] = value;
  }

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
  const bounds = findFrontmatterBounds(content);

  if (!bounds) {
    if (bannerPath) {
      return `---\nbanner: ${bannerPath}\n---\n${content}`;
    }
    return content;
  }

  const yamlBlock = content.substring(bounds.afterOpen + 1, bounds.closeIdx);
  const bodyStart = bounds.bodyStart;

  if (bannerPath === null) {
    const lines = yamlBlock.split('\n');
    const filtered = lines.filter((line) => {
      const trimmed = line.trim();
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx === -1) return true;
      const key = trimmed.substring(0, colonIdx).trim();
      return key !== 'banner';
    });

    if (filtered.length === 0) {
      return content.substring(bodyStart);
    }
    const newYaml = filtered.join('\n');
    return `---\n${newYaml}\n---\n${content.substring(bodyStart)}`;
  }

  const lines = yamlBlock.split('\n');
  let bannerFound = false;
  const updated = lines.map((line) => {
    const trimmed = line.trim();
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx !== -1 && trimmed.substring(0, colonIdx).trim() === 'banner') {
      bannerFound = true;
      return `banner: ${bannerPath}`;
    }
    return line;
  });

  if (!bannerFound) {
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
 *  If no frontmatter exists, returns { raw: null, body: content }.
 *  Parity with the Rust backend: trims leading whitespace before checking for ---. */
export function stripFrontmatter(content: string): StrippedFrontmatter {
  const bounds = findFrontmatterBounds(content);
  if (!bounds) return { raw: null, body: content };

  const raw = content.substring(0, bounds.afterClose);
  const body = content.substring(bounds.bodyStart);

  return { raw, body };
}

/** Prepend a raw frontmatter block to a body string.
 *  The `raw` parameter should include --- delimiters (e.g. "---\nbanner: x\n---").
 *  Returns the combined content string. */
export function prependFrontmatter(raw: string, body: string): string {
  return `${raw}\n${body}`;
}