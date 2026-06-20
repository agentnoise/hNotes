/**
 * Focus mode store — the editorial-redesign distraction-free writing toggle.
 *
 * Triggered by the Focus action on the editor toolbar. When on, the app
 * chrome (sidebar, tab bar, editor toolbar) hides so the user sees only
 * the canvas. Escape exits.
 *
 * Session-only — not persisted. Focus mode is a transient action, not a
 * preference; reloading should return to the normal chrome.
 */

let focused = $state(false);

/** Whether focus mode is currently engaged. */
export function isFocusMode(): boolean {
  return focused;
}

/** Toggle focus mode on/off. */
export function toggleFocusMode(): void {
  focused = !focused;
}

/** Force focus mode off (e.g. from a global Escape handler). */
export function exitFocusMode(): void {
  focused = false;
}

/** Reset state — for test isolation. */
export function resetStore(): void {
  focused = false;
}
