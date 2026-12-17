//! Live folder statistics for the overview page (see
//! `storage::folder_overview`). Read-only: nothing in the workspace is
//! written.
//!
//! - `GET /api/v1/folder-overview?path=<folder>&root=` — `path` is
//!   workspace-relative; empty or absent means the workspace root.

use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path};
use super::state::AppState;
use crate::storage::folder_overview::{self, FolderOverview};

#[derive(Debug, Deserialize)]
pub struct FolderOverviewQuery {
    pub path: Option<String>,
    pub root: Option<String>,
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
    let overview = super::blocking(move || folder_overview::build(&root, &folder)).await??;
    Ok(Json(overview))
}
