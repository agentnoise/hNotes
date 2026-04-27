/**
 * Note editor store — manages editing state for the WYSIWYG markdown editor.
 * Uses Svelte 5 runes for shared reactive state.
 * Goals 4+5: Notes are always editable on selection (no Edit button).
 * Auto-save with debounce (1s) is the only save mechanism (no Save button).
 * Stores the `modified` timestamp for OCC (optimistic concurrency control).
 * Supports workspace-scoped save operations via workspaceRoot.
 */

import { updateNote } from '@api/client';
import type { UpdateNoteRequest } from '@app-types/index';
import { extractBannerPath, stripFrontmatter, prependFrontmatter } from '@utils/frontmatter';
import { refreshTags } from './tags.svelte';

/** Auto-save debounce delay in milliseconds */
const AUTO_SAVE_DELAY_MS = 1000;

/** Maximum time to wait for in-flight save in flushAutoSave (ms) */
const MAX_FLUSH_WAIT_MS = 30000;

/** Save status for the UI indicator */
export type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'conflict';

/** Current editor content as markdown string */
let editorContent = $state<string>('');

/** Path of the note being edited */
let editingPath = $state<string | null>(null);

/** Last modified timestamp (epoch seconds) from the server.
 *  Used for OCC when saving. Updated on load and after successful save. */
let modified = $state<number | null>(null);

/** Whether a save is in progress */
let saving = $state<boolean>(false);

/** Save error message */
let saveError = $state<string | null>(null);

/** Save status for UI indicator */
let saveStatus = $state<SaveStatus>('idle');

/** Auto-save debounce timer ID */
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

/** Whether there are unsaved changes */
let unsavedChanges = $state<boolean>(false);

/** Whether to suppress the change callback (e.g., during reloadNote). */
let suppressChangeCallback = false;

/** Current workspace root for scoping note operations */
let workspaceRoot = $state<string>('');

/** Workspace root that was active when the current note was loaded (startEditing).
 *  Used by switchNote/stopEditing to flush unsaved changes to the correct workspace,
 *  even if workspaceRoot has already been changed by a workspace switch (P1-038). */
let editingWorkspaceRoot = $state<string>('');

/** Banner image path for the currently edited note (from frontmatter).
 *  Set when a note is loaded, updated when frontmatter changes in editor content.
 *  Null when the note has no banner frontmatter field. */
let currentBanner = $state<string | null>(null);

/** Raw frontmatter block (including --- delimiters) stripped from the note content.
 *  TipTap does not understand YAML frontmatter, so we strip it before loading
 *  into the editor and re-prepend it when saving. This prevents the --- delimiters
 *  from rendering as horizontal rules and frontmatter fields from showing as text.
 *  Null when the note has no frontmatter. */
let storedFrontmatter = $state<string | null>(null);

/** Get current editor content (markdown, including frontmatter) */
export function getEditorContent(): string {
  return editorContent;
}

/** Get the body content for the TipTap editor (frontmatter stripped).
 *  Returns only the note body without the YAML frontmatter block.
 *  Used when creating/reloading the editor so TipTap only sees the body. */
export function getBodyContent(): string {
  const { body } = stripFrontmatter(editorContent);
  return body;
}

/** Get the path of the note being edited */
export function getEditingPath(): string | null {
  return editingPath;
}

/** Get the modified timestamp for OCC */
export function getModified(): number | null {
  return modified;
}

/** Get whether a save is in progress */
export function isSaving(): boolean {
  return saving;
}

/** Get any save error */
export function getSaveError(): string | null {
  return saveError;
}

/** Get the current save status */
export function getSaveStatus(): SaveStatus {
  return saveStatus;
}

/** Get whether there are unsaved changes */
export function hasUnsavedChanges(): boolean {
  return unsavedChanges;
}

/** Whether the editor is active (a note is loaded) */
export function isEditing(): boolean {
  return editingPath !== null;
}

/** Get the current banner path (from frontmatter) */
export function getCurrentBanner(): string | null {
  return currentBanner;
}

/** Get the current workspace root */
export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

/** Set the workspace root (called by workspace store on change) */
export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

/** Switch away from the current note.
 *  Called when the user selects a different note — IMMEDIATELY clears editingPath
 *  to prevent stale saves targeting the wrong note.
 *  Flushes any unsaved changes for the old note using saved values.
 *  Uses editingWorkspaceRoot (captured at startEditing time) so the flush targets
 *  the workspace where the note was originally loaded, not the current one (P1-038). */
export async function switchNote(): Promise<void> {
  const savedPath = editingPath;
  const savedContent = editorContent;
  const savedModified = modified;
  // Use editingWorkspaceRoot (captured at load time), NOT workspaceRoot (which may
  // have already been changed by applyWorkspaceChange before clearSelection runs)
  const savedWorkspaceRoot = editingWorkspaceRoot;
  const hadUnsavedChanges = unsavedChanges;

  console.log('[noteEditor] switchNote()', { savedPath, savedModified, hadUnsavedChanges, saving, savedWorkspaceRoot });

  // Cancel any pending auto-save timer
  cancelAutoSave();

  // IMMEDIATELY clear editing state — no await before this point
  editingPath = null;
  editorContent = '';
  modified = null;
  currentBanner = null;
  storedFrontmatter = null;
  editingWorkspaceRoot = '';
  unsavedChanges = false;
  saveError = null;
  saveStatus = 'idle';
  saving = false;

  // Flush old note's content if it had unsaved changes
  if (hadUnsavedChanges && savedPath) {
    console.log('[noteEditor] switchNote() flushing', { savedPath, savedModified, savedWorkspaceRoot });
    await flushSavedNote(savedPath, savedContent, savedModified, savedWorkspaceRoot);
  }
}

/** Flush unsaved changes for a note using saved values.
 *  Takes a savedWorkspaceRoot parameter that was captured before state changes,
 *  preventing the race condition where workspaceRoot has already been updated
 *  to a new workspace (P1-038). */
async function flushSavedNote(path: string, content: string, modifiedTime: number | null, savedWorkspaceRoot: string): Promise<boolean> {
  try {
    const data: UpdateNoteRequest = { content };
    if (modifiedTime !== null) {
      data.expected_modified = modifiedTime;
    }
    console.log('[noteEditor] flushSavedNote()', { path, expected_modified: data.expected_modified, savedWorkspaceRoot });
    await updateNote(path, data, savedWorkspaceRoot || undefined);
    return true;
  } catch (err) {
    console.warn(`[noteEditor] flushSavedNote failed for ${path}:`, err);
    return false;
  }
}

/** Initialize editor for a note.
 *  Called when a note's content has finished loading.
 *  Captures the current workspaceRoot so that switchNote/stopEditing flush
 *  unsaved changes to the correct workspace even after a workspace switch (P1-038).
 *  Strips and stores frontmatter separately — TipTap doesn't understand YAML
 *  frontmatter, so we keep it out of the WYSIWYG editor and re-prepend on save.
 *  Also parses the banner from the content's frontmatter. */
export function startEditing(path: string, content: string, modifiedTime: number | null): void {
  cancelAutoSave();

  console.log('[noteEditor] startEditing()', { path, modifiedTime, previousPath: editingPath, previousModified: modified });

  editingPath = path;
  editorContent = content;
  modified = modifiedTime;
  currentBanner = extractBannerPath(content);
  // Strip and store frontmatter separately so TipTap only sees the body
  const stripped = stripFrontmatter(content);
  storedFrontmatter = stripped.raw;
  unsavedChanges = false;
  saveError = null;
  saveStatus = 'idle';
  // Capture the workspace root that was active when this note was loaded
  editingWorkspaceRoot = workspaceRoot;
}

/** Exit edit mode (e.g., when no note is selected).
 *  Uses editingWorkspaceRoot (captured at startEditing time) so the flush targets
 *  the workspace where the note was originally loaded, not the current one (P1-038). */
export async function stopEditing(): Promise<void> {
  const savedPath = editingPath;
  const savedContent = editorContent;
  const savedModified = modified;
  // Use editingWorkspaceRoot (captured at load time), NOT workspaceRoot (which may
  // have already been changed by applyWorkspaceChange)
  const savedWorkspaceRoot = editingWorkspaceRoot;
  const hadUnsavedChanges = unsavedChanges;

  cancelAutoSave();

  editingPath = null;
  editorContent = '';
  modified = null;
  currentBanner = null;
  storedFrontmatter = null;
  editingWorkspaceRoot = '';
  unsavedChanges = false;
  saveError = null;
  saveStatus = 'idle';
  saving = false;

  if (hadUnsavedChanges && savedPath) {
    await flushSavedNote(savedPath, savedContent, savedModified, savedWorkspaceRoot);
  }
}

/** Update editor content (called when editor content changes).
 *  If `fromEditor` is true, the content comes from TipTap's serializer and does NOT
 *  include frontmatter — we re-prepend the stored frontmatter before saving.
 *  If `fromEditor` is false (default), the content already includes frontmatter
 *  (e.g., from a banner change or a direct store update).
 *  Marks as unsaved and triggers auto-save debounce.
 *  Also re-parses the frontmatter to detect banner changes.
 *  If suppressChangeCallback is true, updates content only. */
export function setEditorContent(content: string, fromEditor: boolean = false): void {
  const wasSuppressed = suppressChangeCallback;

  // If content comes from the TipTap editor (body only), re-prepend stored frontmatter
  if (fromEditor && storedFrontmatter) {
    editorContent = prependFrontmatter(storedFrontmatter, content);
  } else {
    editorContent = content;
  }

  if (wasSuppressed) {
    console.log('[noteEditor] setEditorContent() SUPPRESSED', { editingPath });
    return;
  }

  console.log('[noteEditor] setEditorContent()', { editingPath, modified, contentLen: editorContent.length, fromEditor });

  // Re-parse frontmatter to detect banner changes from editing
  currentBanner = extractBannerPath(editorContent);

  // Update stored frontmatter to match current editorContent
  const stripped = stripFrontmatter(editorContent);
  storedFrontmatter = stripped.raw;

  unsavedChanges = true;
  saveError = null;
  saveStatus = 'unsaved';

  scheduleAutoSave();
}

/** Schedule an auto-save after the debounce delay */
function scheduleAutoSave(): void {
  cancelAutoSave();
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    saveNote();
  }, AUTO_SAVE_DELAY_MS);
}

/** Cancel any pending auto-save */
function cancelAutoSave(): void {
  if (autoSaveTimer !== null) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
}

/** Flush any pending auto-save immediately. */
export async function flushAutoSave(): Promise<void> {
  if (autoSaveTimer !== null) {
    cancelAutoSave();
    await saveNote();
  }
  const startWait = Date.now();
  while (saving) {
    if (Date.now() - startWait > MAX_FLUSH_WAIT_MS) {
      console.warn('flushAutoSave: timed out');
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Save the current editor content to the backend.
 *  Uses OCC with the stored modified timestamp. */
export async function saveNote(): Promise<boolean> {
  if (!editingPath) {
    console.log('[noteEditor] saveNote() SKIP — no editingPath');
    return false;
  }
  if (saving) {
    console.log('[noteEditor] saveNote() SKIP — already saving');
    return false;
  }

  const savedPath = editingPath;
  saving = true;
  saveError = null;
  saveStatus = 'saving';

  const data: UpdateNoteRequest = {
    content: editorContent,
  };
  if (modified !== null) {
    data.expected_modified = modified;
  }

  console.log('[noteEditor] saveNote() SENDING', {
    savedPath, expected_modified: data.expected_modified, modified, contentLen: editorContent.length
  });

  try {
    const result = await updateNote(savedPath, data, workspaceRoot || undefined);

    console.log('[noteEditor] saveNote() SUCCESS', {
      savedPath, newModified: result.modified, stillEditing: editingPath === savedPath
    });

    if (editingPath === savedPath) {
      modified = result.modified;
      unsavedChanges = false;
      saveStatus = 'saved';
      refreshTags(); // Update tag index after save
    }
    return true;
  } catch (err) {
    console.log('[noteEditor] saveNote() ERROR', {
      savedPath, currentEditingPath: editingPath,
      err: err instanceof Error ? err.message : String(err),
      status: err instanceof Error && 'status' in err ? (err as Error & { status: number }).status : undefined
    });

    if (editingPath !== savedPath) {
      return false;
    }

    if (err instanceof Error && 'status' in err) {
      const apiErr = err as Error & { status: number };
      if (apiErr.status === 409) {
        saveError = 'Conflict: Note was modified by another session. Please reload.';
        saveStatus = 'conflict';
      } else {
        saveError = `Error ${apiErr.status}: ${err.message}`;
        saveStatus = 'unsaved';
      }
    } else if (err instanceof Error) {
      saveError = err.message;
      saveStatus = 'unsaved';
    } else {
      saveError = 'Failed to save note';
      saveStatus = 'unsaved';
    }
    return false;
  } finally {
    saving = false;
  }
}

/** Resolve a 409 conflict by saving without OCC timestamp (force overwrite). */
export async function forceOverwrite(): Promise<boolean> {
  if (!editingPath) return false;
  if (saving) return false;

  const savedPath = editingPath;
  saving = true;
  saveError = null;
  saveStatus = 'saving';

  try {
    const data: UpdateNoteRequest = {
      content: editorContent,
    };

    const result = await updateNote(savedPath, data, workspaceRoot || undefined);

    if (editingPath === savedPath) {
      modified = result.modified;
      unsavedChanges = false;
      saveStatus = 'saved';
    }

    refreshTags(); // Update tag index after force overwrite
    return true;
  } catch (err) {
    if (editingPath !== savedPath) return false;

    if (err instanceof Error) {
      saveError = err.message;
    } else {
      saveError = 'Failed to save note';
    }
    saveStatus = 'unsaved';
    return false;
  } finally {
    saving = false;
  }
}

/** Reload the note from the backend (discard local changes). */
export async function reloadNote(): Promise<string | null> {
  if (!editingPath) return null;

  const { getNote } = await import('@api/client');
  try {
    suppressChangeCallback = true;
    const result = await getNote(editingPath, workspaceRoot || undefined);
    editorContent = result.content;
    modified = result.modified;
    currentBanner = extractBannerPath(result.content);
    // Update stored frontmatter from reloaded content
    const stripped = stripFrontmatter(result.content);
    storedFrontmatter = stripped.raw;
    unsavedChanges = false;
    saveError = null;
    saveStatus = 'saved';
    console.log('[noteEditor] reloadNote() SUCCESS', { editingPath, modified: result.modified });
    return result.content;
  } catch {
    saveError = 'Failed to reload note';
    return null;
  } finally {
    suppressChangeCallback = false;
  }
}

/** Reset store state (for testing) */
export function resetStore(): void {
  cancelAutoSave();
  editorContent = '';
  editingPath = null;
  modified = null;
  currentBanner = null;
  storedFrontmatter = null;
  saving = false;
  saveError = null;
  saveStatus = 'idle';
  unsavedChanges = false;
  suppressChangeCallback = false;
  workspaceRoot = '';
  editingWorkspaceRoot = '';
}