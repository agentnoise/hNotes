import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ folder: 'Projects/Active' as string | null }));
vi.mock('@api/templates', () => ({ createProject: vi.fn() }));
vi.mock('./workspaceStore.svelte', () => ({ getActiveWorkspace: () => ({ root_path: '/ws' }) }));
vi.mock('./todayPrefs.svelte', () => ({
  resolveProjectsFolder: () => h.folder,
  DEFAULT_PROJECTS_FOLDERS: ['Projects/Active', 'Projects'],
}));
vi.mock('./fileTree.svelte', () => ({ refreshTree: vi.fn(async () => {}) }));
vi.mock('./tabs.svelte', () => ({ openTab: vi.fn() }));
vi.mock('./toast.svelte', () => ({ showToast: vi.fn() }));

import { createProject } from '@api/templates';
import { ApiRequestError } from '@api/client';
import { openTab } from './tabs.svelte';
import { showToast } from './toast.svelte';
import {
  openNewProject,
  isNewProjectOpen,
  newProjectFolder,
  submitNewProject,
} from './newProject.svelte';

beforeEach(() => {
  vi.clearAllMocks();
  h.folder = 'Projects/Active';
});

describe('newProject', () => {
  it("creates in Today's projects folder and opens the page", async () => {
    vi.mocked(createProject).mockResolvedValue({
      path: 'Projects/Active/Kiln',
      page: 'Projects/Active/Kiln/.Kiln.md',
      template_created: false,
    });
    openNewProject();
    expect(await submitNewProject('  Kiln ')).toBeNull();
    expect(createProject).toHaveBeenCalledWith('Kiln', 'Projects/Active', '/ws');
    expect(openTab).toHaveBeenCalledWith('Projects/Active/Kiln/.Kiln.md');
    expect(isNewProjectOpen()).toBe(false);
    expect(showToast).toHaveBeenCalledWith('Created Kiln');
  });

  it('mentions the template the first time', async () => {
    vi.mocked(createProject).mockResolvedValue({ path: 'p', page: 'p/.p.md', template_created: true });
    await submitNewProject('Desk');
    expect(vi.mocked(showToast).mock.calls[0][0]).toMatch(/"Project" template/);
  });

  it('falls back to Projects/Active when no projects folder exists', () => {
    h.folder = null;
    expect(newProjectFolder()).toBe('Projects/Active');
  });

  it('rejects empty names and slashes without calling the server', async () => {
    expect(await submitNewProject('  ')).toMatch(/name/);
    expect(await submitNewProject('a/b')).toMatch(/can't contain/);
    expect(createProject).not.toHaveBeenCalled();
  });

  it('shows the server error and stays open', async () => {
    openNewProject();
    vi.mocked(createProject).mockRejectedValue(
      new ApiRequestError(409, { error: 'A folder with that name already exists here' }),
    );
    expect(await submitNewProject('Kiln')).toBe('A folder with that name already exists here');
    expect(isNewProjectOpen()).toBe(true);
  });
});
