use futures::Stream;
use serde::{Deserialize, Serialize};
use std::fmt;
use std::pin::Pin;

pub type ProviderResult<T> = Result<T, ProviderError>;

/// Future returned by [`Provider::embed`]: one vector per input text.
pub type EmbedFuture<'a> =
    Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<Vec<f32>>>> + Send + 'a>>;

#[derive(Debug, Clone)]
pub enum ProviderError {
    ConnectionFailed(String),
    ModelNotFound(String),
    Timeout,
    RateLimited,
    InvalidResponse(String),
    ConfigMissing,
    /// A key is stored, but nobody has signed in since the server started, so
    /// it can't be decrypted.
    Locked,
    /// The provider doesn't support the requested operation (e.g. Anthropic has
    /// no native embeddings API). Carries a human-readable explanation.
    Unsupported(String),
    Other(String),
}

impl fmt::Display for ProviderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ProviderError::ConnectionFailed(msg) => write!(f, "Connection failed: {}", msg),
            ProviderError::ModelNotFound(msg) => write!(f, "Model not found: {}", msg),
            ProviderError::Timeout => write!(f, "Request timed out"),
            ProviderError::RateLimited => write!(f, "Rate limited"),
            ProviderError::InvalidResponse(msg) => {
                write!(f, "Invalid response from provider: {}", msg)
            }
            ProviderError::ConfigMissing => write!(
                f,
                "AI provider not configured. Open Settings \u{2192} AI to set up a provider."
            ),
            ProviderError::Locked => write!(
                f,
                "The AI key is locked because hnotes restarted. Sign out in Settings \u{2192} Security, then sign in again."
            ),
            ProviderError::Unsupported(msg) => write!(f, "Unsupported operation: {}", msg),
            ProviderError::Other(msg) => write!(f, "{}", msg),
        }
    }
}

impl std::error::Error for ProviderError {}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatRequest {
    pub model: String,
    pub messages: Vec<crate::ai::conversation::Message>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<Vec<serde_json::Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatChunk {
    pub role: String,
    #[serde(default)]
    pub content: String,
    /// Streaming reasoning text, surfaced separately from `content` so the
    /// frontend can render it in a collapsible "Thinking" block. Anthropic
    /// emits this from `thinking_delta` SSE events; the Ollama provider
    /// extracts it from `<think>...</think>` tags in the content stream.
    /// Empty string when the chunk has no thinking content.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub thinking: String,
    #[serde(default)]
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_results: Option<Vec<ToolResult>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_count: Option<TokenCountFromProvider>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenCountFromProvider {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completion: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCall {
    /// Provider-supplied ID matching an assistant `tool_calls` entry to the
    /// corresponding `role: "tool"` result message. Ollama doesn't always supply
    /// one — the chat handler synthesizes `<function_name>_<index>` when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub function: ToolCallFunction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCallFunction {
    pub name: String,
    #[serde(default)]
    pub arguments: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolResult {
    pub name: String,
    pub success: bool,
    pub result: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompletionRequest {
    pub model: String,
    pub system: Option<String>,
    pub prompt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompletionResponse {
    pub content: String,
    pub token_count: Option<TokenCountFromProvider>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_at: Option<String>,
}

pub type ChatStream = Pin<Box<dyn Stream<Item = Result<ChatChunk, ProviderError>> + Send>>;

pub trait Provider: Send + Sync {
    fn list_models(
        &self,
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<Vec<ModelInfo>>> + Send + '_>>;
    fn chat_stream(
        &self,
        request: ChatRequest,
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<ChatStream>> + Send + '_>>;
    fn complete(
        &self,
        request: CompletionRequest,
    ) -> Pin<Box<dyn std::future::Future<Output = ProviderResult<CompletionResponse>> + Send + '_>>;

    /// Embed one or more texts into fixed-dimension float vectors (§51 semantic
    /// search). Returns one vector per input, in order. Providers without a
    /// native embeddings API return `ProviderError::Unsupported`.
    ///
    /// Note: unlike the spec's `embed(&self, texts)`, the model is passed
    /// explicitly (mirroring `ChatRequest.model`) since a single provider
    /// instance serves many models.
    fn embed(
        &self,
        model: &str,
        texts: &[String],
    ) -> EmbedFuture<'_>;
}
