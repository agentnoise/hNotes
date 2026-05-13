import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { EmojiSet } from '@app-types/index';

const defaultSet: EmojiSet = {
  id: 'default',
  name: 'Default',
  groups: [
    { name: 'Objects', emoji: ['📁', '📝', '🎯'] },
    { name: 'People', emoji: ['👤', '👩', '🧑‍💻'] },
  ],
};

const customSet: EmojiSet = {
  id: 'custom',
  name: 'My Set',
  groups: [{ name: 'Test', emoji: ['🧪', '🔬'] }],
};

vi.mock('@api/client', () => ({
  listEmojiSets: vi.fn(() => Promise.resolve([
    { id: 'default', name: 'Default', group_count: 2, emoji_count: 6 },
    { id: 'custom', name: 'My Set', group_count: 1, emoji_count: 2 },
  ])),
  getEmojiSet: vi.fn((id: string) =>
    id === 'default'
      ? Promise.resolve(defaultSet)
      : Promise.resolve(customSet),
  ),
}));

vi.mock('./fileTree.svelte', () => ({
  getCurrentRootPath: vi.fn(() => ''),
}));

import {
  getEmojiSetSummaries,
  getFullEmojiSet,
  loadEmojiSets,
  isEmojiSetsLoaded,
  resetEmojiSetsStore,
} from './emojiSets.svelte';

import {
  listEmojiSets as apiListEmojiSets,
  getEmojiSet as apiGetEmojiSet,
} from '@api/client';

const mockListEmojiSets = vi.mocked(apiListEmojiSets);
const mockGetEmojiSet = vi.mocked(apiGetEmojiSet);

describe('emojiSets store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetEmojiSetsStore();
  });

  it('loads emoji set summaries', async () => {
    mockListEmojiSets.mockResolvedValueOnce([
      { id: 'default', name: 'Default', group_count: 2, emoji_count: 6 },
      { id: 'custom', name: 'My Set', group_count: 1, emoji_count: 2 },
    ]);
    mockGetEmojiSet.mockResolvedValueOnce(defaultSet);
    await loadEmojiSets();
    const summaries = getEmojiSetSummaries();
    expect(summaries).toHaveLength(2);
    expect(summaries[0].id).toBe('default');
    expect(summaries[1].id).toBe('custom');
  });

  it('loads default emoji set on demand', async () => {
    mockGetEmojiSet.mockResolvedValueOnce(defaultSet);
    const set = await getFullEmojiSet('default');
    expect(set.id).toBe('default');
    expect(set.groups).toHaveLength(2);
    expect(set.groups[0].name).toBe('Objects');
  });

  it('caches emoji sets after first load', async () => {
    mockGetEmojiSet.mockResolvedValueOnce(defaultSet);
    await getFullEmojiSet('default');
    const set2 = await getFullEmojiSet('default');
    expect(set2.id).toBe('default');
    expect(mockGetEmojiSet).toHaveBeenCalledTimes(1);
  });

  it('marks loaded after successful fetch', async () => {
    mockListEmojiSets.mockResolvedValueOnce([]);
    mockGetEmojiSet.mockResolvedValueOnce(defaultSet);
    expect(isEmojiSetsLoaded()).toBe(false);
    await loadEmojiSets();
    expect(isEmojiSetsLoaded()).toBe(true);
  });
});