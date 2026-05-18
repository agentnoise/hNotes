import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiRequestError } from '@api/client';

vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    createDiagram: vi.fn(),
    getDiagram: vi.fn(),
    updateDiagram: vi.fn(),
    ApiRequestError: actual.ApiRequestError,
  };
});

import {
  createDiagram as apiCreateDiagram,
  getDiagram as apiGetDiagram,
  updateDiagram as apiUpdateDiagram,
} from '@api/client';
import {
  loadDiagram,
  createDiagram,
  scheduleSave,
  flushSave,
  isLoading,
  isSaving,
  isDirty,
  getError,
  getCurrentData,
  getCurrentPath,
  resetStore,
} from './diagram.svelte';

describe('diagram store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('loadDiagram', () => {
    it('loads data and sets the current path', async () => {
      vi.mocked(apiGetDiagram).mockResolvedValueOnce({ kind: 'diagram', nodes: [], edges: [], viewport: {} });
      await loadDiagram('flow.diagram');
      expect(getCurrentData()).toEqual({ kind: 'diagram', nodes: [], edges: [], viewport: {} });
      expect(getCurrentPath()).toBe('flow.diagram');
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('sets a friendly error on 404', async () => {
      const err = new ApiRequestError(404, { error: 'nope' });
      vi.mocked(apiGetDiagram).mockRejectedValueOnce(err);
      await loadDiagram('missing.diagram');
      expect(getError()).toBe('Diagram not found');
      expect(getCurrentPath()).toBeNull();
    });
  });

  describe('createDiagram', () => {
    it('returns the response on success', async () => {
      vi.mocked(apiCreateDiagram).mockResolvedValueOnce({ path: 'x.diagram' });
      const res = await createDiagram('X', 'folder');
      expect(res?.path).toBe('x.diagram');
    });

    it('returns null and records error on failure', async () => {
      vi.mocked(apiCreateDiagram).mockRejectedValueOnce(new Error('boom'));
      const res = await createDiagram('X');
      expect(res).toBeNull();
      expect(getError()).toBe('boom');
    });
  });

  describe('debounced auto-save', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('coalesces rapid changes into a single save after 1s', async () => {
      vi.mocked(apiGetDiagram).mockResolvedValueOnce({ kind: 'diagram', nodes: [], edges: [], viewport: {} });
      await loadDiagram('flow.diagram');
      vi.mocked(apiUpdateDiagram).mockResolvedValue(undefined);

      scheduleSave('{"v":1}');
      scheduleSave('{"v":2}');
      scheduleSave('{"v":3}');
      expect(isDirty()).toBe(true);
      expect(apiUpdateDiagram).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);

      expect(apiUpdateDiagram).toHaveBeenCalledTimes(1);
      expect(apiUpdateDiagram).toHaveBeenCalledWith(
        'flow.diagram',
        '{"v":3}',
        undefined,
      );
      expect(isDirty()).toBe(false);
    });

    it('flushSave persists immediately without waiting for the debounce', async () => {
      vi.mocked(apiGetDiagram).mockResolvedValueOnce({ kind: 'diagram', nodes: [], edges: [], viewport: {} });
      await loadDiagram('flow.diagram');
      vi.mocked(apiUpdateDiagram).mockResolvedValue(undefined);

      scheduleSave('{"final":true}');
      await flushSave();

      expect(apiUpdateDiagram).toHaveBeenCalledWith(
        'flow.diagram',
        '{"final":true}',
        undefined,
      );
      expect(isDirty()).toBe(false);
      expect(isSaving()).toBe(false);
    });

    it('keeps data pending and dirty if the save fails', async () => {
      vi.mocked(apiGetDiagram).mockResolvedValueOnce({ kind: 'diagram', nodes: [], edges: [], viewport: {} });
      await loadDiagram('flow.diagram');
      vi.mocked(apiUpdateDiagram).mockRejectedValueOnce(new Error('offline'));

      scheduleSave('{"x":1}');
      await flushSave();

      expect(getError()).toBe('offline');
      expect(isDirty()).toBe(true);
    });
  });
});
