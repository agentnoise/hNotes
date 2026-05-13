import type {
  AiConfig,
  ModelInfo,
  ConversationSummary,
  Conversation,
  CreateConversationRequest,
  ChatChunk,
  ChatRequestApi,
  CompletionRequestApi,
  CompletionResponseApi,
} from '@app-types/index';
import { request } from './client';

const AI_BASE = '/ai';

/** Build query string with root parameter if provided */
function rootQuery(root?: string): string {
  return root ? `?root=${encodeURIComponent(root)}` : '';
}

// ============================================================
// AI Configuration
// ============================================================

/** Get the current AI provider configuration */
export async function getAiConfig(): Promise<AiConfig> {
  return request<AiConfig>(`${AI_BASE}/config`);
}

/** Update the AI provider configuration */
export async function updateAiConfig(config: AiConfig): Promise<AiConfig> {
  return request<AiConfig>(`${AI_BASE}/config`, {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

// ============================================================
// AI Models
// ============================================================

/** List available models from the configured AI provider */
export async function listModels(): Promise<ModelInfo[]> {
  const response = await request<{ models: ModelInfo[] }>(`${AI_BASE}/models`);
  return response.models;
}

// ============================================================
// AI Conversations
// ============================================================

/** List conversations for a workspace */
export async function listConversations(root?: string): Promise<ConversationSummary[]> {
  return request<ConversationSummary[]>(`${AI_BASE}/conversations${rootQuery(root)}`);
}

/** Create a new conversation */
export async function createConversation(
  data: CreateConversationRequest,
  root?: string,
): Promise<Conversation> {
  return request<Conversation>(`${AI_BASE}/conversations${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Get a conversation with full message history */
export async function getConversation(
  id: string,
  root?: string,
): Promise<Conversation> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<Conversation>(`${AI_BASE}/conversations/${encodeURIComponent(id)}${query}`);
}

/** Delete a conversation */
export async function deleteConversation(
  id: string,
  root?: string,
): Promise<void> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<void>(`${AI_BASE}/conversations/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
}

/** Update a conversation (e.g., rename title) */
export async function updateConversation(
  id: string,
  data: { title?: string },
  root?: string,
): Promise<Conversation> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  return request<Conversation>(`${AI_BASE}/conversations/${encodeURIComponent(id)}${query}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

// ============================================================
// AI Chat (SSE Streaming)
// ============================================================

/**
 * Send a chat message and stream the response via SSE.
 * Since POST-based SSE cannot use the native EventSource API,
 * we use fetch() with ReadableStream to parse SSE events.
 *
 * Returns an object with an async generator yielding ChatChunk objects,
 * and abort controller for cancellation.
 */
export function streamChat(
  data: ChatRequestApi,
  root?: string,
): {
  chunks: AsyncIterable<ChatChunk>;
  abort: () => void;
} {
  const controller = new AbortController();
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  const timeoutId = setTimeout(() => controller.abort(), 300_000);

  const chunks = (async function* (): AsyncGenerator<ChatChunk> {
    const response = await fetch(`/api/v1${AI_BASE}/chat${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller.signal,
      cache: 'no-store',
    }).finally(() => clearTimeout(timeoutId));

    if (!response.ok) {
      let errorMessage = `AI chat error: ${response.status}`;
      try {
        const errorBody = await response.json();
        errorMessage = errorBody.error || errorMessage;
      } catch {
        // Non-JSON error body
      }
      throw new Error(errorMessage);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('No response body');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed.startsWith('data:')) {
          const data = trimmed.slice(5).trim();
          if (!data) continue;
          try {
            const chunk: ChatChunk = JSON.parse(data);
            yield chunk;
            if (chunk.done) return;
          } catch {
            // Skip malformed JSON lines
          }
        }
      }
    }

    if (buffer.trim()) {
      const remaining = buffer.trim();
      if (remaining.startsWith('data:')) {
        const data = remaining.slice(5).trim();
        if (data) {
          try {
            const chunk: ChatChunk = JSON.parse(data);
            yield chunk;
          } catch {
            // Skip malformed JSON
          }
        }
      }
    }
  })();

  return {
    chunks,
    abort: () => controller.abort(),
  };
}

// ============================================================
// AI Completion (Non-streaming)
// ============================================================

/** Send a non-streaming completion request (for slash commands).
 *  Uses its own fetch with a 5-minute timeout, bypassing the
 *  10-second default in request() which is too short for LLM responses.
 */
export async function complete(
  data: CompletionRequestApi,
): Promise<CompletionResponseApi> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 300_000);

  try {
    const response = await fetch(`/api/v1${AI_BASE}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller.signal,
      cache: 'no-store',
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      let errorMessage = `AI completion error: ${response.status}`;
      try {
        const errorBody = await response.json();
        errorMessage = errorBody.error || errorMessage;
      } catch {
        // Non-JSON error body
      }
      throw new Error(errorMessage);
    }

    return await response.json() as CompletionResponseApi;
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}