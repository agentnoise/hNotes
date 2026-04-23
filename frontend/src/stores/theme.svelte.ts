/**
 * Theme store — manages light/dark theme mode.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Persists preference to localStorage under key `hnotes-theme-mode`.
 * Falls back to `prefers-color-scheme` media query on first visit.
 * Updates the `data-theme` attribute on <html> to switch themes.
 */

const STORAGE_KEY = 'hnotes-theme-mode';
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors (Safari private mode, quota exceeded, etc.)
  }
}

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Reactive state — current theme mode */
let currentMode = $state<'light' | 'dark'>('light');

/** Whether initTheme() has been called (prevents double-init) */
let initialized = false;

/** References for system preference listener cleanup */
let systemPrefHandler: ((e: MediaQueryListEvent) => void) | null = null;
let systemPrefMediaQuery: MediaQueryList | null = null;

/** Get the current theme mode */
export function getCurrentMode(): 'light' | 'dark' {
  return currentMode;
}

/**
 * Initialize theme on app startup.
 * Reads localStorage, falls back to prefers-color-scheme, then defaults to 'light'.
 * Sets the data-theme attribute on <html>.
 */
export function initTheme(): void {
  if (initialized) return;
  initialized = true;

  // Priority: localStorage > prefers-color-scheme > default 'light'
  const stored = safeGetItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') {
    setMode(stored);
    setupSystemPreferenceListener();
    return;
  }

  // No stored preference — check system preference
  if (typeof window !== 'undefined' && window.matchMedia) {
    const prefersDark = window.matchMedia(DARK_MEDIA_QUERY).matches;
    setMode(prefersDark ? 'dark' : 'light');
    setupSystemPreferenceListener();
  } else {
    setMode('light');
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
    if (stored === 'light' || stored === 'dark') return;

    const newMode = e.matches ? 'dark' : 'light';
    setMode(newMode);
  };

  mediaQuery.addEventListener('change', handler);
  systemPrefHandler = handler;
  systemPrefMediaQuery = mediaQuery;
}

/**
 * Toggle between light and dark mode.
 * Persists the new mode to localStorage and updates data-theme attribute.
 */
export function toggleMode(): void {
  const newMode = currentMode === 'light' ? 'dark' : 'light';
  setMode(newMode);
}

/**
 * Set a specific theme mode.
 * Persists to localStorage and updates data-theme attribute on <html>.
 */
export function setMode(mode: 'light' | 'dark'): void {
  currentMode = mode;
  safeSetItem(STORAGE_KEY, mode);
  document.documentElement.setAttribute('data-theme', mode);
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  // Remove system preference listener if active
  if (systemPrefHandler && systemPrefMediaQuery) {
    systemPrefMediaQuery.removeEventListener('change', systemPrefHandler);
  }
  systemPrefHandler = null;
  systemPrefMediaQuery = null;
  currentMode = 'light';
  initialized = false;
}
