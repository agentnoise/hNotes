/**
 * AI Chat store — manages conversations, messages, and streaming state.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * Provides actions for loading conversations, sending messages via SSE,
 * managing context notes, and handling tool call confirmations.
 */

import type {
  ConversationSummary,
  ChatRequestApi,
} from '@app-types/index';
import {
  listConversations,
  createConversation as apiCreateConversation,
  getConversation as apiGetConversation,
  deleteConversation as apiDeleteConversation,
  updateConversation as apiUpdateConversation,
  streamChat,
} from '@api/ai';

let conversations = $state<ConversationSummary[]>([]);
let activeConversationId = $state<string | null>(null);
let messages = $state<import('@app-types/index').Message[]>([]);
let isStreaming = $state<boolean>(false);
let streamingContent = $state<string>('');
let contextNotes = $state<string[]>([]);
let error = $state<string | null>(null);

let currentAbortController: AbortController | null = null;

export function getConversations(): ConversationSummary[] {
  return conversations;
}

export function getActiveConversationId(): string | null {
  return activeConversationId;
}

export function getMessages(): import('@app-types/index').Message[] {
  return messages;
}

export function getIsStreaming(): boolean {
  return isStreaming;
}

export function getStreamingContent(): string {
  return streamingContent;
}

export function getContextNotes(): string[] {
  return contextNotes;
}

export function getError(): string | null {
  return error;
}

/** Load conversations for a workspace */
export async function loadConversations(root?: string): Promise<void> {
  error = null;
  try {
    conversations = await listConversations(root);
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to load conversations';
  }
}

/** Create a new conversation and switch to it */
export async function createNewConversation(
  model: string,
  root?: string,
): Promise<string | null> {
  error = null;
  try {
    const conv = await apiCreateConversation({ model }, root);
    activeConversationId = conv.id;
    messages = conv.messages || [];
    conversations = await listConversations(root);
    return conv.id;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to create conversation';
    return null;
  }
}

/** Select a conversation and load its messages */
export async function selectConversation(
  id: string,
  root?: string,
): Promise<void> {
  error = null;
  activeConversationId = id;
  try {
    const conv = await apiGetConversation(id, root);
    messages = conv.messages || [];
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to load conversation';
    messages = [];
  }
}

/** Delete a conversation */
export async function deleteConversationById(
  id: string,
  root?: string,
): Promise<boolean> {
  error = null;
  try {
    await apiDeleteConversation(id, root);
    if (activeConversationId === id) {
      activeConversationId = null;
      messages = [];
    }
    conversations = await listConversations(root);
    return true;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to delete conversation';
    return false;
  }
}

/** Rename a conversation */
export async function renameConversation(
  id: string,
  title: string,
  root?: string,
): Promise<boolean> {
  error = null;
  try {
    await apiUpdateConversation(id, { title }, root);
    conversations = await listConversations(root);
    if (activeConversationId === id) {
      const conv = await apiGetConversation(id, root);
      messages = conv.messages || [];
    }
    return true;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to rename conversation';
    return false;
  }
}

/** Send a message via SSE streaming */
export async function sendMessage(
  content: string,
  root?: string,
  model?: string,
): Promise<void> {
  if (!activeConversationId || isStreaming) return;

  error = null;
  isStreaming = true;
  streamingContent = '';

  const userMessage: import('@app-types/index').Message = {
    role: 'user',
    content,
    context_notes: contextNotes.length > 0 ? [...contextNotes] : undefined,
  };
  messages = [...messages, userMessage];

  const request: ChatRequestApi = {
    conversation_id: activeConversationId,
    content,
    context_notes: contextNotes.length > 0 ? [...contextNotes] : undefined,
    model,
  };

  try {
    const { chunks, abort } = streamChat(request, root);
    currentAbortController = { abort } as AbortController;

    // Auto-title: set conversation title from first user message if untitled
    const currentConv = conversations.find(c => c.id === activeConversationId);
    if (currentConv && (!currentConv.title || currentConv.title.trim() === '')) {
      const titleFromContent = content.slice(0, 50).replace(/\n/g, ' ').trim();
      if (titleFromContent) {
        apiUpdateConversation(activeConversationId, { title: titleFromContent }, root).catch(() => {});
      }
    }

    let accumulatedContent = '';
    let pendingToolCalls: import('@app-types/index').ToolCall[] = [];
    let pendingToolResults: import('@app-types/index').ToolResult[] = [];

    for await (const chunk of chunks) {
      if (chunk.error) {
        error = chunk.error;
        break;
      }

      if (chunk.content) {
        accumulatedContent += chunk.content;
        streamingContent = accumulatedContent;
      }

      if (chunk.tool_calls && chunk.tool_calls.length > 0) {
        pendingToolCalls = [...pendingToolCalls, ...chunk.tool_calls];
      }

      if (chunk.tool_results && chunk.tool_results.length > 0) {
        pendingToolResults = [...pendingToolResults, ...chunk.tool_results];
      }

      if (chunk.done) {
        const assistantMessage: import('@app-types/index').Message = {
          role: 'assistant',
          content: accumulatedContent,
          token_count: chunk.token_count
            ? { prompt: chunk.token_count.prompt ?? 0, completion: chunk.token_count.completion ?? 0 }
            : undefined,
          tool_calls: pendingToolCalls.length > 0 ? pendingToolCalls : undefined,
        };
        messages = [...messages, assistantMessage];
        streamingContent = '';

        if (pendingToolResults.length > 0) {
          const toolMessage: import('@app-types/index').Message = {
            role: 'tool',
            content: pendingToolResults.map(r =>
              `${r.name}: ${r.success ? 'Success' : 'Failed'} — ${JSON.stringify(r.result)}`
            ).join('\n'),
            tool_calls: undefined,
          };
          messages = [...messages, toolMessage];
        }

        pendingToolCalls = [];
        pendingToolResults = [];
      }
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      error = e instanceof Error ? e.message : 'Failed to send message';
    }
  } finally {
    isStreaming = false;
    streamingContent = '';
    currentAbortController = null;
    contextNotes = [];
    try {
      conversations = await listConversations(root);
    } catch {
      // Non-critical: don't clobber existing error
    }
  }
}

/** Cancel the current streaming request */
export function cancelStreaming(): void {
  if (currentAbortController) {
    currentAbortController.abort();
    currentAbortController = null;
  }
  isStreaming = false;
  streamingContent = '';
}

/** Add a note path to the context notes list */
export function addContextNote(notePath: string): void {
  if (!contextNotes.includes(notePath)) {
    contextNotes = [...contextNotes, notePath];
  }
}

/** Remove a note path from the context notes list */
export function removeContextNote(notePath: string): void {
  contextNotes = contextNotes.filter((n) => n !== notePath);
}

/** Clear all context notes */
export function clearContextNotes(): void {
  contextNotes = [];
}

/** Clear current error */
export function clearError(): void {
  error = null;
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  conversations = [];
  activeConversationId = null;
  messages = [];
  isStreaming = false;
  streamingContent = '';
  contextNotes = [];
  error = null;
  currentAbortController = null;
}