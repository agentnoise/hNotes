/**
 * Editor preferences — global, app-wide editor settings persisted to
 * localStorage (not per-workspace). Surfaced in the Settings → Editor section.
 *
 * Preferences:
 *  - `mastheadFrozen`: when true, the note masthead is pinned (sticky) at the
 *    top of the editor scroll area instead of scrolling away. Default off.
 *  - `dropCap`: when true, the first paragraph of a note gets a large accent
 *    drop-cap letter. Default on.
 *  - `autoAttributes` (§58): when enabled, newly-created markdown notes are
 *    seeded with a user-defined set of frontmatter key/value pairs. Default off.
 */
import { safeSetItem, safeGetItem } from '@utils/storage';
import type { AutoAttribute, AutoAttrFolder, AutoAttrRule } from '@utils/autoAttributes';

const MASTHEAD_FROZEN_KEY = 'hnotes-masthead-frozen';
const DROP_CAP_KEY = 'hnotes-drop-cap';
const AUTO_ATTRS_ENABLED_KEY = 'hnotes-auto-attributes-enabled';
const AUTO_ATTRS_KEY = 'hnotes-auto-attributes';
const AUTO_ATTR_RULES_KEY = 'hnotes-auto-attribute-rules';

function readStoredFrozen(): boolean {
  return safeGetItem(MASTHEAD_FROZEN_KEY) === '1';
}

function readStoredDropCap(): boolean {
  // Default on: only an explicit '0' disables it.
  return safeGetItem(DROP_CAP_KEY) !== '0';
}

function readStoredAutoAttrsEnabled(): boolean {
  return safeGetItem(AUTO_ATTRS_ENABLED_KEY) === '1';
}

function readStoredAutoAttrs(): AutoAttribute[] {
  const raw = safeGetItem(AUTO_ATTRS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is AutoAttribute =>
        !!x && typeof x.key === 'string' && typeof x.value === 'string',
    );
  } catch {
    return [];
  }
}

function isAttrArray(x: unknown): x is AutoAttribute[] {
  return (
    Array.isArray(x) &&
    x.every((a) => !!a && typeof a.key === 'string' && typeof a.value === 'string')
  );
}

function toAttrArray(x: unknown): AutoAttribute[] {
  return isAttrArray(x) ? x : [];
}

function toStringArray(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [];
}

/** Normalise a stored rule's folder scopes across every historical shape:
 *   - oldest: `{ folder: 'x', attributes, tags }` (single glob + rule-level a/t)
 *   - middle: `{ folders: ['x','y'], attributes, tags }` (globs + rule-level a/t)
 *   - current: `{ folders: [{ folder, attributes, tags }, …] }` (per-folder a/t)
 *  Legacy shapes (rule carries `attributes`/`tags`/`folder`) fan the shared
 *  attributes+tags out to one scope per glob. */
function normalizeFolders(r: Record<string, unknown>): AutoAttrFolder[] {
  const legacy = r.attributes !== undefined || r.tags !== undefined || typeof r.folder === 'string';
  if (legacy) {
    const attributes = toAttrArray(r.attributes);
    const tags = toStringArray(r.tags);
    let globs = Array.isArray(r.folders)
      ? toStringArray(r.folders)
      : typeof r.folder === 'string' && r.folder !== ''
        ? [r.folder]
        : [];
    if (globs.length === 0) globs = ['']; // rule-level a/t with no folder → any folder
    return globs.map((folder) => ({ folder, attributes, tags }));
  }
  // Current shape: array of {folder, attributes, tags}.
  if (!Array.isArray(r.folders)) return [];
  return r.folders
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => ({
      folder: typeof f.folder === 'string' ? f.folder : '',
      attributes: toAttrArray(f.attributes),
      tags: toStringArray(f.tags),
    }));
}

function newRuleId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

/** Read the rule list. One-time migration: if no rules are stored yet but a
 *  legacy flat auto-attributes list exists, wrap it in a single unconditional
 *  rule (matches every note, attributes only) and persist that so the rules
 *  list becomes the source of truth. */
function readStoredAutoAttrRules(): AutoAttrRule[] {
  const raw = safeGetItem(AUTO_ATTR_RULES_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((r): r is Record<string, unknown> => !!r && typeof (r as Record<string, unknown>).id === 'string')
        .map((r): AutoAttrRule => ({
          id: r.id as string,
          name: typeof r.name === 'string' ? r.name : '',
          folders: normalizeFolders(r),
        }));
    } catch {
      return [];
    }
  }
  // Migrate a legacy flat list → one match-all rule (any folder).
  const legacy = readStoredAutoAttrs();
  if (legacy.length === 0) return [];
  const migrated: AutoAttrRule[] = [
    { id: newRuleId(), name: '', folders: [{ folder: '', attributes: legacy, tags: [] }] },
  ];
  safeSetItem(AUTO_ATTR_RULES_KEY, JSON.stringify(migrated));
  return migrated;
}

// Initialised from localStorage at module load; masthead defaults off,
// drop cap defaults on, auto-attributes default off/empty.
let mastheadFrozen = $state<boolean>(readStoredFrozen());
let dropCap = $state<boolean>(readStoredDropCap());
let autoAttributesEnabled = $state<boolean>(readStoredAutoAttrsEnabled());
let autoAttributes = $state<AutoAttribute[]>(readStoredAutoAttrs());
let autoAttributeRules = $state<AutoAttrRule[]>(readStoredAutoAttrRules());

/** Whether the note masthead should be pinned while the body scrolls. */
export function isMastheadFrozen(): boolean {
  return mastheadFrozen;
}

/** Set the masthead-frozen preference and persist it. */
export function setMastheadFrozen(value: boolean): void {
  mastheadFrozen = value;
  safeSetItem(MASTHEAD_FROZEN_KEY, value ? '1' : '0');
}

/** Flip the masthead-frozen preference. */
export function toggleMastheadFrozen(): void {
  setMastheadFrozen(!mastheadFrozen);
}

/** Whether the first paragraph gets a drop-cap leader letter. */
export function isDropCapEnabled(): boolean {
  return dropCap;
}

/** Set the drop-cap preference and persist it. */
export function setDropCapEnabled(value: boolean): void {
  dropCap = value;
  safeSetItem(DROP_CAP_KEY, value ? '1' : '0');
}

/** Whether newly-created markdown notes are seeded with auto-attributes. */
export function isAutoAttributesEnabled(): boolean {
  return autoAttributesEnabled;
}

/** Set the auto-attributes enabled preference and persist it. */
export function setAutoAttributesEnabled(value: boolean): void {
  autoAttributesEnabled = value;
  safeSetItem(AUTO_ATTRS_ENABLED_KEY, value ? '1' : '0');
}

/** The user-defined default attributes seeded into new markdown notes. */
export function getAutoAttributes(): AutoAttribute[] {
  return autoAttributes;
}

/** Replace the auto-attributes list and persist it. */
export function setAutoAttributes(attrs: AutoAttribute[]): void {
  autoAttributes = attrs;
  safeSetItem(AUTO_ATTRS_KEY, JSON.stringify(attrs));
}

/** The conditional auto-attribute rules (§58 expansion) — the source of truth
 *  for seeding. Includes the migrated legacy flat list as a match-all rule. */
export function getAutoAttributeRules(): AutoAttrRule[] {
  return autoAttributeRules;
}

/** Replace the rule list and persist it. */
export function setAutoAttributeRules(rules: AutoAttrRule[]): void {
  autoAttributeRules = rules;
  safeSetItem(AUTO_ATTR_RULES_KEY, JSON.stringify(rules));
}

/** Reset to defaults (for test isolation). */
export function resetStore(): void {
  mastheadFrozen = false;
  dropCap = true;
  autoAttributesEnabled = false;
  autoAttributes = [];
  autoAttributeRules = [];
}
