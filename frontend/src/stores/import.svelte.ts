/**
 * Import store — manages file/folder import state.
 *
 * Uses Svelte 5 runes for shared reactive state.
 * Exports getter functions and action functions — never exports $state directly.
 *
 * Import flow:
 * 1. User selects files via openFilePicker({ accept: '.md', multiple: true }) or
 *    openFilePicker({ directory: true })
 * 2. startImport(files, targetPath, root?) sends them to the backend
 * 3. Progress is tracked; results shown on completion
 * 4. User dismisses results when done
 */

import { importNotes } from '@api/client';
import type { ImportEntry, ImportFailure } from '@app-types/index';
import { refreshTree } from '@stores/fileTree.svelte';
import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
import { showToast } from '@stores/toast.svelte';
import { filterImportableFiles } from '@utils/filePicker';

let isImporting = $state(false);
let progress = $state({ current: 0, total: 0 });
let imported = $state<ImportEntry[]>([]);
let failed = $state<ImportFailure[]>([]);
let error = $state<string | null>(null);
let showResults = $state(false);

// --- Getters ---

export function getIsImporting(): boolean {
  return isImporting;
}

export function getImportProgress(): { current: number; total: number } {
  return progress;
}

export function getImported(): ImportEntry[] {
  return imported;
}

export function getFailed(): ImportFailure[] {
  return failed;
}

export function getImportError(): string | null {
  return error;
}

export function getShowResults(): boolean {
  return showResults;
}

// --- Actions ---

/** Start importing files into a target folder.
 *  Sends all files as a single batch via the import endpoint.
 *  Filters to importable files — markdown (.md/.markdown) + PDF (.pdf).
 *  When allowAllFiles is true (SiYuan import), skips the filter to include
 *  .hnotesdb databases and image assets.
 *  On completion, refreshes the file tree and shows results. */
export async function startImport(
  files: File[],
  targetPath: string,
  root?: string,
  allowAllFiles: boolean = false,
): Promise<void> {
  if (files.length === 0) return;
  if (isImporting) return; // Prevent concurrent import operations

  // Filter to importable files — markdown + PDF (unless the caller explicitly
  // allows all types, e.g. the SiYuan/zip path).
  const importFiles = allowAllFiles ? files : filterImportableFiles(files);

  if (importFiles.length === 0) {
    showToast('No importable files found (.md, .markdown, .pdf)');
    return;
  }

  isImporting = true;
  progress = { current: 0, total: importFiles.length };
  imported = [];
  failed = [];
  error = null;
  showResults = false;

  try {
    const effectiveRoot = root ?? getActiveWorkspace()?.root_path ?? undefined;
    const result = await importNotes(importFiles, targetPath, effectiveRoot);

    imported = result.imported;
    failed = result.failed;
    progress = { current: importFiles.length, total: importFiles.length };

    // Refresh the file tree to show newly imported files
    await refreshTree();

    // Show results
    showResults = true;

    // Show toast summary
    const totalImported = result.imported.length;
    const totalFailed = result.failed.length;
    if (totalFailed === 0) {
      showToast(`${totalImported} file${totalImported !== 1 ? 's' : ''} imported successfully`);
    } else {
      showToast(`${totalImported} imported, ${totalFailed} failed`);
    }
  } catch (err: unknown) {
    if (err instanceof Error && 'status' in err) {
      const apiError = err as { status: number; body?: { error?: string } | null; message: string };
      error = apiError.body?.error ?? apiError.message ?? 'Import failed.';
    } else {
      error = err instanceof Error ? err.message : 'Import failed.';
    }
    showResults = true;
  } finally {
    isImporting = false;
  }
}

/** Dismiss the import results display */
export function dismissResults(): void {
  showResults = false;
  imported = [];
  failed = [];
  error = null;
}

/** Reset all store state (for test isolation) */
export function resetStore(): void {
  isImporting = false;
  progress = { current: 0, total: 0 };
  imported = [];
  failed = [];
  error = null;
  showResults = false;
}