import { describe, it, expect } from 'vitest';
import { newPasscodeProblem, normalizePasscode } from './passcode';

describe('newPasscodeProblem', () => {
  it('accepts longer PINs and passwords', () => {
    for (const ok of ['482915', 'correct horse battery', 'pässwörd', 'x'.repeat(128)]) {
      expect(newPasscodeProblem(ok)).toBeNull();
    }
  });

  it('refuses short and very long ones', () => {
    expect(newPasscodeProblem('')).toContain('at least 6');
    expect(newPasscodeProblem('1234')).toContain('at least 6');
    expect(newPasscodeProblem('x'.repeat(129))).toContain('at most 128');
  });

  it('counts an accented letter once, however it was typed', () => {
    expect(newPasscodeProblem('e\u0301'.repeat(5))).toContain('at least 6');
  });
});

describe('normalizePasscode', () => {
  it('gives both spellings of an accented letter the same form', () => {
    expect(normalizePasscode('cafe\u0301')).toBe(normalizePasscode('caf\u00e9'));
  });
});
