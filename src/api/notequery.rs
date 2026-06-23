//! §60/§67 query handlers.
//!
//! `post_query` is the unified §67 entry point: route on `from` — `notes`
//! projects + queries the note vault, anything else is treated as a database
//! path and goes through the existing database query engine. Both return the
//! same JSON shape (`{ columns, rows, editable, source }`).
//!
//! `post_notequery` is the §60 notes-only endpoint, kept until the frontend
//! moves to `/query`.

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
pub struct NoteQueryRequest {
    /// A single `SELECT` over the projected `notes` table.
    pub sql: String,
}

/// POST `/notequery` — run a read-only query over the workspace's notes (§60).
pub async fn post_notequery(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(req): Json<NoteQueryRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let result = blocking(move || crate::notequery::run(&root_dir, &req.sql))
        .await?
        .map_err(user_err)?;
    Ok((StatusCode::OK, Json(result)))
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

    let mut result = if req.from == "notes" {
        blocking(move || crate::notequery::run(&root_dir, &req.sql))
            .await?
            .map_err(user_err)?
    } else {
        // `from` is a database path. analyze_select resolves nothing here; the
        // logical-column → col_id rewrite happens inside query_database.
        let analysis = crate::databases::query::analyze_select(&req.sql).map_err(user_err)?;
        let db_path = req.from.clone();
        blocking(move || crate::databases::storage::query_database(&root_dir, &db_path, &analysis))
            .await??
    };

    let source = if req.from == "notes" { "notes" } else { "database" };
    if let Some(obj) = result.as_object_mut() {
        obj.insert("source".into(), serde_json::Value::String(source.into()));
    }
    Ok((StatusCode::OK, Json(result)))
}
