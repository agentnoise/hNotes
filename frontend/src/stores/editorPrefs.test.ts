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
  isDropCapEnabled,
  setDropCapEnabled,
  isAutoAttributesEnabled,
  setAutoAttributesEnabled,
  getAutoAttributes,
  setAutoAttributes,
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

describe('editorPrefs store — dropCap', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  it('defaults to on', () => {
    expect(isDropCapEnabled()).toBe(true);
  });

  it('sets and reads the preference', () => {
    setDropCapEnabled(false);
    expect(isDropCapEnabled()).toBe(false);
    setDropCapEnabled(true);
    expect(isDropCapEnabled()).toBe(true);
  });

  it('persists as "1" / "0" to storage', () => {
    setDropCapEnabled(false);
    expect(safeSetItem).toHaveBeenCalledWith('hnotes-drop-cap', '0');
    setDropCapEnabled(true);
    expect(safeSetItem).toHaveBeenCalledWith('hnotes-drop-cap', '1');
  });
});

describe('editorPrefs store — autoAttributes', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  it('defaults to disabled with an empty list', () => {
    expect(isAutoAttributesEnabled()).toBe(false);
    expect(getAutoAttributes()).toEqual([]);
  });

  it('sets and persists the enabled flag', () => {
    setAutoAttributesEnabled(true);
    expect(isAutoAttributesEnabled()).toBe(true);
    expect(safeSetItem).toHaveBeenCalledWith('hnotes-auto-attributes-enabled', '1');
  });

  it('sets and persists the attribute list as JSON', () => {
    const attrs = [{ key: 'status', value: 'draft' }];
    setAutoAttributes(attrs);
    expect(getAutoAttributes()).toEqual(attrs);
    expect(safeSetItem).toHaveBeenCalledWith('hnotes-auto-attributes', JSON.stringify(attrs));
  });

  it('resetStore clears both', () => {
    setAutoAttributesEnabled(true);
    setAutoAttributes([{ key: 'a', value: 'b' }]);
    resetStore();
    expect(isAutoAttributesEnabled()).toBe(false);
    expect(getAutoAttributes()).toEqual([]);
  });
});

import {
  getAutoAttributeRules,
  setAutoAttributeRules,
} from './editorPrefs.svelte';
import type { AutoAttrRule } from '@utils/autoAttributes';

describe('editorPrefs store — auto-attribute rules (§58 expansion)', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  it('defaults to an empty rule list', () => {
    expect(getAutoAttributeRules()).toEqual([]);
  });

  it('sets, reads, and persists rules', () => {
    const rules: AutoAttrRule[] = [
      { id: 'r1', name: '*meeting*', folders: [{ folder: 'projects/**', attributes: [{ key: 'status', value: 'active' }], tags: ['work'] }] },
    ];
    setAutoAttributeRules(rules);
    expect(getAutoAttributeRules()).toEqual(rules);
    expect(safeSetItem).toHaveBeenCalledWith(
      'hnotes-auto-attribute-rules',
      JSON.stringify(rules),
    );
  });

  it('resetStore clears rules', () => {
    setAutoAttributeRules([{ id: 'r', name: '', folders: [{ folder: '', attributes: [], tags: ['x'] }] }]);
    resetStore();
    expect(getAutoAttributeRules()).toEqual([]);
  });
});
