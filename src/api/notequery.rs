//! §67 unified query handler.
//!
//! `post_query` routes on `from` — `notes` projects + queries the note vault,
//! anything else is treated as a database path and goes through the existing
//! database query engine. Both return the same JSON shape
//! (`{ columns, rows, editable, source }`).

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

fn user_err(msg: String) -> AppError {
    AppError::user(io::Error::new(io::ErrorKind::InvalidInput, msg.clone()), msg)
}

#[derive(Deserialize)]
pub struct UnifiedQueryRequest {
    /// Source: `notes`, or a database path.
    pub from: String,
    /// A single `SELECT` (logical column names; the backend resolves them per
    /// source).
    pub sql: String,
}

/// POST `/query` — unified §67 query over a source (`notes` or a database).
pub async fn post_query(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<UnifiedQueryRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;

    // Routing (`notes` / `$tasks` alias / database path) lives in the shared
    // engine helper so the §69 `hnotes_query` plugin host fn stays in lockstep.
    let result = blocking(move || crate::notequery::run_unified(&root_dir, &req.from, &req.sql))
        .await?
        .map_err(user_err)?;
    Ok((StatusCode::OK, Json(result)))
}
