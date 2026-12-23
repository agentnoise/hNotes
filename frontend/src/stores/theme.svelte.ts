/**
 * Theme store — manages theme mode (light/dark/peaches) and custom themes.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Persists preference to localStorage under key `hnotes-theme-mode`.
 * Falls back to `prefers-color-scheme` media query on first visit.
 * Updates the `data-theme` attribute on <html> to switch themes.
 * Custom themes fetched from backend and applied via CSS custom properties.
 *
 * All of the above is the Classic layout's theme. In the Notebook layout
 * (`@stores/layout.svelte`) `data-theme` is one of Notebook's own two color
 * sets instead; the Classic choice is kept, and still follows workspace
 * switches, so it is right when the user switches back.
 */

import type { CustomTheme, Workspace } from '@app-types/index';
import {
  listThemes,
  getTheme,
  createTheme,
  updateTheme,
  deleteTheme,
  getActiveTheme,
  setActiveTheme,
  setActiveThemeScope,
  setActivePreferred,
} from '@api/themes';
import { updateWorkspace as apiUpdateWorkspace } from '@api/workspace';
import { getActiveWorkspace, syncActiveWorkspaceSettings } from '@stores/workspaceStore.svelte';
import {
  isNotebookLayout,
  getNotebookTheme,
  storeLayout,
  storeNotebookColor,
  watchSystemColor,
  resetLayoutStore,
  type LayoutMode,
  type NotebookColor,
} from '@stores/layout.svelte';
import { safeSetItem, safeGetItem } from '@utils/storage';

const STORAGE_KEY = 'hnotes-theme-mode';
// The user's preferred light + dark themes — the two endpoints of the day/night
// toggle, chosen in Settings → Appearance. Persisted separately from the active
// mode so the toggle remembers a pick per brightness.
const PREFERRED_LIGHT_KEY = 'hnotes-preferred-light';
const PREFERRED_DARK_KEY = 'hnotes-preferred-dark';
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export type ThemeMode =
  | 'light'
  | 'dark'
  | 'peaches'
  | 'midnight-mint'
  | 'ancient-bronze'
  | 'concrete-mahogany'
  | 'almanac-day'
  | 'almanac-night';

/**
 * Whether theme preferences are shared across all workspaces ('global')
 * or remembered separately per workspace ('per-workspace').
 */
export type ThemeScope = 'global' | 'per-workspace';

const VALID_SCOPES: ThemeScope[] = ['global', 'per-workspace'];

/** Check if a string is a valid ThemeScope */
function isValidScope(value: string): value is ThemeScope {
  return VALID_SCOPES.includes(value as ThemeScope);
}

export const BUILT_IN_THEMES: { value: ThemeMode; label: string }[] = [
  { value: 'almanac-day', label: 'Almanac Day' },
  { value: 'almanac-night', label: 'Almanac Night' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'peaches', label: 'Peaches' },
  { value: 'midnight-mint', label: 'Midnight Mint' },
  { value: 'ancient-bronze', label: 'Ancient Bronze' },
  { value: 'concrete-mahogany', label: 'Concrete & Mahogany' },
];

const VALID_MODES: ThemeMode[] = [
  'light',
  'dark',
  'peaches',
  'midnight-mint',
  'ancient-bronze',
  'concrete-mahogany',
  'almanac-day',
  'almanac-night',
];

/** Check if a string is a valid ThemeMode */
function isValidMode(value: string): value is ThemeMode {
  return VALID_MODES.includes(value as ThemeMode);
}

/** Themes that render on a dark canvas. Drives the sidebar sun/moon icon and
 *  the day/night toggle target. */
export const DARK_MODES: ReadonlySet<ThemeMode> = new Set<ThemeMode>([
  'dark',
  'midnight-mint',
  'ancient-bronze',
  'almanac-night',
]);

/** Whether a theme renders on a dark canvas. */
export function isDarkMode(mode: ThemeMode): boolean {
  return DARK_MODES.has(mode);
}

/** The default light + dark themes. These are the two endpoints of the
 *  sidebar day/night toggle and the first-visit / prefers-color-scheme
 *  fallback. Keep in sync with the FOUC script in `index.html`. */
export const DEFAULT_LIGHT_MODE: ThemeMode = 'concrete-mahogany';
export const DEFAULT_DARK_MODE: ThemeMode = 'almanac-night';

/** Modes a custom-theme overlay can sit on: classic light/dark plus the two
 *  Almanac editions (the moon-button targets). A custom theme's light/dark
 *  variant is chosen by canvas brightness, so an active custom theme survives
 *  the day/night toggle instead of being stripped. Other built-in palettes
 *  render without an overlay. */
const OVERLAY_MODES: ReadonlySet<ThemeMode> = new Set<ThemeMode>([
  'light',
  'dark',
  'almanac-day',
  'almanac-night',
]);

/** Whether a mode renders a plain built-in palette with no custom-theme overlay. */
function isBuiltinOnlyMode(mode: ThemeMode): boolean {
  return !OVERLAY_MODES.has(mode);
}
let currentMode = $state<ThemeMode>('light');

/** Resolve a stored preferred-theme slot. Priority: the explicit stored
 *  preference > the persisted active theme if it matches this brightness
 *  (smooth upgrade for users who set a theme before this split existed) >
 *  the built-in default. */
function readPreferred(key: string, fallback: ThemeMode, wantDark: boolean): ThemeMode {
  const stored = safeGetItem(key);
  if (stored && isValidMode(stored) && isDarkMode(stored) === wantDark) return stored;
  const active = safeGetItem(STORAGE_KEY);
  if (active && isValidMode(active) && isDarkMode(active) === wantDark) return active;
  return fallback;
}

/** The user's preferred light + dark themes (day/night toggle endpoints). */
let preferredLightMode = $state<ThemeMode>(
  readPreferred(PREFERRED_LIGHT_KEY, DEFAULT_LIGHT_MODE, false),
);
let preferredDarkMode = $state<ThemeMode>(
  readPreferred(PREFERRED_DARK_KEY, DEFAULT_DARK_MODE, true),
);

export function getPreferredLightMode(): ThemeMode {
  return preferredLightMode;
}

export function getPreferredDarkMode(): ThemeMode {
  return preferredDarkMode;
}

/**
 * Persist the day/night toggle endpoints server-side.
 *
 * Per-workspace scope stores them in the workspace settings bag via
 * persistThemeToWorkspace(), which is called by the setMode() that always
 * follows a preferred change (selectThemeMode → setPreferredX → setMode). So
 * here we only handle 'global' scope, which has no per-workspace bag: push the
 * endpoints to the server-side active theme. Fire-and-forget; suppressed while
 * restoring so applying a saved preference does not re-persist it.
 */
function persistPreferred(): void {
  if (themeScope !== 'global' || isRestoring) return;
  setActivePreferred({ light: preferredLightMode, dark: preferredDarkMode }).catch(
    (err: unknown) => {
      console.warn('[theme] Failed to persist preferred themes:', err);
    },
  );
}

/** Set the preferred light theme (ignored if a dark theme is passed). */
export function setPreferredLightMode(mode: ThemeMode): void {
  if (isDarkMode(mode)) return;
  preferredLightMode = mode;
  safeSetItem(PREFERRED_LIGHT_KEY, mode);
  persistPreferred();
}

/** Set the preferred dark theme (ignored if a light theme is passed). */
export function setPreferredDarkMode(mode: ThemeMode): void {
  if (!isDarkMode(mode)) return;
  preferredDarkMode = mode;
  safeSetItem(PREFERRED_DARK_KEY, mode);
  persistPreferred();
}

/** Pick a built-in theme from the Appearance grid: remember it as the preferred
 *  theme for its brightness and apply it. The day/night toggle then swaps
 *  between the preferred light + dark themes. */
export function selectThemeMode(mode: ThemeMode): void {
  if (isDarkMode(mode)) setPreferredDarkMode(mode);
  else setPreferredLightMode(mode);
  setMode(mode);
}

/** Whether theme changes are shared globally or scoped per-workspace.
 *  Defaults to 'per-workspace' so a workspace's theme is stored server-side in
 *  its settings and follows it across browsers, rather than living only in
 *  per-device localStorage. The backend (getActiveTheme) is authoritative and
 *  overrides this on init; this is just the pre-fetch / backend-unreachable
 *  fallback. */
let themeScope = $state<ThemeScope>('per-workspace');

/**
 * Guard set while restoreWorkspaceTheme() is applying a workspace's saved
 * theme. Suppresses the per-workspace write-back in setMode()/selectTheme()
 * so restoring a workspace's theme does not redundantly re-persist it.
 */
let isRestoring = false;

/** Currently active custom theme id (null = built-in default) */
let currentThemeId = $state<string | null>(null);

/** Array of user-created custom themes fetched from backend */
let customThemes = $state<CustomTheme[]>([]);

/** Whether a theme fetch/load is in progress */
let loadingThemes = $state<boolean>(false);

/** Whether initTheme() has been called (prevents double-init) */
let initialized = false;

/** Stops following the computer's light/dark setting for Notebook. */
let stopWatchingSystemColor: (() => void) | null = null;

/** References for system preference listener cleanup */
let systemPrefHandler: ((e: MediaQueryListEvent) => void) | null = null;
let systemPrefMediaQuery: MediaQueryList | null = null;

/** Whether what's on screen is dark, in either layout. Use this rather than
 *  `isDarkMode(getCurrentMode())`, which only knows the Classic theme. */
export function isDarkNow(): boolean {
  return isNotebookLayout() ? getNotebookTheme() === 'notebook-dark' : isDarkMode(currentMode);
}

/** The `data-theme` value on screen. Read it to redraw when colors change. */
export function getShownTheme(): string {
  return isNotebookLayout() ? getNotebookTheme() : currentMode;
}

/** Put the current choice on <html>: layout, color theme, custom overrides. */
function applyToDocument(): void {
  const root = document.documentElement;
  root.setAttribute('data-layout', isNotebookLayout() ? 'notebook' : 'classic');
  root.setAttribute('data-theme', getShownTheme());

  if (isNotebookLayout() || isBuiltinOnlyMode(currentMode)) {
    revertToDefault();
  } else if (currentThemeId) {
    const theme = customThemes.find((t) => t.id === currentThemeId);
    if (theme) applyCustomTheme(theme);
  }
}

/** Switch between the Classic and Notebook layouts on this device. */
export function switchLayout(next: LayoutMode): void {
  storeLayout(next);
  applyToDocument();
}

/** Choose light, dark or "same as computer" for the Notebook layout. */
export function setNotebookColor(next: NotebookColor): void {
  storeNotebookColor(next);
  applyToDocument();
}

/** Get the Classic layout's theme mode (see `isDarkNow` for what's shown) */
export function getCurrentMode(): ThemeMode {
  return currentMode;
}

/** Get the current theme scope ('global' | 'per-workspace') */
export function getScope(): ThemeScope {
  return themeScope;
}

/**
 * Set the theme scope and persist it server-side via PUT /themes/scope.
 *
 * Optimistic: the local state flips immediately so the UI is responsive;
 * the backend write is fire-and-forget. On API failure we log and revert
 * — the next reload would pick up the unchanged server state anyway, but
 * mid-session consistency matters too.
 *
 * Switching to 'per-workspace' does not retroactively write the current
 * theme to the active workspace; that happens on the next theme change
 * or workspace switch.
 *
 * Previously persisted to localStorage, which meant the toggle was
 * client-only — different machines hitting the same backend would each
 * read their own localStorage and default back to 'global'.
 */
export function setScope(scope: ThemeScope): void {
  if (themeScope === scope) return;
  const previous = themeScope;
  themeScope = scope;
  setActiveThemeScope(scope).catch((err: unknown) => {
    console.warn('[theme] Failed to persist scope to backend:', err);
    themeScope = previous;
  });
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
 * Persist the current theme mode and custom-theme id to the active
 * workspace's settings bag (per-workspace scope only). Fire-and-forget;
 * a null custom theme is stored as an empty string so an explicit
 * "use the built-in default" preference can be distinguished from
 * "no per-workspace preference set". No-op when there is no active
 * workspace (e.g. during early app init).
 */
function persistThemeToWorkspace(): void {
  const ws = getActiveWorkspace();
  if (!ws) return;
  const updatedSettings = {
    ...ws.settings,
    theme_mode: currentMode,
    theme_id: currentThemeId ?? '',
    // The day/night toggle endpoints travel with the workspace too, so the
    // toggle lands on the same themes in every browser.
    preferred_light: preferredLightMode,
    preferred_dark: preferredDarkMode,
  };
  // Keep the in-memory workspace list in sync first — a plain workspace
  // switch does not refetch, so without this the next restore would read
  // stale settings and the per-workspace theme would never apply.
  syncActiveWorkspaceSettings(updatedSettings);
  apiUpdateWorkspace(ws.id, { settings: updatedSettings }).catch((err: unknown) => {
    console.warn('[theme] Failed to persist theme to workspace:', err);
  });
}

/** Whether the per-workspace write-back should run for the current change. */
function shouldPersistToWorkspace(): boolean {
  return themeScope === 'per-workspace' && !isRestoring;
}

/**
 * Apply a workspace's saved theme preference (per-workspace scope only).
 * Reads `settings.theme_mode` and `settings.theme_id` and applies them
 * synchronously via setMode()/selectTheme(). Edge cases:
 *  - Neither key present (incl. workspaces from the global-scope era):
 *    keep the global theme (no-op).
 *  - `theme_mode` set, `theme_id` absent: apply the mode and clear any
 *    custom theme inherited from the previously active workspace.
 *  - `theme_id` is `''`: explicit built-in default.
 *  - `theme_id` references a deleted/unknown custom theme: fall back to
 *    the restored mode with no custom overrides.
 * No-op entirely when scope is 'global' or there is no workspace, so
 * existing behavior is unchanged until the user opts into per-workspace
 * theming.
 */
export function restoreWorkspaceTheme(workspace: Workspace | null): void {
  if (themeScope !== 'per-workspace' || !workspace) return;

  const savedMode = workspace.settings.theme_mode;
  const savedThemeId = workspace.settings.theme_id;
  if (savedMode === undefined && savedThemeId === undefined) {
    // No per-workspace preference saved — inherit the global theme.
    return;
  }

  isRestoring = true;
  try {
    // Restore the day/night toggle endpoints for this workspace (guarded by
    // isRestoring so setPreferredX does not re-persist). Each setter ignores a
    // value of the wrong brightness, so a corrupt entry is simply skipped.
    const savedLight = workspace.settings.preferred_light;
    if (savedLight !== undefined && isValidMode(savedLight)) {
      setPreferredLightMode(savedLight);
    }
    const savedDark = workspace.settings.preferred_dark;
    if (savedDark !== undefined && isValidMode(savedDark)) {
      setPreferredDarkMode(savedDark);
    }

    // setMode() is synchronous and sets the `data-theme` attribute (and
    // any custom-theme CSS vars) immediately, so the themed UI is in
    // place before the workspace's tree/tabs render — no flash. The
    // selectTheme() calls below also apply their CSS synchronously; only
    // their backend active-theme write is awaited (floated here).
    if (savedMode !== undefined && isValidMode(savedMode)) {
      setMode(savedMode);
    }

    if (savedThemeId !== undefined) {
      if (savedThemeId === '') {
        // Explicit "use the built-in default" preference.
        void selectTheme(null);
      } else if (getCustomThemes().some((t) => t.id === savedThemeId)) {
        void selectTheme(savedThemeId);
      } else {
        // theme_id references a custom theme that no longer exists
        // (deleted, or this workspace's themes not yet loaded) — fall
        // back to the restored mode with no custom overrides.
        void selectTheme(null);
      }
    } else if (savedMode !== undefined && currentThemeId !== null) {
      // A mode was recorded but no theme_id: ensure a custom theme from
      // the previously active workspace does not bleed through.
      void selectTheme(null);
    }
  } finally {
    isRestoring = false;
  }
}

/**
 * Select a theme by id (null = built-in default).
 * Applies the theme immediately and persists to backend.
 * When scope is 'per-workspace', also records the selection in the
 * active workspace's settings.
 */
export async function selectTheme(id: string | null): Promise<void> {
  currentThemeId = id;
  if (shouldPersistToWorkspace()) {
    persistThemeToWorkspace();
  }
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
  // Custom themes belong to the Classic layout.
  if (isNotebookLayout()) return;
  // Custom themes carry only light/dark variants; map every built-in edition
  // onto one of them by canvas brightness so overlays follow any base theme.
  const modeKey = isDarkMode(currentMode) ? 'dark' : 'light';
  const props = theme[modeKey];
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
 * Reads localStorage, falls back to prefers-color-scheme, then defaults to the default light/dark themes (Concrete & Mahogany / Almanac Night).
 * Also fetches active theme from backend and applies it.
 * Sets the data-theme attribute on <html>.
 */
export async function initTheme(): Promise<void> {
  if (initialized) return;
  initialized = true;
  stopWatchingSystemColor = watchSystemColor(applyToDocument);

  // Theme mode priority: localStorage > prefers-color-scheme > default light
  // theme (Concrete & Mahogany) / default dark theme (Almanac Night).
  // Mode stays in localStorage because we want per-device flexibility (a user
  // on a phone may prefer dark while their laptop is light).
  const stored = safeGetItem(STORAGE_KEY);
  if (isValidMode(stored ?? '')) {
    setMode(stored as ThemeMode);
    setupSystemPreferenceListener();
  } else if (typeof window !== 'undefined' && window.matchMedia) {
    const prefersDark = window.matchMedia(DARK_MEDIA_QUERY).matches;
    setMode(prefersDark ? preferredDarkMode : preferredLightMode);
    setupSystemPreferenceListener();
  } else {
    setMode(preferredLightMode);
  }

  // Fetch active theme + scope from backend and apply.
  //
  // Scope is server-side so the toggle is shared across machines; without
  // this, machine B would read its own empty localStorage and default
  // to 'global' even though machine A set 'per-workspace'.
  try {
    const active = await getActiveTheme();
    if (isValidScope(active.scope)) {
      themeScope = active.scope;
    }
    // Apply the server-side day/night toggle endpoints (global scope). Under
    // per-workspace scope restoreWorkspaceTheme() overrides these with the
    // workspace's own endpoints once the active workspace loads. Guarded by
    // isRestoring so applying what we just fetched does not push it back.
    isRestoring = true;
    try {
      if (active.preferred_light && isValidMode(active.preferred_light)) {
        setPreferredLightMode(active.preferred_light);
      }
      if (active.preferred_dark && isValidMode(active.preferred_dark)) {
        setPreferredDarkMode(active.preferred_dark);
      }
    } finally {
      isRestoring = false;
    }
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

    const newMode = e.matches ? preferredDarkMode : preferredLightMode;
    setMode(newMode);
  };

  mediaQuery.addEventListener('change', handler);
  systemPrefHandler = handler;
  systemPrefMediaQuery = mediaQuery;
}

/**
 * Toggle between the user's preferred light + dark themes — wired to the
 * sidebar moon/sun button. From any dark theme it lands on the preferred light
 * theme; from any light theme it lands on the preferred dark theme. Both picks
 * are chosen in Settings → Appearance (defaulting to Concrete & Mahogany /
 * Almanac Night). Delegates to setMode which handles custom theme re-application.
 * In the Notebook layout it flips Notebook's own light/dark instead.
 */
export function toggleMode(): void {
  if (isNotebookLayout()) {
    setNotebookColor(isDarkNow() ? 'light' : 'dark');
    return;
  }
  setMode(isDarkMode(currentMode) ? preferredLightMode : preferredDarkMode);
}

/**
 * Set a specific theme mode.
 * Persists to localStorage and updates data-theme attribute on <html>.
 * When switching to 'peaches', reverts any custom theme (custom themes only
 * provide light/dark variants, not peaches). For light/dark, re-applies
 * custom theme properties if one is active.
 * When scope is 'per-workspace', also records the mode in the active
 * workspace's settings.
 */
export function setMode(mode: ThemeMode): void {
  currentMode = mode;
  safeSetItem(STORAGE_KEY, mode);
  applyToDocument();

  if (shouldPersistToWorkspace()) {
    persistThemeToWorkspace();
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  if (systemPrefHandler && systemPrefMediaQuery) {
    systemPrefMediaQuery.removeEventListener('change', systemPrefHandler);
  }
  systemPrefHandler = null;
  systemPrefMediaQuery = null;
  stopWatchingSystemColor?.();
  stopWatchingSystemColor = null;
  resetLayoutStore();
  currentMode = 'light';
  preferredLightMode = DEFAULT_LIGHT_MODE;
  preferredDarkMode = DEFAULT_DARK_MODE;
  themeScope = 'per-workspace';
  isRestoring = false;
  currentThemeId = null;
  customThemes = [];
  loadingThemes = false;
  initialized = false;
}
