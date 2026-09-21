//! §70 plugin store — HTTP surface. Thin proxy over the signed registry: the
//! backend fetches + signature-verifies + caches the index and serves it to the
//! client, so verification and the trusted key never live in the browser.
//!
//! - `GET  /api/v1/plugin-registry`          — the (cached) verified index.
//! - `POST /api/v1/plugin-registry/refresh`  — force a re-fetch + re-verify.

use axum::Json;
use serde::Serialize;

use crate::plugins::registry::{self, RegistryPlugin};

#[derive(Serialize)]
pub struct RegistryResponse {
    /// False when no registry source is configured (empty store, not an error).
    pub configured: bool,
    /// ISO timestamp from the index, when available.
    pub updated: String,
    pub plugins: Vec<RegistryPlugin>,
}

async fn load(force: bool) -> Json<RegistryResponse> {
    let reg = registry::global();
    if !reg.is_configured() {
        return Json(RegistryResponse {
            configured: false,
            updated: String::new(),
            plugins: Vec::new(),
        });
    }
    match reg.get(force).await {
        Ok(index) => Json(RegistryResponse {
            configured: true,
            updated: index.updated,
            plugins: index.plugins,
        }),
        Err(e) => {
            // A tampered/unreachable index lists nothing — never fall back to
            // unverified content. The message tells the user why.
            tracing::warn!(error = %e, "plugin registry unavailable");
            Json(RegistryResponse {
                configured: true,
                updated: String::new(),
                plugins: Vec::new(),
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
