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
/** Accumulated reasoning text streamed alongside content (Anthropic thinking
 *  blocks, Ollama <think> tags). Surfaced in the UI as a collapsible block. */
let streamingThinking = $state<string>('');
let contextNotes = $state<string[]>([]);
let error = $state<string | null>(null);
/** §51 Phase 3 — when true, chat requests ask the backend to retrieve relevant
 *  note passages (RAG). Only effective when semantic search is enabled. */
let useRag = $state<boolean>(false);

let currentAbort: (() => void) | null = null;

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

export function getStreamingThinking(): string {
  return streamingThinking;
}

export function getContextNotes(): string[] {
  return contextNotes;
}

export function getError(): string | null {
  return error;
}

/** §51 — whether RAG retrieval is toggled on for chat. */
export function getUseRag(): boolean {
  return useRag;
}

/** §51 — toggle RAG retrieval for subsequent chat messages. */
export function setUseRag(value: boolean): void {
  useRag = value;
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

/** Close the open conversation, so that the next question starts another. */
export function leaveConversation(): void {
  if (isStreaming) return;
  activeConversationId = null;
  messages = [];
  contextNotes = [];
  error = null;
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
  streamingThinking = '';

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
    use_rag: useRag || undefined,
  };

  try {
    const { chunks, abort } = streamChat(request, root);
    currentAbort = abort;

    // Auto-title: set conversation title from first user message if untitled
    const currentConv = conversations.find(c => c.id === activeConversationId);
    if (currentConv && (!currentConv.title || currentConv.title.trim() === '')) {
      const titleFromContent = content.slice(0, 50).replace(/\n/g, ' ').trim();
      if (titleFromContent) {
        apiUpdateConversation(activeConversationId, { title: titleFromContent }, root).catch(() => {});
      }
    }

    let accumulatedContent = '';
    let accumulatedThinking = '';
    let currentRoundToolCalls: import('@app-types/index').ToolCall[] = [];
    let allRounds: import('@app-types/index').ToolCallRound[] = [];
    let allToolCalls: import('@app-types/index').ToolCall[] = [];

    for await (const chunk of chunks) {
      if (chunk.error) {
        error = chunk.error;
        break;
      }

      if (chunk.content) {
        accumulatedContent += chunk.content;
        streamingContent = accumulatedContent;
      }

      if (chunk.thinking) {
        accumulatedThinking += chunk.thinking;
        streamingThinking = accumulatedThinking;
      }

      if (chunk.tool_calls && chunk.tool_calls.length > 0) {
        currentRoundToolCalls = [...currentRoundToolCalls, ...chunk.tool_calls];
        allToolCalls = [...allToolCalls, ...chunk.tool_calls];
      }

      // tool_results with done: false = one round complete; save it and start fresh
      if (chunk.tool_results && chunk.tool_results.length > 0 && !chunk.done) {
        allRounds = [...allRounds, {
          tool_calls: currentRoundToolCalls,
          tool_results: chunk.tool_results,
        }];
        currentRoundToolCalls = [];
      }

      if (chunk.done) {
        const assistantMessage: import('@app-types/index').Message = {
          role: 'assistant',
          content: accumulatedContent,
          thinking: accumulatedThinking || undefined,
          token_count: chunk.token_count
            ? { prompt: chunk.token_count.prompt ?? 0, completion: chunk.token_count.completion ?? 0 }
            : undefined,
          tool_calls: allToolCalls.length > 0 ? allToolCalls : undefined,
          rounds: allRounds.length > 0 ? allRounds : undefined,
        };
        messages = [...messages, assistantMessage];
        streamingContent = '';
        streamingThinking = '';
      }
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      error = e instanceof Error ? e.message : 'Failed to send message';
    }
  } finally {
    isStreaming = false;
    streamingContent = '';
    streamingThinking = '';
    currentAbort = null;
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
  if (currentAbort) {
    currentAbort();
    currentAbort = null;
  }
  isStreaming = false;
  streamingContent = '';
  streamingThinking = '';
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
  currentAbort = null;
}