/**
 * Unit tests for the §63 runner's pure helpers — tolerant tag parsing and
 * order-preserving, case-insensitive tag merging.
 */
import { describe, it, expect } from 'vitest';
import { parseTags, mergeTags } from './aiActionRunner';

describe('parseTags', () => {
  it('parses a comma-separated list', () => {
    expect(parseTags('rust, web, testing')).toEqual(['rust', 'web', 'testing']);
  });

  it('parses a JSON array', () => {
    expect(parseTags('["Rust", "Web", "Testing"]')).toEqual(['rust', 'web', 'testing']);
  });

  it('parses a bulleted / numbered list and strips markers', () => {
    expect(parseTags('- rust\n- web\n- testing')).toEqual(['rust', 'web', 'testing']);
    expect(parseTags('1. rust\n2. web')).toEqual(['rust', 'web']);
  });

  it('strips stray # and quotes and lowercases', () => {
    expect(parseTags('#Rust, "web", \'Testing\'')).toEqual(['rust', 'web', 'testing']);
  });

  it('hyphenates multi-word tags', () => {
    expect(parseTags('machine learning, data science')).toEqual([
      'machine-learning',
      'data-science',
    ]);
  });

  it('de-duplicates and drops empties', () => {
    expect(parseTags('rust, rust, , web')).toEqual(['rust', 'web']);
  });

  it('caps the count at 12', () => {
    const many = Array.from({ length: 20 }, (_, i) => `t${i}`).join(',');
    expect(parseTags(many)).toHaveLength(12);
  });

  it('returns an empty array for empty/garbage input', () => {
    expect(parseTags('')).toEqual([]);
    expect(parseTags('   ')).toEqual([]);
  });
});

describe('mergeTags', () => {
  it('unions existing + added, order-preserving', () => {
    expect(mergeTags(['a', 'b'], ['c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('de-duplicates case-insensitively, keeping the existing form', () => {
    expect(mergeTags(['Rust'], ['rust', 'web'])).toEqual(['Rust', 'web']);
  });

  it('drops blanks', () => {
    expect(mergeTags(['a'], ['', '  ', 'b'])).toEqual(['a', 'b']);
  });
});
