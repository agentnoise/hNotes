use std::sync::Arc;
use tokio::sync::RwLock;
use crate::storage::StorageEngine;
use crate::tags::TagIndex;
use crate::themes::ThemeManager;

/// Shared application state passed to all Axum handlers.
///
/// Contains the storage engine for file operations, the tag index
/// for efficient tag-based queries, and the theme manager for
/// custom theme persistence. Uses tokio's async RwLock for
/// the tag index since tag reads happen in async handlers.
#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<StorageEngine>,
    pub tag_index: Arc<RwLock<TagIndex>>,
    pub theme_manager: ThemeManager,
}

impl AppState {
    /// Creates a new AppState with the given storage engine, tag index, and theme manager.
    pub fn new(
        storage: Arc<StorageEngine>,
        tag_index: Arc<RwLock<TagIndex>>,
        theme_manager: ThemeManager,
    ) -> Self {
        Self { storage, tag_index, theme_manager }
    }
}
