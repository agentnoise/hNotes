import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@api/ai', () => ({
  getAiConfig: vi.fn(),
  updateAiConfig: vi.fn(),
  listModels: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  listConversations: vi.fn(),
  streamChat: vi.fn(),
  complete: vi.fn(),
}));

import {
  getConversations,
  getActiveConversationId,
  getMessages,
  getIsStreaming,
  getStreamingContent,
  getContextNotes,
  getError,
  loadConversations,
  createNewConversation,
  selectConversation,
  deleteConversationById,
  addContextNote,
  removeContextNote,
  clearContextNotes,
  cancelStreaming,
  clearError,
  resetStore,
} from './aiChat.svelte';
import {
  listConversations as apiListConversations,
  createConversation as apiCreateConversation,
  getConversation as apiGetConversation,
  deleteConversation as apiDeleteConversation,
} from '@api/ai';
import type { Conversation, ConversationSummary } from '@app-types/index';

const mockListConversations = vi.mocked(apiListConversations);
const mockCreateConversation = vi.mocked(apiCreateConversation);
const mockGetConversation = vi.mocked(apiGetConversation);
const mockDeleteConversation = vi.mocked(apiDeleteConversation);

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
});

describe('aiChat store', () => {
  describe('initial state', () => {
    it('starts with empty conversations', () => {
      expect(getConversations()).toEqual([]);
    });

    it('starts with no active conversation', () => {
      expect(getActiveConversationId()).toBeNull();
    });

    it('starts with no messages', () => {
      expect(getMessages()).toEqual([]);
    });

    it('starts not streaming', () => {
      expect(getIsStreaming()).toBe(false);
    });

    it('starts with empty streaming content', () => {
      expect(getStreamingContent()).toBe('');
    });

    it('starts with no context notes', () => {
      expect(getContextNotes()).toEqual([]);
    });

    it('starts with no error', () => {
      expect(getError()).toBeNull();
    });
  });

  describe('loadConversations', () => {
    it('loads conversations from API', async () => {
      const convs: ConversationSummary[] = [
        { id: '1', title: 'Chat 1', model: 'llama3.2', created_at: 1000, updated_at: 2000 },
        { id: '2', title: 'Chat 2', model: 'mistral', created_at: 3000, updated_at: 4000 },
      ];
      mockListConversations.mockResolvedValue(convs);

      await loadConversations();

      expect(getConversations()).toEqual(convs);
      expect(getError()).toBeNull();
    });

    it('sets error on failure', async () => {
      mockListConversations.mockRejectedValue(new Error('Failed to load'));

      await loadConversations();

      expect(getError()).toBe('Failed to load');
    });
  });

  describe('createNewConversation', () => {
    it('creates a conversation and switches to it', async () => {
      const conv: Conversation = {
        id: 'abc',
        title: null,
        model: 'llama3.2',
        created_at: 1000,
        updated_at: 1000,
        messages: [],
      };
      mockCreateConversation.mockResolvedValue(conv);
      mockListConversations.mockResolvedValue([]);

      const id = await createNewConversation('llama3.2');

      expect(id).toBe('abc');
      expect(getActiveConversationId()).toBe('abc');
      expect(getMessages()).toEqual([]);
    });

    it('sets error on failure', async () => {
      mockCreateConversation.mockRejectedValue(new Error('Create failed'));

      const id = await createNewConversation('llama3.2');

      expect(id).toBeNull();
      expect(getError()).toBe('Create failed');
    });
  });

  describe('selectConversation', () => {
    it('loads conversation messages', async () => {
      const conv: Conversation = {
        id: '1',
        title: 'Test',
        model: 'llama3.2',
        created_at: 1000,
        updated_at: 2000,
        messages: [
          { role: 'user', content: 'Hello' },
          { role: 'assistant', content: 'Hi there!' },
        ],
      };
      mockGetConversation.mockResolvedValue(conv);

      await selectConversation('1');

      expect(getActiveConversationId()).toBe('1');
      expect(getMessages()).toEqual(conv.messages);
    });

    it('sets error on failure', async () => {
      mockGetConversation.mockRejectedValue(new Error('Not found'));

      await selectConversation('1');

      expect(getError()).toBe('Not found');
      expect(getMessages()).toEqual([]);
    });
  });

  describe('deleteConversationById', () => {
    it('deletes conversation and refreshes list', async () => {
      mockDeleteConversation.mockResolvedValue(undefined);
      mockListConversations.mockResolvedValue([]);

      const result = await deleteConversationById('1');

      expect(result).toBe(true);
    });

    it('clears active conversation if deleted', async () => {
      const conv: Conversation = {
        id: '1',
        title: 'Test',
        model: 'llama3.2',
        created_at: 1000,
        updated_at: 2000,
        messages: [],
      };
      mockCreateConversation.mockResolvedValue(conv);
      mockListConversations.mockResolvedValue([]);
      mockGetConversation.mockResolvedValue(conv);

      await createNewConversation('llama3.2');
      expect(getActiveConversationId()).toBe('1');

      mockDeleteConversation.mockResolvedValue(undefined);
      await deleteConversationById('1');

      expect(getActiveConversationId()).toBeNull();
      expect(getMessages()).toEqual([]);
    });

    it('sets error on failure', async () => {
      mockDeleteConversation.mockRejectedValue(new Error('Delete failed'));

      const result = await deleteConversationById('1');

      expect(result).toBe(false);
      expect(getError()).toBe('Delete failed');
    });
  });

  describe('contextNotes', () => {
    it('addContextNote adds a note path', () => {
      addContextNote('notes/test.md');
      expect(getContextNotes()).toEqual(['notes/test.md']);
    });

    it('does not add duplicate context notes', () => {
      addContextNote('notes/test.md');
      addContextNote('notes/test.md');
      expect(getContextNotes()).toEqual(['notes/test.md']);
    });

    it('removeContextNote removes a note path', () => {
      addContextNote('notes/a.md');
      addContextNote('notes/b.md');
      removeContextNote('notes/a.md');
      expect(getContextNotes()).toEqual(['notes/b.md']);
    });

    it('clearContextNotes clears all context notes', () => {
      addContextNote('notes/a.md');
      addContextNote('notes/b.md');
      clearContextNotes();
      expect(getContextNotes()).toEqual([]);
    });
  });

  describe('cancelStreaming', () => {
    it('resets streaming state', () => {
      cancelStreaming();
      expect(getIsStreaming()).toBe(false);
      expect(getStreamingContent()).toBe('');
    });
  });

  describe('clearError', () => {
    it('clears error state', async () => {
      mockListConversations.mockRejectedValue(new Error('Test error'));
      await loadConversations();
      expect(getError()).toBe('Test error');

      clearError();
      expect(getError()).toBeNull();
    });
  });

  describe('resetStore', () => {
    it('resets all state to defaults', () => {
      addContextNote('notes/test.md');

      resetStore();

      expect(getConversations()).toEqual([]);
      expect(getActiveConversationId()).toBeNull();
      expect(getMessages()).toEqual([]);
      expect(getIsStreaming()).toBe(false);
      expect(getStreamingContent()).toBe('');
      expect(getContextNotes()).toEqual([]);
      expect(getError()).toBeNull();
    });
  });
});