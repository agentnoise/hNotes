import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/workspaceConfig', () => ({
  getWorkspaceConfig: vi.fn(),
  putWorkspaceConfig: vi.fn(() => Promise.resolve()),
}));
const existing = new Set<string>();
vi.mock('@stores/fileTree.svelte', () => ({
  pathExists: (p: string) => existing.has(p),
}));

import { getWorkspaceConfig, putWorkspaceConfig } from '@api/workspaceConfig';
import { loadWorkspaceConfig, flushWorkspaceConfig, resetStore as resetConfig } from '@stores/workspaceConfig.svelte';
import {
  getProjectsFolderSetting,
  getTaskFolders,
  getSkipArchivedTasks,
  setProjectsFolder,
  setTaskFolders,
  setSkipTaskFolders,
  setSkipArchivedTasks,
  todayTaskOptions,
  setReadingFolder,
  resolveProjectsFolder,
  resolveReadingFolder,
  resetStore,
} from '@stores/todayPrefs.svelte';

const getMock = vi.mocked(getWorkspaceConfig);
const putMock = vi.mocked(putWorkspaceConfig);

async function open(docs: Record<string, unknown> = {}): Promise<void> {
  getMock.mockResolvedValueOnce(docs);
  await loadWorkspaceConfig('/ws');
}

beforeEach(() => {
  existing.clear();
  resetConfig();
  resetStore();
  getMock.mockReset();
  putMock.mockClear();
});

describe('todayPrefs', () => {
  it('picks the first default folder that exists when unset', async () => {
    await open();
    expect(resolveProjectsFolder()).toBeNull();
    existing.add('Projects');
    expect(resolveProjectsFolder()).toBe('Projects');
    existing.add('Projects/Active');
    expect(resolveProjectsFolder()).toBe('Projects/Active');
    existing.add('Learning');
    expect(resolveReadingFolder()).toBe('Learning');
  });

  it('uses the configured folder as given', async () => {
    await open({ today: { projectsFolder: '/Work/Clients/', readingFolder: 'Books' } });
    expect(getProjectsFolderSetting()).toBe('Work/Clients');
    expect(resolveProjectsFolder()).toBe('Work/Clients');
    expect(resolveReadingFolder()).toBe('Books');
  });

  it('saves changes to the workspace', async () => {
    await open();
    setProjectsFolder(' Projects/Active ');
    setReadingFolder('Books');
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenLastCalledWith(
      'today',
      { projectsFolder: 'Projects/Active', readingFolder: 'Books', taskFolders: [], skipTaskFolders: [], skipArchivedTasks: true },
      '/ws',
    );
  });

  it('ignores a malformed document', async () => {
    await open({ today: 'nope' });
    expect(getProjectsFolderSetting()).toBe('');
  });

  it('keeps task folder settings, cleaned and de-duplicated', async () => {
    await open({ today: { taskFolders: ['/Projects/Active/', 'Journal', 'Journal', 7, ''], skipArchivedTasks: false } });
    expect(getTaskFolders()).toEqual(['Projects/Active', 'Journal']);
    expect(getSkipArchivedTasks()).toBe(false);
    setSkipTaskFolders([' Projects/Potential Projects ']);
    setSkipArchivedTasks(true);
    expect(todayTaskOptions()).toEqual({
      skipArchivedTasks: true,
      taskFolders: ['Projects/Active', 'Journal'],
      skipTaskFolders: ['Projects/Potential Projects'],
    });
    setTaskFolders([]);
    await flushWorkspaceConfig();
    expect(putMock).toHaveBeenLastCalledWith(
      'today',
      expect.objectContaining({ taskFolders: [], skipTaskFolders: ['Projects/Potential Projects'], skipArchivedTasks: true }),
      '/ws',
    );
  });

  it('skips archived tasks by default', async () => {
    await open();
    expect(todayTaskOptions()).toEqual({ skipArchivedTasks: true, taskFolders: [], skipTaskFolders: [] });
  });
});
