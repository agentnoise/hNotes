/**
 * Toast store — manages toast notification state.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Supports:
 * - Message display with optional "Undo" action
 * - Auto-dismiss after configurable timeout (default 5 seconds)
 * - Only one toast at a time (new toast replaces previous)
 * - Dismiss on user action or timeout
 */

/** Toast data structure */
export interface ToastData {
  /** Unique ID for this toast instance */
  id: number;
  /** Message to display */
  message: string;
  /** Optional undo callback */
  onUndo?: () => Promise<void>;
  /** What the button says, when it does something else than undo. */
  actionLabel?: string;
  /** A second button, before the other. */
  also?: { label: string; run: () => void };
  /** Whether undo is currently in progress (restoring) */
  undoInProgress: boolean;
  /** Error message if undo failed */
  undoError: string | null;
}

/** Reactive toast state */
let currentToast = $state<ToastData | null>(null);
let nextId = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

/** Get the current toast */
export function getToast(): ToastData | null {
  return currentToast;
}

/** Show a toast notification.
 *  @param message - The message to display
 *  @param onUndo - Optional callback when the user clicks "Undo"
 *  @param autoDismissMs - Milliseconds before auto-dismiss (default 5000)
 *  @param actionLabel - What the button says instead of "Undo"
 *  @param also - A second button, which closes the message
 */
export function showToast(
  message: string,
  onUndo?: () => Promise<void>,
  autoDismissMs: number = 5000,
  actionLabel?: string,
  also?: ToastData['also'],
): void {
  // Clear any existing timer
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }

  const id = nextId++;
  currentToast = {
    id,
    message,
    onUndo,
    actionLabel,
    also,
    undoInProgress: false,
    undoError: null,
  };

  // Set auto-dismiss timer
  dismissTimer = setTimeout(() => {
    // Only dismiss if this toast is still current
    if (currentToast !== null && currentToast.id === id) {
      currentToast = null;
      dismissTimer = null;
    }
  }, autoDismissMs);
}

/** Dismiss the current toast immediately */
export function dismissToast(): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  currentToast = null;
}

/** Handle undo action — calls the onUndo callback and updates state.
 *  Returns true if undo was triggered (even if it later fails). */
export async function handleUndo(): Promise<boolean> {
  if (!currentToast?.onUndo) return false;

  // Cancel auto-dismiss timer immediately — user is interacting with the toast
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }

  // Mark undo in progress
  const toast = currentToast;
  currentToast = { ...toast, undoInProgress: true, undoError: null };
  try {
    await toast.onUndo!();
    // Clear timer and toast on success
    if (dismissTimer !== null) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
    // Only clear if still the same toast (may have been replaced)
    if (currentToast?.id === toast.id) {
      currentToast = null;
    }
    return true;
  } catch (err) {
    // Show error in the toast
    const errorMsg = err instanceof Error ? err.message : 'Undo failed';
    if (currentToast?.id === toast.id) {
      currentToast = { ...toast, undoInProgress: false, undoError: errorMsg };
    }
    return false;
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  currentToast = null;
  nextId = 0;
}
