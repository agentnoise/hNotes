use super::error::AppError;
use super::state::AppState;
use crate::ai::conversation::{Conversation, Message, ConversationSummary};
use crate::ai::manager::{validate_conversation_id, AiConfig};
use crate::ai::provider::{ChatRequest, CompletionRequest, ProviderError};
use crate::ai::tool_loop::{run_tool_loop, LoopOutput, ToolLoopContext};
use crate::ai::tools;
use crate::api::notes::validate_path;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::sse::{Event, KeepAlive, Sse},
    Json,
};
use serde::Deserialize;
use std::convert::Infallible;

#[derive(Debug, Deserialize, Default)]
pub struct AiQuery {
    pub root: Option<String>,
}

pub async fn get_config(
    State(state): State<AppState>,
) -> Result<Json<AiConfig>, AppError> {
    let config = state.ai_manager.config().await;
    Ok(Json(config))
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
) -> Result<Json<serde_json::Value>, AppError> {
    let provider = state.ai_manager.provider().await.map_err(|e| match e {
        ProviderError::ConfigMissing => AppError::user(
            std::io::Error::other("AI provider not configured"),
            "AI provider not configured. Open Settings \u{2192} AI to set up a provider.".to_string(),
        ),
        other => AppError::new(std::io::Error::other(other.to_string())),
    })?;
    let models = provider.list_models().await.map_err(|e| match e {
        ProviderError::ConnectionFailed(msg) => AppError::user(
            std::io::Error::other(msg),
            "AI provider not available. Check your configuration in Settings.".to_string(),
        ),
        ProviderError::Timeout => AppError::user(
            std::io::Error::new(std::io::ErrorKind::TimedOut, "AI request timed out"),
            "AI request timed out. Try again or use a smaller model.".to_string(),
        ),
        other => AppError::new(std::io::Error::other(other.to_string())),
    })?;
    Ok(Json(serde_json::json!({ "models": models })))
}

pub async fn list_conversations(
    State(state): State<AppState>,
    Query(query): Query<AiQuery>,
) -> Result<Json<Vec<ConversationSummary>>, AppError> {
    let workspace_id = resolve_workspace_id(&state, &query.root).await?;
    let conversations = state.ai_manager.list_conversations(&workspace_id).await;
    Ok(Json(conversations))
}

pub async fn create_conversation(
    State(state): State<AppState>,
    Query(query): Query<AiQuery>,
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
    Query(query): Query<AiQuery>,
) -> Result<Json<Conversation>, AppError> {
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
    Ok(Json(conversation))
}

pub async fn delete_conversation(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<AiQuery>,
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
        Ok(StatusCode::OK)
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
}

pub async fn chat(
    State(state): State<AppState>,
    Query(query): Query<AiQuery>,
    Json(body): Json<ChatRequestApi>,
) -> Result<Sse<impl futures::Stream<Item = Result<Event, Infallible>>>, AppError> {
    let provider = state.ai_manager.provider().await.map_err(|e| match e {
        ProviderError::ConfigMissing => AppError::user(
            std::io::Error::other("AI provider not configured"),
            "AI provider not configured. Open Settings \u{2192} AI to set up a provider.".to_string(),
        ),
        other => AppError::new(std::io::Error::other(other.to_string())),
    })?;

    let workspace_id = resolve_workspace_id(&state, &query.root).await?;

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

    let system_message = if context_content.is_empty() {
        crate::ai::ollama::OllamaProvider::system_prompt()
    } else {
        format!(
            "{}\n\nReferenced notes:\n{}",
            crate::ai::ollama::OllamaProvider::system_prompt(),
            context_content
        )
    };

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
    let initial_stream = provider.chat_stream(initial_request).await.map_err(|e| match e {
        ProviderError::ModelNotFound(msg) => AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, msg),
            "Model not found. Check your AI configuration.".to_string(),
        ),
        ProviderError::ConnectionFailed(msg) => AppError::user(
            std::io::Error::other(msg),
            "AI provider not available. Check your configuration in Settings.".to_string(),
        ),
        ProviderError::Timeout => AppError::user(
            std::io::Error::new(std::io::ErrorKind::TimedOut, "AI request timed out"),
            "AI request timed out. Try again or use a smaller model.".to_string(),
        ),
        other => AppError::new(std::io::Error::other(other.to_string())),
    })?;

    let ai_manager = state.ai_manager.clone();
    let workspace_id_clone = workspace_id.clone();
    let conversation_id = body.conversation_id.clone();
    let user_content = body.content.clone();
    let user_context_notes = body.context_notes.clone();
    let model_clone = model.clone();

    let ctx = ToolLoopContext {
        storage: state.storage.clone(),
        search_index: state.search_index.clone(),
        tag_index: state.tag_index.clone(),
        root_dir: root_dir.clone(),
        model: model.clone(),
        tool_defs,
        options: config.options.clone(),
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
        if !result.new_messages.is_empty() {
            let mut conv = match ai_manager.get_conversation(&workspace_id_clone, &conversation_id).await {
                Some(c) => c,
                None => Conversation::new(&workspace_id_clone, &model_clone),
            };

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

pub async fn complete(
    State(state): State<AppState>,
    Json(body): Json<CompleteRequestApi>,
) -> Result<Json<CompleteResponseApi>, AppError> {
    let provider = state.ai_manager.provider().await.map_err(|e| match e {
        ProviderError::ConfigMissing => AppError::user(
            std::io::Error::other("AI provider not configured"),
            "AI provider not configured. Open Settings \u{2192} AI to set up a provider.".to_string(),
        ),
        other => AppError::new(std::io::Error::other(other.to_string())),
    })?;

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

    let response = provider.complete(request).await.map_err(|e| match e {
        ProviderError::ModelNotFound(msg) => AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, msg),
            "Model not found. Check your AI configuration.".to_string(),
        ),
        ProviderError::ConnectionFailed(msg) => AppError::user(
            std::io::Error::other(msg),
            "AI provider not available. Check your configuration in Settings.".to_string(),
        ),
        ProviderError::Timeout => AppError::user(
            std::io::Error::new(std::io::ErrorKind::TimedOut, "AI request timed out"),
            "AI request timed out. Try again or use a smaller model.".to_string(),
        ),
        other => AppError::new(std::io::Error::other(other.to_string())),
    })?;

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
    Query(query): Query<AiQuery>,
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
        if !root_str.starts_with('/') {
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