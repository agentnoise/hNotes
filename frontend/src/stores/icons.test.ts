import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/client', () => ({
  setIcon: vi.fn((path: string, icon: string, _root?: string) =>
    Promise.resolve({ path, icon })),
  removeIcon: vi.fn(() => Promise.resolve()),
}));

vi.mock('./fileTree.svelte', () => ({
  getCurrentRootPath: vi.fn(() => ''),
  refreshTree: vi.fn(() => Promise.resolve()),
}));

import {
  setIconForPath,
  removeIconForPath,
  resetIconsStore,
} from './icons.svelte';

import {
  setIcon as apiSetIcon,
  removeIcon as apiRemoveIcon,
} from '@api/client';

const mockSetIcon = vi.mocked(apiSetIcon);
const mockRemoveIcon = vi.mocked(apiRemoveIcon);

describe('icons store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetIconsStore();
  });

  it('calls setIcon API and refreshes tree', async () => {
    mockSetIcon.mockResolvedValueOnce({ path: 'ideas.md', icon: '💡' });
    await setIconForPath('ideas.md', '💡');
    expect(mockSetIcon).toHaveBeenCalledWith('ideas.md', '💡', undefined);
  });

  it('calls removeIcon for null icon and refreshes tree', async () => {
    await setIconForPath('notes.md', null);
    expect(mockRemoveIcon).toHaveBeenCalledWith('notes.md', undefined);
  });

  it('calls removeIcon API and refreshes tree', async () => {
    await removeIconForPath('notes.md');
    expect(mockRemoveIcon).toHaveBeenCalledWith('notes.md', undefined);
  });
});