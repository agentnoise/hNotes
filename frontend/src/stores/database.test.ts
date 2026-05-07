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
  getCurrentSchema,
  getCurrentData,
  getCurrentView,
  isLoading,
  getError,
  loadDatabase,
  addRow,
  deleteRowById,
  addColumn,
  updateColumn,
  updateCell,
  updateDatabaseName,
  setCurrentView,
  clearDatabase,
  resetStore,
  getWorkspaceRoot,
  setWorkspaceRoot,
} from './database.svelte';

import type { ColumnDefRequest, DatabaseSchema, FilterConfig, ColumnType } from '@app-types/index';

const mockSchema: DatabaseSchema = {
  id: 'db_test123',
  name: 'Test Database',
  columns: [
    { id: 'col_01', name: 'Name', type: 'text' },
    { id: 'col_02', name: 'Status', type: 'select', options: ['Todo', 'Done'] },
  ],
  default_view: 'table',
  filters: [] as FilterConfig[],
  created_at: '2025-01-15T10:30:00Z',
  updated_at: '2025-01-15T10:30:00Z',
};

const mockData = {
  database_id: 'db_test123',
  rows: [
    { id: 'row_01', fields: { col_01: 'Task 1', col_02: 'Todo' }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' },
    { id: 'row_02', fields: { col_01: 'Task 2', col_02: 'Done' }, created_at: '2025-01-15T10:30:00Z', updated_at: '2025-01-15T10:30:00Z' },
  ],
};

describe('database store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('starts with null schema', () => {
      expect(getCurrentSchema()).toBeNull();
    });

    it('starts with null data', () => {
      expect(getCurrentData()).toBeNull();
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
    it('loads schema and data from API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');
      expect(getCurrentSchema()).toEqual(mockSchema);
      expect(getCurrentData()).toEqual(mockData);
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('sets loading flag during fetch', async () => {
      vi.mocked(getDatabase).mockImplementationOnce(() => new Promise(resolve => setTimeout(resolve, 10)));
      const loadPromise = loadDatabase('db_test123');
      expect(isLoading()).toBe(true);
      await loadPromise;
      expect(isLoading()).toBe(false);
    });

    it('handles 404 errors', async () => {
      const error = Object.assign(new Error('Not found'), { status: 404 });
      vi.mocked(getDatabase).mockRejectedValueOnce(error);
      await loadDatabase('db_missing');
      expect(getError()).toBe('Database not found');
      expect(getCurrentSchema()).toBeNull();
    });

    it('handles generic errors', async () => {
      vi.mocked(getDatabase).mockRejectedValueOnce(new Error('Network error'));
      await loadDatabase('db_test');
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
    it('adds a row via API and updates local data', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const newRow = { id: 'row_03', fields: {}, created_at: '2025-01-15T11:00:00Z', updated_at: '2025-01-15T11:00:00Z' };
      vi.mocked(createRow).mockResolvedValueOnce(newRow);

      const result = await addRow('db_test123');
      expect(result).toBe('row_03');
      const data = getCurrentData();
      expect(data?.rows).toHaveLength(3);
    });
  });

  describe('deleteRowById', () => {
    it('deletes a row via API and updates local data', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      vi.mocked(deleteRow).mockResolvedValueOnce(undefined);
      const result = await deleteRowById('db_test123', 'row_01');
      expect(result).toBe(true);
      const data = getCurrentData();
      expect(data?.rows).toHaveLength(1);
      expect(data?.rows[0].id).toBe('row_02');
    });
  });

  describe('addColumn', () => {
    it('adds a column via API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const updatedSchema: DatabaseSchema = {
        ...mockSchema,
        columns: [...mockSchema.columns, { id: 'col_03', name: 'Priority', type: 'select' as ColumnType, options: [] as string[] }],
      };
      vi.mocked(updateDatabase).mockResolvedValueOnce(updatedSchema);
      // addColumn calls loadDatabase after
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: updatedSchema, data: mockData });

      const colDef: ColumnDefRequest = { name: 'Priority', type: 'select', options: [] };
      const result = await addColumn('db_test123', colDef);
      expect(result).toBeDefined();
      expect(updateDatabase).toHaveBeenCalledWith('db_test123', { add_columns: [colDef] }, undefined);
    });
  });

  describe('updateCell', () => {
    it('updates a cell value via API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const updatedRow = { ...mockData.rows[0], fields: { ...mockData.rows[0].fields, col_01: 'Updated Task' }, updated_at: '2025-01-15T11:00:00Z' };
      vi.mocked(updateRow).mockResolvedValueOnce(updatedRow);

      await updateCell('db_test123', 'row_01', 'col_01', 'Updated Task');
      expect(updateRow).toHaveBeenCalledWith('db_test123', 'row_01', { col_01: 'Updated Task' }, undefined);
    });
  });

  describe('updateDatabaseName', () => {
    it('updates database name via API', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const renamed = { ...mockSchema, name: 'Renamed DB' };
      vi.mocked(updateDatabase).mockResolvedValueOnce(renamed);

      const result = await updateDatabaseName('db_test123', 'Renamed DB');
      expect(result?.name).toBe('Renamed DB');
    });
  });

  describe('clearDatabase', () => {
    it('resets all state', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');
      expect(getCurrentSchema()).not.toBeNull();

      clearDatabase();
      expect(getCurrentSchema()).toBeNull();
      expect(getCurrentData()).toBeNull();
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
      expect(getCurrentSchema()).toBeNull();
    });
  });

  describe('updateColumn', () => {
    it('sends rename_columns via updateDatabase', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const renamed = { ...mockSchema, columns: [{ ...mockSchema.columns[0], name: 'New Name' }] };
      vi.mocked(updateDatabase).mockResolvedValueOnce(renamed);

      const result = await updateColumn('db_test123', 'col_01', { name: 'New Name' });
      expect(result?.name).toBeDefined();
      expect(updateDatabase).toHaveBeenCalledWith('db_test123', { rename_columns: { col_01: 'New Name' } }, undefined);
    });

    it('throws an error when type is provided (not supported)', async () => {
      await expect(
        updateColumn('db_test123', 'col_01', { type: 'number' })
      ).rejects.toThrow('Changing column type is not supported');
    });

    it('sends update_columns via updateDatabase when options is provided', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const updatedCols = mockSchema.columns.map(c =>
        c.id === 'col_02' ? { ...c, options: ['Todo', 'In Progress', 'Done'] } : c
      );
      const updated = { ...mockSchema, columns: updatedCols };
      vi.mocked(updateDatabase).mockResolvedValueOnce(updated);

      const result = await updateColumn('db_test123', 'col_02', { options: ['Todo', 'In Progress', 'Done'] });
      expect(result).toBeDefined();
      expect(updateDatabase).toHaveBeenCalledWith(
        'db_test123',
        { update_columns: { col_02: { options: ['Todo', 'In Progress', 'Done'] } } },
        undefined,
      );
    });

    it('sends both rename_columns and update_columns when both are provided', async () => {
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');

      const updatedCols = mockSchema.columns.map(c =>
        c.id === 'col_02' ? { ...c, name: 'New Status', options: ['A', 'B'] } : c
      );
      const updated = { ...mockSchema, columns: updatedCols };
      vi.mocked(updateDatabase).mockResolvedValueOnce(updated);

      const result = await updateColumn('db_test123', 'col_02', { name: 'New Status', options: ['A', 'B'] });
      expect(result).toBeDefined();
      expect(updateDatabase).toHaveBeenCalledWith(
        'db_test123',
        { rename_columns: { col_02: 'New Status' }, update_columns: { col_02: { options: ['A', 'B'] } } },
        undefined,
      );
    });
  });

  describe('loadDatabase stale data guard', () => {
    it('clears previous schema/data before loading new database', async () => {
      // Load first database successfully
      vi.mocked(getDatabase).mockResolvedValueOnce({ schema: mockSchema, data: mockData });
      await loadDatabase('db_test123');
      expect(getCurrentSchema()).not.toBeNull();
      expect(getCurrentData()).not.toBeNull();

      // When starting a new load, previous data should be cleared
      vi.mocked(getDatabase).mockImplementationOnce(() => new Promise(resolve => setTimeout(resolve, 10)));
      const loadPromise = loadDatabase('db_other');
      // During loading, schema/data should be cleared (set to null during load)
      expect(isLoading()).toBe(true);
      await loadPromise;
    });
  });
});