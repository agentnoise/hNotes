//! Per-workspace user configuration documents (see
//! `storage::workspace_config`): settings the user creates (AI prompts, Auto
//! Attributes rules, editor and whiteboard prefs…) stored inside the vault at
//! `<root>/.hnotes/config/<name>.json`, so they travel with the workspace and
//! are versioned by git.
//!
//! - `GET /api/v1/workspace-config?root=`          — every document, keyed by name.
//! - `PUT /api/v1/workspace-config/:name?root=`    — replace one document.

use std::collections::BTreeMap;

use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::Value;

use super::error::AppError;
use super::helpers::resolve_effective_root;
use super::state::AppState;
use crate::storage::workspace_config;

#[derive(Debug, Deserialize)]
pub struct RootQuery {
    pub root: Option<String>,
}

pub async fn get_all(
    State(state): State<AppState>,
    Query(q): Query<RootQuery>,
) -> Result<Json<BTreeMap<String, Value>>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let all = super::blocking(move || workspace_config::read_all(&root)).await??;
    Ok(Json(all))
}

pub async fn put_one(
    State(state): State<AppState>,
    AxumPath(name): AxumPath<String>,
    Query(q): Query<RootQuery>,
    Json(value): Json<Value>,
) -> Result<StatusCode, AppError> {
    if !workspace_config::is_valid_name(&name) {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "invalid config name"),
            "Config name must be lowercase letters, digits and dashes".to_string(),
        ));
    }
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    super::blocking(move || workspace_config::write(&root, &name, &value)).await??;
    Ok(StatusCode::NO_CONTENT)
}
