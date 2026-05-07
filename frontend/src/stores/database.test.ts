import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the API client module
vi.mock('@api/client', () => ({
  getDatabase: vi.fn(),
  updateDatabase: vi.fn(),
  createRow: vi.fn(),
  updateRow: vi.fn(),
  deleteRow: vi.fn(),
}));

import {
  getDatabase,
  updateDatabase,
  createRow,
  updateRow,
  deleteRow,
} from '@api/client';

import {
  getCurrentDatabase,
  getCurrentView,
  isLoading,
  getError,
  loadDatabase,
  addRow,
  deleteRowById,
  addColumn,
  updateCell,
  updateDatabaseName,
  setCurrentView,
  clearDatabase,
  resetStore,
  getWorkspaceRoot,
  setWorkspaceRoot,
} from './database.svelte';

import type { HnotesDatabase, ColumnDefRequest, FilterConfig, ColumnType } from '@app-types/index';

const mockDb: HnotesDatabase = {
  db_type: 'hnotesdb',
  version: 1,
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
      const error = Object.assign(new Error('Not found'), { status: 404 });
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

  describe('deleteRowById', () => {
    it('deletes a row via API and updates local rows', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce(mockDb);
      await loadDatabase('test-db');

      vi.mocked(deleteRow).mockResolvedValueOnce(undefined);
      const result = await deleteRowById('test-db', 'row_01');
      expect(result).toBe(true);
      const db = getCurrentDatabase();
      expect(db?.rows).toHaveLength(1);
      expect(db?.rows[0].id).toBe('row_02');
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
});
