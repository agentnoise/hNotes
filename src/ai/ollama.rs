use crate::ai::provider::{ChatChunk, ChatRequest, ChatStream, CompletionRequest, CompletionResponse, ModelInfo, Provider, ProviderError, ProviderResult, TokenCountFromProvider, ToolCall, ToolCallFunction};
use futures::StreamExt;
use std::pin::Pin;
use std::time::Duration;
use tokio_stream::wrappers::ReceiverStream;

pub struct OllamaProvider {
    pub endpoint: String,
    pub client: reqwest::Client,
}

impl OllamaProvider {
    pub fn new_with_client(endpoint: String, client: reqwest::Client) -> Self {
        Self { endpoint, client }
    }

    pub fn system_prompt() -> String {
        "You are a helpful AI assistant integrated into hnotes, a markdown note-taking app. \
          You can help users write, edit, summarize, and organize their notes. \
          When the user mentions notes using @-notation, the content of those notes will be provided as context."
            .to_string()
    }
}

#[derive(serde::Deserialize)]
#[allow(dead_code)]
struct OllamaChatResponse {
    message: Option<OllamaMessage>,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    tool_calls: Option<Vec<OllamaToolCall>>,
    #[serde(default)]
    prompt_eval_count: Option<u64>,
    #[serde(default)]
    eval_count: Option<u64>,
}

#[derive(serde::Deserialize)]
#[allow(dead_code)]
struct OllamaMessage {
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    tool_calls: Option<Vec<OllamaToolCall>>,
}

#[derive(serde::Deserialize)]
struct OllamaToolCall {
    /// Ollama's tool-call response *may* include an `id` (OpenAI-compatible
    /// servers do; native Ollama typically does not). Pass it through verbatim
    /// when present; the chat handler synthesizes one otherwise.
    #[serde(default)]
    id: Option<String>,
    function: OllamaToolCallFunction,
}

#[derive(serde::Deserialize)]
struct OllamaToolCallFunction {
    name: String,
    arguments: serde_json::Value,
}

#[derive(serde::Deserialize)]
#[allow(dead_code)]
struct OllamaGenerateResponse {
    #[serde(default)]
    response: String,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    prompt_eval_count: Option<u64>,
    #[serde(default)]
    eval_count: Option<u64>,
}

fn classify_reqwest_error(e: reqwest::Error, endpoint: &str) -> ProviderError {
    if e.is_timeout() {
        ProviderError::Timeout
    } else if e.is_connect() {
        ProviderError::ConnectionFailed(format!("Cannot reach Ollama at {}: {}", endpoint, e))
    } else {
        ProviderError::ConnectionFailed(e.to_string())
    }
}

/// Stateful extractor for `<think>...</think>` blocks in a streaming text
/// content. Tags can span chunk boundaries, so we hold back the last few
/// characters of each fragment to avoid emitting a half-tag.
#[derive(Default)]
struct ThinkExtractor {
    inside: bool,
    /// Bytes of unprocessed content that might contain a partial tag.
    pending: String,
}

impl ThinkExtractor {
    /// Split a new content fragment into (visible, thinking) text.
    /// `is_final` true means no more fragments are coming; emit pending
    /// content verbatim instead of holding it back.
    fn process(&mut self, raw: &str, is_final: bool) -> (String, String) {
        self.pending.push_str(raw);
        let mut visible = String::new();
        let mut thinking = String::new();

        loop {
            let (target, inside) = if self.inside {
                ("</think>", true)
            } else {
                ("<think>", false)
            };

            if let Some(idx) = self.pending.find(target) {
                let before = self.pending[..idx].to_string();
                if inside {
                    thinking.push_str(&before);
                } else {
                    visible.push_str(&before);
                }
                self.pending.drain(..idx + target.len());
                self.inside = !inside;
                continue;
            }

            // No complete tag — emit everything except a suffix that could
            // be the start of one (only when more data is expected).
            let hold = if is_final {
                0
            } else {
                longest_tag_prefix_suffix(&self.pending, target)
            };
            let safe = self.pending.len() - hold;
            if inside {
                thinking.push_str(&self.pending[..safe]);
            } else {
                visible.push_str(&self.pending[..safe]);
            }
            self.pending.drain(..safe);
            break;
        }
        (visible, thinking)
    }
}

/// Length of the longest suffix of `s` that is a proper prefix of `tag`.
/// Used to decide how many trailing bytes to hold back across chunk boundaries
/// so we don't accidentally emit half a tag.
fn longest_tag_prefix_suffix(s: &str, tag: &str) -> usize {
    let tag_bytes = tag.as_bytes();
    let s_bytes = s.as_bytes();
    let max = s_bytes.len().min(tag_bytes.len().saturating_sub(1));
    for k in (1..=max).rev() {
        let start = s_bytes.len() - k;
        if !s.is_char_boundary(start) {
            continue;
        }
        if s_bytes[start..] == tag_bytes[..k] {
            return k;
        }
    }
    0
}

fn parse_chat_line(
    line: &str,
    extractor: &mut ThinkExtractor,
) -> Option<Result<ChatChunk, ProviderError>> {
    let resp = match serde_json::from_str::<OllamaChatResponse>(line) {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("Failed to parse Ollama chat chunk: {} (line: {})", e, &line[..line.len().min(200)]);
            return None;
        }
    };

    let raw_content = resp.message
        .as_ref()
        .and_then(|m| m.content.clone())
        .unwrap_or_default();

    let (content, thinking) = extractor.process(&raw_content, resp.done);

    let tool_calls = resp.message
        .as_ref()
        .and_then(|m| m.tool_calls.as_ref())
        .map(|tc| {
            tc.iter().map(|c| ToolCall {
                id: c.id.clone(),
                function: ToolCallFunction {
                    name: c.function.name.clone(),
                    arguments: c.function.arguments.clone(),
                },
            }).collect::<Vec<_>>()
        })
        .or_else(|| resp.tool_calls.map(|tc| {
            tc.iter().map(|c| ToolCall {
                id: c.id.clone(),
                function: ToolCallFunction {
                    name: c.function.name.clone(),
                    arguments: c.function.arguments.clone(),
                },
            }).collect::<Vec<_>>()
        }));

    let token_count = if resp.done {
        Some(TokenCountFromProvider {
            prompt: resp.prompt_eval_count,
            completion: resp.eval_count,
        })
    } else {
        None
    };

    Some(Ok(ChatChunk {
        role: "assistant".to_string(),
        content,
        thinking,
        done: resp.done,
        tool_calls,
        tool_results: None,
        token_count,
    }))
}

impl Provider for OllamaProvider {
    fn list_models(&self) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<ModelInfo>>> + Send + '_>> {
        Box::pin(async {
            let url = format!("{}/api/tags", self.endpoint);
            let response = self.client.get(&url)
                .timeout(Duration::from_secs(10))
                .send()
                .await;

            match response {
                Ok(resp) => {
                    if !resp.status().is_success() {
                        return Err(ProviderError::ConnectionFailed(
                            format!("Ollama returned status {}", resp.status()),
                        ));
                    }
                    let body: serde_json::Value = resp.json().await.map_err(|e| {
                        ProviderError::InvalidResponse(format!("Failed to parse Ollama response: {}", e))
                    })?;
                    let models = body.get("models").cloned().unwrap_or(serde_json::Value::Array(vec![]));
                    let models: Vec<ModelInfo> = serde_json::from_value(models).unwrap_or_default();
                    Ok(models)
                }
                Err(e) => Err(classify_reqwest_error(e, &self.endpoint)),
            }
        })
    }

    fn chat_stream(&self, request: ChatRequest) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<ChatStream>> + Send + '_>> {
        Box::pin(async move {
            let url = format!("{}/api/chat", self.endpoint);

            let mut body = serde_json::json!({
                "model": request.model,
                "messages": request.messages.iter().map(|m| {
                    let mut msg = serde_json::json!({
                        "role": m.role,
                        "content": m.content,
                    });
                    if let Some(ref tool_calls) = m.tool_calls {
                        msg["tool_calls"] = serde_json::json!(tool_calls);
                    }
                    if let Some(ref tool_call_id) = m.tool_call_id {
                        msg["tool_call_id"] = serde_json::json!(tool_call_id);
                    }
                    msg
                }).collect::<Vec<_>>(),
                "stream": true,
            });

            if let Some(ref tools) = request.tools {
                body["tools"] = serde_json::json!(tools);
            }
            if let Some(ref options) = request.options {
                body["options"] = serde_json::json!(options);
            }

            let response = self.client.post(&url)
                .timeout(Duration::from_secs(300))
                .json(&body)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(e, &self.endpoint))?;

            if !response.status().is_success() {
                let status = response.status();
                let text = response.text().await.unwrap_or_default();
                if status.as_u16() == 404 {
                    return Err(ProviderError::ModelNotFound(format!("Model '{}' not found: {}", request.model, text)));
                }
                return Err(ProviderError::ConnectionFailed(
                    format!("Ollama chat returned status {}: {}", status, text),
                ));
            }

            let (tx, rx) = tokio::sync::mpsc::channel(32);
            let byte_stream = response.bytes_stream();

            // Per-chunk timeout: if the Ollama server stops sending data for
            // more than 60 seconds, we treat it as a hung connection and
            // abort the stream. This prevents zombie streams from blocking
            // forever when the Ollama process becomes unresponsive.
            const CHUNK_TIMEOUT_SECS: u64 = 60;

            tokio::spawn(async move {
                let mut buffer = String::new();
                let mut extractor = ThinkExtractor::default();
                let mut stream = Box::pin(byte_stream);

                loop {
                    let next_chunk = tokio::time::timeout(
                        std::time::Duration::from_secs(CHUNK_TIMEOUT_SECS),
                        stream.next(),
                    ).await;

                    match next_chunk {
                        Ok(Some(chunk_result)) => {
                            let chunk = match chunk_result {
                                Ok(c) => c,
                                Err(e) => {
                                    let _ = tx.send(Err(ProviderError::ConnectionFailed(format!("Stream error: {}", e)))).await;
                                    break;
                                }
                            };

                            let chunk_str = String::from_utf8_lossy(&chunk);
                            buffer.push_str(&chunk_str);

                            while let Some(pos) = buffer.find('\n') {
                                let line = buffer[..pos].trim().to_string();
                                buffer.drain(..pos + 1);

                                if line.is_empty() {
                                    continue;
                                }

                                if let Some(result) = parse_chat_line(&line, &mut extractor) {
                                    if tx.send(result).await.is_err() {
                                        return;
                                    }
                                }
                            }
                        }
                        Ok(None) => break, // stream ended
                        Err(_) => {
                            // Timeout — no chunk received within CHUNK_TIMEOUT_SECS
                            let _ = tx.send(Err(ProviderError::Timeout)).await;
                            break;
                        }
                    }
                }

                if !buffer.trim().is_empty() {
                    if let Some(result) = parse_chat_line(buffer.trim(), &mut extractor) {
                        let _ = tx.send(result).await;
                    }
                }
            });

            let chat_stream: ChatStream = Box::pin(ReceiverStream::new(rx));
            Ok(chat_stream)
        })
    }

    fn complete(&self, request: CompletionRequest) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<CompletionResponse>> + Send + '_>> {
        Box::pin(async move {
            let url = format!("{}/api/generate", self.endpoint);

            let mut body = serde_json::json!({
                "model": request.model,
                "prompt": request.prompt,
                "stream": false,
            });

            if let Some(ref system) = request.system {
                body["system"] = serde_json::json!(system);
            }
            if let Some(ref options) = request.options {
                body["options"] = serde_json::json!(options);
            }

            let response = self.client.post(&url)
                .timeout(Duration::from_secs(120))
                .json(&body)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(e, &self.endpoint))?;

            if !response.status().is_success() {
                let status = response.status();
                let text = response.text().await.unwrap_or_default();
                if status.as_u16() == 404 {
                    return Err(ProviderError::ModelNotFound(format!("Model '{}' not found: {}", request.model, text)));
                }
                return Err(ProviderError::ConnectionFailed(
                    format!("Ollama generate returned status {}: {}", status, text),
                ));
            }

            let result: OllamaGenerateResponse = response.json().await.map_err(|e| {
                ProviderError::InvalidResponse(format!("Failed to parse Ollama generate response: {}", e))
            })?;

            Ok(CompletionResponse {
                content: result.response,
                token_count: Some(TokenCountFromProvider {
                    prompt: result.prompt_eval_count,
                    completion: result.eval_count,
                }),
            })
        })
    }

    fn embed(
        &self,
        model: &str,
        texts: &[String],
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<Vec<f32>>>> + Send + '_>> {
        let model = model.to_string();
        let texts = texts.to_vec();
        Box::pin(async move {
            if texts.is_empty() {
                return Ok(Vec::new());
            }
            let url = format!("{}/api/embed", self.endpoint);
            let body = serde_json::json!({ "model": model, "input": texts });

            let response = self
                .client
                .post(&url)
                .timeout(Duration::from_secs(120))
                .json(&body)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(e, &self.endpoint))?;

            if !response.status().is_success() {
                let status = response.status();
                let text = response.text().await.unwrap_or_default();
                if status.as_u16() == 404 {
                    return Err(ProviderError::ModelNotFound(format!(
                        "Embedding model '{}' not found: {}",
                        model, text
                    )));
                }
                return Err(ProviderError::ConnectionFailed(format!(
                    "Ollama embed returned status {}: {}",
                    status, text
                )));
            }

            let parsed: OllamaEmbedResponse = response.json().await.map_err(|e| {
                ProviderError::InvalidResponse(format!("Failed to parse Ollama embed response: {}", e))
            })?;

            if parsed.embeddings.len() != texts.len() {
                return Err(ProviderError::InvalidResponse(format!(
                    "Ollama returned {} embeddings for {} inputs",
                    parsed.embeddings.len(),
                    texts.len()
                )));
            }
            Ok(parsed.embeddings)
        })
    }
}

#[derive(serde::Deserialize)]
struct OllamaEmbedResponse {
    #[serde(default)]
    embeddings: Vec<Vec<f32>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_system_prompt_is_not_empty() {
        let prompt = OllamaProvider::system_prompt();
        assert!(!prompt.is_empty());
        assert!(prompt.contains("hnotes"));
    }

    #[test]
    fn test_classify_reqwest_error_timeout() {
        let client = reqwest::Client::new();
        let provider = OllamaProvider::new_with_client("http://localhost:11434".to_string(), client);
        // We can't easily create a reqwest::Error, so we just verify the function exists
        // and the OllamaProvider can be constructed.
        assert_eq!(provider.endpoint, "http://localhost:11434");
    }

    #[test]
    fn test_parse_chat_line_valid() {
        let mut ex = ThinkExtractor::default();
        let line = r#"{"message":{"role":"assistant","content":"Hello"},"done":false}"#;
        let result = parse_chat_line(line, &mut ex);
        assert!(result.is_some());
        let chunk = result.unwrap().unwrap();
        assert_eq!(chunk.role, "assistant");
        assert_eq!(chunk.content, "Hello");
        assert_eq!(chunk.thinking, "");
        assert!(!chunk.done);
    }

    #[test]
    fn test_parse_chat_line_done() {
        let mut ex = ThinkExtractor::default();
        let line = r#"{"message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":25,"eval_count":10}"#;
        let result = parse_chat_line(line, &mut ex);
        assert!(result.is_some());
        let chunk = result.unwrap().unwrap();
        assert!(chunk.done);
        assert!(chunk.token_count.is_some());
        let tc = chunk.token_count.unwrap();
        assert_eq!(tc.prompt, Some(25));
        assert_eq!(tc.completion, Some(10));
    }

    #[test]
    fn test_parse_chat_line_with_tool_calls() {
        let mut ex = ThinkExtractor::default();
        let line = r#"{"message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"create_note","arguments":{"path":"test.md","content":"hello"}}}]},"done":false}"#;
        let result = parse_chat_line(line, &mut ex);
        assert!(result.is_some());
        let chunk = result.unwrap().unwrap();
        assert!(chunk.tool_calls.is_some());
        let tc = chunk.tool_calls.unwrap();
        assert_eq!(tc.len(), 1);
        assert_eq!(tc[0].function.name, "create_note");
    }

    #[test]
    fn test_parse_chat_line_invalid_json() {
        let mut ex = ThinkExtractor::default();
        let line = "not valid json";
        let result = parse_chat_line(line, &mut ex);
        assert!(result.is_none());
    }

    #[test]
    fn test_think_extractor_splits_in_single_fragment() {
        let mut ex = ThinkExtractor::default();
        let (visible, thinking) =
            ex.process("Hi! <think>reasoning here</think> Done.", true);
        assert_eq!(visible, "Hi!  Done.");
        assert_eq!(thinking, "reasoning here");
    }

    #[test]
    fn test_think_extractor_handles_tag_split_across_fragments() {
        let mut ex = ThinkExtractor::default();
        // Opening tag split: "<thi" then "nk>"
        let (v1, t1) = ex.process("before <thi", false);
        assert_eq!(v1, "before ");
        assert_eq!(t1, "");
        let (v2, t2) = ex.process("nk>reasoning</think> after", true);
        assert_eq!(v2, " after");
        assert_eq!(t2, "reasoning");
    }

    #[test]
    fn test_think_extractor_closing_tag_split() {
        let mut ex = ThinkExtractor::default();
        let (v1, t1) = ex.process("<think>step one</thi", false);
        assert_eq!(v1, "");
        assert_eq!(t1, "step one");
        let (v2, t2) = ex.process("nk>and the answer", true);
        assert_eq!(v2, "and the answer");
        assert_eq!(t2, "");
    }

    #[test]
    fn test_think_extractor_multiple_blocks() {
        let mut ex = ThinkExtractor::default();
        let (visible, thinking) = ex.process(
            "a<think>r1</think>b<think>r2</think>c",
            true,
        );
        assert_eq!(visible, "abc");
        assert_eq!(thinking, "r1r2");
    }

    #[test]
    fn test_think_extractor_no_tags() {
        let mut ex = ThinkExtractor::default();
        let (visible, thinking) = ex.process("just plain text", true);
        assert_eq!(visible, "just plain text");
        assert_eq!(thinking, "");
    }

    #[test]
    fn test_ollama_provider_new_with_client() {
        let provider = OllamaProvider::new_with_client(
            "http://localhost:11434".to_string(),
            reqwest::Client::new(),
        );
        assert_eq!(provider.endpoint, "http://localhost:11434");
    }
}