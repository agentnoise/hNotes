import { describe, it, expect } from 'vitest';
import { isPinComplete } from './pincodeInput';

describe('isPinComplete', () => {
  it('returns true when every slot is filled', () => {
    expect(isPinComplete(['1', '2', '3', '4'])).toBe(true);
  });

  it('returns false when any slot is empty', () => {
    expect(isPinComplete(['', '2', '3', '4'])).toBe(false);
    expect(isPinComplete(['1', '', '3', '4'])).toBe(false);
    expect(isPinComplete(['1', '2', '', '4'])).toBe(false);
    expect(isPinComplete(['1', '2', '3', ''])).toBe(false);
  });

  it('returns false when all slots are empty', () => {
    expect(isPinComplete(['', '', '', ''])).toBe(false);
  });

  it('returns false on an empty array', () => {
    expect(isPinComplete([])).toBe(false);
  });

  it('does not depend on the slot length (works for 6-digit pins)', () => {
    expect(isPinComplete(['1', '2', '3', '4', '5', '6'])).toBe(true);
    expect(isPinComplete(['1', '2', '3', '4', '5', ''])).toBe(false);
  });

  // Regression: the bug that prompted extracting this helper was a check
  // of the form `!digits.join('').includes('')`. Empty string is a
  // substring of every string, so that check is always false and
  // onComplete never fires. The assertion below documents the JS
  // semantics so anyone reading this knows why we don't go that route.
  it('joined-string includes("") is always true (regression guard)', () => {
    expect('1234'.includes('')).toBe(true);
    expect(''.includes('')).toBe(true);
    // The correct check goes through isPinComplete, which works.
    expect(isPinComplete(['1', '2', '3', '4'])).toBe(true);
  });
});
