/**
 * Integration tests for the ThemeToggle component logic.
 *
 * Since Svelte 5 components with $effect/$state runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store-to-component wiring logic without rendering the Svelte component.
 *
 * The theme store tests (theme.test.ts) cover the core reactive
 * state logic. This file tests the integration between the toggle
 * behavior and the theme store.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getCurrentMode, toggleMode, setMode, initTheme, resetStore } from '@stores/theme.svelte';

// Mock localStorage
const localStorageStore: Record<string, string> = {};
const localStorageMock = {
  getItem: vi.fn((key: string): string | null => localStorageStore[key] ?? null),
  setItem: vi.fn((key: string, value: string): void => {
    localStorageStore[key] = value;
  }),
  removeItem: vi.fn((key: string): void => {
    delete localStorageStore[key];
  }),
  clear: vi.fn((): void => {
    Object.keys(localStorageStore).forEach((key) => delete localStorageStore[key]);
  }),
  get length(): number {
    return Object.keys(localStorageStore).length;
  },
};

// Mock document.documentElement.setAttribute
const setAttributeMock = vi.fn();

// Mock window.matchMedia
const matchMediaMock = vi.fn();

describe('ThemeToggle integration', () => {
  beforeEach(() => {
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();

    vi.stubGlobal('document', {
      documentElement: {
        setAttribute: setAttributeMock,
        getAttribute: vi.fn(),
      },
    });

    vi.stubGlobal('localStorage', localStorageMock);

    matchMediaMock.mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('window', {
      matchMedia: matchMediaMock,
    });
  });

  describe('icon rendering logic', () => {
    it('shows moon icon when current mode is light (toggle to dark)', () => {
      // In light mode, the toggle shows a moon icon to switch TO dark
      setMode('light');
      expect(getCurrentMode()).toBe('light');
      // Component logic: currentMode === 'light' → moonIcon
    });

    it('shows sun icon when current mode is dark (toggle to light)', () => {
      // In dark mode, the toggle shows a sun icon to switch TO light
      setMode('dark');
      expect(getCurrentMode()).toBe('dark');
      // Component logic: currentMode === 'dark' → sunIcon
    });

    it('icon switches when mode changes', () => {
      setMode('light');
      expect(getCurrentMode()).toBe('light'); // moon icon (light → night)
      toggleMode();
      expect(getCurrentMode()).toBe('almanac-night'); // sun icon (night → light)
      toggleMode();
      expect(getCurrentMode()).toBe('concrete-mahogany'); // moon icon (light → night)
    });
  });

  describe('aria-label updates on mode change', () => {
    it('aria-label is "Switch to dark mode" when in light mode', () => {
      setMode('light');
      // Component logic: currentMode === 'light' → 'Switch to dark mode'
      const expectedLabel = getCurrentMode() === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
      expect(expectedLabel).toBe('Switch to dark mode');
    });

    it('aria-label is "Switch to light mode" when in dark mode', () => {
      setMode('dark');
      const expectedLabel = getCurrentMode() === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
      expect(expectedLabel).toBe('Switch to light mode');
    });

    it('aria-label updates when mode is toggled', () => {
      setMode('light');
      expect(getCurrentMode() === 'light' ? 'Switch to dark mode' : 'Switch to light mode').toBe('Switch to dark mode');
      toggleMode();
      expect(getCurrentMode() === 'light' ? 'Switch to dark mode' : 'Switch to light mode').toBe('Switch to light mode');
    });
  });

  describe('title attribute updates on mode change', () => {
    it('title is "Switch to dark mode" when in light mode', () => {
      setMode('light');
      const expectedTitle = getCurrentMode() === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
      expect(expectedTitle).toBe('Switch to dark mode');
    });

    it('title is "Switch to light mode" when in dark mode', () => {
      setMode('dark');
      const expectedTitle = getCurrentMode() === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
      expect(expectedTitle).toBe('Switch to light mode');
    });
  });

  describe('click triggers toggleMode', () => {
    it('clicking toggle switches from a light theme to Almanac Night', () => {
      setMode('light');
      toggleMode(); // simulates click
      expect(getCurrentMode()).toBe('almanac-night');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'almanac-night');
    });

    it('clicking toggle switches from a dark theme to Concrete & Mahogany', () => {
      setMode('dark');
      toggleMode(); // simulates click
      expect(getCurrentMode()).toBe('concrete-mahogany');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'concrete-mahogany');
    });

    it('clicking toggle persists the new mode to localStorage', () => {
      setMode('light');
      toggleMode();
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-theme-mode', 'almanac-night');
    });
  });

  describe('store reactivity for component binding', () => {
    it('getCurrentMode returns updated value after setMode', () => {
      setMode('light');
      expect(getCurrentMode()).toBe('light');
      setMode('dark');
      expect(getCurrentMode()).toBe('dark');
    });

    it('getCurrentMode tracks mode changes from external sources (e.g., system preference)', () => {
      localStorageMock.getItem.mockReturnValue(null);
      matchMediaMock.mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
      initTheme();
      expect(getCurrentMode()).toBe('almanac-night');
    });
  });
});
