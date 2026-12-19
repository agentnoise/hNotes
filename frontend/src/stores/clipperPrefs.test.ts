import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/workspaceConfig', () => ({
  getWorkspaceConfig: vi.fn(),
  putWorkspaceConfig: vi.fn(() => Promise.resolve()),
}));

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import { loadWorkspaceConfig, flushWorkspaceConfig, resetStore as resetConfig } from '@stores/workspaceConfig.svelte';
import {
  getClipperPrefs,
  setClipperPrefs,
  parseClipperPrefs,
  cleanTags,
  resetStore,
  DEFAULT_FILENAME_TEMPLATE,
} from '@stores/clipperPrefs.svelte';

const getMock = vi.mocked(getWorkspaceConfig);
const putMock = vi.mocked(putWorkspaceConfig);

async function open(docs: Record<string, unknown> = {}): Promise<void> {
  getMock.mockResolvedValueOnce(docs);
  await loadWorkspaceConfig('/ws');
}

beforeEach(() => {
  resetConfig();
  resetStore();
  putMock.mockClear();
});

describe('clipperPrefs', () => {
  it('defaults when the workspace has no clipper settings', async () => {
    await open();
    expect(getClipperPrefs()).toEqual({
      folder: '',
      filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
      defaultTags: [],
      addUrl: true,
      addClippedAt: true,
      quoteSelection: true,
    });
  });

  it('reads and cleans the saved doc', async () => {
    await open({
      'web-clipper': { folder: ' /Clippings/ ', filenameTemplate: ' ', defaultTags: ['a', '#a', ' b '], addUrl: false },
    });
    const p = getClipperPrefs();
    expect(p.folder).toBe('Clippings');
    expect(p.filenameTemplate).toBe(DEFAULT_FILENAME_TEMPLATE);
    expect(p.defaultTags).toEqual(['a', 'b']);
    expect(p.addUrl).toBe(false);
    expect(p.quoteSelection).toBe(true);
  });

  it('saves changes to the web-clipper doc in the shape the backend reads', async () => {
    await open();
    setClipperPrefs({ folder: 'Web/', defaultTags: cleanTags('web, later, web') });
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenLastCalledWith(
      'web-clipper',
      {
        folder: 'Web',
        filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
        defaultTags: ['web', 'later'],
        addUrl: true,
        addClippedAt: true,
        quoteSelection: true,
      },
      '/ws',
    );
  });

  it('parses junk as the defaults', () => {
    expect(parseClipperPrefs('junk').filenameTemplate).toBe(DEFAULT_FILENAME_TEMPLATE);
    expect(cleanTags(42)).toEqual([]);
  });
});
