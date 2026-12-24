/**
 * Editor preferences — the user's editor settings, saved per workspace in
 * `.hnotes/config/` via `@stores/workspaceConfig.svelte` (git-tracked).
 * Surfaced in the Settings → Editor section.
 *
 * Documents:
 *  - `editor`: `{ mastheadFrozen, dropCap, newNotePicture }`
 *    - `mastheadFrozen`: the note masthead is pinned (sticky) at the top of
 *      the editor scroll area. Default off.
 *    - `dropCap`: the first paragraph gets a large accent drop-cap letter.
 *      Default on.
 *    - `newNotePicture`: where the picture of a new note comes from (see
 *      `newNotePicture.ts`). Default off.
 *  - `auto-attributes` (§58): `{ enabled, rules }` — when enabled, new
 *    markdown notes are seeded from the folder/name-glob rules. Default off.
 *
 * Before settings moved into the workspace these lived in localStorage; the
 * legacy readers below import them into a workspace that has none.
 */
import type { AutoAttribute, AutoAttrFolder, AutoAttrRule } from '@utils/autoAttributes';
import { safeGetItem } from '@utils/storage';
import { registerConfigBinding, setConfigDoc } from './workspaceConfig.svelte';

/** Workspace config document names. */
export const EDITOR_CONFIG_NAME = 'editor';
export const AUTO_ATTRS_CONFIG_NAME = 'auto-attributes';

// Legacy localStorage keys (read only, for the one-time import).
const LEGACY_MASTHEAD_FROZEN_KEY = 'hnotes-masthead-frozen';
const LEGACY_DROP_CAP_KEY = 'hnotes-drop-cap';
const LEGACY_AUTO_ATTRS_ENABLED_KEY = 'hnotes-auto-attributes-enabled';
const LEGACY_AUTO_ATTRS_KEY = 'hnotes-auto-attributes';
const LEGACY_AUTO_ATTR_RULES_KEY = 'hnotes-auto-attribute-rules';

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

/** Stored rules (any historical shape) → current-shape rules. */
function normalizeRules(value: unknown): AutoAttrRule[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r): r is Record<string, unknown> => !!r && typeof (r as Record<string, unknown>).id === 'string')
    .map((r): AutoAttrRule => ({
      id: r.id as string,
      name: typeof r.name === 'string' ? r.name : '',
      folders: normalizeFolders(r),
    }));
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** This browser's pre-workspace editor prefs, or undefined if it had none. */
function readLegacyEditor(): unknown {
  const frozen = safeGetItem(LEGACY_MASTHEAD_FROZEN_KEY);
  const dropCapRaw = safeGetItem(LEGACY_DROP_CAP_KEY);
  if (frozen === null && dropCapRaw === null) return undefined;
  // Drop cap defaulted on: only an explicit '0' disabled it.
  return { mastheadFrozen: frozen === '1', dropCap: dropCapRaw !== '0' };
}

/** This browser's pre-workspace Auto Attributes settings, or undefined. The
 *  oldest flat attribute list (pre-rules) becomes one match-all rule. */
function readLegacyAutoAttributes(): unknown {
  const enabledRaw = safeGetItem(LEGACY_AUTO_ATTRS_ENABLED_KEY);
  const rulesRaw = safeGetItem(LEGACY_AUTO_ATTR_RULES_KEY);
  const flatRaw = safeGetItem(LEGACY_AUTO_ATTRS_KEY);
  if (enabledRaw === null && rulesRaw === null && flatRaw === null) return undefined;
  let rules: unknown = parseJson(rulesRaw);
  if (rules === undefined) {
    const flat = toAttrArray(parseJson(flatRaw));
    rules =
      flat.length > 0
        ? [{ id: newRuleId(), name: '', folders: [{ folder: '', attributes: flat, tags: [] }] }]
        : [];
  }
  return { enabled: enabledRaw === '1', rules };
}

// Defaults until the workspace's config is applied: masthead off, drop cap
// on, auto-attributes off with no rules.
let mastheadFrozen = $state<boolean>(false);
let dropCap = $state<boolean>(true);
/** Where new notes get a random picture from. */
export const NEW_NOTE_PICTURES = ['off', 'artwork', 'uploads', 'both'] as const;
export type NewNotePicture = (typeof NEW_NOTE_PICTURES)[number];
let newNotePicture = $state<NewNotePicture>('off');
let autoAttributesEnabled = $state<boolean>(false);
let autoAttributeRules = $state<AutoAttrRule[]>([]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

registerConfigBinding({
  name: EDITOR_CONFIG_NAME,
  apply: (value) => {
    const v = asRecord(value);
    mastheadFrozen = v.mastheadFrozen === true;
    dropCap = v.dropCap !== false;
    newNotePicture = NEW_NOTE_PICTURES.find((from) => from === v.newNotePicture) ?? 'off';
  },
  readLegacy: readLegacyEditor,
});

registerConfigBinding({
  name: AUTO_ATTRS_CONFIG_NAME,
  apply: (value) => {
    const v = asRecord(value);
    autoAttributesEnabled = v.enabled === true;
    autoAttributeRules = normalizeRules(v.rules);
  },
  readLegacy: readLegacyAutoAttributes,
});

function persistEditor(): void {
  setConfigDoc(EDITOR_CONFIG_NAME, { mastheadFrozen, dropCap, newNotePicture });
}

function persistAutoAttributes(): void {
  setConfigDoc(AUTO_ATTRS_CONFIG_NAME, { enabled: autoAttributesEnabled, rules: autoAttributeRules });
}

/** Whether the note masthead should be pinned while the body scrolls. */
export function isMastheadFrozen(): boolean {
  return mastheadFrozen;
}

/** Set the masthead-frozen preference and persist it. */
export function setMastheadFrozen(value: boolean): void {
  mastheadFrozen = value;
  persistEditor();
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
  persistEditor();
}

/** Where a new note's picture comes from. */
export function getNewNotePicture(): NewNotePicture {
  return newNotePicture;
}

/** Set where new notes get their picture from and persist it. */
export function setNewNotePicture(value: NewNotePicture): void {
  newNotePicture = value;
  persistEditor();
}

/** Whether newly-created markdown notes are seeded with auto-attributes. */
export function isAutoAttributesEnabled(): boolean {
  return autoAttributesEnabled;
}

/** Set the auto-attributes enabled preference and persist it. */
export function setAutoAttributesEnabled(value: boolean): void {
  autoAttributesEnabled = value;
  persistAutoAttributes();
}

/** The conditional auto-attribute rules (§58 expansion) — the source of truth
 *  for seeding. */
export function getAutoAttributeRules(): AutoAttrRule[] {
  return autoAttributeRules;
}

/** Replace the rule list and persist it. */
export function setAutoAttributeRules(rules: AutoAttrRule[]): void {
  autoAttributeRules = rules;
  persistAutoAttributes();
}

/** Reset to defaults (for test isolation). */
export function resetStore(): void {
  mastheadFrozen = false;
  dropCap = true;
  newNotePicture = 'off';
  autoAttributesEnabled = false;
  autoAttributeRules = [];
}
