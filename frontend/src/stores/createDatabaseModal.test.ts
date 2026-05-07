/**
 * Unit tests for the createDatabaseModal store.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getIsOpen,
  openCreateDatabaseModal,
  closeCreateDatabaseModal,
  confirmCreateDatabase,
  resetStore,
} from '@stores/createDatabaseModal.svelte';
import * as databaseStore from '@stores/database.svelte';

// Mock the database store's createDatabase function
vi.mock('@stores/database.svelte', () => ({
  createDatabase: vi.fn(),
}));

const mockCreateDatabase = vi.mocked(databaseStore.createDatabase);

describe('createDatabaseModal store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('starts closed', () => {
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('openCreateDatabaseModal', () => {
    it('opens the modal', () => {
      openCreateDatabaseModal();
      expect(getIsOpen()).toBe(true);
    });

    it('opens the modal with a callback', () => {
      const callback = vi.fn();
      openCreateDatabaseModal(callback);
      expect(getIsOpen()).toBe(true);
    });
  });

  describe('closeCreateDatabaseModal', () => {
    it('closes the modal', () => {
      openCreateDatabaseModal();
      expect(getIsOpen()).toBe(true);
      closeCreateDatabaseModal();
      expect(getIsOpen()).toBe(false);
    });
  });

  describe('confirmCreateDatabase', () => {
    it('calls createDatabase and closes the modal', async () => {
      const schema = { id: 'db_test', name: 'Test DB', columns: [], default_view: 'table', sort: null, filters: [], created_at: '', updated_at: '' };
      mockCreateDatabase.mockResolvedValue(schema);

      openCreateDatabaseModal();
      expect(getIsOpen()).toBe(true);

      await confirmCreateDatabase('Test DB');

      expect(mockCreateDatabase).toHaveBeenCalledWith('Test DB', undefined);
      expect(getIsOpen()).toBe(false);
    });

    it('calls the afterCreate callback when provided', async () => {
      const schema = { id: 'db_test2', name: 'My DB', columns: [], default_view: 'table', sort: null, filters: [], created_at: '', updated_at: '' };
      mockCreateDatabase.mockResolvedValue(schema);
      const callback = vi.fn();

      openCreateDatabaseModal(callback);
      await confirmCreateDatabase('My DB');

      expect(callback).toHaveBeenCalledWith(schema);
    });

    it('does not call callback when creation fails', async () => {
      mockCreateDatabase.mockResolvedValue(null);
      const callback = vi.fn();

      openCreateDatabaseModal(callback);
      await confirmCreateDatabase('Bad DB');

      expect(callback).not.toHaveBeenCalled();
      // Modal should still close even on failure
      expect(getIsOpen()).toBe(false);
    });

    it('passes columns to createDatabase', async () => {
      const schema = { id: 'db_cols', name: 'DB with Cols', columns: [], default_view: 'table', sort: null, filters: [], created_at: '', updated_at: '' };
      mockCreateDatabase.mockResolvedValue(schema);

      openCreateDatabaseModal();
      const columns = [{ name: 'Name', type: 'text' as const }];
      await confirmCreateDatabase('DB with Cols', columns);

      expect(mockCreateDatabase).toHaveBeenCalledWith('DB with Cols', columns);
    });

    it('trims the database name', async () => {
      mockCreateDatabase.mockResolvedValue(null);

      openCreateDatabaseModal();
      await confirmCreateDatabase('  Spaced  ');

      expect(mockCreateDatabase).toHaveBeenCalledWith('Spaced', undefined);
    });
  });

  describe('resetStore', () => {
    it('resets to closed state', () => {
      openCreateDatabaseModal();
      resetStore();
      expect(getIsOpen()).toBe(false);
    });
  });
});