import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the trash store (toast store's handleUndo may call it via callbacks)
vi.mock('@stores/trash.svelte', () => ({
  restoreItem: vi.fn(),
}));

import {
  getToast,
  showToast,
  dismissToast,
  handleUndo,
  resetStore,
} from './toast.svelte';

beforeEach(() => {
  resetStore();
  vi.clearAllTimers();
  vi.useFakeTimers();
});

describe('toast store', () => {
  describe('initial state', () => {
    it('starts with no toast', () => {
      expect(getToast()).toBeNull();
    });
  });

  describe('showToast', () => {
    it('shows a toast with the given message', () => {
      showToast('Hello world');
      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast!.message).toBe('Hello world');
    });

    it('stores the onUndo callback', () => {
      const undo = vi.fn().mockResolvedValue(undefined);
      showToast('Deleted.', undo);
      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast!.onUndo).toBe(undo);
    });

    it('creates toast without undo callback', () => {
      showToast('Just a message');
      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast!.onUndo).toBeUndefined();
    });

    it('initializes undoInProgress to false', () => {
      showToast('Test');
      expect(getToast()!.undoInProgress).toBe(false);
    });

    it('initializes undoError to null', () => {
      showToast('Test');
      expect(getToast()!.undoError).toBeNull();
    });

    it('replaces previous toast when showing a new one', () => {
      showToast('First');
      const firstId = getToast()!.id;
      showToast('Second');
      const secondId = getToast()!.id;
      expect(secondId).not.toBe(firstId);
      expect(getToast()!.message).toBe('Second');
    });

    it('auto-dismisses after default 5 seconds', () => {
      showToast('Will disappear');
      expect(getToast()).not.toBeNull();

      vi.advanceTimersByTime(4999);
      expect(getToast()).not.toBeNull();

      vi.advanceTimersByTime(1);
      expect(getToast()).toBeNull();
    });

    it('auto-dismisses after custom timeout', () => {
      showToast('Custom timeout', undefined, 3000);
      expect(getToast()).not.toBeNull();

      vi.advanceTimersByTime(2999);
      expect(getToast()).not.toBeNull();

      vi.advanceTimersByTime(1);
      expect(getToast()).toBeNull();
    });

    it('cancels previous auto-dismiss timer when new toast is shown', () => {
      showToast('First');
      vi.advanceTimersByTime(3000);

      // Show new toast — should cancel first timer
      showToast('Second');

      // Advance past original 5s — first toast should NOT auto-dismiss
      vi.advanceTimersByTime(2000);
      expect(getToast()).not.toBeNull();
      expect(getToast()!.message).toBe('Second');

      // Advance to 5s total for second toast
      vi.advanceTimersByTime(3000);
      expect(getToast()).toBeNull();
    });

    it('does not dismiss if a different toast replaced the original', () => {
      showToast('First');
      vi.advanceTimersByTime(3000);

      // Show new toast with different ID
      showToast('Second');

      // Advance past the original 5s — should NOT dismiss the new toast
      vi.advanceTimersByTime(2000);
      expect(getToast()).not.toBeNull();
      expect(getToast()!.message).toBe('Second');
    });
  });

  describe('dismissToast', () => {
    it('dismisses the current toast immediately', () => {
      showToast('Dismiss me');
      expect(getToast()).not.toBeNull();

      dismissToast();
      expect(getToast()).toBeNull();
    });

    it('cancels the auto-dismiss timer', () => {
      showToast('Timer cancel');
      dismissToast();

      // Advance past 5s — should not create a new toast
      vi.advanceTimersByTime(10000);
      expect(getToast()).toBeNull();
    });

    it('does nothing when no toast is shown', () => {
      dismissToast(); // Should not throw
      expect(getToast()).toBeNull();
    });
  });

  describe('handleUndo', () => {
    it('calls the onUndo callback', async () => {
      const undo = vi.fn().mockResolvedValue(undefined);
      showToast('Deleted.', undo);

      const result = await handleUndo();
      expect(result).toBe(true);
      expect(undo).toHaveBeenCalledOnce();
    });

    it('dismisses toast after successful undo', async () => {
      const undo = vi.fn().mockResolvedValue(undefined);
      showToast('Deleted.', undo);

      await handleUndo();
      expect(getToast()).toBeNull();
    });

    it('cancels auto-dismiss timer at the start of undo operation', async () => {
      // P2-014 fix: timer should be cleared immediately when handleUndo starts,
      // not just on success, to prevent race condition where timer fires mid-restore
      let resolveUndo: () => void = () => {};
      const undo = vi.fn().mockImplementation(() => new Promise<void>((resolve) => { resolveUndo = resolve; }));
      showToast('Deleted.', undo);

      // Advance timer close to the 5-second auto-dismiss boundary
      vi.advanceTimersByTime(4900);

      // Start undo — this should cancel the auto-dismiss timer immediately
      const promise = handleUndo();

      // Advance past the 5-second boundary — toast should NOT be dismissed
      // because handleUndo cancelled the timer at the start
      vi.advanceTimersByTime(200);
      expect(getToast()).not.toBeNull();
      expect(getToast()!.undoInProgress).toBe(true);

      // Complete the undo
      resolveUndo();
      await promise;

      // Toast should be dismissed after successful undo
      expect(getToast()).toBeNull();
    });

    it('cancels auto-dismiss timer after successful undo', async () => {
      const undo = vi.fn().mockResolvedValue(undefined);
      showToast('Deleted.', undo);

      await handleUndo();
      vi.advanceTimersByTime(10000);
      expect(getToast()).toBeNull();
    });

    it('returns false if no toast is shown', async () => {
      const result = await handleUndo();
      expect(result).toBe(false);
    });

    it('returns false if toast has no undo callback', async () => {
      showToast('No undo');
      const result = await handleUndo();
      expect(result).toBe(false);
    });

    it('sets undoInProgress to true while undo is in progress', async () => {
      let resolveUndo: () => void = () => {};
      const undo = vi.fn().mockImplementation(() => new Promise<void>((resolve) => { resolveUndo = resolve; }));
      showToast('Deleted.', undo);

      const promise = handleUndo();

      // While undo is in progress, the toast should show undoInProgress
      // (The toast state updates immediately)
      expect(getToast()!.undoInProgress).toBe(true);

      resolveUndo();
      await promise;

      // After undo completes, toast should be dismissed
      expect(getToast()).toBeNull();
    });

    it('shows error message when undo fails', async () => {
      const undo = vi.fn().mockRejectedValue(new Error('Restore failed'));
      showToast('Deleted.', undo);

      const result = await handleUndo();
      expect(result).toBe(false);

      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast!.undoError).toBe('Restore failed');
      expect(toast!.undoInProgress).toBe(false);
    });

    it('handles non-Error rejection with generic message', async () => {
      const undo = vi.fn().mockRejectedValue('unknown error');
      showToast('Deleted.', undo);

      await handleUndo();
      const toast = getToast();
      expect(toast!.undoError).toBe('Undo failed');
    });

    it('does not overwrite a new toast if it replaced the original', async () => {
      const undo = vi.fn().mockRejectedValue(new Error('Fail'));
      showToast('First', undo);

      // Replace with new toast before undo resolves
      showToast('Second');
      const result = await handleUndo();
      // Second toast has no undo callback, so handleUndo returns false
      expect(result).toBe(false);
      expect(getToast()!.message).toBe('Second');
    });
  });

  describe('resetStore', () => {
    it('clears current toast', () => {
      showToast('Reset test');
      expect(getToast()).not.toBeNull();

      resetStore();
      expect(getToast()).toBeNull();
    });

    it('cancels auto-dismiss timer', () => {
      showToast('Timer test');
      resetStore();

      vi.advanceTimersByTime(10000);
      expect(getToast()).toBeNull();
    });

    it('resets id counter', () => {
      showToast('First');
      resetStore();
      showToast('After reset');
      const afterResetId = getToast()!.id;

      // IDs should restart from 0 after reset
      expect(afterResetId).toBe(0);
    });
  });
});
