import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiRequestError } from '@api/client';

vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    createWhiteboard: vi.fn(),
    getWhiteboard: vi.fn(),
    updateWhiteboard: vi.fn(),
    ApiRequestError: actual.ApiRequestError,
  };
});

import {
  createWhiteboard as apiCreateWhiteboard,
  getWhiteboard as apiGetWhiteboard,
  updateWhiteboard as apiUpdateWhiteboard,
} from '@api/client';
import {
  loadWhiteboard,
  createWhiteboard,
  scheduleSave,
  flushSave,
  isLoading,
  isSaving,
  isDirty,
  getError,
  getCurrentData,
  getCurrentPath,
  resetStore,
} from './whiteboard.svelte';

describe('whiteboard store', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
  });

  describe('loadWhiteboard', () => {
    it('loads data and sets the current path', async () => {
      vi.mocked(apiGetWhiteboard).mockResolvedValueOnce({ kind: 'whiteboard', fabric: {} });
      await loadWhiteboard('board.whiteboard');
      expect(getCurrentData()).toEqual({ kind: 'whiteboard', fabric: {} });
      expect(getCurrentPath()).toBe('board.whiteboard');
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('sets a friendly error on 404', async () => {
      const err = new ApiRequestError(404, { error: 'nope' });
      vi.mocked(apiGetWhiteboard).mockRejectedValueOnce(err);
      await loadWhiteboard('missing.whiteboard');
      expect(getError()).toBe('Whiteboard not found');
      expect(getCurrentPath()).toBeNull();
    });
  });

  describe('createWhiteboard', () => {
    it('returns the response on success', async () => {
      vi.mocked(apiCreateWhiteboard).mockResolvedValueOnce({ path: 'x.whiteboard' });
      const res = await createWhiteboard('X', 'folder');
      expect(res?.path).toBe('x.whiteboard');
    });

    it('returns null and records error on failure', async () => {
      vi.mocked(apiCreateWhiteboard).mockRejectedValueOnce(new Error('boom'));
      const res = await createWhiteboard('X');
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
      vi.mocked(apiGetWhiteboard).mockResolvedValueOnce({ kind: 'whiteboard', fabric: {} });
      await loadWhiteboard('board.whiteboard');
      vi.mocked(apiUpdateWhiteboard).mockResolvedValue(undefined);

      scheduleSave('{"v":1}');
      scheduleSave('{"v":2}');
      scheduleSave('{"v":3}');
      expect(isDirty()).toBe(true);
      expect(apiUpdateWhiteboard).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);

      expect(apiUpdateWhiteboard).toHaveBeenCalledTimes(1);
      expect(apiUpdateWhiteboard).toHaveBeenCalledWith(
        'board.whiteboard',
        '{"v":3}',
        undefined,
      );
      expect(isDirty()).toBe(false);
    });

    it('flushSave persists immediately without waiting for the debounce', async () => {
      vi.mocked(apiGetWhiteboard).mockResolvedValueOnce({ kind: 'whiteboard', fabric: {} });
      await loadWhiteboard('board.whiteboard');
      vi.mocked(apiUpdateWhiteboard).mockResolvedValue(undefined);

      scheduleSave('{"final":true}');
      await flushSave();

      expect(apiUpdateWhiteboard).toHaveBeenCalledWith(
        'board.whiteboard',
        '{"final":true}',
        undefined,
      );
      expect(isDirty()).toBe(false);
      expect(isSaving()).toBe(false);
    });

    it('keeps data pending and dirty if the save fails', async () => {
      vi.mocked(apiGetWhiteboard).mockResolvedValueOnce({ kind: 'whiteboard', fabric: {} });
      await loadWhiteboard('board.whiteboard');
      vi.mocked(apiUpdateWhiteboard).mockRejectedValueOnce(new Error('offline'));

      scheduleSave('{"x":1}');
      await flushSave();

      expect(getError()).toBe('offline');
      expect(isDirty()).toBe(true);
    });
  });
});
