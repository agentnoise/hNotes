---
goal_id: backend-ai-integration
phase: Full
priority: P1
status: shipped
owner_skill: hnotes-backend-dev
depends_on: []
requirements_refs:
  - requirements.md#21-ai-integration
---

# Goal: Backend — AI Integration

## Objective

Add multi-provider AI infrastructure to hnotes: a `Provider` trait with an `OllamaProvider` implementation, AI config CRUD, conversation persistence, chat streaming via SSE, non-streaming completion for slash commands, and tool calling (create/update/search notes). All AI features are workspace-scoped.

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Provider architecture | `Provider` async trait + per-implementation structs | Extensible: adding OpenAI/Anthropic/Gemini is a new struct + config entry |
| Config persistence | `data/.ai-config.json` via `AiManager` with `RwLock` | Same pattern as `WorkspaceManager` and `ThemeManager` — atomic write, server-side only |
| Conversation storage | JSON files in `data/.ai/conversations/<workspace_id>/<id>.json` | File-based, consistent with hnotes philosophy; each conversation is independent |
| Chat streaming | SSE via Axum `Sse<impl Stream>` | Standard for LLM token streaming; works natively with `EventSource` on the frontend |
| Slash commands | Non-streaming `POST /api/v1/ai/complete` | Complete text returned at once for clean selection replacement in the editor |
| Tool calling | Ollama-native tool calling (`tools` parameter in `/api/chat`) | Ollama supports tool calling natively — no need to reimplement on our side |
| Tool confirmation | Frontend confirms before applying tool results | AI suggests, user approves — prevents accidental overwrites |
| HTTP client | `reqwest` with streaming support | De-facto Rust HTTP client; supports `stream()` for SSE chunk reading |
| State management | `AiManager` on `AppState` | Mirrors `WorkspaceManager` — holds config, provides provider instances, manages conversations |

## Architecture

### Module Structure
- `src/ai/mod.rs` — Public interface, re-exports
- `src/ai/provider.rs` — `Provider` trait, `ProviderError`, `ChatRequest`, `CompletionRequest`, shared types
- `src/ai/ollama.rs` — `OllamaProvider` implementation
- `src/ai/manager.rs` — `AiManager` (config persistence, conversation CRUD, provider factory)
- `src/ai/conversation.rs` — `Conversation`, `Message` types
- `src/ai/tools.rs` — Tool definitions (`create_note`, `update_note`, `search_workspace`) and execution
- `src/api/ai.rs` — API handlers (config, conversations, chat SSE, complete)

### Provider Trait

```rust
#[async_trait::async_trait]
pub trait Provider: Send + Sync {
    async fn list_models(&self) -> Result<Vec<ModelInfo>, ProviderError>;
    async fn chat_stream(&self, request: ChatRequest) -> ProviderResult<impl Stream<Item = Result<ChatChunk, ProviderError>>>;
    async fn complete(&self, request: CompletionRequest) -> Result<CompletionResponse, ProviderError>;
    async fn test_connection(&self) -> Result<(), ProviderError>;
}
```

### Config Structure (`data/.ai-config.json`)

```json
{
  "provider": "ollama",
  "endpoint": "http://localhost:11434",
  "model": "llama3.2",
  "options": {
    "temperature": 0.7,
    "num_ctx": 4096
  }
}
```

### Conversation Structure

```json
{
  "id": "conv-uuid",
  "workspace_id": "ws-uuid",
  "title": "Generated from first user message",
  "model": "llama3.2",
  "created_at": 1700000000,
  "updated_at": 1700000000,
  "messages": [
    {
      "role": "system",
      "content": "You are a helpful assistant...",
      "token_count": null
    },
    {
      "role": "user",
      "content": "Summarize @meeting-notes",
      "token_count": null,
      "context_notes": ["meeting-notes.md"]
    },
    {
      "role": "assistant",
      "content": "Here is a summary...",
      "token_count": { "prompt": 120, "completion": 45 }
    }
  ]
}
```

### Tool Definitions

```json
[
  {
    "type": "function",
    "function": {
      "name": "create_note",
      "description": "Create a new note in the workspace",
      "parameters": {
        "type": "object",
        "properties": {
          "path": { "type": "string", "description": "Relative path for the note" },
          "content": { "type": "string", "description": "Markdown content" }
        },
        "required": ["path", "content"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "update_note",
      "description": "Update an existing note's content",
      "parameters": {
        "type": "object",
        "properties": {
          "path": { "type": "string", "description": "Relative path of the note" },
          "content": { "type": "string", "description": "New full markdown content" }
        },
        "required": ["path", "content"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "search_workspace",
      "description": "Search the workspace for notes matching a query",
      "parameters": {
        "type": "object",
        "properties": {
          "query": { "type": "string", "description": "Search query" }
        },
        "required": ["query"]
      }
    }
  }
]
```

### Integration Points

**AppState** (`src/api/state.rs`):
- Add `pub ai_manager: AiManager` to `AppState` struct
- Update `AppState::new()` to accept and store the AI manager
- Update `main.rs`: create `AiManager::new(data_dir)`, pass to `AppState::new()`

**Tool execution** (`src/ai/tools.rs`):
- `execute_tool_calls()`: receives `tool_calls` from the LLM response, executes each against `StorageEngine` / `SearchIndex`
- `create_note`: calls `storage.create_note()` + `tag_index.update_note()` + `search_index.update_note()`
- `update_note`: calls `storage.update_note()` + `tag_index.update_note()` + `search_index.update_note()`
- `search_workspace`: calls `search_index.search()`, returns results to the LLM as a tool response

### SSE Chat Response Format

Each SSE event is a JSON `ChatChunk`:

```json
{"role": "assistant", "content": "Hello", "done": false}
{"role": "assistant", "content": " world", "done": false}
{"role": "assistant", "content": "", "done": true, "token_count": {"prompt": 25, "completion": 10}}
```

When the LLM makes tool calls:

```json
{"role": "assistant", "content": "", "done": false, "tool_calls": [{"function": {"name": "create_note", "arguments": {"path": "ideas.md", "content": "# Ideas\n..."}}}]}
{"role": "assistant", "content": "", "done": true, "tool_results": [{"name": "create_note", "result": {"success": true, "path": "ideas.md"}}]}
```

The frontend intercepts `tool_calls` before applying and shows a confirmation step.

## Tasks

1. **[x] Add dependencies to `Cargo.toml`**:
   - `reqwest = { version = "0.12", features = ["json", "stream"] }` — HTTP client with streaming
   - `async-trait = "0.1"` — originally planned, replaced by manual `Pin<Box<dyn Future>>`
   - `futures = "0.3"` — Stream utilities
   - `tokio-stream = "0.1"` — Stream adapters (ReceiverStream)
   - `eventsource-stream = "0.2"` — SSE stream parser (available, not used directly)
   - `async-stream = "0.3"` — Async stream macro for SSE chat handler

2. **[x] Create `src/ai/mod.rs`** — public interface and re-exports

3. **[x] Create `src/ai/provider.rs`**:
   - `Provider` manual async trait with `Pin<Box<dyn Future>>` return types
   - `ProviderError` enum: `ConnectionFailed`, `ModelNotFound`, `Timeout`, `RateLimited`, `InvalidResponse`, `ConfigMissing`, `Other`
   - `ChatRequest`, `ChatChunk`, `CompletionRequest`, `CompletionResponse`, `ModelInfo`, `ToolCall`, `ToolCallFunction`, `ToolResult`, `TokenCountFromProvider`
   - `ChatStream` type alias

4. **[x] Create `src/ai/ollama.rs`** — `OllamaProvider`:
   - `list_models()`: `GET <endpoint>/api/tags` → parse `models[]`
   - `chat_stream()`: `POST <endpoint>/api/chat` with `stream: true` → ND-JSON parsing via `tokio::sync::mpsc` + `ReceiverStream`, maps `message.content`, `done`, `tool_calls`, `prompt_eval_count`/`eval_count`
   - `complete()`: `POST <endpoint>/api/generate` with `stream: false` → `CompletionResponse`
   - `test_connection()`: `GET <endpoint>/api/tags` with short timeout
   - `classify_reqwest_error()` helper for mapping reqwest errors to `ProviderError`
   - `parse_chat_line()` for ND-JSON parsing
   - 7 unit tests

5. **[x] Create `src/ai/conversation.rs`**:
   - `Message`, `Conversation`, `ConversationSummary`, `TokenCount` structs with serde

6. **[x] Create `src/ai/manager.rs`** — `AiManager`:
   - Config CRUD with validation (ollama-only, valid URL)
   - Conversation CRUD (create, get, list, delete, save)
   - Async `provider()` factory
   - `from_config()` sync constructor for tests
   - 8 unit tests

7. **[x] Create `src/ai/tools.rs`**:
   - `tool_definitions()` returns 3 JSON tool schemas
   - `execute_tool()` dispatcher against `StorageEngine`/`SearchIndex`
   - Uses `provider::ToolResult` (deduplicated from local struct)
   - 2 unit tests

8. **[x] Add `ai_manager: AiManager` to `AppState`**:
   - Updated `AppState` struct and `new()` in `api/state.rs`
   - Updated `main.rs` with `AiManager::new()`
   - All test AppState constructors include `AiManager::from_config()`

9. **[x] Create `src/api/ai.rs`** — API handlers:
   - Config: `get_config`, `update_config`
   - Models: `list_models`
   - Conversations: `list_conversations`, `create_conversation`, `get_conversation`, `delete_conversation`
   - Chat: `chat` — SSE streaming with context note injection, tool execution, conversation persistence
   - Complete: `complete` — non-streaming with selected_text injection
   - `resolve_workspace_id()` helper

10. **[x] Register routes in `src/api/mod.rs`**:
    - AI routes under `/api/v1/ai/`
    - Legacy redirects under `/api/ai/`

11. **[x] Write unit tests**:
    - AiManager config: load, update, persist, validation (8 tests)
    - Ollama provider: system prompt, parse_chat_line, tool_calls, done with token_count, invalid JSON, construction (7 tests)

12. **[x] Write integration tests** (`src/api/tests.rs`):
    - `GET /api/v1/ai/config` returns default config
    - `PUT /api/v1/ai/config` with valid Ollama config persists and returns 200
    - `PUT /api/v1/ai/config` with invalid provider returns 400
    - `PUT /api/v1/ai/config` with empty/invalid endpoint returns 400
    - `GET /api/v1/ai/models` without provider returns error
    - `POST /api/v1/ai/conversations` creates conversation (201)
    - `POST /api/v1/ai/complete` without provider returns error
    - `POST /api/v1/ai/chat` without provider returns error
    - Total: 508 tests passing

13. **[ ] Ollama integration test** — `#[ignore]` test with running Ollama (not yet, deferred)

14. **[x] Bump version** — v0.17.0 → v0.18.0

## Acceptance Criteria

- [x] `GET /api/v1/ai/config` returns the current AI provider configuration
- [x] `PUT /api/v1/ai/config` with `{"provider": "ollama", "endpoint": "http://localhost:11434", "model": "llama3.2"}` persists the config to `data/.ai-config.json` and returns 200
- [x] `PUT /api/v1/ai/config` with empty provider or invalid URL returns 400
- [x] `GET /api/v1/ai/models` returns available models from the configured provider
- [x] `GET /api/v1/ai/models` returns 500 with helpful message when no provider is configured (note: uses `io::ErrorKind::Other` which maps to 500 rather than 503; frontend should check error message)
- [x] `POST /api/v1/ai/conversations` creates a new conversation and persists it to `data/.ai/conversations/`
- [x] `GET /api/v1/ai/conversations` returns conversations scoped to the active workspace
- [x] `GET /api/v1/ai/conversations/:id` returns full message history
- [x] `DELETE /api/v1/ai/conversations/:id` removes the conversation file
- [x] `POST /api/v1/ai/chat` streams SSE `ChatChunk` events with `content`, `done`, and `token_count`
- [x] Chat with `context_notes` injects the referenced note content into the system prompt
- [x] Chat tool calls (`create_note`, `update_note`, `search_workspace`) are executed and results streamed back
- [x] `POST /api/v1/ai/complete` returns a complete (non-streaming) AI response
- [x] Provider errors (unreachable, model not found, timeout) return appropriate HTTP status codes with user-friendly messages
- [x] Conversations are scoped to workspaces — switching the `root` parameter changes which conversations are visible
- [x] All existing tests (508) continue to pass

## Out of Scope

- OpenAI, Anthropic, Gemini provider implementations (future goals)
- Conversation title auto-generation (can be added later — for now use first 50 chars of first user message)
- Conversation search (searching within chat history)
- Message editing (editing previously sent user messages)
- Conversation export (exporting chat history as markdown)
- Image/multimodal support in chat
- Streaming for slash command completions (intentionally non-streaming for clean editor behavior)
- Rate limiting or token usage quotas
- Token count display in the UI (stored but not shown until paid providers)

## Notes

- Ollama's chat API (`POST /api/chat`) natively supports tool calling via the `tools` parameter and returns `tool_calls` in the response. The `OllamaProvider` maps these directly to our `ChatChunk.tool_calls` field.
- When tool calls are present in a streaming response, the frontend should intercept them before applying and show a confirmation step. The backend does not auto-apply tool results without the conversation loop continuing.
- The `reqwest` client is shared across the `AiManager` and providers for connection pooling.
- Ollama's `/api/chat` returns newline-delimited JSON (ND-JSON) for streaming — each line is a complete JSON object. The `eventsource-stream` crate can parse this, or we can parse line-by-line.
- `AiManager::provider()` creates a new provider instance on each call. This is fine for the current scale — provider creation is cheap (just wrapping an endpoint URL and client reference).
- The system prompt for hnotes chat includes instructions about the tool capabilities and the @-mention context mechanism.
- Tool execution for `create_note` and `update_note` must go through the same code paths as the regular `POST /api/v1/notes` and `PUT /api/v1/notes/*path` handlers to ensure indexes (tag + search) stay consistent.

## Shipped Notes

**Version**: 0.18.0
**Branch**: goal-20-custom-icons
**Status**: All tasks complete, 508 tests passing, clippy clean.

### Implementation highlights:
- `Provider` trait uses manual `Pin<Box<dyn Future>>` return types (not `#[async_trait]` macro) — avoids proc-macro dependency and works cleanly with `ChatStream` return type
- `OllamaProvider::chat_stream()` uses `tokio::sync::mpsc` + `ReceiverStream` for SSE streaming instead of `eventsource-stream`; parses ND-JSON line-by-line in a spawned task
- `AiConfig` uses `#[derive(Default)]` instead of manual impl (clippy derivable_impls)
- `ToolResult` deduplicated from `tools.rs` and `provider.rs` — single definition in `provider.rs`
- SSE chat handler (`api/ai.rs::chat`) uses `async_stream::stream!` macro to generate the SSE event stream
- Conversation persistence via `AiManager::save_conversation` using `atomic_write_json`
- All `AppState::new()` calls (main + tests) include `ai_manager`
- Task 13 (Ollama integration test with `#[ignore]`) deferred — requires a running Ollama instance