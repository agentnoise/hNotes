import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FileNode } from '@app-types/index';
import { ApiRequestError } from '@api/client';

/** Test workspace root — matches what beforeEach sets via setCurrentRootPath */
const TEST_ROOT = '/test-workspace';

// Mock the API client module before importing the store
vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    getFileTree: vi.fn(),
    createNote: vi.fn(),
    deleteNote: vi.fn(),
    moveNote: vi.fn(),
    batchTrash: vi.fn(),
    batchMove: vi.fn(),
    getTags: vi.fn(() => Promise.resolve({ tags: [] })),
    getTagNotes: vi.fn(() => Promise.resolve([])),
    ApiRequestError: actual.ApiRequestError,
  };
});

// Mock the selectedNote store
vi.mock('@stores/selectedNote.svelte', () => ({
  setSelectedPath: vi.fn(),
  getSelectedPath: vi.fn(() => null),
  isSelected: vi.fn(() => false),
  clearSelection: vi.fn(),
  resetStore: vi.fn(),
}));

// Mock the tags store (fileTree calls refreshTags after create/delete/move)
vi.mock('@stores/tags.svelte', () => ({
  setWorkspaceRoot: vi.fn(),
  refreshTags: vi.fn(() => Promise.resolve()),
}));

// Mock the tabs store (fileTree calls openTab to open new notes/overviews in
// a tab, closeTabsUnder on delete and renameTabs on move)
vi.mock('@stores/tabs.svelte', () => ({
  openTab: vi.fn(),
  closeTabsUnder: vi.fn(),
  renameTabs: vi.fn(),
}));

vi.mock('@stores/pdfViewer.svelte', () => ({ flushAnnotations: vi.fn(() => Promise.resolve()) }));

vi.mock('@stores/linkUpdates.svelte', () => ({ applyLinkUpdates: vi.fn() }));

vi.mock('@stores/noteEditor.svelte', () => ({ flushAutoSave: vi.fn(() => Promise.resolve()) }));

import { getToast, handleUndo } from '@stores/toast.svelte';
import { getFileTree, createNote, deleteNote, moveNote, batchTrash, batchMove } from '@api/client';
import {
  getTree,
  isLoading,
  getError,
  getLastErrorStatus,
  isExpanded,
  toggleExpanded,
  expandPath,
  collapsePath,
  refreshTree,
  loadTree,
  invalidateTreeCache,
  getCurrentRootPath,
  setCurrentRootPath,
  createNewNote,
  createNewFolder,
  deleteNode,
  moveNode,
  renameItem,
  trashNodes,
  moveNodes,
  findNodeByPath,
  pathExists,
  ensureOverviewNote,
  getDragSourcePath,
  setDragSourcePath,
  resetStore,
} from './fileTree.svelte';
import { getSelectedPath, isSelected, clearSelection } from '@stores/selectedNote.svelte';
import { openTab, closeTabsUnder, renameTabs } from '@stores/tabs.svelte';
import { flushAutoSave } from '@stores/noteEditor.svelte';
import { applyLinkUpdates } from '@stores/linkUpdates.svelte';
import { refreshTags } from '@stores/tags.svelte';

const mockFileTree: FileNode[] = [
  {
    name: 'notes',
    path: 'notes',
    is_dir: true,
    children: [
      {
        name: 'hello.md',
        path: 'notes/hello.md',
        is_dir: false,
        children: null,
        modified: 1712851200,
        size: 42,
      },
    ],
    modified: 1712851000,
    size: null,
    overview_path: 'notes/.notes.md',
  },
  {
    name: 'projects',
    path: 'projects',
    is_dir: true,
    children: [],
    modified: 1712851000,
    size: null,
    overview_path: null,
  },
  {
    name: 'readme.md',
    path: 'readme.md',
    is_dir: false,
    children: null,
    modified: 1712851200,
    size: 15,
  },
  {
    name: 'Untitled.md',
    path: 'Untitled.md',
    is_dir: false,
    children: null,
    modified: 1712851200,
    size: 0,
  },
  {
    name: 'New Folder',
    path: 'New Folder',
    is_dir: true,
    children: [],
    modified: 1712851000,
    size: null,
  },
];

beforeEach(() => {
  resetStore();
  // Set a workspace root so CRUD operations' internal refreshTree() calls work.
  // Tests that specifically test empty-root behavior can clear it manually.
  setCurrentRootPath('/test-workspace');
  vi.clearAllMocks();
  vi.mocked(getFileTree).mockResolvedValue([...mockFileTree]);
  vi.mocked(createNote).mockResolvedValue({ path: 'new-note.md' });
  vi.mocked(deleteNote).mockResolvedValue({
    id: 'trash-id-1',
    original_path: 'note.md',
    is_dir: false,
    deleted_at: '2026-04-13T22:00:00+00:00',
  });
  vi.mocked(moveNote).mockResolvedValue({ path: 'renamed.md', links_updated: ['Plans.md'], links_broken: [] });
});

// ============================================================
// Tree state and loading
// ============================================================

describe('fileTree store', () => {
  describe('initial state', () => {
    it('starts with empty tree', () => {
      expect(getTree()).toEqual([]);
    });

    it('starts not loading', () => {
      expect(isLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });
  });

  describe('refreshTree', () => {
    it('loads the file tree from the API when a workspace root is set', async () => {
      setCurrentRootPath('/home/user/notes');
      await refreshTree();
      expect(getFileTree).toHaveBeenCalled();
      expect(getTree()).toEqual(mockFileTree);
    });

    it('clears the tree when no workspace root is set', async () => {
      // Clear the workspace root to simulate zero-workspace state
      setCurrentRootPath('');
      await refreshTree();
      expect(getFileTree).not.toHaveBeenCalled();
      expect(getTree()).toEqual([]);
    });

    it('sets loading state during refresh', async () => {
      setCurrentRootPath('/home/user/notes');
      let loadingDuringRefresh = false;
      vi.mocked(getFileTree).mockImplementation(async () => {
        loadingDuringRefresh = isLoading();
        return [...mockFileTree];
      });

      await refreshTree();
      expect(loadingDuringRefresh).toBe(true);
      expect(isLoading()).toBe(false);
    });

    it('handles API errors', async () => {
      setCurrentRootPath('/home/user/notes');
      vi.mocked(getFileTree).mockRejectedValue(new Error('Network error'));

      await refreshTree();
      expect(getError()).toBe('Network error');
    });

    it('clears error on successful refresh', async () => {
      setCurrentRootPath('/home/user/notes');
      vi.mocked(getFileTree).mockRejectedValueOnce(new Error('Network error'));
      await refreshTree();

      vi.mocked(getFileTree).mockResolvedValue([...mockFileTree]);
      await refreshTree();

      expect(getError()).toBeNull();
      expect(getTree()).toEqual(mockFileTree);
    });
  });

  // ============================================================
  // Expand/collapse
  // ============================================================

  describe('expand/collapse', () => {
    it('folders start collapsed', () => {
      expect(isExpanded('notes')).toBe(false);
    });

    it('toggleExpanded expands a collapsed folder', () => {
      toggleExpanded('notes');
      expect(isExpanded('notes')).toBe(true);
    });

    it('toggleExpanded collapses an expanded folder', () => {
      expandPath('notes');
      toggleExpanded('notes');
      expect(isExpanded('notes')).toBe(false);
    });

    it('expandPath expands a folder', () => {
      expandPath('notes');
      expect(isExpanded('notes')).toBe(true);
    });

    it('collapsePath collapses a folder', () => {
      expandPath('notes');
      collapsePath('notes');
      expect(isExpanded('notes')).toBe(false);
    });

    it('different folders have independent expand state', () => {
      expandPath('notes');
      expect(isExpanded('notes')).toBe(true);
      expect(isExpanded('other')).toBe(false);
    });
  });

  // ============================================================
  // Create operations
  // ============================================================

  describe('createNewNote', () => {
    it('creates a note at root level', async () => {
      const result = await createNewNote(null, 'my-note');
      expect(createNote).toHaveBeenCalledWith({
        path: 'my-note.md',
        content: '',
      }, TEST_ROOT);
      expect(result).toBe('my-note.md');
    });

    it('creates a note inside a folder', async () => {
      await createNewNote('notes', 'new-note');
      expect(createNote).toHaveBeenCalledWith({
        path: 'notes/new-note.md',
        content: '',
      }, TEST_ROOT);
    });

    it('uses Untitled as default name, appending number if exists', async () => {
      // 'Untitled.md' exists in mock data, so default name becomes 'Untitled - 2'
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({
        path: 'Untitled - 2.md',
      });
      await createNewNote(null);
      expect(createNote).toHaveBeenCalledWith({
        path: 'Untitled - 2.md',
        content: '',
      }, TEST_ROOT);
    });

    it('strips .md extension from name if caller already includes it (prevents .md.md)', async () => {
      const result = await createNewNote(null, 'my-note.md');
      expect(createNote).toHaveBeenCalledWith({
        path: 'my-note.md',
        content: '',
      }, TEST_ROOT);
      expect(result).toBe('my-note.md');
    });

    it('strips .md from default Untitled name if passed with extension', async () => {
      vi.mocked(createNote).mockResolvedValue({ path: 'Untitled.md' });
      const result = await createNewNote(null, 'Untitled.md');
      expect(createNote).toHaveBeenCalledWith({
        path: 'Untitled.md',
        content: '',
      }, TEST_ROOT);
      expect(result).toBe('Untitled.md');
    });

    it('selects the new note after creation using locally-constructed path', async () => {
      await createNewNote(null, 'test');
      expect(openTab).toHaveBeenCalledWith('test.md');
    });

    it('selects the new note in subfolder using locally-constructed path', async () => {
      await createNewNote('notes', 'sub-note');
      expect(openTab).toHaveBeenCalledWith('notes/sub-note.md');
    });

    it('auto-expands parent folder', async () => {
      await createNewNote('notes', 'test');
      expect(isExpanded('notes')).toBe(true);
    });

    it('refreshes the tree after creation', async () => {
      await createNewNote(null, 'test');
      expect(getFileTree).toHaveBeenCalled();
    });

    it('handles creation errors', async () => {
      vi.mocked(createNote).mockRejectedValue(new Error('Conflict'));
      const result = await createNewNote(null, 'test');
      expect(result).toBeNull();
      expect(getError()).toBe('Conflict');
    });
  });

  describe('createNewFolder', () => {
    it('creates a folder at root level', async () => {
      const result = await createNewFolder(null, 'my-folder');
      expect(createNote).toHaveBeenCalledWith({
        path: 'my-folder',
        is_folder: true,
      }, TEST_ROOT);
      expect(result).toBe('my-folder');
    });

    it('creates a folder inside another folder', async () => {
      const result = await createNewFolder('notes', 'sub-folder');
      expect(createNote).toHaveBeenCalledWith({
        path: 'notes/sub-folder',
        is_folder: true,
      }, TEST_ROOT);
      expect(result).toBe('notes/sub-folder');
    });
    it('uses New Folder as default name, appending number if exists', async () => {
      // 'New Folder' exists in mock data, so default name becomes 'New Folder - 2'
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({
        path: 'New Folder - 2',
      });
      const result = await createNewFolder(null);
      expect(createNote).toHaveBeenCalledWith({
        path: 'New Folder - 2',
        is_folder: true,
      }, TEST_ROOT);
      expect(result).toBe('New Folder - 2');
    });

    it('handles creation errors', async () => {
      vi.mocked(createNote).mockRejectedValue(new Error('Conflict'));
      const result = await createNewFolder(null, 'test');
      expect(result).toBeNull();
      expect(getError()).toBe('Conflict');
    });

    it('leaves the open page alone, and offers to open the new folder', async () => {
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({ path: 'my-folder' });
      vi.mocked(getFileTree).mockResolvedValue([
        ...mockFileTree,
        { name: 'my-folder', path: 'my-folder', is_dir: true, children: [], overview_path: 'my-folder/.my-folder.md' },
      ]);

      vi.mocked(openTab).mockClear();
      await createNewFolder(null, 'my-folder');
      expect(openTab).not.toHaveBeenCalled();
      expect(getToast()?.message).toBe('Folder "my-folder" created');

      await handleUndo();
      expect(openTab).toHaveBeenCalledWith('my-folder/.my-folder.md', {});
    });
  });

  // ============================================================
  // Renaming in place
  // ============================================================

  describe('renameItem', () => {
    it('keeps the folder and the extension', async () => {
      expect(await renameItem('notes/hello.md', false, 'Bye')).toBe('notes/Bye.md');
      expect(await renameItem('notes', true, 'v1.2')).toBe('v1.2');
    });

    it('does nothing when the name stays the same', async () => {
      expect(await renameItem('notes/hello.md', false, 'hello.md')).toBe('notes/hello.md');
      expect(moveNote).not.toHaveBeenCalled();
    });

    it('adds a number when the name was taken meanwhile, and gives up otherwise', async () => {
      vi.mocked(moveNote).mockRejectedValueOnce(Object.assign(new Error('taken'), { status: 409 }));
      expect(await renameItem('notes/hello.md', false, 'Bye')).toBe('notes/Bye - 2.md');
      vi.mocked(moveNote).mockRejectedValueOnce(Object.assign(new Error('no'), { status: 500 }));
      expect(await renameItem('notes/hello.md', false, 'Bye')).toBeNull();
    });
  });

  // ============================================================
  // Delete operation
  // ============================================================

  describe('deleteNode', () => {
    it('deletes a note and returns trash ID', async () => {
      const result = await deleteNode('notes/hello.md');
      expect(deleteNote).toHaveBeenCalledWith('notes/hello.md', TEST_ROOT);
      expect(result).toBe('trash-id-1');
    });

    it('saves waiting edits before the note goes', async () => {
      await deleteNode('notes/hello.md');
      expect(vi.mocked(flushAutoSave).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deleteNote).mock.invocationCallOrder[0]);
    });

    it('refreshes the tree after deletion', async () => {
      await deleteNode('notes/hello.md');
      expect(getFileTree).toHaveBeenCalled();
    });

    it('clears selection when the deleted note was selected', async () => {
      vi.mocked(isSelected).mockReturnValue(true);
      await deleteNode('notes/hello.md');
      expect(isSelected).toHaveBeenCalledWith('notes/hello.md');
      expect(clearSelection).toHaveBeenCalled();
    });

    it('does not clear selection when a different note was deleted', async () => {
      vi.mocked(isSelected).mockReturnValue(false);
      await deleteNode('notes/other.md');
      expect(clearSelection).not.toHaveBeenCalled();
    });

    it('handles deletion errors', async () => {
      vi.mocked(deleteNote).mockRejectedValue(new Error('Not found'));
      const result = await deleteNode('missing.md');
      expect(result).toBeNull();
      expect(getError()).toBe('Not found');
    });
  });

  // ============================================================
  // Move/rename operation
  // ============================================================

  describe('moveNode', () => {
    it('moves a note to a new path', async () => {
      const result = await moveNode('notes/hello.md', 'notes/goodbye.md');
      expect(moveNote).toHaveBeenCalledWith({
        old_path: 'notes/hello.md',
        new_path: 'notes/goodbye.md',
      }, TEST_ROOT);
      expect(result).toBe(true);
      expect(applyLinkUpdates).toHaveBeenCalledWith(expect.objectContaining({ links_updated: ['Plans.md'] }), 'notes/goodbye.md');
    });

    it('refreshes the tree after move', async () => {
      await moveNode('a.md', 'b.md');
      expect(getFileTree).toHaveBeenCalled();
    });

    it('handles move errors', async () => {
      vi.mocked(moveNote).mockRejectedValue(new Error('Not found'));
      const result = await moveNode('missing.md', 'target.md');
      expect(result).toBe(false);
      expect(getError()).toBe('Not found');
    });

    it('returns false on move failure (Bug 11: selection must not update on failed move)', async () => {
      vi.mocked(moveNote).mockRejectedValue(new Error('Conflict'));
      const result = await moveNode('notes/hello.md', 'target/hello.md');
      expect(result).toBe(false);
      // Caller (FileTreeNode.svelte) checks return value before
      // calling setSelectedPath to avoid 404 on the new path
    });

    it('returns false on 409 already exists (rename duplicate)', async () => {
      vi.mocked(moveNote).mockRejectedValue(new Error('Resource already exists'));
      const result = await moveNode('notes/hello.md', 'notes/existing.md');
      expect(result).toBe(false);
      expect(getError()).toBe('Resource already exists');
    });

    it('sets lastErrorStatus on move failure', async () => {
      const apiError = new ApiRequestError(409, { error: 'Conflict' });
      vi.mocked(moveNote).mockRejectedValue(apiError);
      const result = await moveNode('notes/hello.md', 'notes/existing.md');
      expect(result).toBe(false);
      expect(getLastErrorStatus()).toBe(409);
    });
  });

  describe('moveNodes', () => {
    it('saves edits first, then moves tabs of the items that moved', async () => {
      vi.mocked(batchMove).mockResolvedValue({
        succeeded: ['notes/a.md', 'Box'],
        links_updated: ['Plans.md'],
        links_broken: [],
        failed: [{ path: 'b.md', error: 'Not found' }],
      });
      expect(await moveNodes(['notes/a.md', 'Box', 'b.md'], './Archive/2026/')).toBe(1);
      expect(batchMove).toHaveBeenCalledWith(['notes/a.md', 'Box', 'b.md'], './Archive/2026/', TEST_ROOT);
      expect(vi.mocked(flushAutoSave).mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(batchMove).mock.invocationCallOrder[0]);
      expect(vi.mocked(renameTabs).mock.calls).toEqual([
        ['notes/a.md', 'Archive/2026/a.md'],
        ['Box', 'Archive/2026/Box'],
      ]);
      expect(applyLinkUpdates).toHaveBeenCalledWith(expect.objectContaining({ links_updated: ['Plans.md'] }));
      expect(getFileTree).toHaveBeenCalled();
      expect(refreshTags).toHaveBeenCalled();
    });
  });

  describe('trashNodes', () => {
    it('closes tabs and clears the selection of trashed items only', async () => {
      vi.mocked(getSelectedPath).mockReturnValue('Box/part.md');
      vi.mocked(batchTrash).mockResolvedValue({
        succeeded: ['Box'],
        failed: [{ path: 'b.md', error: 'Not found' }],
      });
      expect(await trashNodes(['Box', 'b.md'])).toBe(1);
      expect(vi.mocked(closeTabsUnder).mock.calls).toEqual([['Box']]);
      expect(clearSelection).toHaveBeenCalledTimes(1);
      expect(refreshTags).toHaveBeenCalled();
    });
  });

  // ============================================================
  // findNodeByPath
  // ============================================================

  describe('findNodeByPath', () => {
    it('returns null for empty tree', () => {
      expect(findNodeByPath('notes')).toBeNull();
    });

    it('finds a root-level note', async () => {
      await refreshTree();
      const node = findNodeByPath('readme.md');
      expect(node).not.toBeNull();
      expect(node?.name).toBe('readme.md');
      expect(node?.is_dir).toBe(false);
    });

    it('finds a root-level folder', async () => {
      await refreshTree();
      const node = findNodeByPath('notes');
      expect(node).not.toBeNull();
      expect(node?.name).toBe('notes');
      expect(node?.is_dir).toBe(true);
    });

    it('finds a nested note inside a folder', async () => {
      await refreshTree();
      const node = findNodeByPath('notes/hello.md');
      expect(node).not.toBeNull();
      expect(node?.name).toBe('hello.md');
      expect(node?.is_dir).toBe(false);
    });

    it('returns null for non-existent path', async () => {
      await refreshTree();
      expect(findNodeByPath('nonexistent.md')).toBeNull();
    });
  });

  // ============================================================
  // pathExists
  // ============================================================

  describe('pathExists', () => {
    it('returns true for existing root note', async () => {
      await refreshTree();
      expect(pathExists('readme.md')).toBe(true);
    });

    it('returns true for existing root folder', async () => {
      await refreshTree();
      expect(pathExists('notes')).toBe(true);
    });

    it('returns false for non-existent path', async () => {
      await refreshTree();
      expect(pathExists('nonexistent.md')).toBe(false);
    });

    it('returns false for empty tree', () => {
      expect(pathExists('readme.md')).toBe(false);
    });

    it("returns true for a folder's overview note when the folder has one", async () => {
      await refreshTree();
      // Overview notes are hidden from the tree; the folder's overview_path says they exist.
      expect(pathExists('notes/.notes.md')).toBe(true);
      expect(pathExists('notes/.other.md')).toBe(false);
    });

    it("returns false for an overview note the folder doesn't have", async () => {
      await refreshTree();
      expect(pathExists('projects/.projects.md')).toBe(false);
    });
  });

  // ============================================================
  // Auto-numbering for duplicate names
  // ============================================================

  describe('Auto-numbering for duplicate names', () => {
    it('createNewNote appends - 2 when Untitled.md already exists', async () => {
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({
        path: 'Untitled - 2.md',
      });
      const result = await createNewNote(null, undefined);
      expect(createNote).toHaveBeenCalledWith({
        path: 'Untitled - 2.md',
        content: '',
      }, TEST_ROOT);
      expect(result).toBe('Untitled - 2.md');
    });

    it('createNewFolder appends - 2 when New Folder already exists', async () => {
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({
        path: 'New Folder - 2',
      });
      const result = await createNewFolder(null, undefined);
      expect(createNote).toHaveBeenCalledWith({
        path: 'New Folder - 2',
        is_folder: true,
      }, TEST_ROOT);
      expect(result).toBe('New Folder - 2');
    });

    it('createNewNote uses provided name without numbering when not conflicting', async () => {
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({
        path: 'my-note.md',
      });
      await createNewNote(null, 'my-note');
      expect(createNote).toHaveBeenCalledWith({
        path: 'my-note.md',
        content: '',
      }, TEST_ROOT);
    });

    it('createNewFolder in subfolder checks only subfolder paths', async () => {
      await refreshTree();
      // Root 'New Folder' exists in mock, but inside 'notes' it doesn't
      vi.mocked(createNote).mockResolvedValue({
        path: 'notes/New Folder',
      });
      const result = await createNewFolder('notes', undefined);
      expect(createNote).toHaveBeenCalledWith({
        path: 'notes/New Folder',
        is_folder: true,
      }, TEST_ROOT);
      expect(result).toBe('notes/New Folder');
    });

    it('createNewNote increments further when multiple duplicates exist', async () => {
      // Add 'Untitled - 2.md' to the mock tree
      const extendedTree: FileNode[] = [
        ...mockFileTree,
        {
          name: 'Untitled - 2.md',
          path: 'Untitled - 2.md',
          is_dir: false,
          children: null,
          modified: 1712851200,
          size: 0,
        },
      ];
      vi.mocked(getFileTree).mockResolvedValue(extendedTree);
      await refreshTree();
      vi.mocked(createNote).mockResolvedValue({
        path: 'Untitled - 3.md',
      });
      const result = await createNewNote(null, undefined);
      expect(createNote).toHaveBeenCalledWith({
        path: 'Untitled - 3.md',
        content: '',
      }, TEST_ROOT);
      expect(result).toBe('Untitled - 3.md');
    });
  });

  // ============================================================
  // Workspace root path
  // ============================================================

  describe('workspace root path', () => {
    it('starts with empty root path after resetStore', () => {
      resetStore();
      expect(getCurrentRootPath()).toBe('');
    });

    it('setCurrentRootPath updates the root path', () => {
      setCurrentRootPath('workspace-a');
      expect(getCurrentRootPath()).toBe('workspace-a');
    });

    it('refreshTree uses current root path when set', async () => {
      setCurrentRootPath('workspace-a');
      await refreshTree();
      expect(getFileTree).toHaveBeenCalledWith('workspace-a');
    });

    it('refreshTree clears tree without API call when root path is empty', async () => {
      setCurrentRootPath('');
      await refreshTree();
      // Empty root = no workspace, so no API call and tree is empty
      expect(getFileTree).not.toHaveBeenCalled();
      expect(getTree()).toEqual([]);
    });

    it('loadTree sends rootPath to getFileTree', async () => {
      await loadTree('workspace-a');
      expect(getFileTree).toHaveBeenCalledWith('workspace-a');
    });

    it('loadTree without argument clears tree without calling getFileTree', async () => {
      // No workspace root = no data to show. loadTree should clear the tree
      // locally without making a network request.
      setCurrentRootPath('workspace-a');
      await loadTree('workspace-a');
      expect(getTree().length).toBeGreaterThan(0);
      await loadTree();
      expect(getFileTree).not.toHaveBeenCalledWith(undefined);
      expect(getTree()).toEqual([]);
    });

    it('loadTree stores the returned tree nodes', async () => {
      await loadTree('workspace-a');
      expect(getTree()).toEqual(mockFileTree);
    });

    it('loadTree handles errors', async () => {
      vi.mocked(getFileTree).mockRejectedValueOnce(new Error('Network error'));
      await loadTree('workspace-a');
      expect(getError()).toBe('Network error');
    });

    it('resetStore clears root path', () => {
      setCurrentRootPath('workspace-a');
      expect(getCurrentRootPath()).toBe('workspace-a');
      resetStore();
      expect(getCurrentRootPath()).toBe('');
    });

    it('CRUD operations pass undefined when root path is empty', async () => {
      setCurrentRootPath('');
      await refreshTree();
      await createNewNote(null, 'test');
      expect(createNote).toHaveBeenCalledWith(expect.objectContaining({ path: 'test.md' }), undefined);
    });

    it('CRUD operations pass current root path when set', async () => {
      setCurrentRootPath('workspace-a');
      await refreshTree();
      await createNewNote(null, 'test');
      expect(createNote).toHaveBeenCalledWith(expect.objectContaining({ path: 'test.md' }), 'workspace-a');
    });
  });

  // ============================================================
  // Tree cache (5s TTL)
  // ============================================================

  describe('tree cache', () => {
    it('caches loadTree response within the TTL window', async () => {
      await loadTree('workspace-a');
      await loadTree('workspace-a');
      expect(getFileTree).toHaveBeenCalledTimes(1);
      expect(getTree()).toEqual(mockFileTree);
    });

    it('re-fetches after the TTL expires', async () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
        await loadTree('workspace-a');
        expect(getFileTree).toHaveBeenCalledTimes(1);

        // 4.9s later — still fresh
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 4, 900));
        await loadTree('workspace-a');
        expect(getFileTree).toHaveBeenCalledTimes(1);

        // 5.1s later — expired
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 5, 100));
        await loadTree('workspace-a');
        expect(getFileTree).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('refreshTree always bypasses the cache', async () => {
      setCurrentRootPath('workspace-a');
      await loadTree('workspace-a');
      expect(getFileTree).toHaveBeenCalledTimes(1);

      await refreshTree();
      await refreshTree();
      expect(getFileTree).toHaveBeenCalledTimes(3);
    });

    it('keeps separate cache entries per rootPath', async () => {
      await loadTree('workspace-a');
      await loadTree('workspace-b');
      expect(getFileTree).toHaveBeenCalledTimes(2);

      // both should now be cached
      await loadTree('workspace-a');
      await loadTree('workspace-b');
      expect(getFileTree).toHaveBeenCalledTimes(2);
    });

    it('invalidateTreeCache(rootPath) drops a single entry', async () => {
      await loadTree('workspace-a');
      await loadTree('workspace-b');
      expect(getFileTree).toHaveBeenCalledTimes(2);

      invalidateTreeCache('workspace-a');
      await loadTree('workspace-a');
      await loadTree('workspace-b'); // still cached
      expect(getFileTree).toHaveBeenCalledTimes(3);
    });

    it('invalidateTreeCache() with no arg drops everything', async () => {
      await loadTree('workspace-a');
      await loadTree('workspace-b');
      expect(getFileTree).toHaveBeenCalledTimes(2);

      invalidateTreeCache();
      await loadTree('workspace-a');
      await loadTree('workspace-b');
      expect(getFileTree).toHaveBeenCalledTimes(4);
    });

    it('failed loads do not populate the cache', async () => {
      vi.mocked(getFileTree).mockRejectedValueOnce(new Error('Network error'));
      await loadTree('workspace-a');
      expect(getError()).toBe('Network error');

      // Second call should retry, not serve a failed-cache entry
      vi.mocked(getFileTree).mockResolvedValueOnce([...mockFileTree]);
      await loadTree('workspace-a');
      expect(getFileTree).toHaveBeenCalledTimes(2);
      expect(getTree()).toEqual(mockFileTree);
    });

    it('resetStore clears the tree cache', async () => {
      await loadTree('workspace-a');
      expect(getFileTree).toHaveBeenCalledTimes(1);

      resetStore();
      await loadTree('workspace-a');
      expect(getFileTree).toHaveBeenCalledTimes(2);
    });
  });

  // ============================================================
  // Overview path handling
  // ============================================================

  describe('overview_path handling', () => {
    it('preserves overview_path on directory nodes from API', async () => {
      await refreshTree();
      const notesDir = findNodeByPath('notes');
      expect(notesDir).not.toBeNull();
      expect(notesDir?.overview_path).toBe('notes/.notes.md');
    });

    it('preserves overview_path: null on directory nodes from API', async () => {
      await refreshTree();
      const projectsDir = findNodeByPath('projects');
      expect(projectsDir).not.toBeNull();
      expect(projectsDir?.overview_path).toBeNull();
    });

    it('file nodes have undefined overview_path when not provided', async () => {
      await refreshTree();
      const readme = findNodeByPath('readme.md');
      expect(readme).not.toBeNull();
      expect(readme?.overview_path).toBeUndefined();
    });
  });

  // ============================================================
  // ensureOverviewNote
  // ============================================================

  describe('ensureOverviewNote', () => {
    it('selects existing overview note when folder has overview_path', async () => {
      await refreshTree();
      const notesDir = findNodeByPath('notes')!;
      const result = await ensureOverviewNote(notesDir);
      expect(result).toBe('notes/.notes.md');
      expect(openTab).toHaveBeenCalledWith('notes/.notes.md', {});
    });

    it('passes the preview option through to openTab', async () => {
      await refreshTree();
      await ensureOverviewNote(findNodeByPath('notes')!, { preview: true });
      expect(openTab).toHaveBeenCalledWith('notes/.notes.md', { preview: true });
    });

    it('creates overview note when folder has null overview_path', async () => {
      await refreshTree();
      const projectsDir = findNodeByPath('projects')!;
      vi.mocked(createNote).mockResolvedValue({ path: 'projects/.projects.md' });

      // After creation, refresh returns tree with overview_path set
      const updatedTree: FileNode[] = [
        {
          name: 'projects',
          path: 'projects',
          is_dir: true,
          children: [],
          modified: 1712851000,
          size: null,
          overview_path: 'projects/.projects.md',
        },
      ];
      vi.mocked(getFileTree).mockResolvedValue(updatedTree);

      const result = await ensureOverviewNote(projectsDir);
      expect(createNote).toHaveBeenCalledWith(
        { path: 'projects/.projects.md', content: '' },
        TEST_ROOT,
      );
      expect(result).toBe('projects/.projects.md');
      expect(openTab).toHaveBeenCalledWith('projects/.projects.md', {});
    });

    it('creates overview note for root-level folder', async () => {
      await refreshTree();
      // New Folder has no overview_path
      const newFolder = findNodeByPath('New Folder')!;
      vi.mocked(createNote).mockResolvedValue({ path: 'New Folder/.New Folder.md' });

      const updatedTree: FileNode[] = [
        {
          name: 'New Folder',
          path: 'New Folder',
          is_dir: true,
          children: [],
          modified: 1712851000,
          size: null,
          overview_path: 'New Folder/.New Folder.md',
        },
      ];
      vi.mocked(getFileTree).mockResolvedValue(updatedTree);

      const result = await ensureOverviewNote(newFolder);
      expect(createNote).toHaveBeenCalledWith(
        { path: 'New Folder/.New Folder.md', content: '' },
        TEST_ROOT,
      );
      expect(result).toBe('New Folder/.New Folder.md');
    });

    it('returns null and does not select when folder creation fails', async () => {
      await refreshTree();
      const projectsDir = findNodeByPath('projects')!;
      vi.mocked(createNote).mockRejectedValue(new Error('Conflict'));

      const result = await ensureOverviewNote(projectsDir);
      expect(result).toBeNull();
      expect(openTab).not.toHaveBeenCalled();
    });

    it('returns null for non-directory nodes', async () => {
      await refreshTree();
      const readme = findNodeByPath('readme.md')!;
      const result = await ensureOverviewNote(readme);
      expect(result).toBeNull();
      expect(openTab).not.toHaveBeenCalled();
    });

    it('passes workspace root path when creating overview note', async () => {
      setCurrentRootPath('workspace-a');
      await refreshTree();
      const projectsDir = findNodeByPath('projects')!;
      vi.mocked(createNote).mockResolvedValue({ path: 'workspace-a/projects/.projects.md' });

      const updatedTree: FileNode[] = [
        {
          name: 'projects',
          path: 'projects',
          is_dir: true,
          children: [],
          overview_path: 'projects/.projects.md',
        },
      ];
      vi.mocked(getFileTree).mockResolvedValue(updatedTree);

      await ensureOverviewNote(projectsDir);
      expect(createNote).toHaveBeenCalledWith(
        { path: 'projects/.projects.md', content: '' },
        'workspace-a',
      );
    });

    it('handles undefined overview_path (missing field) by creating overview', async () => {
      await refreshTree();
      // New Folder has no overview_path field at all (undefined)
      const newFolder = findNodeByPath('New Folder')!;
      expect(newFolder.overview_path).toBeUndefined();

      vi.mocked(createNote).mockResolvedValue({ path: 'New Folder/.New Folder.md' });

      const updatedTree: FileNode[] = [
        {
          name: 'New Folder',
          path: 'New Folder',
          is_dir: true,
          children: [],
          overview_path: 'New Folder/.New Folder.md',
        },
      ];
      vi.mocked(getFileTree).mockResolvedValue(updatedTree);

      const result = await ensureOverviewNote(newFolder);
      expect(createNote).toHaveBeenCalledWith(
        { path: 'New Folder/.New Folder.md', content: '' },
        TEST_ROOT,
      );
      expect(result).toBe('New Folder/.New Folder.md');
    });
  });

  // ============================================================
  // Drag source path (shared state for drag-and-drop)
  // ============================================================

  describe('drag source path', () => {
    it('starts as null after reset', () => {
      resetStore();
      expect(getDragSourcePath()).toBeNull();
    });

    it('setDragSourcePath stores the path', () => {
      setDragSourcePath('notes/hello.md');
      expect(getDragSourcePath()).toBe('notes/hello.md');
    });

    it('setDragSourcePath(null) clears the path', () => {
      setDragSourcePath('notes/hello.md');
      setDragSourcePath(null);
      expect(getDragSourcePath()).toBeNull();
    });

    it('setDragSourcePath overwrites previous value', () => {
      setDragSourcePath('notes/hello.md');
      setDragSourcePath('readme.md');
      expect(getDragSourcePath()).toBe('readme.md');
    });

    it('resetStore clears drag source path', () => {
      setDragSourcePath('notes/hello.md');
      resetStore();
      expect(getDragSourcePath()).toBeNull();
    });
  });
});
