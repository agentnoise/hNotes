import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/client', () => ({
  getIcons: vi.fn(() => Promise.resolve({ 'notes.md': '📝' })),
  setIcon: vi.fn((path: string, icon: string | null) =>
    Promise.resolve({ path, icon })),
  removeIcon: vi.fn(() => Promise.resolve()),
}));

vi.mock('./fileTree.svelte', () => ({
  getCurrentRootPath: vi.fn(() => ''),
  refreshTree: vi.fn(() => Promise.resolve()),
}));

import {
  getIconsMap,
  getIconForPath,
  loadIcons,
  setIconForPath,
  removeIconForPath,
  resetIconsStore,
} from './icons.svelte';

import {
  getIcons as apiGetIcons,
  setIcon as apiSetIcon,
  removeIcon as apiRemoveIcon,
} from '@api/client';

const mockGetIcons = vi.mocked(apiGetIcons);
const mockSetIcon = vi.mocked(apiSetIcon);
const mockRemoveIcon = vi.mocked(apiRemoveIcon);

describe('icons store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetIconsStore();
  });

  it('loads icons and returns them from getIconsMap', async () => {
    mockGetIcons.mockResolvedValueOnce({ 'notes.md': '📝', 'projects': '🎯' });
    await loadIcons();
    expect(getIconsMap()).toEqual({ 'notes.md': '📝', 'projects': '🎯' });
  });

  it('returns null for paths without icons', () => {
    expect(getIconForPath('unknown.md')).toBeNull();
  });

  it('returns icon for known paths', async () => {
    mockGetIcons.mockResolvedValueOnce({ 'notes.md': '📝' });
    await loadIcons();
    expect(getIconForPath('notes.md')).toBe('📝');
  });

  it('calls setIcon API and refreshes tree', async () => {
    mockSetIcon.mockResolvedValueOnce({ path: 'ideas.md', icon: '💡' });
    await setIconForPath('ideas.md', '💡');
    expect(mockSetIcon).toHaveBeenCalledWith('ideas.md', '💡', undefined);
  });

  it('calls removeIcon API for null icon and refreshes tree', async () => {
    await removeIconForPath('notes.md');
    expect(mockRemoveIcon).toHaveBeenCalledWith('notes.md', undefined);
  });
});