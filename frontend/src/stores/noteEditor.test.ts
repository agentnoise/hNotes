/**
 * Unit tests for the noteEditor store (Goals 4+5: auto-edit + auto-save).
 * Tests: hasUnsavedChanges, getEditorContent, getEditingPath,
 * getModified, isSaving, getSaveError, getSaveStatus, startEditing, stopEditing,
 * switchNote, setEditorContent, saveNote, forceOverwrite, reloadNote, flushAutoSave, resetStore
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { UpdateNoteResponse } from '@app-types/index';
import { ApiRequestError } from '@api/client';
import {
  hasUnsavedChanges,
  getEditorContent,
  getBodyContent,
  getEditingPath,
  getModified,
  getCurrentBanner,
  isSaving,
  getSaveError,
  getSaveStatus,
  startEditing,
  stopEditing,
  switchNote,
  setEditorContent,
  saveNote,
  forceOverwrite,
  reloadNote,
  flushAutoSave,
  getWorkspaceRoot,
  setWorkspaceRoot,
  resetStore,
} from '@stores/noteEditor.svelte';

// Mock the API client
vi.mock('@api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@api/client')>();
  return {
    updateNote: vi.fn(),
    getNote: vi.fn(),
    ApiRequestError: actual.ApiRequestError,
  };
});

import { updateNote, getNote } from '@api/client';

const mockedUpdateNote = vi.mocked(updateNote);
const mockedGetNote = vi.mocked(getNote);

describe('noteEditor store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetStore();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('initial state', () => {
    it('has no editing path by default', () => {
      expect(getEditingPath()).toBeNull();
    });

    it('has no unsaved changes by default', () => {
      expect(hasUnsavedChanges()).toBe(false);
    });

    it('has empty editor content by default', () => {
      expect(getEditorContent()).toBe('');
    });

    it('has null editing path by default', () => {
      expect(getEditingPath()).toBeNull();
    });

    it('has null modified timestamp by default', () => {
      expect(getModified()).toBeNull();
    });

    it('is not saving by default', () => {
      expect(isSaving()).toBe(false);
    });

    it('has no save error by default', () => {
      expect(getSaveError()).toBeNull();
    });

    it('has idle save status by default', () => {
      expect(getSaveStatus()).toBe('idle');
    });

    it('has null banner by default', () => {
      expect(getCurrentBanner()).toBeNull();
    });
  });

  describe('startEditing', () => {
    it('sets editing path and content', () => {
      startEditing('test/note.md', 'Hello world', 1234567890);
      expect(getEditingPath()).toBe('test/note.md');
      expect(getEditorContent()).toBe('Hello world');
      expect(getModified()).toBe(1234567890);
    });

    it('clears unsaved changes and save error', () => {
      startEditing('old/note.md', 'Old content', 1000);
      setEditorContent('Modified content');
      startEditing('new/note.md', 'New content', 2000);
      expect(hasUnsavedChanges()).toBe(false);
      expect(getSaveError()).toBeNull();
    });

    it('sets save status to idle', () => {
      startEditing('test/note.md', 'Hello', 1000);
      expect(getSaveStatus()).toBe('idle');
    });

    it('cancels pending auto-save from previous note', () => {
      startEditing('old/note.md', 'Old', 1000);
      setEditorContent('Modified');
      // Auto-save timer should be pending
      startEditing('new/note.md', 'New', 2000);
      // Advance timer — old auto-save should NOT fire
      vi.advanceTimersByTime(1500);
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });

    it('parses banner from frontmatter on startEditing', () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/header.jpg');
    });

    it('sets null banner when no frontmatter in content', () => {
      startEditing('test/note.md', '# No frontmatter note', 1000);
      expect(getCurrentBanner()).toBeNull();
    });

    it('sets null banner when frontmatter has no banner field', () => {
      startEditing('test/note.md', '---\ntitle: My Note\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBeNull();
    });
  });

  describe('switchNote', () => {
    it('immediately clears editingPath (synchronous)', () => {
      startEditing('test/note.md', 'Hello', 1000);
      expect(getEditingPath()).toBe('test/note.md');
      switchNote();
      // editingPath should be null IMMEDIATELY (no await needed)
      expect(getEditingPath()).toBeNull();
      expect(getEditorContent()).toBe('');
      expect(getModified()).toBeNull();
    });

    it('cancels pending auto-save', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      await switchNote();
      // switchNote flushes old note's content once
      expect(mockedUpdateNote).toHaveBeenCalledTimes(1);
      // Advance timer — old auto-save should NOT fire a second save
      vi.advanceTimersByTime(1500);
      expect(mockedUpdateNote).toHaveBeenCalledTimes(1);
    });

    it('flushes unsaved changes for old note after clearing state', async () => {
      startEditing('old/note.md', 'Old content', 1000);
      setEditorContent('Modified old content');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'old/note.md', modified: 1001 });
      await switchNote();
      // Should have flushed old note's content
      expect(mockedUpdateNote).toHaveBeenCalledWith('old/note.md', {
        content: 'Modified old content',
        expected_modified: 1000,
      }, undefined);
      // editingPath should still be null
      expect(getEditingPath()).toBeNull();
    });

    it('no flush when no unsaved changes', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      await switchNote();
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });

    it('conflict-on-switch bug: editingPath is null before new note loads', () => {
      startEditing('note1.md', 'Content 1', 1000);
      setEditorContent('Modified');
      // Switch — editingPath should be null IMMEDIATELY
      switchNote();
      expect(getEditingPath()).toBeNull();
      // Simulate a new note loading (startEditing called after load completes)
      startEditing('note2.md', 'Content 2', 2000);
      expect(getEditingPath()).toBe('note2.md');
      expect(getEditorContent()).toBe('Content 2');
      expect(getModified()).toBe(2000);
    });

    it('no flush when editingPath was already null', async () => {
      expect(getEditingPath()).toBeNull();
      await switchNote();
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });
  });

  describe('stopEditing', () => {
    it('clears all editor state', async () => {
      startEditing('test/note.md', 'Hello', 1234567890);
      await stopEditing();
      expect(getEditingPath()).toBeNull();
      expect(getEditorContent()).toBe('');
      expect(getModified()).toBeNull();
      expect(hasUnsavedChanges()).toBe(false);
    });

    it('flushes unsaved changes before exiting', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      await stopEditing();
      expect(mockedUpdateNote).toHaveBeenCalledWith('test/note.md', {
        content: 'Modified',
        expected_modified: 1000,
      }, undefined);
    });

    it('clears editingPath to prevent stale PUT URL (Bug 8)', async () => {
      startEditing('lol/Love.md', 'Love content', 1234567890);
      expect(getEditingPath()).toBe('lol/Love.md');
      await stopEditing();
      expect(getEditingPath()).toBeNull();
      expect(getEditorContent()).toBe('');
      expect(getModified()).toBeNull();
    });

    it('prevents deleted note content from leaking (Bug 9)', async () => {
      startEditing('old/note.md', 'Old content', 1234567890);
      await stopEditing();
      expect(getEditingPath()).toBeNull();
      expect(getEditorContent()).toBe('');
    });
  });

  describe('setEditorContent', () => {
    it('updates editor content and marks as unsaved', () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      expect(getEditorContent()).toBe('Modified');
      expect(hasUnsavedChanges()).toBe(true);
      expect(getSaveStatus()).toBe('unsaved');
    });

    it('triggers auto-save after debounce delay', () => {
      startEditing('test/note.md', 'Hello', 1000);
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      setEditorContent('Modified');
      expect(mockedUpdateNote).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(mockedUpdateNote).toHaveBeenCalledWith('test/note.md', {
        content: 'Modified',
        expected_modified: 1000,
      }, undefined);
    });

    it('resets auto-save timer on each change', () => {
      startEditing('test/note.md', 'Hello', 1000);
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      setEditorContent('Modified 1');
      vi.advanceTimersByTime(500);
      setEditorContent('Modified 2');
      vi.advanceTimersByTime(500);
      expect(mockedUpdateNote).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(mockedUpdateNote).toHaveBeenCalledWith('test/note.md', {
        content: 'Modified 2',
        expected_modified: 1000,
      }, undefined);
    });

    it('clears save error on new content change', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockRejectedValueOnce(new Error('Save failed'));
      await saveNote();
      expect(getSaveError()).toBeTruthy();
      setEditorContent('Modified again');
      expect(getSaveError()).toBeNull();
    });
  });

  // ============================================================
  // Rewrite-on-open: no save when content matches what is on disk
  // ============================================================

  describe('no-op updates do not save', () => {
    it('does not save when the editor re-emits the loaded content on open', () => {
      // TipTap's trailing-node plugin appends an empty paragraph on the first
      // transaction for notes that end in a table or list. That fires an
      // update whose markdown is identical to the loaded body.
      startEditing('test/note.md', '---\ntags: [a]\n---\n| a |\n| - |\n| 1 |', 1000);
      setEditorContent('| a |\n| - |\n| 1 |', true);
      expect(hasUnsavedChanges()).toBe(false);
      expect(getSaveStatus()).toBe('idle');
      vi.advanceTimersByTime(5000);
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });

    it('cancels a pending save when an edit is undone back to the saved content', () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Hello world');
      expect(getSaveStatus()).toBe('unsaved');
      setEditorContent('Hello');
      expect(hasUnsavedChanges()).toBe(false);
      expect(getSaveStatus()).toBe('saved');
      vi.advanceTimersByTime(5000);
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });

    it('compares against the last saved content, not the originally loaded one', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      setEditorContent('Hello world');
      await saveNote();
      expect(mockedUpdateNote).toHaveBeenCalledTimes(1);
      // Same content as just saved: nothing to do.
      setEditorContent('Hello world');
      expect(hasUnsavedChanges()).toBe(false);
      // Back to the originally loaded text is a real change now.
      setEditorContent('Hello');
      expect(hasUnsavedChanges()).toBe(true);
    });

    it('compares against reloaded content after a reload', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      mockedGetNote.mockResolvedValueOnce({ path: 'test/note.md', content: 'From disk', modified: 2000 } as never);
      await reloadNote();
      setEditorContent('From disk');
      expect(hasUnsavedChanges()).toBe(false);
      vi.advanceTimersByTime(5000);
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });

    it('still saves when content returns to the saved text while a save is in flight', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      let resolveSave!: (v: UpdateNoteResponse) => void;
      mockedUpdateNote.mockReturnValueOnce(new Promise((r) => { resolveSave = r; }));
      setEditorContent('Hello world');
      const inFlight = saveNote();
      // The disk is about to hold "Hello world", so "Hello" must be saved after.
      setEditorContent('Hello');
      expect(hasUnsavedChanges()).toBe(true);
      resolveSave({ path: 'test/note.md', modified: 1001 });
      await inFlight;
      expect(getEditorContent()).toBe('Hello');
    });
  });

  // ============================================================
  // Banner (Goal 18b)
  // ============================================================

  describe('banner from frontmatter editing', () => {
    it('updates banner when frontmatter is added via setEditorContent', () => {
      startEditing('test/note.md', '# No frontmatter', 1000);
      expect(getCurrentBanner()).toBeNull();
      setEditorContent('---\nbanner: images/new-banner.jpg\n---\n# Note');
      expect(getCurrentBanner()).toBe('images/new-banner.jpg');
    });

    it('updates banner when banner path is changed in frontmatter', () => {
      startEditing('test/note.md', '---\nbanner: images/old.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/old.jpg');
      setEditorContent('---\nbanner: images/new.jpg\n---\n# Note');
      expect(getCurrentBanner()).toBe('images/new.jpg');
    });

    it('clears banner when frontmatter banner is removed', () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/header.jpg');
      setEditorContent('# Note without banner');
      expect(getCurrentBanner()).toBeNull();
    });

    it('clears banner when frontmatter is removed entirely', () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      setEditorContent('# Just a note');
      expect(getCurrentBanner()).toBeNull();
    });

    it('clears banner when switching notes via switchNote', async () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/header.jpg');
      await switchNote();
      expect(getCurrentBanner()).toBeNull();
    });

    it('clears banner when switching notes with unsaved changes', async () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      await switchNote();
      expect(getCurrentBanner()).toBeNull();
    });

    it('clears banner on stopEditing', async () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/header.jpg');
      await stopEditing();
      expect(getCurrentBanner()).toBeNull();
    });

    it('resets banner on resetStore', () => {
      startEditing('test/note.md', '---\nbanner: images/header.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/header.jpg');
      resetStore();
      expect(getCurrentBanner()).toBeNull();
    });
  });

  describe('frontmatter stripping and reassembly', () => {
    it('strips frontmatter when starting editing, getBodyContent returns body only', () => {
      startEditing('test/note.md', '---\nbanner: x.jpg\n---\n# Note\nBody', 1000);
      expect(getEditorContent()).toBe('---\nbanner: x.jpg\n---\n# Note\nBody');
      expect(getBodyContent()).toBe('# Note\nBody');
    });

    it('returns full content as body when no frontmatter', () => {
      startEditing('test/note.md', '# No frontmatter\nBody', 1000);
      expect(getBodyContent()).toBe('# No frontmatter\nBody');
    });

    it('re-prepends stored frontmatter when setEditorContent called with fromEditor=true', () => {
      startEditing('test/note.md', '---\nbanner: x.jpg\n---\n# Note\nBody', 1000);
      // TipTap sends body-only content (no frontmatter)
      setEditorContent('# Modified Note\nNew body', true);
      // editorContent should have frontmatter re-prepended
      expect(getEditorContent()).toBe('---\nbanner: x.jpg\n---\n# Modified Note\nNew body');
      expect(getCurrentBanner()).toBe('x.jpg');
    });

    it('does not prepend frontmatter when fromEditor=false', () => {
      startEditing('test/note.md', '---\nbanner: x.jpg\n---\n# Note\nBody', 1000);
      // Direct content update (e.g., from setBannerPath) includes frontmatter already
      setEditorContent('---\nbanner: new.jpg\n---\n# Note\nBody');
      expect(getEditorContent()).toBe('---\nbanner: new.jpg\n---\n# Note\nBody');
      expect(getCurrentBanner()).toBe('new.jpg');
    });

    it('handles fromEditor=true when no frontmatter was stored', () => {
      startEditing('test/note.md', '# No frontmatter\nBody', 1000);
      setEditorContent('# Modified\nNew body', true);
      // No frontmatter to prepend — content should be as-is
      expect(getEditorContent()).toBe('# Modified\nNew body');
    });

    it('clears storedFrontmatter on switchNote', async () => {
      startEditing('test/note.md', '---\nbanner: x.jpg\n---\n# Note', 1000);
      expect(getBodyContent()).toBe('# Note');
      await switchNote();
      // After switchNote, getEditorContent is '' — getBodyContent should be ''
      expect(getBodyContent()).toBe('');
    });

    it('clears storedFrontmatter on stopEditing', async () => {
      startEditing('test/note.md', '---\nbanner: x.jpg\n---\n# Note', 1000);
      expect(getBodyContent()).toBe('# Note');
      await stopEditing();
      expect(getBodyContent()).toBe('');
    });

    it('clears storedFrontmatter on resetStore', () => {
      startEditing('test/note.md', '---\nbanner: x.jpg\n---\n# Note', 1000);
      resetStore();
      expect(getBodyContent()).toBe('');
    });
  });

  describe('saveNote', () => {
    it('saves note with OCC timestamp', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      const result = await saveNote();
      expect(result).toBe(true);
      expect(mockedUpdateNote).toHaveBeenCalledWith('test/note.md', {
        content: 'Modified',
        expected_modified: 1000,
      }, undefined);
      expect(getModified()).toBe(1001);
      expect(hasUnsavedChanges()).toBe(false);
      expect(getSaveStatus()).toBe('saved');
    });

    it('saves note without OCC timestamp if modified is null', async () => {
      startEditing('test/note.md', 'Hello', null);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      await saveNote();
      expect(mockedUpdateNote).toHaveBeenCalledWith('test/note.md', {
        content: 'Modified',
      }, undefined);
    });

    it('handles 409 conflict', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      const conflictError = new ApiRequestError(409, { error: 'Conflict' });
      mockedUpdateNote.mockRejectedValueOnce(conflictError);
      const result = await saveNote();
      expect(result).toBe(false);
      expect(getSaveStatus()).toBe('conflict');
      expect(getSaveError()).toContain('Conflict');
    });

    it('handles non-409 errors', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      const serverError = new Error('Internal Server Error');
      (serverError as { status?: number }).status = 500;
      mockedUpdateNote.mockRejectedValueOnce(serverError);
      const result = await saveNote();
      expect(result).toBe(false);
      expect(getSaveStatus()).toBe('unsaved');
      expect(getSaveError()).toContain('500');
    });

    it('serializes saves — only one in flight at a time', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      let resolveSave: (value: UpdateNoteResponse) => void;
      const savePromise: Promise<UpdateNoteResponse> = new Promise((resolve) => { resolveSave = resolve; });
      mockedUpdateNote.mockReturnValueOnce(savePromise);
      const save1 = saveNote();
      const result2 = await saveNote();
      expect(result2).toBe(false);
      resolveSave!({ path: 'test/note.md', modified: 1001 });
      await save1;
    });

    it('returns false if no editing path', async () => {
      const result = await saveNote();
      expect(result).toBe(false);
    });

    it('M1 fix: ignores stale save result if note has switched', async () => {
      startEditing('old/note.md', 'Old', 1000);
      setEditorContent('Modified');
      let resolveSave: (value: UpdateNoteResponse) => void;
      const savePromise: Promise<UpdateNoteResponse> = new Promise((resolve) => { resolveSave = resolve; });
      mockedUpdateNote.mockReturnValueOnce(savePromise);
      const save1 = saveNote();
      // Switch away from old note (clears editingPath)
      switchNote();
      // Start editing new note
      startEditing('new/note.md', 'New', 2000);
      // Now resolve the old save
      resolveSave!({ path: 'old/note.md', modified: 1001 });
      await save1;
      // M1 fix: modified should be 2000 (new note), not 1001 (stale save)
      expect(getModified()).toBe(2000);
      expect(getEditingPath()).toBe('new/note.md');
    });

    it('M1 fix: ignores stale error if note has switched', async () => {
      startEditing('old/note.md', 'Old', 1000);
      setEditorContent('Modified');
      let resolveSave: (value: UpdateNoteResponse) => void;
      const savePromise: Promise<UpdateNoteResponse> = new Promise((resolve) => { resolveSave = resolve; });
      mockedUpdateNote.mockReturnValueOnce(savePromise);
      const save1 = saveNote();
      // Switch away from old note
      switchNote();
      startEditing('new/note.md', 'New', 2000);
      // Reject the old save with 409
      const conflictError = new ApiRequestError(409, { error: 'Conflict' });
      resolveSave!(Promise.reject(conflictError) as unknown as UpdateNoteResponse);
      try { await save1; } catch { /* expected */ }
      // M1 fix: save error should be null (new note, no error)
      expect(getSaveError()).toBeNull();
      expect(getSaveStatus()).toBe('idle');
    });
  });

  describe('forceOverwrite', () => {
    it('saves without OCC timestamp on 409 conflict', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      const conflictError = new ApiRequestError(409, { error: 'Conflict' });
      mockedUpdateNote.mockRejectedValueOnce(conflictError);
      await saveNote();
      expect(getSaveStatus()).toBe('conflict');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1002 });
      const result = await forceOverwrite();
      expect(result).toBe(true);
      expect(mockedUpdateNote).toHaveBeenLastCalledWith('test/note.md', {
        content: 'Modified',
      }, undefined);
      expect(getSaveStatus()).toBe('saved');
    });
  });

  describe('reloadNote', () => {
    it('C3 fix: does not create false unsaved state after reload', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified locally');
      const conflictError = new ApiRequestError(409, { error: 'Conflict' });
      mockedUpdateNote.mockRejectedValueOnce(conflictError);
      await saveNote();
      expect(getSaveStatus()).toBe('conflict');
      mockedGetNote.mockResolvedValueOnce({ content: 'Server content', modified: 1002, banner: null });
      const result = await reloadNote();
      expect(result).toBe('Server content');
      expect(hasUnsavedChanges()).toBe(false);
      expect(getSaveStatus()).toBe('saved');
      expect(getEditorContent()).toBe('Server content');
    });

    it('returns null if no editing path', async () => {
      const result = await reloadNote();
      expect(result).toBeNull();
    });

    it('handles API error', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      mockedGetNote.mockRejectedValueOnce(new Error('Network error'));
      const result = await reloadNote();
      expect(result).toBeNull();
      expect(getSaveError()).toBe('Failed to reload note');
    });

    it('updates banner from reloaded content', async () => {
      startEditing('test/note.md', '---\nbanner: images/old.jpg\n---\n# Note', 1000);
      expect(getCurrentBanner()).toBe('images/old.jpg');
      mockedGetNote.mockResolvedValueOnce({ content: '---\nbanner: images/new.jpg\n---\n# Note', modified: 1002, banner: 'images/new.jpg' });
      const result = await reloadNote();
      expect(result).toBe('---\nbanner: images/new.jpg\n---\n# Note');
      // The banner should be parsed from the content, not from the API header
      expect(getCurrentBanner()).toBe('images/new.jpg');
    });
  });

  describe('flushAutoSave', () => {
    it('cancels debounce timer and saves immediately', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'test/note.md', modified: 1001 });
      await flushAutoSave();
      expect(mockedUpdateNote).toHaveBeenCalledWith('test/note.md', {
        content: 'Modified',
        expected_modified: 1000,
      }, undefined);
    });

    it('does nothing if no pending auto-save and no unsaved changes', async () => {
      startEditing('test/note.md', 'Hello', 1000);
      await flushAutoSave();
      expect(mockedUpdateNote).not.toHaveBeenCalled();
    });
  });

  describe('Bug 8/9: stopEditing clears stale state on note switch', () => {
    it('startEditing after stopEditing uses fresh state (no stale OCC)', async () => {
      startEditing('lol/Love.md', 'Love content', 1234567890);
      setEditorContent('Modified love');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'lol/Love.md', modified: 1234567891 });
      await stopEditing();
      startEditing('New Folder/Untitled.md', 'New content', 9999999);
      expect(getEditingPath()).toBe('New Folder/Untitled.md');
      expect(getModified()).toBe(9999999);
      mockedUpdateNote.mockResolvedValueOnce({ path: 'New Folder/Untitled.md', modified: 10000000 });
      setEditorContent('Updated new content');
      await saveNote();
      expect(mockedUpdateNote).toHaveBeenCalledWith('New Folder/Untitled.md', {
        content: 'Updated new content',
        expected_modified: 9999999,
      }, undefined);
    });
  });

  describe('resetStore', () => {
    it('resets all state to defaults', () => {
      startEditing('test/note.md', '---\nbanner: images/h.jpg\n---\n# Note', 1000);
      setEditorContent('Modified');
      resetStore();
      expect(getEditingPath()).toBeNull();
      expect(getEditorContent()).toBe('');
      expect(getEditingPath()).toBeNull();
      expect(getModified()).toBeNull();
      expect(getCurrentBanner()).toBeNull();
      expect(hasUnsavedChanges()).toBe(false);
      expect(getSaveStatus()).toBe('idle');
    });
  });

  // ============================================================
  // Workspace root (Goal 16c)
  // ============================================================

  describe('workspace root', () => {
    it('starts with empty workspace root', () => {
      expect(getWorkspaceRoot()).toBe('');
    });

    it('setWorkspaceRoot updates the workspace root', () => {
      setWorkspaceRoot('workspace-a');
      expect(getWorkspaceRoot()).toBe('workspace-a');
    });

    it('resetStore clears workspace root', () => {
      setWorkspaceRoot('workspace-a');
      resetStore();
      expect(getWorkspaceRoot()).toBe('');
    });

    // P2-040: Tests verifying saveNote/forceOverwrite/reloadNote pass workspaceRoot to API

    it('saveNote passes workspace root to updateNote', async () => {
      setWorkspaceRoot('workspace-a');
      startEditing('notes/test.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'workspace-a/notes/test.md', modified: 1001 });
      await saveNote();
      expect(mockedUpdateNote).toHaveBeenCalledWith('notes/test.md', expect.objectContaining({
        content: 'Modified',
        expected_modified: 1000,
      }), 'workspace-a');
    });

    it('saveNote passes undefined when workspace root is empty', async () => {
      startEditing('notes/test.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'notes/test.md', modified: 1001 });
      await saveNote();
      expect(mockedUpdateNote).toHaveBeenCalledWith('notes/test.md', expect.objectContaining({
        content: 'Modified',
        expected_modified: 1000,
      }), undefined);
    });

    it('forceOverwrite passes workspace root to updateNote', async () => {
      setWorkspaceRoot('workspace-b');
      startEditing('notes/test.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'workspace-b/notes/test.md', modified: 1002 });
      const result = await forceOverwrite();
      expect(result).toBe(true);
      expect(mockedUpdateNote).toHaveBeenCalledWith('notes/test.md', expect.objectContaining({
        content: 'Modified',
      }), 'workspace-b');
    });

    it('forceOverwrite passes undefined when workspace root is empty', async () => {
      startEditing('notes/test.md', 'Hello', 1000);
      setEditorContent('Modified');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'notes/test.md', modified: 1002 });
      await forceOverwrite();
      expect(mockedUpdateNote).toHaveBeenCalledWith('notes/test.md', expect.objectContaining({
        content: 'Modified',
      }), undefined);
    });

    it('reloadNote passes workspace root to getNote', async () => {
      setWorkspaceRoot('workspace-c');
      startEditing('notes/test.md', 'Hello', 1000);
      mockedGetNote.mockResolvedValueOnce({ content: 'Server content', modified: 1002, banner: null });
      const result = await reloadNote();
      expect(result).toBe('Server content');
      expect(mockedGetNote).toHaveBeenCalledWith('notes/test.md', 'workspace-c');
    });

    it('reloadNote passes undefined when workspace root is empty', async () => {
      startEditing('notes/test.md', 'Hello', 1000);
      mockedGetNote.mockResolvedValueOnce({ content: 'Server content', modified: 1002, banner: null });
      await reloadNote();
      expect(mockedGetNote).toHaveBeenCalledWith('notes/test.md', undefined);
    });

    // P1-038: switchNote uses captured workspace root, not current one

    it('switchNote flushes unsaved changes using captured workspace root (P1-038)', async () => {
      setWorkspaceRoot('workspace-old');
      startEditing('notes/meeting.md', 'Meeting notes', 1000);
      setEditorContent('Modified meeting');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'workspace-old/notes/meeting.md', modified: 1001 });
      // Simulate workspace switch: root changes BEFORE clearSelection triggers switchNote
      setWorkspaceRoot('workspace-new');
      await switchNote();
      // The flush should use 'workspace-old' (captured), NOT 'workspace-new' (current)
      expect(mockedUpdateNote).toHaveBeenCalledWith('notes/meeting.md', expect.objectContaining({
        content: 'Modified meeting',
        expected_modified: 1000,
      }), 'workspace-old');
    });

    it('stopEditing flushes unsaved changes using captured workspace root (P1-038)', async () => {
      setWorkspaceRoot('workspace-old');
      startEditing('notes/meeting.md', 'Meeting notes', 1000);
      setEditorContent('Modified meeting');
      mockedUpdateNote.mockResolvedValueOnce({ path: 'workspace-old/notes/meeting.md', modified: 1001 });
      // Simulate workspace switch: root changes BEFORE stopEditing is called
      setWorkspaceRoot('workspace-new');
      await stopEditing();
      // The flush should use 'workspace-old' (captured at start of stopEditing), NOT 'workspace-new'
      expect(mockedUpdateNote).toHaveBeenCalledWith('notes/meeting.md', expect.objectContaining({
        content: 'Modified meeting',
        expected_modified: 1000,
      }), 'workspace-old');
    });
  });
});
