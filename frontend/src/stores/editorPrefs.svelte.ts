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
import type { AutoAttribute } from '@utils/autoAttributes';

const MASTHEAD_FROZEN_KEY = 'hnotes-masthead-frozen';
const DROP_CAP_KEY = 'hnotes-drop-cap';
const AUTO_ATTRS_ENABLED_KEY = 'hnotes-auto-attributes-enabled';
const AUTO_ATTRS_KEY = 'hnotes-auto-attributes';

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

// Initialised from localStorage at module load; masthead defaults off,
// drop cap defaults on, auto-attributes default off/empty.
let mastheadFrozen = $state<boolean>(readStoredFrozen());
let dropCap = $state<boolean>(readStoredDropCap());
let autoAttributesEnabled = $state<boolean>(readStoredAutoAttrsEnabled());
let autoAttributes = $state<AutoAttribute[]>(readStoredAutoAttrs());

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

/** Reset to defaults (for test isolation). */
export function resetStore(): void {
  mastheadFrozen = false;
  dropCap = true;
  autoAttributesEnabled = false;
  autoAttributes = [];
}
