/**
 * Router store — manages browser URL-based routing for notes.
 * Uses Svelte 5 runes for reactive state.
 * URL patterns:
 *   /notes/:path* (e.g., /notes/folder/note.md) — note view
 *   /databases/:id (e.g., /databases/db_01... ) — database view
 *   /trash — trash management view
 *   / — root/empty state
 *
 * Since svelte-routing v2.13.0 uses Svelte 4 syntax ($:, $$props, <slot>),
 * which is NOT compatible with Svelte 5, this custom router uses the
 * browser History API directly with Svelte 5 runes.
 */

/** Current view type */
export type AppView = 'notes' | 'trash' | 'database';

/** Current note path derived from the browser URL (null = root/empty state or trash view) */
let currentPath = $state<string | null>(null);

/** Current view type derived from the browser URL */
let currentView = $state<AppView>('notes');

/** Current database ID when viewing a database (null otherwise) */
let currentDatabaseId = $state<string | null>(null);

/** Whether the router has been initialized */
let initialized = $state(false);

/** Maximum number of saved positions per Map to prevent unbounded growth */
const MAX_SAVED_POSITIONS = 100;

/** Evict the oldest entry if a Map exceeds the maximum size */
function enforceMaxSize(map: Map<string, number>): void {
  while (map.size > MAX_SAVED_POSITIONS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

/** Saved scroll positions per note path for scroll restoration */
const scrollPositions = new Map<string, number>();

/** Saved cursor positions per note path for cursor restoration (TipTap document offset) */
const cursorPositions = new Map<string, number>();

/** Callback for popstate events (browser back/forward) */
let popstateCallback: ((path: string | null) => void) | null = null;

/** Reference to the popstate event handler for cleanup */
let popstateHandler: (() => void) | null = null;

/** Convert a note path to a URL path segment, encoding special characters in each segment */
function pathToUrl(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** Convert a URL path segment back to a note path, decoding special characters */
function urlToPath(urlPath: string): string {
  return urlPath.split('/').map(decodeURIComponent).join('/');
}

/** Extract note path from the current browser URL */
function parseUrlPath(): string | null {
  const pathname = window.location.pathname;
  if (pathname === '/' || pathname === '') return null;
  // Match /trash pattern — no note path in trash view
  if (pathname === '/trash') return null;
  // Match /databases/* pattern — no note path, returns null (databaseId stored separately)
  if (pathname.startsWith('/databases/')) return null;
  // Match /notes/* pattern — captures everything after /notes/
  const match = pathname.match(/^\/notes\/(.+)$/);
  if (match) return urlToPath(match[1]);
  // Any other path is treated as root (empty state)
  return null;
}

/** Extract the current view from the browser URL */
function parseUrlView(): AppView {
  const pathname = window.location.pathname;
  if (pathname === '/trash') return 'trash';
  if (pathname.startsWith('/databases/')) return 'database';
  return 'notes';
}

/** Extract database ID from /databases/:id URL */
function parseDatabaseId(): string | null {
  const pathname = window.location.pathname;
  const match = pathname.match(/^\/databases\/([^/]+)$/);
  if (match) return decodeURIComponent(match[1]);
  return null;
}

/** Get the current route path */
export function getCurrentPath(): string | null {
  return currentPath;
}

/** Get the current view type */
export function getCurrentView(): AppView {
  return currentView;
}

/** Get the current database ID (null when not viewing a database) */
export function getCurrentDatabaseId(): string | null {
  return currentDatabaseId;
}

/** Check if the router has been initialized */
export function isRouterInitialized(): boolean {
  return initialized;
}

/** Navigate to a note path by pushing a new history entry.
 *  Skips pushState if the URL already matches the target path. */
export function navigateToPath(path: string | null): void {
  const url = path ? `/notes/${pathToUrl(path)}` : '/';
  // Compare parsed paths instead of raw URL strings to handle encoding differences
  const currentPathFromUrl = parseUrlPath();
  if (currentPathFromUrl === path && currentView === 'notes') {
    // Already at this URL — just update reactive state
    currentPath = path;
    return;
  }
  window.history.pushState({}, '', url);
  currentPath = path;
  currentView = 'notes';
  currentDatabaseId = null;
}

/** Navigate to the trash view */
export function navigateToTrash(): void {
  if (currentView === 'trash') {
    // Already at trash view
    return;
  }
  window.history.pushState({}, '', '/trash');
  currentPath = null;
  currentView = 'trash';
  currentDatabaseId = null;
}

/** Navigate to a database view */
export function navigateToDatabase(id: string): void {
  if (currentView === 'database' && currentDatabaseId === id) {
    // Already at this database view
    return;
  }
  window.history.pushState({}, '', `/databases/${encodeURIComponent(id)}`);
  currentPath = null;
  currentView = 'database';
  currentDatabaseId = id;
}

/** Replace the current history entry (used for initial load or redirects) */
export function replacePath(path: string | null): void {
  const url = path ? `/notes/${pathToUrl(path)}` : '/';
  window.history.replaceState({}, '', url);
  currentPath = path;
  currentView = 'notes';
  currentDatabaseId = null;
}

/** Navigate to root (empty state) */
export function navigateToRoot(): void {
  navigateToPath(null);
}

/** Navigate to notes view (clears trash view) */
export function navigateToNotes(): void {
  navigateToPath(null);
}

/** Save scroll position for a note path.
 *  Enforces maximum size to prevent unbounded memory growth. */
export function saveScrollPosition(path: string, position: number): void {
  scrollPositions.set(path, position);
  enforceMaxSize(scrollPositions);
}

/** Get saved scroll position for a note path */
export function getScrollPosition(path: string): number | undefined {
  return scrollPositions.get(path);
}

/** Clear saved scroll position for a note path */
export function clearScrollPosition(path: string): void {
  scrollPositions.delete(path);
}

/** Save cursor position for a note path.
 *  Enforces maximum size to prevent unbounded memory growth. */
export function saveCursorPosition(path: string, position: number): void {
  cursorPositions.set(path, position);
  enforceMaxSize(cursorPositions);
}

/** Get saved cursor position for a note path */
export function getCursorPosition(path: string): number | undefined {
  return cursorPositions.get(path);
}

/** Clear saved cursor position for a note path */
export function clearCursorPosition(path: string): void {
  cursorPositions.delete(path);
}

/** Register a callback for popstate events (browser back/forward).
 *  The callback receives the new note path (or null for root). */
export function onPopstate(callback: (path: string | null) => void): void {
  popstateCallback = callback;
}

/** Initialize the router — parse current URL and listen for popstate events.
 *  Should be called once on app mount. */
export function initRouter(): void {
  if (initialized) return;

  currentPath = parseUrlPath();
  currentView = parseUrlView();
  currentDatabaseId = parseDatabaseId();

  popstateHandler = () => {
    const path = parseUrlPath();
    const view = parseUrlView();
    const dbId = parseDatabaseId();
    currentPath = path;
    currentView = view;
    currentDatabaseId = dbId;
    if (popstateCallback) {
      popstateCallback(path);
    }
  };

  window.addEventListener('popstate', popstateHandler);
  initialized = true;
}

/** Clean up the router (for testing or component unmount) */
export function destroyRouter(): void {
  if (popstateHandler) {
    window.removeEventListener('popstate', popstateHandler);
    popstateHandler = null;
  }
  initialized = false;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  currentPath = null;
  currentView = 'notes';
  currentDatabaseId = null;
  initialized = false;
  scrollPositions.clear();
  cursorPositions.clear();
  popstateCallback = null;
  if (popstateHandler) {
    window.removeEventListener('popstate', popstateHandler);
    popstateHandler = null;
  }
}

// Export path encoding utilities for testing
export { pathToUrl, urlToPath };