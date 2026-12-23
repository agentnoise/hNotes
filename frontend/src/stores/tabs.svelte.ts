/**
 * Tabs store — manages open tabs and the active tab for the tab bar.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * openTabs is ordered left-to-right where leftmost = oldest (least recently used).
 * When a tab is opened or switched, it moves to the rightmost (MRU) position.
 * When the tab limit is reached, the leftmost (oldest) tab is evicted.
 *
 * Preview tab: browsing clicks (file tree, lists, search, links) open with
 * `{ preview: true }`. At most one tab is a preview; the next preview open
 * replaces it in place instead of adding a tab. It becomes a normal tab when
 * kept: `keepTab` (first edit, double-click on the tab) or a plain `openTab`
 * of the same path. The preview flag is not persisted: restored tabs are
 * normal.
 *
 * Persistence: tab state (open_tabs, active_tab) is saved per-workspace via
 * debounced writes to PUT /api/v1/workspaces/:id. On workspace switch, the
 * current tabs are saved and the new workspace's tabs are restored.
 */

import { getActiveWorkspaceId } from './workspaceStore.svelte';
import { updateWorkspace as apiUpdateWorkspace } from '@api/workspace';
import type { AppView } from './router.svelte';
import { overviewDisplayName, pathAfterMove } from '@utils/overviewNote';
import { isPluginFilePath } from '@utils/pluginFileViewers';

/** Maximum number of open tabs */
export const MAX_TABS = 10;

/** Sentinel path for the trash view tab */
export const TAB_TRASH = '__trash__';

/** Sentinel path for the Today home view tab */
export const TAB_TODAY = '__today__';

/** Sentinel path for the Journal view tab (§75: daily notes by date). */
export const TAB_JOURNAL = '__journal__';

/** Virtual tabs: views that are not files, so are never validated or pruned. */
export function isVirtualTab(path: string): boolean {
  return path === TAB_TRASH || path === TAB_TODAY || path === TAB_JOURNAL;
}

/** Debounce delay for tab state persistence (ms) */
const PERSIST_DEBOUNCE_MS = 500;

/** Determine the kind of a tab from its path */
export function tabKind(
  path: string,
): 'note' | 'database' | 'whiteboard' | 'writtenNote' | 'pdf' | 'pluginFile' | 'trash' | 'today' | 'journal' {
  if (path === TAB_TRASH) return 'trash';
  if (path === TAB_TODAY) return 'today';
  if (path === TAB_JOURNAL) return 'journal';
  const lower = path.toLowerCase();
  if (lower.endsWith('.hnotesdb')) return 'database';
  if (lower.endsWith('.whiteboard')) return 'whiteboard';
  if (lower.endsWith('.wnote')) return 'writtenNote';
  if (lower.endsWith('.pdf')) return 'pdf';
  // Any other file type is opened by a plugin's viewer (notes are .md).
  if (isPluginFilePath(path)) return 'pluginFile';
  return 'note';
}

/** The router state a URL resolves to (see `@stores/router.svelte` getters). */
export interface RouteState {
  view: AppView;
  notePath: string | null;
  /** Database path WITHOUT the .hnotesdb extension, as the router stores it. */
  databasePath: string | null;
  whiteboardPath: string | null;
  writtenNotePath: string | null;
  pdfPath: string | null;
  /** A file a plugin's viewer opens (`/files/<path>`). */
  pluginFilePath: string | null;
}

/** The tab a URL names. `validate` is false for virtual tabs (trash) that do
 *  not correspond to a file, so need no existence check. */
export interface RouteTab {
  tab: string;
  validate: boolean;
}

/** Map a route to the tab it names, or null for the root URL (or a typed view
 *  missing its path). Used on startup (deep links) and on browser back/forward
 *  so the URL drives which tab is active. */
export function tabForRoute(route: RouteState): RouteTab | null {
  switch (route.view) {
    case 'trash':
      return { tab: TAB_TRASH, validate: false };
    case 'today':
      return { tab: TAB_TODAY, validate: false };
    case 'journal':
      return { tab: TAB_JOURNAL, validate: false };
    case 'database':
      return route.databasePath ? { tab: `${route.databasePath}.hnotesdb`, validate: true } : null;
    case 'whiteboard':
      return route.whiteboardPath ? { tab: route.whiteboardPath, validate: true } : null;
    case 'writtenNote':
      return route.writtenNotePath ? { tab: route.writtenNotePath, validate: true } : null;
    case 'pdf':
      return route.pdfPath ? { tab: route.pdfPath, validate: true } : null;
    case 'pluginFile':
      return route.pluginFilePath ? { tab: route.pluginFilePath, validate: true } : null;
    case 'notes':
      return route.notePath ? { tab: route.notePath, validate: true } : null;
  }
}

/** What was opened last: a new object each time, also when that page was
 *  already the open one. */
let lastOpened = $state.raw<{ path: string } | null>(null);

export function getLastOpened(): { path: string } | null {
  return lastOpened;
}

/** Ordered list of open tab paths (leftmost = oldest) */
let openTabs = $state<string[]>([]);

/** Path of the currently active tab (null when nothing is active) */
let activeTab = $state<string | null>(null);

/** The preview tab's path (null when every tab is kept). */
let previewTab = $state<string | null>(null);

/** Timer handle for debounced persistence */
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** Get the current list of open tab paths */
export function getOpenTabs(): string[] {
  return openTabs;
}

/** Get the currently active tab path */
export function getActiveTab(): string | null {
  return activeTab;
}

/** Check if a given path is in the open tabs list */
export function isOpen(path: string): boolean {
  return openTabs.includes(path);
}

/** The preview tab's path, or null. */
export function getPreviewTab(): string | null {
  return previewTab;
}

/** Whether `path` is the preview tab. */
export function isPreviewTab(path: string): boolean {
  return previewTab === path;
}

export interface OpenTabOptions {
  /** Open as the preview tab (a browsing click): replaces the current
   *  preview tab instead of adding one. Ignored when `path` is already open. */
  preview?: boolean;
}

/**
 * Open a tab or switch to it if already open.
 * - If path is already open, just switch to it (no reorder). A plain open of
 *   the preview tab keeps it.
 * - If path is new and `preview` is set, it replaces the preview tab in place
 *   (or is appended as the new preview tab).
 * - Otherwise it is appended to the right as a normal tab.
 * - If at the tab limit, evict the leftmost tab first (never the active one).
 * - Always sets the activeTab to the given path.
 */
export function openTab(path: string, options: OpenTabOptions = {}): void {
  lastOpened = { path };
  const idx = openTabs.indexOf(path);
  if (idx !== -1) {
    if (!options.preview && previewTab === path) previewTab = null;
  } else {
    const previewIdx = options.preview && previewTab !== null ? openTabs.indexOf(previewTab) : -1;
    if (previewIdx !== -1) {
      openTabs[previewIdx] = path;
    } else {
      if (openTabs.length >= MAX_TABS) {
        openTabs.shift();
      }
      openTabs.push(path);
    }
    previewTab = options.preview ? path : previewTab;
  }
  activeTab = path;
  schedulePersistTabs();
}

/** Keep the preview tab: it becomes a normal tab. No-op for any other path. */
export function keepTab(path: string | null | undefined): void {
  if (path && previewTab === path) previewTab = null;
}

/**
 * Close a tab.
 * - If closing the active tab: set activeTab to the right neighbor,
 *   or left neighbor if no right neighbor, or null if it was the last tab.
 * - If closing a background tab: activeTab unchanged.
 * - Removes the path from openTabs.
 */
export function closeTab(path: string): void {
  const idx = openTabs.indexOf(path);
  if (idx === -1) return;

  const wasActive = activeTab === path;

  openTabs.splice(idx, 1);
  if (previewTab === path) previewTab = null;

  if (wasActive) {
    if (openTabs.length === 0) {
      activeTab = null;
    } else if (idx < openTabs.length) {
      activeTab = openTabs[idx];
    } else {
      activeTab = openTabs[idx - 1];
    }
  }
  schedulePersistTabs();
}

/** Close the tabs of a deleted file, or of everything in a deleted folder. */
export function closeTabsUnder(path: string): void {
  for (const tab of openTabs.filter((t) => t === path || t.startsWith(`${path}/`))) {
    closeTab(tab);
  }
}

/** Keep open tabs pointing at a moved/renamed file or folder. */
export function renameTabs(oldPath: string, newPath: string): void {
  const moved = (tab: string): string => pathAfterMove(tab, oldPath, newPath) ?? tab;
  if (openTabs.every((t) => moved(t) === t)) return;
  openTabs = [...new Set(openTabs.map(moved))];
  if (activeTab !== null) activeTab = moved(activeTab);
  if (previewTab !== null) previewTab = moved(previewTab);
  schedulePersistTabs();
}

/**
 * Switch to a tab that is already open.
 * - If path is in openTabs, set it as active (no reorder).
 * - If path is not in openTabs, this is equivalent to openTab(path).
 */
export function switchTab(path: string): void {
  const idx = openTabs.indexOf(path);
  if (idx !== -1) {
    activeTab = path;
  } else {
    openTab(path);
    return;
  }
  schedulePersistTabs();
}

/** Extract a display name from a tab path.
 *  Strips the known file extensions (.md, .hnotesdb, .whiteboard, .wnote),
 *  takes the final path segment, and truncates to 24 characters with ellipsis
 *  if the name exceeds that limit. */
export function tabName(path: string): string {
  const name = pageTitle(path);
  return name.length > 24 ? name.slice(0, 24) + '…' : name;
}

/** The whole name of a tab's page, for the browser's title. */
export function pageTitle(path: string): string {
  if (path === TAB_TRASH) return 'Trash';
  if (path === TAB_TODAY) return 'Today';
  if (path === TAB_JOURNAL) return 'Journal';
  // A folder's overview note is labelled with the folder's name, not `.name`.
  const overviewName = overviewDisplayName(path);
  // Strip known extensions
  const withoutExt = path.replace(/\.(md|hnotesdb|whiteboard|wnote|pdf)$/i, '');
  // Take the final segment
  const segments = withoutExt.split('/');
  return overviewName ?? (segments[segments.length - 1] || '');
}

/** Debounced save: writes tab state to the active workspace after PERSIST_DEBOUNCE_MS */
function schedulePersistTabs(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTabs();
  }, PERSIST_DEBOUNCE_MS);
}

/** Immediately persist tab state to the active workspace (used before workspace switch) */
export async function persistTabs(): Promise<void> {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const wsId = getActiveWorkspaceId();
  if (!wsId) return;
  try {
    await apiUpdateWorkspace(wsId, {
      open_tabs: openTabs.length > 0 ? [...openTabs] : null,
      active_tab: activeTab,
    });
  } catch (err) {
    console.warn('[tabs] Failed to persist tab state:', err);
  }
}

/**
 * Restore tab state from a workspace.
 * Called after workspace load/switch.
 * Stale tabs (files that no longer exist) are silently removed.
 *
 * @param tabs - The open_tabs array from the workspace, or null
 * @param active - The active_tab from the workspace, or null
 * @param existingPaths - Set of file paths that currently exist in the tree (for stale detection)
 */
export function restoreTabs(tabs: string[] | null | undefined, active: string | null | undefined, existingPaths?: Set<string>): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  previewTab = null;
  if (!tabs || tabs.length === 0) {
    openTabs = [];
    activeTab = null;
    return;
  }
  // Filter out stale tabs (paths that no longer exist)
  let filtered: string[];
  if (existingPaths) {
    filtered = tabs.filter((t) => isVirtualTab(t) || existingPaths.has(t));
    if (filtered.length !== tabs.length) {
      // Stale tabs detected — schedule a persist to clean up the server state
      setTimeout(() => {
        persistTabs();
      }, 100);
    }
  } else {
    filtered = [...tabs];
  }
  openTabs = filtered;
  // Only set activeTab if it's in the filtered list
  activeTab = active && filtered.includes(active) ? active : (filtered.length > 0 ? filtered[filtered.length - 1] : null);
}

/** Reset store state (for testing) */
export function resetStore(): void {
  lastOpened = null;
  openTabs = [];
  activeTab = null;
  previewTab = null;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}