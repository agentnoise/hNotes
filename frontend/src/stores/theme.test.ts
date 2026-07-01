import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Workspace } from '@app-types/index';
import {
  getCurrentMode,
  toggleMode,
  setMode,
  initTheme,
  resetStore,
  getCurrentThemeId,
  getCustomThemes,
  isLoadingThemes,
  loadThemes,
  selectTheme,
  saveCustomTheme,
  deleteCustomTheme,
  getScope,
  setScope,
  restoreWorkspaceTheme,
  BUILT_IN_THEMES,
  getPreferredLightMode,
  getPreferredDarkMode,
  setPreferredLightMode,
  setPreferredDarkMode,
  selectThemeMode,
} from './theme.svelte';

// Mock the themes API module
vi.mock('@api/themes', () => ({
  listThemes: vi.fn(),
  getTheme: vi.fn(),
  createTheme: vi.fn(),
  updateTheme: vi.fn(),
  deleteTheme: vi.fn(),
  getActiveTheme: vi.fn(),
  setActiveTheme: vi.fn(),
  setActiveThemeScope: vi.fn(),
  setActivePreferred: vi.fn(),
}));

// Mock the workspace API + store (theme store writes per-workspace prefs here)
vi.mock('@api/workspace', () => ({
  updateWorkspace: vi.fn(),
}));
vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: vi.fn(),
  syncActiveWorkspaceSettings: vi.fn(),
}));

import {
  listThemes,
  getTheme,
  createTheme,
  deleteTheme,
  setActiveTheme,
  setActiveThemeScope,
  setActivePreferred,
} from '@api/themes';
import { updateWorkspace } from '@api/workspace';
import { getActiveWorkspace, syncActiveWorkspaceSettings } from '@stores/workspaceStore.svelte';

const mockListThemes = vi.mocked(listThemes);
const mockGetTheme = vi.mocked(getTheme);
const mockCreateTheme = vi.mocked(createTheme);
const mockDeleteTheme = vi.mocked(deleteTheme);
const mockSetActiveTheme = vi.mocked(setActiveTheme);
const mockSetActiveThemeScope = vi.mocked(setActiveThemeScope);
const mockSetActivePreferred = vi.mocked(setActivePreferred);
const mockUpdateWorkspace = vi.mocked(updateWorkspace);
const mockGetActiveWorkspace = vi.mocked(getActiveWorkspace);
const mockSyncActiveWorkspaceSettings = vi.mocked(syncActiveWorkspaceSettings);

/** Build a Workspace fixture with the given settings bag. */
function makeWorkspace(settings: Record<string, string> = {}): Workspace {
  return {
    id: 'ws-1',
    name: 'Test',
    root_path: '/tmp/test',
    settings,
    created_at: 0,
  };
}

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

// Mock document.documentElement
let styleProperties: Record<string, string> = {};
const setPropertyMock = vi.fn((key: string, value: string) => {
  styleProperties[key] = value;
});
const removePropertyMock = vi.fn((key: string) => {
  delete styleProperties[key];
});
const setAttributeMock = vi.fn();

// Mock window.matchMedia
const matchMediaMock = vi.fn();

describe('theme store', () => {
  beforeEach(() => {
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();
    styleProperties = {};

    // setActivePreferred is called fire-and-forget with .catch(); give it a
    // resolved value so the chained .catch() never throws synchronously.
    mockSetActivePreferred.mockResolvedValue({
      theme_id: null,
      mode: 'light',
      scope: 'global',
      preferred_light: 'concrete-mahogany',
      preferred_dark: 'almanac-night',
    });

    // Mock document.documentElement
    vi.stubGlobal('document', {
      documentElement: {
        setAttribute: setAttributeMock,
        getAttribute: vi.fn(),
        style: {
          setProperty: setPropertyMock,
          removeProperty: removePropertyMock,
        },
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

    it('sets mode to "peaches" and updates data-theme attribute', () => {
      setMode('peaches');
      expect(getCurrentMode()).toBe('peaches');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'peaches');
    });

    it('sets mode to "midnight-mint" and updates data-theme attribute', () => {
      setMode('midnight-mint');
      expect(getCurrentMode()).toBe('midnight-mint');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'midnight-mint');
    });

    it('sets mode to "ancient-bronze" and updates data-theme attribute', () => {
      setMode('ancient-bronze');
      expect(getCurrentMode()).toBe('ancient-bronze');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'ancient-bronze');
    });

    it('persists mode to localStorage', () => {
      setMode('dark');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-theme-mode', 'dark');
    });
  });

  describe('toggleMode (default light/dark)', () => {
    it('toggles the default light theme to the default dark theme', () => {
      setMode('concrete-mahogany');
      toggleMode();
      expect(getCurrentMode()).toBe('almanac-night');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'almanac-night');
    });

    it('toggles the default dark theme to the default light theme', () => {
      setMode('almanac-night');
      toggleMode();
      expect(getCurrentMode()).toBe('concrete-mahogany');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'concrete-mahogany');
    });

    it('jumps from any light theme to the default dark theme (Almanac Night)', () => {
      for (const light of ['light', 'peaches', 'almanac-day'] as const) {
        setMode(light);
        toggleMode();
        expect(getCurrentMode()).toBe('almanac-night');
      }
    });

    it('jumps from any dark theme to the default light theme (Concrete & Mahogany)', () => {
      for (const dark of ['dark', 'midnight-mint', 'ancient-bronze'] as const) {
        setMode(dark);
        toggleMode();
        expect(getCurrentMode()).toBe('concrete-mahogany');
      }
    });

    it('persists toggled mode to localStorage', () => {
      setMode('concrete-mahogany');
      toggleMode();
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-theme-mode', 'almanac-night');
    });
  });

  describe('preferred light/dark themes', () => {
    it('defaults to Concrete & Mahogany (light) and Almanac Night (dark)', () => {
      expect(getPreferredLightMode()).toBe('concrete-mahogany');
      expect(getPreferredDarkMode()).toBe('almanac-night');
    });

    it('setPreferredLightMode / setPreferredDarkMode persist the picks', () => {
      setPreferredLightMode('peaches');
      setPreferredDarkMode('midnight-mint');
      expect(getPreferredLightMode()).toBe('peaches');
      expect(getPreferredDarkMode()).toBe('midnight-mint');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-preferred-light', 'peaches');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-preferred-dark', 'midnight-mint');
    });

    it('ignores a setter call with the wrong brightness', () => {
      setPreferredLightMode('dark'); // dark theme — ignored
      setPreferredDarkMode('light'); // light theme — ignored
      expect(getPreferredLightMode()).toBe('concrete-mahogany');
      expect(getPreferredDarkMode()).toBe('almanac-night');
    });

    it('selectThemeMode applies a theme and remembers it for its brightness', () => {
      selectThemeMode('almanac-day');
      expect(getCurrentMode()).toBe('almanac-day');
      expect(getPreferredLightMode()).toBe('almanac-day');

      selectThemeMode('ancient-bronze');
      expect(getCurrentMode()).toBe('ancient-bronze');
      expect(getPreferredDarkMode()).toBe('ancient-bronze');
    });

    it('toggleMode swaps between the chosen preferred light + dark themes', () => {
      setPreferredLightMode('peaches');
      setPreferredDarkMode('dark');

      setMode('peaches');
      toggleMode();
      expect(getCurrentMode()).toBe('dark'); // preferred dark
      toggleMode();
      expect(getCurrentMode()).toBe('peaches'); // preferred light
    });
  });

  describe('initTheme', () => {
    it('reads localStorage and sets mode from stored value', async () => {
      localStorageMock.getItem.mockReturnValue('dark');
      await initTheme();
      expect(getCurrentMode()).toBe('dark');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'dark');
    });

    it('reads localStorage and sets light when stored value is light', async () => {
      localStorageMock.getItem.mockReturnValue('light');
      await initTheme();
      expect(getCurrentMode()).toBe('light');
    });

    it('reads localStorage and sets peaches when stored value is peaches', async () => {
      localStorageMock.getItem.mockReturnValue('peaches');
      await initTheme();
      expect(getCurrentMode()).toBe('peaches');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'peaches');
    });

    it('reads localStorage and sets midnight-mint when stored value is midnight-mint', async () => {
      localStorageMock.getItem.mockReturnValue('midnight-mint');
      await initTheme();
      expect(getCurrentMode()).toBe('midnight-mint');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'midnight-mint');
    });

    it('reads localStorage and sets ancient-bronze when stored value is ancient-bronze', async () => {
      localStorageMock.getItem.mockReturnValue('ancient-bronze');
      await initTheme();
      expect(getCurrentMode()).toBe('ancient-bronze');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'ancient-bronze');
    });

    it('falls back to almanac-night (default dark) on prefers-color-scheme dark with no localStorage entry', async () => {
      localStorageMock.getItem.mockReturnValue(null);
      matchMediaMock.mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
      await initTheme();
      expect(getCurrentMode()).toBe('almanac-night');
    });

    it('falls back to concrete-mahogany (default light) on prefers-color-scheme light with no localStorage entry', async () => {
      localStorageMock.getItem.mockReturnValue(null);
      matchMediaMock.mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
      await initTheme();
      expect(getCurrentMode()).toBe('concrete-mahogany');
    });

    it('defaults to concrete-mahogany when no localStorage and no matchMedia', async () => {
      localStorageMock.getItem.mockReturnValue(null);
      vi.stubGlobal('window', { matchMedia: undefined });
      await initTheme();
      expect(getCurrentMode()).toBe('concrete-mahogany');
    });

    it('does not re-initialize on second call', async () => {
      localStorageMock.getItem.mockReturnValue('dark');
      await initTheme();
      const callCount = setAttributeMock.mock.calls.length;
      await initTheme();
      expect(setAttributeMock.mock.calls.length).toBe(callCount);
    });
  });

  describe('resetStore', () => {
    it('resets mode to light and allows re-initialization', async () => {
      localStorageMock.getItem.mockReturnValue('dark');
      await initTheme();
      expect(getCurrentMode()).toBe('dark');

      resetStore();
      expect(getCurrentMode()).toBe('light');

      localStorageMock.getItem.mockReturnValue('light');
      await initTheme();
      expect(getCurrentMode()).toBe('light');
    });
  });

  describe('system preference listener', () => {
    it('switches mode when system preference changes and no localStorage value', () => {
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
      expect(getCurrentMode()).toBe('concrete-mahogany');

      localStorageMock.getItem.mockReturnValue(null);
      const event = { matches: true } as MediaQueryListEvent;
      listeners.forEach((handler) => handler(event));

      expect(getCurrentMode()).toBe('almanac-night');
      expect(setAttributeMock).toHaveBeenCalledWith('data-theme', 'almanac-night');
    });

    it('does NOT switch mode when user has explicit localStorage preference (light)', () => {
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

      const event = { matches: true } as MediaQueryListEvent;
      listeners.forEach((handler) => handler(event));

      expect(getCurrentMode()).toBe('light');
    });

    it('does NOT switch mode when user has explicit localStorage preference (peaches)', () => {
      const listeners: Array<(e: MediaQueryListEvent) => void> = [];
      const mediaQueryMock = {
        matches: false,
        addEventListener: vi.fn((_event: string, handler: (e: MediaQueryListEvent) => void) => {
          listeners.push(handler);
        }),
        removeEventListener: vi.fn(),
      };
      matchMediaMock.mockReturnValue(mediaQueryMock);
      localStorageMock.getItem.mockReturnValue('peaches');

      initTheme();
      expect(getCurrentMode()).toBe('peaches');

      const event = { matches: true } as MediaQueryListEvent;
      listeners.forEach((handler) => handler(event));

      expect(getCurrentMode()).toBe('peaches');
    });
  });

  // ============================================================
  // Custom Theme Support (Goal 11e)
  // ============================================================

  describe('getCurrentThemeId', () => {
    it('returns null by default', () => {
      expect(getCurrentThemeId()).toBeNull();
    });
  });

  describe('getCustomThemes', () => {
    it('returns empty array by default', () => {
      expect(getCustomThemes()).toEqual([]);
    });
  });

  describe('isLoadingThemes', () => {
    it('returns false by default', () => {
      expect(isLoadingThemes()).toBe(false);
    });
  });

  describe('loadThemes', () => {
    it('fetches themes from backend and populates customThemes', async () => {
      const summaries = [
        { id: 't1', name: 'Ocean', light_count: 5, dark_count: 5 },
      ];
      const fullTheme = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      mockListThemes.mockResolvedValueOnce(summaries);
      mockGetTheme.mockResolvedValueOnce(fullTheme);

      await loadThemes();

      expect(getCustomThemes()).toEqual([fullTheme]);
      expect(isLoadingThemes()).toBe(false);
    });

    it('sets loading to true while fetching', async () => {
      mockListThemes.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve([]), 10)));
      const promise = loadThemes();
      expect(isLoadingThemes()).toBe(true);
      await promise;
      expect(isLoadingThemes()).toBe(false);
    });
  });

  describe('selectTheme', () => {
    it('selects default theme (null) and clears custom properties', async () => {
      mockSetActiveTheme.mockResolvedValueOnce({ theme_id: null, mode: 'light' as const, scope: 'global' as const });
      await selectTheme(null);
      expect(getCurrentThemeId()).toBeNull();
      expect(mockSetActiveTheme).toHaveBeenCalledWith({ theme_id: null, mode: 'light' as const });
    });

    it('selects a custom theme and applies its properties', async () => {
      const theme = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      mockListThemes.mockResolvedValueOnce([{ id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 }]);
      mockGetTheme.mockResolvedValueOnce(theme);
      await loadThemes();

      setMode('light');
      mockSetActiveTheme.mockResolvedValueOnce({ theme_id: 't1', mode: 'light' as const, scope: 'global' as const });
      await selectTheme('t1');

      expect(getCurrentThemeId()).toBe('t1');
      expect(setPropertyMock).toHaveBeenCalledWith('--color-bg', '#e0f7fa');
      expect(mockSetActiveTheme).toHaveBeenCalledWith({ theme_id: 't1', mode: 'light' as const });
    });
  });

  describe('saveCustomTheme', () => {
    it('creates a new theme and reloads the list', async () => {
      const newTheme = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      mockCreateTheme.mockResolvedValueOnce(newTheme);
      mockListThemes.mockResolvedValueOnce([]);

      const result = await saveCustomTheme('Ocean', { '--color-bg': '#e0f7fa' }, { '--color-bg': '#006064' });

      expect(result).toEqual(newTheme);
      expect(mockCreateTheme).toHaveBeenCalledWith({
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      });
    });
  });

  describe('deleteCustomTheme', () => {
    it('deletes a theme and reverts to default if it was active', async () => {
      const theme = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      mockListThemes.mockResolvedValueOnce([{ id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 }]);
      mockGetTheme.mockResolvedValueOnce(theme);
      await loadThemes();

      setMode('light');
      mockSetActiveTheme.mockResolvedValueOnce({ theme_id: 't1', mode: 'light' as const, scope: 'global' as const });
      await selectTheme('t1');
      expect(getCurrentThemeId()).toBe('t1');

      mockDeleteTheme.mockResolvedValueOnce(undefined);
      mockSetActiveTheme.mockResolvedValueOnce({ theme_id: null, mode: 'light' as const, scope: 'global' as const });
      mockListThemes.mockResolvedValueOnce([]);
      await deleteCustomTheme('t1');

      expect(getCurrentThemeId()).toBeNull();
      expect(mockDeleteTheme).toHaveBeenCalledWith('t1');
      expect(mockSetActiveTheme).toHaveBeenCalledWith({ theme_id: null, mode: 'light' as const });
    });

    it('deletes a theme without affecting current theme if different', async () => {
      mockDeleteTheme.mockResolvedValueOnce(undefined);
      mockListThemes.mockResolvedValueOnce([]);
      await deleteCustomTheme('t1');
      expect(getCurrentThemeId()).toBeNull();
      expect(mockSetActiveTheme).not.toHaveBeenCalled();
    });
  });

  describe('toggleMode with custom theme active', () => {
    it('applies custom theme dark properties when toggling to a dark edition', async () => {
      const theme = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      mockListThemes.mockResolvedValueOnce([{ id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 }]);
      mockGetTheme.mockResolvedValueOnce(theme);
      await loadThemes();

      setMode('light');
      mockSetActiveTheme.mockResolvedValueOnce({ theme_id: 't1', mode: 'light' as const, scope: 'global' as const });
      await selectTheme('t1');

      setPropertyMock.mockClear();
      toggleMode();

      expect(getCurrentMode()).toBe('almanac-night');
      expect(setPropertyMock).toHaveBeenCalledWith('--color-bg', '#006064');
    });
  });

  describe('theme scope (per-workspace)', () => {
    beforeEach(() => {
      // Re-establish implementations cleared by the outer vi.clearAllMocks()
      mockUpdateWorkspace.mockResolvedValue(makeWorkspace());
      mockGetActiveWorkspace.mockReturnValue(null);
      // setScope fires the backend write through this; vi.fn() returns
      // undefined by default, so .catch() would throw synchronously.
      mockSetActiveThemeScope.mockResolvedValue({
        theme_id: null,
        mode: 'light' as const,
        scope: 'per-workspace' as const,
      });
    });

    it('defaults to "per-workspace" and persists scope toggle to the backend', () => {
      expect(getScope()).toBe('per-workspace');

      setScope('global');

      expect(getScope()).toBe('global');
      expect(mockSetActiveThemeScope).toHaveBeenCalledWith('global');
    });

    it('per-workspace setMode() saves theme_mode to workspace settings', () => {
      setScope('per-workspace');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace({ sidebar_collapsed: 'true' }));

      setMode('dark');

      expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
        settings: {
          sidebar_collapsed: 'true',
          theme_mode: 'dark',
          theme_id: '',
          preferred_light: 'concrete-mahogany',
          preferred_dark: 'almanac-night',
        },
      });
    });

    it('per-workspace setMode() syncs the in-memory workspace settings (stale-cache bug regression)', () => {
      // Regression: without this the workspace list is never refreshed on a
      // plain switch, so restoreWorkspaceTheme() reads stale settings and the
      // per-workspace theme silently applies globally.
      setScope('per-workspace');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace({ sidebar_collapsed: 'true' }));

      setMode('dark');

      expect(mockSyncActiveWorkspaceSettings).toHaveBeenCalledWith({
        sidebar_collapsed: 'true',
        theme_mode: 'dark',
        theme_id: '',
        preferred_light: 'concrete-mahogany',
        preferred_dark: 'almanac-night',
      });
    });

    it('per-workspace selectTheme() saves theme_id to workspace settings', async () => {
      setScope('per-workspace');
      setMode('light');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());

      await selectTheme('t1');

      expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
        settings: {
          theme_mode: 'light',
          theme_id: 't1',
          preferred_light: 'concrete-mahogany',
          preferred_dark: 'almanac-night',
        },
      });
    });

    it('restoreWorkspaceTheme() restores the day/night toggle endpoints from workspace settings', () => {
      setScope('per-workspace');

      restoreWorkspaceTheme(makeWorkspace({
        theme_mode: 'dark',
        preferred_light: 'peaches',
        preferred_dark: 'midnight-mint',
      }));

      expect(getPreferredLightMode()).toBe('peaches');
      expect(getPreferredDarkMode()).toBe('midnight-mint');
      // Restoring must not re-persist (neither to the workspace nor the
      // global preferred endpoint).
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
      expect(mockSetActivePreferred).not.toHaveBeenCalled();
    });

    it('per-workspace: picking a theme writes the toggle endpoints to workspace settings, not the global endpoint', () => {
      setScope('per-workspace');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());

      selectThemeMode('peaches'); // a light-canvas theme → preferred light

      expect(mockSetActivePreferred).not.toHaveBeenCalled();
      expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
        settings: expect.objectContaining({ preferred_light: 'peaches' }),
      });
    });

    it('global: picking a theme persists the toggle endpoints to the server-side active theme', () => {
      setScope('global');

      selectThemeMode('peaches'); // preferred light endpoint

      expect(mockSetActivePreferred).toHaveBeenCalledWith({
        light: 'peaches',
        dark: 'almanac-night',
      });
      // Global scope must not touch workspace settings.
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });

    it('restoreWorkspaceTheme() applies the workspace mode on switch without re-persisting', () => {
      setScope('per-workspace');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace({ theme_mode: 'dark' }));

      restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'dark' }));

      expect(getCurrentMode()).toBe('dark');
      // The restore guard must suppress the write-back loop
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });

    it('workspace with no saved theme_mode inherits the global theme (no-op)', () => {
      setMode('peaches'); // global theme in effect
      setScope('per-workspace');

      restoreWorkspaceTheme(makeWorkspace({ sidebar_collapsed: 'false' }));

      expect(getCurrentMode()).toBe('peaches');
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });

    it('global scope: setMode() does NOT write to workspace settings', () => {
      setScope('global');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());

      setMode('dark');

      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });

    describe('restoreWorkspaceTheme edge cases (29C)', () => {
      const ocean = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };

      beforeEach(() => {
        mockSetActiveTheme.mockResolvedValue({ theme_id: null, mode: 'light' as const, scope: 'global' as const });
        setScope('per-workspace');
      });

      it('applies a valid custom theme + mode from workspace settings', async () => {
        mockListThemes.mockResolvedValueOnce([
          { id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 },
        ]);
        mockGetTheme.mockResolvedValueOnce(ocean);
        await loadThemes();

        restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'light', theme_id: 't1' }));

        expect(getCurrentMode()).toBe('light');
        expect(getCurrentThemeId()).toBe('t1');
        expect(setPropertyMock).toHaveBeenCalledWith('--color-bg', '#e0f7fa');
      });

      it('mode set but no theme_id: clears a custom theme inherited from the previous workspace', async () => {
        mockListThemes.mockResolvedValueOnce([
          { id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 },
        ]);
        mockGetTheme.mockResolvedValueOnce(ocean);
        await loadThemes();
        await selectTheme('t1');
        expect(getCurrentThemeId()).toBe('t1');

        restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'dark' }));

        expect(getCurrentMode()).toBe('dark');
        expect(getCurrentThemeId()).toBeNull();
      });

      it('theme_id referencing a deleted/unknown theme falls back to the mode with no custom overrides', () => {
        restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'dark', theme_id: 'ghost' }));

        expect(getCurrentMode()).toBe('dark');
        expect(getCurrentThemeId()).toBeNull();
      });

      it('global scope: workspace switch does NOT change the theme (no-op)', () => {
        setScope('global');
        setMode('peaches');

        restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'dark', theme_id: 't1' }));

        expect(getCurrentMode()).toBe('peaches');
        expect(getCurrentThemeId()).toBeNull();
        expect(mockUpdateWorkspace).not.toHaveBeenCalled();
      });
    });
  });

  describe('theme scope — full coverage (29D)', () => {
    const ocean = {
      id: 't1',
      name: 'Ocean',
      light: { '--color-bg': '#e0f7fa' },
      dark: { '--color-bg': '#006064' },
    };

    beforeEach(() => {
      mockUpdateWorkspace.mockResolvedValue(makeWorkspace());
      mockGetActiveWorkspace.mockReturnValue(null);
      mockSetActiveTheme.mockResolvedValue({ theme_id: null, mode: 'light' as const, scope: 'global' as const });
      mockSetActiveThemeScope.mockResolvedValue({
        theme_id: null,
        mode: 'light' as const,
        scope: 'global' as const,
      });
    });

    it('scope round-trips per-workspace → global → per-workspace', () => {
      expect(getScope()).toBe('per-workspace');

      setScope('global');
      expect(getScope()).toBe('global');
      expect(mockSetActiveThemeScope).toHaveBeenCalledWith('global');

      setScope('per-workspace');
      expect(getScope()).toBe('per-workspace');
      expect(mockSetActiveThemeScope).toHaveBeenCalledWith('per-workspace');
    });

    it('per-workspace → global: theme stays put and future changes are global-only', () => {
      setScope('per-workspace');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());
      setMode('dark');
      expect(mockUpdateWorkspace).toHaveBeenCalled();

      // Toggling scope must not itself change the visible theme
      setScope('global');
      expect(getCurrentMode()).toBe('dark');

      mockUpdateWorkspace.mockClear();
      setMode('peaches');
      expect(getCurrentMode()).toBe('peaches');
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });

    it('global → per-workspace: opting in snapshots the current theme to the workspace', () => {
      // Global scope: a normal theme change does not touch the workspace
      setScope('global');
      setMode('dark');
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();

      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());
      // Mirrors AppearanceSection.selectScope('per-workspace')
      setScope('per-workspace');
      setMode(getCurrentMode());

      expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
        settings: {
          theme_mode: 'dark',
          theme_id: '',
          preferred_light: 'concrete-mahogany',
          preferred_dark: 'almanac-night',
        },
      });
    });

    it('custom theme per-workspace: workspace stores both theme_mode and theme_id', async () => {
      mockListThemes.mockResolvedValueOnce([
        { id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 },
      ]);
      mockGetTheme.mockResolvedValueOnce(ocean);
      await loadThemes();

      setScope('per-workspace');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());
      setMode('dark');
      await selectTheme('t1');

      expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
        settings: {
          theme_mode: 'dark',
          theme_id: 't1',
          preferred_light: 'concrete-mahogany',
          preferred_dark: 'almanac-night',
        },
      });
    });

    it('rapid workspace switches apply synchronously with last-switch-wins (no stale state)', () => {
      setScope('per-workspace');

      restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'dark' }));
      expect(getCurrentMode()).toBe('dark');
      restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'peaches' }));
      expect(getCurrentMode()).toBe('peaches');
      restoreWorkspaceTheme(makeWorkspace({ theme_mode: 'light', theme_id: '' }));

      // Final state reflects only the last switch — applied synchronously,
      // no await, no flicker/stale theme id.
      expect(getCurrentMode()).toBe('light');
      expect(getCurrentThemeId()).toBeNull();
    });

    it('regression: all 5 built-in themes work in global mode without touching workspace settings', () => {
      setScope('global');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());

      for (const { value } of BUILT_IN_THEMES) {
        setMode(value);
        expect(getCurrentMode()).toBe(value);
        expect(setAttributeMock).toHaveBeenCalledWith('data-theme', value);
      }

      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });

    it('regression: custom themes still work in global mode without touching workspace settings', async () => {
      mockListThemes.mockResolvedValueOnce([
        { id: 't1', name: 'Ocean', light_count: 1, dark_count: 1 },
      ]);
      mockGetTheme.mockResolvedValueOnce(ocean);
      await loadThemes();
      setScope('global');
      mockGetActiveWorkspace.mockReturnValue(makeWorkspace());

      await selectTheme('t1');

      expect(getCurrentThemeId()).toBe('t1');
      expect(setPropertyMock).toHaveBeenCalledWith('--color-bg', '#e0f7fa');
      expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    });
  });
});
