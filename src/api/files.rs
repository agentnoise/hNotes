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
    /// Supports both absolute paths (full filesystem path) and relative paths
    /// (subdirectory of data root, for backward compatibility).
    pub root: Option<String>,
}

/// GET /api/v1/files - Returns the file/folder tree.
/// Supports an optional `root` query parameter to scope the tree to a workspace.
pub async fn get_file_tree(
    State(state): State<AppState>,
    Query(query): Query<FilesQuery>,
) -> Result<Json<Vec<FileNode>>, AppError> {
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let root_dir = resolve_effective_root(&state.storage.root_dir, &query.root)?;
    let storage = state.storage.clone();
    let tree = blocking(move || storage.get_file_tree_at(&root_dir)).await??;

    Ok(Json(tree))
}
