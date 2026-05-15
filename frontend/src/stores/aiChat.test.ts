import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@api/ai', () => ({
  getAiConfig: vi.fn(),
  updateAiConfig: vi.fn(),
  listModels: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  listConversations: vi.fn(),
  updateConversation: vi.fn(),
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
  sendMessage,
} from './aiChat.svelte';
import {
  listConversations as apiListConversations,
  createConversation as apiCreateConversation,
  getConversation as apiGetConversation,
  deleteConversation as apiDeleteConversation,
  streamChat as apiStreamChat,
  updateConversation as apiUpdateConversation,
} from '@api/ai';
import type { Conversation, ConversationSummary, ChatChunk } from '@app-types/index';

const mockListConversations = vi.mocked(apiListConversations);
const mockCreateConversation = vi.mocked(apiCreateConversation);
const mockGetConversation = vi.mocked(apiGetConversation);
const mockDeleteConversation = vi.mocked(apiDeleteConversation);
const mockStreamChat = vi.mocked(apiStreamChat);
const mockUpdateConversation = vi.mocked(apiUpdateConversation);

function makeStream(chunks: ChatChunk[]): { chunks: AsyncIterable<ChatChunk>; abort: () => void } {
  return {
    chunks: (async function* () {
      for (const c of chunks) yield c;
    })(),
    abort: vi.fn(),
  };
}

async function setupActiveConversation(model = 'llama3.2'): Promise<void> {
  const conv: Conversation = {
    id: 'test-conv',
    title: null,
    model,
    created_at: 1000,
    updated_at: 1000,
    messages: [],
  };
  mockCreateConversation.mockResolvedValue(conv);
  mockListConversations.mockResolvedValue([
    { id: 'test-conv', title: null, model, created_at: 1000, updated_at: 1000 },
  ]);
  await createNewConversation(model);
}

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

  describe('sendMessage', () => {
    beforeEach(async () => {
      mockUpdateConversation.mockResolvedValue({
        id: 'test-conv',
        title: 'hi',
        model: 'llama3.2',
        created_at: 1000,
        updated_at: 1000,
        messages: [],
      });
      await setupActiveConversation();
    });

    it('creates an assistant message for a simple no-tool stream', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { content: 'Hello ', done: false },
          { content: 'world', done: false },
          { done: true },
        ]),
      );

      await sendMessage('hi');

      const msgs = getMessages();
      expect(msgs).toHaveLength(2);
      expect(msgs[0].role).toBe('user');
      expect(msgs[1].role).toBe('assistant');
      expect(msgs[1].content).toBe('Hello world');
      expect(msgs[1].rounds).toBeUndefined();
      expect(msgs[1].tool_calls).toBeUndefined();
    });

    it('accumulates content across all iterations in a multi-round stream', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { content: 'Searching… ', done: false },
          { tool_calls: [{ function: { name: 'search_workspace', arguments: { query: 'rust' } } }], done: false },
          { tool_results: [{ name: 'search_workspace', success: true, result: { results: [] } }], done: false },
          { content: 'Nothing found. Trying tags… ', done: false },
          { tool_calls: [{ function: { name: 'update_note_tags', arguments: { path: 'a.md', add_tags: ['rust'] } } }], done: false },
          { tool_results: [{ name: 'update_note_tags', success: true, result: { path: 'a.md', tags: ['rust'] } }], done: false },
          { content: 'Done.', done: false },
          { done: true },
        ]),
      );

      await sendMessage('do things');

      const msgs = getMessages();
      expect(msgs).toHaveLength(2);
      const assistant = msgs[1];
      expect(assistant.role).toBe('assistant');
      expect(assistant.content).toBe('Searching… Nothing found. Trying tags… Done.');
    });

    it('builds rounds with tool_calls and tool_results per round', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { tool_calls: [{ function: { name: 'search_workspace', arguments: { query: 'a' } } }], done: false },
          { tool_results: [{ name: 'search_workspace', success: true, result: { results: [] } }], done: false },
          { tool_calls: [{ function: { name: 'update_note_tags', arguments: { path: 'b.md', add_tags: ['x'] } } }], done: false },
          { tool_results: [{ name: 'update_note_tags', success: true, result: { path: 'b.md', tags: ['x'] } }], done: false },
          { done: true },
        ]),
      );

      await sendMessage('tag it');

      const assistant = getMessages()[1];
      expect(assistant.rounds).toHaveLength(2);
      expect(assistant.rounds![0].tool_calls[0].function.name).toBe('search_workspace');
      expect(assistant.rounds![0].tool_results[0].name).toBe('search_workspace');
      expect(assistant.rounds![1].tool_calls[0].function.name).toBe('update_note_tags');
      expect(assistant.rounds![1].tool_results[0].name).toBe('update_note_tags');
    });

    it('sets flat tool_calls on the assistant message (all rounds combined)', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { tool_calls: [{ function: { name: 'create_note', arguments: { path: 'a.md', content: '' } } }], done: false },
          { tool_results: [{ name: 'create_note', success: true, result: { path: 'a.md' } }], done: false },
          { tool_calls: [{ function: { name: 'update_note', arguments: { path: 'a.md', content: 'x' } } }], done: false },
          { tool_results: [{ name: 'update_note', success: true, result: { path: 'a.md' } }], done: false },
          { done: true },
        ]),
      );

      await sendMessage('create and update');

      const assistant = getMessages()[1];
      expect(assistant.tool_calls).toHaveLength(2);
      expect(assistant.tool_calls![0].function.name).toBe('create_note');
      expect(assistant.tool_calls![1].function.name).toBe('update_note');
    });

    it('does not create a separate tool message in display state', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { tool_calls: [{ function: { name: 'search_workspace', arguments: { query: 'q' } } }], done: false },
          { tool_results: [{ name: 'search_workspace', success: true, result: { results: [] } }], done: false },
          { done: true },
        ]),
      );

      await sendMessage('search');

      const msgs = getMessages();
      expect(msgs).toHaveLength(2);
      expect(msgs.every(m => m.role !== 'tool')).toBe(true);
    });

    it('sets error on stream error chunk', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([{ error: 'AI service unavailable' }]),
      );

      await sendMessage('hi');

      expect(getError()).toBe('AI service unavailable');
    });

    it('attaches token_count from done chunk', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { content: 'hi', done: false },
          { done: true, token_count: { prompt: 10, completion: 5 } },
        ]),
      );

      await sendMessage('hi');

      const assistant = getMessages()[1];
      expect(assistant.token_count).toEqual({ prompt: 10, completion: 5 });
    });

    it('does not add rounds when there are no tool calls', async () => {
      mockStreamChat.mockReturnValue(
        makeStream([
          { content: 'plain response', done: false },
          { done: true },
        ]),
      );

      await sendMessage('hi');

      const assistant = getMessages()[1];
      expect(assistant.rounds).toBeUndefined();
      expect(assistant.tool_calls).toBeUndefined();
    });
  });
});