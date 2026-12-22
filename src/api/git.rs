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
    let (rev, path, root_c) = (body.rev.clone(), body.path.clone(), root.clone());
    let status = blocking(move || -> std::io::Result<git::RepoStatus> {
        git::restore(&root_c, &rev, &path)?;
        git::status(&root_c)
    })
    .await??;
    // §80: a restored note is a saved note; anything else (a database, a
    // folder) is reported as a workspace change.
    let rel = body.path.trim_start_matches('/').to_string();
    state.note_indexer.sync_notes(Some(query.root.clone()), &root, std::slice::from_ref(&rel)).await;
    let event = if rel.ends_with(".md") {
        let full = root.join(&rel);
        let text = blocking(move || std::fs::read_to_string(full)).await?.ok();
        let mut e = crate::plugins::runtime::PluginEvent::note("note.saved", &rel);
        e.content = text;
        e
    } else {
        crate::plugins::runtime::PluginEvent { kind: "workspace.changed".into(), ..Default::default() }
    };
    state.plugin_runtime.dispatch_event(event.by("git"), Some(root));
    Ok(Json(status))
}

#[derive(Debug, Serialize)]
pub struct RemoteInfo {
    /// The configured "origin" URL, if any.
    pub url: Option<String>,
    /// HTTPS auth username (defaults to `git` at push time when unset).
    pub username: Option<String>,
    /// Whether an encrypted push token is stored for this workspace.
    pub has_token: bool,
}

/// GET /git/remote — the origin URL + non-secret credential info.
pub async fn git_remote_get(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<RemoteInfo>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let cred = state.git_creds.info(&root).await;
    let url = if git::is_repo(&root) {
        let r = root.clone();
        blocking(move || git::get_remote_url(&r)).await??
    } else {
        None
    };
    Ok(Json(RemoteInfo {
        url,
        username: cred.username,
        has_token: cred.has_token,
    }))
}

#[derive(Debug, Deserialize)]
pub struct SetRemoteRequest {
    pub url: String,
    #[serde(default)]
    pub username: Option<String>,
    /// New push token. Omit to keep the existing one; send an empty string to
    /// leave it unset. The token is never echoed back.
    #[serde(default)]
    pub token: Option<String>,
}

/// POST /git/remote — set the origin URL and (optionally) store the token.
pub async fn git_remote_set(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
    Json(body): Json<SetRemoteRequest>,
) -> Result<Json<RemoteInfo>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    if !git::is_repo(&root) {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a git repo"),
            "Git is not enabled for this workspace. Enable it first.".to_string(),
        ));
    }
    let url = body.url.trim().to_string();
    if url.is_empty() {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "empty url"),
            "Remote URL can't be empty.".to_string(),
        ));
    }
    let r = root.clone();
    let u = url.clone();
    blocking(move || git::set_remote_url(&r, &u)).await??;

    // A blank token means "no change"; a present, non-empty one is stored.
    let token = body.token.filter(|t| !t.is_empty());
    state
        .git_creds
        .set(&root, body.username, token)
        .await
        .map_err(creds_error)?;

    let cred = state.git_creds.info(&root).await;
    Ok(Json(RemoteInfo {
        url: Some(url),
        username: cred.username,
        has_token: cred.has_token,
    }))
}

#[derive(Debug, Serialize)]
pub struct PushResponse {
    pub branch: String,
}

/// POST /git/push — push the current branch to origin over HTTPS.
pub async fn git_push(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<PushResponse>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    if !git::is_repo(&root) {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a git repo"),
            "Git is not enabled for this workspace. Enable it first.".to_string(),
        ));
    }
    let (username, token) = state
        .git_creds
        .resolve(&root)
        .await
        .map_err(creds_error)?
        .ok_or_else(|| {
            AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "no credentials"),
                "No push token stored. Add a remote URL and access token first.".to_string(),
            )
        })?;

    let branch = blocking(move || git::push(&root, &username, &token))
        .await?
        .map_err(|e| remote_error("Push", e))?;
    Ok(Json(PushResponse { branch }))
}

/// A locked store tells the user to sign in again; other failures are a 500.
fn creds_error(e: std::io::Error) -> AppError {
    let message = e.to_string();
    AppError::user(e, message)
}

/// libgit2's sign-in and connection failures say what's wrong, so pass them on.
/// The status is set because `AppError` hides the message of an `Other` error.
fn remote_error(action: &str, e: impl std::fmt::Display) -> AppError {
    let message = format!("{action} failed: {e}");
    AppError {
        error: std::io::Error::other(message.clone()),
        message: Some(message),
        code: None,
        status: Some(axum::http::StatusCode::BAD_GATEWAY),
    }
}

/// Resolve the stored (username, token) for `root`, or a user-facing error.
async fn require_credentials(
    state: &AppState,
    root: &std::path::Path,
) -> Result<(String, String), AppError> {
    state
        .git_creds
        .resolve(root)
        .await
        .map_err(creds_error)?
        .ok_or_else(|| {
            AppError::user(
                std::io::Error::new(std::io::ErrorKind::InvalidInput, "no credentials"),
                "No push token stored. Add a remote URL and access token first.".to_string(),
            )
        })
}

fn require_repo(root: &std::path::Path) -> Result<(), AppError> {
    if git::is_repo(root) {
        Ok(())
    } else {
        Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a git repo"),
            "Git is not enabled for this workspace. Enable it first.".to_string(),
        ))
    }
}

/// POST /git/fetch — fetch origin, refreshing ahead/behind. Returns new status.
pub async fn git_fetch(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<git::RepoStatus>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    require_repo(&root)?;
    let (username, token) = require_credentials(&state, &root).await?;
    let status = blocking(move || -> std::io::Result<git::RepoStatus> {
        git::fetch(&root, &username, &token)?;
        git::status(&root)
    })
    .await?
    .map_err(|e| remote_error("Fetch", e))?;
    Ok(Json(status))
}

#[derive(Debug, Serialize)]
pub struct PullResponse {
    pub branch: String,
    /// False when already up to date.
    pub changed: bool,
    /// A last-writer-wins merge commit was created (local and remote diverged).
    pub merged: bool,
    /// Paths that conflicted — local kept, remote saved as `<path>.conflict`.
    pub conflicts: Vec<String>,
    pub status: git::RepoStatus,
}

/// POST /git/pull — fetch + integrate origin (fast-forward, else last-writer-
/// wins merge). Rebuilds databases from their dumps.
pub async fn git_pull(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<PullResponse>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    require_repo(&root)?;
    let (username, token) = require_credentials(&state, &root).await?;
    let root_c = root.clone();
    let (outcome, status) = blocking(
        move || -> std::io::Result<(git::PullOutcome, git::RepoStatus)> {
            let outcome = git::pull(&root_c, &username, &token)?;
            Ok((outcome, git::status(&root_c)?))
        },
    )
    .await?
    .map_err(|e| remote_error("Pull", e))?;
    if outcome.changed {
        // The tag, search, task and embedding indexes follow the notes the
        // pull added, changed or deleted.
        let stats = state.note_indexer.sync_notes(Some(query.root.clone()), &root, &outcome.touched).await;
        tracing::info!(updated = stats.updated, removed = stats.removed, "git pull: notes re-indexed");
        // §80: a pull can change any number of files: plugins rescan.
        state.plugin_runtime.dispatch_event(
            crate::plugins::runtime::PluginEvent { kind: "workspace.changed".into(), ..Default::default() }.by("git"),
            Some(root),
        );
    }
    Ok(Json(PullResponse {
        branch: outcome.branch,
        changed: outcome.changed,
        merged: outcome.merged,
        conflicts: outcome.conflicts,
        status,
    }))
}

/// DELETE /git/remote — remove the origin remote and forget its token.
pub async fn git_remote_delete(
    State(state): State<AppState>,
    Query(query): Query<WorkspaceQuery>,
) -> Result<Json<RemoteInfo>, AppError> {
    let root = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    if git::is_repo(&root) {
        let r = root.clone();
        blocking(move || git::remove_remote(&r)).await??;
    }
    state
        .git_creds
        .clear(&root)
        .await
        .map_err(|e| AppError::user(std::io::Error::other(e.to_string()), e.to_string()))?;
    Ok(Json(RemoteInfo {
        url: None,
        username: None,
        has_token: false,
    }))
}
