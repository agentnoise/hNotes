/**
 * Editor preferences — global, app-wide editor settings persisted to
 * localStorage (not per-workspace). Surfaced in the Settings → Editor section.
 *
 * Currently holds one preference:
 *  - `mastheadFrozen`: when true, the note masthead is pinned (sticky) at the
 *    top of the editor scroll area instead of scrolling away. Default off.
 */
import { safeSetItem, safeGetItem } from '@utils/storage';

const MASTHEAD_FROZEN_KEY = 'hnotes-masthead-frozen';

function readStoredFrozen(): boolean {
  return safeGetItem(MASTHEAD_FROZEN_KEY) === '1';
}

// Initialised from localStorage at module load; defaults to off (unfrozen)
// when unset or storage is unavailable.
let mastheadFrozen = $state<boolean>(readStoredFrozen());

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

/** Reset to defaults (for test isolation). */
export function resetStore(): void {
  mastheadFrozen = false;
}
