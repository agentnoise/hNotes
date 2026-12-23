/**
 * Tests for the search store (stores/search.svelte.ts).
 *
 * Tests cover:
 * - Initial state
 * - openSearch / closeSearch lifecycle
 * - Debounced setQuery (uses fake timers)
 * - Search result navigation (selectUp / selectDown / selectCurrent)
 * - selectResult opens the note as a tab and closes the panel
 * - Error handling for API errors
 * - resetStore for test isolation
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Use vi.hoisted to ensure mock functions are available when vi.mock factory runs
const { mockSearchNotes, mockGetActiveWorkspace, mockOpenTab, mockPdfDeepLink } = vi.hoisted(() => ({
  mockSearchNotes: vi.fn(),
  mockGetActiveWorkspace: vi.fn(),
  mockOpenTab: vi.fn(),
  mockPdfDeepLink: vi.fn(),
}));

vi.mock('@api/client', () => ({
  searchNotes: mockSearchNotes,
}));

vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: mockGetActiveWorkspace,
}));

vi.mock('@stores/pdfViewer.svelte', () => ({
  requestPdfDeepLink: mockPdfDeepLink,
}));

vi.mock('@stores/tabs.svelte', () => ({
  openTab: mockOpenTab,
}));

import {
  getQuery,
  getResults,
  isLoading,
  isReadingPdfs,
  getError,
  getIsOpen,
  getSelectedIndex,
  setQuery,
  openSearch,
  closeSearch,
  selectUp,
  selectDown,
  selectCurrent,
  selectResult,
  resetStore,
  getMode,
  setMode,
  isSemanticEnabled,
} from './search.svelte';

import type { SearchResult } from '@app-types/index';

const sampleResults: SearchResult[] = [
  { title: 'Note 1', path: 'notes/note1.md', snippet: 'This is <mark>test</mark> content', score: 1.5 },
  { title: 'Note 2', path: 'notes/note2.md', snippet: 'Another <mark>test</mark> result', score: 1.2 },
  { title: 'Note 3', path: 'notes/note3.md', snippet: 'Third <mark>test</mark> result', score: 0.8 },
];

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.clearAllTimers();
  vi.useFakeTimers();
  mockSearchNotes.mockReset();
  mockGetActiveWorkspace.mockReturnValue(null);
  mockOpenTab.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('search store', () => {
  describe('initial state', () => {
    it('starts with empty query', () => {
      expect(getQuery()).toBe('');
    });

    it('starts with no results', () => {
      expect(getResults()).toEqual([]);
    });

    it('starts not loading', () => {
      expect(isLoading()).toBe(false);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });

    it('starts with panel closed', () => {
      expect(getIsOpen()).toBe(false);
    });

    it('starts with no selection', () => {
      expect(getSelectedIndex()).toBe(-1);
    });
  });

  describe('openSearch / closeSearch', () => {
    it('opens the search panel', () => {
      openSearch();
      expect(getIsOpen()).toBe(true);
    });

    it('resets selection when opening', async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults });
      openSearch();
      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      selectDown();
      expect(getSelectedIndex()).toBeGreaterThanOrEqual(0);

      closeSearch();
      openSearch();
      expect(getSelectedIndex()).toBe(-1);
    });

    it('closes the search panel and clears state', () => {
      openSearch();
      setQuery('test');
      closeSearch();
      expect(getIsOpen()).toBe(false);
      expect(getQuery()).toBe('');
      expect(getResults()).toEqual([]);
      expect(getError()).toBeNull();
      expect(isLoading()).toBe(false);
      expect(getSelectedIndex()).toBe(-1);
    });
  });

  describe('setQuery with debounce', () => {
    it('sets the query immediately', () => {
      openSearch();
      setQuery('hello');
      expect(getQuery()).toBe('hello');
    });

    it('resets selection when query changes', async () => {
      openSearch();
      mockSearchNotes.mockResolvedValue({ results: sampleResults });

      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      selectDown(); // selectedIndex = 0
      expect(getSelectedIndex()).toBe(0);

      setQuery('test2');
      expect(getSelectedIndex()).toBe(-1); // Reset on new query
    });

    it('clears results when query is empty', () => {
      openSearch();
      setQuery('test');
      // Now clear it before debounce fires
      setQuery('');
      expect(getResults()).toEqual([]);
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
    });

    it('clears results when query is whitespace-only', () => {
      openSearch();
      setQuery('   ');
      expect(getResults()).toEqual([]);
      expect(isLoading()).toBe(false);
    });

    it('debounces API calls by 300ms', async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults });
      openSearch();

      setQuery('t');
      setQuery('te');
      setQuery('tes');
      setQuery('test');

      // Not called yet — debounce
      expect(mockSearchNotes).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(350);

      // Only one call for the final query value
      expect(mockSearchNotes).toHaveBeenCalledOnce();
      expect(mockSearchNotes).toHaveBeenCalledWith('test', undefined, 'lexical');
    });

    it('cancels previous debounce timer on new input', async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults });
      openSearch();

      setQuery('first');
      await vi.advanceTimersByTimeAsync(200); // 200ms — not yet
      setQuery('second');
      await vi.advanceTimersByTimeAsync(350); // 200+350 past first, 350 past second

      // Only the second query should have been sent
      expect(mockSearchNotes).toHaveBeenCalledOnce();
      expect(mockSearchNotes).toHaveBeenCalledWith('second', undefined, 'lexical');
    });

    it('sends workspace root when workspace is active', async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults });
      mockGetActiveWorkspace.mockReturnValue({ root_path: '/home/user/notes', name: 'My Notes' });
      openSearch();

      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      expect(mockSearchNotes).toHaveBeenCalledWith('test', '/home/user/notes', 'lexical');
    });

    it('handles empty results from API', async () => {
      mockSearchNotes.mockResolvedValue({ results: [] });
      openSearch();

      setQuery('nonexistent');
      await vi.advanceTimersByTimeAsync(350);

      expect(getResults()).toEqual([]);
      expect(getError()).toBeNull();
      expect(isLoading()).toBe(false);
    });
  });

  describe('error handling', () => {
    it('handles 400 error', async () => {
      const error = new Error('Bad Request') as Error & { status: number; body: { error: string } | null };
      error.status = 400;
      error.body = { error: 'Query parameter "q" is required' };
      mockSearchNotes.mockRejectedValue(error);
      openSearch();

      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      expect(getError()).toBe('Please enter a search query.');
      expect(getResults()).toEqual([]);
      expect(isLoading()).toBe(false);
    });

    it('handles 500 error with error body', async () => {
      const error = new Error('Internal Server Error') as Error & { status: number; body: { error: string } | null };
      error.status = 500;
      error.body = { error: 'Search index error' };
      mockSearchNotes.mockRejectedValue(error);
      openSearch();

      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      expect(getError()).toBe('Search index error');
      expect(getResults()).toEqual([]);
    });

    it('handles network error without status', async () => {
      mockSearchNotes.mockRejectedValue(new Error('Network error'));
      openSearch();

      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      expect(getError()).toBe('Network error');
      expect(getResults()).toEqual([]);
    });

    it('handles non-Error rejections', async () => {
      mockSearchNotes.mockRejectedValue('unknown error');
      openSearch();

      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      expect(getError()).toBe('Search failed.');
    });
  });

  describe('keyboard navigation', () => {
    beforeEach(async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults });
      openSearch();
      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);
    });

    describe('selectDown', () => {
      it('selects first item when nothing selected', () => {
        selectDown();
        expect(getSelectedIndex()).toBe(0);
      });

      it('moves down through the list', () => {
        selectDown(); // 0
        selectDown(); // 1
        selectDown(); // 2
        expect(getSelectedIndex()).toBe(2);
      });

      it('wraps around from bottom to top', () => {
        selectDown(); // 0
        selectDown(); // 1
        selectDown(); // 2
        selectDown(); // wraps to 0
        expect(getSelectedIndex()).toBe(0);
      });

      it('does nothing with empty results', async () => {
        mockSearchNotes.mockResolvedValue({ results: [] });
        closeSearch();
        resetStore();
        openSearch();
        setQuery('empty');
        await vi.advanceTimersByTimeAsync(350);

        selectDown();
        expect(getSelectedIndex()).toBe(-1);
      });
    });

    describe('selectUp', () => {
      it('selects last item when at beginning', () => {
        selectUp();
        expect(getSelectedIndex()).toBe(2);
      });

      it('moves up through the list', () => {
        selectDown(); // 0
        selectUp(); // wraps to 2 (last)
        expect(getSelectedIndex()).toBe(2);
      });

      it('moves from bottom toward top', () => {
        selectUp(); // 2 (last)
        selectUp(); // 1
        expect(getSelectedIndex()).toBe(1);
      });
    });

    describe('selectCurrent', () => {
      it('selects the currently highlighted result', () => {
        selectDown(); // 0
        selectCurrent();

        expect(mockOpenTab).toHaveBeenCalledWith('notes/note1.md', { preview: true });
        expect(getIsOpen()).toBe(false);
      });

      it('does nothing when nothing is selected', () => {
        selectCurrent(); // selectedIndex = -1
        expect(mockOpenTab).not.toHaveBeenCalled();
      });
    });
  });

  it('searches again while the server is still reading PDFs', async () => {
    mockSearchNotes.mockReset();
    mockSearchNotes.mockResolvedValueOnce({ results: [], reading_pdfs: true });
    mockSearchNotes.mockResolvedValueOnce({ results: sampleResults });
    openSearch();
    setQuery('test');
    await vi.advanceTimersByTimeAsync(300);
    expect(isReadingPdfs()).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(isReadingPdfs()).toBe(false);
    expect(getResults()).toEqual(sampleResults);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockSearchNotes).toHaveBeenCalledTimes(2);
  });

  it('stops searching again once the panel is closed', async () => {
    mockSearchNotes.mockReset();
    mockSearchNotes.mockResolvedValue({ results: [], reading_pdfs: true });
    openSearch();
    setQuery('test');
    await vi.advanceTimersByTimeAsync(300);
    closeSearch();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockSearchNotes).toHaveBeenCalledTimes(1);
  });

  describe('selectResult', () => {
    it('opens a PDF at the page or annotation that matched', () => {
      const pdf = { title: 'a.pdf', path: 'a.pdf', snippet: '', score: 1 };
      selectResult(pdf);
      expect(mockPdfDeepLink).not.toHaveBeenCalled();
      selectResult({ ...pdf, page: 4 });
      expect(mockPdfDeepLink).toHaveBeenLastCalledWith('a.pdf', { page: 4 });
      selectResult({ ...pdf, page: 4, anno: 'x1' });
      expect(mockPdfDeepLink).toHaveBeenLastCalledWith('a.pdf', { anno: 'x1' });
      expect(mockOpenTab).toHaveBeenCalledTimes(3);
    });

    it('navigates to the note and closes the panel', () => {
      const result: SearchResult = {
        title: 'Test Note',
        path: 'notes/test.md',
        snippet: 'Some content',
        score: 2.0,
      };

      openSearch();
      selectResult(result);

      expect(mockOpenTab).toHaveBeenCalledWith('notes/test.md', { preview: true });
      expect(getIsOpen()).toBe(false);
      expect(getQuery()).toBe('');
      expect(getResults()).toEqual([]);
    });
  });

  describe('resetStore', () => {
    it('resets all state to initial values', async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults });
      openSearch();
      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);
      selectDown();

      resetStore();

      expect(getQuery()).toBe('');
      expect(getResults()).toEqual([]);
      expect(isLoading()).toBe(false);
      expect(getError()).toBeNull();
      expect(getIsOpen()).toBe(false);
      expect(getSelectedIndex()).toBe(-1);
    });
  });

  describe('loading state', () => {
    it('sets loading to true while request is in flight', async () => {
      let resolvePromise!: (value: { results: SearchResult[] }) => void;
      mockSearchNotes.mockImplementation(
        () => new Promise<{ results: SearchResult[] }>((resolve) => { resolvePromise = resolve; }),
      );

      openSearch();
      setQuery('test');
      await vi.advanceTimersByTimeAsync(350);

      expect(isLoading()).toBe(true);

      resolvePromise({ results: sampleResults });
      // Allow microtask queue to flush
      await vi.advanceTimersByTimeAsync(0);

      expect(isLoading()).toBe(false);
    });
  });

  describe('§51 semantic mode', () => {
    it('defaults to hybrid mode', () => {
      expect(getMode()).toBe('hybrid');
    });

    it('reflects the workspace semantic_search_enabled setting', () => {
      mockGetActiveWorkspace.mockReturnValue({
        root_path: '/w',
        name: 'W',
        settings: { semantic_search_enabled: 'true' },
      });
      expect(isSemanticEnabled()).toBe(true);
      mockGetActiveWorkspace.mockReturnValue({ root_path: '/w', name: 'W', settings: {} });
      expect(isSemanticEnabled()).toBe(false);
    });

    it('sends the selected mode when semantic search is enabled', async () => {
      mockSearchNotes.mockResolvedValue({ results: sampleResults, mode: 'semantic' });
      mockGetActiveWorkspace.mockReturnValue({
        root_path: '/w',
        name: 'W',
        settings: { semantic_search_enabled: 'true' },
      });
      openSearch();
      setQuery('db tuning');
      await vi.advanceTimersByTimeAsync(350);
      expect(mockSearchNotes).toHaveBeenLastCalledWith('db tuning', '/w', 'hybrid');

      // Switching mode re-runs the query with the new mode.
      setMode('semantic');
      await vi.advanceTimersByTimeAsync(10);
      expect(mockSearchNotes).toHaveBeenLastCalledWith('db tuning', '/w', 'semantic');
    });

    it('forces lexical when semantic search is disabled, regardless of mode', async () => {
      mockSearchNotes.mockResolvedValue({ results: [] });
      mockGetActiveWorkspace.mockReturnValue({ root_path: '/w', name: 'W', settings: {} });
      setMode('semantic'); // selectable, but should be coerced on the wire
      openSearch();
      setQuery('anything');
      await vi.advanceTimersByTimeAsync(350);
      expect(mockSearchNotes).toHaveBeenLastCalledWith('anything', '/w', 'lexical');
    });
  });
});