//! §60 Notes-as-Database Queries — HTTP handler.
//!
//! Thin wrapper over `crate::notequery::run`: project the workspace's notes
//! into an in-memory table and run a read-only `SELECT` (built by the frontend
//! from the `notequery` fence's YAML config).

use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use std::io;

use crate::api::error::AppError;
use crate::api::helpers::{resolve_effective_root, WorkspaceQuery};
use crate::api::state::{blocking, AppState};

#[derive(Deserialize)]
pub struct NoteQueryRequest {
    /// A single `SELECT` over the projected `notes` table. Frontmatter columns
    /// are read via `json_extract(fm, '$.<key>')`.
    pub sql: String,
}

/// POST `/notequery` — run a read-only query over the workspace's notes.
pub async fn post_notequery(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<NoteQueryRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    let result = blocking(move || crate::notequery::run(&root_dir, &req.sql))
        .await?
        .map_err(|msg| {
            AppError::user(io::Error::new(io::ErrorKind::InvalidInput, msg.clone()), msg)
        })?;

    let body = serde_json::to_value(&result).map_err(|e| {
        AppError::user(
            io::Error::new(io::ErrorKind::Other, e.to_string()),
            "Failed to serialize query result".to_string(),
        )
    })?;
    Ok((StatusCode::OK, Json(body)))
}
