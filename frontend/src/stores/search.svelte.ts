/**
 * Search store — manages full-text search state.
 *
 * Uses Svelte 5 runes for shared reactive state.
 * Exports getter functions and action functions — never exports $state directly.
 *
 * Debounces search input (300ms) to prevent excessive API calls while typing.
 * Workspace-scoped: sends ?root= when a workspace is active.
 */

import { searchNotes } from '@api/client';
import type { SearchMode, SearchResult } from '@app-types/index';
import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
import { requestPdfDeepLink } from '@stores/pdfViewer.svelte';
import { openTab } from '@stores/tabs.svelte';

const DEBOUNCE_MS = 300;
/** How soon to search again while the server is still reading new PDFs. */
const READING_RETRY_MS = 2000;

/** Current search query input */
let query = $state('');

/** §51 — selected search mode. Defaults to hybrid; only meaningful (and only
 *  surfaced in the UI) when semantic search is enabled for the workspace. */
let mode = $state<SearchMode>('hybrid');

/** Latest search results */
let results = $state<SearchResult[]>([]);

/** Whether a search request is in flight */
let loading = $state(false);

/** Whether the server is still reading new PDFs, so results may be missing */
let readingPdfs = $state(false);

/** Error message from the last failed request, or null */
let error = $state<string | null>(null);

/** Whether the search panel is open */
let isOpen = $state(false);

/** Currently highlighted result index for keyboard navigation (-1 = none) */
let selectedIndex = $state(-1);

/** Debounce timer handle */
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Request version counter — incremented on each setQuery to discard stale responses */
let searchVersion = 0;

// --- Getters ---

/** Get the current search query */
export function getQuery(): string {
  return query;
}

/** Get the current search results */
export function getResults(): SearchResult[] {
  return results;
}

/** Whether a search request is in flight */
export function isLoading(): boolean {
  return loading;
}

/** Whether the server is still reading new PDFs, so results may be missing */
export function isReadingPdfs(): boolean {
  return readingPdfs;
}

/** Get the last error message, or null */
export function getError(): string | null {
  return error;
}

/** Whether the search panel is open */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Get the currently highlighted result index (-1 = none) */
export function getSelectedIndex(): number {
  return selectedIndex;
}

/** §51 — whether semantic search is enabled for the active workspace. Drives
 *  whether the mode chip is shown at all. */
export function isSemanticEnabled(): boolean {
  return getActiveWorkspace()?.settings?.semantic_search_enabled === 'true';
}

/** Get the current search mode. */
export function getMode(): SearchMode {
  return mode;
}

/** Set the search mode and re-run the current query immediately. */
export function setMode(newMode: SearchMode): void {
  if (mode === newMode) return;
  mode = newMode;
  if (query.trim()) {
    searchVersion++;
    void executeSearch(query, searchVersion);
  }
}

// --- Actions ---

/** Open the search panel and focus the input */
export function openSearch(): void {
  isOpen = true;
  error = null;
  // Reset selection when opening
  selectedIndex = -1;
}

/** Close the search panel and clear state */
export function closeSearch(): void {
  isOpen = false;
  query = '';
  results = [];
  error = null;
  loading = false;
  readingPdfs = false;
  searchVersion++; // drop an answer still on its way
  selectedIndex = -1;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

/** Navigate to a search result. Opens it as a tab so the activeTab effect
 *  in App.svelte fetches the content and mounts the editor; calling
 *  setSelectedPath alone leaves the editor stuck on "Preparing editor…". */
export function selectResult(result: SearchResult): void {
  if (result.anno) requestPdfDeepLink(result.path, { anno: result.anno });
  else if (result.page) requestPdfDeepLink(result.path, { page: result.page });
  openTab(result.path, { preview: true });
  closeSearch();
}

/** Execute a search immediately (debounced version calls this). `again`: a
 *  repeat of the same search, which leaves the list on screen meanwhile. */
async function executeSearch(searchQuery: string, version: number, again = false): Promise<void> {
  if (!searchQuery.trim()) {
    results = [];
    error = null;
    loading = false;
    return;
  }

  if (!again) {
    loading = true;
    error = null;
    selectedIndex = -1;
  }

  try {
    const workspace = getActiveWorkspace();
    const root = workspace?.root_path ?? undefined;
    // Only request a semantic/hybrid mode when it's enabled; otherwise the
    // backend coerces to lexical anyway, but this keeps the request honest.
    const effectiveMode: SearchMode = isSemanticEnabled() ? mode : 'lexical';
    const response = await searchNotes(searchQuery.trim(), root, effectiveMode);
    // Discard stale responses — a newer query may have been issued
    if (version !== searchVersion) return;
    results = response.results;
    readingPdfs = response.reading_pdfs ?? false;
    if (readingPdfs) {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (version === searchVersion) void executeSearch(searchQuery, version, true);
      }, READING_RETRY_MS);
    }
  } catch (err: unknown) {
    if (version !== searchVersion) return;
    readingPdfs = false;
    if (err instanceof Error && 'status' in err) {
      const apiError = err as { status: number; body?: { error?: string } | null; message: string };
      if (apiError.status === 400) {
        error = 'Please enter a search query.';
        results = [];
      } else {
        error = apiError.body?.error ?? apiError.message ?? 'Search failed.';
        results = [];
      }
    } else {
      error = err instanceof Error ? err.message : 'Search failed.';
      results = [];
    }
  } finally {
    if (version === searchVersion) {
      loading = false;
    }
  }
}

/** Set the search query and debounce the search.
 *  Clears results if the query is empty. */
export function setQuery(newQuery: string): void {
  query = newQuery;
  selectedIndex = -1;
  searchVersion++;

  // Clear previous debounce timer
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (!newQuery.trim()) {
    readingPdfs = false;
    results = [];
    error = null;
    loading = false;
    return;
  }

  // Debounce: wait 300ms before sending the request
  debounceTimer = setTimeout(() => {
    executeSearch(newQuery, searchVersion);
  }, DEBOUNCE_MS);
}

/** Move the selection highlight up in the results list */
export function selectUp(): void {
  if (results.length === 0) return;
  selectedIndex = selectedIndex <= 0 ? results.length - 1 : selectedIndex - 1;
}

/** Move the selection highlight down in the results list */
export function selectDown(): void {
  if (results.length === 0) return;
  selectedIndex = selectedIndex >= results.length - 1 ? 0 : selectedIndex + 1;
}

/** Select the currently highlighted result */
export function selectCurrent(): void {
  if (selectedIndex >= 0 && selectedIndex < results.length) {
    selectResult(results[selectedIndex]);
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  query = '';
  mode = 'hybrid';
  results = [];
  loading = false;
  error = null;
  isOpen = false;
  readingPdfs = false;
  selectedIndex = -1;
  searchVersion = 0;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}