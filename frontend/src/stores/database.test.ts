import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ApiRequestError } from '@api/client';

// Mock the API client module
vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    getDatabase: vi.fn(),
    updateDatabase: vi.fn(),
    createRow: vi.fn(),
    updateRow: vi.fn(),
    deleteRows: vi.fn(),
    restoreRows: vi.fn(),
    ApiRequestError: actual.ApiRequestError,
  };
});

import {
  getDatabase,
  updateDatabase,
  createRow,
  updateRow,
  deleteRows as apiDeleteRows,
  restoreRows as apiRestoreRows,
} from '@api/client';

import { getToast, handleUndo } from '@stores/toast.svelte';
import {
  getCurrentDatabase,
  getCurrentView,
  isLoading,
  getError,
  loadDatabase,
  addRow,
  deleteRows,
  addColumn,
  updateCell,
  updateDatabaseName,
  updateColumn,
  reorderColumns,
  setCountsAsTasks,
  setCurrentView,
  clearDatabase,
  resetStore,
  getWorkspaceRoot,
  setWorkspaceRoot,
  getAnyDbRevision,
  getDbRevision,
} from './database.svelte';

import type { HnotesDatabase, ColumnDefRequest, FilterConfig, ColumnType } from '@app-types/index';

const mockDb: HnotesDatabase = {
  schema: {
    name: 'Test Database',
    columns: [
      { id: 'col_01', name: 'Name', type: 'text' },
      { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
    ],
    default_view: 'table',
    filters: [] as FilterConfig[],
  },
  rows: [
    { id: 'row_01', fields: { col_01: 'Task 1', col_02: 'Todo' }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' },
    { id: 'row_02', fields: { col_01: 'Task 2', col_02: 'Done' }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' },
  ],
  created_at: '2025-01-15T10:30:00Z',
  updated_at: '2025-01-15T10:30:00Z',
};

describe('database store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('starts with null database', () => {
      expect(getCurrentDatabase()).toBeNull();
    });

    it('starts with table view', () => {
      expect(getCurrentView()).toBe('table');
    });

    it('starts with no loading', () => {
      expect(isLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });
  });

  describe('loadDatabase', () => {
    it('loads database from API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');
      expect(getCurrentDatabase()).toEqual(mockDb);
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('sets loading flag during fetch', async () => {
      vi.mocked(getDatabase).mockImplementationOnce(() => new Promise(resolve => setTimeout(resolve, 10)));
      const loadPromise = loadDatabase('test-db');
      expect(isLoading()).toBe(true);
      await loadPromise;
      expect(isLoading()).toBe(false);
    });

    it('handles 404 errors', async () => {
      const error = new ApiRequestError(404, { error: 'Not found' });
      vi.mocked(getDatabase).mockRejectedValueOnce(error);
      await loadDatabase('missing-db');
      expect(getError()).toBe('Database not found');
      expect(getCurrentDatabase()).toBeNull();
    });

    it('handles generic errors', async () => {
      vi.mocked(getDatabase).mockRejectedValueOnce(new Error('Network error'));
      await loadDatabase('test-db');
      expect(getError()).toBe('Network error');
    });
  });

  describe('setCurrentView', () => {
    it('sets view to table', () => {
      setCurrentView('table');
      expect(getCurrentView()).toBe('table');
    });

    it('sets view to kanban', () => {
      setCurrentView('kanban');
      expect(getCurrentView()).toBe('kanban');
    });
  });

  describe('addRow', () => {
    it('adds a row via API and updates local rows', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');

      const newRow = { id: 'row_03', fields: {}, created_at: '2025-01-15T11:00:00Z', updated_at: '2025-01-15T11:00:00Z' };
      vi.mocked(createRow).mockResolvedValueOnce(newRow);

      const result = await addRow('test-db');
      expect(result).toBe('row_03');
      expect(getCurrentDatabase()?.rows).toHaveLength(3);
    });
  });

  describe('deleteRows', () => {
    const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id, fields: {}, created_at: '', updated_at: '' }));
    const ids = () => getCurrentDatabase()?.rows.map((r) => r.id).join('');
    const deleted = [{ ...rows[1], position: 1 }, { ...rows[3], position: 3 }];

    async function open(path: string): Promise<void> {
      vi.mocked(getDatabase).mockResolvedValueOnce({ ...mockDb, rows: [...rows] });
      await loadDatabase(path);
    }

    it('deletes rows, and undo puts them back in place', async () => {
      await open('jobs');
      vi.mocked(apiDeleteRows).mockResolvedValueOnce(deleted);
      expect(await deleteRows('jobs', ['d', 'b'])).toBe(true);
      expect(ids()).toBe('ac');
      expect(getToast()?.message).toBe('2 rows deleted');

      const before = getDbRevision('jobs');
      vi.mocked(apiRestoreRows).mockResolvedValueOnce([rows[1], rows[3]]);
      expect(await handleUndo()).toBe(true);
      expect(apiRestoreRows).toHaveBeenCalledWith('jobs', deleted, undefined);
      expect(ids()).toBe('abcd');
      expect(getDbRevision('jobs')).toBe(before + 1);
    });

    it('undo leaves another database that was opened since alone', async () => {
      await open('jobs');
      vi.mocked(apiDeleteRows).mockResolvedValueOnce(deleted);
      await deleteRows('jobs', ['b', 'd']);
      await open('other');
      vi.mocked(apiRestoreRows).mockResolvedValueOnce([rows[1], rows[3]]);
      await handleUndo();
      expect(ids()).toBe('abcd');
    });

    it('says so when it fails, and keeps the rows and the table on screen', async () => {
      await open('jobs');
      vi.mocked(apiDeleteRows).mockRejectedValueOnce(new Error('Row d not found'));
      expect(await deleteRows('jobs', ['d'])).toBe(false);
      expect(ids()).toBe('abcd');
      expect(getError()).toBeNull();
      expect(getToast()?.message).toBe('Not deleted: Row d not found');
      expect(getToast()?.onUndo).toBeUndefined();
    });
  });

  describe('addColumn', () => {
    it('adds a column via API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');

      const updatedDb: HnotesDatabase = {
        ...mockDb,
        schema: {
          ...mockDb.schema,
          columns: [...mockDb.schema.columns, { id: 'col_03', name: 'Priority', type: 'select' as ColumnType, options: [] as string[] }],
        },
      };
      vi.mocked(updateDatabase).mockResolvedValueOnce(updatedDb);

      const colDef: ColumnDefRequest = { name: 'Priority', type: 'select', options: [] };
      const result = await addColumn('test-db', colDef);
      expect(result).toBeDefined();
      expect(updateDatabase).toHaveBeenCalledWith('test-db', { add_columns: [colDef] }, undefined);
    });
  });

  describe('updateCell', () => {
    it('updates a cell value via API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');

      const updatedRow = { ...mockDb.rows[0], fields: { ...mockDb.rows[0].fields, col_01: 'Updated Task' }, updated_at: '2025-01-15T11:00:00Z' };
      vi.mocked(updateRow).mockResolvedValueOnce(updatedRow);

      await updateCell('test-db', 'row_01', 'col_01', 'Updated Task');
      expect(updateRow).toHaveBeenCalledWith('test-db', 'row_01', { col_01: 'Updated Task' }, undefined);
    });
  });

  describe('updateDatabaseName', () => {
    it('updates database name via API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');

      const renamed: HnotesDatabase = { ...mockDb, schema: { ...mockDb.schema, name: 'Renamed DB' } };
      vi.mocked(updateDatabase).mockResolvedValueOnce(renamed);

      const result = await updateDatabaseName('test-db', 'Renamed DB');
      expect(result?.schema.name).toBe('Renamed DB');
    });
  });

  describe('clearDatabase', () => {
    it('resets all state', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');
      expect(getCurrentDatabase()).not.toBeNull();

      clearDatabase();
      expect(getCurrentDatabase()).toBeNull();
      expect(getCurrentView()).toBe('table');
      expect(getError()).toBeNull();
    });
  });

  describe('workspace scoping', () => {
    it('getWorkspaceRoot returns empty string by default', () => {
      expect(getWorkspaceRoot()).toBe('');
    });

    it('setWorkspaceRoot updates the root', () => {
      setWorkspaceRoot('/my/workspace');
      expect(getWorkspaceRoot()).toBe('/my/workspace');
    });
  });

  describe('resetStore', () => {
    it('resets all state including workspace root', () => {
      setWorkspaceRoot('/my/workspace');
      expect(getWorkspaceRoot()).toBe('/my/workspace');

      resetStore();
      expect(getWorkspaceRoot()).toBe('');
      expect(getCurrentDatabase()).toBeNull();
    });
  });

  describe('loadDatabase stale data guard', () => {
    it('clears previous database before loading new one', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');
      expect(getCurrentDatabase()).not.toBeNull();

      vi.mocked(getDatabase).mockImplementationOnce(() => new Promise(resolve => setTimeout(resolve, 10)));
      const loadPromise = loadDatabase('other-db');
      expect(isLoading()).toBe(true);
      await loadPromise;
    });
  });

  describe('dbRevision invalidation', () => {
    it('starts at 0 for an unseen path', () => {
      expect(getDbRevision('never-touched')).toBe(0);
    });

    it('bumps revision on successful updateCell', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('rev-db');
      const before = getDbRevision('rev-db');

      vi.mocked(updateRow).mockResolvedValueOnce({
        id: 'row_01',
        fields: { col_01: 'Edited' },
        created_at: '',
        updated_at: '',
      });
      await updateCell('rev-db', 'row_01', 'col_01', 'Edited');

      expect(getDbRevision('rev-db')).toBe(before + 1);
    });

    it('bumps revision on successful addRow', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('rev-db');
      const before = getDbRevision('rev-db');

      vi.mocked(createRow).mockResolvedValueOnce({
        id: 'row_new',
        fields: {},
        created_at: '',
        updated_at: '',
      });
      await addRow('rev-db');

      expect(getDbRevision('rev-db')).toBe(before + 1);
    });

    it('bumps revision on successful deleteRows', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('rev-db');
      const before = getDbRevision('rev-db');

      vi.mocked(apiDeleteRows).mockResolvedValueOnce([{ ...mockDb.rows[0], position: 0 }]);
      await deleteRows('rev-db', ['row_01']);

      expect(getDbRevision('rev-db')).toBe(before + 1);
    });

    it('does not bump revision when the API call rejects', async () => {
      const before = getDbRevision('rev-db');
      vi.mocked(updateRow).mockRejectedValueOnce(new Error('network'));
      await updateCell('rev-db', 'row_x', 'col_x', 'v');
      expect(getDbRevision('rev-db')).toBe(before);
    });

    it('counts a path with and without its extension as one, and in the total', async () => {
      const [one, all] = [getDbRevision('rev-db.hnotesdb'), getAnyDbRevision()];
      vi.mocked(updateRow).mockResolvedValueOnce({ id: 'row_01', fields: {}, created_at: '', updated_at: '' });
      await updateCell('rev-db', 'row_01', 'col_01', 'x');
      expect(getDbRevision('rev-db.hnotesdb')).toBe(one + 1);
      expect(getAnyDbRevision()).toBe(all + 1);
    });

    it('tracks separate revisions for different paths', async () => {
      vi.mocked(updateRow).mockResolvedValue({
        id: 'row_01',
        fields: {},
        created_at: '',
        updated_at: '',
      });
      await updateCell('a', 'row_01', 'col', 'v');
      await updateCell('b', 'row_01', 'col', 'v');
      await updateCell('a', 'row_01', 'col', 'v');

      expect(getDbRevision('a')).toBe(2);
      expect(getDbRevision('b')).toBe(1);
    });
  });

  describe('changing the columns', () => {
    beforeEach(() => {
      setWorkspaceRoot('/ws');
      vi.mocked(updateDatabase).mockReset().mockResolvedValue(mockDb);
    });

    it('renames a column with rename_columns, the only way the server does it', async () => {
      await updateColumn('db', 'col_1', { name: 'Stage' });
      expect(updateDatabase).toHaveBeenCalledWith('db', { rename_columns: { col_1: 'Stage' } }, '/ws');
    });

    it('changes only the options when only those are given', async () => {
      await updateColumn('db', 'col_1', { options: ['A'] });
      expect(updateDatabase).toHaveBeenCalledWith('db', { update_columns: { col_1: { options: ['A'] } } }, '/ws');
    });

    it('moves columns in the open workspace', async () => {
      await reorderColumns('db', ['b', 'a']);
      expect(updateDatabase).toHaveBeenCalledWith('db', { reorder_columns: ['b', 'a'] }, '/ws');
    });

    it('tells lists of tasks when a database stops counting as tasks', async () => {
      const before = getDbRevision('db');
      await setCountsAsTasks('db', false);
      expect(updateDatabase).toHaveBeenCalledWith('db', { tasks: false }, '/ws');
      expect(getDbRevision('db')).toBeGreaterThan(before);
    });
  });
});
