use super::blocking;
use super::error::AppError;
use super::helpers::tag_index_path;
use super::state::AppState;
use crate::storage::TrashEntry;
use crate::tags::collect_md_contents;
use axum::{
    extract::{Json, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Request body for restoring a trashed item.
#[derive(Debug, Deserialize)]
pub struct RestoreRequest {
    /// The trash entry ID to restore.
    pub trash_id: String,
    /// Optional target path (if different from original).
    pub target_path: Option<String>,
}

/// Response body for trash restore.
#[derive(Debug, Serialize)]
pub struct RestoreResponse {
    /// The relative path where the item was restored.
    pub path: String,
}

/// GET /api/v1/trash - List all items in the trash.
pub async fn list_trash(State(state): State<AppState>) -> Result<Json<Vec<TrashEntry>>, AppError> {
    let storage = state.storage.clone();
    let entries = blocking(move || storage.list_trash()).await??;

    Ok(Json(entries))
}

/// POST /api/v1/trash/restore - Restore an item from trash.
pub async fn restore_trash(
    State(state): State<AppState>,
    Json(body): Json<RestoreRequest>,
) -> Result<Json<RestoreResponse>, AppError> {
    let storage = state.storage.clone();
    let (restored_path, restore_base) =
        blocking(move || storage.restore_from_trash(&body.trash_id, body.target_path.as_deref()))
            .await??;

    // Convert absolute filesystem path to relative path from restore_base
    // (workspace root for absolute workspaces, data_dir for legacy entries).
    let path_str = state.storage.relative_path_from(&restored_path, &restore_base);

    // Build the query_root for tag_index_path: for absolute workspace roots
    // (where restore_base != data_dir), pass the absolute root so the tag index
    // uses full paths matching other CRUD handlers. For data_dir restores,
    // pass None so relative paths are used (backward compatibility).
    let index_root: Option<String> = if restore_base != state.storage.root_dir {
        Some(restore_base.to_string_lossy().into_owned())
    } else {
        None
    };

    // Re-index tags for the restored item
    if Path::new(&path_str).extension().and_then(|s| s.to_str()) == Some("md") {
        // Single .md file: read content and update the tag index
        let full_path = restore_base.join(&path_str);
        let content = blocking(move || std::fs::read_to_string(&full_path))
            .await?
            .ok();
        let mut index = state.tag_index.write().await;
        if let Some(content) = content {
            let indexed_path = tag_index_path(&index_root, &path_str);
            index.update_note(&indexed_path, &content);
        }
    } else {
        // Check if the restored item is a directory
        let full_restored_path = restore_base.join(&path_str);
        let is_dir = blocking(move || full_restored_path.is_dir()).await?;

        if is_dir {
            // Directory: recursively collect all .md files and re-index each
            let dir_path = restore_base.join(&path_str);
            let base_for_contents = restore_base.clone();
            let child_contents =
                blocking(move || collect_md_contents(&dir_path, &base_for_contents)).await??;
            let mut index = state.tag_index.write().await;
            for (rel_path, content) in child_contents {
                let indexed_path = tag_index_path(&index_root, &rel_path);
                index.update_note(&indexed_path, &content);
            }
        }
        // If neither .md file nor directory, nothing to index
    }

    Ok(Json(RestoreResponse { path: path_str }))
}

/// DELETE /api/v1/trash/empty - Permanently delete all trash contents.
pub async fn empty_trash(State(state): State<AppState>) -> Result<StatusCode, AppError> {
    let storage = state.storage.clone();
    blocking(move || storage.empty_trash()).await??;

    Ok(StatusCode::NO_CONTENT)
}
