//! §51 Semantic Search — per-workspace embeddings index.
//!
//! Strictly opt-in: nothing here runs unless a workspace has
//! `semantic_search_enabled = "true"` in its settings. When off, no sidecar is
//! created, no embedding requests are made, and search behaves lexically.
//!
//! - [`chunker`] splits a note into embeddable pieces.
//! - [`storage`] is the `.hnotes_embeddings.db` sidecar (chunk rows + vectors).
//! - [`search`] is the flat cosine scan.
//! - [`indexer`] embeds notes (via the AI manager) and writes the sidecar.

pub mod chunker;
pub mod indexer;
pub mod search;
pub mod storage;

use std::collections::HashMap;

/// Default embedding model when a workspace enables semantic search without
/// naming one.
pub const DEFAULT_EMBEDDING_MODEL: &str = "nomic-embed-text";

/// Workspace setting keys (stored in `Workspace.settings`).
pub const KEY_ENABLED: &str = "semantic_search_enabled";
pub const KEY_PROVIDER: &str = "embedding_provider";
pub const KEY_ENDPOINT: &str = "embedding_endpoint";
pub const KEY_MODEL: &str = "embedding_model";

/// Parsed semantic-search configuration for one workspace.
#[derive(Debug, Clone)]
pub struct EmbeddingSettings {
    pub enabled: bool,
    /// Only `"ollama"` is supported in v1.
    pub provider: String,
    /// Optional endpoint override; falls back to the AI config endpoint.
    pub endpoint: Option<String>,
    pub model: String,
}

impl EmbeddingSettings {
    /// Read the four semantic-search keys from a workspace's settings map.
    /// A missing/empty `semantic_search_enabled` means disabled (the default).
    pub fn from_map(settings: &HashMap<String, String>) -> Self {
        let enabled = settings
            .get(KEY_ENABLED)
            .map(|v| v == "true")
            .unwrap_or(false);
        let provider = settings
            .get(KEY_PROVIDER)
            .cloned()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "ollama".to_string());
        let endpoint = settings
            .get(KEY_ENDPOINT)
            .cloned()
            .filter(|s| !s.trim().is_empty());
        let model = settings
            .get(KEY_MODEL)
            .cloned()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_EMBEDDING_MODEL.to_string());
        Self { enabled, provider, endpoint, model }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_when_absent() {
        let s = EmbeddingSettings::from_map(&HashMap::new());
        assert!(!s.enabled);
        assert_eq!(s.provider, "ollama");
        assert_eq!(s.model, DEFAULT_EMBEDDING_MODEL);
        assert!(s.endpoint.is_none());
    }

    #[test]
    fn reads_enabled_and_overrides() {
        let mut m = HashMap::new();
        m.insert(KEY_ENABLED.into(), "true".into());
        m.insert(KEY_MODEL.into(), "mxbai-embed-large".into());
        m.insert(KEY_ENDPOINT.into(), "http://ollama:11434".into());
        let s = EmbeddingSettings::from_map(&m);
        assert!(s.enabled);
        assert_eq!(s.model, "mxbai-embed-large");
        assert_eq!(s.endpoint.as_deref(), Some("http://ollama:11434"));
    }

    #[test]
    fn blank_values_fall_back_to_defaults() {
        let mut m = HashMap::new();
        m.insert(KEY_ENABLED.into(), "true".into());
        m.insert(KEY_MODEL.into(), "  ".into());
        m.insert(KEY_ENDPOINT.into(), "".into());
        let s = EmbeddingSettings::from_map(&m);
        assert_eq!(s.model, DEFAULT_EMBEDDING_MODEL);
        assert!(s.endpoint.is_none());
    }
}
