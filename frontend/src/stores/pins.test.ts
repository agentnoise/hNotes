import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/workspaceConfig', () => ({
  getWorkspaceConfig: vi.fn(),
  putWorkspaceConfig: vi.fn(() => Promise.resolve()),
}));

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import { loadWorkspaceConfig, flushWorkspaceConfig, resetStore as resetConfig } from '@stores/workspaceConfig.svelte';
import { getPins, isPinned, pin, unpin, togglePin, renamePinned, resetStore } from '@stores/pins.svelte';

const getMock = vi.mocked(getWorkspaceConfig);
const putMock = vi.mocked(putWorkspaceConfig);

async function open(docs: Record<string, unknown> = {}): Promise<void> {
  getMock.mockResolvedValueOnce(docs);
  await loadWorkspaceConfig('/ws');
}

beforeEach(() => {
  resetConfig();
  resetStore();
  getMock.mockReset();
  putMock.mockClear();
});

describe('pins', () => {
  it('loads (and cleans) the workspace pins', async () => {
    await open({ pins: { paths: ['a.md', 'a.md', 3, '', 'Projects/.Projects.md'] } });
    expect(getPins()).toEqual(['a.md', 'Projects/.Projects.md']);
    expect(isPinned('a.md')).toBe(true);
  });

  it('starts empty with no doc and ignores malformed docs', async () => {
    await open({ pins: 'nope' });
    expect(getPins()).toEqual([]);
  });

  it('pins in order, ignores duplicates, and saves to the workspace', async () => {
    await open();
    pin('a.md');
    pin('b.md');
    pin('a.md');
    expect(getPins()).toEqual(['a.md', 'b.md']);
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenLastCalledWith('pins', { paths: ['a.md', 'b.md'] }, '/ws');
  });

  it('unpins and toggles', async () => {
    await open({ pins: { paths: ['a.md', 'b.md'] } });
    unpin('a.md');
    togglePin('b.md');
    togglePin('c.md');
    expect(getPins()).toEqual(['c.md']);
  });

  it('follows renamed files and folders, including a folder page', async () => {
    await open({ pins: { paths: ['Projects/Box/Plan.md', 'Projects/Box/.Box.md', 'Other.md'] } });
    renamePinned('Projects/Box', 'Archive/Walnut box');
    expect(getPins()).toEqual(['Archive/Walnut box/Plan.md', 'Archive/Walnut box/.Walnut box.md', 'Other.md']);
    renamePinned('Other.md', 'Renamed.md');
    expect(getPins()).toContain('Renamed.md');
  });

  it('does not save when a rename touches no pin', async () => {
    await open({ pins: { paths: ['a.md'] } });
    renamePinned('x.md', 'y.md');
    await flushWorkspaceConfig();
    expect(putMock).not.toHaveBeenCalled();
  });
});
