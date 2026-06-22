/**
 * Editor preferences — global, app-wide editor settings persisted to
 * localStorage (not per-workspace). Surfaced in the Settings → Editor section.
 *
 * Preferences:
 *  - `mastheadFrozen`: when true, the note masthead is pinned (sticky) at the
 *    top of the editor scroll area instead of scrolling away. Default off.
 *  - `dropCap`: when true, the first paragraph of a note gets a large accent
 *    drop-cap letter. Default on.
 */
import { safeSetItem, safeGetItem } from '@utils/storage';

const MASTHEAD_FROZEN_KEY = 'hnotes-masthead-frozen';
const DROP_CAP_KEY = 'hnotes-drop-cap';

function readStoredFrozen(): boolean {
  return safeGetItem(MASTHEAD_FROZEN_KEY) === '1';
}

function readStoredDropCap(): boolean {
  // Default on: only an explicit '0' disables it.
  return safeGetItem(DROP_CAP_KEY) !== '0';
}

// Initialised from localStorage at module load; masthead defaults off,
// drop cap defaults on, when unset or storage is unavailable.
let mastheadFrozen = $state<boolean>(readStoredFrozen());
let dropCap = $state<boolean>(readStoredDropCap());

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

/** Reset to defaults (for test isolation). */
export function resetStore(): void {
  mastheadFrozen = false;
  dropCap = true;
}
