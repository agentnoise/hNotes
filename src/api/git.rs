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
