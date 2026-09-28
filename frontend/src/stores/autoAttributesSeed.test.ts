/**
 * §58 "Run now" — runAutoAttributesNow applies the current rules retroactively
 * to every existing markdown note, non-destructively. The merge logic
 * (@utils/autoAttributes) is exercised for real; only the API + stores are
 * mocked.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { runAutoAttributesNow } from '@stores/autoAttributesSeed';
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
