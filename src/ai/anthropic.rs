//! Anthropic provider — direct HTTP via reqwest to `api.anthropic.com`.
//!
//! No official Rust SDK exists; this calls `/v1/messages` and `/v1/models`
//! per the public REST API. Defaults to `claude-opus-4-7` with adaptive
//! thinking (summarized display) and applies `cache_control: ephemeral` on
//! the system prompt so multi-turn conversations get ~90% cost reduction on
//! the cached portion.

use crate::ai::provider::{
    ChatChunk, ChatRequest, ChatStream, CompletionRequest, CompletionResponse, ModelInfo,
    Provider, ProviderError, ProviderResult, TokenCountFromProvider, ToolCall, ToolCallFunction,
};
use futures::StreamExt;
use std::pin::Pin;
use std::time::Duration;
use tokio_stream::wrappers::ReceiverStream;

const API_BASE: &str = "https://api.anthropic.com/v1";
const API_VERSION: &str = "2023-06-01";
const DEFAULT_MAX_TOKENS: u32 = 64000;

pub struct AnthropicProvider {
    pub api_key: String,
    pub client: reqwest::Client,
}

impl AnthropicProvider {
    pub fn new_with_client(api_key: String, client: reqwest::Client) -> Self {
        Self { api_key, client }
    }

    fn auth_headers(&self) -> Vec<(&'static str, String)> {
        vec![
            ("x-api-key", self.api_key.clone()),
            ("anthropic-version", API_VERSION.to_string()),
            ("content-type", "application/json".to_string()),
        ]
    }
}

fn classify_status_error(status: u16, body: &str) -> ProviderError {
    // Log the raw status + body. Several failure modes are only diagnosable
    // from the body, which the mapped ProviderError otherwise discards (e.g.
    // a 429 whose body is a policy message rather than a real usage limit).
    tracing::warn!(
        status,
        body = %body.chars().take(1000).collect::<String>(),
        "Anthropic API returned a non-success status"
    );
    match status {
        401 | 403 => ProviderError::Other(format!("Anthropic auth failed ({}): {}", status, body)),
        404 => ProviderError::ModelNotFound(body.to_string()),
        429 => ProviderError::RateLimited,
        400 => ProviderError::InvalidResponse(format!("Anthropic 400: {}", body)),
        _ => ProviderError::ConnectionFailed(format!("Anthropic returned {}: {}", status, body)),
    }
}

fn classify_reqwest_error(e: reqwest::Error) -> ProviderError {
    if e.is_timeout() {
        ProviderError::Timeout
    } else if e.is_connect() {
        ProviderError::ConnectionFailed(format!("Cannot reach Anthropic: {}", e))
    } else {
        ProviderError::ConnectionFailed(e.to_string())
    }
}

/// Translate the project's internal Ollama-style message list into Anthropic
/// content-block messages. Returns (system_text, messages) — Anthropic puts
/// the system prompt in a top-level field, not in the messages array.
fn build_anthropic_messages(
    messages: &[crate::ai::conversation::Message],
) -> (Option<String>, Vec<serde_json::Value>) {
    let mut system: Option<String> = None;
    let mut out: Vec<serde_json::Value> = Vec::new();

    for m in messages {
        match m.role.as_str() {
            "system" => {
                // Concatenate multiple system messages with a blank line.
                system = Some(match system {
                    Some(prev) => format!("{}\n\n{}", prev, m.content),
                    None => m.content.clone(),
                });
            }
            "user" => {
                out.push(serde_json::json!({
                    "role": "user",
                    "content": [{ "type": "text", "text": m.content }],
                }));
            }
            "assistant" => {
                // Build a content array that mixes text and tool_use blocks.
                let mut blocks: Vec<serde_json::Value> = Vec::new();
                if !m.content.is_empty() {
                    blocks.push(serde_json::json!({ "type": "text", "text": m.content }));
                }
                if let Some(ref calls) = m.tool_calls {
                    for c in calls {
                        // Anthropic requires an id on tool_use; synthesize one
                        // if the provider that emitted it didn't supply one.
                        let id = c
                            .id
                            .clone()
                            .unwrap_or_else(|| format!("toolu_{}", c.function.name));
                        blocks.push(serde_json::json!({
                            "type": "tool_use",
                            "id": id,
                            "name": c.function.name,
                            "input": c.function.arguments,
                        }));
                    }
                }
                if !blocks.is_empty() {
                    out.push(serde_json::json!({ "role": "assistant", "content": blocks }));
                }
            }
            "tool" => {
                // The conversation stores tool results as role=tool with
                // tool_call_id matching the assistant's tool_use id. Anthropic
                // wraps these in a user-role message with a tool_result block.
                let tool_use_id = m.tool_call_id.clone().unwrap_or_default();
                out.push(serde_json::json!({
                    "role": "user",
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": tool_use_id,
                        "content": m.content,
                    }],
                }));
            }
            _ => {
                tracing::warn!("Unknown message role for Anthropic: {}", m.role);
            }
        }
    }

    (system, out)
}

/// Translate provider-agnostic tool definitions into Anthropic's `{name,
/// description, input_schema}` shape. The input may already be in that shape
/// (passed through) or in Ollama's `{type: "function", function: {...}}`
/// shape — we handle both.
fn translate_tools(tools: &[serde_json::Value]) -> Vec<serde_json::Value> {
    tools
        .iter()
        .filter_map(|t| {
            // Ollama-style: { type: "function", function: { name, description, parameters } }
            if let Some(func) = t.get("function") {
                let name = func.get("name")?.as_str()?.to_string();
                let description = func.get("description").and_then(|d| d.as_str()).unwrap_or("");
                let input_schema = func
                    .get("parameters")
                    .cloned()
                    .unwrap_or_else(|| serde_json::json!({"type": "object", "properties": {}}));
                Some(serde_json::json!({
                    "name": name,
                    "description": description,
                    "input_schema": input_schema,
                }))
            } else if t.get("name").is_some() && t.get("input_schema").is_some() {
                // Already in Anthropic shape.
                Some(t.clone())
            } else {
                tracing::warn!("Skipping unrecognized tool definition: {}", t);
                None
            }
        })
        .collect()
}

/// Accumulates Anthropic SSE events into ChatChunks emitted to the consumer.
/// Anthropic streams content blocks of three types: `text` (text_delta),
/// `thinking` (thinking_delta), and `tool_use` (input_json_delta with the
/// arguments JSON streamed as a string fragment).
#[derive(Default)]
struct AnthropicStreamState {
    /// Per-block accumulator: index → (type, name?, id?, json_buffer)
    blocks: std::collections::HashMap<usize, BlockAcc>,
    usage_input: Option<u64>,
    usage_output: Option<u64>,
}

#[derive(Default, Clone)]
struct BlockAcc {
    kind: String, // "text", "thinking", "tool_use"
    name: Option<String>,
    id: Option<String>,
    json_buffer: String,
}

fn parse_sse_event(
    event: &str,
    state: &mut AnthropicStreamState,
) -> Option<Result<ChatChunk, ProviderError>> {
    // event is "event: <name>\ndata: <json>" (possibly multi-line data).
    let mut event_name = "";
    let mut data_str = String::new();
    for line in event.lines() {
        if let Some(rest) = line.strip_prefix("event: ") {
            event_name = rest.trim();
        } else if let Some(rest) = line.strip_prefix("data: ") {
            if !data_str.is_empty() {
                data_str.push('\n');
            }
            data_str.push_str(rest);
        }
    }
    if data_str.is_empty() {
        return None;
    }
    let data: serde_json::Value = match serde_json::from_str(&data_str) {
        Ok(v) => v,
        Err(e) => {
            tracing::warn!("Failed to parse Anthropic SSE data: {} ({})", e, data_str);
            return None;
        }
    };

    match event_name {
        "content_block_start" => {
            let index = data.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let block = data.get("content_block")?;
            let kind = block.get("type").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let name = block.get("name").and_then(|v| v.as_str()).map(String::from);
            let id = block.get("id").and_then(|v| v.as_str()).map(String::from);
            state.blocks.insert(index, BlockAcc { kind, name, id, json_buffer: String::new() });
            None
        }
        "content_block_delta" => {
            let index = data.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let delta = data.get("delta")?;
            let delta_type = delta.get("type").and_then(|v| v.as_str()).unwrap_or("");
            match delta_type {
                "text_delta" => {
                    let text = delta.get("text").and_then(|v| v.as_str()).unwrap_or("");
                    Some(Ok(ChatChunk {
                        role: "assistant".to_string(),
                        content: text.to_string(),
                        thinking: String::new(),
                        done: false,
                        tool_calls: None,
                        tool_results: None,
                        token_count: None,
                    }))
                }
                "thinking_delta" => {
                    let text = delta.get("thinking").and_then(|v| v.as_str()).unwrap_or("");
                    Some(Ok(ChatChunk {
                        role: "assistant".to_string(),
                        content: String::new(),
                        thinking: text.to_string(),
                        done: false,
                        tool_calls: None,
                        tool_results: None,
                        token_count: None,
                    }))
                }
                "input_json_delta" => {
                    // Tool-use arguments arrive as a streaming JSON string.
                    // Accumulate until content_block_stop, then emit.
                    let partial = delta.get("partial_json").and_then(|v| v.as_str()).unwrap_or("");
                    if let Some(acc) = state.blocks.get_mut(&index) {
                        acc.json_buffer.push_str(partial);
                    }
                    None
                }
                _ => None,
            }
        }
        "content_block_stop" => {
            let index = data.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let acc = state.blocks.remove(&index)?;
            if acc.kind != "tool_use" {
                return None;
            }
            let name = acc.name.unwrap_or_default();
            let id = acc.id;
            let arguments: serde_json::Value = if acc.json_buffer.is_empty() {
                serde_json::json!({})
            } else {
                serde_json::from_str(&acc.json_buffer).unwrap_or(serde_json::json!({}))
            };
            Some(Ok(ChatChunk {
                role: "assistant".to_string(),
                content: String::new(),
                thinking: String::new(),
                done: false,
                tool_calls: Some(vec![ToolCall {
                    id,
                    function: ToolCallFunction { name, arguments },
                }]),
                tool_results: None,
                token_count: None,
            }))
        }
        "message_start" => {
            // Capture input token count for the final usage report.
            if let Some(usage) = data.get("message").and_then(|m| m.get("usage")) {
                state.usage_input = usage.get("input_tokens").and_then(|v| v.as_u64());
                state.usage_output = usage.get("output_tokens").and_then(|v| v.as_u64());
            }
            None
        }
        "message_delta" => {
            // Carries final usage and stop reason. Update output token count.
            if let Some(usage) = data.get("usage") {
                if let Some(output) = usage.get("output_tokens").and_then(|v| v.as_u64()) {
                    state.usage_output = Some(output);
                }
            }
            None
        }
        "message_stop" => {
            // Emit the terminal done:true chunk with final token counts.
            Some(Ok(ChatChunk {
                role: "assistant".to_string(),
                content: String::new(),
                thinking: String::new(),
                done: true,
                tool_calls: None,
                tool_results: None,
                token_count: Some(TokenCountFromProvider {
                    prompt: state.usage_input,
                    completion: state.usage_output,
                }),
            }))
        }
        // ping, error, etc. — ignore
        _ => None,
    }
}

impl Provider for AnthropicProvider {
    fn list_models(
        &self,
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<ModelInfo>>> + Send + '_>>
    {
        Box::pin(async {
            let url = format!("{}/models", API_BASE);
            let mut req = self.client.get(&url).timeout(Duration::from_secs(15));
            for (k, v) in self.auth_headers() {
                req = req.header(k, v);
            }
            let response = req.send().await.map_err(classify_reqwest_error)?;
            if !response.status().is_success() {
                let status = response.status().as_u16();
                let body = response.text().await.unwrap_or_default();
                return Err(classify_status_error(status, &body));
            }
            let body: serde_json::Value = response.json().await.map_err(|e| {
                ProviderError::InvalidResponse(format!("Failed to parse Anthropic models: {}", e))
            })?;
            let data = body.get("data").cloned().unwrap_or(serde_json::Value::Array(vec![]));
            let arr: Vec<serde_json::Value> = serde_json::from_value(data).unwrap_or_default();
            let models = arr
                .into_iter()
                .filter_map(|item| {
                    let id = item.get("id").and_then(|v| v.as_str())?.to_string();
                    let modified_at = item
                        .get("created_at")
                        .and_then(|v| v.as_str())
                        .map(String::from);
                    Some(ModelInfo {
                        name: id,
                        size: None,
                        modified_at,
                    })
                })
                .collect();
            Ok(models)
        })
    }

    fn chat_stream(
        &self,
        request: ChatRequest,
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<ChatStream>> + Send + '_>> {
        Box::pin(async move {
            let url = format!("{}/messages", API_BASE);
            let (system_text, messages) = build_anthropic_messages(&request.messages);

            let mut body = serde_json::json!({
                "model": request.model,
                "max_tokens": DEFAULT_MAX_TOKENS,
                "stream": true,
                "messages": messages,
                "thinking": { "type": "adaptive", "display": "summarized" },
            });

            if let Some(text) = system_text {
                // Apply cache_control on the system prompt so multi-turn
                // conversations get cache hits on the same prefix.
                body["system"] = serde_json::json!([{
                    "type": "text",
                    "text": text,
                    "cache_control": { "type": "ephemeral" },
                }]);
            }

            if let Some(ref tools) = request.tools {
                let translated = translate_tools(tools);
                if !translated.is_empty() {
                    body["tools"] = serde_json::json!(translated);
                }
            }

            let mut req = self
                .client
                .post(&url)
                .timeout(Duration::from_secs(300))
                .json(&body);
            for (k, v) in self.auth_headers() {
                req = req.header(k, v);
            }
            let response = req.send().await.map_err(classify_reqwest_error)?;

            if !response.status().is_success() {
                let status = response.status().as_u16();
                let body = response.text().await.unwrap_or_default();
                return Err(classify_status_error(status, &body));
            }

            let (tx, rx) = tokio::sync::mpsc::channel::<Result<ChatChunk, ProviderError>>(32);
            let byte_stream = response.bytes_stream();

            const CHUNK_TIMEOUT_SECS: u64 = 90;

            tokio::spawn(async move {
                let mut buffer = String::new();
                let mut state = AnthropicStreamState::default();
                let mut stream = Box::pin(byte_stream);

                loop {
                    let next = tokio::time::timeout(
                        Duration::from_secs(CHUNK_TIMEOUT_SECS),
                        stream.next(),
                    )
                    .await;
                    match next {
                        Ok(Some(Ok(chunk))) => {
                            buffer.push_str(&String::from_utf8_lossy(&chunk));
                            // SSE events are delimited by a blank line.
                            while let Some(pos) = buffer.find("\n\n") {
                                let event = buffer[..pos].to_string();
                                buffer.drain(..pos + 2);
                                if event.trim().is_empty() {
                                    continue;
                                }
                                if let Some(result) = parse_sse_event(&event, &mut state) {
                                    if tx.send(result).await.is_err() {
                                        return;
                                    }
                                }
                            }
                        }
                        Ok(Some(Err(e))) => {
                            let _ = tx
                                .send(Err(ProviderError::ConnectionFailed(format!(
                                    "Stream error: {}",
                                    e
                                ))))
                                .await;
                            break;
                        }
                        Ok(None) => break,
                        Err(_) => {
                            let _ = tx.send(Err(ProviderError::Timeout)).await;
                            break;
                        }
                    }
                }

                // Flush any final event missing its trailing blank line.
                if !buffer.trim().is_empty() {
                    if let Some(result) = parse_sse_event(buffer.trim(), &mut state) {
                        let _ = tx.send(result).await;
                    }
                }
            });

            let chat_stream: ChatStream = Box::pin(ReceiverStream::new(rx));
            Ok(chat_stream)
        })
    }

    fn complete(
        &self,
        request: CompletionRequest,
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<CompletionResponse>> + Send + '_>>
    {
        Box::pin(async move {
            let url = format!("{}/messages", API_BASE);
            let mut body = serde_json::json!({
                "model": request.model,
                "max_tokens": 16000_u32,
                "messages": [{
                    "role": "user",
                    "content": [{ "type": "text", "text": request.prompt }],
                }],
            });
            if let Some(ref s) = request.system {
                body["system"] = serde_json::json!([{ "type": "text", "text": s }]);
            }

            let mut req = self
                .client
                .post(&url)
                .timeout(Duration::from_secs(120))
                .json(&body);
            for (k, v) in self.auth_headers() {
                req = req.header(k, v);
            }
            let response = req.send().await.map_err(classify_reqwest_error)?;
            if !response.status().is_success() {
                let status = response.status().as_u16();
                let text = response.text().await.unwrap_or_default();
                return Err(classify_status_error(status, &text));
            }
            let json: serde_json::Value = response.json().await.map_err(|e| {
                ProviderError::InvalidResponse(format!("Failed to parse Anthropic response: {}", e))
            })?;

            let mut combined = String::new();
            if let Some(content) = json.get("content").and_then(|v| v.as_array()) {
                for block in content {
                    if block.get("type").and_then(|v| v.as_str()) == Some("text") {
                        if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                            combined.push_str(t);
                        }
                    }
                }
            }
            let usage = json.get("usage");
            let token_count = usage.map(|u| TokenCountFromProvider {
                prompt: u.get("input_tokens").and_then(|v| v.as_u64()),
                completion: u.get("output_tokens").and_then(|v| v.as_u64()),
            });

            Ok(CompletionResponse {
                content: combined,
                token_count,
            })
        })
    }

    fn embed(
        &self,
        _model: &str,
        _texts: &[String],
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<Vec<f32>>>> + Send + '_>> {
        // Anthropic has no native embeddings API. Semantic search (§51) uses
        // Ollama for embeddings; the UI hides Anthropic from the embedding
        // provider dropdown.
        Box::pin(async {
            Err(ProviderError::Unsupported(
                "Anthropic has no embeddings API; use Ollama for semantic search".to_string(),
            ))
        })
    }

}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::conversation::Message;

    #[test]
    fn test_build_anthropic_messages_basic() {
        let msgs = vec![
            Message {
                role: "system".to_string(),
                content: "You are helpful".to_string(),
                token_count: None,
                context_notes: None,
                tool_calls: None,
                tool_call_id: None,
                tool_results: None,
            },
            Message {
                role: "user".to_string(),
                content: "Hi".to_string(),
                token_count: None,
                context_notes: None,
                tool_calls: None,
                tool_call_id: None,
                tool_results: None,
            },
            Message {
                role: "assistant".to_string(),
                content: "Hello!".to_string(),
                token_count: None,
                context_notes: None,
                tool_calls: None,
                tool_call_id: None,
                tool_results: None,
            },
        ];
        let (system, out) = build_anthropic_messages(&msgs);
        assert_eq!(system.as_deref(), Some("You are helpful"));
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["role"], "user");
        assert_eq!(out[1]["role"], "assistant");
        assert_eq!(out[1]["content"][0]["type"], "text");
        assert_eq!(out[1]["content"][0]["text"], "Hello!");
    }

    #[test]
    fn test_build_anthropic_messages_tool_round_trip() {
        let msgs = vec![
            Message {
                role: "user".to_string(),
                content: "Search for notes about X".to_string(),
                token_count: None,
                context_notes: None,
                tool_calls: None,
                tool_call_id: None,
                tool_results: None,
            },
            Message {
                role: "assistant".to_string(),
                content: String::new(),
                token_count: None,
                context_notes: None,
                tool_calls: Some(vec![ToolCall {
                    id: Some("toolu_abc".to_string()),
                    function: ToolCallFunction {
                        name: "search".to_string(),
                        arguments: serde_json::json!({ "q": "X" }),
                    },
                }]),
                tool_call_id: None,
                tool_results: None,
            },
            Message {
                role: "tool".to_string(),
                content: "Found 3 notes".to_string(),
                token_count: None,
                context_notes: None,
                tool_calls: None,
                tool_call_id: Some("toolu_abc".to_string()),
                tool_results: None,
            },
        ];
        let (_system, out) = build_anthropic_messages(&msgs);
        assert_eq!(out.len(), 3);
        assert_eq!(out[1]["content"][0]["type"], "tool_use");
        assert_eq!(out[1]["content"][0]["id"], "toolu_abc");
        assert_eq!(out[2]["role"], "user");
        assert_eq!(out[2]["content"][0]["type"], "tool_result");
        assert_eq!(out[2]["content"][0]["tool_use_id"], "toolu_abc");
        assert_eq!(out[2]["content"][0]["content"], "Found 3 notes");
    }

    #[test]
    fn test_translate_tools_from_ollama_shape() {
        let in_tools = vec![serde_json::json!({
            "type": "function",
            "function": {
                "name": "list_notes",
                "description": "List notes in workspace",
                "parameters": { "type": "object", "properties": {} }
            }
        })];
        let out = translate_tools(&in_tools);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["name"], "list_notes");
        assert_eq!(out[0]["description"], "List notes in workspace");
        assert_eq!(out[0]["input_schema"]["type"], "object");
    }

    #[test]
    fn test_translate_tools_passthrough_anthropic_shape() {
        let in_tools = vec![serde_json::json!({
            "name": "already_translated",
            "description": "Direct shape",
            "input_schema": { "type": "object" }
        })];
        let out = translate_tools(&in_tools);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["name"], "already_translated");
    }

    #[test]
    fn test_parse_sse_text_delta() {
        let mut state = AnthropicStreamState::default();
        let event = "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello\"}}";
        let result = parse_sse_event(event, &mut state).unwrap().unwrap();
        assert_eq!(result.content, "Hello");
        assert_eq!(result.thinking, "");
        assert!(!result.done);
    }

    #[test]
    fn test_parse_sse_thinking_delta() {
        let mut state = AnthropicStreamState::default();
        let event = "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"reasoning...\"}}";
        let result = parse_sse_event(event, &mut state).unwrap().unwrap();
        assert_eq!(result.content, "");
        assert_eq!(result.thinking, "reasoning...");
    }

    #[test]
    fn test_parse_sse_tool_use_round_trip() {
        let mut state = AnthropicStreamState::default();
        // block_start with type=tool_use
        let r1 = parse_sse_event(
            "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"search\",\"input\":{}}}",
            &mut state,
        );
        assert!(r1.is_none());
        // input_json_delta with partial JSON
        let r2 = parse_sse_event(
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"q\\\":\"}}",
            &mut state,
        );
        assert!(r2.is_none());
        let r3 = parse_sse_event(
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"X\\\"}\"}}",
            &mut state,
        );
        assert!(r3.is_none());
        // block_stop emits the assembled tool call
        let r4 = parse_sse_event(
            "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}",
            &mut state,
        )
        .unwrap()
        .unwrap();
        let calls = r4.tool_calls.unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].function.name, "search");
        assert_eq!(calls[0].id.as_deref(), Some("toolu_1"));
        assert_eq!(calls[0].function.arguments, serde_json::json!({"q": "X"}));
    }

    #[test]
    fn test_parse_sse_message_stop_emits_done_with_tokens() {
        let mut state = AnthropicStreamState::default();
        // message_start captures input tokens
        parse_sse_event(
            "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":42,\"output_tokens\":0}}}",
            &mut state,
        );
        // message_delta updates output
        parse_sse_event(
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":17}}",
            &mut state,
        );
        // message_stop finalizes
        let chunk = parse_sse_event(
            "event: message_stop\ndata: {\"type\":\"message_stop\"}",
            &mut state,
        )
        .unwrap()
        .unwrap();
        assert!(chunk.done);
        let tc = chunk.token_count.unwrap();
        assert_eq!(tc.prompt, Some(42));
        assert_eq!(tc.completion, Some(17));
    }
}
