use crate::ai::AiManager;
use crate::api::helpers::IpNet;
use crate::git::GitCredStore;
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
    /// §62 — encrypted git remote credentials (unlocked on login).
    pub git_creds: GitCredStore,
    pub plugin_runtime: Arc<PluginRuntime>,
    pub session_max_age_hours: u64,
    pub rate_limiter: crate::api::auth::RateLimiter,
    /// The shared plugin HTTP clients for `hnotes_http_fetch`
    /// (`plugins::http::clients()`, a process-wide singleton: reqwest's
    /// blocking client owns a runtime that must never be dropped inside an
    /// async context).
    pub plugin_http_client: Arc<crate::plugins::http::PluginHttp>,
    /// Trusted reverse-proxy CIDRs for client-IP extraction.
    /// When the TCP peer matches one of these, the rate limiter reads
    /// `X-Forwarded-For` / `X-Real-IP` to identify the real client.
    /// Empty list = peer IP only (no proxy trust).
    pub trusted_proxies: Arc<Vec<IpNet>>,
    /// Re-indexes notes written outside the note API (AI chat tools,
    /// plugins). Also set as the plugin runtime's note-written hook.
    pub note_indexer: crate::indexing::NoteIndexer,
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
        git_creds: GitCredStore,
        plugin_runtime: Arc<PluginRuntime>,
        session_max_age_hours: u64,
        rate_limit_max_attempts: u32,
        rate_limit_lockout_seconds: u64,
        trusted_proxies: Vec<String>,
    ) -> Self {
        let plugin_http_client = crate::plugins::http::clients();
        let trusted_proxies = Arc::new(parse_trusted_proxies(&trusted_proxies));
        let note_indexer = crate::indexing::NoteIndexer::new(
            tag_index.clone(),
            search_index.clone(),
            workspace_manager.clone(),
            ai_manager.clone(),
            storage.root_dir.clone(),
        );
        {
            let indexer = note_indexer.clone();
            plugin_runtime.set_note_written_hook(Arc::new(move |root, rel| indexer.spawn_note_written(root, rel)));
        }
        Self {
            storage,
            tag_index,
            search_index,
            theme_manager,
            workspace_manager,
            ai_manager,
            git_creds,
            plugin_runtime,
            session_max_age_hours,
            rate_limiter: crate::api::auth::RateLimiter::with_config(
                rate_limit_max_attempts,
                rate_limit_lockout_seconds,
            ),
            plugin_http_client,
            trusted_proxies,
            note_indexer,
        }
    }

}

/// Parse a list of CIDR strings into `IpNet` values. Invalid entries are
/// logged at `warn!` and dropped — startup must not fail because of a typo
/// in one entry. Returns an empty `Vec` for an empty / unparseable input.
fn parse_trusted_proxies(cidrs: &[String]) -> Vec<IpNet> {
    let mut out = Vec::with_capacity(cidrs.len());
    for cidr in cidrs {
        match IpNet::from_cidr(cidr) {
            Some(net) => out.push(net),
            None => tracing::warn!(
                cidr = %cidr,
                "trusted_proxies: invalid CIDR, ignoring",
            ),
        }
    }
    out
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
