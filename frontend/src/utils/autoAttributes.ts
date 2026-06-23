/**
 * Auto Attributes (§58) — pure helpers for seeding a new markdown note's
 * frontmatter with user-defined key/value pairs.
 *
 * `applyAutoAttributes` is non-destructive: it only adds keys that aren't
 * already present (so a template's / explicit frontmatter always wins), skips
 * the reserved `banner`/`tags` keys (owned by the banner picker + tag pills),
 * and resolves `{{token}}` values at creation time.
 */
import { parseFrontmatter, setFrontmatterKey } from './frontmatter';
import { formatDailyNoteName } from './format';

export interface AutoAttribute {
  key: string;
  value: string;
}

export interface AutoAttrContext {
  /** New note's name (file name minus extension) — `{{title}}`. */
  title: string;
  /** Active workspace name — `{{workspace}}`. */
  workspace: string;
  /** Injectable clock for deterministic tests. */
  now?: Date;
}

/** Keys owned elsewhere — never auto-written. Matched case-insensitively. */
export const RESERVED_AUTO_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set(['banner', 'tags']);

/** Whether `key` is a reserved attribute (case-insensitive: `banner`, `Banner`,
 *  `tags`, `Tags`, … are all rejected). */
export function isReservedAutoAttributeKey(key: string): boolean {
  return RESERVED_AUTO_ATTRIBUTE_KEYS.has(key.trim().toLowerCase());
}

/** Resolve the `{{date}}`, `{{datetime}}`, `{{title}}`, `{{workspace}}` tokens
 *  in an attribute value. Unknown tokens are left untouched. */
export function resolveAutoAttributeValue(value: string, ctx: AutoAttrContext): string {
  const now = ctx.now ?? new Date();
  return value
    .replace(/\{\{date\}\}/g, formatDailyNoteName('YYYY-MM-DD', now))
    .replace(/\{\{datetime\}\}/g, now.toISOString())
    .replace(/\{\{title\}\}/g, ctx.title)
    .replace(/\{\{workspace\}\}/g, ctx.workspace);
}

/**
 * Merge auto-attributes into `content`'s frontmatter, non-destructively.
 * Skips empty/reserved/duplicate keys and keys already present in the note;
 * resolves `{{token}}` values; drops pairs whose value resolves to empty.
 * Returns the (possibly unchanged) content.
 */
export function applyAutoAttributes(
  content: string,
  attrs: AutoAttribute[],
  ctx: AutoAttrContext,
): string {
  const existing = parseFrontmatter(content) ?? {};
  const used = new Set<string>();
  let out = content;
  for (const attr of attrs) {
    const key = attr.key.trim();
    if (!key || isReservedAutoAttributeKey(key) || used.has(key)) continue;
    used.add(key);
    if (key in existing) continue; // template / explicit frontmatter wins
    const value = resolveAutoAttributeValue(attr.value, ctx).trim();
    if (!value) continue;
    out = setFrontmatterKey(out, key, value);
  }
  return out;
}
