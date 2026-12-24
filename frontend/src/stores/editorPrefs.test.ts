import { describe, it, expect, beforeEach, vi } from 'vitest';

const legacy = new Map<string, string>();
vi.mock('@utils/storage', () => ({
  safeGetItem: vi.fn((key: string) => legacy.get(key) ?? null),
  safeSetItem: vi.fn(),
}));
vi.mock('@api/workspaceConfig', () => ({
  getWorkspaceConfig: vi.fn(),
  putWorkspaceConfig: vi.fn(() => Promise.resolve()),
}));

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import {
  loadWorkspaceConfig,
  flushWorkspaceConfig,
  resetStore as resetConfig,
} from './workspaceConfig.svelte';
import {
  isMastheadFrozen,
  setMastheadFrozen,
  toggleMastheadFrozen,
  isDropCapEnabled,
  setDropCapEnabled,
  getNewNotePicture,
  setNewNotePicture,
  isAutoAttributesEnabled,
  setAutoAttributesEnabled,
  getAutoAttributeRules,
  setAutoAttributeRules,
  resetStore,
} from './editorPrefs.svelte';
import type { AutoAttrRule } from '@utils/autoAttributes';

const getMock = vi.mocked(getWorkspaceConfig);
const putMock = vi.mocked(putWorkspaceConfig);

/** Load a workspace whose config holds `docs`. */
async function openWorkspace(docs: Record<string, unknown> = {}, root = '/ws/a'): Promise<void> {
  getMock.mockResolvedValueOnce(docs);
  await loadWorkspaceConfig(root);
}

beforeEach(() => {
  legacy.clear();
  resetConfig();
  resetStore();
  getMock.mockReset();
  putMock.mockClear();
});

describe('editorPrefs store — mastheadFrozen', () => {
  it('defaults to unfrozen', () => {
    expect(isMastheadFrozen()).toBe(false);
  });

  it('sets, toggles and reads the preference', () => {
    setMastheadFrozen(true);
    expect(isMastheadFrozen()).toBe(true);
    toggleMastheadFrozen();
    expect(isMastheadFrozen()).toBe(false);
  });

  it('saves to the workspace "editor" document', async () => {
    await openWorkspace();
    setMastheadFrozen(true);
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenCalledWith('editor', { mastheadFrozen: true, dropCap: true, newNotePicture: 'off' }, '/ws/a');
  });
});

describe('editorPrefs store — newNotePicture', () => {
  it('is off until chosen, also for a value it does not know', async () => {
    expect(getNewNotePicture()).toBe('off');
    await openWorkspace({ editor: { newNotePicture: 'moon' } });
    expect(getNewNotePicture()).toBe('off');
  });

  it('is saved in the workspace and read back', async () => {
    await openWorkspace({ editor: { newNotePicture: 'uploads' } });
    expect(getNewNotePicture()).toBe('uploads');
    setNewNotePicture('both');
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenCalledWith('editor', { mastheadFrozen: false, dropCap: true, newNotePicture: 'both' }, '/ws/a');
  });
});

describe('editorPrefs store — dropCap', () => {
  it('defaults to on', () => {
    expect(isDropCapEnabled()).toBe(true);
  });

  it('sets and saves the preference', async () => {
    await openWorkspace();
    setDropCapEnabled(false);
    expect(isDropCapEnabled()).toBe(false);
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenCalledWith('editor', { mastheadFrozen: false, dropCap: false, newNotePicture: 'off' }, '/ws/a');
  });
});

describe('editorPrefs store — workspace config', () => {
  it('applies the workspace\'s editor and auto-attributes documents', async () => {
    await openWorkspace({
      editor: { mastheadFrozen: true, dropCap: false },
      'auto-attributes': {
        enabled: true,
        rules: [{ id: 'r1', name: '', folders: [{ folder: 'a', attributes: [], tags: ['t'] }] }],
      },
    });
    expect(isMastheadFrozen()).toBe(true);
    expect(isDropCapEnabled()).toBe(false);
    expect(isAutoAttributesEnabled()).toBe(true);
    expect(getAutoAttributeRules()).toEqual([
      { id: 'r1', name: '', folders: [{ folder: 'a', attributes: [], tags: ['t'] }] },
    ]);
  });

  it('falls back to defaults in a workspace with no documents', async () => {
    await openWorkspace({ editor: { mastheadFrozen: true, dropCap: false } }, '/ws/a');
    await openWorkspace({}, '/ws/b');
    expect(isMastheadFrozen()).toBe(false);
    expect(isDropCapEnabled()).toBe(true);
    expect(isAutoAttributesEnabled()).toBe(false);
    expect(getAutoAttributeRules()).toEqual([]);
  });

  it('imports this browser\'s legacy editor prefs', async () => {
    legacy.set('hnotes-masthead-frozen', '1');
    legacy.set('hnotes-drop-cap', '0');
    await openWorkspace();
    expect(isMastheadFrozen()).toBe(true);
    expect(isDropCapEnabled()).toBe(false);
    expect(putMock).toHaveBeenCalledWith('editor', { mastheadFrozen: true, dropCap: false }, '/ws/a');
  });

  it('imports a legacy flat attribute list as one match-all rule', async () => {
    legacy.set('hnotes-auto-attributes-enabled', '1');
    legacy.set('hnotes-auto-attributes', JSON.stringify([{ key: 'status', value: 'draft' }]));
    await openWorkspace();
    expect(isAutoAttributesEnabled()).toBe(true);
    const rules = getAutoAttributeRules();
    expect(rules).toHaveLength(1);
    expect(rules[0].folders).toEqual([{ folder: '', attributes: [{ key: 'status', value: 'draft' }], tags: [] }]);
    expect(putMock).toHaveBeenCalledWith('auto-attributes', expect.objectContaining({ enabled: true }), '/ws/a');
  });

  it('normalizes legacy rule shapes on import', async () => {
    // Middle-era shape: folder globs + rule-level attributes/tags.
    legacy.set(
      'hnotes-auto-attribute-rules',
      JSON.stringify([{ id: 'r1', name: 'm', folders: ['a', 'b'], attributes: [{ key: 'k', value: 'v' }], tags: ['t'] }]),
    );
    await openWorkspace();
    expect(getAutoAttributeRules()).toEqual([
      {
        id: 'r1',
        name: 'm',
        folders: [
          { folder: 'a', attributes: [{ key: 'k', value: 'v' }], tags: ['t'] },
          { folder: 'b', attributes: [{ key: 'k', value: 'v' }], tags: ['t'] },
        ],
      },
    ]);
  });

  it('does not import when the browser has no legacy values', async () => {
    await openWorkspace();
    expect(putMock).not.toHaveBeenCalled();
  });
});

describe('editorPrefs store — auto-attribute rules (§58 expansion)', () => {
  it('defaults to disabled with no rules', () => {
    expect(isAutoAttributesEnabled()).toBe(false);
    expect(getAutoAttributeRules()).toEqual([]);
  });

  it('sets, reads, and saves rules and the enabled flag together', async () => {
    await openWorkspace();
    const rules: AutoAttrRule[] = [
      { id: 'r1', name: '*meeting*', folders: [{ folder: 'projects/**', attributes: [{ key: 'status', value: 'active' }], tags: ['work'] }] },
    ];
    setAutoAttributeRules(rules);
    setAutoAttributesEnabled(true);
    expect(getAutoAttributeRules()).toEqual(rules);
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenCalledTimes(1);
    expect(putMock).toHaveBeenCalledWith('auto-attributes', { enabled: true, rules }, '/ws/a');
  });

  it('resetStore clears rules and the flag', () => {
    setAutoAttributesEnabled(true);
    setAutoAttributeRules([{ id: 'r', name: '', folders: [{ folder: '', attributes: [], tags: ['x'] }] }]);
    resetStore();
    expect(isAutoAttributesEnabled()).toBe(false);
    expect(getAutoAttributeRules()).toEqual([]);
  });
});
