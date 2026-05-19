import { describe, it, expect } from 'vitest';
import { isValidCssColor, sanitizeCssColor } from '@utils/cssSafety';

describe('isValidCssColor', () => {
  describe('valid inputs', () => {
    it('accepts 3-digit hex colors', () => {
      expect(isValidCssColor('#f00')).toBe(true);
      expect(isValidCssColor('#abc')).toBe(true);
    });

    it('accepts 6-digit hex colors', () => {
      expect(isValidCssColor('#ff0000')).toBe(true);
      expect(isValidCssColor('#6366f1')).toBe(true);
      expect(isValidCssColor('#e5e7eb')).toBe(true);
    });

    it('accepts 8-digit hex colors (with alpha)', () => {
      expect(isValidCssColor('#ff000080')).toBe(true);
    });

    it('accepts named CSS colors', () => {
      expect(isValidCssColor('red')).toBe(true);
      expect(isValidCssColor('blue')).toBe(true);
      expect(isValidCssColor('transparent')).toBe(true);
      expect(isValidCssColor('White')).toBe(true);
      expect(isValidCssColor('DARKSLATEGRAY')).toBe(true);
    });

    it('accepts CSS custom properties', () => {
      expect(isValidCssColor('var(--color-surface-primary)')).toBe(true);
      expect(isValidCssColor('var(--color-border-primary, #e5e7eb)')).toBe(true);
    });

    it('accepts rgb() and rgba() values', () => {
      expect(isValidCssColor('rgb(255, 0, 0)')).toBe(true);
      expect(isValidCssColor('rgba(0,0,0,0.5)')).toBe(true);
    });

    it('accepts hsl() and hsla() values', () => {
      expect(isValidCssColor('hsl(120, 100%, 50%)')).toBe(true);
      expect(isValidCssColor('hsla(240, 100%, 50%, 0.5)')).toBe(true);
    });
  });

  describe('invalid inputs', () => {
    it('rejects undefined', () => {
      expect(isValidCssColor(undefined)).toBe(false);
    });

    it('rejects empty strings', () => {
      expect(isValidCssColor('')).toBe(false);
    });

    it('rejects CSS expression injection', () => {
      expect(isValidCssColor('expression(alert(1))')).toBe(false);
    });

    it('rejects url() injection', () => {
      expect(isValidCssColor('url(javascript:alert(1))')).toBe(false);
      expect(isValidCssColor('url(evil.png)')).toBe(false);
    });

    it('rejects javascript: protocol', () => {
      expect(isValidCssColor('javascript:alert(1)')).toBe(false);
    });

    it('rejects arbitrary strings', () => {
      expect(isValidCssColor('hello')).toBe(false);
      expect(isValidCssColor('not a color')).toBe(false);
    });

    it('rejects incomplete hex colors', () => {
      expect(isValidCssColor('#ff')).toBe(false);
      expect(isValidCssColor('#fffff')).toBe(false);
      expect(isValidCssColor('#fffffffff')).toBe(false);
    });

    it('rejects values with semicolons (CSS injection)', () => {
      expect(isValidCssColor('red; background-image: url(evil)')).toBe(false);
    });
  });
});

describe('sanitizeCssColor', () => {
  it('returns valid colors unchanged', () => {
    expect(sanitizeCssColor('#ff0000', 'var(--fallback)')).toBe('#ff0000');
    expect(sanitizeCssColor('red', 'var(--fallback)')).toBe('red');
    expect(sanitizeCssColor('var(--color-surface-primary)', 'var(--fallback)')).toBe('var(--color-surface-primary)');
  });

  it('returns fallback for invalid colors', () => {
    expect(sanitizeCssColor('expression(alert(1))', 'var(--fallback)')).toBe('var(--fallback)');
    expect(sanitizeCssColor('', 'var(--fallback)')).toBe('var(--fallback)');
    expect(sanitizeCssColor(undefined, 'var(--fallback)')).toBe('var(--fallback)');
    expect(sanitizeCssColor('url(evil.png)', 'var(--fallback)')).toBe('var(--fallback)');
  });
});