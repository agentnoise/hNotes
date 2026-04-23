import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getCurrentMode, toggleMode, setMode, initTheme, resetStore } from './theme.svelte';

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

describe('theme store', () => {
  beforeEach(() => {
    // Reset store state between tests
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();

    // Mock document.documentElement
    vi.stubGlobal('document', {
      documentElement: {
        setAttribute: setAttributeMock,
        getAttribute: vi.fn(),
      },
    });

    // Mock localStorage
    vi.stubGlobal('localStorage', localStorageMock);

    // Mock window.matchMedia with addEventListener support
    matchMediaMock.mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('window', {
      matchMedia: matchMediaMock,
    });
  });
  describe('getCurrentMode', () => {
    it('returns "light" by default before initTheme', () => {
      expect(getCurrentMode()).toBe('light');
    });

    it('returns the current mode after setMode', () => {
      setMode('dark');
      expect(getCurrentMode()).toBe('dark');
    });
  });

  describe('setMode', () => {
    it('sets mode to "dark" and updates data-theme attribute', () => {
      setMode('dark');
      expect(getCurrentMode()).toBe('dark');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'dark');
    });

    it('sets mode to "light" and updates data-theme attribute', () => {
      setMode('light');
      expect(getCurrentMode()).toBe('light');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'light');
    });

    it('persists mode to localStorage', () => {
      setMode('dark');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-theme-mode', 'dark');
    });
  });

  describe('toggleMode', () => {
    it('toggles from light to dark', () => {
      setMode('light');
      toggleMode();
      expect(getCurrentMode()).toBe('dark');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'dark');
    });

    it('toggles from dark to light', () => {
      setMode('dark');
      toggleMode();
      expect(getCurrentMode()).toBe('light');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'light');
    });

    it('persists toggled mode to localStorage', () => {
      setMode('light');
      toggleMode();
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-theme-mode', 'dark');
    });
  });

  describe('initTheme', () => {
    it('reads localStorage and sets mode from stored value', () => {
      localStorageMock.getItem.mockReturnValue('dark');
      initTheme();
      expect(getCurrentMode()).toBe('dark');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'dark');
    });

    it('reads localStorage and sets light when stored value is light', () => {
      localStorageMock.getItem.mockReturnValue('light');
      initTheme();
      expect(getCurrentMode()).toBe('light');
    });

    it('falls back to prefers-color-scheme dark when no localStorage entry', () => {
      localStorageMock.getItem.mockReturnValue(null);
      matchMediaMock.mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
      initTheme();
      expect(getCurrentMode()).toBe('dark');
    });

    it('falls back to prefers-color-scheme light when no localStorage entry', () => {
      localStorageMock.getItem.mockReturnValue(null);
      matchMediaMock.mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
      initTheme();
      expect(getCurrentMode()).toBe('light');
    });

    it('defaults to light when no localStorage and no matchMedia', () => {
      localStorageMock.getItem.mockReturnValue(null);
      vi.stubGlobal('window', { matchMedia: undefined });
      initTheme();
      expect(getCurrentMode()).toBe('light');
    });

    it('does not re-initialize on second call', () => {
      localStorageMock.getItem.mockReturnValue('dark');
      initTheme();
      const callCount = setAttributeMock.mock.calls.length;
      initTheme();
      expect(setAttributeMock.mock.calls.length).toBe(callCount);
    });
  });

  describe('resetStore', () => {
    it('resets mode to light and allows re-initialization', () => {
      localStorageMock.getItem.mockReturnValue('dark');
      initTheme();
      expect(getCurrentMode()).toBe('dark');

      resetStore();
      expect(getCurrentMode()).toBe('light');

      localStorageMock.getItem.mockReturnValue('light');
      initTheme();
      expect(getCurrentMode()).toBe('light');
    });
  });

  describe('system preference listener', () => {
    it('switches mode when system preference changes and no localStorage value', () => {
      // Set up matchMedia mock with event listener support
      const listeners: Array<(e: MediaQueryListEvent) => void> = [];
      const mediaQueryMock = {
        matches: false,
        addEventListener: vi.fn((_event: string, handler: (e: MediaQueryListEvent) => void) => {
          listeners.push(handler);
        }),
        removeEventListener: vi.fn(),
      };
      matchMediaMock.mockReturnValue(mediaQueryMock);
      localStorageMock.getItem.mockReturnValue(null);

      initTheme();
      expect(getCurrentMode()).toBe('light');

      // Simulate system preference change to dark
      // After initTheme, localStorage still has no value (no explicit user choice)
      localStorageMock.getItem.mockReturnValue(null);
      const event = { matches: true } as MediaQueryListEvent;
      listeners.forEach((handler) => handler(event));

      expect(getCurrentMode()).toBe('dark');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'dark');
    });

    it('does NOT switch mode when user has explicit localStorage preference', () => {
      const listeners: Array<(e: MediaQueryListEvent) => void> = [];
      const mediaQueryMock = {
        matches: false,
        addEventListener: vi.fn((_event: string, handler: (e: MediaQueryListEvent) => void) => {
          listeners.push(handler);
        }),
        removeEventListener: vi.fn(),
      };
      matchMediaMock.mockReturnValue(mediaQueryMock);
      localStorageMock.getItem.mockReturnValue('light');

      initTheme();
      expect(getCurrentMode()).toBe('light');

      // Simulate system preference change to dark
      // But user has explicitly chosen 'light' in localStorage
      localStorageMock.getItem.mockReturnValue('light');
      const event = { matches: true } as MediaQueryListEvent;
      listeners.forEach((handler) => handler(event));

      // Mode should stay light because user has explicit preference
      expect(getCurrentMode()).toBe('light');
    });

    it('resetStore removes the system preference listener', () => {
      const removeEventListenerSpy = vi.fn();
      const mediaQueryMock = {
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: removeEventListenerSpy,
      };
      matchMediaMock.mockReturnValue(mediaQueryMock);
      localStorageMock.getItem.mockReturnValue(null);

      initTheme();
      resetStore();

      expect(removeEventListenerSpy).toHaveBeenCalled();
    });
  });
});
