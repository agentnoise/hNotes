import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock the storage helpers with a tiny in-memory store so the hook
// behaves the same way under vitest's jsdom (which blocks localStorage
// on opaque about:blank origins) as it does in the browser.
const store = new Map<string, string>();
vi.mock('@utils/storage', () => ({
  safeGetItem: vi.fn((key: string) => store.get(key) ?? null),
  safeSetItem: vi.fn((key: string, value: string) => {
    store.set(key, value);
  }),
  safeRemoveItem: vi.fn((key: string) => {
    store.delete(key);
  }),
}));

import {
  loadWhiteboardPrefs,
  saveWhiteboardPrefs,
  type WhiteboardPrefs,
} from './useWhiteboardPrefs';

const PREFS_KEY = 'hnotes_wb_prefs';
const LEGACY_KEY = 'hnotes_wb_pen';

beforeEach(() => {
  store.clear();
});

describe('loadWhiteboardPrefs', () => {
  it('returns {} when no prefs are stored', () => {
    expect(loadWhiteboardPrefs()).toEqual({});
  });

  it('reads a full valid prefs blob', () => {
    store.set(
      PREFS_KEY,
      JSON.stringify({ width: 5, color: '#abc', style: 'dashed', globalSketchy: true }),
    );
    expect(loadWhiteboardPrefs()).toEqual({
      width: 5,
      color: '#abc',
      style: 'dashed',
      globalSketchy: true,
    });
  });

  it('drops invalid pen style values rather than letting them through', () => {
    store.set(
      PREFS_KEY,
      JSON.stringify({ width: 3, style: 'wiggly', color: '#000' }),
    );
    const out = loadWhiteboardPrefs();
    expect(out.style).toBeUndefined();
    expect(out.color).toBe('#000');
  });

  it('drops out-of-range widths', () => {
    store.set(PREFS_KEY, JSON.stringify({ width: -5 }));
    expect(loadWhiteboardPrefs().width).toBeUndefined();

    store.set(PREFS_KEY, JSON.stringify({ width: 9999 }));
    expect(loadWhiteboardPrefs().width).toBeUndefined();
  });

  it('returns {} on unparseable JSON', () => {
    store.set(PREFS_KEY, 'not json');
    expect(loadWhiteboardPrefs()).toEqual({});
  });

  it('migrates the legacy hnotes_wb_pen key in place', () => {
    store.set(
      LEGACY_KEY,
      JSON.stringify({ width: 4, color: '#123', style: 'dotted' }),
    );
    expect(store.has(PREFS_KEY)).toBe(false);

    const out = loadWhiteboardPrefs();
    expect(out).toEqual({ width: 4, color: '#123', style: 'dotted' });

    // After migration the new key is populated and the legacy one is gone.
    expect(store.has(LEGACY_KEY)).toBe(false);
    const stored = JSON.parse(store.get(PREFS_KEY)!) as WhiteboardPrefs;
    expect(stored).toEqual({ width: 4, color: '#123', style: 'dotted' });
  });

  it('prefers the new key over the legacy one when both exist', () => {
    store.set(LEGACY_KEY, JSON.stringify({ width: 99, color: 'legacy' }));
    store.set(PREFS_KEY, JSON.stringify({ width: 7, color: 'new' }));
    expect(loadWhiteboardPrefs()).toEqual({ width: 7, color: 'new' });
    // Legacy left alone (no migration since the new key already exists).
    expect(store.has(LEGACY_KEY)).toBe(true);
  });
});

describe('saveWhiteboardPrefs', () => {
  it('writes the given prefs under the new key', () => {
    saveWhiteboardPrefs({ width: 8, color: '#456', style: 'solid', globalSketchy: false });
    const stored = JSON.parse(store.get(PREFS_KEY)!) as WhiteboardPrefs;
    expect(stored).toEqual({
      width: 8,
      color: '#456',
      style: 'solid',
      globalSketchy: false,
    });
  });

  it('round-trips through load', () => {
    saveWhiteboardPrefs({ width: 6, color: '#789', style: 'dashed', globalSketchy: true });
    expect(loadWhiteboardPrefs()).toEqual({
      width: 6,
      color: '#789',
      style: 'dashed',
      globalSketchy: true,
    });
  });
});
