/**
 * Router store — manages browser URL-based routing for notes.
 * Uses Svelte 5 runes for reactive state.
 * URL patterns:
 *   /notes/:path* (e.g., /notes/folder/note.md) — note view
 *   /databases/:path* (e.g., /databases/projects/tracker) — database view
 *   /trash — trash management view
 *   /pdfs/:path*, /whiteboards/:path*, /written-notes/:path* — file views
 *   /files/:path* (e.g., /files/prints/base.stl) — a file a plugin viewer opens
 *   / — root/empty state
 *
 * Since svelte-routing v2.13.0 uses Svelte 4 syntax ($:, $$props, <slot>),
 * which is NOT compatible with Svelte 5, this custom router uses the
 * browser History API directly with Svelte 5 runes.
 */

/** Current view type */
export type AppView =
  | 'notes'
  | 'trash'
  | 'today'
  | 'journal'
  | 'database'
  | 'whiteboard'
  | 'writtenNote'
  | 'pdf'
  | 'pluginFile';

import { clearSelection } from '@stores/selectedNote.svelte';
import { encodePathSegments } from '@api/url';

/** Current note path derived from the browser URL (null = root/empty state or trash view) */
let currentPath = $state<string | null>(null);

/** Current view type derived from the browser URL */
let currentView = $state<AppView>('notes');

/** Current database path when viewing a database (null otherwise).
 *  This is the file path without the .hnotesdb extension, e.g. "projects/tracker". */
let currentDatabasePath = $state<string | null>(null);

/** Current whiteboard path when viewing a whiteboard (null otherwise).
 *  This is the full file path INCLUDING the .whiteboard extension,
 *  e.g. "projects/ideas.whiteboard" — the backend API keys off the
 *  full path, unlike databases which strip .hnotesdb. */
let currentWhiteboardPath = $state<string | null>(null);

/** Current written-note path when viewing a written note (null otherwise).
 *  Full file path INCLUDING the .wnote extension, e.g.
 *  "projects/meeting.wnote" — same convention as whiteboards. */
let currentWrittenNotePath = $state<string | null>(null);

/** Current PDF path when viewing a PDF (null otherwise). Full file path
 *  INCLUDING the .pdf extension, e.g. "research/paper.pdf" (§55). */
let currentPdfPath = $state<string | null>(null);

/** Current file opened by a plugin's viewer (null otherwise). Full workspace
 *  path including its extension, e.g. "prints/base.stl". URL `/files/<path>`. */
let currentPluginFilePath = $state<string | null>(null);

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
  return encodePathSegments(path);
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
  // Match /whiteboards/* pattern — no note path (whiteboard path stored separately)
  if (pathname.startsWith('/whiteboards/')) return null;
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
  if (pathname === '/today') return 'today';
  if (pathname === '/journal') return 'journal';
  if (pathname.startsWith('/databases/')) return 'database';
  if (pathname.startsWith('/whiteboards/')) return 'whiteboard';
  if (pathname.startsWith('/written-notes/')) return 'writtenNote';
  if (pathname.startsWith('/pdfs/')) return 'pdf';
  if (pathname.startsWith('/files/')) return 'pluginFile';
  return 'notes';
}

/** Extract whiteboard path from /whiteboards/:path* URL.
 *  The path can be multi-segment and includes the .whiteboard extension.
 *  Returns the decoded path, or null if not on a whiteboard URL. */
function parseWhiteboardPath(): string | null {
  const pathname = window.location.pathname;
  const match = pathname.match(/^\/whiteboards\/(.+)$/);
  if (!match) return null;
  return match[1].split('/').map(decodeURIComponent).join('/');
}

/** Extract written-note path from /written-notes/:path* URL.
 *  The path can be multi-segment and includes the .wnote extension. */
function parseWrittenNotePath(): string | null {
  const pathname = window.location.pathname;
  const match = pathname.match(/^\/written-notes\/(.+)$/);
  if (!match) return null;
  return match[1].split('/').map(decodeURIComponent).join('/');
}

/** Extract PDF path from /pdfs/:path* URL. Path can be multi-segment and
 *  includes the .pdf extension (§55). */
function parsePdfPath(): string | null {
  const pathname = window.location.pathname;
  const match = pathname.match(/^\/pdfs\/(.+)$/);
  if (!match) return null;
  return match[1].split('/').map(decodeURIComponent).join('/');
}

/** Extract a plugin-viewed file's path from a /files/:path* URL. */
function parsePluginFilePath(): string | null {
  const match = window.location.pathname.match(/^\/files\/(.+)$/);
  if (!match) return null;
  return match[1].split('/').map(decodeURIComponent).join('/');
}

/** Extract database path from /databases/:path* URL.
 *  The path can be multi-segment (e.g. /databases/projects/tracker).
 *  Returns the decoded path without .hnotesdb extension, or null if not on a database URL. */
function parseDatabasePath(): string | null {
  const pathname = window.location.pathname;
  const match = pathname.match(/^\/databases\/(.+)$/);
  if (!match) return null;
  return match[1].split('/').map(decodeURIComponent).join('/');
}

/** Get the current route path */
export function getCurrentPath(): string | null {
  return currentPath;
}

/** Get the current view type */
export function getCurrentView(): AppView {
  return currentView;
}

/** Get the current database path (null when not viewing a database).
 *  The path is without the .hnotesdb extension, e.g. "projects/tracker". */
export function getCurrentDatabasePath(): string | null {
  return currentDatabasePath;
}

/** Get the current whiteboard path (null when not viewing a whiteboard).
 *  The path includes the .whiteboard extension, e.g. "projects/ideas.whiteboard". */
export function getCurrentWhiteboardPath(): string | null {
  return currentWhiteboardPath;
}

/** Get the current written-note path (null when not viewing a written note).
 *  The path includes the .wnote extension. */
export function getCurrentWrittenNotePath(): string | null {
  return currentWrittenNotePath;
}

/** Get the current PDF path (null when not viewing a PDF). Includes the .pdf
 *  extension, e.g. "research/paper.pdf" (§55). */
export function getCurrentPdfPath(): string | null {
  return currentPdfPath;
}

/** Get the file a plugin's viewer is showing (null otherwise), e.g.
 *  "prints/base.stl". */
export function getCurrentPluginFilePath(): string | null {
  return currentPluginFilePath;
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
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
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
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to the Today home view. `replace` rewrites the current history
 *  entry instead of adding one (used when the app starts on Today). */
export function navigateToToday(replace = false): void {
  if (currentView === 'today') return;
  if (replace) window.history.replaceState({}, '', '/today');
  else window.history.pushState({}, '', '/today');
  currentPath = null;
  currentView = 'today';
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to the Journal view (§75). */
export function navigateToJournal(): void {
  if (currentView === 'journal') return;
  window.history.pushState({}, '', '/journal');
  currentPath = null;
  currentView = 'journal';
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to a database view.
 *  dbPath is the file path without .hnotesdb extension, e.g. "projects/tracker".
 *  Clears the note selection so the tree doesn't show a stale highlight. */
export function navigateToDatabase(dbPath: string): void {
  if (currentView === 'database' && currentDatabasePath === dbPath) {
    return;
  }
  const urlPath = pathToUrl(dbPath);
  window.history.pushState({}, '', `/databases/${urlPath}`);
  currentPath = null;
  currentView = 'database';
  currentDatabasePath = dbPath;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to a whiteboard view.
 *  wbPath is the full file path INCLUDING the .whiteboard extension,
 *  e.g. "projects/ideas.whiteboard".
 *  Clears the note selection so the tree doesn't show a stale highlight. */
export function navigateToWhiteboard(wbPath: string): void {
  if (currentView === 'whiteboard' && currentWhiteboardPath === wbPath) {
    return;
  }
  const urlPath = pathToUrl(wbPath);
  window.history.pushState({}, '', `/whiteboards/${urlPath}`);
  currentPath = null;
  currentView = 'whiteboard';
  currentDatabasePath = null;
  currentWhiteboardPath = wbPath;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to a notebook view.
 *  nbPath is the full file path INCLUDING the .notebook extension,
 *  e.g. "projects/meeting.notebook". */
export function navigateToWrittenNote(nbPath: string): void {
  if (currentView === 'writtenNote' && currentWrittenNotePath === nbPath) {
    return;
  }
  const urlPath = pathToUrl(nbPath);
  window.history.pushState({}, '', `/written-notes/${urlPath}`);
  currentPath = null;
  currentView = 'writtenNote';
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = nbPath;  currentPdfPath = null;  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to a PDF view (§55). pdfPath is the full file path INCLUDING the
 *  .pdf extension, e.g. "research/paper.pdf". Clears the note selection so the
 *  tree doesn't show a stale highlight. */
export function navigateToPdf(pdfPath: string): void {
  if (currentView === 'pdf' && currentPdfPath === pdfPath) {
    return;
  }
  const urlPath = pathToUrl(pdfPath);
  window.history.pushState({}, '', `/pdfs/${urlPath}`);
  currentPath = null;
  currentView = 'pdf';
  currentDatabasePath = null;
  currentWhiteboardPath = null;
  currentWrittenNotePath = null;
  currentPdfPath = pdfPath;
  currentPluginFilePath = null;
  clearSelection();
}

/** Navigate to a file opened by a plugin's viewer (`/files/<path>`). The
 *  path includes the extension. Clears the note selection. */
export function navigateToPluginFile(filePath: string): void {
  if (currentView === 'pluginFile' && currentPluginFilePath === filePath) {
    return;
  }
  window.history.pushState({}, '', `/files/${pathToUrl(filePath)}`);
  currentPath = null;
  currentView = 'pluginFile';
  currentDatabasePath = null;
  currentWhiteboardPath = null;
  currentWrittenNotePath = null;
  currentPdfPath = null;
  currentPluginFilePath = filePath;
  clearSelection();
}

/** Replace the current history entry (used for initial load or redirects) */
export function replacePath(path: string | null): void {
  const url = path ? `/notes/${pathToUrl(path)}` : '/';
  window.history.replaceState({}, '', url);
  currentPath = path;
  currentView = 'notes';
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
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
  currentDatabasePath = parseDatabasePath();
  currentWhiteboardPath = parseWhiteboardPath();  currentWrittenNotePath = parseWrittenNotePath();
  currentPdfPath = parsePdfPath();
  currentPluginFilePath = parsePluginFilePath();

  popstateHandler = () => {
    const path = parseUrlPath();
    const view = parseUrlView();
    const dbPath = parseDatabasePath();
    currentPath = path;
    currentView = view;
    currentDatabasePath = dbPath;
    currentWhiteboardPath = parseWhiteboardPath();
    currentWrittenNotePath = parseWrittenNotePath();
    currentPdfPath = parsePdfPath();
    currentPluginFilePath = parsePluginFilePath();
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
  currentDatabasePath = null;
  currentWhiteboardPath = null;  currentWrittenNotePath = null;  currentPdfPath = null;  currentPluginFilePath = null;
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