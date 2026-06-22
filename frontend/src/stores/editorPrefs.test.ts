import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@utils/storage', () => ({
  safeGetItem: vi.fn(() => null),
  safeSetItem: vi.fn(),
}));

import { safeSetItem } from '@utils/storage';
import {
  isMastheadFrozen,
  setMastheadFrozen,
  toggleMastheadFrozen,
  resetStore,
} from './editorPrefs.svelte';

describe('editorPrefs store — mastheadFrozen', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  it('defaults to unfrozen', () => {
    expect(isMastheadFrozen()).toBe(false);
  });

  it('sets and reads the preference', () => {
    setMastheadFrozen(true);
    expect(isMastheadFrozen()).toBe(true);
    setMastheadFrozen(false);
    expect(isMastheadFrozen()).toBe(false);
  });

  it('toggles the preference', () => {
    toggleMastheadFrozen();
    expect(isMastheadFrozen()).toBe(true);
    toggleMastheadFrozen();
    expect(isMastheadFrozen()).toBe(false);
  });

  it('persists as "1" / "0" to storage', () => {
    setMastheadFrozen(true);
    expect(safeSetItem).toHaveBeenCalledWith('hnotes-masthead-frozen', '1');
    setMastheadFrozen(false);
    expect(safeSetItem).toHaveBeenCalledWith('hnotes-masthead-frozen', '0');
  });
});
