/**
 * Unit tests for the databasesList store.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getDatabases,
  getIsLoading,
  getError,
  loadDatabases,
  refreshDatabases,
  resetStore,
} from '@stores/databasesList.svelte';

// Mock the API client
vi.mock('@api/client', () => ({
  listDatabases: vi.fn(),
}));

import { listDatabases } from '@api/client';

const mockListDatabases = vi.mocked(listDatabases);

describe('databasesList store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('starts with empty databases list', () => {
      expect(getDatabases()).toEqual([]);
    });

    it('starts not loading', () => {
      expect(getIsLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });
  });

  describe('loadDatabases', () => {
    it('loads databases from the API', async () => {
      const dbs = [
        { id: 'db_1', name: 'Alpha', columns: [], default_view: 'table', sort: null, filters: [], created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' },
        { id: 'db_2', name: 'Beta', columns: [], default_view: 'table', sort: null, filters: [], created_at: '2025-01-02T00:00:00Z', updated_at: '2025-01-02T00:00:00Z' },
      ];
      mockListDatabases.mockResolvedValue(dbs);

      await loadDatabases();

      expect(getDatabases()).toEqual(dbs);
      expect(getIsLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('sets loading state during request', async () => {
      let resolvePromise: (value: unknown) => void;
      const pending = new Promise((resolve) => { resolvePromise = resolve; });
      mockListDatabases.mockReturnValue(pending as any);

      const loadPromise = loadDatabases();
      expect(getIsLoading()).toBe(true);

      resolvePromise!([]);
      await loadPromise;
      expect(getIsLoading()).toBe(false);
    });

    it('sets error state on API failure', async () => {
      mockListDatabases.mockRejectedValue(new Error('Network error'));

      await loadDatabases();

      expect(getDatabases()).toEqual([]);
      expect(getError()).toBe('Network error');
      expect(getIsLoading()).toBe(false);
    });

    it('handles non-Error rejection', async () => {
      mockListDatabases.mockRejectedValue('unknown error');

      await loadDatabases();

      expect(getError()).toBe('Failed to load databases');
    });
  });

  describe('refreshDatabases', () => {
    it('refreshes the database list silently', async () => {
      const dbs = [
        { id: 'db_1', name: 'Alpha', columns: [], default_view: 'table', sort: null, filters: [], created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' },
      ];
      mockListDatabases.mockResolvedValue(dbs);

      await refreshDatabases();

      expect(getDatabases()).toEqual(dbs);
      // refreshDatabases should NOT set loading state or error
      expect(getIsLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('silently handles errors during refresh', async () => {
      // First load succeeds
      const dbs = [
        { id: 'db_1', name: 'Alpha', columns: [], default_view: 'table', sort: null, filters: [], created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' },
      ];
      mockListDatabases.mockResolvedValueOnce(dbs);
      await loadDatabases();
      expect(getDatabases()).toEqual(dbs);

      // Refresh fails
      mockListDatabases.mockRejectedValue(new Error('Network error'));
      await refreshDatabases();

      // Should keep the previous data, not set error
      expect(getDatabases()).toEqual(dbs);
      expect(getError()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', async () => {
      const dbs = [
        { id: 'db_1', name: 'Alpha', columns: [], default_view: 'table', sort: null, filters: [], created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' },
      ];
      mockListDatabases.mockResolvedValue(dbs);

      await loadDatabases();
      expect(getDatabases().length).toBe(1);

      resetStore();

      expect(getDatabases()).toEqual([]);
      expect(getIsLoading()).toBe(false);
      expect(getError()).toBeNull();
    });
  });
});