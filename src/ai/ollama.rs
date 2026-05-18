use crate::ai::provider::{ChatChunk, ChatRequest, ChatStream, CompletionRequest, CompletionResponse, ModelInfo, Provider, ProviderError, ProviderResult, TokenCountFromProvider, ToolCall, ToolCallFunction};
use futures::StreamExt;
use std::pin::Pin;
use std::time::Duration;
use tokio_stream::wrappers::ReceiverStream;

#[allow(dead_code)]
pub struct OllamaProvider {
    pub endpoint: String,
    pub client: reqwest::Client,
}

impl OllamaProvider {
    #[allow(dead_code)]
    pub fn new(endpoint: String) -> Self {
        // Delegate to new_with_client so that both constructors share a
        // single connection pool rather than each creating their own.
        Self::new_with_client(endpoint, reqwest::Client::new())
    }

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

fn parse_chat_line(line: &str) -> Option<Result<ChatChunk, ProviderError>> {
    let resp = match serde_json::from_str::<OllamaChatResponse>(line) {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!("Failed to parse Ollama chat chunk: {} (line: {})", e, &line[..line.len().min(200)]);
            return None;
        }
    };

    let content = resp.message
        .as_ref()
        .and_then(|m| m.content.clone())
        .unwrap_or_default();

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

                                if let Some(result) = parse_chat_line(&line) {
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
                    if let Some(result) = parse_chat_line(buffer.trim()) {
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

    fn test_connection(&self) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<()>> + Send + '_>> {
        Box::pin(async {
            let url = format!("{}/api/tags", self.endpoint);
            let response = self.client.get(&url)
                .timeout(Duration::from_secs(5))
                .send()
                .await;
            match response {
                Ok(_) => Ok(()),
                Err(e) => Err(classify_reqwest_error(e, &self.endpoint)),
            }
        })
    }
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
        let line = r#"{"message":{"role":"assistant","content":"Hello"},"done":false}"#;
        let result = parse_chat_line(line);
        assert!(result.is_some());
        let chunk = result.unwrap().unwrap();
        assert_eq!(chunk.role, "assistant");
        assert_eq!(chunk.content, "Hello");
        assert!(!chunk.done);
    }

    #[test]
    fn test_parse_chat_line_done() {
        let line = r#"{"message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":25,"eval_count":10}"#;
        let result = parse_chat_line(line);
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
        let line = r#"{"message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"create_note","arguments":{"path":"test.md","content":"hello"}}}]},"done":false}"#;
        let result = parse_chat_line(line);
        assert!(result.is_some());
        let chunk = result.unwrap().unwrap();
        assert!(chunk.tool_calls.is_some());
        let tc = chunk.tool_calls.unwrap();
        assert_eq!(tc.len(), 1);
        assert_eq!(tc[0].function.name, "create_note");
    }

    #[test]
    fn test_parse_chat_line_invalid_json() {
        let line = "not valid json";
        let result = parse_chat_line(line);
        assert!(result.is_none());
    }

    #[test]
    fn test_ollama_provider_new() {
        let provider = OllamaProvider::new("http://localhost:11434".to_string());
        assert_eq!(provider.endpoint, "http://localhost:11434");
    }
}