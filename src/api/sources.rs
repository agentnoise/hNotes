//! §77 Sources: list the Sources database, add a source (note + row), and
//! add existing notes to it. Logic in `crate::sources`.
//!
//! - `GET  /sources?folder=` → `{ db_path, sources }`
//! - `POST /sources {folder, notes_folder, title, type?, author?, link?, status?}` → `{ note_path, db_path }`
//! - `GET  /sources/existing?folder=&notes_folder=` → `{ candidates: [{path, title, status}] }`
//! - `POST /sources/existing {folder, notes: [{path, status}]}` → `{ db_path, added }`
//!
//! `folder` is where the database lives (Today's reading folder).

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path};
use super::state::{blocking, AppState};
use crate::sources::{self, Candidate, NewSource, SourcesList};

#[derive(Debug, Deserialize)]
pub struct SourcesQuery {
    pub root: Option<String>,
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub notes_folder: String,
}

fn checked(folder: &str) -> Result<String, AppError> {
    let f = folder.trim().trim_matches('/').to_string();
    if !f.is_empty() {
        validate_path(&f)?;
    }
    Ok(f)
}

fn io_err(e: std::io::Error) -> AppError {
    match e.kind() {
        std::io::ErrorKind::InvalidInput | std::io::ErrorKind::AlreadyExists => {
            let msg = match e.kind() {
                std::io::ErrorKind::AlreadyExists => "A note with that title already exists in that folder".to_string(),
                _ => e.to_string(),
            };
            AppError::user(e, msg)
        }
        _ => AppError::new(e),
    }
}

pub async fn list_sources(
    State(state): State<AppState>,
    Query(q): Query<SourcesQuery>,
) -> Result<Json<SourcesList>, AppError> {
    let folder = checked(&q.folder)?;
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    Ok(Json(blocking(move || sources::list(&root, &folder)).await?.map_err(io_err)?))
}

#[derive(Debug, Deserialize)]
pub struct AddSourceRequest {
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub notes_folder: String,
    #[serde(flatten)]
    pub source: NewSource,
}

#[derive(Debug, Serialize)]
pub struct AddSourceResponse {
    pub note_path: String,
    pub db_path: String,
}

pub async fn add_source(
    State(state): State<AppState>,
    Query(q): Query<SourcesQuery>,
    Json(req): Json<AddSourceRequest>,
) -> Result<(StatusCode, Json<AddSourceResponse>), AppError> {
    let folder = checked(&req.folder)?;
    let notes_folder = checked(&req.notes_folder)?;
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let r = root.clone();
    let (note_path, db_path, row) =
        blocking(move || sources::add(&r, &folder, &notes_folder, &req.source)).await?.map_err(io_err)?;
    super::templates::index_created(&state, &q.root, &root, &note_path).await?;
    state
        .plugin_runtime
        .dispatch_event(crate::plugins::runtime::PluginEvent::row("database.row_created", &db_path, &row.id).with_row(&row), Some(root));
    Ok((StatusCode::CREATED, Json(AddSourceResponse { note_path, db_path })))
}

#[derive(Debug, Serialize)]
pub struct CandidatesResponse {
    pub candidates: Vec<Candidate>,
}

pub async fn existing_candidates(
    State(state): State<AppState>,
    Query(q): Query<SourcesQuery>,
) -> Result<Json<CandidatesResponse>, AppError> {
    let folder = checked(&q.folder)?;
    let notes_folder = checked(&q.notes_folder)?;
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let candidates = blocking(move || sources::candidates(&root, &folder, &notes_folder)).await?.map_err(io_err)?;
    Ok(Json(CandidatesResponse { candidates }))
}

#[derive(Debug, Deserialize)]
pub struct ExistingNote {
    pub path: String,
    #[serde(default)]
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub struct AddExistingRequest {
    #[serde(default)]
    pub folder: String,
    pub notes: Vec<ExistingNote>,
}

#[derive(Debug, Serialize)]
pub struct AddExistingResponse {
    pub db_path: String,
    pub added: usize,
}

pub async fn add_existing(
    State(state): State<AppState>,
    Query(q): Query<SourcesQuery>,
    Json(req): Json<AddExistingRequest>,
) -> Result<Json<AddExistingResponse>, AppError> {
    let folder = checked(&req.folder)?;
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let notes: Vec<(String, String)> = req.notes.into_iter().map(|n| (n.path, n.status)).collect();
    let r = root.clone();
    let (db_path, rows) = blocking(move || sources::add_existing(&r, &folder, &notes)).await?.map_err(io_err)?;
    for row in &rows {
        state
            .plugin_runtime
            .dispatch_event(crate::plugins::runtime::PluginEvent::row("database.row_created", &db_path, &row.id).with_row(row), Some(root.clone()));
    }
    Ok(Json(AddExistingResponse { db_path, added: rows.len() }))
}
