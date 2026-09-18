import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ApiRequestError } from '@api/client';

const { mockImportNotes, mockRefreshTree, mockGetActiveWorkspace, mockShowToast } = vi.hoisted(() => ({
  mockImportNotes: vi.fn(),
  mockRefreshTree: vi.fn(),
  mockGetActiveWorkspace: vi.fn(),
  mockShowToast: vi.fn(),
}));

vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    importNotes: mockImportNotes,
    ApiRequestError: actual.ApiRequestError,
  };
});

vi.mock('@stores/fileTree.svelte', () => ({
  refreshTree: mockRefreshTree,
}));

vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: mockGetActiveWorkspace,
}));

vi.mock('@stores/toast.svelte', () => ({
  showToast: mockShowToast,
}));

import {
  getIsImporting,
  getImportProgress,
  getImported,
  getFailed,
  getImportError,
  getShowResults,
  startImport,
  dismissResults,
  resetStore,
} from './import.svelte';

import type { ImportResponse } from '@app-types/index';

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  mockGetActiveWorkspace.mockReturnValue(null);
  mockRefreshTree.mockResolvedValue(undefined);
  mockShowToast.mockImplementation(() => {});
});

describe('import store', () => {
  describe('initial state', () => {
    it('starts not importing', () => {
      expect(getIsImporting()).toBe(false);
    });

    it('starts with zero progress', () => {
      expect(getImportProgress()).toEqual({ current: 0, total: 0 });
    });

    it('starts with no imported entries', () => {
      expect(getImported()).toEqual([]);
    });

    it('starts with no failed entries', () => {
      expect(getFailed()).toEqual([]);
    });

    it('starts with no error', () => {
      expect(getImportError()).toBeNull();
    });

    it('starts not showing results', () => {
      expect(getShowResults()).toBe(false);
    });
  });

  describe('startImport', () => {
    it('sends files to importNotes API', async () => {
      const response: ImportResponse = {
        imported: [{ original: 'a.md', actual: 'a.md' }],
        failed: [],
      };
      mockImportNotes.mockResolvedValue(response);
      const files = [new File(['c'], 'a.md')];

      await startImport(files, 'notes');

      expect(mockImportNotes).toHaveBeenCalledWith(files, 'notes', undefined);
    });

    it('sends workspace root when active', async () => {
      mockGetActiveWorkspace.mockReturnValue({ root_path: '/home/user/docs' });
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const files = [new File(['c'], 'a.md')];

      await startImport(files, 'notes');

      expect(mockImportNotes).toHaveBeenCalledWith(files, 'notes', '/home/user/docs');
    });

    it('uses explicit root over workspace root', async () => {
      mockGetActiveWorkspace.mockReturnValue({ root_path: '/home/user/docs' });
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const files = [new File(['c'], 'a.md')];

      await startImport(files, 'notes', '/other/root');

      expect(mockImportNotes).toHaveBeenCalledWith(files, 'notes', '/other/root');
    });

    it('sets progress total to file count', async () => {
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const files = [new File(['a'], 'a.md'), new File(['b'], 'b.md'), new File(['c'], 'c.md')];

      await startImport(files, 'notes');

      expect(getImportProgress().total).toBe(3);
    });

    it('stores imported entries from response', async () => {
      const response: ImportResponse = {
        imported: [
          { original: 'a.md', actual: 'a.md' },
          { original: 'b.md', actual: 'b-2.md' },
        ],
        failed: [],
      };
      mockImportNotes.mockResolvedValue(response);

      await startImport([new File(['a'], 'a.md'), new File(['b'], 'b.md')], 'notes');

      expect(getImported().length).toBe(2);
      expect(getImported()[1].actual).toBe('b-2.md');
    });

    it('stores failed entries from response', async () => {
      const response: ImportResponse = {
        imported: [{ original: 'good.md', actual: 'good.md' }],
        failed: [{ original: '../escape.md', error: 'Path traversal detected' }],
      };
      mockImportNotes.mockResolvedValue(response);

      await startImport([new File(['g'], 'good.md')], 'notes');

      expect(getFailed().length).toBe(1);
      expect(getFailed()[0].error).toBe('Path traversal detected');
    });

    it('refreshes file tree after import', async () => {
      mockImportNotes.mockResolvedValue({ imported: [{ original: 'a.md', actual: 'a.md' }], failed: [] });

      await startImport([new File(['c'], 'a.md')], 'notes');

      expect(mockRefreshTree).toHaveBeenCalled();
    });

    it('shows results after completion', async () => {
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });

      await startImport([new File(['c'], 'a.md')], 'notes');

      expect(getShowResults()).toBe(true);
    });

    it('shows success toast when all files import', async () => {
      mockImportNotes.mockResolvedValue({
        imported: [{ original: 'a.md', actual: 'a.md' }],
        failed: [],
      });

      await startImport([new File(['c'], 'a.md')], 'notes');

      expect(mockShowToast).toHaveBeenCalledWith('1 file imported successfully');
    });

    it('shows partial failure toast', async () => {
      mockImportNotes.mockResolvedValue({
        imported: [{ original: 'a.md', actual: 'a.md' }],
        failed: [{ original: 'b.md', error: 'Error' }],
      });

      await startImport([new File(['a'], 'a.md')], 'notes');

      expect(mockShowToast).toHaveBeenCalledWith('1 imported, 1 failed');
    });

    it('handles API error', async () => {
      const err = new ApiRequestError(404, { error: 'Target path not found' });
      mockImportNotes.mockRejectedValue(err);

      await startImport([new File(['c'], 'a.md')], 'nonexistent');

      expect(getImportError()).toBe('Target path not found');
      expect(getShowResults()).toBe(true);
    });

    it('handles non-API errors', async () => {
      mockImportNotes.mockRejectedValue(new Error('Network error'));

      await startImport([new File(['c'], 'a.md')], 'notes');

      expect(getImportError()).toBe('Network error');
    });

    it('does nothing with empty file list', async () => {
      await startImport([], 'notes');

      expect(mockImportNotes).not.toHaveBeenCalled();
    });

    it('sets isImporting during operation', async () => {
      let resolvePromise!: (value: ImportResponse) => void;
      mockImportNotes.mockImplementation(
        () => new Promise<ImportResponse>((resolve) => { resolvePromise = resolve; }),
      );

      const promise = startImport([new File(['c'], 'a.md')], 'notes');
      expect(getIsImporting()).toBe(true);

      resolvePromise({ imported: [], failed: [] });
      await promise;

      expect(getIsImporting()).toBe(false);
    });

    it('rejects concurrent import when already importing', async () => {
      let resolveFirst!: (value: ImportResponse) => void;
      mockImportNotes.mockImplementation(
        () => new Promise<ImportResponse>((resolve) => { resolveFirst = resolve; }),
      );

      const firstPromise = startImport([new File(['c'], 'a.md')], 'notes');
      expect(getIsImporting()).toBe(true);

      // Second call should be a no-op
      const callCountBefore = mockImportNotes.mock.calls.length;
      await startImport([new File(['d'], 'b.md')], 'notes');
      expect(mockImportNotes.mock.calls.length).toBe(callCountBefore);

      resolveFirst({ imported: [], failed: [] });
      await firstPromise;
    });
  });

  describe('startImport file filtering', () => {
    it('filters to .md files only', async () => {
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const mdFile = new File(['content'], 'note.md');
      const imgFile = new File(['img'], 'image.png');
      const txtFile = new File(['txt'], 'readme.txt');

      await startImport([mdFile, imgFile, txtFile], 'notes');

      expect(mockImportNotes).toHaveBeenCalledWith([mdFile], 'notes', undefined);
    });

    it('filters to .markdown files too', async () => {
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const mdFile = new File(['c'], 'note.markdown');

      await startImport([mdFile], 'notes');

      expect(mockImportNotes).toHaveBeenCalledWith([mdFile], 'notes', undefined);
    });

    it('shows toast when no importable files found', async () => {
      const imgFile = new File(['img'], 'image.png');

      await startImport([imgFile], 'notes');

      expect(mockImportNotes).not.toHaveBeenCalled();
      expect(mockShowToast).toHaveBeenCalledWith('No importable files found (.md, .markdown, .pdf)');
    });

    it('imports PDF files (§55)', async () => {
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const pdf = new File(['%PDF'], 'paper.pdf');

      await startImport([pdf], 'notes');

      expect(mockImportNotes).toHaveBeenCalledWith([pdf], 'notes', undefined);
    });

    it('sets progress total to filtered file count', async () => {
      mockImportNotes.mockResolvedValue({ imported: [], failed: [] });
      const mdFile = new File(['a'], 'a.md');
      const imgFile = new File(['b'], 'b.png');

      await startImport([mdFile, imgFile], 'notes');

      expect(getImportProgress().total).toBe(1);
    });
  });

  describe('dismissResults', () => {
    it('clears results display', async () => {
      mockImportNotes.mockResolvedValue({ imported: [{ original: 'a.md', actual: 'a.md' }], failed: [] });
      await startImport([new File(['c'], 'a.md')], 'notes');
      expect(getShowResults()).toBe(true);

      dismissResults();

      expect(getShowResults()).toBe(false);
      expect(getImported()).toEqual([]);
      expect(getFailed()).toEqual([]);
      expect(getImportError()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('resets all state', async () => {
      mockImportNotes.mockResolvedValue({ imported: [{ original: 'a.md', actual: 'a.md' }], failed: [] });
      await startImport([new File(['c'], 'a.md')], 'notes');

      resetStore();

      expect(getIsImporting()).toBe(false);
      expect(getImportProgress()).toEqual({ current: 0, total: 0 });
      expect(getImported()).toEqual([]);
      expect(getFailed()).toEqual([]);
      expect(getImportError()).toBeNull();
      expect(getShowResults()).toBe(false);
    });
  });
});