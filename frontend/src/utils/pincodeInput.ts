/**
 * Helpers for the PinInput component.
 *
 * Extracted into a plain TS module so PinInput's "are all slots filled?"
 * decision is unit-testable without rendering Svelte. The previous inline
 * version used `digits.join('').includes('')`, which always returns true
 * (empty string is a substring of every string) and silently suppressed
 * `onComplete` everywhere — caught only when first-run pincode setup
 * appeared to do nothing in the browser.
 */

/** Whether every slot in a digit array is populated. Each slot is expected
 *  to be a single character; this helper does NOT validate digit-ness —
 *  PinInput's input handler enforces that at entry time. */
export function isPinComplete(digits: readonly string[]): boolean {
  if (digits.length === 0) return false;
  return digits.every((d) => d !== '');
}
