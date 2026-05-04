use super::blocking;
use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_root_path};
use super::state::AppState;
use crate::storage::FileNode;
use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

/// Query parameters for GET /api/v1/files
#[derive(Debug, Deserialize, Default)]
pub struct FilesQuery {
    /// Optional workspace root path to scope the tree.
    /// Must be an absolute filesystem path (e.g., /home/user/MyNotes).
    pub root: Option<String>,
}

/// GET /api/v1/files - Returns the file/folder tree.
/// Requires a `root` query parameter to scope the tree to a workspace.
/// Without a workspace root, returns an empty tree — the data_dir should
/// never be exposed to users; only workspace-scoped data is shown.
pub async fn get_file_tree(
    State(state): State<AppState>,
    Query(query): Query<FilesQuery>,
) -> Result<Json<Vec<FileNode>>, AppError> {
    // No workspace root = no data to show. Return empty tree immediately
    // instead of falling through to the data_dir (which would leak internal
    // files outside any user-selected workspace).
    let root = match &query.root {
        Some(r) if !r.trim().is_empty() => r.trim().to_string(),
        _ => return Ok(Json(Vec::new())),
    };

    validate_root_path(&root)?;

    let root_dir = resolve_effective_root(&state.storage.root_dir, &Some(root))?;
    let storage = state.storage.clone();
    let tree = blocking(move || storage.get_file_tree_at(&root_dir)).await??;

    Ok(Json(tree))
}
