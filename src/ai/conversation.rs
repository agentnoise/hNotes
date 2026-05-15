use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct TokenCount {
    pub prompt: u64,
    pub completion: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct Message {
    pub role: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_count: Option<TokenCount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_notes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<crate::ai::provider::ToolCall>>,
    /// Identifier matching a `role: "tool"` message to the assistant `tool_calls` entry
    /// that triggered it. `None` on assistant/user/system messages; `Some(_)` on tool
    /// messages. `#[serde(default)]` keeps conversations saved before the tool loop
    /// existed loadable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    /// Structured form of the tool result, stored alongside the human-readable
    /// `content` so the frontend can render outcomes without re-parsing JSON.
    /// Only populated on `role: "tool"` messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_results: Option<Vec<crate::ai::provider::ToolResult>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct Conversation {
    pub id: String,
    pub workspace_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub model: String,
    pub created_at: u64,
    pub updated_at: u64,
    pub messages: Vec<Message>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct ConversationSummary {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub model: String,
    pub created_at: u64,
    pub updated_at: u64,
}

impl Conversation {
    pub fn new(workspace_id: &str, model: &str) -> Self {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().timestamp_millis() as u64;
        Self {
            id,
            workspace_id: workspace_id.to_string(),
            title: None,
            model: model.to_string(),
            created_at: now,
            updated_at: now,
            messages: Vec::new(),
        }
    }
}

impl From<&Conversation> for ConversationSummary {
    fn from(conv: &Conversation) -> Self {
        ConversationSummary {
            id: conv.id.clone(),
            title: conv.title.clone(),
            model: conv.model.clone(),
            created_at: conv.created_at,
            updated_at: conv.updated_at,
        }
    }
}
