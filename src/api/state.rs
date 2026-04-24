use crate::storage::StorageEngine;
use crate::tags::TagIndex;
use crate::themes::ThemeManager;
use crate::workspaces::WorkspaceManager;
use std::sync::Arc;
use tokio::sync::RwLock;

/// Shared application state passed to all Axum handlers.
///
/// Contains the storage engine for file operations, the tag index
/// for efficient tag-based queries, the theme manager for
/// custom theme persistence, and the workspace manager for
/// workspace CRUD and active preference.
/// Uses tokio's async RwLock for the tag index since tag reads
/// happen in async handlers.
#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<StorageEngine>,
    pub tag_index: Arc<RwLock<TagIndex>>,
    pub theme_manager: ThemeManager,
    pub workspace_manager: WorkspaceManager,
}

impl AppState {
    /// Creates a new AppState with the given storage engine, tag index, theme manager, and workspace manager.
    pub fn new(
        storage: Arc<StorageEngine>,
        tag_index: Arc<RwLock<TagIndex>>,
        theme_manager: ThemeManager,
        workspace_manager: WorkspaceManager,
    ) -> Self {
        Self {
            storage,
            tag_index,
            theme_manager,
            workspace_manager,
        }
    }
}
