//! §62 Git Integration — HTTP surface. All git work is synchronous (libgit2),
//! so handlers run it on the blocking pool.
//!
//! - `GET  /api/v1/git/status?root=`  — repo state (never errors on a non-repo).
//! - `POST /api/v1/git/init?root=`    — init the workspace repo + `.gitignore`.
//! - `POST /api/v1/git/commit?root=`  — dual-write DB dumps, stage all, commit.

use axum::extract::{Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};

use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, WorkspaceQuery};
use super::state::AppState;
use crate::git;

pub async fn git_status(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<git::RepoStatus>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let status = blocking(move || git::status(&root)).await??;
    Ok(Json(status))
}

pub async fn git_init(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<git::RepoStatus>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let status = blocking(move || -> std::io::Result<git::RepoStatus> {
        git::init(&root)?;
        git::status(&root)
    })
    .await??;
    Ok(Json(status))
}

#[derive(Debug, Deserialize)]
pub struct CommitRequest {
    #[serde(default)]
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct CommitResponse {
    /// Short id of the new commit, or null when there was nothing to commit.
    pub committed: Option<String>,
    pub status: git::RepoStatus,
}

pub async fn git_commit(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<CommitRequest>,
) -> Result<Json<CommitResponse>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    if !git::is_repo(&root) {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a git repo"),
            "Git is not enabled for this workspace. Enable it first.".to_string(),
        ));
    }
    let (committed, status) = blocking(move || -> std::io::Result<(Option<String>, git::RepoStatus)> {
        let committed = git::commit_all(&root, &body.message)?;
        let status = git::status(&root)?;
        Ok((committed, status))
    })
    .await??;
    Ok(Json(CommitResponse { committed, status }))
}

#[derive(Debug, Deserialize)]
pub struct LogQuery {
    pub root: Option<String>,
    /// Workspace-relative file path — when present, only commits touching it.
    pub path: Option<String>,
    pub limit: Option<usize>,
}

/// GET /git/log — commit history, newest first (per-path when `path` given).
pub async fn git_log(
    State(state): State<AppState>,
    Query(query): Query<LogQuery>,
) -> Result<Json<Vec<git::CommitInfo>>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let path = query.path.clone();
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let commits =
        blocking(move || git::log(&root, path.as_deref(), limit)).await??;
    Ok(Json(commits))
}

#[derive(Debug, Deserialize)]
pub struct DiffQuery {
    pub root: Option<String>,
    pub rev: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct DiffResponse {
    pub patch: String,
}

/// GET /git/diff — unified diff for a path at a revision vs its parent.
pub async fn git_diff(
    State(state): State<AppState>,
    Query(query): Query<DiffQuery>,
) -> Result<Json<DiffResponse>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    super::helpers::validate_path(&query.path)?;
    let (rev, path) = (query.rev.clone(), query.path.clone());
    let patch = blocking(move || git::diff_for(&root, &rev, &path)).await??;
    Ok(Json(DiffResponse { patch }))
}

#[derive(Debug, Deserialize)]
pub struct RestoreRequest {
    pub rev: String,
    pub path: String,
}

/// POST /git/restore — restore a file to its content at a revision.
pub async fn git_restore(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<RestoreRequest>,
) -> Result<Json<git::RepoStatus>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    super::helpers::validate_path(&body.path)?;
    let (rev, path) = (body.rev.clone(), body.path.clone());
    let status = blocking(move || -> std::io::Result<git::RepoStatus> {
        git::restore(&root, &rev, &path)?;
        git::status(&root)
    })
    .await??;
    Ok(Json(status))
}
