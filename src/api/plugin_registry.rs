//! §70 plugin store — HTTP surface. Thin proxy over the signed registry: the
//! backend fetches + signature-verifies + caches the index and serves it to the
//! client, so verification and the trusted key never live in the browser.
//!
//! - `GET  /api/v1/plugin-registry`          — the (cached) verified index.
//! - `POST /api/v1/plugin-registry/refresh`  — force a re-fetch + re-verify.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use std::io;

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::plugins::{load_into_runtime, PluginSummary};
use crate::api::state::{blocking, AppState};
use crate::plugins::registry::{self, RegistryPlugin};
use crate::plugins::{self, InstalledPlugin};

#[derive(Serialize)]
pub struct RegistryResponse {
    /// False when no registry source is configured (empty store, not an error).
    pub configured: bool,
    /// ISO timestamp from the index, when available.
    pub updated: String,
    pub plugins: Vec<RegistryPlugin>,
    /// Why nothing is listed, when the index couldn't be fetched or failed
    /// its signature check.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The reason shown in the Store tab when the index can't be used.
fn registry_error_message(e: &str) -> String {
    if e.contains("signature") && e.contains("failed") {
        "The store's index failed its signature check, so nothing is listed: it was changed after signing, \
         or the configured registry_public_key is wrong."
            .to_string()
    } else {
        format!("Couldn't load the store: {e}")
    }
}

async fn load(force: bool) -> Json<RegistryResponse> {
    let reg = registry::global();
    if !reg.is_configured() {
        return Json(RegistryResponse {
            configured: false,
            updated: String::new(),
            plugins: Vec::new(),
            error: None,
        });
    }
    match reg.get(force).await {
        Ok(index) => Json(RegistryResponse {
            configured: true,
            updated: index.updated,
            plugins: index.plugins,
            error: None,
        }),
        Err(e) => {
            // A tampered/unreachable index lists nothing — never fall back to
            // unverified content. The message tells the user why.
            tracing::warn!(error = %e, "plugin registry unavailable");
            Json(RegistryResponse {
                configured: true,
                updated: String::new(),
                plugins: Vec::new(),
                error: Some(registry_error_message(&e)),
            })
        }
    }
}

/// GET /plugin-registry — the cached, signature-verified index.
pub async fn get_registry() -> Json<RegistryResponse> {
    load(false).await
}

/// POST /plugin-registry/refresh — force a re-fetch + re-verify.
pub async fn refresh_registry() -> Json<RegistryResponse> {
    load(true).await
}

#[derive(Deserialize)]
pub struct InstallRequest {
    /// Plugin id as listed in the registry.
    pub id: String,
    /// Version to install; defaults to the plugin's `latest`.
    #[serde(default)]
    pub version: Option<String>,
}

fn user_err(msg: impl Into<String>) -> AppError {
    let msg = msg.into();
    AppError::user(io::Error::new(io::ErrorKind::InvalidInput, msg.clone()), msg)
}

/// POST /plugin-registry/install — download a registry plugin, verify its
/// sha256, and install it through the §36 flow. If the plugin is already
/// installed this updates it in place, preserving settings and re-enabling it
/// when it was enabled. A fresh install lands disabled (the client then enables
/// it via the normal permission prompt).
pub async fn install_from_registry(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<InstallRequest>,
) -> Result<(StatusCode, Json<PluginSummary>), AppError> {
    // Root is validated even though installs are global, for a consistent 4xx
    // on a bad workspace and parity with the other plugin routes.
    let _root = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let reg = registry::global();
    if !reg.is_configured() {
        return Err(user_err("No plugin registry is configured."));
    }
    let index = reg.get(false).await.map_err(user_err)?;

    let plugin = index
        .plugins
        .iter()
        .find(|p| p.id == req.id)
        .ok_or_else(|| user_err(format!("Plugin '{}' is not in the registry.", req.id)))?;
    let want = req.version.clone().unwrap_or_else(|| plugin.latest.clone());
    let ver = plugin
        .versions
        .iter()
        .find(|v| v.version == want)
        .ok_or_else(|| user_err(format!("Version '{}' of '{}' is not in the registry.", want, req.id)))?;

    // min_host gate — don't install a build this host can't run.
    if let Some(min) = ver.min_host.as_deref() {
        if !registry::version_gte(env!("CARGO_PKG_VERSION"), min) {
            return Err(user_err(format!(
                "'{}' {} needs hnotes {} or newer (this host is {}).",
                req.id,
                want,
                min,
                env!("CARGO_PKG_VERSION"),
            )));
        }
    }

    // Download + integrity check (the whole authenticity story: signed index
    // vouches for this sha256, and we verify the bytes match it).
    let bytes = reg.fetch_bytes(&ver.download).await.map_err(user_err)?;
    if !registry::verify_sha256(&bytes, &ver.sha256) {
        return Err(user_err(
            "Downloaded package failed its sha256 check — refusing to install.".to_string(),
        ));
    }

    let installed = install_or_update(&state, &req.id, bytes).await?;
    Ok((StatusCode::OK, Json(PluginSummary::from(&installed))))
}

/// Install `zip_bytes`, or update an already-installed plugin in place, and
/// load it. §79: settings and the enabled flag live in each workspace (and
/// secrets on the server), so an update keeps them without copying anything.
async fn install_or_update(
    state: &AppState,
    plugin_id: &str,
    zip_bytes: Vec<u8>,
) -> Result<InstalledPlugin, AppError> {
    let root = state.storage.root_dir().to_path_buf();
    let (installed, replaced) =
        blocking(move || plugins::storage::install_or_replace_plugin(&root, &zip_bytes)).await??;
    if replaced {
        let _ = state.plugin_runtime.unload_plugin(plugin_id).await;
    }
    load_into_runtime(state, &installed).await;
    Ok(installed)
}

#[cfg(test)]
mod tests {
    use super::registry_error_message;

    #[test]
    fn a_bad_signature_is_explained() {
        let m = registry_error_message("signature verification failed");
        assert!(m.contains("failed its signature check"), "{m}");
        let m = registry_error_message("fetching registry: connection refused");
        assert_eq!(m, "Couldn't load the store: fetching registry: connection refused");
    }
}
