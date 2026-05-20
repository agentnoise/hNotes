use crate::ai::AiManager;
#[allow(unused_imports)]
use crate::auth::{self, ApiKeysConfig};
use crate::plugins::PluginRuntime;
use crate::search::SearchIndex;
use crate::storage::StorageEngine;
use crate::tags::TagIndex;
use crate::themes::ThemeManager;
use crate::workspaces::WorkspaceManager;
use std::sync::Arc;
use tokio::sync::RwLock;

use super::error::AppError;

#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<StorageEngine>,
    pub tag_index: Arc<RwLock<TagIndex>>,
    pub search_index: Arc<SearchIndex>,
    pub theme_manager: ThemeManager,
    pub workspace_manager: WorkspaceManager,
    pub ai_manager: AiManager,
    pub plugin_runtime: Arc<PluginRuntime>,
    pub session_max_age_hours: u64,
    #[allow(dead_code)]
    pub rate_limiter: crate::api::auth::RateLimiter,
}

#[allow(clippy::too_many_arguments)]
impl AppState {
    pub fn new(
        storage: Arc<StorageEngine>,
        tag_index: Arc<RwLock<TagIndex>>,
        search_index: Arc<SearchIndex>,
        theme_manager: ThemeManager,
        workspace_manager: WorkspaceManager,
        ai_manager: AiManager,
        plugin_runtime: Arc<PluginRuntime>,
        session_max_age_hours: u64,
        rate_limit_max_attempts: u32,
        rate_limit_lockout_seconds: u64,
    ) -> Self {
        Self {
            storage,
            tag_index,
            search_index,
            theme_manager,
            workspace_manager,
            ai_manager,
            plugin_runtime,
            session_max_age_hours,
            rate_limiter: crate::api::auth::RateLimiter::with_config(
                rate_limit_max_attempts,
                rate_limit_lockout_seconds,
            ),
        }
    }

    #[allow(dead_code)]
    pub fn load_api_keys(&self) -> Result<ApiKeysConfig, std::io::Error> {
        let root = self.storage.root_dir();
        auth::load_api_keys(root)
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
