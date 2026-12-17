import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@api/folderOverview', () => ({ getFolderOverview: vi.fn() }));
vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: () => ({ root_path: '/ws' }),
}));
vi.mock('@stores/tabs.svelte', () => ({ openTab: vi.fn() }));
vi.mock('@stores/fileTree.svelte', () => ({
  getTree: () => [],
  findNodeByPath: vi.fn(() => ({ path: 'Projects/Archived', name: 'Archived', is_dir: true })),
  ensureOverviewNote: vi.fn(() => Promise.resolve('Projects/Archived/.Archived.md')),
}));

import { getFolderOverview, type FolderOverview } from '@api/folderOverview';
import { openTab } from '@stores/tabs.svelte';
import { ensureOverviewNote } from '@stores/fileTree.svelte';
import FolderOverviewPanel from './FolderOverviewPanel.svelte';

const getMock = vi.mocked(getFolderOverview);
const now = Date.now();

function overview(over: Partial<FolderOverview> = {}): FolderOverview {
  return {
    folder: 'Projects',
    name: 'Projects',
    counts: { notes: 3, databases: 1, whiteboards: 0, written_notes: 0, pdfs: 0 },
    last_modified: now,
    recent: [
      { path: 'Projects/Plan.md', name: 'Plan', modified: now },
      { path: 'Projects/Active/Lamp.md', name: 'Lamp', modified: now - 1000 },
    ],
    subfolders: [
      { name: 'Active', path: 'Projects/Active', notes: 2, last_modified: now, overview_path: 'Projects/Active/.Active.md', open_tasks: 3 },
      { name: 'Archived', path: 'Projects/Archived', notes: 0, last_modified: null, overview_path: null, open_tasks: 0 },
    ],
    databases: [{ name: 'Task', path: 'Projects/Active/Task.hnotesdb', rows: 1 }],
    tasks: { open: 12, done: 1, open_items: [{ path: 'Projects/Plan.md', source: 'markdown', line_number: 3, text: 'cut the panels' }] },
    ...over,
  };
}

async function show(o: FolderOverview): Promise<void> {
  getMock.mockResolvedValueOnce(o);
  render(FolderOverviewPanel, { folder: 'Projects' });
  await vi.waitFor(() => expect(screen.getByLabelText('Folder overview')).toBeTruthy());
  await tick();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('FolderOverviewPanel', () => {
  it('asks for the folder in the active workspace', async () => {
    await show(overview());
    expect(getMock).toHaveBeenCalledWith('Projects', '/ws');
  });

  it('shows the stat line with only non-zero kinds', async () => {
    await show(overview());
    const stats = document.querySelector('.fo-stats')!.textContent!;
    expect(stats).toContain('3 notes');
    expect(stats).toContain('2 folders');
    expect(stats).toContain('1 database');
    expect(stats).toContain('12 open tasks');
    expect(stats).not.toContain('whiteboard');
    expect(stats).toContain('updated');
  });

  it('labels nested notes with their sub-path', async () => {
    await show(overview());
    expect(screen.getByText('Plan')).toBeTruthy();
    expect(screen.getByText('Active / Lamp')).toBeTruthy();
    expect(screen.getByText('1 row')).toBeTruthy();
  });

  it('separates every level of a nested path the same way', async () => {
    await show(overview({ recent: [{ path: 'Projects/Active/Desk lamp/Parts.md', name: 'Parts', modified: now }] }));
    expect(screen.getByText('Active / Desk lamp / Parts')).toBeTruthy();
  });

  it("shows a subfolder's open tasks", async () => {
    await show(overview());
    expect(screen.getByText(/2 notes · 3 tasks ·/)).toBeTruthy();
    expect(screen.getByText('0 notes')).toBeTruthy();
  });

  it('shows the total when more tasks are open than listed', async () => {
    await show(overview());
    expect(screen.getByText('Open tasks · 12')).toBeTruthy();
  });

  it('shows database tasks with their status, due date and project', async () => {
    await show(
      overview({
        tasks: {
          open: 2,
          done: 0,
          open_items: [
            { path: 'Projects/Active/Lamp/Task.hnotesdb', source: 'database', row_id: 'row_1', text: 'Wire the socket', status: 'In Progress', due: '2001-01-01' },
            { path: 'Projects/Plan.md', source: 'markdown', line_number: 3, text: 'cut the panels' },
          ],
        },
      }),
    );
    const meta = screen.getByText(/^In Progress · overdue · .* · Lamp$/);
    expect(meta.classList.contains('overdue')).toBe(true);
    await fireEvent.click(screen.getByText('Wire the socket'));
    expect(openTab).toHaveBeenCalledWith('Projects/Active/Lamp/Task.hnotesdb', { preview: true });
  });

  it('opens notes, databases and subfolder overviews', async () => {
    await show(overview());
    await fireEvent.click(screen.getByText('Plan'));
    expect(openTab).toHaveBeenCalledWith('Projects/Plan.md', { preview: true });
    await fireEvent.click(screen.getByText('Active'));
    expect(openTab).toHaveBeenCalledWith('Projects/Active/.Active.md', { preview: true });
    await fireEvent.click(screen.getByText('Active / Task'));
    expect(openTab).toHaveBeenCalledWith('Projects/Active/Task.hnotesdb', { preview: true });
  });

  it('creates the overview for a subfolder that has none', async () => {
    await show(overview());
    await fireEvent.click(screen.getByText('Archived'));
    expect(ensureOverviewNote).toHaveBeenCalledWith(expect.objectContaining({ path: 'Projects/Archived' }), { preview: true });
  });

  it('says so when the folder is empty', async () => {
    await show(overview({
      counts: { notes: 0, databases: 0, whiteboards: 0, written_notes: 0, pdfs: 0 },
      last_modified: null,
      recent: [],
      subfolders: [],
      databases: [],
      tasks: { open: 0, done: 0, open_items: [] },
    }));
    expect(screen.getByText('This folder is empty.')).toBeTruthy();
    expect(document.querySelector('.fo-stats')!.textContent).toContain('0 notes');
  });
});
