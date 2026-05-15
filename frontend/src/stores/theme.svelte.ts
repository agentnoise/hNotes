/**
 * Theme store — manages theme mode (light/dark/peaches) and custom themes.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Persists preference to localStorage under key `hnotes-theme-mode`.
 * Falls back to `prefers-color-scheme` media query on first visit.
 * Updates the `data-theme` attribute on <html> to switch themes.
 * Custom themes fetched from backend and applied via CSS custom properties.
 */

import type { CustomTheme } from '@app-types/index';
import {
  listThemes,
  getTheme,
  createTheme,
  updateTheme,
  deleteTheme,
  getActiveTheme,
  setActiveTheme,
} from '@api/themes';
import { safeSetItem, safeGetItem } from '@utils/storage';

const STORAGE_KEY = 'hnotes-theme-mode';
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export type ThemeMode = 'light' | 'dark' | 'peaches' | 'midnight-mint' | 'ancient-bronze';

export const BUILT_IN_THEMES: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'peaches', label: 'Peaches' },
  { value: 'midnight-mint', label: 'Midnight Mint' },
  { value: 'ancient-bronze', label: 'Ancient Bronze' },
];

const VALID_MODES: ThemeMode[] = ['light', 'dark', 'peaches', 'midnight-mint', 'ancient-bronze'];

/** Check if a string is a valid ThemeMode */
function isValidMode(value: string): value is ThemeMode {
  return VALID_MODES.includes(value as ThemeMode);
}

/** Whether a theme mode is not light or dark (i.e., has no custom theme variant) */
function isBuiltinOnlyMode(mode: ThemeMode): boolean {
  return mode !== 'light' && mode !== 'dark';
}
let currentMode = $state<ThemeMode>('light');

/** Currently active custom theme id (null = built-in default) */
let currentThemeId = $state<string | null>(null);

/** Array of user-created custom themes fetched from backend */
let customThemes = $state<CustomTheme[]>([]);

/** Whether a theme fetch/load is in progress */
let loadingThemes = $state<boolean>(false);

/** Whether initTheme() has been called (prevents double-init) */
let initialized = false;

/** References for system preference listener cleanup */
let systemPrefHandler: ((e: MediaQueryListEvent) => void) | null = null;
let systemPrefMediaQuery: MediaQueryList | null = null;

/** Get the current theme mode */
export function getCurrentMode(): ThemeMode {
  return currentMode;
}

/** Get the currently active custom theme id (null = default) */
export function getCurrentThemeId(): string | null {
  return currentThemeId;
}

/** Get all loaded custom themes */
export function getCustomThemes(): CustomTheme[] {
  return customThemes;
}

/** Whether themes are currently loading */
export function isLoadingThemes(): boolean {
  return loadingThemes;
}

/**
 * Load all custom themes from the backend.
 */
export async function loadThemes(): Promise<void> {
  loadingThemes = true;
  try {
    const summaries = await listThemes();
    // Fetch full themes for each summary
    const fullThemes = await Promise.all(
      summaries.map((s) => getTheme(s.id)),
    );
    customThemes = fullThemes;
  } finally {
    loadingThemes = false;
  }
}

/**
 * Select a theme by id (null = built-in default).
 * Applies the theme immediately and persists to backend.
 */
export async function selectTheme(id: string | null): Promise<void> {
  currentThemeId = id;
  if (id === null) {
    // Revert to built-in default: remove all custom CSS overrides
    revertToDefault();
    await setActiveTheme({ theme_id: null, mode: currentMode });
  } else {
    const theme = customThemes.find((t) => t.id === id);
    if (theme) {
      applyCustomTheme(theme);
      await setActiveTheme({ theme_id: id, mode: currentMode });
    }
  }
}

/**
 * Apply a custom theme's CSS properties to the document root.
 */
function applyCustomTheme(theme: CustomTheme): void {
  const modeKey = currentMode === 'peaches' ? 'light' : currentMode;
  const props = theme[modeKey as 'light' | 'dark'];
  if (!props) return;
  for (const [key, value] of Object.entries(props)) {
    document.documentElement.style.setProperty(key, value as string);
  }
}

/**
 * Remove all custom CSS property overrides and revert to built-in defaults.
 */
function revertToDefault(): void {
  // Remove all --color-* custom properties we might have set
  // We don't know exactly which were set, so remove common ones
  // A simpler approach: clear all inline styles on documentElement
  // But that might break other inline styles. Instead, we use
  // the known properties from the custom themes.
  const allProps = new Set<string>();
  for (const theme of customThemes) {
    for (const key of Object.keys(theme.light)) {
      allProps.add(key);
    }
    for (const key of Object.keys(theme.dark)) {
      allProps.add(key);
    }
  }
  for (const key of allProps) {
    document.documentElement.style.removeProperty(key);
  }
}

/**
 * Save a new custom theme to the backend.
 * After save, reloads the theme list.
 */
export async function saveCustomTheme(
  name: string,
  light: Record<string, string>,
  dark: Record<string, string>,
): Promise<CustomTheme> {
  const theme = await createTheme({ name, light, dark });
  await loadThemes();
  return theme;
}

/**
 * Update an existing custom theme.
 */
export async function updateCustomTheme(
  id: string,
  light?: Record<string, string>,
  dark?: Record<string, string>,
  name?: string,
): Promise<CustomTheme> {
  const theme = await updateTheme(id, { light, dark, name });
  await loadThemes();
  return theme;
}

/**
 * Delete a custom theme and revert to default if it was active.
 */
export async function deleteCustomTheme(id: string): Promise<void> {
  await deleteTheme(id);
  if (currentThemeId === id) {
    currentThemeId = null;
    revertToDefault();
    await setActiveTheme({ theme_id: null, mode: currentMode });
  }
  await loadThemes();
}

/**
 * Initialize theme on app startup.
 * Reads localStorage, falls back to prefers-color-scheme, then defaults to 'light'.
 * Also fetches active theme from backend and applies it.
 * Sets the data-theme attribute on <html>.
 */
export async function initTheme(): Promise<void> {
  if (initialized) return;
  initialized = true;

  // Priority: localStorage > prefers-color-scheme > default 'light'
  const stored = safeGetItem(STORAGE_KEY);
  if (isValidMode(stored ?? '')) {
    setMode(stored as ThemeMode);
    setupSystemPreferenceListener();
  } else if (typeof window !== 'undefined' && window.matchMedia) {
    const prefersDark = window.matchMedia(DARK_MEDIA_QUERY).matches;
    setMode(prefersDark ? 'dark' : 'light');
    setupSystemPreferenceListener();
  } else {
    setMode('light');
  }

  // Fetch active theme from backend and apply if custom
  try {
    const active = await getActiveTheme();
    if (active.theme_id) {
      currentThemeId = active.theme_id;
      await loadThemes();
      const theme = customThemes.find((t) => t.id === active.theme_id);
      if (theme) {
        applyCustomTheme(theme);
      }
    }
    // Only use backend mode if no local preference exists
    // (localStorage is the source of truth for theme mode)
    if (!stored && isValidMode(active.mode)) {
      setMode(active.mode);
    }
  } catch {
    // Backend may be unavailable — fall back to local-only mode
  }
}

/**
 * Listen for system color scheme changes.
 * Only applies when the user has NOT explicitly set a preference (no localStorage value).
 * If the user has manually toggled, their choice is respected.
 */
function setupSystemPreferenceListener(): void {
  if (typeof window === 'undefined' || !window.matchMedia) return;

  const mediaQuery = window.matchMedia(DARK_MEDIA_QUERY);
  const handler = (e: MediaQueryListEvent) => {
    // Only react if the user hasn't set an explicit preference
    const stored = safeGetItem(STORAGE_KEY);
    if (isValidMode(stored ?? '')) return;

    const newMode = e.matches ? 'dark' : 'light';
    setMode(newMode);
  };

  mediaQuery.addEventListener('change', handler);
  systemPrefHandler = handler;
  systemPrefMediaQuery = mediaQuery;
}

/**
 * Cycle through built-in themes: light → dark → peaches → midnight-mint → ancient-bronze → light.
 * Delegates to setMode which handles custom theme re-application.
 */
export function toggleMode(): void {
  const order: ThemeMode[] = ['light', 'dark', 'peaches', 'midnight-mint', 'ancient-bronze'];
  const idx = order.indexOf(currentMode);
  const next = idx >= 0 ? order[(idx + 1) % order.length] : 'light';
  setMode(next);
}

/**
 * Set a specific theme mode.
 * Persists to localStorage and updates data-theme attribute on <html>.
 * When switching to 'peaches', reverts any custom theme (custom themes only
 * provide light/dark variants, not peaches). For light/dark, re-applies
 * custom theme properties if one is active.
 */
export function setMode(mode: ThemeMode): void {
  currentMode = mode;
  safeSetItem(STORAGE_KEY, mode);
  document.documentElement.setAttribute('data-theme', mode);

  if (isBuiltinOnlyMode(mode)) {
    revertToDefault();
  } else if (currentThemeId) {
    const theme = customThemes.find((t) => t.id === currentThemeId);
    if (theme) {
      applyCustomTheme(theme);
    }
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  if (systemPrefHandler && systemPrefMediaQuery) {
    systemPrefMediaQuery.removeEventListener('change', systemPrefHandler);
  }
  systemPrefHandler = null;
  systemPrefMediaQuery = null;
  currentMode = 'light';
  currentThemeId = null;
  customThemes = [];
  loadingThemes = false;
  initialized = false;
}
