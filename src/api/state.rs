use crate::ai::AiManager;
use crate::search::SearchIndex;
use crate::storage::StorageEngine;
use crate::tags::TagIndex;
use crate::themes::ThemeManager;
use crate::workspaces::WorkspaceManager;
use std::sync::Arc;
use tokio::sync::RwLock;

use super::error::AppError;

/// Shared application state passed to all Axum handlers.
///
/// Contains the storage engine for file operations, the tag index
/// for efficient tag-based queries, the search index for full-text
/// search, the theme manager for custom theme persistence, the
/// workspace manager for workspace CRUD and active preference,
/// and the AI manager for AI configuration and conversation persistence.
/// Uses tokio's async RwLock for the tag and search indexes since
/// reads happen in async handlers.
#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<StorageEngine>,
    pub tag_index: Arc<RwLock<TagIndex>>,
    pub search_index: Arc<SearchIndex>,
    pub theme_manager: ThemeManager,
    pub workspace_manager: WorkspaceManager,
    pub ai_manager: AiManager,
}

impl AppState {
    /// Creates a new AppState with the given storage engine, tag index, search index, theme manager, workspace manager, and AI manager.
    pub fn new(
        storage: Arc<StorageEngine>,
        tag_index: Arc<RwLock<TagIndex>>,
        search_index: Arc<SearchIndex>,
        theme_manager: ThemeManager,
        workspace_manager: WorkspaceManager,
        ai_manager: AiManager,
    ) -> Self {
        Self {
            storage,
            tag_index,
            search_index,
            theme_manager,
            workspace_manager,
            ai_manager,
        }
    }
}

/// Runs a blocking synchronous operation on the Tokio blocking thread pool
/// and maps `JoinError` to `AppError`.
///
/// This replaces the verbose `spawn_blocking(...).await.map_err(|e| io::Error::other(...))??`
/// pattern used throughout the API handlers.
pub async fn blocking<F, T>(f: F) -> Result<T, AppError>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| AppError::new(std::io::Error::other(e.to_string())))
}
