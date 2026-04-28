use super::error::AppError;
use super::helpers::validate_root_path;
use super::state::AppState;
use crate::storage::FileNode;
use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

/// Query parameters for GET /api/v1/files
#[derive(Debug, Deserialize, Default)]
pub struct FilesQuery {
    /// Optional workspace root path to scope the tree to a subdirectory (e.g., "Documents").
    /// When provided, only the tree under this subdirectory is returned, and paths are
    /// relative to this root rather than the full data directory.
    pub root: Option<String>,
}

/// GET /api/v1/files - Returns the file/folder tree.
/// Supports an optional `root` query parameter to scope the tree to a workspace subdirectory.
///
/// Examples:
///   GET /api/v1/files              — returns the full tree from data root
///   GET /api/v1/files?root=Documents  — returns the tree scoped to the "Documents" subdirectory
pub async fn get_file_tree(
    State(state): State<AppState>,
    Query(query): Query<FilesQuery>,
) -> Result<Json<Vec<FileNode>>, AppError> {
    // Validate root parameter for early rejection if present
    if let Some(ref root) = query.root {
        let root_trimmed = root.trim();
        if !root_trimmed.is_empty() {
            validate_root_path(root_trimmed)?;
        }
    }

    let tree = match query.root {
        None => tokio::task::spawn_blocking(move || state.storage.get_file_tree())
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))??,
        Some(root) => {
            // Treat empty string the same as no root
            let root = root.trim();
            if root.is_empty() {
                tokio::task::spawn_blocking(move || state.storage.get_file_tree())
                    .await
                    .map_err(|e| std::io::Error::other(e.to_string()))??
            } else {
                let root_owned = root.to_string();
                tokio::task::spawn_blocking(move || state.storage.get_file_tree_scoped(&root_owned))
                    .await
                    .map_err(|e| std::io::Error::other(e.to_string()))??
            }
        }
    };

    Ok(Json(tree))
}
