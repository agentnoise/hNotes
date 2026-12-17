//! Live folder statistics for the overview page (see
//! `storage::folder_overview`). Read-only: nothing in the workspace is
//! written.
//!
//! - `GET /api/v1/folder-overview?path=<folder>&root=&skip_archived_tasks=&task_folders=&skip_task_folders=` —
//!   `path` is workspace-relative; empty or absent means the workspace root.
//!   Task filters (the Today page uses them): `skip_archived_tasks=true`
//!   leaves out tasks under folders named `Archived`; `task_folders` keeps
//!   only tasks under the listed folders; `skip_task_folders` leaves out tasks
//!   under the listed folders. Lists are newline-separated
//!   workspace-relative folder paths.

use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path};
use super::state::AppState;
use crate::storage::folder_overview::{self, FolderOverview, OverviewOptions};

#[derive(Debug, Deserialize)]
pub struct FolderOverviewQuery {
    pub path: Option<String>,
    pub root: Option<String>,
    #[serde(default)]
    pub skip_archived_tasks: bool,
    /// Newline-separated folders.
    pub task_folders: Option<String>,
    /// Newline-separated folders.
    pub skip_task_folders: Option<String>,
}

/// Split a newline-separated folder list, dropping blanks.
fn folder_list(raw: Option<&str>) -> Result<Vec<String>, AppError> {
    let mut out = Vec::new();
    for line in raw.unwrap_or_default().lines() {
        let f = line.trim().trim_matches('/');
        if f.is_empty() {
            continue;
        }
        validate_path(f)?;
        out.push(f.to_string());
    }
    Ok(out)
}

pub async fn get_folder_overview(
    State(state): State<AppState>,
    Query(q): Query<FolderOverviewQuery>,
) -> Result<Json<FolderOverview>, AppError> {
    let folder = q.path.unwrap_or_default();
    if !folder.trim_matches('/').is_empty() {
        validate_path(&folder)?;
    }
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    let opts = OverviewOptions {
        skip_archived_tasks: q.skip_archived_tasks,
        task_folders: folder_list(q.task_folders.as_deref())?,
        skip_task_folders: folder_list(q.skip_task_folders.as_deref())?,
    };
    let overview = super::blocking(move || folder_overview::build_with(&root, &folder, &opts)).await??;
    Ok(Json(overview))
}
