import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@components/DailyNoteEmbed.svelte', async () => ({
  default: (await import('./TodayView.stub.svelte')).default,
}));
vi.mock('@api/folderOverview', () => ({ getFolderOverview: vi.fn() }));
vi.mock('@stores/workspaceStore.svelte', () => ({ getActiveWorkspace: () => ({ root_path: '/ws' }) }));
vi.mock('@stores/tabs.svelte', () => ({ openTab: vi.fn(), tabName: (p: string) => p.split('/').pop()!.replace(/\.md$/, '') }));
const existing = new Set<string>();
vi.mock('@stores/fileTree.svelte', () => ({
  getTree: () => [],
  findNodeByPath: vi.fn(() => null),
  ensureOverviewNote: vi.fn(),
  pathExists: (p: string) => existing.has(p),
}));
const pins = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('@stores/pins.svelte', () => ({ getPins: () => pins.list, unpin: vi.fn() }));
const prefs = vi.hoisted(() => ({ projects: 'Projects/Active' as string | null, reading: null as string | null }));
vi.mock('@stores/todayPrefs.svelte', () => ({
  resolveProjectsFolder: () => prefs.projects,
  resolveReadingFolder: () => prefs.reading,
  todayTaskOptions: () => ({ skipArchivedTasks: true, taskFolders: [], skipTaskFolders: ['Projects/Potential Projects'] }),
}));
vi.mock('@stores/settings.svelte', () => ({ requestOpenSettings: vi.fn() }));

import { getFolderOverview, type FolderOverview } from '@api/folderOverview';
import { openTab } from '@stores/tabs.svelte';
import { unpin } from '@stores/pins.svelte';
import { requestOpenSettings } from '@stores/settings.svelte';
import TodayView from './TodayView.svelte';

const now = Date.now();
const empty = (folder: string): FolderOverview => ({
  folder,
  name: folder,
  counts: { notes: 0, databases: 0, whiteboards: 0, written_notes: 0, pdfs: 0 },
  last_modified: null,
  recent: [],
  subfolders: [],
  databases: [],
  tasks: { open: 0, done: 0, open_items: [] },
});

function serve(byFolder: Record<string, Partial<FolderOverview>>): void {
  vi.mocked(getFolderOverview).mockImplementation(async (folder: string) => ({ ...empty(folder), ...(byFolder[folder] ?? {}) }));
}

async function show(): Promise<void> {
  render(TodayView);
  await vi.waitFor(() => expect(getFolderOverview).toHaveBeenCalled());
  await tick();
  await tick();
}

beforeEach(() => {
  vi.clearAllMocks();
  existing.clear();
  pins.list = [];
  prefs.projects = 'Projects/Active';
  prefs.reading = null;
});

describe('TodayView', () => {
  it("shows today's date and the daily note", async () => {
    serve({});
    await show();
    const weekday = new Date().toLocaleDateString(undefined, { weekday: 'long' });
    expect(screen.getByText(weekday)).toBeTruthy();
    expect(screen.getByTestId('daily-embed-stub')).toBeTruthy();
  });

  it('lists active projects, newest first, with notes and tasks', async () => {
    serve({
      'Projects/Active': {
        subfolders: [
          { name: 'Lamp', path: 'Projects/Active/Lamp', notes: 1, last_modified: now - 5000, overview_path: null, open_tasks: 0 },
          { name: 'Walnut box', path: 'Projects/Active/Walnut box', notes: 3, last_modified: now, overview_path: 'Projects/Active/Walnut box/.Walnut box.md', open_tasks: 2 },
        ],
      },
    });
    await show();
    const names = [...document.querySelectorAll('[aria-label="Active projects"] .stat-name')].map((e) => e.textContent);
    expect(names).toEqual(['Walnut box', 'Lamp']);
    expect(screen.getByText(/3 notes · 2 tasks/)).toBeTruthy();
    await fireEvent.click(screen.getByText('Walnut box'));
    expect(openTab).toHaveBeenCalledWith('Projects/Active/Walnut box/.Walnut box.md', { preview: true });
  });

  it('offers Settings when no projects folder exists', async () => {
    prefs.projects = null;
    serve({});
    await show();
    await fireEvent.click(screen.getAllByText('Choose one in Settings')[0]);
    expect(requestOpenSettings).toHaveBeenCalledWith('today');
  });

  it('lists workspace open tasks and recent notes', async () => {
    serve({
      '': {
        tasks: {
          open: 14,
          done: 0,
          open_items: [
            { path: 'Projects/Active/Knotbloom/task.hnotesdb', source: 'database', row_id: 'row_1', text: 'Generate Gcode', status: 'To Do' },
            { path: 'Projects/Plan.md', source: 'markdown', line_number: 2, text: 'Order hinges' },
          ],
        },
        recent: [{ path: 'Journal/2026/Day.md', name: 'Day', modified: now }],
      },
    });
    await show();
    expect(screen.getByText('Order hinges')).toBeTruthy();
    expect(screen.getByText('Plan')).toBeTruthy();
    expect(screen.getByText('To Do · Knotbloom')).toBeTruthy();
    // Today asks only for the tasks its settings allow.
    expect(getFolderOverview).toHaveBeenCalledWith('', '/ws', {
      skipArchivedTasks: true,
      taskFolders: [],
      skipTaskFolders: ['Projects/Potential Projects'],
    });
    expect(screen.getByText('Open tasks · 14')).toBeTruthy();
    expect(screen.getByText('Journal / 2026 / Day')).toBeTruthy();
  });

  it('lists pins, marks missing ones and unpins', async () => {
    pins.list = ['Notes/Ideas.md', 'Projects/.Projects.md', 'Gone.md'];
    existing.add('Notes/Ideas.md');
    existing.add('Projects/.Projects.md');
    serve({});
    await show();
    expect(screen.getByText('Ideas')).toBeTruthy();
    expect(screen.getByText('Projects')).toBeTruthy();
    expect(screen.getByText('folder')).toBeTruthy();
    expect(screen.getByText('missing')).toBeTruthy();
    await fireEvent.click(screen.getByLabelText('Unpin Gone'));
    expect(unpin).toHaveBeenCalledWith('Gone.md');
  });
});
