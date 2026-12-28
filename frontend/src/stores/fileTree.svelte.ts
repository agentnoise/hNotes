/**
 * File tree store — manages the hierarchical note/folder tree state.
 * Uses Svelte 5 runes for shared reactive state.
 * Supports workspace-scoped loading via rootPath parameter.
 */

import { getFileTree, createNote, deleteNote, moveNote, batchTrash, batchMove } from '@api/client';
import { flushAutoSave } from './noteEditor.svelte';
import { applyLinkUpdates } from './linkUpdates.svelte';
import { flushAnnotations } from './pdfViewer.svelte';
import { seedNewNoteContent, seedFolderOverview } from './autoAttributesSeed';
import { newNoteContent } from './newNotePicture';
import type { FileNode } from '@app-types/index';
import { fileExtension, stripExtension } from '@utils/fileNames';
import { overviewFolderOf, overviewNotePath, pathAfterMove } from '@utils/overviewNote';
import { renamePinned } from './pins.svelte';
import { getFolderOrder, orderFolders, renameFolderSettings } from './folderSettings.svelte';
import { getSelectedPath, isSelected, clearSelection } from './selectedNote.svelte';
import { renameSlips } from './slips.svelte';
import { showToast } from './toast.svelte';
import { closeTabsUnder, renameTabs, openTab, type OpenTabOptions } from './tabs.svelte';
import { refreshTags } from './tags.svelte';
import { SvelteSet } from 'svelte/reactivity';

/** Reactive tree state */
let tree = $state<FileNode[]>([]);
let loading = $state<boolean>(false);
let error = $state<string | null>(null);
let lastErrorStatus = $state<number | null>(null);
let expandedPaths = new SvelteSet<string>();

/** Per-rootPath cache of the most recent getFileTree response.
 *  Loads within TTL hit the cache and skip the network. CRUD ops invalidate
 *  by calling `refreshTree()`, which forces a re-fetch. */
const TREE_CACHE_TTL_MS = 5000;
const treeCache = new Map<string, { tree: FileNode[]; expiresAt: number }>();

/** Currently-dragged file tree path (set during dragstart, cleared on dragend).
 *  Shared across FileTreeNode instances so dragover handlers can detect
 *  invalid drop targets (parent→descendant) even though dataTransfer.getData()
 *  is restricted during dragover events. */
let dragSourcePath = $state<string | null>(null);

/** Current workspace root path for scoping tree and note operations.
 *  Set by workspace store when active workspace changes.
 *  Empty string means no workspace active — tree is empty, no data_dir access. */
let currentRootPath = $state<string>('');

/** Get the current workspace root path */
export function getCurrentRootPath(): string {
  return currentRootPath;
}

/** Set the current workspace root path (called by workspace store on change) */
export function setCurrentRootPath(rootPath: string): void {
  currentRootPath = rootPath;
}

/** Get the currently-dragged path (null if no drag is active) */
export function getDragSourcePath(): string | null {
  return dragSourcePath;
}

/** Set the currently-dragged path (called from FileTreeNode drag handlers) */
export function setDragSourcePath(path: string | null): void {
  dragSourcePath = path;
}

/** The tree with folders in the user's own order. */
const orderedTree = $derived(orderFolders(tree, getFolderOrder()));

/** Get the current tree data */
export function getTree(): FileNode[] {
  return orderedTree;
}

/** Get loading state */
export function isLoading(): boolean {
  return loading;
}

/** Get error state */
export function getError(): string | null {
  return error;
}

/** Get last error HTTP status code (null if no error or non-HTTP error) */
export function getLastErrorStatus(): number | null {
  return lastErrorStatus;
}

/** Check if a folder path is expanded */
export function isExpanded(path: string): boolean {
  return expandedPaths.has(path);
}

/** Toggle a folder's expanded state */
export function toggleExpanded(path: string): void {
  if (expandedPaths.has(path)) {
    expandedPaths.delete(path);
  } else {
    expandedPaths.add(path);
  }
}

/** Expand a folder */
export function expandPath(path: string): void {
  expandedPaths.add(path);
}

/** Collapse a folder */
export function collapsePath(path: string): void {
  expandedPaths.delete(path);
}

/** Invalidate the tree cache. Pass a rootPath to drop one entry; omit to
 *  clear everything (e.g. on workspace teardown). */
export function invalidateTreeCache(rootPath?: string): void {
  if (rootPath === undefined) {
    treeCache.clear();
  } else {
    treeCache.delete(rootPath);
  }
}

/** Load the tree from the backend, optionally scoped to a workspace root.
 *  If rootPath is provided, sends GET /api/v1/files?root={rootPath}.
 *  If omitted or empty, clears the tree — the data_dir should never be exposed
 *  to users; only workspace-scoped data is shown.
 *
 *  Within TREE_CACHE_TTL_MS of a successful load for the same rootPath, the
 *  cached response is reused without hitting the network. Pass `{ force: true }`
 *  to bypass the cache — `refreshTree` does this after CRUD operations. */
export async function loadTree(
  rootPath?: string,
  opts: { force?: boolean } = {},
): Promise<void> {
  // No workspace root = no data to show. Clear the tree and skip the request.
  if (!rootPath || rootPath.trim() === '') {
    tree = [];
    loading = false;
    return;
  }
  if (!opts.force) {
    const cached = treeCache.get(rootPath);
    if (cached && cached.expiresAt > Date.now()) {
      tree = cached.tree;
      error = null;
      loading = false;
      return;
    }
  }
  loading = true;
  error = null;
  try {
    const fresh = await getFileTree(rootPath);
    tree = fresh;
    treeCache.set(rootPath, {
      tree: fresh,
      expiresAt: Date.now() + TREE_CACHE_TTL_MS,
    });
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to load file tree';
    console.error('Failed to refresh tree:', err);
  } finally {
    loading = false;
  }
}

/** Refresh the tree using the current workspace root path.
 *  Always bypasses the cache — CRUD callers depend on a fresh snapshot.
 *  If no workspace is active, clears the tree without making a request. */
export async function refreshTree(): Promise<void> {
  return loadTree(currentRootPath || undefined, { force: true });
}

/** Check if a path exists in the current tree */
export function pathExists(path: string): boolean {
  if (findNodeByPath(path) !== null) return true;
  // Overview notes (`a/.a.md`) are hidden from the tree; they exist when
  // their folder points at them.
  const folder = overviewFolderOf(path);
  return folder !== null && findNodeByPath(folder)?.overview_path === overviewNotePath(folder);
}

/** Create a new note in the given folder (or root).
 *  If a note with the default name already exists, appends ' - 1', ' - 2', etc. */
export async function createNewNote(
  parentPath: string | null,
  name?: string,
): Promise<string | null> {
  // Strip .md extension if caller already included it (modal passes "Untitled.md")
  const rawName = name ?? 'Untitled';
  const baseName = rawName.endsWith('.md') ? rawName.slice(0, -3) : rawName;
  let noteName = baseName;
  let counter = 1;

  // Resolve duplicate names by checking the tree first
  let fullPath = parentPath ? `${parentPath}/${noteName}.md` : `${noteName}.md`;
  while (pathExists(fullPath) && counter < 100) {
    counter++;
    noteName = `${baseName} - ${counter}`;
    fullPath = parentPath ? `${parentPath}/${noteName}.md` : `${noteName}.md`;
  }

  try {
    await createNote({ path: fullPath, content: await newNoteContent('', fullPath, currentRootPath || undefined) }, currentRootPath || undefined);
    // Auto-expand parent folder
    if (parentPath) {
      expandPath(parentPath);
    }
    // Refresh tree and open the new note in a tab. openTab() drives
    // App.svelte's activeTab→loadNote effect, which both highlights the
    // tree node (setSelectedPath) and loads the editor. Calling
    // setSelectedPath alone only highlights — it never opens the editor.
    await refreshTree();
    openTab(fullPath);
    refreshTags(); // Update tag index after create
    return fullPath;
  } catch (err: unknown) {
    // Backend may still reject (race condition) — try once more with incremented name
    const status = (err as { status?: number })?.status;
    if (status === 409) {
      counter++;
      noteName = `${baseName} - ${counter}`;
      fullPath = parentPath ? `${parentPath}/${noteName}.md` : `${noteName}.md`;
      try {
        await createNote({ path: fullPath, content: await newNoteContent('', fullPath, currentRootPath || undefined) }, currentRootPath || undefined);
        if (parentPath) expandPath(parentPath);
        await refreshTree();
        openTab(fullPath);
        refreshTags(); // Update tag index after create
        return fullPath;
      } catch {
        // fall through to error handler
      }
    }
    error = err instanceof Error ? err.message : 'Failed to create note';
    console.error('Failed to create note:', err);
    return null;
  }
}

/** Say that a folder was made, with a button to open it. Making one doesn't
 *  leave the page that is open. */
export function announceNewFolder(path: string): void {
  const open = async (): Promise<void> => {
    const node = findNodeByPath(path);
    if (node) await ensureOverviewNote(node);
  };
  showToast(`Folder "${path.split('/').pop()}" created`, open, 5000, 'Open');
}

/** Create a new folder in the given parent (or root).
 *  If a folder with the default name already exists, appends ' - 1', ' - 2', etc.
 *  The page that is open stays open; a message offers to open the folder. */
export async function createNewFolder(
  parentPath: string | null,
  name?: string,
): Promise<string | null> {
  const baseName = name ?? 'New Folder';
  let folderName = baseName;
  let counter = 1;

  // Resolve duplicate names by checking the tree first
  let fullPath = parentPath ? `${parentPath}/${folderName}` : folderName;
  while (pathExists(fullPath) && counter < 100) {
    counter++;
    folderName = `${baseName} - ${counter}`;
    fullPath = parentPath ? `${parentPath}/${folderName}` : folderName;
  }

  try {
    await createNote({ path: fullPath, is_folder: true }, currentRootPath || undefined);
    // §58 — seed the backend-created overview note before it opens.
    await seedFolderOverview(fullPath, currentRootPath || undefined);
    // Auto-expand parent folder
    if (parentPath) {
      expandPath(parentPath);
    }
    // Refresh tree so the new folder's overview_path is available
    await refreshTree();
    refreshTags(); // Update tag index after folder create
    announceNewFolder(fullPath);
    return fullPath;
  } catch (err: unknown) {
    // Backend may still reject (race condition) — try once more
    const status = (err as { status?: number })?.status;
    if (status === 409) {
      counter++;
      folderName = `${baseName} - ${counter}`;
      fullPath = parentPath ? `${parentPath}/${folderName}` : folderName;
      try {
        await createNote({ path: fullPath, is_folder: true }, currentRootPath || undefined);
        await seedFolderOverview(fullPath, currentRootPath || undefined);
        if (parentPath) expandPath(parentPath);
        await refreshTree();
        refreshTags(); // Update tag index after folder create
        announceNewFolder(fullPath);
        return fullPath;
      } catch {
        // fall through to error handler
      }
    }
    error = err instanceof Error ? err.message : 'Failed to create folder';
    console.error('Failed to create folder:', err);
    return null;
  }
}

/** Delete a note or folder (moves to trash) */
export async function deleteNode(path: string): Promise<string | null> {
  try {
    await flushEdits(); // So the trashed copy has the latest edits
    const result = await deleteNote(path, currentRootPath || undefined);
    // Bug 5 fix: Clear selection if the deleted note was selected,
    // otherwise the viewer keeps trying to load the deleted note (404)
    // which makes it appear as if the parent folder was also deleted.
    if (isSelected(path)) {
      clearSelection();
    }
    closeTabsUnder(path);
    // Refresh tree
    await refreshTree();
    refreshTags(); // Update tag index after delete
    return result.id; // Return trash ID for potential undo
  } catch (err) {
    error = err instanceof Error ? err.message : 'Failed to delete';
    console.error('Failed to delete node:', err);
    return null;
  }
}

/** Save what is still waiting for a save timer, before files move away. */
async function flushEdits(): Promise<void> {
  await Promise.all([flushAutoSave(), flushAnnotations()]);
}

/** Move/rename a note or folder */
export async function moveNode(oldPath: string, newPath: string): Promise<boolean> {
  try {
    await flushEdits(); // Unsaved edits belong to the old path
    const result = await moveNote({ old_path: oldPath, new_path: newPath }, currentRootPath || undefined);
    renamePinned(oldPath, newPath);
    renameFolderSettings(oldPath, newPath);
    renameTabs(oldPath, newPath);
    renameSlips(oldPath, newPath);
    const renamed = oldPath.split('/').pop() !== newPath.split('/').pop();
    applyLinkUpdates(result, renamed ? newPath : undefined);
    // Refresh tree and tags
    await refreshTree();
    refreshTags(); // Update tag index after move/rename
    return true;
  } catch (err) {
    lastErrorStatus = (err as { status?: number })?.status ?? null;
    error = err instanceof Error ? err.message : 'Failed to move';
    console.error('Failed to move node:', err);
    return false;
  }
}

/** Give a file or folder another name in its own folder, with a number after it
 *  when the name is taken. A file keeps its extension. Returns the new path,
 *  the old one when nothing had to change, or null when it failed. */
export async function renameItem(path: string, isFolder: boolean, name: string): Promise<string | null> {
  const at = path.lastIndexOf('/') + 1;
  const ext = isFolder ? '' : fileExtension(path.slice(at));
  const base = stripExtension(name.trim(), ext);
  const numbered = (n: number): string => `${path.slice(0, at)}${n === 1 ? base : `${base} - ${n}`}${ext}`;
  let n = 1;
  if (numbered(n) === path) return path;
  while (pathExists(numbered(n)) && n < 100) n++;
  if (await moveNode(path, numbered(n))) return numbered(n);
  // Taken since the tree was loaded: one more try.
  if (lastErrorStatus === 409 && n < 100 && (await moveNode(path, numbered(n + 1)))) return numbered(n + 1);
  return null;
}

/** Move several notes or folders to the trash in one request. Returns how many
 *  failed; throws when the request itself fails. */
export async function trashNodes(paths: string[]): Promise<number> {
  await flushEdits(); // So the trashed copy has the latest edits
  const result = await batchTrash(paths, currentRootPath || undefined);
  for (const path of result.succeeded) {
    const selected = getSelectedPath();
    if (selected !== null && pathAfterMove(selected, path, path) !== null) clearSelection();
    closeTabsUnder(path);
  }
  await refreshTree();
  refreshTags();
  return result.failed.length;
}

/** Move several notes or folders into `destination` in one request. Open tabs
 *  and pins follow. Returns how many failed; throws when the request itself
 *  fails. */
export async function moveNodes(paths: string[], destination: string): Promise<number> {
  await flushEdits(); // Unsaved edits belong to the old path
  const result = await batchMove(paths, destination, currentRootPath || undefined);
  const folder = destination.split('/').filter((part) => part !== '' && part !== '.');
  for (const path of result.succeeded) {
    const newPath = [...folder, path.split('/').pop() ?? path].join('/');
    renamePinned(path, newPath);
    renameFolderSettings(path, newPath);
    renameTabs(path, newPath);
    renameSlips(path, newPath);
  }
  applyLinkUpdates(result);
  await refreshTree();
  refreshTags();
  return result.failed.length;
}

/** Find a node in the tree by its path. Returns null if not found. */
/** Keep `has_headings` right for a note that was edited: the tree is not
 *  fetched again for that. */
export function noteHeadings(path: string, some: boolean): void {
  const node = findNodeByPath(path);
  if (node && !!node.has_headings !== some) node.has_headings = some;
}

export function findNodeByPath(path: string): FileNode | null {
  function search(nodes: FileNode[]): FileNode | null {
    for (const node of nodes) {
      if (node.path === path) return node;
      if (node.is_dir && node.children) {
        const found = search(node.children);
        if (found) return found;
      }
    }
    return null;
  }
  return search(tree);
}

/** Ensure a folder's overview note exists and open it in the editor.
 *  If the folder has an overview_path, select it directly.
 *  If overview_path is null/undefined, create the overview note first
 *  (POST /api/v1/notes with path "<folder_path>/.<folder_name>.md"),
 *  then refresh the tree and select it.
 *  Returns the overview note path on success, or null on failure. */
export async function ensureOverviewNote(folderNode: FileNode, options: OpenTabOptions = {}): Promise<string | null> {
  if (!folderNode.is_dir) return null;

  // If the folder already has an overview note, just open it
  if (folderNode.overview_path) {
    openTab(folderNode.overview_path, options);
    return folderNode.overview_path;
  }

  // Auto-create the overview note.
  // Path convention: <folder_path>/.<folder_name>.md
  const folderName = folderNode.name;
  const overviewPath = folderNode.path
    ? `${folderNode.path}/.${folderName}.md`
    : `.${folderName}.md`;

  try {
    await createNote(
      { path: overviewPath, content: seedNewNoteContent('', overviewPath) },
      currentRootPath || undefined,
    );
    // Refresh tree so it picks up the new overview_path on the folder node
    await refreshTree();
    openTab(overviewPath, options);
    return overviewPath;
  } catch (err) {
    // Creation failed (e.g., race condition) — graceful degradation
    console.error('Failed to create overview note:', err);
    return null;
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  tree = [];
  loading = false;
  error = null;
  lastErrorStatus = null;
  expandedPaths = new SvelteSet();
  currentRootPath = '';
  dragSourcePath = null;
  treeCache.clear();
}
