use super::error::AppError;
use super::state::AppState;
use crate::ai::conversation::{Conversation, Message};
use crate::ai::manager::{validate_conversation_id, AiConfig};
use crate::ai::provider::{ChatRequest, CompletionRequest, ProviderError};
use crate::ai::tool_loop::{run_tool_loop, LoopOutput, ToolLoopContext};
use crate::ai::tools;
use crate::api::helpers::{validate_path, WorkspaceQuery};
use axum::{
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{sse::{Event, KeepAlive, Sse}, Response},
    Json,
};
use serde::Deserialize;
use std::convert::Infallible;

/// Maps a `ProviderError` to an `AppError` that actually reaches the UI.
///
/// Every arm sets an explicit HTTP `status`, which `AppError::into_response`
/// honors *along with the message*. This matters: an `AppError` whose status is
/// left implicit is derived from `io::ErrorKind`, and any kind that isn't a
/// known 4xx (Other, TimedOut, …) collapses to a generic `500 "Internal server
/// error"` with the message discarded — which is exactly how provider failures
/// used to get eaten. The messages carry the provider's own detail (API-level
/// text — no filesystem paths) so a self-hoster can actually diagnose a broken
/// endpoint, missing model, or rate limit. `code` lets the frontend recognize a
/// provider failure without string-matching.
fn map_provider_error(e: ProviderError) -> AppError {
    let (status, message) = match e {
        ProviderError::ConfigMissing => (
            StatusCode::BAD_REQUEST,
            "AI provider not configured. Open Settings \u{2192} AI to set up a provider.".to_string(),
        ),
        ProviderError::Locked => (StatusCode::FORBIDDEN, e.to_string()),
        ProviderError::ConnectionFailed(msg) => (
            StatusCode::BAD_GATEWAY,
            format!("Can't reach the AI provider: {}", msg),
        ),
        ProviderError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "The AI provider timed out. Try again, or use a smaller/faster model.".to_string(),
        ),
        ProviderError::ModelNotFound(msg) => (
            StatusCode::NOT_FOUND,
            format!("Model not found: {}", msg),
        ),
        ProviderError::RateLimited => (
            StatusCode::TOO_MANY_REQUESTS,
            "The AI provider rate-limited this request. Wait a moment and try again.".to_string(),
        ),
        ProviderError::InvalidResponse(msg) => (
            StatusCode::BAD_GATEWAY,
            format!("The AI provider returned an unexpected response: {}", msg),
        ),
        ProviderError::Unsupported(msg) => (
            StatusCode::BAD_REQUEST,
            format!("Unsupported by this AI provider: {}", msg),
        ),
        ProviderError::Other(msg) => (
            StatusCode::BAD_GATEWAY,
            format!("AI provider error: {}", msg),
        ),
    };
    AppError {
        error: std::io::Error::other(message.clone()),
        message: Some(message),
        code: Some("AI_PROVIDER_ERROR"),
        status: Some(status),
    }
}

/// Build a JSON response with `Cache-Control: no-store` to prevent browser/CDN
/// caching of mutable data. AI config, conversations, and model lists change
/// frequently and must not be served from cache.
fn no_store_json_response<T: serde::Serialize>(data: &T) -> Result<Response, AppError> {
    let body = serde_json::to_string(data)
        .map_err(|e| AppError::new(std::io::Error::other(format!("Serialization error: {}", e))))?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, header::HeaderValue::from_static("application/json"))
        .header(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"))
        .body(body.into())
        .map_err(|e| AppError::new(std::io::Error::other(format!("Failed to build response: {}", e))))
}

pub async fn get_config(
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let config = state.ai_manager.config().await;
    no_store_json_response(&config)
}

pub async fn update_config(
    State(state): State<AppState>,
    Json(body): Json<AiConfig>,
) -> Result<Json<AiConfig>, AppError> {
    state.ai_manager.update_config(body).await.map_err(|e| match e {
        ProviderError::Other(msg) => AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.clone()),
            msg,
        ),
        _ => AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, e.to_string()),
            e.to_string(),
        ),
    })?;
    let config = state.ai_manager.config().await;
    Ok(Json(config))
}

pub async fn list_models(
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let provider = state.ai_manager.provider().await.map_err(map_provider_error)?;
    let models = provider.list_models().await.map_err(map_provider_error)?;
    no_store_json_response(&serde_json::json!({ "models": models }))
}

pub async fn list_conversations(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Response, AppError> {
    let workspace_id = resolve_workspace_id(&state, &query.root).await?;
    let conversations = state.ai_manager.list_conversations(&workspace_id).await;
    no_store_json_response(&conversations)
}

pub async fn create_conversation(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<CreateConversationRequest>,
) -> Result<(StatusCode, Json<Conversation>), AppError> {
    let workspace_id = resolve_workspace_id(&state, &query.root).await?;
    let conversation = state.ai_manager.create_conversation(&workspace_id, &body.model).await.map_err(|e| {
        AppError::new(std::io::Error::other(e.to_string()))
    })?;
    Ok((StatusCode::CREATED, Json(conversation)))
}

pub async fn get_conversation(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Response, AppError> {
    validate_conversation_id(&id).map_err(|e| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, e.to_string()),
            format!("Invalid conversation ID: {}", e),
        )
    })?;
    let workspace_id = resolve_workspace_id(&state, &query.root).await?;
    let conversation = state.ai_manager.get_conversation(&workspace_id, &id).await
        .ok_or_else(|| AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Conversation not found"),
            "Conversation not found".to_string(),
        ))?;
    no_store_json_response(&conversation)
}

pub async fn delete_conversation(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<StatusCode, AppError> {
    validate_conversation_id(&id).map_err(|e| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, e.to_string()),
            format!("Invalid conversation ID: {}", e),
        )
    })?;
    let workspace_id = resolve_workspace_id(&state, &query.root).await?;
    let deleted = state.ai_manager.delete_conversation(&workspace_id, &id).await;
    if deleted {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Conversation not found"),
            "Conversation not found".to_string(),
        ))
    }
}

#[derive(Debug, Deserialize)]
pub struct ChatRequestApi {
    pub conversation_id: String,
    pub content: String,
    #[serde(default)]
    pub context_notes: Vec<String>,
    pub model: Option<String>,
    /// §51 Phase 3 — when true (and semantic search is enabled for the
    /// workspace), retrieve the most relevant note passages and add them to the
    /// system context (RAG). Ignored when semantic search is off.
    #[serde(default)]
    pub use_rag: bool,
}

pub async fn chat(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<ChatRequestApi>,
) -> Result<Sse<impl futures::Stream<Item = Result<Event, Infallible>>>, AppError> {
    // Validate content length to prevent excessive memory allocation
    if body.content.len() > MAX_CHAT_CONTENT_LEN {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Content exceeds maximum length"),
            format!("Chat content must be at most {} characters", MAX_CHAT_CONTENT_LEN),
        ));
    }

    // Each context note is read from disk; cap the count to prevent
    // excessive I/O and context-window overflow on the AI model.
    const MAX_CONTEXT_NOTES: usize = 20;
    if body.context_notes.len() > MAX_CONTEXT_NOTES {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Too many context notes"),
            format!("context_notes can contain at most {} entries", MAX_CONTEXT_NOTES),
        ));
    }

    let provider = state.ai_manager.provider().await.map_err(map_provider_error)?;

    let workspace_id = resolve_workspace_id(&state, &query.root).await?;

    validate_conversation_id(&body.conversation_id).map_err(|e| {
        let msg = e.to_string();
        AppError::user(std::io::Error::new(std::io::ErrorKind::InvalidInput, msg.clone()), msg)
    })?;

    let conversation = state.ai_manager.get_conversation(&workspace_id, &body.conversation_id).await
        .ok_or_else(|| AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Conversation not found"),
            "Conversation not found".to_string(),
        ))?;

    let config = state.ai_manager.config().await;
    let model = body.model.clone().unwrap_or_else(|| config.model.unwrap_or_default());

    let root_dir = super::helpers::resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let context_content = if !body.context_notes.is_empty() {
        for note_path in &body.context_notes {
            validate_path(note_path)?;
        }
        let notes = body.context_notes.clone();
        let root = root_dir.clone();
        super::blocking(move || {
            let mut content = String::new();
            for note_path in &notes {
                let safe_path = crate::storage::PathUtil::sanitize_path(&root, note_path);
                if let Ok(path) = safe_path {
                    if let Ok(note_content) = std::fs::read_to_string(&path) {
                        content.push_str(&format!("\n---\n@{}:\n{}\n---\n", note_path, note_content));
                    }
                }
            }
            content
        }).await?
    } else {
        String::new()
    };

    // §51 Phase 3 (RAG): when requested and semantic search is on, retrieve the
    // most relevant note passages for the user's message and add them as
    // context. Best-effort — retrieval failures fall through to a normal chat.
    let rag_content = if body.use_rag {
        const RAG_TOP_K: usize = 6;
        let chunks =
            super::embeddings::retrieve_context(&state, &query.root, &body.content, RAG_TOP_K).await;
        if chunks.is_empty() {
            String::new()
        } else {
            let mut s = String::new();
            for (path, text) in &chunks {
                s.push_str(&format!("\n---\nFrom {}:\n{}\n", path, text));
            }
            s
        }
    } else {
        String::new()
    };

    let mut system_message = crate::ai::ollama::OllamaProvider::system_prompt();
    if !context_content.is_empty() {
        system_message.push_str(&format!("\n\nReferenced notes:\n{}", context_content));
    }
    if !rag_content.is_empty() {
        system_message.push_str(&format!(
            "\n\nRelevant passages retrieved from the user's notes (cite the source note when you use them):\n{}",
            rag_content
        ));
    }

    let mut messages = vec![Message {
        role: "system".to_string(),
        content: system_message,
        token_count: None,
        context_notes: None,
        tool_calls: None,
        tool_call_id: None,
        tool_results: None,
    }];

    for msg in &conversation.messages {
        messages.push(Message {
            role: msg.role.clone(),
            content: msg.content.clone(),
            token_count: msg.token_count.clone(),
            context_notes: msg.context_notes.clone(),
            tool_calls: msg.tool_calls.clone(),
            tool_call_id: msg.tool_call_id.clone(),
            tool_results: msg.tool_results.clone(),
        });
    }

    messages.push(Message {
        role: "user".to_string(),
        content: body.content.clone(),
        token_count: None,
        context_notes: if body.context_notes.is_empty() { None } else { Some(body.context_notes.clone()) },
        tool_calls: None,
        tool_call_id: None,
        tool_results: None,
    });

    let tool_defs = tools::tool_definitions();

    let initial_request = ChatRequest {
        model: model.clone(),
        messages: messages.clone(),
        tools: Some(tool_defs.clone()),
        options: config.options.clone(),
    };

    // The first chat_stream call is made outside the SSE generator so that
    // pre-stream failures (model missing, provider unreachable) surface as a
    // standard 4xx/5xx response rather than an inline SSE error event.
    // Subsequent iterations are called from inside the loop helper and route
    // their errors through the SSE stream.
    let initial_stream = provider.chat_stream(initial_request).await.map_err(map_provider_error)?;

    let ai_manager = state.ai_manager.clone();
    let workspace_id_clone = workspace_id.clone();
    let conversation_id = body.conversation_id.clone();
    let user_content = body.content.clone();
    let user_context_notes = body.context_notes.clone();

    let ctx = ToolLoopContext {
        storage: state.storage.clone(),
        search_index: state.search_index.clone(),
        root_dir: root_dir.clone(),
        model: model.clone(),
        tool_defs,
        options: config.options.clone(),
        events: Some(state.plugin_runtime.events()),
        indexer: Some((state.note_indexer.clone(), query.root.clone())),
    };

    let sse_stream = async_stream::stream! {
        use futures::StreamExt;

        let loop_stream = run_tool_loop(provider, initial_stream, messages, ctx);
        let mut loop_stream = std::pin::pin!(loop_stream);
        let mut final_result = None;

        while let Some(output) = loop_stream.next().await {
            match output {
                LoopOutput::Event(value) => {
                    yield Ok::<_, Infallible>(Event::default().data(value.to_string()));
                }
                LoopOutput::Final(r) => {
                    final_result = Some(r);
                }
            }
        }

        let result = match final_result {
            Some(r) => r,
            None => return, // unreachable in practice — the loop always yields Final
        };

        // Emit a synthetic terminal event when the helper suppressed the
        // model's own done:true (a tool-call chunk was the last forwarded
        // chunk, or a limit aborted the loop).
        if !result.last_chunk_was_done {
            let mut final_event = serde_json::json!({
                "role": "assistant",
                "content": "",
                "done": true,
            });
            if let Some(reason) = result.loop_aborted_reason {
                let msg = match reason {
                    "max_iterations" => format!(
                        "[tool loop stopped: reached max {} iterations]",
                        crate::ai::tool_loop::MAX_TOOL_LOOP_ITERATIONS,
                    ),
                    "max_tool_calls" => format!(
                        "[tool loop stopped: reached max {} tool calls]",
                        crate::ai::tool_loop::MAX_TOOL_CALLS,
                    ),
                    _ => String::new(),
                };
                final_event["content"] = serde_json::Value::String(msg);
                final_event["tool_loop_limit_reached"] = serde_json::Value::String(reason.to_string());
            }
            if let Some(ref tc) = result.cumulative_token_count {
                final_event["token_count"] = serde_json::to_value(tc).unwrap_or_default();
            }
            yield Ok(Event::default().data(final_event.to_string()));
        }

        // Persist the chat turn. Only save if the model actually produced
        // something so misrouted requests don't create empty conversations.
        // If the conversation was deleted during the stream, skip saving
        // rather than creating an orphan conversation with a mismatched ID.
        if !result.new_messages.is_empty() {
            let conv = match ai_manager.get_conversation(&workspace_id_clone, &conversation_id).await {
                Some(c) => c,
                None => {
                    tracing::warn!(
                        "Conversation {} was deleted during chat stream; skipping turn save to avoid orphan",
                        conversation_id
                    );
                    return;
                }
            };

            let mut conv = conv;

            conv.messages.push(Message {
                role: "user".to_string(),
                content: user_content,
                token_count: None,
                context_notes: if user_context_notes.is_empty() { None } else { Some(user_context_notes) },
                tool_calls: None,
                tool_call_id: None,
                tool_results: None,
            });

            for m in result.new_messages {
                conv.messages.push(m);
            }

            conv.updated_at = chrono::Utc::now().timestamp_millis() as u64;

            if let Err(e) = ai_manager.save_conversation(&conv).await {
                tracing::error!("Failed to save conversation {}: {}", conversation_id, e);
            }
        }
    };

    Ok(Sse::new(sse_stream).keep_alive(KeepAlive::default()))
}

#[derive(Debug, Deserialize)]
pub struct CompleteRequestApi {
    pub prompt: String,
    #[serde(default)]
    pub system: Option<String>,
    #[serde(default)]
    pub selected_text: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, serde::Serialize)]
pub struct CompleteResponseApi {
    pub content: String,
    pub token_count: Option<TokenCountResponse>,
}

#[derive(Debug, serde::Serialize)]
pub struct TokenCountResponse {
    pub prompt: Option<u64>,
    pub completion: Option<u64>,
}

/// Maximum character length for AI request fields to prevent excessive memory allocation.
const MAX_PROMPT_LEN: usize = 100_000;
const MAX_SELECTED_TEXT_LEN: usize = 100_000;
const MAX_SYSTEM_LEN: usize = 10_000;
const MAX_CHAT_CONTENT_LEN: usize = 1_000_000;

/// `POST /api/v1/ai/complete` — Non-streaming AI completion.
///
/// **Security note:** The optional `system` field in the request body fully
/// replaces the default hnotes system prompt. This is by design — the
/// endpoint is intended for trusted frontend use (slash commands, inline
/// completions). A malicious client or compromised frontend could use this
/// to redirect the AI's behavior entirely. The `system` field is not a
/// security boundary; it exists for UX flexibility.
pub async fn complete(
    State(state): State<AppState>,
    // _query is accepted for forward compatibility with ?root= workspace
    // scoping (matching the chat handler). Currently unused.
    Query(_query): Query<WorkspaceQuery>,
    Json(body): Json<CompleteRequestApi>,
) -> Result<Json<CompleteResponseApi>, AppError> {
    // Validate field lengths to prevent excessive memory allocation
    if body.prompt.len() > MAX_PROMPT_LEN {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Prompt exceeds maximum length"),
            format!("Prompt must be at most {} characters", MAX_PROMPT_LEN),
        ));
    }
    if let Some(ref selected) = body.selected_text {
        if selected.len() > MAX_SELECTED_TEXT_LEN {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "Selected text exceeds maximum length"),
                format!("selected_text must be at most {} characters", MAX_SELECTED_TEXT_LEN),
            ));
        }
    }
    if let Some(ref system) = body.system {
        if system.len() > MAX_SYSTEM_LEN {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "System prompt exceeds maximum length"),
                format!("system must be at most {} characters", MAX_SYSTEM_LEN),
            ));
        }
    }

    let provider = state.ai_manager.provider().await.map_err(map_provider_error)?;

    let config = state.ai_manager.config().await;
    let model = body.model.clone().unwrap_or_else(|| config.model.unwrap_or_default());

    let system = body.system.clone().or_else(|| Some(crate::ai::ollama::OllamaProvider::system_prompt()));

    let prompt = if let Some(ref selected) = body.selected_text {
        format!(
            "Selected text:\n```\n{}\n```\n\n{}",
            selected, body.prompt
        )
    } else {
        body.prompt.clone()
    };

    let request = CompletionRequest {
        model,
        system,
        prompt,
        options: config.options.clone(),
    };

    let response = provider.complete(request).await.map_err(map_provider_error)?;

    Ok(Json(CompleteResponseApi {
        content: response.content,
        token_count: response.token_count.map(|tc| TokenCountResponse {
            prompt: tc.prompt,
            completion: tc.completion,
        }),
    }))
}

#[derive(Debug, Deserialize)]
pub struct CreateConversationRequest {
    pub model: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateConversationRequest {
    pub title: Option<String>,
}

pub async fn update_conversation(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<UpdateConversationRequest>,
) -> Result<Json<Conversation>, AppError> {
    validate_conversation_id(&id).map_err(|e| {
        AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, e.to_string()),
            format!("Invalid conversation ID: {}", e),
        )
    })?;
    let workspace_id = resolve_workspace_id(&state, &query.root).await?;
    let mut conversation = state.ai_manager.get_conversation(&workspace_id, &id).await
        .ok_or_else(|| AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Conversation not found"),
            "Conversation not found".to_string(),
        ))?;
    if let Some(title) = body.title {
        conversation.title = Some(title);
    }
    state.ai_manager.save_conversation(&conversation).await.map_err(|e| {
        AppError::new(std::io::Error::other(e.to_string()))
    })?;
    Ok(Json(conversation))
}

async fn resolve_workspace_id(state: &AppState, root: &Option<String>) -> Result<String, AppError> {
    let effective_root = if let Some(root_str) = root {
        if !crate::storage::path_util::is_absolute_root(root_str) {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "Root path must be absolute"),
                "Root path must be absolute".to_string(),
            ));
        }
        if root_str.contains("..") || root_str.contains('\0') {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "Root path contains invalid characters"),
                "Root path contains invalid characters".to_string(),
            ));
        }
        root_str.clone()
    } else {
        let config = state.workspace_manager.config().await;
        let active_id = config.active_workspace_id;
        let ws = active_id.as_ref().and_then(|id| {
            config.workspaces.iter().find(|w| w.id == *id)
        });
        if let Some(workspace) = ws {
            workspace.root_path.clone()
        } else {
            String::new()
        }
    };

    let config = state.workspace_manager.config().await;
    let workspace = config.workspaces.iter().find(|w| {
        if effective_root.is_empty() {
            false
        } else {
            w.root_path == effective_root
        }
    }).or_else(|| config.workspaces.first());

    let workspace_id = workspace.map(|w| w.id.clone()).unwrap_or_else(|| "default".to_string());
    Ok(workspace_id)
}
#[cfg(test)]
mod provider_error_tests {
    use super::*;
    use crate::ai::provider::ProviderError;

    #[test]
    fn every_provider_error_surfaces_status_and_message_never_generic_500() {
        let cases = [
            (ProviderError::ConfigMissing, StatusCode::BAD_REQUEST),
            (ProviderError::Locked, StatusCode::FORBIDDEN),
            (ProviderError::ConnectionFailed("boom".into()), StatusCode::BAD_GATEWAY),
            (ProviderError::Timeout, StatusCode::GATEWAY_TIMEOUT),
            (ProviderError::ModelNotFound("m".into()), StatusCode::NOT_FOUND),
            (ProviderError::RateLimited, StatusCode::TOO_MANY_REQUESTS),
            (ProviderError::InvalidResponse("weird".into()), StatusCode::BAD_GATEWAY),
            (ProviderError::Unsupported("no embed".into()), StatusCode::BAD_REQUEST),
            (ProviderError::Other("x".into()), StatusCode::BAD_GATEWAY),
        ];
        for (err, expected) in cases {
            let mapped = map_provider_error(err);
            assert_eq!(mapped.status, Some(expected), "wrong status");
            assert_ne!(mapped.status, Some(StatusCode::INTERNAL_SERVER_ERROR));
            assert!(
                mapped.message.as_ref().is_some_and(|m| !m.is_empty()),
                "message must be present so the UI can show it"
            );
            assert_eq!(mapped.code, Some("AI_PROVIDER_ERROR"));
        }
    }

    #[test]
    fn message_carries_the_underlying_provider_detail() {
        let mapped = map_provider_error(ProviderError::ConnectionFailed(
            "connection refused at http://localhost:11434".into(),
        ));
        assert!(mapped.message.unwrap().contains("connection refused at http://localhost:11434"));
    }
}
