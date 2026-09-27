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
import type { AutoAttribute, AutoAttrRule } from '@utils/autoAttributes';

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
        .map((r): AutoAttrRule => {
          // Migrate legacy single `folder: string` → `folders: string[]`.
          const folders = Array.isArray(r.folders)
            ? (r.folders as unknown[]).filter((f): f is string => typeof f === 'string')
            : typeof r.folder === 'string' && r.folder !== ''
              ? [r.folder]
              : [];
          return {
            id: r.id as string,
            folders,
            name: typeof r.name === 'string' ? r.name : '',
            attributes: isAttrArray(r.attributes) ? r.attributes : [],
            tags: Array.isArray(r.tags)
              ? (r.tags as unknown[]).filter((t): t is string => typeof t === 'string')
              : [],
          };
        });
    } catch {
      return [];
    }
  }
  // Migrate a legacy flat list → one match-all rule.
  const legacy = readStoredAutoAttrs();
  if (legacy.length === 0) return [];
  const migrated: AutoAttrRule[] = [
    { id: newRuleId(), folders: [], name: '', attributes: legacy, tags: [] },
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
