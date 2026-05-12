import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ListTemplatesResponse, TemplateEntry } from '@app-types/index';

// Mock the API client
vi.mock('@api/client', () => ({
  listTemplates: vi.fn(() => Promise.resolve({
    notes: [],
    databases: [],
    folders: [],
  })),
  createTemplate: vi.fn(() => Promise.resolve({
    template: { name: 'Test Template', path: '.assets/templates/notes/Test Template.md', type: 'note' },
  })),
  deleteTemplate: vi.fn(() => Promise.resolve()),
}));

import {
  getTemplates,
  getNoteTemplates,
  getDatabaseTemplates,
  getFolderTemplates,
  getWorkspaceRoot,
  setWorkspaceRoot,
  isLoading,
  getError,
  fetchTemplates,
  createTemplateFromItem,
  removeTemplate,
  resetStore,
} from './templates.svelte';

import {
  listTemplates as apiListTemplates,
  createTemplate as apiCreateTemplate,
  deleteTemplate as apiDeleteTemplate,
} from '@api/client';

const mockListTemplates = vi.mocked(apiListTemplates);
const mockCreateTemplate = vi.mocked(apiCreateTemplate);
const mockDeleteTemplate = vi.mocked(apiDeleteTemplate);

const sampleNotes: TemplateEntry[] = [
  { name: 'Meeting Notes', path: '.assets/templates/notes/Meeting Notes.md', type: 'note' },
  { name: 'Daily Journal', path: '.assets/templates/notes/Daily Journal.md', type: 'note' },
];

const sampleDatabases: TemplateEntry[] = [
  { name: 'Project Tracker', path: '.assets/templates/databases/Project Tracker.hnotesdb', type: 'database' },
];

const sampleFolders: TemplateEntry[] = [
  { name: 'Project', path: '.assets/templates/folders/Project', type: 'folder' },
];

describe('templates store', () => {
  beforeEach(() => {
    resetStore();
    mockListTemplates.mockReset();
    mockCreateTemplate.mockReset();
    mockDeleteTemplate.mockReset();
  });

  describe('initial state', () => {
    it('returns empty templates by default', () => {
      expect(getTemplates()).toEqual({ notes: [], databases: [], folders: [] });
    });

    it('returns empty note templates by default', () => {
      expect(getNoteTemplates()).toEqual([]);
    });

    it('returns empty database templates by default', () => {
      expect(getDatabaseTemplates()).toEqual([]);
    });

    it('returns empty folder templates by default', () => {
      expect(getFolderTemplates()).toEqual([]);
    });

    it('returns empty workspace root by default', () => {
      expect(getWorkspaceRoot()).toBe('');
    });

    it('is not loading by default', () => {
      expect(isLoading()).toBe(false);
    });

    it('has no error by default', () => {
      expect(getError()).toBeNull();
    });
  });

  describe('setWorkspaceRoot', () => {
    it('sets the workspace root', () => {
      setWorkspaceRoot('/my/workspace');
      expect(getWorkspaceRoot()).toBe('/my/workspace');
    });

    it('resets workspace root in resetStore', () => {
      setWorkspaceRoot('/my/workspace');
      resetStore();
      expect(getWorkspaceRoot()).toBe('');
    });
  });

  describe('fetchTemplates', () => {
    it('fetches and stores templates', async () => {
      mockListTemplates.mockResolvedValueOnce({
        notes: sampleNotes,
        databases: sampleDatabases,
        folders: sampleFolders,
      });

      await fetchTemplates();

      expect(getNoteTemplates()).toEqual(sampleNotes);
      expect(getDatabaseTemplates()).toEqual(sampleDatabases);
      expect(getFolderTemplates()).toEqual(sampleFolders);
    });

    it('passes workspace root to API', async () => {
      setWorkspaceRoot('my-workspace');
      mockListTemplates.mockResolvedValueOnce({
        notes: [],
        databases: [],
        folders: [],
      });

      await fetchTemplates();

      expect(mockListTemplates).toHaveBeenCalledWith('my-workspace');
    });

    it('passes undefined when no workspace root', async () => {
      mockListTemplates.mockResolvedValueOnce({
        notes: [],
        databases: [],
        folders: [],
      });

      await fetchTemplates();

      expect(mockListTemplates).toHaveBeenCalledWith(undefined);
    });

    it('sets loading state during fetch', async () => {
      let resolve!: (value: ListTemplatesResponse) => void;
      mockListTemplates.mockImplementationOnce(
        () => new Promise<ListTemplatesResponse>((r) => { resolve = r; }),
      );

      const promise = fetchTemplates();
      expect(isLoading()).toBe(true);

      resolve({ notes: [], databases: [], folders: [] });
      await promise;
      expect(isLoading()).toBe(false);
    });

    it('handles API errors', async () => {
      mockListTemplates.mockRejectedValueOnce(new Error('Network error'));

      await fetchTemplates();

      expect(getError()).toBe('Network error');
      expect(getTemplates()).toEqual({ notes: [], databases: [], folders: [] });
    });

    it('handles non-Error failures', async () => {
      mockListTemplates.mockRejectedValueOnce('string error');

      await fetchTemplates();

      expect(getError()).toBe('Failed to load templates');
    });
  });

  describe('createTemplateFromItem', () => {
    it('creates a note template and refreshes the list', async () => {
      const template: TemplateEntry = {
        name: 'Meeting Notes',
        path: '.assets/templates/notes/Meeting Notes.md',
        type: 'note',
      };
      mockCreateTemplate.mockResolvedValueOnce({ template });
      mockListTemplates.mockResolvedValueOnce({
        notes: [template],
        databases: [],
        folders: [],
      });

      const result = await createTemplateFromItem('meetings.md', 'note');

      expect(result).toEqual(template);
      expect(mockCreateTemplate).toHaveBeenCalledWith('meetings.md', 'note', undefined);
    });

    it('passes workspace root to API', async () => {
      setWorkspaceRoot('my-workspace');
      const template: TemplateEntry = {
        name: 'Tracker',
        path: '.assets/templates/databases/Tracker.hnotesdb',
        type: 'database',
      };
      mockCreateTemplate.mockResolvedValueOnce({ template });
      mockListTemplates.mockResolvedValueOnce({
        notes: [],
        databases: [template],
        folders: [],
      });

      await createTemplateFromItem('tracker.hnotesdb', 'database');

      expect(mockCreateTemplate).toHaveBeenCalledWith('tracker.hnotesdb', 'database', 'my-workspace');
    });

    it('returns null on error', async () => {
      mockCreateTemplate.mockRejectedValueOnce(new Error('Source not found'));

      const result = await createTemplateFromItem('nonexistent.md', 'note');

      expect(result).toBeNull();
      expect(getError()).toBe('Source not found');
    });
  });

  describe('removeTemplate', () => {
    it('deletes a template and refreshes the list', async () => {
      mockDeleteTemplate.mockResolvedValueOnce(undefined);
      mockListTemplates.mockResolvedValueOnce({
        notes: [],
        databases: [],
        folders: [],
      });

      const result = await removeTemplate('.assets/templates/notes/Test.md');

      expect(result).toBe(true);
      expect(mockDeleteTemplate).toHaveBeenCalledWith('.assets/templates/notes/Test.md', undefined);
    });

    it('passes workspace root to API', async () => {
      setWorkspaceRoot('my-workspace');
      mockDeleteTemplate.mockResolvedValueOnce(undefined);
      mockListTemplates.mockResolvedValueOnce({
        notes: [],
        databases: [],
        folders: [],
      });

      await removeTemplate('.assets/templates/notes/Test.md');

      expect(mockDeleteTemplate).toHaveBeenCalledWith('.assets/templates/notes/Test.md', 'my-workspace');
    });

    it('returns false on error', async () => {
      mockDeleteTemplate.mockRejectedValueOnce(new Error('Not found'));

      const result = await removeTemplate('.assets/templates/notes/Nonexistent.md');

      expect(result).toBe(false);
      expect(getError()).toBe('Not found');
    });
  });
});