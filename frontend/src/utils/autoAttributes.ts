/**
 * Auto Attributes (§58) — pure helpers for seeding a new markdown note's
 * frontmatter with user-defined key/value pairs.
 *
 * `applyAutoAttributes` is non-destructive: it only adds keys that aren't
 * already present (so a template's / explicit frontmatter always wins), skips
 * the reserved `banner`/`tags` keys (owned by the banner picker + tag pills),
 * and resolves `{{token}}` values at creation time.
 */
import { extractTags, parseFrontmatter, setFrontmatterKey, setTagsInFrontmatter } from './frontmatter';
import { formatDailyNoteName } from './format';

export interface AutoAttribute {
  key: string;
  value: string;
}

/**
 * One folder scope within a rule (§58): a folder glob plus the attributes and
 * tags to seed for notes in that folder. Different folders in the same rule can
 * carry different attributes/tags.
 */
export interface AutoAttrFolder {
  /** Glob against the note's parent folder path (`/`-joined, no extension).
   *  '' = any folder. `projects` = exactly that folder; `projects/*` = its
   *  direct subfolders; `projects/**` = it and everything beneath it. */
  folder: string;
  attributes: AutoAttribute[];
  tags: string[];
}

/**
 * A conditional auto-attribute rule (§58 expansion). The rule's `name` glob
 * applies to all its folders; each `folders` entry then contributes its OWN
 * attributes + tags for notes whose parent folder matches that entry's glob.
 * So one rule can seed different tags/attributes for different folders. An
 * empty `name` matches any name; an empty folder glob matches any folder.
 */
export interface AutoAttrRule {
  id: string;
  /** Glob against the note's base name (no extension). '' = any name. */
  name: string;
  /** Per-folder scopes, each with its own attributes + tags. */
  folders: AutoAttrFolder[];
}

export interface AutoAttrContext {
  /** New note's name (file name minus extension) — `{{title}}`. */
  title: string;
  /** Active workspace name — `{{workspace}}`. */
  workspace: string;
  /** New note's parent folder path (`/`-joined, '' at root). Used for folder
   *  rule matching and the `{{folder}}` token (its last segment). */
  folder?: string;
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

/** Resolve the `{{date}}`, `{{datetime}}`, `{{title}}`, `{{workspace}}`,
 *  `{{folder}}` tokens in an attribute/tag value. `{{folder}}` is the parent
 *  folder's last segment (e.g. a note in `clients/acme` → `acme`). Unknown
 *  tokens are left untouched. */
export function resolveAutoAttributeValue(value: string, ctx: AutoAttrContext): string {
  const now = ctx.now ?? new Date();
  const folderName = (ctx.folder ?? '').split('/').filter(Boolean).pop() ?? '';
  return value
    .replace(/\{\{date\}\}/g, formatDailyNoteName('YYYY-MM-DD', now))
    .replace(/\{\{datetime\}\}/g, now.toISOString())
    .replace(/\{\{title\}\}/g, ctx.title)
    .replace(/\{\{workspace\}\}/g, ctx.workspace)
    .replace(/\{\{folder\}\}/g, folderName);
}

/** Compile a glob into an anchored, case-insensitive RegExp, or `null` for an
 *  empty pattern (which the matcher treats as "matches anything").
 *
 *  Semantics (`/`-aware): `*` matches within a single path segment, `?` one
 *  non-slash char, `**` any run including slashes. A trailing `/**` is special:
 *  it also matches the base itself, so `projects/**` matches both `projects`
 *  and `projects/a/b`. */
export function globToRegExp(glob: string): RegExp | null {
  let g = glob.trim();
  if (g === '') return null;
  let optionalTail = false;
  if (g.endsWith('/**')) {
    g = g.slice(0, -3);
    optionalTail = true;
  }
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        re += '.*';
        i++; // consume the second star
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\/]/, '\\$&');
    }
  }
  return new RegExp(`^${re}${optionalTail ? '(?:/.*)?' : ''}$`, 'i');
}

/** Whether `value` matches a glob `pattern`; an empty pattern matches anything. */
export function matchesGlob(pattern: string, value: string): boolean {
  const re = globToRegExp(pattern);
  return re === null ? true : re.test(value);
}

/** Merge added tags into existing, case-insensitively (existing casing/order
 *  wins; new tags appended once). Blank tags dropped. */
function mergeTags(existing: string[], added: string[]): string[] {
  const seen = new Set(existing.map((t) => t.toLowerCase()));
  const out = [...existing];
  for (const t of added) {
    const tag = t.trim();
    if (!tag) continue;
    const lower = tag.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(tag);
  }
  return out;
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

/** Whether a rule applies to a note at all: its name glob matches AND at least
 *  one of its folder scopes matches the note's parent folder. */
export function ruleMatches(rule: AutoAttrRule, ctx: AutoAttrContext): boolean {
  if (!matchesGlob(rule.name, ctx.title)) return false;
  const folders = rule.folders ?? [];
  if (folders.length === 0) return false;
  return folders.some((f) => matchesGlob(f.folder, ctx.folder ?? ''));
}

/** The folder scopes that apply to a note: from every rule whose name glob
 *  matches, each folder scope whose glob matches the note's parent folder. */
function matchingScopes(rules: AutoAttrRule[], ctx: AutoAttrContext): AutoAttrFolder[] {
  const out: AutoAttrFolder[] = [];
  for (const rule of rules) {
    if (!matchesGlob(rule.name, ctx.title)) continue;
    for (const fs of rule.folders ?? []) {
      if (matchesGlob(fs.folder, ctx.folder ?? '')) out.push(fs);
    }
  }
  return out;
}

/**
 * Apply the matching auto-attribute rules to a new note's frontmatter (§58
 * expansion). Non-destructive, seed-on-create semantics. The unit of
 * application is the per-folder scope: for every rule whose `name` glob matches
 * the note, each folder scope whose glob matches the note's parent folder
 * contributes its own attributes + tags.
 *
 * - **Attributes**: collected across matching scopes in order; existing
 *   frontmatter always wins, and the first scope to set a key wins over later
 *   ones. Reserved keys (`banner`/`tags`) and empty-resolved values are skipped.
 * - **Tags**: the union of every matching scope's tags (tokens resolved) is
 *   merged case-insensitively into the note's existing tags.
 *
 * Returns the (possibly unchanged) content.
 */
export function applyAutoAttributeRules(
  content: string,
  rules: AutoAttrRule[],
  ctx: AutoAttrContext,
): string {
  const scopes = matchingScopes(rules, ctx);
  if (scopes.length === 0) return content;

  const existing = parseFrontmatter(content) ?? {};
  const setKeys = new Set<string>(Object.keys(existing));
  let out = content;

  for (const scope of scopes) {
    for (const attr of scope.attributes ?? []) {
      const key = attr.key.trim();
      if (!key || isReservedAutoAttributeKey(key) || setKeys.has(key)) continue;
      const value = resolveAutoAttributeValue(attr.value, ctx).trim();
      if (!value) continue;
      setKeys.add(key);
      out = setFrontmatterKey(out, key, value);
    }
  }

  const addTags: string[] = [];
  for (const scope of scopes) {
    for (const t of scope.tags ?? []) {
      const resolved = resolveAutoAttributeValue(t, ctx).trim();
      if (resolved) addTags.push(resolved);
    }
  }
  if (addTags.length > 0) {
    const existingTags = extractTags(out);
    const merged = mergeTags(existingTags, addTags);
    if (merged.length !== existingTags.length) {
      out = setTagsInFrontmatter(out, merged);
    }
  }
  return out;
}
