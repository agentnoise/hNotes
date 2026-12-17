import { describe, it, expect, beforeEach, vi } from 'vitest';

// Legacy localStorage values (read only, for the one-time import).
const legacy = new Map<string, string>();
vi.mock('@utils/storage', () => ({
  safeGetItem: vi.fn((key: string) => legacy.get(key) ?? null),
  safeSetItem: vi.fn(),
  safeRemoveItem: vi.fn(),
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
} from '@stores/workspaceConfig.svelte';
import {
  loadWhiteboardPrefs,
  saveWhiteboardPrefs,
  sanitizeWhiteboardPrefs,
} from './useWhiteboardPrefs';

const getMock = vi.mocked(getWorkspaceConfig);
const putMock = vi.mocked(putWorkspaceConfig);

async function openWorkspace(docs: Record<string, unknown> = {}, root = '/ws/a'): Promise<void> {
  getMock.mockResolvedValueOnce(docs);
  await loadWorkspaceConfig(root);
}

beforeEach(() => {
  legacy.clear();
  resetConfig();
  getMock.mockReset();
  putMock.mockClear();
});

describe('sanitizeWhiteboardPrefs', () => {
  it('keeps a full valid prefs blob', () => {
    expect(sanitizeWhiteboardPrefs({ width: 5, color: '#abc', style: 'dashed', globalSketchy: true })).toEqual({
      width: 5,
      color: '#abc',
      style: 'dashed',
      globalSketchy: true,
    });
  });

  it('drops invalid pen style values rather than letting them through', () => {
    const out = sanitizeWhiteboardPrefs({ width: 3, style: 'wiggly', color: '#000' });
    expect(out.style).toBeUndefined();
    expect(out.color).toBe('#000');
  });

  it('drops out-of-range widths', () => {
    expect(sanitizeWhiteboardPrefs({ width: -5 }).width).toBeUndefined();
    expect(sanitizeWhiteboardPrefs({ width: 9999 }).width).toBeUndefined();
  });

  it('returns {} for non-objects', () => {
    expect(sanitizeWhiteboardPrefs('not prefs')).toEqual({});
    expect(sanitizeWhiteboardPrefs(null)).toEqual({});
    expect(sanitizeWhiteboardPrefs([1, 2])).toEqual({});
  });
});

describe('loadWhiteboardPrefs / saveWhiteboardPrefs', () => {
  it('returns {} in a workspace with no saved prefs', async () => {
    await openWorkspace();
    expect(loadWhiteboardPrefs()).toEqual({});
    expect(putMock).not.toHaveBeenCalled();
  });

  it('loads (sanitized) prefs from the workspace document', async () => {
    await openWorkspace({ whiteboard: { width: 7, color: 'new', style: 'wiggly' } });
    expect(loadWhiteboardPrefs()).toEqual({ width: 7, color: 'new' });
  });

  it('saves to the workspace and round-trips through load', async () => {
    await openWorkspace();
    saveWhiteboardPrefs({ width: 6, color: '#789', style: 'dashed', globalSketchy: true });
    expect(loadWhiteboardPrefs()).toEqual({ width: 6, color: '#789', style: 'dashed', globalSketchy: true });
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenCalledWith(
      'whiteboard',
      { width: 6, color: '#789', style: 'dashed', globalSketchy: true },
      '/ws/a',
    );
  });

  it('does not re-send prefs that did not change', async () => {
    await openWorkspace({ whiteboard: { width: 4 } });
    saveWhiteboardPrefs(loadWhiteboardPrefs());
    await flushWorkspaceConfig();
    expect(putMock).not.toHaveBeenCalled();
  });
});

describe('legacy import', () => {
  it('imports hnotes_wb_prefs into a workspace with none', async () => {
    legacy.set('hnotes_wb_prefs', JSON.stringify({ width: 5, color: '#abc' }));
    await openWorkspace();
    expect(loadWhiteboardPrefs()).toEqual({ width: 5, color: '#abc' });
    expect(putMock).toHaveBeenCalledWith('whiteboard', { width: 5, color: '#abc' }, '/ws/a');
  });

  it('falls back to the older hnotes_wb_pen key', async () => {
    legacy.set('hnotes_wb_pen', JSON.stringify({ width: 4, color: '#123', style: 'dotted' }));
    await openWorkspace();
    expect(loadWhiteboardPrefs()).toEqual({ width: 4, color: '#123', style: 'dotted' });
  });

  it('prefers hnotes_wb_prefs over hnotes_wb_pen', async () => {
    legacy.set('hnotes_wb_pen', JSON.stringify({ width: 99, color: 'legacy' }));
    legacy.set('hnotes_wb_prefs', JSON.stringify({ width: 7, color: 'new' }));
    await openWorkspace();
    expect(loadWhiteboardPrefs()).toEqual({ width: 7, color: 'new' });
  });

  it('never overrides prefs the workspace already has', async () => {
    legacy.set('hnotes_wb_prefs', JSON.stringify({ width: 5 }));
    await openWorkspace({ whiteboard: { width: 9 } });
    expect(loadWhiteboardPrefs()).toEqual({ width: 9 });
    expect(putMock).not.toHaveBeenCalled();
  });
});
