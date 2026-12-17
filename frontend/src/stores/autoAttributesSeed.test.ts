/**
 * §58 "Run now" — runAutoAttributesNow applies the current rules retroactively
 * to every existing markdown note, non-destructively. The merge logic
 * (@utils/autoAttributes) is exercised for real; only the API + stores are
 * mocked.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  runAutoAttributesNow,
  contextFor,
  overviewNotePath,
  isOverviewNotePath,
  seedFolderOverview,
  seedNewNoteContent,
} from '@stores/autoAttributesSeed';
import type { FileNode } from '@app-types/index';
import type { AutoAttrRule } from '@utils/autoAttributes';

const { mockGetFileTree, mockGetNote, mockUpdateNote, mockGetRules } = vi.hoisted(() => ({
  mockGetFileTree: vi.fn(),
  mockGetNote: vi.fn(),
  mockUpdateNote: vi.fn(),
  mockGetRules: vi.fn(),
}));

vi.mock('@api/client', () => ({
  getFileTree: mockGetFileTree,
  getNote: mockGetNote,
  updateNote: mockUpdateNote,
}));

vi.mock('@stores/editorPrefs.svelte', () => ({
  getAutoAttributeRules: mockGetRules,
  isAutoAttributesEnabled: () => true,
}));

vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: () => ({ name: 'ws' }),
}));

function node(partial: Partial<FileNode> & { path: string; is_dir: boolean }): FileNode {
  return { name: partial.path.split('/').pop() ?? '', children: null, ...partial } as FileNode;
}

describe('runAutoAttributesNow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('no-ops when there are no rules', async () => {
    mockGetRules.mockReturnValue([]);
    const res = await runAutoAttributesNow('/root');
    expect(res).toEqual({ scanned: 0, updated: 0, failed: 0 });
    expect(mockGetFileTree).not.toHaveBeenCalled();
  });

  it('applies a folder-scoped rule only to matching markdown notes', async () => {
    const rule: AutoAttrRule = {
      id: 'r1',
      name: '',
      folders: [{ folder: 'inbox', attributes: [], tags: ['auto'] }],
    };
    mockGetRules.mockReturnValue([rule]);

    // Tree: a matching note, a non-matching note, a database (skipped), a folder.
    mockGetFileTree.mockResolvedValue([
      node({
        path: 'inbox',
        is_dir: true,
        children: [node({ path: 'inbox/a.md', is_dir: false })],
      }),
      node({ path: 'other/b.md', is_dir: false }),
      node({ path: 'data.hnotesdb', is_dir: false, is_database: true }),
    ]);
    mockGetNote.mockResolvedValue({ content: '# body', modified: 111 });
    mockUpdateNote.mockResolvedValue(undefined);

    const res = await runAutoAttributesNow('/root');

    // Two .md notes scanned (db skipped); only inbox/a.md matched → 1 update.
    expect(res.scanned).toBe(2);
    expect(res.updated).toBe(1);
    expect(res.failed).toBe(0);
    expect(mockGetNote).not.toHaveBeenCalledWith('data.hnotesdb', '/root');
    expect(mockUpdateNote).toHaveBeenCalledTimes(1);
    const [path, payload] = mockUpdateNote.mock.calls[0];
    expect(path).toBe('inbox/a.md');
    expect(payload.content).toContain('auto'); // the tag was added
    expect(payload.expected_modified).toBe(111);
  });

  it('counts a failed note and keeps going', async () => {
    mockGetRules.mockReturnValue([
      { id: 'r', name: '', folders: [{ folder: '', attributes: [], tags: ['t'] }] } as AutoAttrRule,
    ]);
    mockGetFileTree.mockResolvedValue([
      node({ path: 'a.md', is_dir: false }),
      node({ path: 'b.md', is_dir: false }),
    ]);
    mockGetNote
      .mockRejectedValueOnce(new Error('read boom'))
      .mockResolvedValueOnce({ content: '# b', modified: 1 });
    mockUpdateNote.mockResolvedValue(undefined);

    const res = await runAutoAttributesNow('/root');
    expect(res.scanned).toBe(2);
    expect(res.failed).toBe(1);
    expect(res.updated).toBe(1);
  });
});

describe('folder overview notes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('overviewNotePath mirrors the backend naming', () => {
    expect(overviewNotePath('projects')).toBe('projects/.projects.md');
    expect(overviewNotePath('clients/acme')).toBe('clients/acme/.acme.md');
    expect(overviewNotePath('/clients/acme/')).toBe('clients/acme/.acme.md');
  });

  it('isOverviewNotePath recognises only a folder\'s own overview note', () => {
    expect(isOverviewNotePath('projects/.projects.md')).toBe(true);
    expect(isOverviewNotePath('clients/acme/.acme.md')).toBe(true);
    expect(isOverviewNotePath('clients/acme/.other.md')).toBe(false);
    expect(isOverviewNotePath('clients/acme/acme.md')).toBe(false);
    expect(isOverviewNotePath('.root.md')).toBe(false);
    expect(isOverviewNotePath('projects/Alpha.md')).toBe(false);
  });

  it('contextFor treats an overview note as named after its folder', () => {
    expect(contextFor('clients/acme/.acme.md')).toMatchObject({ title: 'acme', folder: 'clients/acme' });
    // A dot-note that is NOT the folder's overview keeps its own name.
    expect(contextFor('clients/acme/.other.md')).toMatchObject({ title: '.other', folder: 'clients/acme' });
    expect(contextFor('clients/acme/note.md')).toMatchObject({ title: 'note', folder: 'clients/acme' });
  });

  it('seeds a new overview note with the folder-scoped rule and folder-name title', () => {
    mockGetRules.mockReturnValue([
      {
        id: 'r',
        name: 'acme',
        folders: [{ folder: 'clients/*', attributes: [{ key: 'client', value: '{{title}}' }], tags: ['client'] }],
      } as AutoAttrRule,
    ]);
    const out = seedNewNoteContent('', 'clients/acme/.acme.md');
    expect(out).toContain('client: acme');
    expect(out).toMatch(/tags:[\s\S]*client/);
  });

  it('seedFolderOverview read-merge-writes the backend-created overview', async () => {
    mockGetRules.mockReturnValue([
      { id: 'r', name: '', folders: [{ folder: 'inbox', attributes: [], tags: ['auto'] }] } as AutoAttrRule,
    ]);
    mockGetNote.mockResolvedValue({ content: '', modified: 5 });
    mockUpdateNote.mockResolvedValue(undefined);

    await seedFolderOverview('inbox', '/root');

    expect(mockGetNote).toHaveBeenCalledWith('inbox/.inbox.md', '/root');
    const [path, payload, root] = mockUpdateNote.mock.calls[0];
    expect(path).toBe('inbox/.inbox.md');
    expect(payload.content).toContain('auto');
    expect(payload.expected_modified).toBe(5);
    expect(root).toBe('/root');
  });

  it('seedFolderOverview swallows failures', async () => {
    mockGetRules.mockReturnValue([
      { id: 'r', name: '', folders: [{ folder: '', attributes: [], tags: ['t'] }] } as AutoAttrRule,
    ]);
    mockGetNote.mockRejectedValue(new Error('missing'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(seedFolderOverview('x')).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it('Run now includes overview notes via overview_path', async () => {
    mockGetRules.mockReturnValue([
      { id: 'r', name: '', folders: [{ folder: 'inbox', attributes: [], tags: ['auto'] }] } as AutoAttrRule,
    ]);
    mockGetFileTree.mockResolvedValue([
      node({
        path: 'inbox',
        is_dir: true,
        overview_path: 'inbox/.inbox.md',
        children: [node({ path: 'inbox/a.md', is_dir: false })],
      }),
    ]);
    mockGetNote.mockResolvedValue({ content: '# body', modified: 1 });
    mockUpdateNote.mockResolvedValue(undefined);

    const res = await runAutoAttributesNow('/root');
    expect(res.scanned).toBe(2);
    expect(res.updated).toBe(2);
    expect(mockUpdateNote.mock.calls.map((c) => c[0])).toEqual(['inbox/.inbox.md', 'inbox/a.md']);
  });
});
