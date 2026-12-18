/**
 * Workspace store — manages workspace list and active workspace selection.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Loads workspaces from the backend on app mount.
 * Active workspace priority: backend preference → localStorage → first workspace.
 * Persists active workspace to both backend and localStorage on change.
 *
 * When the active workspace changes, triggers a tree reload scoped to the
 * new workspace root, clears the note selection, and updates the workspace
 * root in the file tree, note viewer, and note editor stores.
 */

import type { Workspace, UpdateWorkspaceRequest } from '@app-types/index';
import {
  getWorkspaces as fetchWorkspaces,
  getActiveWorkspace as fetchActiveWorkspace,
  setActiveWorkspace as pushActiveWorkspace,
  createWorkspace as apiCreateWorkspace,
  updateWorkspace as apiUpdateWorkspace,
  deleteWorkspace as apiDeleteWorkspace,
} from '@api/workspace';
import { ApiRequestError } from '@api/client';
import { loadTree, setCurrentRootPath } from './fileTree.svelte';
import { clearSelection } from './selectedNote.svelte';
import { setWorkspaceRoot as setViewerWorkspaceRoot } from './noteViewer.svelte';
import { setWorkspaceRoot as setEditorWorkspaceRoot } from './noteEditor.svelte';
import { setWorkspaceRoot as setTagsWorkspaceRoot, refreshTags } from './tags.svelte';
import { setWorkspaceRoot as setDatabaseWorkspaceRoot } from './database.svelte';
import { setWorkspaceRoot as setWhiteboardWorkspaceRoot } from './whiteboard.svelte';
import { setWorkspaceRoot as setWrittenNoteWorkspaceRoot } from './writtenNote.svelte';
import { setWorkspaceRoot as setTemplateWorkspaceRoot, fetchTemplates } from './templates.svelte';
import { setWorkspaceRoot as setTrashWorkspaceRoot } from './trash.svelte';
import { persistTabs, restoreTabs } from './tabs.svelte';
import { flushSidebarState, restoreSidebarState } from './sidebar.svelte';
import { restoreWorkspaceTheme } from './theme.svelte';
import { safeSetItem, safeGetItem } from '@utils/storage';
import { loadWorkspaceConfig, whenConfigLoaded } from './workspaceConfig.svelte';

const STORAGE_KEY = 'hnotes:active_workspace';

/** Reactive state — list of workspaces from backend */
let workspaces = $state<Workspace[]>([]);

/** Reactive state — currently active workspace ID */
let activeWorkspaceId = $state<string | null>(null);

/** Whether workspace data is being loaded */
let loading = $state<boolean>(false);

/** Whether initWorkspaces() has been called (prevents double-init) */
let initialized = $state(false);

/** Get the list of all workspaces */
export function getWorkspaces(): Workspace[] {
  return workspaces;
}

/** Get the currently active workspace ID (null = no workspace selected) */
export function getActiveWorkspaceId(): string | null {
  return activeWorkspaceId;
}

/** Get the active Workspace object (null if no workspace selected or list not loaded) */
export function getActiveWorkspace(): Workspace | null {
  if (!activeWorkspaceId) return null;
  return workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null;
}

/** Whether workspace data is currently loading */
export function isLoading(): boolean {
  return loading;
}

/** Whether the store has been initialized */
export function isInitialized(): boolean {
  return initialized;
}

/**
 * Apply workspace-scoping effects when the active workspace changes.
 * Updates the file tree root, note stores' workspace root, clears
 * the note selection, applies the workspace's saved theme (when theme
 * scope is per-workspace), and triggers a tree reload.
 */
function applyWorkspaceChange(workspace: Workspace | null, skipTabRestore = false): void {
  flushSidebarState();
  const rootPath = workspace ? workspace.root_path : '';
  setCurrentRootPath(rootPath);
  setViewerWorkspaceRoot(rootPath);
  setEditorWorkspaceRoot(rootPath);
  setTagsWorkspaceRoot(rootPath);
  setDatabaseWorkspaceRoot(rootPath);
  setWhiteboardWorkspaceRoot(rootPath);
  setWrittenNoteWorkspaceRoot(rootPath);
  setTemplateWorkspaceRoot(rootPath);
  setTrashWorkspaceRoot(rootPath);
  clearSelection();

  // Apply this workspace's saved theme (per-workspace scope only).
  // Runs after flushSidebarState() above and before the file tree loads
  // so the themed UI is in place before the heavier tree render; a no-op
  // under the default 'global' scope.
  restoreWorkspaceTheme(workspace);

  // The user's per-workspace settings (<root>/.hnotes/config/).
  void loadWorkspaceConfig(workspace ? rootPath : null);

  if (workspace) {
    loadTree(rootPath || undefined).catch((err: unknown) => {
      console.warn('[workspaceStore] Failed to reload tree after workspace change:', err);
    });
    refreshTags().catch((err: unknown) => {
      console.warn('[workspaceStore] Failed to refresh tags after workspace change:', err);
    });
    fetchTemplates().catch((err: unknown) => {
      console.warn('[workspaceStore] Failed to refresh templates after workspace change:', err);
    });
    if (!skipTabRestore) {
      restoreTabs(workspace.open_tabs, workspace.active_tab);
      restoreSidebarState(workspace.settings.sidebar_collapsed === 'true');
    }
  } else {
    loadTree().catch((err: unknown) => {
      console.warn('[workspaceStore] Failed to clear tree after workspace change:', err);
    });
    if (!skipTabRestore) {
      restoreTabs(null, null);
    }
  }
}

/**
 * Initialize workspace store on app mount.
 * Loads workspaces from backend and determines the active workspace
 * using the following priority:
 *   1. Backend active workspace preference (GET /workspaces/active)
 *   2. localStorage fallback (hnotes:active_workspace) — validated against workspace list
 *   3. First workspace in the fetched list
 *
 * Returns `true` when the workspace list was fetched successfully (the app can
 * proceed), or `false` when the fetch failed — e.g. the session is invalid, in
 * which case the caller should leave the app uninitialized and let the lock
 * screen show. Never throws.
 */
export function initWorkspaces(): Promise<boolean> {
  // A call made while init is in flight shares that run: `initialized` flips
  // after the list fetch but BEFORE the active workspace (root, tree, tabs) is
  // applied, so returning early on it would let the caller proceed too soon.
  if (initInFlight) return initInFlight;
  if (initialized) return Promise.resolve(true);
  initInFlight = runInitWorkspaces()
    // Settings stores must hold the workspace's values (not defaults) before
    // the app renders. whenConfigLoaded() never rejects.
    .then(async (ok) => {
      if (ok) await whenConfigLoaded();
      return ok;
    })
    .finally(() => {
      initInFlight = null;
    });
  return initInFlight;
}

/** In-flight initWorkspaces() run, shared by concurrent callers. */
let initInFlight: Promise<boolean> | null = null;

async function runInitWorkspaces(): Promise<boolean> {
  loading = true;

  try {
    // Fetch the workspace list first
    workspaces = await fetchWorkspaces();
    // Only mark initialized after successful fetch — allows retry on failure
    initialized = true;

    // Try backend preference first
    try {
      const active = await fetchActiveWorkspace();
      if (active.workspace_id) {
        activeWorkspaceId = active.workspace_id;
        // Persist to localStorage as a backup
        safeSetItem(STORAGE_KEY, active.workspace_id);
        // Apply workspace scoping to file tree and note stores
        applyWorkspaceChange(getActiveWorkspace());
        return true;
      }
    } catch (err) {
      // 404 means no active preference is set — fall through to localStorage
      if (!(err instanceof ApiRequestError && err.status === 404)) {
        // Non-404 error: log but continue to fallback
        console.warn('[workspaceStore] Failed to fetch active workspace preference:', err);
      }
    }

    // Fall back to localStorage — validate the stored ID exists in the workspace list
    const storedId = safeGetItem(STORAGE_KEY);
    if (storedId && workspaces.some((ws) => ws.id === storedId)) {
      activeWorkspaceId = storedId;
      // Sync to backend in the background (fire-and-forget)
      const syncPromise = pushActiveWorkspace(storedId);
      if (syncPromise && typeof syncPromise.catch === 'function') {
        syncPromise.catch((err: unknown) => {
          console.warn('[workspaceStore] Failed to sync localStorage workspace to backend:', err);
        });
      }
      // Apply workspace scoping to file tree and note stores
      applyWorkspaceChange(getActiveWorkspace());
      return true;
    }

    // Fall back to first workspace in the list
    if (workspaces.length > 0) {
      activeWorkspaceId = workspaces[0].id;
      // Persist to both localStorage and backend
      safeSetItem(STORAGE_KEY, workspaces[0].id);
      const syncPromise = pushActiveWorkspace(workspaces[0].id);
      if (syncPromise && typeof syncPromise.catch === 'function') {
        syncPromise.catch((err: unknown) => {
          console.warn('[workspaceStore] Failed to persist default workspace:', err);
        });
      }
      // Apply workspace scoping to file tree and note stores
      applyWorkspaceChange(getActiveWorkspace());
    } else {
      // No workspaces configured — clear scoping and show CTA
      applyWorkspaceChange(null);
    }
    return true;
  } catch (err) {
    console.warn('[workspaceStore] Failed to initialize workspaces:', err);
    // Do NOT set initialized=true — allow retry on next call
    return false;
  } finally {
    loading = false;
  }
}

/**
 * Replace the active workspace's settings in the in-memory list.
 *
 * The workspace list is NOT refetched on a plain workspace switch, so a
 * settings change persisted out-of-band (e.g. per-workspace theme via
 * `apiUpdateWorkspace`) would otherwise leave `getActiveWorkspace()` —
 * and the next `applyWorkspaceChange()` / `restoreWorkspaceTheme()` —
 * reading stale settings within the same session. Callers persist to the
 * backend themselves; this only keeps the local cache consistent.
 *
 * Reassigns the array element (rather than mutating in place) so Svelte
 * `$state` reactivity and `getActiveWorkspace()`'s `.find()` observe it.
 */
export function syncActiveWorkspaceSettings(settings: Record<string, string>): void {
  if (!activeWorkspaceId) return;
  const idx = workspaces.findIndex((ws) => ws.id === activeWorkspaceId);
  if (idx === -1) return;
  workspaces[idx] = { ...workspaces[idx], settings: { ...settings } };
}

/**
 * Set the active workspace by ID.
 * Validates that the ID exists in the workspace list before updating.
 * Updates reactive state, persists to localStorage, pushes to backend,
 * and triggers tree reload + note selection clearing.
 */
export async function setActiveWorkspace(id: string): Promise<void> {
  if (workspaces.length > 0 && !workspaces.some((ws) => ws.id === id)) {
    console.warn('[workspaceStore] setActiveWorkspace called with unknown ID:', id);
    return;
  }
  // Save tabs for the current workspace before switching
  await persistTabs();
  activeWorkspaceId = id;
  safeSetItem(STORAGE_KEY, id);
  applyWorkspaceChange(getActiveWorkspace());
  try {
    await pushActiveWorkspace(id);
  } catch (err) {
    console.warn('[workspaceStore] Failed to persist active workspace to backend:', err);
  }
}

/**
 * Create a new workspace.
 * Calls the API, refreshes the workspace list from the backend, and optionally
 * sets the new workspace as active (default: true). When set as active, triggers
 * a tree reload scoped to the new workspace root.
 */
export async function createWorkspace(
  name: string,
  rootPath: string,
  options?: {
    setActive?: boolean;
    settings?: Record<string, string>;
    /** Default true. Tells the backend to write the `.hnotes-workspace`
     *  marker if it isn't already present. The UI always wants this — the
     *  user has just been through choose-folder + name + create, which is
     *  the consent ceremony. Pass `false` only in tests or programmatic
     *  flows where a missing marker should fail loudly. */
    initialize?: boolean;
    /** §73 — ask for starter folders (added only if the folder is empty). */
    starterFolders?: boolean;
  },
): Promise<Workspace> {
  const shouldSetActive = options?.setActive ?? true;
  const initialize = options?.initialize ?? true;
  const workspace = await apiCreateWorkspace(name, rootPath, {
    settings: options?.settings,
    initialize,
    starterFolders: options?.starterFolders,
  });
  // Refresh the full list from the backend
  workspaces = await fetchWorkspaces();
  if (shouldSetActive) {
    await setActiveWorkspace(workspace.id);
  }
  return workspace;
}

/**
 * Update an existing workspace.
 * Calls the API, refreshes the workspace list from the backend, and if the
 * updated workspace is the active one, triggers a tree reload.
 */
export async function updateWorkspace(
  id: string,
  updates: UpdateWorkspaceRequest,
): Promise<Workspace> {
  const wasActive = activeWorkspaceId === id;
  const workspace = await apiUpdateWorkspace(id, updates);
  // Refresh the full list from the backend
  workspaces = await fetchWorkspaces();
  if (wasActive) {
    // Trigger tree reload with updated workspace root path
    applyWorkspaceChange(getActiveWorkspace());
  }
  return workspace;
}

/**
 * Delete a workspace.
 * Calls the API, refreshes the workspace list from the backend. If the deleted
 * workspace was active, falls back to the first remaining workspace (or null
 * if the list is empty) and triggers a tree reload.
 */
export async function deleteWorkspace(id: string): Promise<void> {
  const wasActive = activeWorkspaceId === id;
  await apiDeleteWorkspace(id);
  // Refresh the full list from the backend
  workspaces = await fetchWorkspaces();
  if (wasActive) {
    // Fall back to first remaining workspace, or null if list is empty
    if (workspaces.length > 0) {
      await setActiveWorkspace(workspaces[0].id);
    } else {
      activeWorkspaceId = null;
      applyWorkspaceChange(null);
    }
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  workspaces = [];
  activeWorkspaceId = null;
  loading = false;
  initialized = false;
  initInFlight = null;
}