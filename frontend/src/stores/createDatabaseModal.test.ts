/**
 * Unit tests for the createDatabaseModal store.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getIsOpen,
  openCreateDatabaseModal,
  closeCreateDatabaseModal,
  confirmCreateDatabase,
  getSelectedTemplate,
  setSelectedTemplate,
  resetStore,
} from '@stores/createDatabaseModal.svelte';
import * as databaseStore from '@stores/database.svelte';
import type { CreateDatabaseResponse } from '@app-types/index';

// Mock the database store's createDatabase function
vi.mock('@stores/database.svelte', () => ({
  createDatabase: vi.fn(),
}));

const mockCreateDatabase = vi.mocked(databaseStore.createDatabase);

const mockResponse: CreateDatabaseResponse = {
  path: 'test-db',
  schema: { name: 'Test DB', columns: [], default_view: 'table', filters: [] },
  rows: [],
  created_at: '2025-01-15T10:30:00Z',
  updated_at: '2025-01-15T10:30:00Z',
};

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
      mockCreateDatabase.mockResolvedValue(mockResponse);

      openCreateDatabaseModal();
      expect(getIsOpen()).toBe(true);

      await confirmCreateDatabase('Test DB');

      expect(mockCreateDatabase).toHaveBeenCalledWith('Test DB', undefined, undefined);
      expect(getIsOpen()).toBe(false);
    });

    it('calls the afterCreate callback when provided', async () => {
      mockCreateDatabase.mockResolvedValue(mockResponse);
      const callback = vi.fn();

      openCreateDatabaseModal(callback);
      await confirmCreateDatabase('My DB');

      expect(callback).toHaveBeenCalledWith(mockResponse);
    });

    it('does not call callback when creation fails', async () => {
      mockCreateDatabase.mockResolvedValue(null);
      const callback = vi.fn();

      openCreateDatabaseModal(callback);
      await confirmCreateDatabase('Bad DB');

      expect(callback).not.toHaveBeenCalled();
      expect(getIsOpen()).toBe(false);
    });

    it('passes columns to createDatabase', async () => {
      mockCreateDatabase.mockResolvedValue(mockResponse);

      openCreateDatabaseModal();
      const columns = [{ name: 'Name', type: 'text' as const }];
      await confirmCreateDatabase('DB with Cols', columns);

      expect(mockCreateDatabase).toHaveBeenCalledWith('DB with Cols', undefined, columns);
    });

    it('passes folder path to createDatabase', async () => {
      mockCreateDatabase.mockResolvedValue(mockResponse);
      const callback = vi.fn();

      openCreateDatabaseModal(callback, 'projects');
      await confirmCreateDatabase('Tracker');

      expect(mockCreateDatabase).toHaveBeenCalledWith('Tracker', 'projects', undefined);
    });

    it('trims the database name', async () => {
      mockCreateDatabase.mockResolvedValue(null);

      openCreateDatabaseModal();
      await confirmCreateDatabase('  Spaced  ');

      expect(mockCreateDatabase).toHaveBeenCalledWith('Spaced', undefined, undefined);
    });
  });

  describe('resetStore', () => {
    it('resets to closed state', () => {
      openCreateDatabaseModal();
      resetStore();
      expect(getIsOpen()).toBe(false);
    });

    it('clears selected template', () => {
      const template = { name: 'Tracker', path: '.assets/templates/databases/Tracker.hnotesdb', type: 'database' as const };
      setSelectedTemplate(template);
      expect(getSelectedTemplate()).toEqual(template);
      resetStore();
      expect(getSelectedTemplate()).toBeNull();
    });
  });

  describe('template selection', () => {
    it('returns null by default', () => {
      expect(getSelectedTemplate()).toBeNull();
    });

    it('sets and gets selected template', () => {
      const template = { name: 'Tracker', path: '.assets/templates/databases/Tracker.hnotesdb', type: 'database' as const };
      setSelectedTemplate(template);
      expect(getSelectedTemplate()).toEqual(template);
    });

    it('clears selected template on close', () => {
      const template = { name: 'Tracker', path: '.assets/templates/databases/Tracker.hnotesdb', type: 'database' as const };
      setSelectedTemplate(template);
      closeCreateDatabaseModal();
      expect(getSelectedTemplate()).toBeNull();
    });

    it('clears selected template on open', () => {
      const template = { name: 'Tracker', path: '.assets/templates/databases/Tracker.hnotesdb', type: 'database' as const };
      setSelectedTemplate(template);
      openCreateDatabaseModal();
      expect(getSelectedTemplate()).toBeNull();
    });
  });
});
