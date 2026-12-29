import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/svelte';

const frame = vi.hoisted(() => ({ one: false, both: false }));
vi.mock('@stores/notebook.svelte', () => ({ isOnePage: () => frame.one, usesBothPages: () => frame.both }));
vi.mock('@stores/tabs.svelte', () => ({ openTab: vi.fn(), isVirtualTab: () => false }));
vi.mock('@components/notebook/PlannerLine.svelte', async () => await import('./PlannerLine.stub.svelte'));
vi.mock('@stores/fileTree.svelte', () => ({
  findNodeByPath: () => ({
    path: 'Learning/Reading',
    is_dir: true,
    children: [{ path: 'Learning/Reading/a.pdf' }, { path: 'Learning/Reading/list.hnotesdb' }, { path: 'Learning/Reading/x', is_dir: true, children: [] }],
  }),
}));

import type { FolderOverview } from '@api/folderOverview';
import FolderPlanner from './FolderPlanner.svelte';

const overview: FolderOverview = {
  folder: 'Learning',
  name: 'Learning',
  counts: { notes: 0, databases: 2, whiteboards: 0, written_notes: 0, pdfs: 1 },
  last_modified: null,
  recent: [],
  subfolders: [{ name: 'Reading', path: 'Learning/Reading', notes: 0, last_modified: null, overview_path: null, open_tasks: 2 }],
  databases: [
    { name: 'parts', path: 'Learning/parts.hnotesdb', rows: 3 },
    { name: 'list', path: 'Learning/Reading/list.hnotesdb', rows: 1 },
  ],
  tasks: { open: 0, done: 0, open_items: [] },
};

function show(): string {
  const { container } = render(FolderPlanner, { overview, today: '2026-12-29', nameOf: (_p, name) => name, onOpenFolder: vi.fn(), onChanged: vi.fn() });
  return container.textContent!;
}

beforeEach(() => {
  frame.one = false;
  frame.both = false;
});

describe('FolderPlanner', () => {
  it('leaves out what the left page lists beside it', () => {
    const text = show();
    expect(text).not.toContain('Folders');
    expect(text).not.toContain('parts');
    expect(text).toContain('list');
  });

  it.each(['one', 'both'] as const)('lists everything when it is alone (%s)', (how) => {
    frame[how] = true;
    const text = show();
    expect(text).toContain('Folders');
    expect(text).toContain('parts');
  });

  it('counts a subfolder like Contents does: every file, not only notes', () => {
    frame.one = true;
    expect(show()).toContain('2 files, 2 tasks');
  });
});
