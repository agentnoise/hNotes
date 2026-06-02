use crate::ai::AiManager;
#[allow(unused_imports)]
use crate::auth::{self, ApiKeysConfig};
use crate::api::helpers::IpNet;
use crate::plugins::PluginRuntime;
use crate::search::SearchIndex;
use crate::storage::StorageEngine;
use crate::tags::TagIndex;
use crate::themes::ThemeManager;
use crate::workspaces::WorkspaceManager;
use std::sync::Arc;
use tokio::sync::RwLock;

use super::error::AppError;

/// Process-wide blocking HTTP client for plugin `hnotes_http_fetch`.
///
/// reqwest's blocking client owns a private Tokio runtime; constructing a new
/// one per AppState and then dropping it inside an async test context panics
/// ("Cannot drop a runtime in a context where blocking is not allowed").
/// A `OnceLock` initialized on first use sidesteps that — the runtime lives
/// for the lifetime of the process and is never dropped.
fn plugin_http_client() -> Arc<reqwest::blocking::Client> {
    static CLIENT: std::sync::OnceLock<Arc<reqwest::blocking::Client>> = std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // Build on a fresh OS thread so the Client's internal Tokio
            // runtime isn't created from inside an async context — otherwise
            // dropping it (or even constructing it under #[tokio::test])
            // panics with "Cannot drop a runtime in a context where blocking
            // is not allowed". Joined synchronously; the OnceLock keeps the
            // Arc alive for the lifetime of the process.
            std::thread::spawn(|| {
                Arc::new(
                    reqwest::blocking::Client::builder()
                        .timeout(std::time::Duration::from_secs(10))
                        .user_agent("hnotes-plugin/0.24")
                        .build()
                        .expect("reqwest blocking client should build with defaults"),
                )
            })
            .join()
            .expect("plugin HTTP client builder thread should not panic")
        })
        .clone()
}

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
    /// Blocking HTTP client passed to plugin host functions so
    /// `hnotes_http_fetch` can issue outbound requests. Process-wide
    /// singleton (see `plugin_http_client()` above).
    pub plugin_http_client: Arc<reqwest::blocking::Client>,
    /// Trusted reverse-proxy CIDRs for client-IP extraction (Goal 47).
    /// When the TCP peer matches one of these, the rate limiter reads
    /// `X-Forwarded-For` / `X-Real-IP` to identify the real client.
    /// Empty list = peer IP only (no proxy trust).
    pub trusted_proxies: Arc<Vec<IpNet>>,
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
        trusted_proxies: Vec<String>,
    ) -> Self {
        let plugin_http_client = plugin_http_client();
        let trusted_proxies = Arc::new(parse_trusted_proxies(&trusted_proxies));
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
            plugin_http_client,
            trusted_proxies,
        }
    }

    #[allow(dead_code)]
    pub fn load_api_keys(&self) -> Result<ApiKeysConfig, std::io::Error> {
        let root = self.storage.root_dir();
        auth::load_api_keys(root)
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
